import { appearanceGuide } from './appearance'
import { getLang } from '../i18n'
import { FLOAT_HOOKS, FLOAT_VARS, SKIN_HOOKS } from './hooks'
import { BRUSH_IDS, MAX_LIFETIME, type BrushId } from './brushes'
import { presetTrails } from './presets'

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
const floatVars = (col: 1 | 2 | 3) => FLOAT_VARS.map((v) => `${v[0].padEnd(48)}${v[col]}`).join('\n')
const floatHooks = (col: 1 | 2 | 3) => FLOAT_HOOKS.map((v) => `${v[0].padEnd(48)}${v[col]}`).join('\n')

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

## 浮层窗口（托盘菜单、截图、标注工具栏、贴图、录屏条）
这些小窗口不加载主窗口样式，只认下面的 --float-* 令牌。不写也行：它们默认取你在 :root 里写的 --surface、--accent、--text 等变量。
想单独定制，就在 :root（和 :root[data-theme='dark']）里写 --float-*；要给浮层加专门的样式，选择器必须以 [data-float] 开头，
例如 [data-float='tray'] .tm { ... }，这类规则只在浮层生效，不影响主窗口。浮层窗口是透明的，不要给 html/body 设背景。
${floatVars(1)}

可以加样式的浮层组件：
${floatHooks(1)}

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
写完后，NextGestures「设置 → 外观」会自动刷新皮肤列表，我会在那里查看效果；如果出错，界面会提示是哪一行，我会把报错发给你。`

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

## 浮動視窗（系統匣選單、截圖、標註工具列、貼圖、錄影條）
這些小視窗不載入主視窗樣式，只認下面的 --float-* 令牌。不寫也可以：它們預設取你在 :root 裡寫的 --surface、--accent、--text 等變數。
想單獨自訂，就在 :root（和 :root[data-theme='dark']）裡寫 --float-*；要給浮動視窗加專屬樣式，選擇器必須以 [data-float] 開頭，
例如 [data-float='tray'] .tm { ... }，這類規則只在浮動視窗生效，不影響主視窗。浮動視窗是透明的，不要給 html/body 設背景。
${floatVars(2)}

可以加樣式的浮動視窗元件：
${floatHooks(2)}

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
完成後，NextGestures「設定 → 外觀」會自動更新佈景主題清單，我會在那裡查看效果；如果出錯，介面會提示是哪一行，我會把錯誤訊息傳給你。`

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

## Floating windows (tray menu, screenshot, annotation toolbar, pinned images, recording bar)
These small windows don't load the main window styles; they only read the --float-* tokens below. You can skip them:
by default they reuse --surface, --accent, --text and the other variables you set in :root.
To tune them separately, set --float-* in :root (and :root[data-theme='dark']). Rules just for these windows must start with
[data-float], e.g. [data-float='tray'] .tm { ... }; they never affect the main window. These windows are transparent, so don't give html/body a background.
${floatVars(3)}

