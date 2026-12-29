/**
 * 对皮肤公开的组件选择器。写进 AI 提示词，皮肤可以放心给它们加样式和动效。
 * 这些 class 名是对外承诺：重构界面时不要改名，改了要同步这里（skins.test.ts 会检查它们还在 styles.css 里）。
 */

/** [选择器, 简体说明, 繁体说明, 英文说明] */
export const SKIN_HOOKS: [string, string, string, string][] = [
  ['.hero / .hero.rec', '录制画布 / 录制中', '錄製畫布 / 錄製中', 'gesture canvas / recording'],
  ['.cv-live / .cv-main', '实时笔迹 / 回放笔迹', '即時筆跡 / 回放筆跡', 'live / replay stroke'],
  ['.p-main / .p-head', '列表笔迹 / 方向箭头', '清單筆跡 / 方向箭頭', 'list stroke / arrowhead'],
  ['.app', '整个窗口', '整個視窗', 'the whole window'],
  ['.nav', '左侧导航栏', '左側導覽列', 'left navigation bar'],
  ['.nav .nv / .nv.on', '导航项 / 当前页', '導覽項目 / 目前頁面', 'navigation item / current page'],
  ['.content', '右侧内容区', '右側內容區', 'right content area'],
  ['.toolbar', '手势页顶部工具栏', '手勢頁頂部工具列', 'toolbar on the gestures page'],
  ['.search', '搜索框', '搜尋框', 'search box'],
  ['.fchip / .fchip.on', '筛选标签 / 选中', '篩選標籤 / 選取', 'filter chip / selected'],
  ['.g-row / .g-row.on', '手势列表的一行 / 选中', '手勢清單的一列 / 選取', 'gesture list row / selected'],
  ['.pane', '右侧手势详情面板', '右側手勢詳細面板', 'gesture detail panel on the right'],
  ['.btn-primary', '主按钮', '主按鈕', 'primary button'],
  ['.btn-outline', '次按钮（带边框）', '次按鈕（有邊框）', 'secondary button (outlined)'],
  ['.btn-ghost / .btn-icon', '无边框按钮 / 图标按钮', '無邊框按鈕 / 圖示按鈕', 'borderless button / icon button'],
  ['.seg / .seg button.on', '分段切换 / 当前段', '分段切換 / 目前段', 'segmented control / current segment'],
  ['.switch.on / .sp-sw.on', '开关（打开时）', '開關（開啟時）', 'toggle switch (when on)'],
  ['.menu / .menu button', '下拉菜单 / 菜单项', '下拉選單 / 選單項目', 'dropdown menu / menu item'],
  ['.mask / .dialog', '弹窗遮罩 / 弹窗', '對話框遮罩 / 對話框', 'dialog backdrop / dialog'],
  ['.toast', '底部提示条', '底部提示列', 'bottom toast'],
  ['.sp-page / .sp-tabs / .sp-tab.on', '设置页 / 设置侧栏 / 当前设置项', '設定頁 / 設定側欄 / 目前設定項目', 'settings page / settings sidebar / current settings tab'],
  ['.sp-card / .sp-row', '设置分组卡片 / 设置行', '設定分組卡片 / 設定列', 'settings group card / settings row'],
]

/**
 * 浮层窗口（托盘菜单、截图、标注工具栏、贴图、录屏条）的令牌：[变量, 简体, 繁体, 英文]。
 * 默认值和映射在 float.css，括号里是没写时沿用的主窗口变量。
 */
