# NextGestures 技术事实表（知乎深度版 Promo D 的依据）

上半部分是 Windows 实现，macOS 的对应实现见文末。

2026-12-11 从代码核对（路径相对仓库根目录）。脚本里每句技术描述都要能在这里找到出处。

- 输入：`SetWindowsHookExW(WH_MOUSE_LL)`，独立 "mouse-hook" 线程 + GetMessageW 循环（crates/platform/src/windows/hook.rs:128-149）；Raw Input 刻意关闭（src-tauri/src/main.rs:103-105）。
- 钩子 → 引擎：容量 1024 的 crossbeam 通道，"gesture-engine" 线程（src-tauri/src/engine.rs:191-196, 791-796）。
- 手势 vs 单击：触发键按下先吞掉进入候选；移动 ≥ move_threshold（默认 20 px）才算手势（hook.rs:427-460, config.rs:318）；候选状态松开 → SendInput 补发完整单击（hook.rs:521-529, input.rs:50-60）。自发输入带 dwExtraInfo = 0x4E475354 "NGST"，钩子放行（hook.rs:23, 218）。轨迹上限 20 s / 8192 点。
- 识别：改进的 $1 Unistroke。去重 → 按弧长重采样 64 点 → 等比缩放到 250 → 重心归零；不做旋转归一化（避免 ↓ 与 → 相同），无平滑、无方向量化、单笔（crates/core/src/recognizer.rs）。得分 = 1 − 平均点距/176.78，乘长度惩罚 1/(1+1.5·max(0, lenB/lenA−1.25))；两者短长比 ≥ 0.2 时另拉成正方形再比，取 max(base, stretched×0.97)。默认阈值 0.80（config.rs:319）。
- 实时：LiveStroke 增量重采样，测试保证与批量结果逐位一致（recognizer.rs:369-399）；6 点后每 3 点匹配一次（engine.rs:150-152），名称提示节流 25 ms，点约 4 ms 一批推给覆盖层。
- 未识别提示：最接近的手势分数 ≥ 阈值 − 0.12 才点名（engine.rs:637-701）。
- 冲突检测：前端 src/conflicts.ts，同一触发上下文的每一对手势 max(score(a,b), score(b,a)) ≥ 阈值即冲突。
- 按程序：GetForegroundWindow → 进程 → QueryFullProcessImageNameW，取小写 exe 名，在开始画时取（window.rs:65-77, engine.rs:264）。先程序配置组，再 Global；直通（交给程序自带手势）在钩子层整串放行，PID→进程句柄缓存防 PID 复用（windows/blacklist.rs:47-87）。
- 覆盖层：独立透明 WebView2 窗口，覆盖整个虚拟桌面，set_ignore_cursor_events + WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW 点击穿透，每次开始画重新置顶（overlay.rs）。Canvas 2D；光晕用 CSS drop-shadow；只在有内容时跑 rAF。
- 笔刷：37 种（BRUSH_IDS），纯函数、确定性，粒子由点序号和时间的哈希算出，无状态（src/skins/brushes.ts）。宣传片直接复用这份文件。内置皮肤 33 套。
- 边角：边 3 px，角沿边 32 px；与另一块显示器相接的边不算；前台全屏时不接管（hook.rs:25-28, 758-837）。滚轮 120 为一格，同向连续合并；无按键的边角滚轮停 400 ms 结束。停留 100–10000 ms，默认 600。
- 动作：SendInput（按序按下、倒序抬起）；启动程序 = shell:AppsFolder + ShellExecuteExW（shell.rs:100-147）；HTTP = reqwest（rustls，15 s 超时，响应上限 256 KB）。
- 取选中文字（AI）：等修饰键松开 → 备份剪贴板全部格式 → 发 Ctrl+C → 等剪贴板序号变化 → 核对剪贴板所有者是目标进程（或其 ≤4 层父进程）→ 还原（card_selection.rs:393-455）。替换模式：确认原文仍被选中 → 写入 → Ctrl+V → 500 ms 后还原 → 若原文仍在（只读）则改为弹出结果（card_selection.rs:457-515）。UIA 只用来定位卡片。
- AI：OpenAI 兼容 /chat/completions，stream: true，SSE 解析；连接 10 s、总 60 s 超时；响应上限 2 MB（src-tauri/src/quickformater.rs）。Key 明文存在 config.toml，调试输出与导出时去掉。
- 截图/录屏：GDI BitBlt（截图不带 CAPTUREBLT 以免光标闪烁）；画面经 WebView2 PostSharedBufferToScript 交给选区页（capture/shared.rs）。录屏 Media Foundation IMFSinkWriter H.264（手写 BGRA→NV12），30 fps；GIF 由 MP4 解码后用 gif crate 编码，最大 854×480。
- 皮肤：skins/ 目录，CSS ≤ 512 KB，资源须在皮肤目录内、白名单类型、≤ 2 MB，内联为 data URI（src-tauri/src/skins.rs）。前端把 CSS 解析成 CSSStyleSheet 逐条检查，非 data:/# 的 url()/image-set() 等删除，@import 等未知 at 规则删除，只注入重新序列化的结果（src/skins/sanitize.ts）。设置里「用 AI 设计」复制一段提示词；皮肤目录每 1.5 s 检查一次自动重载。
- 其他：occlusion.rs 仿 Chromium 遮挡检测，设置窗口被挡住时暂停；覆盖层与截图窗口启动即预热；配置 TOML（%APPDATA%\com.nextgestures.app\config.toml），原子写入，外部修改 1 s 内读到；release 开 LTO + 单 codegen unit（Release.md：体积减小约 15%）。