Floating components you can style:
${floatHooks(3)}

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
The skin list in NextGestures under Settings → Appearance refreshes automatically, and I will preview the skin there. If something is wrong, the app shows which line failed and I will send you the error.`

/** 笔刷目录：[简体, 繁体, 英文]，写明点缀色的用途，方便 AI 搭配颜色 */
const BRUSH_INFO: Record<BrushId, [string, string, string]> = {
  solid: ['实线：普通实线，不写 trailBrush 时就是它', '實線：普通實線，不寫 trailBrush 時就是它', 'solid: a plain solid line, used when trailBrush is omitted'],
  comet: ['彗星：笔尖是发光彗核，彗尾随时间收细变淡，点缀色火花从彗核甩出后熄灭', '彗星：筆尖是發光彗核，彗尾隨時間收細變淡，點綴色火花從彗核甩出後熄滅', 'comet: a glowing nucleus at the tip with a tail that thins and fades over time, accent sparks fly off the nucleus'],
  blade: ['刀光：月牙形刃身两端收尖，有刃背亮面，点缀色是刃口锋线，松手时一道白光扫过刃口', '刀光：月牙形刃身兩端收尖，有刃背亮面，點綴色是刃口鋒線，放開時一道白光掃過刃口', 'blade: a crescent blade with sharp ends and a bright spine, accent is the cutting edge, a white glint sweeps along it on release'],
  branch: ['樱枝：笔迹长成由粗到细的枝条，枝头开出樱花和花苞，松手后花瓣一片片脱落飘走；主色是花瓣，点缀色是花蕊', '櫻枝：筆跡長成由粗到細的枝條，枝頭開出櫻花和花苞，放開後花瓣一片片脫落飄走；主色是花瓣，點綴色是花蕊', 'cherry branch: the stroke grows into a branch with blossoms and buds, petals fall off after release; main is the petals, accent is the stamens'],
  petalstorm: ['花吹雪：手势带起一阵风，樱花瓣顺着划动方向翻飞吹散，轨迹是一道淡色风痕，点缀色是闪光', '花吹雪：手勢帶起一陣風，櫻花瓣順著劃動方向翻飛吹散，軌跡是一道淡色風痕，點綴色是閃光', 'petal storm: a gust that blows tumbling cherry petals along the stroke over a faint wind streak, accent is the sparkles'],
  brush: ['毛笔：按手速变粗细，慢处饱满、快处飞白，起笔顿、收笔出锋；只用主色，适合深色墨', '毛筆：按手速變粗細，慢處飽滿、快處飛白，起筆頓、收筆出鋒；只用主色，適合深色墨', 'calligraphy brush: width follows hand speed, full when slow and dry-brushed when fast, pressed start and pointed finish; main color only, suits dark ink'],
  wash: ['晕染：墨线落在宣纸上，墨晕慢慢向外渗开，边缘被纸纤维吸出细丝；只用主色', '暈染：墨線落在宣紙上，墨暈慢慢向外滲開，邊緣被紙纖維吸出細絲；只用主色', 'ink wash: an ink line that slowly bleeds into the paper with fibrous edges; main color only'],
  nib: ['硬笔：斜切笔尖的钢笔书法，横细竖粗，新墨有湿润反光，急转处甩出墨点；只用主色', '硬筆：斜切筆尖的鋼筆書法，橫細豎粗，新墨有濕潤反光，急轉處甩出墨點；只用主色', 'broad nib: italic pen calligraphy, thin across and thick down, wet sheen on fresh ink and splatter on sharp turns; main color only'],
  drybrush: ['飞白：七根鬃丝的干笔，笔速越快墨越干，鬃丝间断墨留白，起笔顿、收笔出锋；只用主色', '飛白：七根鬃絲的乾筆，筆速越快墨越乾，鬃絲間斷墨留白，起筆頓、收筆出鋒；只用主色', 'dry brush: seven bristle strands that run dry faster when you move fast, leaving white gaps, pressed start and pointed finish; main color only'],
  ember: ['余烬：笔迹从白热冷却成暗红，火星拖着短尾上浮、闪烁、熄灭；主色是火线，点缀色是白热色和火星', '餘燼：筆跡從白熱冷卻成暗紅，火星拖著短尾上浮、閃爍、熄滅；主色是火線，點綴色是白熱色和火星', 'embers: the line cools from white-hot to dark red while trailing sparks rise, flicker and die; main is the fire line, accent is the white heat and sparks'],
  lightning: ['电弧：不规则重新放电的锯齿电弧，带多级分叉，笔尖是电光球，松手后闪烁熄灭；点缀色是白芯', '電弧：不規則重新放電的鋸齒電弧，帶多級分叉，筆尖是電光球，放開後閃爍熄滅；點綴色是白芯', 'lightning: a jagged arc that re-strikes at irregular intervals with branching forks and a glowing ball at the tip, flickers out on release; accent is the hot core'],
  resonance: ['共振：两束波纹沿笔迹交织，松手后光点原路返回；waveAmplitude 半幅(px)、waveLength 波长(px)、waveSpeed 每秒周期数', '共振：兩束波紋沿筆跡交織，放開後光點原路返回；waveAmplitude 半幅(px)、waveLength 波長(px)、waveSpeed 每秒週期數', 'resonance: braided waves collapse behind a returning pulse; waveAmplitude half spread (px), waveLength period (px), waveSpeed cycles/sec'],
  echo: ['残影：两道错位残影延迟追随主线，颜色从主色渐变到点缀色，松手后追上并散开', '殘影：兩道錯位殘影延遲追隨主線，顏色從主色漸變到點綴色，放開後追上並散開', 'echo: two offset afterimages lag behind the main line, shading from main to accent, then catch up and spread out on release'],
  wake: ['航迹：像船划过水面，两道尾浪向两侧推开成 V 字，中间有横向波纹；点缀色是笔尖浪花', '航跡：像船劃過水面，兩道尾浪向兩側推開成 V 字，中間有橫向波紋；點綴色是筆尖浪花', 'wake: like a boat on water, two waves spread into a V with cross ripples between them; accent is the spray at the tip'],
  galaxy: ['星河：中间密两边疏的星尘组成发光带并慢慢散开，偶尔有带十字星芒的亮星；主色和点缀色混在星尘里', '星河：中間密兩邊疏的星塵組成發光帶並慢慢散開，偶爾有帶十字星芒的亮星；主色和點綴色混在星塵裡', 'milky way: a glowing band of star dust, dense in the middle, slowly spreading, with a few bright spiked stars; main and accent mix in the dust'],
  constellation: ['星座：沿途点亮几颗星并用细线连成星座图，松手后连线先消失、星星再闪烁熄灭；点缀色是亮星', '星座：沿途點亮幾顆星並用細線連成星座圖，放開後連線先消失、星星再閃爍熄滅；點綴色是亮星', 'constellation: stars light up along the way joined by thin lines; lines fade first, then the stars; accent is the bright stars'],
  tube: ['霓虹：有玻璃管和电极的实体灯管，落笔先闪几下才稳定，松手闪两下断电，只剩玻璃管淡出；只用主色', '霓虹：有玻璃管和電極的實體燈管，落筆先閃幾下才穩定，放開閃兩下斷電，只剩玻璃管淡出；只用主色', 'neon tube: a glass tube with electrodes that flickers on, flickers off on release and leaves the unlit glass to fade; main color only'],
  dual: ['双管霓虹：主色和点缀色两根平行灯管，亮度脉冲像跑马灯一样从起点跑向笔尖', '雙管霓虹：主色和點綴色兩根平行燈管，亮度脈衝像跑馬燈一樣從起點跑向筆尖', 'dual neon: two parallel tubes in main and accent colors with chasing light pulses'],
  fiber: ['流光：几根细光纤互相缠绕，从主色渐变到点缀色，带拖尾的光脉冲不断从起点跑到笔尖', '流光：幾根細光纖互相纏繞，從主色漸變到點綴色，帶拖尾的光脈衝不斷從起點跑到筆尖', 'optical fiber: twisted fibers blending from main to accent, with light pulses running toward the tip'],
  aurora: ['极光：轨迹上方垂着一片光幕，从主色渐变到点缀色，高度和亮度缓缓起伏', '極光：軌跡上方垂著一片光幕，從主色漸變到點綴色，高度和亮度緩緩起伏', 'aurora: a shimmering light curtain above the trail, from main to accent color'],
  cutter: ['激光：笔尖白热并往后喷火花，切口从白热冷却成点缀色再变成主色', '雷射：筆尖白熱並往後噴火花，切口從白熱冷卻成點綴色再變成主色', 'laser cutter: a white-hot tip throwing sparks, the cut cools from white to accent to main color'],
  holo: ['全息：扫描线光带、红青色差，偶尔有横向错位的故障切片，笔尖是闪烁的方框光标；点缀色是故障切片和光标', '全像：掃描線光帶、紅青色差，偶爾有橫向錯位的故障切片，筆尖是閃爍的方框游標；點綴色是故障切片和游標', 'hologram: scan-line glow, red/cyan fringes, occasional glitch slices and a blinking box cursor; accent is the glitches and cursor'],
  pixel: ['像素：轨迹吸附到像素格上，主色、点缀色和中间色轮替，复古游戏感', '像素：軌跡吸附到像素格上，主色、點綴色和中間色輪替，復古遊戲感', 'pixel: the trail snaps to pixel blocks cycling main, accent and a mid tone, retro game look'],
  blocks: ['积木：带倒角的立体方块，出现时弹一下，松手后从起点开始一块块往下掉；主色、点缀色和中间色混用', '積木：帶倒角的立體方塊，出現時彈一下，放開後從起點開始一塊塊往下掉；主色、點綴色和中間色混用', 'blocks: bevelled 3D blocks that pop in and fall one by one after release; mixes main, accent and in-between tones'],
  ribbon: ['丝带：缓缓翻转的立体丝带，主色是正面，点缀色是背面', '絲帶：緩緩翻轉的立體絲帶，主色是正面，點綴色是背面', 'ribbon: a slowly twisting 3D ribbon, main color is the front, accent is the back'],
  lightpaint: ['光绘：长曝光光轨，发光光芯外绕三股螺旋光丝，从主色渐变到点缀色', '光繪：長曝光光軌，發光光芯外繞三股螺旋光絲，從主色漸變到點綴色', 'light painting: a long-exposure light trail, a glowing core wrapped by three spiralling threads, blending from main to accent'],
  mist: ['晨雾：笔迹化成没有边的雾气，一直向两侧扩散、变大、变淡，松手后散得更快；只用主色，浅淡的颜色最像雾', '晨霧：筆跡化成沒有邊的霧氣，一直向兩側擴散、變大、變淡，放開後散得更快；只用主色，淺淡的顏色最像霧', 'mist: the stroke turns into edgeless mist that keeps spreading sideways, growing and thinning, faster after release; main color only, pale colors look most like mist'],
  sketch: ['素描：几道抖动的铅笔线加斜向排线，点缀色是排线', '素描：幾道抖動的鉛筆線加斜向排線，點綴色是排線', 'sketch: jittery pencil lines with hatching, accent is the hatching'],
  dust: ['流沙：松手后从起点开始碎成沙粒被风吹走，点缀色是亮砂', '流沙：放開後從起點開始碎成沙粒被風吹走，點綴色是亮砂', 'dust: after release the line crumbles into sand blown away from the start, accent is bright grains'],
  vine: ['藤蔓：茎上长出叶片、卷须，偶尔开花，主色是茎叶，点缀色是花', '藤蔓：莖上長出葉片、捲鬚，偶爾開花，主色是莖葉，點綴色是花', 'vine: leaves and tendrils grow along the stem with a few flowers, accent is the flowers'],
  firefly: ['萤火：淡淡路径上飞出明灭的萤火虫，主色是光晕，点缀色是虫身', '螢火：淡淡路徑上飛出明滅的螢火蟲，主色是光暈，點綴色是蟲身', 'fireflies: blinking fireflies drift off a faint path, main is the glow, accent is the body'],
  flame: ['火焰：一路燃起摇曳的火舌，主色是外焰，点缀色是焰心', '火焰：一路燃起搖曳的火舌，主色是外焰，點綴色是焰心', 'flame: flickering flame tongues, main is the outer flame, accent is the core'],
  smoke: ['轻烟：一缕缕上升、膨胀、散开的轻烟；只用主色', '輕煙：一縷縷上升、膨脹、散開的輕煙；只用主色', 'smoke: wisps that rise, swell and drift apart; main color only'],
  haze: ['风雾：雾气被一阵斜上方的微风吹走，一边飘一边拉长、卷动、变淡；只用主色，浅淡的颜色最好', '風霧：霧氣被一陣斜上方的微風吹走，一邊飄一邊拉長、捲動、變淡；只用主色，淺淡的顏色最好', 'haze: mist carried off by a light breeze toward the upper right, stretching, curling and thinning as it drifts; main color only, pale colors work best'],
  dawn: ['晨光雾：向两侧扩散的雾气，颜色在主色和点缀色之间缓慢流动，越散越亮，松手后上升着散掉；主色是雾，点缀色是晨光的暖色', '晨光霧：向兩側擴散的霧氣，顏色在主色和點綴色之間緩慢流動，越散越亮，放開後上升著散掉；主色是霧，點綴色是晨光的暖色', 'dawn mist: spreading mist whose color drifts slowly between main and accent and brightens as it thins, rising away after release; main is the mist, accent is the warm morning light'],
  bubble: ['气泡：上浮摇摆并破裂的泡泡，点缀色是高光', '氣泡：上浮搖擺並破裂的泡泡，點綴色是高光', 'bubbles: wobbling bubbles that rise and pop, accent is the highlight'],
  raindrop: ['雨珠：像雨天车窗，笔尖一颗水珠拖出水痕，水痕断成小水珠，松手后水珠顺玻璃滑下；主色是水的色调，浅色最好', '雨珠：像雨天車窗，筆尖一顆水珠拖出水痕，水痕斷成小水珠，放開後水珠順玻璃滑下；主色是水的色調，淺色最好', 'raindrop: like a rainy car window, a drop at the tip leaves a wet trail that beads up and slides down after release; main is the water tint, light colors work best'],
  waterfilm: ['水膜：手指擦过沾水的玻璃留下一片水膜，随后收缩成大小不一的水珠，大的会滑落；主色是水的色调，浅色最好', '水膜：手指擦過沾水的玻璃留下一片水膜，隨後收縮成大小不一的水珠，大的會滑落；主色是水的色調，淺色最好', 'water film: a finger wiped across wet glass leaves a film that shrinks into droplets, big ones slide down; main is the water tint, light colors work best'],
}

const BRUSH_HEAD: [string, string, string] = [
  `## 桌面轨迹笔刷（写在 skin.json 的 "appearance" 里，由程序绘制，只能选笔刷和调参数）
