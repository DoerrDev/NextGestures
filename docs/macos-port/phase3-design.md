# 第 3 阶段：截图 / 贴图 / 录屏 / AI 卡片 跨平台（Tauri 透明 WebView + Canvas）重写设计

> 行号为调研时（macos-port 分支第 1 阶段之后）的位置，可能漂移；以符号名为准。
> 两个平台（Windows + macOS）统一切换到新实现，完成后删除旧 Win32 GUI 代码。

## 0. 已确认的决策

- **D1 贴图阴影/辉光**：pin 窗口 = 图片原尺寸、无边距，用 Tauri `shadow(true)` 原生阴影；选中辉光改为图内 2px 内描边（选中蓝 `#3498eb`，未选中浅灰）。AI 卡片可保留 16px CSS 阴影边距（瞬态窗口）。
- **D2 跨显示器选区**：v1 每显示器一个全屏窗口，选区限制在单屏内；跨屏拖选为后续增强（不在本阶段）。
- **D3 编辑器宿主**：截图阶段（Stage）直接在每显示器全屏 capture 窗口的 canvas 里编辑（含工具栏、8 个控制点）；Ctrl+T 时才创建 pin 窗口并关闭 capture 窗口。
- **D4 光栅器**：TS 纯函数移植 `pin_draw.rs`（基于 `ImageData`，可在 Node/vitest 跑）；4K 重放性能不达标再切 WASM。
- **D5 快捷键**：所有 `Ctrl+X` 快捷键在 mac 上同时接受 `metaKey`(Cmd)。「单按 Ctrl 折叠」在 mac 上仍用 Control 键。
- **D6**：`pin_toolbar.rs` `LESS` tooltip 写「滚轮也可调节」与实际不符（滚轮=缩放），重写按代码行为，修正文案。
- mac 透明窗口需要 `app.macOSPrivateApi: true` + Cargo feature `tauri/macos-private-api`。
- 节奏：WP0 脚手架后直接并行开工（不单独做 spike），风险点（见 E）在各 WP 内先验证。

---

## A. 功能对等清单（验收标准）

### A1. 截图 / 区域框选（`windows/region.rs`、`region_elements.rs`、`pin.rs` 截图阶段）

**A1.1 触发与互斥**
- `Action::Screenshot` → `src-tauri/src/pin.rs`、`action.rs`：先在主线程隐藏可见的手势轨迹 overlay，等 80ms 让合成器提交，再冻结整屏；冻结完成立即恢复 overlay（`RestoreOverlay::drop`，成功/失败/提前返回都必须恢复）。失败 toast `"截图失败：{e}"`。
- 会话互斥：`ScreenshotState{Idle,Preparing{pin_requested},Editing}`（pin.rs:619-655）；已有会话时再次触发只调用 `captured()` 然后返回 Ok。框选互斥 `ACTIVE`：`"已有框选窗口打开"`。
- 框选期间全局手势钩子停用（windows `hook.rs`：`region::is_selecting()` 时直接放行）→ 重写需等价的 `set_gestures_suspended`，hook 读取。

**A1.2 框选交互**（region.rs:633-745）
- 十字光标；窗口标题 `"框选区域 · Esc 取消"`。
- 鼠标移动：高亮「光标下最上层窗口/控件」，没有窗口则高亮所在显示器矩形。
- 左键按下记录起点；移动 ≥ **6px**（`DRAG_THRESHOLD`，切比雪夫距离）才进入拖拽矩形；拖拽矩形夹到屏幕范围（支持负坐标，测试 `reverse_drag_clips_to_negative_virtual_desktop_origin`）。
- 左键抬起：目标矩形 = 拖拽矩形，否则 hover 矩形；任一边 < **16**（`MIN_SIDE`）则忽略继续框选；成功返回矩形。
- 取消：Esc、**右键按下**、窗口关闭、显示器变化、拖拽中失去捕获。
- 坐标取自事件本身而非事后查询光标，避免终点漂移。
- 绘制：非选区变暗（live 模式 `0x90` 黑遮罩；冻结模式 `c*111/255`）；选区亮显，**2px 内描边 `#55d2ff`**。无尺寸读数、无放大镜、无取色（不要新增）。

**A1.3 窗口/控件吸附**
- 窗口列表在选区窗口出现**之前**快照；自顶向下，过滤：不可见、最小化、`WS_EX_TRANSPARENT`、LAYERED|NOACTIVATE|TOOLWINDOW 覆盖层、`Progman/WorkerW/Shell_TrayWnd/Shell_SecondaryTrayWnd`、DWM cloaked；矩形取 `DWMWA_EXTENDED_FRAME_BOUNDS`（回退 GetWindowRect），与屏幕求交且 ≥16×16。`window_at` = Z 序第一个包含光标的窗口。
- 控件吸附（`region_elements.rs`）：对 hover 窗口异步 UIA 快照，同时最多一个在途（`BUSY`），每窗口缓存到会话结束；32ms 轮询结果，未到先显示窗口矩形。UIA：ControlView、`MAX_ELEMENTS=4000`、深度 ≤80、跳过 offscreen；容器 `Pane/Document/List/Table/DataGrid/Tree` 收窄子元素裁剪矩形。优先级：0=`DataItem/ListItem/TreeItem`；1=`Button/Edit/ComboBox/CheckBox/RadioButton/TabItem/MenuItem/Slider/Hyperlink/HeaderItem/Image`；2=`Group/ToolBar`；其余不收录。候选 ≥16×16，`min_by_key(priority, area)`。无控件→窗口矩形；无窗口→显示器矩形。
- mac：窗口用 CGWindowList（layer 0、on-screen），控件用 AX（需辅助功能权限，无权限返回空）。

