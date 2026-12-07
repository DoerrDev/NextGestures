import { getLang } from '../i18n'

/** 可覆盖的变量：[变量, 简体说明, 繁体说明, 英文说明] */
const VARS: [string, string, string, string][] = [
  ['--bg', '主内容区背景', '主內容區背景', 'main content background'],
  ['--mica', '窗口最底层、左侧导航背景', '視窗最底層、左側導覽背景', 'window base / left navigation background'],
  ['--mica-a / --mica-b', '窗口背景上的两团柔光（rgba）', '視窗背景上的兩團柔光（rgba）', 'two soft glows on the window background (rgba)'],
  ['--surface', '卡片、列表、弹窗背景', '卡片、清單、對話框背景', 'cards, lists, dialogs'],
  ['--surface-2', '次级背景（输入框、分组底色）', '次級背景（輸入框、分組底色）', 'secondary background (inputs, groups)'],
  ['--hover', '悬停背景', '滑鼠懸停背景', 'hover background'],
  ['--line / --line-strong', '分隔线 / 强调边框', '分隔線 / 強調邊框', 'dividers / stronger borders'],
  ['--text', '主文字', '主文字', 'primary text'],
  ['--text-2 / --text-3 / --text-4', '次要文字 / 提示文字 / 禁用文字', '次要文字 / 提示文字 / 停用文字', 'secondary / hint / disabled text'],
  ['--accent', '主题色（选中、主按钮）', '主題色（選取、主按鈕）', 'accent (selection, primary buttons)'],
  ['--accent-soft / --accent-line', '主题色浅底 / 主题色描边', '主題色淺底 / 主題色描邊', 'soft accent background / accent border'],
  ['--on-accent', '主题色上的文字', '主題色上的文字', 'text on accent'],
  ['--ok / --warn / --danger', '状态色', '狀態色', 'status colors'],
  ['--warn-soft / --danger-soft', '状态色浅底', '狀態色淺底', 'soft status backgrounds'],
  ['--c-key / --c-url / --c-app / --c-ai / --c-tool', '五类动作的标签色', '五類動作的標籤色', 'tag colors of the five action types'],
  ['--subtle / --subtle-2', '半透明叠层（rgba）', '半透明疊層（rgba）', 'translucent overlays (rgba)'],
  ['--grid / --grid-2', '手势画布网格线（rgba）', '手勢畫布格線（rgba）', 'gesture canvas grid lines (rgba)'],
  ['--r / --r-lg', '小 / 大圆角', '小 / 大圓角', 'small / large corner radius'],
  ['--shadow / --shadow-lg', '普通 / 浮层阴影', '一般 / 浮層陰影', 'regular / floating shadow'],
  ['--sans / --display / --mono', '字体栈（只用系统字体或 assets 里的字体）', '字型堆疊（只用系統字型或 assets 裡的字型）', 'font stacks (system fonts or fonts in assets only)'],
]

const vars = (col: 1 | 2 | 3) => VARS.map((v) => `${v[0].padEnd(48)}${v[col]}`).join('\n')

const ZH_CN = (dir: string, style: string) => `你是一名 UI 设计师，请为桌面应用 NextGestures（鼠标手势工具，Tauri + React）设计一套皮肤。

## 我想要的风格
${style || '<在这里描述你想要的风格，例如：温暖的复古报纸风，米黄底色，墨黑文字，铁锈红强调色>'}

## 皮肤目录
${dir}

在这个目录下新建一个文件夹（名字用英文小写加连字符，如 retro-paper），里面放：
- skin.json  元信息
- skin.css   样式
- assets/    可选，放背景纹理或字体，CSS 里用相对路径 url("assets/xxx.png") 引用（单个文件不超过 2 MB）

skin.json 格式：
{
  "name": "显示名称",
  "author": "作者",
  "description": "一句话描述",
  "base": "light"
}
base 填 light 或 dark，决定这套皮肤的基础明暗。

## skin.css 规则
1. 主要通过覆盖 CSS 变量改外观，写在 :root { } 里。
2. 想同时支持另一种明暗，再写一段 :root[data-theme='dark'] { }（或 'light'），用户就能在设置里切换明暗。
3. 可以少量微调组件（背景、边框、圆角、阴影），但不要改 width/height/display/position/margin/padding 等布局属性，也不要隐藏任何元素。
4. 不要 @import 或引用网络资源。
5. 正文和背景的对比度至少 4.5:1，--accent 上的 --on-accent 文字也要清晰。

## 可覆盖的变量
${vars(1)}

## 交付
直接把文件写进上面的目录（或者把完整内容给我）。
写完后我会在 NextGestures「设置 → 外观」里点「重新加载」查看效果；如果出错，界面会提示是哪一行，我会把报错发给你。`