## macOS（v1.9.2 起）

- 输入：CGEventTap 全局鼠标钩子，挂在带 CFRunLoop 的独立线程上；没权限时每 2 s 重试，授权后自动生效（crates/platform/src/macos/hook.rs:134-212）。被系统以超时或用户输入停用（TapDisabledByTimeout / ByUserInput）时复位状态并重新启用（hook.rs:232）。自发输入在 kCGEventSourceUserData（CGEventField 42）上打同一个 MAGIC 0x4E475354，钩子放行（hook.rs:6-9, 31-32）。
- 全局快捷键：Carbon RegisterEventHotKey（macos/hotkey.rs:1, 86）。
- 取选中文字：先读辅助功能的 AXSelectedText；取不到再「备份剪贴板 → Cmd+C → 等 changeCount 变化 → 读 → 还原」（macos/clipboard.rs:1, 246-283）。没有 Windows 那样的「剪贴板所有者」核对。替换：备份 → 写入 → 确认目标仍在前台且剪贴板没被别人改 → Cmd+V → 还原（clipboard.rs:286-320）。
- 截图：macOS 14+ 用 ScreenCaptureKit 的 SCScreenshotManager，更早版本回退 CGDisplayCreateImage（crates/platform/src/capture/mac.m:7-45）。
- 录屏：ScreenCaptureKit SCStream 采集 + AVAssetWriter 编码 H.264 MP4（src-tauri/src/recorder/native_recorder.m:28-304）；GIF 同样由 MP4 解码后导出（recorder/mac.rs:236-248）。需要 macOS 12.3+。
- 两个平台都在启动时预热覆盖层和截图窗口（src-tauri/src/main.rs:233-234）。设置窗口的遮挡检测只在 Windows 上做（src-tauri/src/occlusion.rs:1）。
- 不在 Dock 显示图标（ActivationPolicy::Accessory，main.rs:224-225）。最低系统 12.0（src-tauri/tauri.macos.conf.json）。
- 发布：通用二进制（Apple Silicon + Intel），Apple 签名与公证，dmg；需授予辅助功能、输入监控、屏幕录制；应用内更新（origin/master Release.md v1.9.2）。