trailBrush     笔刷 ID，从下表选一个，和皮肤主题呼应；不写就是普通实线
trailColor     主色；trailAccent 点缀色，各笔刷里点缀色的用途见下表。两个都写上
trailWidth     线宽 1–16，纹样按线宽等比缩放；多数笔刷 2–5 最好看
trailLifetime  松手后留痕的毫秒数 0–${MAX_LIFETIME}；不写用笔刷默认值，0 表示松手立即消失
glowBlur / glowColor  整条轨迹外的辉光。非实线笔刷自带光效，默认不加；需要时再写
missColor      还没匹配到手势时整条轨迹改用的颜色
轨迹画在用户的桌面上，壁纸可深可浅，颜色要在深浅背景上都看得清。系统开启「减少动态效果」时程序会自动缩短留痕、停止粒子运动。`,
  `## 桌面軌跡筆刷（寫在 skin.json 的 "appearance" 裡，由程式繪製，只能選筆刷和調參數）
trailBrush     筆刷 ID，從下表選一個，和佈景主題呼應；不寫就是普通實線
trailColor     主色；trailAccent 點綴色，各筆刷裡點綴色的用途見下表。兩個都寫上
trailWidth     線寬 1–16，紋樣按線寬等比縮放；多數筆刷 2–5 最好看
trailLifetime  放開後留痕的毫秒數 0–${MAX_LIFETIME}；不寫用筆刷預設值，0 表示放開立即消失
glowBlur / glowColor  整條軌跡外的光暈。非實線筆刷自帶光效，預設不加；需要時再寫
missColor      還沒比對到手勢時整條軌跡改用的顏色
軌跡畫在使用者的桌面上，桌布可深可淺，顏色要在深淺背景上都看得清楚。系統開啟「減少動態效果」時程式會自動縮短留痕、停止粒子運動。`,
  `## Desktop trail brushes (in "appearance" in skin.json; drawn by the app, you only pick a brush and tune it)
