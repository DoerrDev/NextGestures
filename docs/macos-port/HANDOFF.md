# macOS 移植交接文档

本文记录第 2 阶段结束时的交接。当前构建方式与实机测试步骤见 [第 3 阶段验证](phase3-verification.md)。

- 分支：`macos-port`（基于 `master` 0adf2d6），**未推送**。
- 状态时间：2026-12-05。
- 进度：第 1、2 阶段完成，第 3 阶段未开始。

## 1. 阶段总览

| 阶段 | 内容 | 状态 |
|---|---|---|
| 1 | 全工程能在 macOS 编译运行；platform 接口去 Win32 化；Windows 代码 `cfg` 隔离 | ✅ |
| 2 | macOS 核心后端：鼠标钩子、输入合成、全局快捷键、按键录制、窗口/前台程序、剪贴板、程序列表、权限 | ✅ 编译与单测通过；**未在真实桌面授权后手测** |
| 3 | 截图/贴图/录屏/AI 卡片改为两平台统一的 Tauri 透明 webview + Canvas | ⏳ 设计已定，未开工 |

## 2. 环境与验证命令

本机（Apple Silicon Mac）已装 rustup stable + `x86_64-pc-windows-msvc` target；先 `source ~/.cargo/env`。

```bash
npm install && npm run build && npx tsc --noEmit
cargo build --workspace
cargo test --workspace            # core 53 + platform 57（4 个 ignored，需权限/会操作真实桌面）+ src-tauri 6
cargo clippy --workspace          # 无 error；有若干既有/未用依赖警告
cargo check -p gesture-core -p gesture-platform --target x86_64-pc-windows-msvc   # Windows 编译把关
./target/debug/next-gestures      # 冒烟：无辅助功能权限时打印授权提示并每 2s 重试，不崩溃
```

**重要限制**
- `src-tauri`（next-gestures）**无法在 Mac 上做 Windows 目标检查**：reqwest/rustls 依赖的 ring 需要 Windows C 头文件。安装 cargo-xwin 的尝试被权限规则拦下，需用户决定。
  - 当前做法：src-tauri 中 Windows 路径只做机械改动（加 `cfg`、原样搬移），并由人工逐段审查。
  - Windows 构建最终要靠 Windows 机器或 GitHub Actions `windows-latest` 验证。推送前需征得用户同意。
- 涉及真实输入的测试一律 `#[ignore]`；**不要在自动化测试里向用户桌面发送键鼠事件**。
- 辅助功能、输入监控、屏幕录制权限只能由用户在系统设置中授予。

## 3. 代码结构（移植后）

```
crates/core/                 纯 Rust，未改动
crates/platform/src/
  lib.rs                     按 cfg 选择 windows/ 或 macos/，同名模块镜像导出
  types.rs                   两端共享类型：HookEvent, KeyRecEvent, WindowInfo, InstalledApp, PinContent, Chord
  windows/                   原 Win32 实现（仅把共享类型改为 pub use crate::types::*）
  macos/
    hook.rs                  CGEventTap 全局鼠标钩子（状态机移植自 windows/hook.rs）
    input.rs keys.rs         输入合成、按键名 ↔ kVK 码
    hotkey.rs                Carbon RegisterEventHotKey 全局快捷键
    keyrec.rs keyrec/        快捷键录制、按键序列录制（吞键 CGEventTap）
    window.rs blacklist.rs   前台程序、取点下窗口、全屏判断、拾取光标
    appinfo.rs               应用标识/名称/图标 公共助手
    clipboard.rs             NSPasteboard；取词（AX 优先，回退 Cmd+C）；replace_selection（Cmd+V）
    shell.rs                 已安装程序扫描、启动、打开网址
    permissions.rs           辅助功能/屏幕录制/输入监控 检测与打开系统设置
    pin.rs                   桩：返回「macOS 暂不支持贴图」（第 3 阶段取代）
src-tauri/src/
  autostart.rs → autostart/{win.rs, mac.rs}     Windows 注册表原样；macOS LaunchAgent
  config_io.rs               Windows 原对话框；macOS 用 tauri-plugin-dialog + chrono
  feedback.rs                macOS 机器码取 IOPlatformUUID
  permissions.rs             命令 permission_status / open_privacy_settings（Windows 恒为已授权）
  quickformater/selection_mac.rs   macOS 取词/替换/复制（已实现，但尚无调用方，见 §5）
  recorder.rs, quickformater/native/*   仍为 Windows-only（#[cfg(windows)]）
  tauri.macos.conf.json, Info.plist (LSUIElement 等), icons/icon.icns
src/components/PermissionBanner.tsx    macOS 缺辅助功能权限时的提示条
```

