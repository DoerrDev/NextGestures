# 第 3 阶段验证

macOS 和 Windows 共用截图选区、Canvas 标注、贴图、录屏工具栏和 AI 结果卡片。Windows 使用 GDI 抓图和 Media Foundation 编码。macOS 截图在 14.0 起使用 ScreenCaptureKit 的截图接口，更早版本走 Core Graphics。区域录屏至少需要 macOS 12.3，并使用 ScreenCaptureKit 和 AVFoundation。

## 本地构建

```bash
npm install
npm run build
npm test
node --test tests/card-placement.mjs
cargo test --locked --workspace
./script/build_and_run.sh --verify
```

调试版位于 `target/debug/bundle/macos/NextGestures.app`。Codex 工作区的 Run 动作也使用同一脚本。

脚本会使用 `APPLE_SIGNING_IDENTITY` 指定的签名身份，或者自动选用钥匙串里唯一有效的 Apple Development 身份。使用同一证书重建可保留稳定的代码签名要求。若之前授权的是临时签名版，先运行 `script/build_and_run.sh --reset-permissions` 清掉旧条目，再在应用里逐项点授权（会弹出系统提示并自动加入列表）。需要手动添加时，`--reveal` 会在访达中显示调试包，可直接拖进系统设置的列表。

从 macOS 交叉检查 Windows 应用时，需安装 Rust 的 `x86_64-pc-windows-msvc` 目标、`cargo-xwin` 和 PATH 可见的 LLVM 工具（`clang`、`lld-link`、`llvm-rc`、`llvm-lib`）。

```bash
npm run build
XWIN_ARCH=x86_64 XWIN_CROSS_COMPILER=clang cargo xwin check --locked \
  --target x86_64-pc-windows-msvc --workspace --all-targets --features tauri/custom-protocol
```

## 已验证

- macOS 调试包构建并启动，Rust 工作区 127 项测试通过。前端构建、15 项 Vitest 测试及 9 项 AI 卡片布局测试通过。
- macOS 实际 WebView 使用合成画面检查了截图选区、贴图二进制传输、工具栏透明度调整及关闭后恢复。另验证了 AI 卡片连续打开关闭，以及录屏工具栏的设置、取消和重复打开。录屏编码与 GIF 导出通过合成帧测试。
- Windows x86-64 应用通过交叉检查并成功链接可执行文件。Windows 实机与 NSIS 安装包待验收。
- macOS 签名调试版已确认辅助功能、输入监控和屏幕录制权限，鼠标事件监听已进入运行循环。用户通过手势编辑器实测截图、框选和 `⌘T` 贴图成功。
- AI 卡片通过本地模拟服务与浏览器交互测试，覆盖流式输出、复制、滚动、失败状态和关闭。其他应用实际选词和替换仍待验收。

## 实机验收清单

在已授权的签名调试版上，可以运行 `./script/build_and_run.sh --recording-smoke`。脚本使用已构建的调试包，打开两块纯色测试窗口，采集一段真实画面，并验证 MP4、GIF、帧数、时长和窗口排除。测试数据存放在临时目录，脚本结束后恢复应用的正常启动。系统保存对话框的交互仍需手测。

macOS 在系统设置里授权辅助功能、输入监控、屏幕与系统音频录制。旧版 macOS 的屏幕权限名称为「屏幕录制」。签名身份变更后，需要为当前调试包重新授权。屏幕录制权限可能需要退出后重新打开应用。在手势编辑器中选择对应动作，点「测试」可直接启动截图、贴图和录屏。AI 动作用有选中文本的窗口触发。

- 先执行 [第 2 阶段键鼠清单](HANDOFF.md#7-手动测试清单第-2-阶段需要授权)。
- 在主屏与副屏分别测试窗口和控件吸附、反向拖选和越界拖选。拖动八个控制点，画一笔后验证选区锁定。复制或保存后检查原始像素尺寸，取消保存应回到编辑。截图确认之前按贴图热键，应在选择完区域后贴出。
- 贴出剪贴板图片、纯文本和富文本。检查透明内容白底合成、空格打开工具栏、单按 Control 折叠和展开、缩放、透明度、复制和保存。关闭后立即触发贴图，检查标注、位置和透明度恢复。
- 录屏选区覆盖贴近屏幕边缘和任务栏的位置。开始前切换清晰度与帧率，停止后各导出一次 MP4 和 GIF。检查画面、时长、边框和工具栏排除。测试录制中取消和保存对话框取消。
- AI 动作用真实选区触发，验证选区附近定位、流式结果、复制、替换和取消。处理期间切换前台程序，确认不会把结果写到新程序。
- 用 Windows 和 macOS 各执行一次。权限与真实桌面的测试需在对应系统执行。完整细节见 [第 3 阶段设计](phase3-design.md)。