trailBrush     brush ID from the list below, chosen to match the skin's theme; omit it for a plain solid line
trailColor     main color; trailAccent is the accent color, whose role per brush is listed below. Set both
trailWidth     line width 1-16; ornaments scale with it, most brushes look best at 2-5
trailLifetime  how long the trail lingers after release, 0-${MAX_LIFETIME} ms; omit it for the brush default, 0 clears immediately
glowBlur / glowColor  glow around the whole trail. Non-solid brushes bring their own light and get no glow unless you set it
missColor      color of the whole trail while no gesture matches yet
The trail is drawn over the user's desktop wallpaper, which can be light or dark, so pick colors readable on both. When the system asks to reduce motion, the app shortens the trail and stops particle motion automatically.`,
]

const PRESET_HEAD: [string, string, string] = [
  '内置皮肤的轨迹搭配（皮肤名  trailBrush  trailColor  trailAccent），可作配色参考，不要照抄：',
  '內建佈景主題的軌跡搭配（名稱  trailBrush  trailColor  trailAccent），可作配色參考，不要照抄：',
  'Trail pairings used by the built-in skins (name  trailBrush  trailColor  trailAccent), for color reference only, do not copy:',
]

function brushGuide(col: 0 | 1 | 2) {
  const presets = presetTrails().map(([name, brush, color, accent]) => [name, brush, color, accent].join('  ').trimEnd())
  return BRUSH_HEAD[col] + '\n' + BRUSH_IDS.map((id) => `${id.padEnd(14)}${BRUSH_INFO[id][col]}`).join('\n')
    + '\n\n' + PRESET_HEAD[col] + '\n' + presets.join('\n')
}