## 4. 关键约定（跨模块契约，改动前务必知悉）

1. **公开接口镜像**：`windows/` 与 `macos/` 的同名模块必须保持相同的公开签名。仅有的差异如下：
   - `clipboard::set_image_bgra`：Windows 有 HWND 参数，mac 没有（只有 Windows 录屏调用）。
   - `parse_key`/`key_name` 的码值类型：Windows 是 VIRTUAL_KEY，mac 是 u32。
   - mac 额外提供 `permissions`、`clipboard::{snapshot, replace_selection}`。
2. **合成事件标记**：
   - Windows 用 `dwExtraInfo == MAGIC`。
   - macOS 用 CGEventField 42（EventSourceUserData）`== MAGIC`，常量为 `0x4E47_5354`，定义在 `macos/hook.rs`，`input::MAGIC` 由它派生。
   - 自己合成的任何事件都必须打标，钩子和录制 tap 据此放行。
3. **坐标**：
   - macOS 全部为 CG 全局坐标的 **points**，原点在主屏左上，可为负。
   - Windows 为物理像素。
   - overlay 和后续的 webview 窗口须按此换算（第 3 阶段的 `pixel_per_unit` / `css_scale`）。
4. **滚轮**：macOS 归一化为 Windows 的 120/格。
   - 连续滚动（触控板）按 40px 计一格。
   - 惯性阶段事件不计数。
   - 方向跟随系统「自然滚动」设置。
5. **Chord**：`Chord(mods, key)`。
   - mods 位：alt=1、ctrl=2、shift=4、meta(Win/Cmd)=8。
   - key 由后端定义：Windows 为 VK，mac 为 kVK。
6. **按键名**：沿用 Windows 规范名（小写）。
   - `ctrl`=Control、`alt`=Option、`win`/`cmd`/`meta`=Command。
   - `insert`→Help 键。
   - mac 不支持的键：F21–F24、PrintScreen、Apps、媒体键。
7. **程序标识（配置中的 `exe` 字段）**：macOS 用 **bundle id**（如 `com.google.Chrome`）。
   - 没有 bundle 的进程用可执行文件名（小写）。
   - 比较大小写不敏感。
8. **快捷键线程模型（mac）**：Carbon 的注册和注销必须在主线程。`hotkey::set` 会经 GCD 跳到主线程并最多等 5s；回调转发到 "hotkey" 线程执行动作。

## 5. 已知缺口 / 待办（按优先级）

**必须先做（第 2 阶段遗留）**
1. **真实桌面手测**：§7 清单全部未执行。用户需先授予辅助功能和输入监控权限（以 `target/debug/next-gestures` 或终端 / VS Code 的身份）。
2. **Windows 构建验证**：以下改动未经 Windows 编译：
   - `src-tauri/Cargo.toml` 给 tauri 无条件加了 `macos-private-api` feature；
   - `tauri.conf.json` 加了 `app.macOSPrivateApi: true`（tauri-build 要求两者在所有平台一致）；
   - `main.rs` builder 链拆分；
   - permissions 命令的注册。
3. **配置跨平台语义**：Windows 上保存的 `["ctrl","c"]` 在 mac 上是 Control+C，不是 Cmd+C。默认配置里的 `notepad.exe`、`Ctrl+W` 也需要按平台分别给默认值。可选方案：
   - 在 core 增加「平台主修饰键」别名（如 `primary`/`mod`）；
   - 或者导入配置时转换。
4. **前端文案**：
   - 按键显示改为 ⌃⌥⇧⌘（`HotkeyRecorder.tsx` 的 `hotkeyLabel`、`src/i18n.ts` 中带 Ctrl/Win 的提示）；
   - `exePlaceholder` 等示例按平台区分；
   - 无权限时的提示目前只覆盖辅助功能，输入监控与屏幕录制也要提示。
5. **`keyrec::begin` 失败无反馈**：mac 上没有权限时，快捷键录制只打日志，前端会一直等待。需要改签名为返回 `Result`，或新增一个错误事件（会动到 Windows 同名函数与 `commands.rs`）。
6. **拾取窗口光标**：mac 无法修改其他应用窗口上的光标。目前只是尽力而为，应改为全屏透明拾取层（可并入第 3 阶段的 capture 窗口）。

**第 3 阶段范围（见 phase3-design.md）**

7. 截图、贴图、录屏：mac 上目前 toast「暂不支持」。
8. AI 选中文字动作：mac 上 `quickformater::spawn` 直接报「此平台暂未支持选中文字动作」。原因是结果卡片 `native/*` 是 Win32 实现。取词和替换已在 `selection_mac.rs` 实现，等 WP-Q 的 webview 卡片接上。
9. `macos/hook.rs` 中 `RealEnv::blacklisted` 的 TODO：第 3 阶段完成后接入 `input_guard`（`set_native_input_rects` / `set_gestures_suspended`），对应 Windows 的 `pin::is_at` / `region::is_selecting`。