**A1.4 截图编辑阶段（Stage）**
- 冻结显示器（物理像素，不透明）；选区外保持暗色，选区内为可编辑图片。不要保留整屏 dim 副本。
- 选区调整：仅在**尚无任何标注**（无形状/草稿/文字编辑）时可调，开始标注后锁定。8 个控制点：白底 `#3498eb` 描边小方块，半宽 `round(3.5*max(scale,1))`，跳过中心；边缘命中带 `5*max(scale,1)` px 含四角；拖边缩放对边固定、夹到屏幕、最小边 16；选区内拖动=移动（尺寸不变、夹在屏幕内，SIZEALL 光标）；预览合并 16ms，松手后才把裁剪同步到导出基图。
- 背景点击把焦点还给编辑；右键/关闭/显示器变化退出截图。
- 工具栏常驻（`STAGING_ITEMS`，pin_toolbar.rs:52-77）：第 0 行 矩形/椭圆、箭头/直线、画笔、记号笔、马赛克、文字、橡皮擦、间隔、撤销、间隔、**退出(X)**、**贴图(Pin)**、**保存**、**复制**；第 1 行 8 色块 + 调色板。tooltip 见 pin_toolbar.rs `tip()`（含快捷键）。
- 按键与命令：

| 动作 | 行为 |
|---|---|
| Esc / 退出按钮 | 先提交文字/取消草稿；若无可取消则退出截图（丢弃） |
| Ctrl+C / 复制 | 落定标注 → 写剪贴板图片 → **退出截图** |
| Ctrl+S / 保存 | 落定 → 保存对话框 → 成功才退出；取消留在编辑 |
| Ctrl+T / 贴图按钮 / 贴图全局热键 | 转为贴图（A2） |
| 双击选区 | 复制并退出 |
| 右键 | 有工具：结束草稿/提交文字/退出工具；无工具：退出截图 |
| 滚轮 | 截图阶段不缩放 |

- 贴图键在截图会话期间：`request_screenshot_pin()` —— Preparing 只置 `pin_requested`，编辑器就绪后自动贴；Editing 直接触发。`action.rs` 全局热键路径先调用它，已被认领则不再走 `paste`。

**A1.5 多显示器 / DPI**：Windows 全程物理像素，原点可为负；`scale = dpi/96`，笔粗按 `max(scale,1)` 放大。重写中 Rust 矩形用「桌面单位」（Windows=物理 px；mac=points），并附 `pixel_per_unit` 与 `css_scale`（B1）。

**A1.6 限制与错误**：`Bounds::from_points`：至少 16×16 `"截图区域至少为 16 × 16 像素"`；边长 ≤16384、像素数 ≤32M `"截图范围过大，请缩小区域"`；贴出时同样上限 `"图片过大，无法贴出"`。`open(Bounds)` 无调用方，可不实现。

### A2. 贴图（Pin）、标注、工具栏