/** 笔刷的显示名：取笔刷目录里冒号前的部分，跟随界面语言 */
export function brushLabel(id: BrushId): string {
  const lang = getLang()
  const text = BRUSH_INFO[id][lang === 'en' ? 2 : lang === 'zh-TW' ? 1 : 0]
  return text.split(/[：:]/)[0]
}

const SLOT_GUIDE = [
  '装饰槽：只绘制 CSS 背景。侧栏插画只占空闲区，折叠时隐藏。侧栏和三条题头饰带默认高度为 0，在 appearance 里设置像素高度。画布层位于笔迹后，录制时可用 .hero.rec 调整。',
  '裝飾槽：只繪製 CSS 背景。側欄插圖只佔空白區，摺疊時隱藏。側欄及三條標題飾帶預設高度為 0，在 appearance 設定像素高度。畫布層在筆跡後方，可用 .hero.rec 調整。',
  'Decorative CSS backgrounds only, no text or controls. Nav uses leftover space and hides when collapsed. The three header strips default to zero height; specify pixels in appearance. Canvas sits behind strokes; use .hero.rec while recording.',
]

const SLOT_FIELDS = `[data-skin-slot="nav"]       navArtHeight       [data-page] [data-enabled="false"]
[data-skin-slot="toolbar"]   toolbarArtHeight   [data-view]
[data-skin-slot="pane"]      paneArtHeight      [data-category]
[data-skin-slot="settings"]  settingsArtHeight  [data-tab]
[data-skin-slot="canvas"]    .hero / .hero.rec  [data-mode]`