**发布相关（未做）**

10. `.github/workflows/release.yml` 只有 Windows job，要加 macOS runner 构建 dmg。
11. 代码签名与公证：TCC 授权和签名绑定，未签名的构建每次更新后都要重新授权。
12. updater：`latest.json` 增加 darwin 平台条目。`createUpdaterArtifacts` 在 mac 上未验证。
13. 图标：`icon.icns` 由 512px PNG 生成，@2x 尺寸偏糊，应换成高清源图。

## 6. 第 3 阶段如何接手

- 设计与验收清单：[phase3-design.md](phase3-design.md)。用户已确认的决策：
  - D1：系统阴影 + 内描边；
  - D2：v1 选区限单屏；
  - D3：Stage 编辑放在 capture 窗口内；
  - 不做单独 spike，直接并行开工；
  - **两平台统一切换**到 webview，完成后删除旧 Win32 GUI 代码。
- 推荐编排：
  1. **WP0 脚手架**：一个代理独占共享文件，包括 vite 入口、package.json（vitest）、capabilities、Cargo、main.rs 的命令占位、`src/common/*` 类型与事件名常量、platform 新接口的桩。
  2. **WP-A 平台原语**。
  3. **并行**：WP-B 截图会话、WP-C 标注引擎 + 工具栏（纯 TS，可最早开工）、WP-R 录屏、WP-Q AI 卡片。
  4. **WP-P 贴图**：依赖 B 和 C。
  5. 删除旧实现并做 Windows 回归。
- 并行开发方式：
  - 每个 WP 一个 `git worktree`，从 `macos-port` 拉分支；
  - 只改自己拥有的文件；
  - 完成后由总管 `--no-ff` 合并，再跑 §2 的全部命令。
- Windows 回归：第 3 阶段会改变 Windows 上的现有行为，合并到 master 前必须在 Windows 上按 phase3-design.md 的 §A 清单手测。

## 7. 手动测试清单（第 2 阶段，需要授权）

**鼠标钩子**
- 启动后日志出现「鼠标事件监听已启动」；运行中授权，约 2s 内自动生效。
- 按住右键画轨迹：触发 Start/Move/End，目标应用收不到右键和拖动。
- 右键不移动：正常弹出一次右键菜单，没有循环。
- 中键、侧键按配置的触发掩码生效。
- 按住右键时点左键：产生 LeftClick，左键不传给应用。
- 屏幕边角滚轮，分别用鼠标和触控板测试：
  - 每次产生一个会话；
  - 惯性滚动不增加计数；
  - 停止滚动约 400ms 后结束。
- 边角停留与单击手势正常；多屏之间的相邻边不应判为边缘。
- 拾取模式：左键被吞，松开时回报窗口信息。
- 黑名单应用在前台时，手势完全不拦截。
- 按住右键超过 20s：触发 StrokeLimit。

**快捷键与输入**
- 设置快捷键（如 Cmd+Shift+F19），按下后动作只触发一次、没有提示音；两个手势设同一组合时进入 `failures()`。
- 快捷键录制：Cmd+Left、Ctrl+Opt+A、F5，界面上的修饰键显示和最终键名正确，按键不泄漏到前台应用。
- 按键序列录制（在设置窗口中），回放到文本编辑器：顺序和时序正确，没有粘住的修饰键。
- 「发送按键」动作（如 `["win","c"]`）：钩子不拦截合成事件，回放期间不触发已注册的快捷键。
- 手势落空后的中键、侧键补发点击正常。

**窗口、剪贴板、程序**
- 未授权时显示权限提示条，点按钮打开系统设置，授权后提示条自动消失。
- 拾取窗口：exe 显示 bundle id、本地化名称和图标；按此建立的程序配置组切到该应用时生效。
- 全屏检测：视频或原生全屏应用识别为全屏，普通最大化窗口不算。
- 带 `{selection}` 的打开网址动作：
  - 在 Safari / 备忘录里取词（走 AX）；
  - 在 Chrome / Electron 页面里取词（走 Cmd+C 回退）；
  - 结束后剪贴板恢复原内容。
- 启动程序：列表有图标和本地化名称，可以正常启动。
- 透明 overlay（手势轨迹）在 mac 上正常渲染。
- 开机自启开关会写入或删除 `~/Library/LaunchAgents/com.nextgestures.app.plist`。
- 配置导入导出的对话框可用。