**A2.1 创建来源与放置**（`paste`，pin.rs:1391-1417）顺序必须保持：
1. 截图会话进行中 → 触发「贴选区」返回。
2. 取 `clipboard::sequence_number()`，与 `LAST_SEQUENCE` **swap**，不同 → 尝试贴剪贴板：`Ok(Some)` 以光标为中心放置（夹在光标所在显示器**工作区**内，尺寸 ≥ 工作区时贴左/上）；`Ok(None)`/`Err`（仅 warn）→ 下一步。序号无论成败都更新。
3. 否则弹出历史栈最近一张并恢复。
4. 历史也空 → 所有现存贴图半透明闪烁 500ms（alpha/2）；贴图数为 0 才报错 `"剪贴板里没有图片或文字，也没有可恢复的贴图"`。
- 同时最多 **20** 张：`"已有 20 张贴图，请先关闭部分贴图"`。错误经 `engine::toast`。
- 剪贴板内容：图片优先（PNG 保留透明并合成到**白底**，再 DIB）；否则文本 + RTF（纯 RTF 也可）；全空白文本忽略。格式 `PinContent`（`crates/platform/src/types.rs`）。
- 文字转图片（`pin_rich.rs`）：最大内容宽 **720** 逻辑 px（按 DPI）、留白 **12**、最大高 16384；有 RTF 保留字体/字号/颜色/粗斜体；纯文本默认 YaHei UI 11pt（mac 用 PingFang SC），颜色 `#262b33`；白底；裁到最右侧有内容列再加留白，下限 `pad*2+16`；RTF 失败回退纯文本；全空 `"剪贴板文字为空"`。
- 恢复历史：原位置（折叠时按展开尺寸反算原点）、保留 zoom/alpha/**标注形状（可继续撤销/编辑）**；原图落盘（独占、进程退出删除）、校验长度/编号；保留最近 **20**，乱序写入按 id 有序插入，LIFO。测试 pin.rs:2126-2278。
- 贴图窗口置顶、独立；新贴图**立即被选中**（强制前台）。

**A2.2 贴图交互**
- 整图可拖动；涂鸦工具激活且未折叠时客户区走涂鸦。
- 滚轮缩放：步进 1.1，按 120 累积；`min = clamp(32/longest, 0.125, 1.0)`；`max = min(16384/longest, sqrt(32M/(w*h)), 4.0)` 且 ≥1.0；以光标为锚点；折叠/导出中/拖动中不缩放。缩放徽标：左上 (+6,+6) 52×26，深灰 alpha 238，白字 14px `"{percent}%"`，**光标移动后消失**，鼠标穿透。标注随图缩放。
- 涂鸦模式滚轮 = 调粗细（先于缩放）：条件 有工具+已选中+未折叠；步长 `max(round(size*0.1),1)`；最新一笔同工具则同步变粗细（马赛克块重算）；撤销/切工具/文字编辑后清除。
- **单按 Ctrl 折叠**：按下与松开之间无其他键/鼠标/滚轮；长按重复不触发；折叠为中央 **64×64** 裁块，中心对齐，往返位置一致；折叠视为失活（无辉光/工具栏/缩放/涂鸦）；选工具先展开；工具栏开着则先 finish_editing。
- 空格：开关工具栏编辑（长按只触发一次）；折叠时先展开。
- Esc：先提交文字/取消草稿；其次工具栏开着→完成编辑；否则关闭贴图（入历史）。
- 完成按钮 DONE（绿对勾）：落定、取消工具、收起工具栏。
- 双击：关闭。右键：无工具→关闭；有工具→结束草稿/提交文字/退出工具。
- 选中态：前台属于本贴图（含工具栏/文字框/对话框）且未折叠；选中=蓝描边（D1）；工具栏仅在「选中且（Stage 或工具栏打开）」时显示；激活变化后异步再判定。
- 不透明度 LESS/MORE ±13，夹 50..255，显示 `(alpha*100+127)/255 %`，仅贴图阶段。
- 复制：落定 → 剪贴板图片（不透明）；贴图阶段成功后按钮 2 秒变绿对勾。
- 保存：默认名 `NextGestures_YYYY-MM-DD_HH-MM-SS.png`；PNG RGBA；**导出完整原始像素**（折叠/半透明也是）；对话框期间屏蔽命令、隐藏工具栏；失败 `"保存对话框失败：…"`，其它错误提示「贴图操作失败」。
- 全局手势与贴图互斥：滚轮/按键落在贴图（含工具栏/对话框）上时手势钩子放行 → `set_native_input_rects`（B1）。
- 关闭均入历史；Stage 退出不入历史。

**A2.3 贴图工具栏**（`pin_toolbar.rs`）
- 独立窗口、置顶、圆角白底；点击不让贴图失去「选中」（非激活）。
- 布局（逻辑 px）：按钮 30×30、色块 26、GAP 2、行 y=5 与 39、左起 8、HEIGHT 74。贴图阶段：第 0 行 7 工具 + 间隔 + 撤销 + 保存 + 复制 + 完成；第 1 行 8 色块 + 调色板 + 间隔 + `−` + `NN%`（宽 42）+ `+`；宽度 ≤384（测试 `layouts_hold_the_core_buttons_in_order`）。行分隔线 y=37 `#e8ecf1`；字体 12px。
- 放置：水平居中于图片；默认图下方 +8，放不下翻到上方 −8，再夹到工作区；缩放比 `min(dpi/96, (工作区宽-16)/基础宽)`（测试 `toolbar_flips_above_taskbar_and_stays_on_negative_coordinate_monitor`）；图片移动/缩放/折叠/裁剪时跟随；每次显示重新定位。
- 图标 lucide：Square/Circle、MoveUpRight/Slash、Pencil、Highlighter、Grid3x3、Type、Eraser、Undo2、Copy、Save、X、Pin、Check、Palette、Minus、Plus；录屏 CircleDot、Settings2。颜色：默认 `#334155`；激活工具/PIN `#1d64d2`；CLOSE `#c83c3c`；DONE/反馈 `#169650`。底色：悬停 `#eef2f7`、激活 `#dbeafe`、按下 `#cbdef5`，圆角 6。调色板按钮右下角当前色小圆点。色块半径 7（悬停 +0.8），当前色 `#2563eb` 1.6px 环，白色块灰描边。
- tooltip 文案见 `tip()`（pin_toolbar.rs:127-150），含 Ctrl+1~6、E、Ctrl+Z、Ctrl+C、Ctrl+S、Esc、Ctrl+T。用 CSS 自绘 tooltip。

**A2.4 标注工具**（`pin_ink.rs`、`pin_draw.rs`）
- 8 色：`#e62828` `#ff8c00` `#ffd600` `#28b446` `#1e78ff` `#9646dc` `#000000` `#ffffff`，默认红。调色板：页内 HSV 选择器，自定义色进程内保留；颜色实时作用于编辑中的文字。
- 尺寸（逻辑 px；文字为字号）：矩形/椭圆 3(1–40)；箭头/直线 3(1–40)；画笔 3(1–40)；记号笔 16(4–80)；马赛克 24(6–120)；文字 20(10–120)；橡皮擦 20(4–120)。
- 选择工具：Ctrl+1 矩形↔椭圆；Ctrl+2 箭头↔直线；其余再次选择=取消；选前落定草稿/文字。贴图阶段工具栏未开时 Ctrl+数字先打开工具栏；单键 E 仅工具栏已开时生效。
- 绘制：形状按下起点/拖动终点/抬起提交；Shift 约束正方/正圆、45° 整数倍；过小丢弃（箭头/直线 <3px、矩形任一边 <2px）；笔类点序列，移动 <1px 不加点；撤销：有草稿先丢草稿，否则弹栈；文字编辑中撤销=取消本次编辑。
- 光栅：矩形空心描边；椭圆点数 `clamp((rx+ry)*0.8,24,400)`；箭头 `head=min(3w+7,len)`、半宽 `0.55*head`、箭杆止于 `0.6*head`、实心三角；圆头圆角抗锯齿；记号笔颜色先提亮 `255-(255-c)*3/5` 再**正片叠底**；马赛克块 `clamp(round(width*0.42),4,48)`，**图片网格对齐**取块均值；橡皮擦恢复原始像素；撤销=从原图重放全部形状。需移植测试：`solid_line_covers_its_center_and_leaves_far_pixels`、`eraser_restores_original_and_rect_is_hollow`、`mosaic_averages_aligned_blocks_and_marker_multiplies`、`arrow_head_is_filled_and_wider_than_the_shaft`、`text_mask_is_clipped_to_canvas`。
- 笔刷反馈圈（白圈 + 深色内外描边，直径=粗细），离开隐藏；光标：文字 IBeam，悬停文字 SIZEALL，其余十字。
- 文字工具：点空白新建（框顶 = y − size*1.33/2）；点已有文字重新编辑（恢复颜色/字号、从列表摘下、可拖动，命中容差 3px）；编辑框蓝 `#0078d7`/白相间虚线（每 4px，外扩 4px）+ 闪烁光标（宽 `max(size/16,1)`）；框内拖动移动、框外点击提交。按键：Enter 提交、Shift+Enter 换行、Esc 提交、Backspace/Delete、←→ Home/End ↑↓、Ctrl+V 纯文本（换行规范化、\t→空格、过滤控制字符）、Ctrl+Z 取消整次编辑、其余 Ctrl+ 组合先提交再交给快捷键；IME。提交：去尾部空白；全空=删除；未修改不产生撤销记录；字体 weight 500、行宽余量 `max(size/8,2)`。用隐藏 `<textarea>` 获得原生 IME。

**A2.5 其他**：窗口标题 `"贴图 · 拖动移动 / 滚轮缩放 / 空格编辑 / 单按 Ctrl 折叠 / Esc 关闭"`；`to_pinned`：落定并取消工具、去暗色背景与控制点、工具栏换贴图布局且**默认收起**、原位、选中。既有 GUI 集成测试场景：`desktop_screenshot_keeps_pin_requested_at_mouse_up`、`desktop_screenshot_toolbar_tracks_crop`、`desktop_pin_toolbar_space_fold_opacity_save_cancel_and_double_click_close`、`staged_crop_coalesces_preview_and_commits_mouse_up_on_a_hidden_window`。

### A3. 录屏（`src-tauri/src/recorder.rs`）
- 单实例 `"已有一个录屏任务"`；live（非冻结）框选，取消直接结束。
- 选区后：蓝色 3px 外圈边框（点击穿透、非激活）+ 控制工具栏；二者**排除出录像**。选区贴近屏幕边缘时那一侧边框向内收。
- 工具栏 290×42、间隔 8；位置：选区下方居中 → 上方 → 右侧（底对齐）→ 左侧 → 选区内底部；夹到工作区。
- 按钮：开始/停止（92×30，「开始录制」→「停止录制」→「正在保存…」禁用）；设置（142×30，`"{清晰度} · {fps} FPS"`，默认 `原始 · 30 FPS`）；取消（30×30 X）。Esc=取消。图标 CircleDot/Square（红）、Settings2、X（红），禁用灰。
- 设置菜单：清晰度 `720p 流畅`/`1080p 高清`/`原始分辨率`；帧率 15/24/30/60/120；录制开始后禁用。
- 边框：空闲 `#2983e8`，录制中 `#ef362e`。
- 停止：按钮禁用「正在保存…」、隐藏边框；编码完成 → 隐藏工具栏 → 保存对话框。取消：录制中返回 `"录屏已取消"` 不导出。
- 参数：区域宽高偶数；输出上限 720p→1280×720、1080p→1920×1080、原始→4096×4096，竖屏互换，只缩不放，偶数 ≥2；任一边 <16 → `"输出画面的宽高至少需要 16 像素，请扩大选区"`。码率 `w*h*fps/{10,7,5}` 夹 750k..60M。H.264/MP4，硬件优先失败回退软件：`"编码器启动失败（{w}×{h}，{fps} FPS），请降低清晰度或帧率"`。墙钟网格帧节拍（超时延长上一帧时长，结尾补齐）；不含光标；无音频。
- 保存：过滤器 `MP4 视频 (*.mp4)`/`GIF 动图 (*.gif)`；默认名 `YYYY-MM-DD HH-MM-SS`；默认 mp4；扩展名必须 mp4/gif `"请使用 .mp4 或 .gif 文件扩展名"`；取消丢弃。导出独立线程，目标目录临时文件 `sync_all` 后原子 persist。GIF：从 MP4 解码，缩放 ≤854×480，约 10fps（100ms 取样），`from_rgb_speed(...,15)`，延迟按 10ms 取整下限 2，无限循环，0 帧 `"录屏没有可导出的 GIF 画面"`。成功 toast `"录屏已保存：{path}"`；失败保留 MP4 并提示 `"保存录屏失败"` + `"原始 MP4 保存在：{path}"`；线程异常 `"录屏线程异常退出"`/`"录屏导出线程异常退出"`；总体 `"录屏失败：{error:#}"`。

### A4. AI 结果卡片（`quickformater.rs`、`quickformater/native/*`）
- 触发：`"AI 动作已删除"`、`"没有可获取选中文本的前台窗口"`、单实例 `"已有 AI 动作正在处理，请稍候"`；endpoint 校验与自动补 `/chat/completions`；模型为空提示；配置错误 → Error 卡片锚点鼠标。
- 锚点与取词并行，锚点最多等 **200ms**：选区矩形（Win UIA TextPattern，沿焦点向上 ≤4 层；mac AX `AXBoundsForRange`）→ 插入符矩形 → 鼠标位置（x±1，高 `10*scale`）；结果 clip 到显示器；仅当目标窗口仍是当前窗口时采用。
- 取词：等修饰键释放（≤700ms）且窗口未变；剪贴板快照 → 复制 → 1s 内等序号变化 → 再等 40ms → 校验所有者 → 读文本 → 还原。失败文案：`"选区所在窗口已切换或修饰键仍按下"`、`"取词过程中窗口或剪贴板已变化"`、`"剪贴板已被其他程序更新，请重试"`、`"没有选中可复制的文字"`；失败 → Info 卡片 2500ms 自动关闭。选文上限 256KB。
- 请求（已跨平台，保持不变）：SSE + JSON、2MB 上限、超时 10s/60s、状态码文案等。
- 结果处理 `complete`（已有测试）：notes 拆分、clean_output；替换模式：结果==原文 → notes 开时 Info「原文已经很自然，无需修改 👍」否则静默；粘贴成功有说明 → Tutor 卡片；粘贴不了 → Result 卡片（正文 + 空行 + 说明）；气泡模式 Result 卡片；流式增量只在非替换模式推送。
- 粘贴替换：窗口未变、active、重新取词确认选区未变 → 写临时文本 → 粘贴 → 500ms → 恢复快照（仍是我们写入时）；粘贴后原文仍被选中视为失败。
- 全局输入观察（仅卡片存在期间）：Esc（非注入，不吞）→ 关闭并取消请求；卡片外任意鼠标键按下 → 关闭（替换模式 pending 时忽略）；滚轮在卡片内 → 卡片滚动。阻塞操作前卸载监视。前台窗口变化 250ms 轮询 → 关闭。
- `show_card(title,text,error)`（HTTP 请求动作用）：光标处弹出，阻塞至关闭。
- 外观：不抢焦点、置顶；浅/深色两套（`theme.rs:19-47`），按系统主题。尺寸：PAD_X 16、PAD_TOP 11、TITLE_H 18、TITLE_GAP 3、PAD_BOTTOM 13；无标题上下 10；MIN_TEXT_W 160、MAX_TEXT_W 370（且 ≤ 工作区宽 − 2*pad − 16）；ANCHOR_GAP 8；圆角 12；SHADOW_PAD 16；最大高 = 工作区高×0.6 可滚动。正文 10.5pt、标题 9pt。
- 标题：Result=动作名（空「AI 结果」）、Tutor「修改说明」、Info 无标题、Error「出错了」；失败「出错了」+错误色；刚复制「已复制 ✓」1400ms；悬停可复制追加弱色 `" · 点击复制"`；流式中标题前 6px 呼吸圆点（1100ms 余弦、最大 0.75）。
- 加载骨架：1–3 条圆角条（高 9，行数 `clamp(view_h/line_h,1,3)`，单行 70%，多行末条 62%），亮带扫过 1400ms、带宽 0.25。
- 点击：Info/Error/不可复制且非流式 → 关闭；可复制（Result/Tutor、非流式、非失败、非空）→ 复制 `text.trim()`，显示「已复制 ✓」；悬停手型。
- 滚动：`delta*line_h*3/120`；到底部自动跟随；滚动条 3px、右 7px、最小高 16、圆角 2。
- 流式：append 规范换行；finish 换最终文本、启动 auto-close，空 → `"AI 返回了空内容"`；fail：空 → 错误信息改 Error，否则追加 `"\n\n⚠ {msg}"`。高度按 estimate 预留**只增不减**，结束收一次。
- 摆放 `place`（popup.rs，纯函数，**8 个单元测试** + `card_top_stays_put_from_loading_to_done`，原样移植）：上→下→右→左；sticky；全放不下的回退；Overlay；夹到工作区；放上方时 pinned_top；极窄退回 Overlay；按收窄宽度重新测量（两遍布局）。

---

## B. 必须保留的原生接口

原则：Windows 实现收敛到 `crates/platform/src/windows/`（可在 Mac 上 `cargo check -p gesture-platform --target x86_64-pc-windows-msvc` 把关）；`src-tauri` 里新代码只用 tauri API + platform API，不出现 `windows::`。

### B1. `crates/platform/src/capture.rs`（公共）+ `windows/capture.rs` + `macos/capture.rs`
```rust
// 桌面单位：Windows = 物理像素；macOS = points（CG 全局，原点左上）
pub struct Monitor { pub id: u32, pub origin: (i32,i32), pub size: (u32,u32),
    pub work_area: (i32,i32,u32,u32), pub pixel_per_unit: f64, pub css_scale: f64, pub primary: bool }
pub fn monitors() -> Result<Vec<Monitor>>;
pub struct Frame { pub width: u32, pub height: u32, pub rgba: Vec<u8> } // 不透明 RGBA top-down，物理像素
pub fn capture_monitor(id: u32) -> Result<Frame>;      // Win BitBlt|CAPTUREBLT；mac CGDisplayCreateImage/SCScreenshotManager
pub fn screen_capture_permitted() -> bool;             // Win 恒 true
pub fn request_screen_capture_permission() -> bool;
pub struct SnapWindow { pub id: u64, pub rect: (i32,i32,u32,u32) }
pub fn snap_windows() -> Vec<SnapWindow>;              // 自上而下已过滤；须在我们自己的窗口显示前调用
pub struct SnapElement { pub rect: (i32,i32,u32,u32), pub priority: u8 }
pub fn snap_elements(window_id: u64, bounds: (i32,i32,u32,u32)) -> Option<mpsc::Receiver<Vec<SnapElement>>>; // 单飞
```
窗口 flag（`window_flags.rs` + win/mac；入参 raw handle，platform 不依赖 tauri）：
```rust
pub enum Level { Normal, Floating, ScreenSaver }
pub struct WindowFlags { pub level: Level, pub all_spaces: bool, pub non_activating: bool, pub no_taskbar: bool }
pub unsafe fn apply_flags(raw: RawWindow, f: WindowFlags);
pub unsafe fn force_foreground(raw: RawWindow);   // Win SetForegroundWindow + AttachThreadInput；mac NSApp.activate + makeKeyAndOrderFront
pub unsafe fn set_frame_atomic(raw: RawWindow, x: i32, y: i32, w: u32, h: u32);
pub fn raise_topmost(raw: RawWindow);
```
- 排除自身窗口于录屏：Tauri `content_protected(true)`；mac 录屏另用 `SCContentFilter(excludingWindows:)` 显式排除（macOS 15+ 可能无视 sharingType none）。
- 剪贴板：`sequence_number()`、`pin_content()`（统一为 **RGBA**，同步文档）、`set_image_rgba(w,h,&[u8])`、`set_text`。
- 手势钩子联动（`input_guard.rs`）：`set_native_input_rects(&[(i32,i32,u32,u32)])`、`set_gestures_suspended(bool)`；替换 windows `hook.rs` 对 `pin::is_at` / `region::is_selecting` 的依赖（mac hook 也要读取）。
- AI 卡片：`selection_anchor() -> Option<Rect>`；`foreground_token() -> u64`；`watch_dismiss(cb: Fn(Dismiss)) -> DismissGuard`（`enum Dismiss { Esc, MouseDownAt(i32,i32) }`，不吞；Win 沿用 hooks.rs；mac NSEvent global monitor）；`Target` 沿用 selection.rs（Win 保留；mac 版第 2 阶段已实现取词/替换）。

### B2. 录屏原生（`src-tauri/src/recorder/` 内部）
```rust
pub struct CaptureSpec { pub rect: (i32,i32,u32,u32), pub out_w: u32, pub out_h: u32, pub fps: u32 }
pub trait FrameSource { fn next(&mut self) -> Result<&[u8]>; }           // top-down BGRA out_w*out_h
pub trait VideoSink { fn push(&mut self, bgra: &[u8], pts_100ns: i64, dur_100ns: i64) -> Result<()>; fn finish(self) -> Result<()>; }
pub fn start_recording(spec: CaptureSpec, quality: Quality, exclude: &[WindowId], cmd: Receiver<Command>) -> Result<TempDir>;
pub fn export_gif(mp4: &Path, out: &mut File) -> Result<()>;
```
- Windows：现有 BitBlt + MF SinkWriter + SourceReader 原样迁入 `recorder/win.rs`（只删 UI）。
- macOS：ScreenCaptureKit（sourceRect、showsCursor=false、minimumFrameInterval、excludingWindows）+ AVAssetWriter(H.264)；GIF 用 AVAssetReader 读 BGRA 帧 → 共享 GIF 编码。缺屏幕录制权限给明确错误。
- 共享 `recorder/common.rs`：`Quality::dimensions/bitrate`（保留测试）、`gif_delay`、`save_recording`（临时文件 + 原子 persist）、`toolbar_position`。`gif`/`tempfile` 移到通用依赖。

### B3. 留在 Rust 的非 UI 逻辑
`Bounds` 校验；贴图历史（落盘 LIFO 20 条、退出清理）；`paste()` 状态机；保存对话框（`tauri-plugin-dialog`）；RTF → runs 解析（字体表、颜色表、`\b \i \fsN \cfN \par`）；AI 请求逻辑。

---

## C. 架构

### C1. 窗口与 Vite 多页（共享 `src/common/*`）
| 页面 | 标签 | 用途 | 属性 |
|---|---|---|---|
| `capture.html` | `capture-<monitorId>` | 冻结截图框选 + Stage 编辑 + 录屏框选 | 透明、无边框、skipTaskbar、ScreenSaver 级置顶、无阴影；尺寸=显示器 |
| `pin.html` | `pin-<id>` | 一张贴图 | 透明、无边框、置顶、skipTaskbar、可聚焦、shadow(true) |
| `toolbar.html` | `pin-toolbar`（单例） | 贴图工具栏 | focusable(false)、置顶 |
| `recorder.html` | `rec-toolbar`、`rec-border`（`?role=`） | 录屏工具栏/边框 | content_protected；border 忽略鼠标、不可聚焦 |
| `card.html` | `card`（单例） | AI 卡片 | focusable(false)、置顶、16px 阴影边距 |
- 页面脚本目录：`src/capture/`、`src/pin/`、`src/ink/`、`src/toolbar/`、`src/recorder/`、`src/card/`、`src/common/`。
- capabilities：新增 `src-tauri/capabilities/native-ui.json`（windows: capture-*、pin-*、pin-toolbar、rec-*、card）。
- 预热：沿用 `overlay.rs` 的 `Phase + generation + ready` 握手；先抓图 → 页加载并回报「首帧已绘制」→ 才 show；空闲销毁省内存。

### C2. IPC（命名空间 `capture:` `pin:` `toolbar:` `rec:` `card:`）
- capture：Rust→页 `capture:session {sid, mode:'screenshot'|'record', monitors, windows, me:{monitorId, css_scale, pixel_per_unit}, frame_url}`；页→Rust `capture_ready(sid, monitor_id)`、`capture_elements(sid, window_id)`、`capture_cancel(sid)`、`capture_done(sid,{monitor_id, rect})`（录屏）、`capture_pin(sid, state)`、`capture_copy`/`capture_save`；Rust→页 `capture:closed`。会话开始/结束 `set_gestures_suspended`。
- pin：`pin_ready(id, generation)`、`pin_sync(id,{shapes,zoom,alpha,folded})`、`pin_copy(id, rgba)`、`pin_save(id, png)`（二进制用 raw body）、`pin_close(id)`、`pin_set_frame(id,x,y,w,h)`；Rust→页 `pin:init {id,url,origin,display_size,zoom,alpha,shapes}`、`pin:flash`、`pin:focus-changed`。Rust→工具栏 `toolbar:state {pinId,tool,alt,color,alpha,feedback,busy,visible}`；工具栏→Rust→pin `toolbar:command {id}`。Rust 管理窗口创建/20 上限/历史/paste 状态机/工具栏定位/`set_native_input_rects`/新贴图强制前台。
- rec：`rec_start/stop/cancel/set_options`；Rust→页 `rec:state {phase:'idle'|'recording'|'saving', fps, quality, error}`。
- card：`card:open {kind,title,text,estimate,streaming,anchor,work,scale,cursor,dark,autoClose}`、`card:append`、`card:finish`、`card:fail`；页→Rust `card_set_rect`、`card_copy(text)`、`card_close()`；Rust 用 channel 汇总 Esc/Outside/Closed 驱动流程（取代 GetMessageW 循环）。

### C3. 图像传输
- 下行：`register_asynchronous_uri_scheme_protocol("ngcap")`，`ngcap://localhost/frame/<sid>/<monitorId>`（Windows 为 `http://ngcap.localhost/...`，用 helper 拼接）；响应原始 RGBA + `X-Width/X-Height`，`no-store`；前端 `fetch → ImageData → putImageData`。不用 base64/PNG。pin 基图由 Rust 持有，`ngcap://localhost/pin/<id>`。
- 上行：raw body invoke（Uint8Array）；保存用页内 `canvas.toBlob('image/png')`。
- 性能：每显示器只传自己的帧；暗化用上层 canvas（遮罩 + evenodd 挖洞 + 2px 边框），鼠标移动只重绘上层；编辑分 committed/draft 两层 canvas；像素操作限制在包围盒。

### C4. 前端要点
文字编辑用隐藏 textarea；调色板页内 HSV；工具栏同一 TS 组件两处宿主（capture 页内 Stage、toolbar.html 贴图），按钮列表从 `STAGING_ITEMS/PINNED_ITEMS` 转数据；缩放=窗口尺寸 + CSS；折叠 64×64 窗口显示中央裁块；不透明度 CSS opacity；拖动 `startDragging()`，双击自检；RTF 文字用 Canvas measureText 折行，不要用 SVG foreignObject。

### C5. 全屏层 / 焦点
- Windows：窗口=显示器矩形（物理），ScreenSaver 级置顶盖过任务栏；canvas 后备尺寸=CSS×dpr。
- macOS：level screenSaver、collectionBehavior canJoinAllSpaces|fullScreenAuxiliary|stationary|ignoresCycle；应用是 Accessory，需要 `NSApp.activate` 才收键盘；points + canvas ×2。
- 会话开始对光标所在显示器窗口 force_foreground；会话状态在 Rust，页面是无状态视图。
- 非激活窗口：focusable(false) + apply_flags(non_activating)；mac 若仍抢焦点回退 `tauri-nspanel`（NSPanel nonactivatingPanel）。

### C6. mac 权限
屏幕录制（抓图/录屏）、辅助功能（AX 吸附、全局监视、取词、CGEventTap）；缺失时明确 toast 并请求权限。

---

## D. 工作包

- **WP0 脚手架（先做，独占共享文件）**：`vite.config.ts` 新入口、`package.json`（vitest、test 脚本）、`tauri.conf.json`/`tauri.macos.conf.json`（macOSPrivateApi）、`capabilities/native-ui.json`、`src-tauri/Cargo.toml`（macos-private-api、dialog 插件通用化、gif/tempfile 通用化）、`main.rs` 的 mod 声明与 `generate_handler!` 占位注册、空 html 与 `src/common/{ipc.ts,types.ts,geometry.ts,protocol.ts}`、空 Rust 模块 `capture/`、`pin/`（新目录，旧 pin.rs 暂留）、`recorder/`、`quickformater/card/`，platform 新文件的签名 stub（B1）。验收：tsc、vite build、cargo build（mac）、platform Windows 目标 check。
- **WP-A 平台原语（`crates/platform`）**：capture.rs + win/mac（从 region.rs/region_elements.rs 抽出）、window_flags、input_guard（windows hook.rs 最小改动 + mac hook 读取）、clipboard RGBA 化、selection_anchor/watch_dismiss/foreground_token（新文件）。测试：monitors、capture 尺寸、剪贴板往返（保存还原用户剪贴板）、吸附过滤/优先级纯函数；`examples/capture_dump.rs`。
- **WP-B 截图/框选会话**：`src-tauri/src/capture/*`、`capture.html`、`src/capture/*`；会话状态机、ngcap 协议、逐显示器窗口与首帧握手、吸附命中 TS 移植、框选交互与绘制、控制点、录屏模式输出 `capture_done`；`RestoreOverlay`+80ms 搬入。vitest：rectangle、hover、优先级、阈值 6/最小边 16/resized_crop、坐标换算。
- **WP-C 标注引擎 + 工具栏组件（纯 TS）**：`src/ink/*`、`src/toolbar/*`；`InkEditor` 接口：
  ```ts
  interface InkEditor {
    mount(host: HTMLElement, base: ImageData | ImageBitmap, opts: {scale: number}): void
    command(id: ToolbarCommandId): void
    pointer(ev: NormalizedPointer): void
    key(ev: KeyboardEvent): boolean
    wheel(delta: number): boolean
    export(): {rgba: Uint8ClampedArray; w: number; h: number; shapes: Shape[]}
    state(): {tool; alt; color; marked: boolean; editing: boolean}
    on(event: 'change'|'state'|'copy'|'save'|'pin'|'close'|'done', cb): void
  }
  ```
  vitest 移植 pin_draw/pin_ink/pin_toolbar 测试；浏览器 playground 页。
- **WP-P 贴图窗口 + 剪贴板贴图 + 历史**：`src-tauri/src/pin/*`（取代 pin.rs）、`pin.html`、`toolbar.html`、`src/pin/*`；`action.rs` Pin 分支改调用新模块。cargo test 历史/paste 状态机/near_cursor/Bounds/RTF；vitest 缩放公式、折叠往返、Ctrl 单按、alpha。
- **WP-R 录屏**：`src-tauri/src/recorder/*`、`recorder.html`、`src/recorder/*`；Win 编码搬迁、mac SCK+AVAssetWriter；cargo test Quality/bitrate/gif_delay/toolbar_position/save_recording。
- **WP-Q AI 卡片**：`src-tauri/src/quickformater/card/*`、`card.html`、`src/card/*`；`place()` 8 测试 + pinned_top；控制器事件顺序测试；保持 quickformater 既有测试。
- 联调顺序：WP0 → A → (B ∥ C ∥ R ∥ Q) → P → 删除旧 Windows GUI 代码（`windows/{region,region_elements,pin,pin_draw,pin_icons,pin_ink,pin_rich,pin_text,pin_toolbar}.rs`、旧 recorder UI、`quickformater/native/*`），保留 selection.rs 的 Windows 取词/粘贴。

## E. 风险（各 WP 内优先验证）
1. mac `focusable(false)` 非激活窗口（回退 tauri-nspanel）。
2. mac 透明窗口在全屏应用/多 Space 下的层级。
3. macOS 15+ SCK 对 sharingType none（用 excludingWindows）。
4. WebView2 透明窗口命中、`startDragging` 后双击检测。
5. 非激活窗口里取色（已选页内 HSV）。
6. 5K 大图 fetch + putImageData 首帧 <150ms。
7. 光栅器 4K 重放耗时（不达标切 WASM）。
8. mac 全局 Esc/点击监视需辅助功能权限；无权限时卡片降级为点击关闭。
