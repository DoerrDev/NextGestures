import { appearanceGuide } from './appearance'
import { getLang } from '../i18n'
import { SKIN_HOOKS } from './hooks'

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
const hooks = (col: 1 | 2 | 3) => SKIN_HOOKS.map((v) => `${v[0].padEnd(40)}${v[col]}`).join('\n')

const ZH_CN = (dir: string, style: string) => `你是一名 UI 设计师，请为桌面应用 NextGestures（鼠标手势工具，Tauri + React）设计一套皮肤。

## 我想要的风格
${style || '<在这里描述你想要的风格，例如：温暖的复古报纸风，米黄底色，墨黑文字，铁锈红强调色>'}

## 皮肤目录
${dir}

在这个目录下新建一个文件夹（名字用英文小写加连字符，如 retro-paper），里面放：
- skin.json  元信息和特效
- skin.css   样式
- assets/    可选，放背景纹理或字体，CSS 里用相对路径 url("assets/xxx.png") 引用（单个文件不超过 2 MB）

skin.json 格式：
{
  "name": "显示名称",
  "author": "作者",
  "description": "一句话描述",
  "base": "light",
  "effects": {
    "click": { "type": "ripple", "color": "var(--accent)" },
    "background": { "type": "particles", "color": "#00e0d0", "count": 36, "speed": 1, "opacity": 0.5 },
    "transition": "rise"
  }
}
base 填 light 或 dark，决定这套皮肤的基础明暗。effects 可以整个省略，也可以只写其中几项。

## skin.css 规则
1. 主要通过覆盖 CSS 变量改外观，写在 :root { } 里。
2. 想同时支持另一种明暗，再写一段 :root[data-theme='dark'] { }（或 'light'），用户就能在设置里切换明暗。
3. 可以给下面列出的组件加背景、边框、圆角、阴影、渐变、hover / :active 效果、transition 和 @keyframes 动画。
   不要改 width/height/display/position/margin/padding 等布局属性，也不要隐藏任何元素。
4. 动画只用 transform、opacity、filter、box-shadow、颜色这类属性；无限循环的动画最多一两处，而且要慢、要轻。
   窗口看不见时程序会自动暂停动画，系统开启「减少动态效果」时会自动关掉动画，不用自己处理。
5. 不支持 JavaScript。不要 @import，也不要引用网络地址或皮肤文件夹以外的文件，这些都会被程序自动去掉。
6. 正文和背景的对比度至少 4.5:1，--accent 上的 --on-accent 文字也要清晰。

## 可覆盖的变量
${vars(1)}

## 可以加样式的组件（这些选择器会长期保持不变）
${hooks(1)}

## 特效（写在 skin.json 的 effects 里，由程序实现，只能选种类和调参数）
click        点击按钮时的涟漪。{ "type": "ripple", "color": 颜色 }，也可以简写成 "ripple"
background   内容区的动态背景，画在卡片下面。
             type: particles（漂浮的点和连线）| stars（闪烁的星点）| bubbles（上升的气泡）
             color: 颜色；count: 5~80；speed: 0.1~3；opacity: 0.05~1
transition   切换页面时的动画：fade（淡入）| rise（淡入并上浮）
颜色只能写 #hex、rgb()、hsl()、颜色名或 var(--变量)。
用户可以在设置里关掉特效，所以不要让皮肤依赖特效才能看清。

## 交付
直接把文件写进上面的目录（或者把完整内容给我）。
写完后我会在 NextGestures「设置 → 外观」里点「重新加载」查看效果；如果出错，界面会提示是哪一行，我会把报错发给你。`