const SCRIPT_GUIDE = `
## skin.js (UTF-8, max 128 KiB)
Add a standalone skin.js next to skin.css and skin.json. Implement synchronous draw(frame, canvas).
One offline Worker per gesture, no DOM, imports, timers, network, files or Tauri.
Use OffscreenCanvas 2d or webgl2. Clear and redraw in <16 ms. Keep state between calls.
phase: start, move, frame (animation tick), end (once), then frame for up to 2000 ms.
width,height,x,y: canvas CSS pixels. points: last 1024 {x,y,t} samples. speed: px/s.
direction: radians from +x toward +y. now,t: performance clock ms. elapsed: ms since start.
released: boolean. after: ms since release. name: gesture/action display name or null.
success: null while tracking, boolean after release. Example:
function draw(f, canvas) {
  const c = canvas.getContext('2d')
  c.clearRect(0, 0, f.width, f.height)
  c.globalAlpha = Math.max(0, 1 - f.after / 650)
  c.strokeStyle = f.success === false ? '#ee8566' : '#36cbef'
  c.lineWidth = 3
  c.beginPath()
  for (const p of f.points) c.lineTo(p.x, p.y)
  c.stroke()
}`

export function buildSkinPrompt(dir: string, style: string, advanced = false): string {
  const s = style.trim()
  const lang = getLang()
  const intro = lang === 'en' ? 'Optional skin.json appearance fields. Omit fields to inherit user settings. Example'
    : lang === 'zh-TW' ? 'skin.json 可選的 appearance 欄位。省略欄位即可沿用使用者設定。範例'
    : 'skin.json 可选的 appearance 字段。省略字段即可沿用用户设置。示例'
  const prompt = lang === 'en' ? EN(dir, s) : lang === 'zh-TW' ? ZH_TW(dir, s) : ZH_CN(dir, s)
  const col = lang === 'en' ? 2 : lang === 'zh-TW' ? 1 : 0
  const base = advanced ? prompt.replace(/不支持 JavaScript。|不支援 JavaScript。|JavaScript is not supported\. /, '') : prompt
  return base + '\n\n' + SLOT_GUIDE[col] + '\n' + SLOT_FIELDS + '\n\n' + intro
    + '\n{"appearance":{"trailBrush":"branch","trailColor":"#e0577f","trailAccent":"#ffe3a4","trailWidth":3,"hintRadius":10}}\n'
    + appearanceGuide() + '\n\n' + brushGuide(col)
    + (advanced ? '\n' + SCRIPT_GUIDE : '')
}