export const FLOAT_VARS: [string, string, string, string][] = [
  ['--float-bg / --float-bg-2', '浮层背景 / 次级底色（← --surface / --surface-2）', '浮動視窗背景 / 次級底色（← --surface / --surface-2）', 'panel / secondary background (← --surface / --surface-2)'],
  ['--float-hover / --float-active', '悬停 / 按下（← --hover / --subtle-2）', '懸停 / 按下（← --hover / --subtle-2）', 'hover / pressed (← --hover / --subtle-2)'],
  ['--float-line / --float-line-strong', '分隔线 / 边框（← --line / --line-strong）', '分隔線 / 邊框（← --line / --line-strong）', 'dividers / borders (← --line / --line-strong)'],
  ['--float-text / --float-text-2', '文字 / 次要文字（← --text / --text-3）', '文字 / 次要文字（← --text / --text-3）', 'text / secondary text (← --text / --text-3)'],
  ['--float-accent / --float-accent-soft / --float-on-accent', '强调色 / 选中底色 / 强调色上的文字（← --accent …）', '強調色 / 選取底色 / 強調色上的文字（← --accent …）', 'accent / selected background / text on accent (← --accent …)'],
  ['--float-ok / --float-danger', '完成 / 关闭、退出（← --ok / --danger）', '完成 / 關閉、結束（← --ok / --danger）', 'done / close, quit (← --ok / --danger)'],
  ['--float-rec / --float-on-rec', '录制按钮和录制中边框 / 按钮文字', '錄製按鈕和錄製中邊框 / 按鈕文字', 'record button and recording border / its text'],
  ['--float-frame', '截图选区、贴图选中、录屏边框（← --accent）', '截圖選區、貼圖選取、錄影邊框（← --accent）', 'screenshot selection, selected pin, recording frame (← --accent)'],
  ['--float-tip-bg / --float-tip-text', '提示气泡（← --text / --surface 反色）', '提示氣泡（← --text / --surface 反色）', 'tooltips and status bubbles (← inverted --text / --surface)'],
  ['--float-radius / --float-radius-sm', '大 / 小圆角（← --r-lg / --r）', '大 / 小圓角（← --r-lg / --r）', 'large / small radius (← --r-lg / --r)'],
  ['--float-shadow / --float-font', '浮层阴影 / 字体（← --shadow-lg / --sans）', '浮層陰影 / 字型（← --shadow-lg / --sans）', 'shadow / font (← --shadow-lg / --sans)'],
]

/** 浮层窗口里对皮肤公开的选择器，同样是对外承诺（skins.test.ts 会检查它们还在各自的样式表里） */
export const FLOAT_HOOKS: [string, string, string, string][] = [
  ["[data-float='ai'] .ai-card", 'AI 卡片', 'AI 卡片', 'AI card'],
  ['.ai-header / .ai-orb / .ai-art', '标题栏 / 标志 / 装饰位（data-skin-slot: ai-header、ai-background）', '標題列 / 標誌 / 裝飾位（data-skin-slot: ai-header、ai-background）', 'header / orb / decoration (data-skin-slot: ai-header, ai-background)'],
  ['.ai-question / .ai-answer / .ai-actions', '提问气泡 / 回答 / 操作区', '提問氣泡 / 回答 / 操作區', 'question / answer / actions'],
  ['.ai-composer / .ai-send', '输入框 / 发送按钮', '輸入框 / 傳送按鈕', 'composer / send button'],
  ["[data-float='tray'] .tm", '托盘菜单', '系統匣選單', 'tray menu'],
  ['.tm-head / .tm-status', '托盘菜单头部 / 运行状态', '系統匣選單標頭 / 執行狀態', 'tray menu header / running status'],
  ['.tm-item / .tm-switch / .tm-quit', '菜单项 / 开关 / 退出项', '選單項目 / 開關 / 結束項目', 'menu item / switch / quit item'],
  ['.ng-ink-toolbar / .ng-ink-button', '截图、贴图的标注工具栏 / 工具按钮', '截圖、貼圖的標註工具列 / 工具按鈕', 'annotation toolbar / tool button'],
  ['.ng-ink-tip', '工具栏提示', '工具列提示', 'toolbar tooltip'],
  ['.record-toolbar / .record-actions .primary', '录屏条 / 开始录制按钮', '錄影條 / 開始錄製按鈕', 'recording bar / record button'],
  ['.record-border', '录屏区域边框', '錄影區域邊框', 'recording region frame'],
  ['.grip / #status', '截图选区拖拽点 / 截图提示', '截圖選區拖曳點 / 截圖提示', 'selection handles / screenshot status'],
]

/** 选择器里出现的所有 class 名，测试用 */
export function hookClasses(hooks = SKIN_HOOKS): string[] {
  const out = new Set<string>()
  for (const [sel] of hooks) for (const m of sel.matchAll(/\.([a-z][\w-]*)/g)) out.add(m[1])
  return [...out]
}
