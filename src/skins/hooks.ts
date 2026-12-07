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

/** 选择器里出现的所有 class 名，测试用 */
export function hookClasses(): string[] {
  const out = new Set<string>()
  for (const [sel] of SKIN_HOOKS) for (const m of sel.matchAll(/\.([a-z][\w-]*)/g)) out.add(m[1])
  return [...out]
}