const ZH_TW = (dir: string, style: string) => `你是一名 UI 設計師，請為桌面應用程式 NextGestures（滑鼠手勢工具，Tauri + React）設計一套佈景主題。

## 我想要的風格
${style || '<在這裡描述你想要的風格，例如：溫暖的復古報紙風，米黃底色，墨黑文字，鐵鏽紅強調色>'}

## 佈景主題資料夾
${dir}

在這個資料夾下新增一個資料夾（名稱用英文小寫加連字號，如 retro-paper），裡面放：
- skin.json  中繼資料和特效
- skin.css   樣式
- assets/    選用，放背景紋理或字型，CSS 裡用相對路徑 url("assets/xxx.png") 引用（單一檔案不超過 2 MB）

skin.json 格式：
{
  "name": "顯示名稱",
  "author": "作者",
  "description": "一句話描述",
  "base": "light",
  "effects": {
    "click": { "type": "ripple", "color": "var(--accent)" },
    "background": { "type": "particles", "color": "#00e0d0", "count": 36, "speed": 1, "opacity": 0.5 },
    "transition": "rise"
  }
}
base 填 light 或 dark，決定這套佈景主題的基礎明暗。effects 可以整個省略，也可以只寫其中幾項。

## skin.css 規則
1. 主要透過覆寫 CSS 變數改變外觀，寫在 :root { } 裡。
2. 想同時支援另一種明暗，再寫一段 :root[data-theme='dark'] { }（或 'light'），使用者就能在設定裡切換明暗。
3. 可以為下面列出的元件加背景、邊框、圓角、陰影、漸層、hover / :active 效果、transition 和 @keyframes 動畫。
   不要改 width/height/display/position/margin/padding 等版面屬性，也不要隱藏任何元素。
4. 動畫只用 transform、opacity、filter、box-shadow、顏色這類屬性；無限循環的動畫最多一兩處，而且要慢、要輕。
   視窗看不見時程式會自動暫停動畫，系統開啟「減少動態效果」時會自動關閉動畫，不用自己處理。
5. 不支援 JavaScript。不要 @import，也不要引用網路位址或佈景主題資料夾以外的檔案，這些都會被程式自動移除。
6. 內文與背景的對比度至少 4.5:1，--accent 上的 --on-accent 文字也要清楚。

## 可覆寫的變數
${vars(2)}

## 可以加樣式的元件（這些選擇器會長期保持不變）
${hooks(2)}

## 特效（寫在 skin.json 的 effects 裡，由程式實作，只能選種類和調參數）
click        點擊按鈕時的漣漪。{ "type": "ripple", "color": 顏色 }，也可以簡寫成 "ripple"
background   內容區的動態背景，畫在卡片下面。
             type: particles（漂浮的點和連線）| stars（閃爍的星點）| bubbles（上升的氣泡）
             color: 顏色；count: 5~80；speed: 0.1~3；opacity: 0.05~1
transition   換頁時的動畫：fade（淡入）| rise（淡入並上浮）
顏色只能寫 #hex、rgb()、hsl()、顏色名稱或 var(--變數)。
使用者可以在設定裡關閉特效，所以不要讓佈景主題依賴特效才能看清楚。

## 交付
直接把檔案寫進上面的資料夾（或者把完整內容給我）。
完成後我會在 NextGestures「設定 → 外觀」裡點「重新載入」查看效果；如果出錯，介面會提示是哪一行，我會把錯誤訊息傳給你。`

const EN = (dir: string, style: string) => `You are a UI designer. Please design a skin for the desktop app NextGestures (a mouse gesture tool built with Tauri + React).

## The style I want
${style || '<describe the style you want here, e.g. a warm vintage newspaper look: cream background, ink-black text, rust-red accent>'}

## Skins folder
${dir}

Create a new folder inside it (lowercase with hyphens, e.g. retro-paper) containing:
- skin.json  metadata and effects
- skin.css   styles
- assets/    optional textures or fonts, referenced from CSS with relative paths like url("assets/xxx.png") (max 2 MB per file)

skin.json format:
{
  "name": "Display name",
  "author": "Author",
  "description": "One-line description",
  "base": "light",
  "effects": {
    "click": { "type": "ripple", "color": "var(--accent)" },
    "background": { "type": "particles", "color": "#00e0d0", "count": 36, "speed": 1, "opacity": 0.5 },
    "transition": "rise"
  }
}
Set base to light or dark; it decides the skin's base appearance. effects is optional, and any of its entries can be left out.

## skin.css rules
1. Change the look mainly by overriding CSS variables inside :root { }.
2. To also support the other appearance, add a :root[data-theme='dark'] { } (or 'light') block; users can then switch light/dark in settings.
3. You may give the components listed below backgrounds, borders, radii, shadows, gradients, hover / :active effects, transitions and @keyframes animations.
   Do not change layout properties such as width/height/display/position/margin/padding, and do not hide any element.
4. Animate only transform, opacity, filter, box-shadow and colors. Use at most one or two infinite animations, and keep them slow and subtle.
   The app pauses animations automatically while the window is not visible, and turns them off when the system asks to reduce motion.
5. JavaScript is not supported. Do not @import, and do not reference network URLs or files outside the skin folder; the app strips them out.
6. Body text must have at least 4.5:1 contrast with its background, and --on-accent text must be readable on --accent.

## Variables you can override
${vars(3)}

## Components you can style (these selectors are kept stable)
${hooks(3)}

## Effects (in "effects" in skin.json; built into the app, you only pick a type and tune it)
click        ripple when a button is clicked. { "type": "ripple", "color": color }, or just "ripple"
background   animated background of the content area, drawn under the cards.
             type: particles (floating dots with links) | stars (twinkling dots) | bubbles (rising bubbles)
             color: a color; count: 5-80; speed: 0.1-3; opacity: 0.05-1
transition   page change animation: fade | rise (fade in while moving up)
Colors must be #hex, rgb(), hsl(), a color name or var(--variable).
Users can turn effects off in settings, so the skin must still look right without them.

## Delivery
Write the files directly into the folder above (or give me their full contents).
I will then click "Reload" in NextGestures under Settings → Appearance. If something is wrong, the app shows which line failed and I will send you the error.`

export function buildSkinPrompt(dir: string, style: string): string {
  const s = style.trim()
  const lang = getLang()
  const intro = lang === 'en' ? 'Optional skin.json appearance fields. Omit fields to inherit user settings. Example'
    : lang === 'zh-TW' ? 'skin.json 可選的 appearance 欄位。省略欄位即可沿用使用者設定。範例'
    : 'skin.json 可选的 appearance 字段。省略字段即可沿用用户设置。示例'
  const prompt = lang === 'en' ? EN(dir, s) : lang === 'zh-TW' ? ZH_TW(dir, s) : ZH_CN(dir, s)
  return prompt + '\n\n' + intro + '\n{"appearance":{"trailColor":"#c83936","hintRadius":10}}\n' + appearanceGuide()
}