const ZH_TW = (dir: string, style: string) => `你是一名 UI 設計師，請為桌面應用程式 NextGestures（滑鼠手勢工具，Tauri + React）設計一套佈景主題。

## 我想要的風格
${style || '<在這裡描述你想要的風格，例如：溫暖的復古報紙風，米黃底色，墨黑文字，鐵鏽紅強調色>'}

## 佈景主題資料夾
${dir}

在這個資料夾下新增一個資料夾（名稱用英文小寫加連字號，如 retro-paper），裡面放：
- skin.json  中繼資料
- skin.css   樣式
- assets/    選用，放背景紋理或字型，CSS 裡用相對路徑 url("assets/xxx.png") 引用（單一檔案不超過 2 MB）

skin.json 格式：
{
  "name": "顯示名稱",
  "author": "作者",
  "description": "一句話描述",
  "base": "light"
}
base 填 light 或 dark，決定這套佈景主題的基礎明暗。

## skin.css 規則
1. 主要透過覆寫 CSS 變數改變外觀，寫在 :root { } 裡。
2. 想同時支援另一種明暗，再寫一段 :root[data-theme='dark'] { }（或 'light'），使用者就能在設定裡切換明暗。
3. 可以少量微調元件（背景、邊框、圓角、陰影），但不要改 width/height/display/position/margin/padding 等版面屬性，也不要隱藏任何元素。
4. 不要 @import 或引用網路資源。
5. 內文與背景的對比度至少 4.5:1，--accent 上的 --on-accent 文字也要清楚。

## 可覆寫的變數
${vars(2)}

## 交付
直接把檔案寫進上面的資料夾（或者把完整內容給我）。
完成後我會在 NextGestures「設定 → 外觀」裡點「重新載入」查看效果；如果出錯，介面會提示是哪一行，我會把錯誤訊息傳給你。`

const EN = (dir: string, style: string) => `You are a UI designer. Please design a skin for the desktop app NextGestures (a mouse gesture tool built with Tauri + React).

## The style I want
${style || '<describe the style you want here, e.g. a warm vintage newspaper look: cream background, ink-black text, rust-red accent>'}

## Skins folder
${dir}

Create a new folder inside it (lowercase with hyphens, e.g. retro-paper) containing:
- skin.json  metadata
- skin.css   styles
- assets/    optional textures or fonts, referenced from CSS with relative paths like url("assets/xxx.png") (max 2 MB per file)

skin.json format:
{
  "name": "Display name",
  "author": "Author",
  "description": "One-line description",
  "base": "light"
}
Set base to light or dark; it decides the skin's base appearance.

## skin.css rules
1. Change the look mainly by overriding CSS variables inside :root { }.
2. To also support the other appearance, add a :root[data-theme='dark'] { } (or 'light') block; users can then switch light/dark in settings.
3. Small component tweaks (backgrounds, borders, radii, shadows) are fine, but do not change layout properties such as width/height/display/position/margin/padding, and do not hide any element.
4. Do not @import or reference anything from the network.
5. Body text must have at least 4.5:1 contrast with its background, and --on-accent text must be readable on --accent.

## Variables you can override
${vars(3)}

## Delivery
Write the files directly into the folder above (or give me their full contents).
I will then click "Reload" in NextGestures under Settings → Appearance. If something is wrong, the app shows which line failed and I will send you the error.`

export function buildSkinPrompt(dir: string, style: string): string {
  const s = style.trim()
  const lang = getLang()
  return lang === 'en' ? EN(dir, s) : lang === 'zh-TW' ? ZH_TW(dir, s) : ZH_CN(dir, s)
}
