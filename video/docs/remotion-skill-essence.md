# Remotion 产品视频 Skill 精华（NextGestures 版）

> 目的：把 4 个公开的 Remotion「产品视频」agent skill 提炼成一份可直接照做的指南，用于制作 NextGestures 的
> 宣传片（3–10 分钟，中英双语，B 站 / 小红书 / 知乎 / X）和单功能教程短片。
>
> 资料来源（2026-12-10 `git clone --depth 1`，副本在 `D:/develop/remotion-research/`）：
>
> | 简称 | 仓库 | 本地目录 | 定位 |
> |---|---|---|---|
> | **官方** | remotion-dev/skills | `remotion-skills/` | API 现行写法、Studio 可编辑结构、渲染/字幕/音频 |
> | **Every** | EveryInc/product-launch-video | `everyinc-plv/` | 15–30s 发布短片：分镜表、渲染-审阅循环、4 路并行评审 |
> | **Memex** | memex-lab/product-launch-video-skill | `memex-plv/` | 电影感：美学方向、storyboard.json、运动密度标准、Gemini TTS 配音 |
> | **Mason** | Mason-Levyy/product-launch-video | `mason-plv/` | 营销向：概念先行、节拍网格配乐、品牌化转场组件 kit、自审 contact sheet |
>
> 标注「〔补充〕」的内容不是来自上述 skill 原文，是根据 Remotion 文档/常识补充的，用前请用
> `npx remotion render --help` 或官方文档核对。

---

## 0. 版本与脚手架
- **官方 skill 目标版本：Remotion `4.0.549`**（`skills/remotion-best-practices/SKILL.md` frontmatter `version: 4.0.549`，
  `package.json` 同号）。Mason kit 的类型检查锁在 `remotion@4.0.530` + `@remotion/media@4.0.530` + React 19；
  Every 用 `^4.0.0` + React 18。
- 官方 skill 大量使用 **4.0.5xx 新 API**：`Interactive.*` / `Interactive.create()`、`<Track>`、`<CanvasImage>`、
  `<Solid>`、`Easing.spring()`、`interpolate(..., {output: 'perceptual-scale'})`、`@remotion/effects`、
  `remotion elements use`。**旧版本没有这些 API**，所以项目要直接用最新 4.0.5xx，并保证所有
  `remotion` / `@remotion/*` 包**版本号完全一致**。
- 推荐脚手架命令（官方 `remotion-create/REFERENCE.md`）：

```bash
npx create-video@latest --yes --blank --no-tailwind .         # 目标目录为空时（拒绝非空目录！）
npx create-video@latest --yes --blank --no-tailwind my-video  # 非空时建子目录；加 --skills 一并装官方 skills
npx remotion skills add                                       # 已有项目里装/更新 skills
```

- 加包一律用 `npx remotion add <pkg>`（自动匹配版本），适用于 `@remotion/*`、`mediabunny`、`zod`、
  `@huggingface/transformers`。Mason 推荐的基础包：
  `npx remotion add @remotion/transitions @remotion/google-fonts @remotion/media @remotion/rough-notation`
  （再按需加 `@remotion/fonts @remotion/captions @remotion/layout-utils mediabunny zod`）。
- 升级：`npx remotion upgrade`（同时更新项目内 skills），再 `npx remotion versions` 检查版本一致。
- **NextGestures 注意**：`video/` 目录里已经有 `docs/` 和 `.claude/`，直接在 `video/` 里跑 `create-video .`
  会因非空被拒。做法：scaffold 到 `video/app/`（或先 scaffold 到临时目录再把文件挪进来）。并在
  `tsconfig.json` 里加 `"exclude": [".agents", "agent", ".claude", "node_modules"]`（Mason）。
- 许可：个人及 ≤3 人公司免费；更大的公司需要 license，渲染时 `--license-key=...`（测试渲染加
  `--is-production=false`）。

## 1. 统一工作流（四家合并版）
```
Brief → 美学/概念 (GATE 1) → 脚本 + 配乐/节拍 + 分镜 (GATE 2) → TTS 配音 → 量时长回填分镜
     → 逐场景 Build（每场景出一张 still）→ 自审 contact sheet → 4 路并行评审 → 全片渲染
     → 响度标准化 → 多平台/多语言导出 + 发帖文案
```

### 1.1 Brief（一次问完，不要挤牙膏 —— Memex/Mason 共识）
先**静默**读仓库（Mason 1a）：颜色（CSS 变量 / Tailwind theme / design token）、字体（`@font-face`、
`@fontsource/*`）、Logo/OG 图、README / Release.md / changelog。NextGestures 可直接读
`src/` 的主题变量、`package.json` 里的 `@fontsource/inter|manrope|jetbrains-mono|caveat`、`README*.md`、`Release.md`。

然后**一条消息**问完（可回答 "defaults"）：
1. 产品 / 解决什么问题　2. 受众　3. **一句话核心主张**（观众能转述给朋友的那句）
4. 语气（playful / confident-minimal / cinematic / founder-sincere）　5. 时长　6. 素材清单
7. 配音（语言、性别、气质、语速）　8. 参考片　9. 发布平台（决定画幅、字幕、节奏）
Mason 额外要求确认：**产品的动词**（NextGestures：「画一笔」「划一下就执行」「让 AI 帮你做」）、
**敌人/旧方式**（右键菜单层层点、快捷键记不住、复制粘贴到 ChatGPT 再贴回来）、**真实证据**（不许编）、CTA + URL。
结果写入 `launch-brief.md`，后续修改都是改这个文件。

### 1.2 美学 / 概念（GATE 1）
- Memex：给 2–3 个美学方向卡片：名字、情绪、5 色（background / surface / primary / muted / accent /
  highlight 按**角色**定义）、字体配对、运动性格、**一个标志性视觉母题**。
- Mason：给 2–3 个**概念**：一句话创意 + 装置（device）+ 2–4 个品牌原生转场 + 声音 + 小节节拍图。
  **最佳概念来源 = 把产品自己的动词变成叙事装置**（如评论工具在自己的标题上划线批注）。
  NextGestures 候选：鼠标轨迹本身就是转场（一笔划过屏幕 = wipe）；手势笔迹「画」出每章标题；
  一条轨迹贯穿全片不断变形（One object, many lives）。
- 概念模式表（Mason `creative-playbook.md`）：产品对广告本身做它的事 / 敌人蒙太奇→释放 / 前后对比分屏 /
  一个物件的多重生命 / 一词一世界（色块大字）/ 宣言体。**如果描述视频时不用说产品做什么就能讲完，那还不是概念。**

### 1.3 脚本 + 分镜（GATE 2）
- Every 的分镜表：`| Beat | Time | Visual | Text overlay |`
- Mason 的镜头表：`| # | Frames (bars) | Scene type | On-screen text (exact) | Visual / device | Transition out | SFX |`
- Memex 把分镜存成 `storyboard.json`（单一事实来源，驱动实现、配音和时长），每个 scene 字段：
  `id, act(hook|reveal|showcase|climax|close), startSec, durationSec, purpose, emotionalBeat, voiceover,
  layout, elements, animation, camera, lighting, transitionOut`。
  **描述必须精确到两个开发者会做出几乎一样的东西**：不写「标题出现」，写「标题从下方 30px 弹入，
  scale 0.9→1、blur 8→0，0.5s，0.3s 后一道斜光从左扫到右」。
- NextGestures 建议：用 Memex 的 JSON 结构，`voiceover` 拆成 `{zh, en}`，额外加 `captions`、`recording`
  （引用哪段录屏 + trimBefore）。

### 1.4 之后的步骤
- **配音先行**：生成每场景 VO → 量真实时长 → 回写 `durationSec` 并顺延后续 `startSec` → 再写代码（Memex，见 §5）。
- **Build**：一次一个场景，每做完一个就渲染一张 still（Mason/Every）。
- **审阅**：stills → contact sheet → 自检清单 → 4 路并行评审 → 修 → 全片渲染（见 §6）。
- **发布**：每种画幅一个独立 Composition（**不要 16:9 后期裁成 9:16**）+ −14 LUFS + 各平台文案 +
  可选 GIF / 静音循环版 / 10s 预告（hook + drop + 片尾）。

## 2. 叙事、节奏、开场钩子（硬规则）
### 2.1 开场
- **前 3 秒必须出现产品 / 产品界面**（Every 引 a16z Speedrun；Memex 同规则）。抽象钩子必须立刻落到产品上。
- **永远不要用 Logo 开场**，也不要从黑场慢慢淡入（Mason）。
- 用观众的**问题**开场，不是产品名（Every）。0–3s 讲痛点或最大胆的主张（Mason）。
- 前 3–5 秒流失最陡；**开场阶段每 1–2 秒必须有变化**（Mason craft-rules）。
- 封面、标题、首帧要承诺同一件事，否则像标题党。
- 钩子公式：痛点提问「还在___手动___？」/ 现状代价「你每周在___上浪费 5 小时」/ 反常识「___已经坏了，所以我们重做了」/
  前后对比（旧方式 1.5s 硬切新方式）/ 先给结果「这是 30 秒做出来的」。屏幕上的钩子**远少于 10 个词**。
- **静音优先**：85%+ 社交播放是静音（Every）→ 字幕烧进画面；即使有 VO，关键主张、节拍、CTA 也要上屏。

### 2.2 结构
- Memex 五幕：Hook → Reveal → Showcase（2–4 个功能，每个一个独立视觉 beat）→ Climax → Close。
  60s 时长占比参考：hook 8% / reveal 8% / 功能 42% / 社会证明或愿景 17% / 高潮 12% / 收尾 13%。
- Mason 结构：A 问题→方案（默认 20–45s）/ **B 纯演示走查（45s–2min，适合 UI 就是证据的工具类产品——NextGestures 教程片用这个）**/
  C 电影感燃片 / D 创始人出镜。
- **只展示一个完整任务**：请求 → 产品做了什么 → 结果。AI 产品要讲清楚哪些是自动的、哪里需要人确认（Mason）。
- **找出只有你的产品能做到的那一刻，给它最多时间**，其余都是铺垫，不要平均分配（Every）。
- 前后对比是「钱镜头」：先让 before 停 0.7–1s，再用带回弹的 spring + 色闪砸进 after（Every）。
- 片尾：**一个标题 + 一个 CTA**，用官网真实 tagline，不要堆三行字（Every）；主张回扣 + URL，至少停一小节（Mason）。

### 2.3 节奏
- 张弛交替：`FAST → SLOW → FAST → SLOW → FAST → HOLD`（Memex）。单一速度 = 催眠。
- 高潮前**留一口气**（短暂静止放大高潮）。
- **任何静止画面不超过 2 秒**，总要有东西在动（Memex）。
- 场景时长：标题/Logo/数据 2–4s；问题陈述/功能 3–5s；全屏演示 5–8s；CTA 3–5s。
- 动画时长：次要元素淡入 300–500ms；主元素 spring 400–600ms；组内 stagger 80–200ms；转场 200–400ms；
  打字机 30–60 字符/秒（Memex）。
- 所有切点、砸字、盖章落在**节拍**上；大事件落在小节强拍 / 段落切换（Mason）。
- 屏幕文字 ≈ **每秒 3 个英文词**（Mason）；英文 VO ≈ **2.5 词/秒**（Memex）。
  〔补充〕中文口播一般 4–4.5 字/秒（约 240–270 字/分钟），屏幕中文大字每屏 ≤ 12 字。
- 改短：**删小节，不删帧**（保持节拍网格，重新生成更少小节的配乐）（Mason）。

### 2.4 长片（3–10 分钟）适配〔基于上述规则的推导〕
这四个 skill 都针对 15–90s。宣传长片按「章节 = 一支 30–60s 短片」来套：每章自带迷你 hook → 演示 → 小结；
章节之间用同一种品牌转场（轨迹 wipe）+ 章节标题卡；全片 1–2 处「呼吸」段；配乐分段而不是一首循环到底。
第一章前 30s 就要把核心主张和最惊艳的手势 + AI 动作给出来（B 站/知乎完播率决定推荐）。

## 3. 视觉、运动、字体规则
### 3.1 真实性（第一铁律）
- **绝不编造 UI 文案/标签/功能**，照着真实截图/录屏抄（Every「#1 cringe 来源」）。
- 不编造数据、用户数、证言、客户 Logo（Mason/Every）。没有证据就不放。

### 3.2 排版与可读性
- 官方 `video-layout.md`：你在设计视频不是网页；**每个场景先决定观众第一眼看什么**；
  1080 宽：关键文字距左右 ≥ 80px、上下 ≥ 100px；**主标题 ≥ 84px，重要辅助文字 ≥ 44px**，按画面宽度等比缩放。
- 9:16：文字距顶 ≥ 150px、距底 ≥ 170px、距边 ≥ 60px（Mason，避开平台 UI）。
- 720p 手机信息流下可读（Every）。层级：**一个超大词（200–260px）+ 一行小字，不要同时两个大东西**（Mason）。
- 带下伸部的衬线字体 line-height ≥ 1.2，否则被裁（Every）。〔补充〕中文同样建议 line-height 1.25–1.4。
- 字体＝品牌声音：技术类用粗 grotesque / 几何无衬线，开发者用等宽（Memex）。Memex 禁用 Inter/Roboto/Arial 做展示字；
  NextGestures 已有 Manrope（展示）、Inter（正文）、JetBrains Mono（快捷键/代码）、Caveat（手写批注）可直接沿用。

### 3.3 运动
- **只能用 `useCurrentFrame()` 驱动**。CSS `transition`/`animation`、Tailwind `animate-*`/`transition-*` 渲染出来是错的（官方 + Memex）。
- **不要线性缓动**（Memex），用 `Easing.bezier` 或 spring。Mason 的文字缓动：overshoot-settle `bezier(0.2,0,0,1)`，约 8 帧。
- Memex 运动密度标准（电影感版本，按需取用）：每个入场 ≥3 个属性同时变化（opacity + transform + filter/blur）；
  每个场景 ≥3 层（背景慢动 + 内容 + 氛围）；至少 1 个持续环境运动；出场是复合动画（opacity + scale + blur）；
  **相邻场景不能用同一种运动模式**；3 个以上元素必须用编排模式（marquee、counter-scroll、cascade、radial burst、
  orbital、grid wave、perspective wall、fan、converge to hero、parallax）。
- **冲突与取舍**：Mason 明确反对「文字上的弹跳 spring、每个场景都加粒子」。NextGestures 是工具类产品 → 以
  Mason/Every 的克制为主：深色/品牌底 + 一个强调色 + 主体后方微弱径向光；Memex 的分层/密度标准只用在开场和高潮。
- 动量连续：A 向右退出，B 就从右边进入；缩小离场，下一个就放大入场（Memex）。
- 产品 UI：轻微放大+推镜的真实 UI 胜过全屏静态截图；3D 倾斜入场、命名光标、手绘批注指向唯一重点（Mason）。
  **光标沿缓动路径移动，绝不瞬移**；点击有涟漪；点击时镜头推向目标。
- 数字要**滚动计数**（`tabular-nums`），不要直接出现；位数越大动画窗口越长（Every/Mason）。
- 纹理：全片顶层 `Grain` 约 0.06 透明度，防止纯色显得塑料感（Mason）。
- 背景色在切点上变化能带能量；3–4 个品牌色轮换（Mason）。**每个场景显式设置背景色。**
- AI slop 清单（Memex）：暗底紫渐变、Inter/Roboto 展示字、统一时序、emoji 当图标、平光无阴影、千篇一律的卡片网格、
  纯淡入文字、纯色背景。Mason 再加：三张通用功能卡（Fast / Secure / Simple）、80% 录屏加字幕、和动作不匹配的音效。

### 3.4 转场
- **转场统一在编排层（根组件）做，不要每个场景自己做出场淡出**，否则和外层转场叠加成「双重淡出」（Every）。
- 避免 `fade()` 交叉溶解文字场景——两场景的字会叠在一起（Mason）；相似布局之间不要交叉溶解（Memex）。
- Mason 的做法：场景之间**节拍上硬切**，品牌转场放在 `TransitionSeries.Overlay` 里在中点盖住切点
  （Overlay 不改变总时长，各段时长之和 = 视频总长）。**Overlay 不能彼此相邻，也不能紧挨 Transition。**
- 不要在重要文字还在读的时候转场；2–3s 的短场景只用硬切或简单溶解（Memex）。
- 转场时长：快 0.2–0.3s（蒙太奇）/ 中 0.3–0.5s / 慢 0.5–0.8s（电影感）。
- 高级做法 match cut：把 Logo 的某个细节放大 ×60–80，直到它的颜色铺满画面，下一场景就以这个颜色开场（Mason）。

## 4. Remotion 技术要点与代码模式
### 4.1 帧驱动 + interpolate（官方现行写法）
```tsx
import {Easing, Interactive, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';

export const Title: React.FC = () => {
  const frame = useCurrentFrame();          // 在 Sequence 内是相对帧（从 0 开始）
  const {fps} = useVideoConfig();           // 用它换算秒→帧，不要写死 30
  return (
    <Interactive.Div
      name="Hero title"                      // 硬编码 name，Studio 里可选中
      style={{
        fontSize: 120,
        opacity: interpolate(frame, [0, 0.4 * fps], [0, 1], {
          extrapolateLeft: 'clamp', extrapolateRight: 'clamp',   // 默认不 clamp！
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        // 用独立的 scale/translate/rotate 属性，不要拼 transform 字符串（Studio 才能编辑）
        scale: interpolate(frame, [0, 0.5 * fps], [0.9, 1], {
          extrapolateLeft: 'clamp', extrapolateRight: 'clamp',
          easing: Easing.spring({damping: 200}),
          output: 'perceptual-scale',        // scale 动画加这个，感知上更均匀
        }),
        translate: interpolate(frame, [0, 0.5 * fps], ['0px 30px', '0px 0px'], {
          extrapolateLeft: 'clamp', extrapolateRight: 'clamp',
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
      }}
    >
      画一笔，就完成
    </Interactive.Div>
  );
};
```

要点：
- `interpolate` 默认**不 clamp**；输入区间必须单调递增且 ≥2 个点（Mason `k()` 帮你处理单点）。
- 多关键帧可传 `easing` 数组（n-1 个）；`posterize: 3` 可做抽帧风格。
- `useCurrentFrame()` 放在**最小的需要它的组件**里，否则整棵树每帧重渲染（官方性能规则）。
- Studio 可编辑规则：style 内联对象、`interpolate()` 直接写在属性上、输入区间只能用 `fps`/`durationInFrames`
  乘减常数；不要 spread、不要引用常量、不要额外算术。`defaultProps` 必须是 `<Composition>` 上的内联对象字面量，
  Props 用 `type` 不用 `interface`。（如果不在乎 Studio 可视化编辑，可以放宽，但官方 skill 默认要求可编辑。）

### 4.2 spring()（Memex 的工具函数写法）
```ts
import {Easing, interpolate, spring} from 'remotion';
const EASE_OUT_EXPO = Easing.bezier(0.16, 1, 0.3, 1);

export const fadeIn = (frame: number, fps: number, delaySec = 0, durSec = 0.4) =>
  interpolate(frame, [delaySec * fps, (delaySec + durSec) * fps], [0, 1],
    {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE_OUT_EXPO});

export const springPop = (frame: number, fps: number, delaySec = 0,
  config: {damping?: number; stiffness?: number; mass?: number} = {}) =>
  spring({frame, fps, delay: Math.round(delaySec * fps),
    config: {damping: 12, stiffness: 200, mass: 0.5, ...config}});
```

缓动/弹簧速查（Memex）：

| 感觉 | Bézier | | 感觉 | spring config |
|---|---|---|---|---|
| 利落入场 | `0.16,1,0.3,1` | | 精确无回弹（开发工具） | `damping 200, stiffness 300, mass 1` |
| 平滑滑行 | `0.25,0.1,0.25,1` | | 轻回弹（消费级 App） | `damping 10, stiffness 200, mass 0.5` |
| 戏剧入场 | `0.7,0,0.3,1` | | 厚重高级 | `damping 200, stiffness 80, mass 2` |
| 缓慢漂移 | `0.4,0,0.6,1` | | 弹性俏皮 | `damping 6, stiffness 180, mass 0.4` |

### 4.3 时间轴结构：Sequence / Track / TransitionSeries
官方选择表（`remotion-interactivity/timeline-structure.md`）：

| 编辑行为 | 结构 |
|---|---|
| 各自独立起始、互不重叠 | 命名 `<Track>`，每项带 `from` + `durationInFrames` |
| 前后相接、改一个时长后面自动顺延 | `<TransitionSeries>`，时长写在每个 `TransitionSeries.Sequence` 上 |
| 多层需要一起移动/裁剪/变速 | 一个带时序的组件或 `<Sequence>` 包住它们 |

- 时序属性（`from` / `trimBefore` / `durationInFrames` / `playbackRate` / `loop`）可直接写在 `<Video>`、`<Audio>`、
  `<Img>`、`Interactive.*`、`Interactive.create()` 组件上；不支持的组件用 `<Sequence>` 包
  （`layout="none"` 无包裹元素）。子组件帧 = `trimBefore + (frame - from) * playbackRate`。
- `<Sequence premountFor={fps}>`：提前 1 秒挂载，预加载媒体，避免切入时闪白（Memex 用法）。
- **转场会缩短总时长**：两段 60 帧 + 15 帧转场 = 105 帧；Overlay 不影响总长。
  `linearTiming({durationInFrames: 15}).getDurationInFrames({fps})` 拿转场时长。
- 可用转场：`@remotion/transitions/{fade,slide,wipe,flip,clock-wipe}`，`slide({direction: 'from-left'})`；
  时序 `linearTiming()` / `springTiming({config: {damping: 200}})`；转场可加 `motionBlur={{shutterAngle: 180, samples: 16}}`。
- 每个大场景一个组件；用 `Interactive.create({Component, layout: 'absolute-fill'})` 导出，并在 Root 的
  `<Folder name="Scenes">` 里单独注册成 Composition，方便单独预览（官方 + Mason）。

### 4.4 由配音长度决定时长：calculateMetadata（NextGestures 核心模式）
推荐两步：TTS 脚本生成音频时顺便写出 manifest（Memex 的 `generate-tts.mjs` 本身就输出每段 `duration`），
或在 `calculateMetadata` 里用 mediabunny 现量。

```tsx
// src/promo/Promo.tsx —— 场景列表由数据生成（程序化结构，Studio 里不能逐个拖拽，这是有意的取舍）
import {Audio} from '@remotion/media';
import {TransitionSeries} from '@remotion/transitions';
import {AbsoluteFill, Sequence, staticFile, useVideoConfig} from 'remotion';
import {MarkerWipe} from '../kit/Transitions';

export type SceneTiming = {id: string; frames: number};
export type PromoProps = {lang: 'zh' | 'en'; scenes: SceneTiming[]};
export const PAD_SEC = 0.5;   // 每段配音前后留白
const OVERLAY = 16;           // 品牌转场帧数（Overlay 盖住切点，不改变总时长）

export const Promo: React.FC<PromoProps> = ({lang, scenes}) => {
  const {fps} = useVideoConfig();
  return (
    <AbsoluteFill style={{backgroundColor: '#0d0f14'}}>
      <TransitionSeries>
        {scenes.flatMap((s, i) => [
          ...(i > 0 ? [
            <TransitionSeries.Overlay key={`o-${s.id}`} durationInFrames={OVERLAY}>
              <MarkerWipe color="#5b8cff" />
            </TransitionSeries.Overlay>] : []),
          <TransitionSeries.Sequence key={s.id} name={s.id} durationInFrames={s.frames}>
            <SceneById id={s.id} lang={lang} />
            {/* 配音放在场景内部，跟场景同一个时钟 */}
            <Sequence from={Math.round(PAD_SEC * fps)} layout="none">
              <Audio src={staticFile(`vo/${lang}/vo-${s.id}.mp3`)} />
            </Sequence>
          </TransitionSeries.Sequence>,
        ])}
      </TransitionSeries>
      <MusicBed scenes={scenes} />   {/* 见 §5.3 闪避 */}
    </AbsoluteFill>
  );
};
```

```tsx
// src/Root.tsx
import {Composition, staticFile, type CalculateMetadataFunction} from 'remotion';
import {Input, ALL_FORMATS, UrlSource} from 'mediabunny';
import {Promo, PAD_SEC, type PromoProps} from './promo/Promo';

const SCENE_IDS = ['hook', 'reveal', 'gesture-draw', 'ai-action', 'custom', 'close'];

const getAudioDuration = async (src: string) => {
  const input = new Input({formats: ALL_FORMATS, source: new UrlSource(src)});
  return input.computeDuration();                        // 秒
};

const calcPromo: CalculateMetadataFunction<PromoProps> = async ({props}) => {
  const fps = 30;
  const scenes = await Promise.all(SCENE_IDS.map(async (id) => {
    const sec = await getAudioDuration(staticFile(`vo/${props.lang}/vo-${id}.mp3`));
    return {id, frames: Math.ceil((sec + PAD_SEC * 2) * fps)};
  }));
  // 用 Overlay 做转场 → 总长就是各段之和；若改用 Transition 要减去转场帧数
  const total = scenes.reduce((a, s) => a + s.frames, 0);
  return {durationInFrames: total, props: {...props, scenes}, defaultOutName: `nextgestures-promo-${props.lang}`};
};

export const RemotionRoot = () => (
  <>
    <Composition id="Promo-zh-16x9" component={Promo} fps={30} width={1920} height={1080}
      durationInFrames={300} defaultProps={{lang: 'zh', scenes: []}} calculateMetadata={calcPromo} />
    <Composition id="Promo-en-16x9" component={Promo} fps={30} width={1920} height={1080}
      durationInFrames={300} defaultProps={{lang: 'en', scenes: []}} calculateMetadata={calcPromo} />
  </>
);
```

- Node 脚本里量时长用 `FilePathSource('public/vo/zh/vo-hook.mp3')` 并 `input.dispose()`（官方 `get-audio-duration.md`）。
- `calculateMetadata` 返回值可覆盖 `durationInFrames / width / height / fps / props / defaultOutName / defaultCodec`；
  支持 `abortSignal`。
- 中英两个语言版本时长必然不同 → **每个语言一个 Composition**（或同一个 Composition 用 `--props` 切换），共享场景组件，
  文案放 `copy.{zh,en}.ts`。

### 4.5 素材：staticFile、图片、录屏
```tsx
import {Video} from '@remotion/media';
import {CanvasImage, staticFile, useVideoConfig} from 'remotion';

const {fps} = useVideoConfig();
<Video name="录屏: 画手势" src={staticFile('rec/gesture-draw.mp4')}
  trimBefore={2 * fps} durationInFrames={6 * fps} playbackRate={1.25} volume={0}
  style={{width: 1600, borderRadius: 16}} objectFit="cover" />
<CanvasImage src={staticFile('img/logo.png')} style={{width: 160, height: 160}} />
```

- 所有素材放 `public/`，用 `staticFile()` 引用；远程 URL 可直接传。
- 视频/音频用 `@remotion/media` 的 `<Video>`/`<Audio>`（新版推荐），图片用 `<CanvasImage>` 或 `<Img>`，
  GIF/APNG/WebP 动图用 `<AnimatedImage>`。
- 裁剪录屏优先用 `trimBefore`/`durationInFrames`（非破坏性）；必须导出独立文件时用 FFmpeg 且**必须重编码**，
  否则开头冻帧：`npx remotion ffmpeg -ss 00:00:05 -i in.mp4 -to 00:00:10 -c:v libx264 -c:a aac out.mp4`。
- Remotion 自带 ffmpeg/ffprobe：`npx remotion ffmpeg ...` / `npx remotion ffprobe ...`，Windows 上不用另装。
- 录屏前后静音自动裁：`loudnorm=print_format=json` 拿 `input_thresh`，再 `silencedetect=noise=${THRESH}dB:d=0.5`
  （官方 `silence-detection.md`）。
- 〔补充〕NextGestures 录屏建议 60fps 录、30fps 合成；录屏里关掉系统光标，用 kit 的 `Cursor` 组件按关键帧重画光标，
  这样可以放大、加涟漪、加点击音效且永远不会「瞬移」。

### 4.6 字体加载（防止首帧字体未就绪 / 字符被裁）
```tsx
// Google Fonts（官方推荐方式，自动阻塞渲染直到字体就绪）
import {loadFont} from '@remotion/google-fonts/Manrope';
const {fontFamily} = loadFont('normal', {weights: ['600', '800'], subsets: ['latin']});

// 本地字体（@remotion/fonts），模块顶层 await
import {loadFont as loadLocal} from '@remotion/fonts';
import {staticFile} from 'remotion';
await Promise.all([
  loadLocal({family: 'NG Sans SC', url: staticFile('fonts/NotoSansSC-Bold.subset.woff2'), weight: '700'}),
  loadLocal({family: 'NG Sans SC', url: staticFile('fonts/NotoSansSC-Regular.subset.woff2'), weight: '400'}),
]);
```

- 字体 URL 来自 props 时：在 `useEffect` 里 `loadFont`，配合 `useDelayRender()` 的 `delayRender/continueRender/cancelRender`。
- Every 的通用写法（任何异步资源都适用）：`const [h] = useState(() => delayRender('fonts'))`，加载完 `continueRender(h)`。
- 〔补充〕中文字体文件很大：用全片文案做子集化（如 fonttools `pyftsubset --text-file=all-copy.txt`），只加载需要的字重；
  中英混排时 `fontFamily: '"Manrope", "NG Sans SC", sans-serif'` 让西文走 Manrope、中文回落到中文字体。

### 4.7 字幕
- 统一用 `Caption` 类型 JSON：`{text, startMs, endMs, timestampMs, confidence, pageBreakAfter?}`（`@remotion/captions`）。
- 已有 `.srt` → `parseSrt()`（配合 `useDelayRender` 异步读取）。
- 转写：`npx remotion whisper transcribe public/vo-full.wav`（`@remotion/whisper-webgpu` + `@huggingface/transformers`，
  需要 GPU）。**非英语必须用多语言模型（如 `small`）并显式传 `language`，不支持自动检测**；`small.en` 只能英文。
- 显示：`npx remotion elements use https://www.remotion.dev/elements/captions/basic-captions/ --composition <id> --yes`，
  生成 `basic-captions.element.tsx`（不要改它），把 `<BasicCaptions>` 放进对应片段的组件里，字幕数组内联。
- 字幕对空白敏感：英文每个词前要带空格（`" world"`）。
- 〔补充〕NextGestures 的 VO 是 TTS 生成的，文本已知：**不必转写**，直接按「每句一条」用 TTS 返回的分段时长生成
  `Caption[]`；中文按句/按意群断行（每行 ≤ 16 字），不要逐字跳动。

### 4.8 文字批注、测量
- `@remotion/rough-notation`：`<Highlight> <Circle> <Underline> <StrikeThrough> <CrossedOff> <Box> <Bracket>`，
  `progress={interpolate(frame, [15, 40], [0, 1], clamp)}`。Mason 的「改写」招式：红色 StrikeThrough 划掉旧词（~10 帧），
  下一拍 Slam 新词进高亮框——讲「改变」的产品最有营销感的一招（例：划掉「右键→菜单→子菜单」，砸入「画一笔」）。
- `@remotion/layout-utils`：`measureText()`、`fitText({text, withinWidth, fontFamily})`（标题自动缩放，记得 `Math.min` 封顶）、
  `fillTextBox()` 检查溢出——双语版同一个框里中英长度差很多，用它防溢出。

### 4.9 其他坑（汇总）
- `AbsoluteFill` 默认 `flex-direction: column`，面板会意外竖排（Every）。
- Tailwind 可以用，但禁用 `transition-*`/`animate-*`。
- `toneFrequency`（变调）只在服务端渲染生效，Studio 预览听不到。
- `@remotion/effects` 的 WebGL 特效（lightLeak 等）需要 `Config.setChromiumOpenGlRenderer('angle')` 或 `--gl=angle`。
- 渲染用 Remotion 自带浏览器，不要设 `--browser-executable`。
- 用户（你）在对话外改过的代码不要覆盖（官方「Preserve user changes」）。

## 5. 配音（TTS）、配乐与音效
### 5.1 TTS（Memex `gemini-tts` skill）
- **关键技巧：多段配音一次请求生成**。Gemini TTS 跨请求音色不保证一致 → 把所有段落拼成一个 prompt，
  段间插 `[3 second pause]`，一次生成整条音频，再用 ffmpeg `silencedetect`（自适应阈值，从 −35dB / 1.5s 逐步放宽）
  在静音中点切开，每段两端留 0.15s 呼吸。输出 `vo-<id>.mp3` + 每段 `duration` 的 JSON + `vo-full.wav`。
- 命令形态：`node scripts/generate-tts.mjs --segments segments.json --output-dir public/vo/zh --voice Kore --director-notes "..."`，
  `segments.json = [{id, text}]`，需要 `GEMINI_API_KEY` + ffmpeg。默认模型 `gemini-3.1-flash-tts-preview`。
- Director's notes 只写 Style / Pacing / Accent，具体描述胜过形容词（「带笑意的声音」胜过「热情」）；
  行内音频标签 `[excited] [short pause] [serious] [whispers]`，**中文文本里也用英文标签效果最好**；单段 < 600 token。
  如果模型把导演说明读出来，加前言「Generate speech for the following transcript only...」。
- 声音参考：专业旁白 Kore / Charon / Alnilam；温暖 Sulafat / Achird / Aoede；活力 Puck / Fenrir / Laomedeia。
- 安全提醒：该脚本缺依赖时会自动 `npm install @google/genai`，用之前先读一遍再在 video 项目里运行。
- 〔补充〕中文配音也可以换成别的 TTS（Azure、火山/豆包、CosyVoice 等），关键是保留「一次生成 → 静音切分 → 输出每段时长」这套流程。

### 5.2 配乐与节拍网格（Mason）
- **先有配乐再 build**：音乐的 BPM 已知，切点才能落拍。`make_soundtrack.py`（numpy+scipy 合成原创无版权音乐）：
  `python make_soundtrack.py --bpm 120 --fps 30 --sections "intro:2,drop:7,break:3,drop:2,outro:1" --key A --mode minor --out public/audio`
  → `music.wav`、`sfx/{whoosh,riser,impact,pop,slap,tick,shutter,stamp}.wav`、`beats.json`。
- 一小节 = 240 / BPM 秒（120 BPM = 2s）。**30fps 下选能整除的 BPM：90、100、120、150**。
- 情绪→参数：燃 120 minor；自信极简 100 minor；优雅 100 major；沉稳电影感 90 minor；俏皮 120 major。
  内置合成器是电子风；要原声/管弦就让用户自带曲子，并要 BPM + 第一个强拍时间。
- 音乐段落 = 故事段落：intro（张力、tick、riser）→ drop 落主张 → break 讲「怎么做到/AI 为什么重要」→ 第二个 drop 给证据 → outro 和弦落 Logo。

### 5.3 混音
- 音乐 `volume={0.7}`，SFX 0.4–0.8；**有人声时音乐闪避到 ~0.35**；最终响度 `loudnorm` 到 **−14 LUFS**（Mason）。
- 每类动作固定一个音：slam→pop、stamp→stamp、sticky→slap、wipe→whoosh、光标→click、落地/穿越→impact、
  最终 Logo→ding/和弦。**whoosh 提前 6–10 帧开始**，峰值才落在切点上。
- 品牌片可用 `https://remotion.media/` 的通用音效（mouse-click、page-turn、ding、shutter-modern、whip、switch、whoosh），
  别用 meme 音效。

```tsx
// 音乐闪避：VO 区间内压低音量（音量曲线写成 interpolate，Studio 里显示为音量包络）
const MusicBed: React.FC<{scenes: SceneTiming[]}> = ({scenes}) => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const inVo = isInsideVoiceover(frame, scenes, fps);      // 自己根据 scenes 算
  const fadeOut = interpolate(frame, [durationInFrames - 2 * fps, durationInFrames], [1, 0],
    {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  return <Audio name="Music" src={staticFile('audio/music.wav')} loop volume={(inVo ? 0.35 : 0.7) * fadeOut} />;
};
```
〔补充〕上面 `inVo` 是硬切，实际建议对 VO 起止各做 6–8 帧 interpolate 过渡，避免音量突跳。

## 6. 审阅：清单 + 多智能体评审
### 6.1 渲染-审阅循环（Every + Mason）
1. 每个场景先出一张 still：`npx remotion still <Id> out/test.png --frame=60`。
2. 批量取帧：`npx remotion render <Id> out/frames --frames=0,30,90 --image-format=png`
   （文件名 `element-<帧号>.png`，按最大帧位数补零，**列目录别猜文件名**）。
3. 取帧位置（Mason）：每个场景的中点和稳定末帧、每个 Overlay 转场中点（转场开始后约 5 帧）、每次光标点击、
   每次 zoom-through 末帧、最后一帧。拼成 contact sheet 先看总览，再打开可疑帧。
4. 音频：`ffmpeg ... showwavespic` 出波形，看瞬态是否落拍、drop 是否在计划位置；**最终必须人耳听**——agent 听不见。

Windows 版 review_frames（PowerShell，替代 Mason 的 bash 脚本）〔补充〕：

```powershell
param([string]$Comp, [int]$Fps, [double[]]$Seconds)
$out = "review/$Comp"; New-Item -ItemType Directory -Force $out | Out-Null
$frames = $Seconds | ForEach-Object { [int][math]::Floor($_ * $Fps) }
npx remotion render $Comp $out "--frames=$($frames -join ',')" --image-format=png --log=error
# 重命名成连续序号，再用 tile 滤镜拼 4 列 contact sheet
$i = 0
Get-ChildItem $out -Filter 'element-*.png' | Sort-Object Name | ForEach-Object {
  Copy-Item $_.FullName ("$out/seq{0:D3}.png" -f $i); $i++ }
$rows = [math]::Ceiling($i / 4)
npx remotion ffmpeg -y -i "$out/seq%03d.png" -vf "scale=640:-1,tile=4x$($rows):padding=8:color=gray" -frames:v 1 "$out/contact-sheet.png"
Remove-Item "$out/seq*.png"
```
用法：`./review.ps1 -Comp Promo-zh-16x9 -Fps 30 -Seconds 1.5,3.2,4.5,10,24.9`。

### 6.2 自检清单（合并 Every / Memex / Mason）
- [ ] **叙事**：第 1 秒一眼读懂且与标题/封面承诺一致；前 3 秒出产品；每个场景有目的、有张有弛、高潮前留气口；
  「只有我们能做到的那一刻」时长最多；完整演示一个任务；片尾一个标题 + 一个 CTA（真实 tagline）
- [ ] **真实性**：UI 文案与真实产品一致；无占位文案；无编造的数据/证言/Logo
- [ ] **画面**：大字不裁切；每种背景色上对比度够；手机尺寸可读；每帧可当海报；最亮点 = 焦点；
  弹窗/名牌/批注不挡被指的文字；光标点击落在目标上；转场中点完全盖住切点；zoom-through 末帧被下一场景颜色铺满；
  无线性缓动；相邻场景运动模式不同；无 >2s 静止；静音可看懂
- [ ] **音频**：VO 都在 `public/`，场景时长 = 音频时长；音效与动作对应且落拍；人声下音乐闪避；成片 −14 LUFS

### 6.3 四路并行评审（Every —— 「找出你看了 50 遍后再也看不见的问题」）
自己迭代 2–3 轮后，渲染约 20 帧（峰值时刻 + 转场帧）到 `out/review/`，**并行**启动 4 个子 agent，各读 PNG，返回按优先级排序的修改清单：
1. **设计/版式**：歪斜、未对齐、比例、裁切
2. **文字/可读性**：720p 可读性、对比度、截断、错别字（中英两版都要查）
3. **叙事/节奏**：故事弧、注意力起伏、时长是否「挣到了」、CTA 力度
4. **品牌一致性**：字体、颜色、UI chrome 是否与真实 NextGestures 一致
汇总 4 份 + 自己的笔记 → 一份修订计划 → 下一轮渲染。

常见反馈 → 修法（Every）：「字被切了」→ line-height/overflow；「卡顿」→ 动画时序过快/过慢、计数器跳字速率；
「这个标签是编的」→ 换成录屏里的真文案；「这里多停一会」→ 延长场景时长、**动画时序不变**；「整体偏长」→ 删冗余场景。
「要更有创意」→ 回到概念阶段换概念，**不是加特效**（Mason）。每次手动修正都沉淀回 `brand.ts` 或 `src/kit/`。

## 7. 渲染与交付
```bash
npx remotion studio                                   # 预览（官方要求先开 Studio 再写代码）
npx remotion compositions                             # 列出 ID；render 必须显式给 ID，否则非交互终端会失败
npx remotion still Promo-zh-16x9 out/f60.png --frame=60
npx remotion render Promo-zh-16x9 out/promo-zh-raw.mp4 --codec=h264 --crf=18
npx remotion render Promo-zh-16x9 out/promo-zh-raw.mp4 --props='{"lang":"zh"}'   # 或 --props=./props.json（浅合并 defaultProps）
# 响度标准化（Mason）
npx remotion ffmpeg -i out/promo-zh-raw.mp4 -c:v copy -af loudnorm=I=-14:TP=-1:LRA=11 -c:a aac -b:a 192k out/promo-zh.mp4
# GIF（Every）
npx remotion ffmpeg -y -i out/clip.mp4 -vf "fps=15,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3" out/clip.gif
```

`remotion.config.ts`（Every 的渲染默认值）：

```ts
import {Config} from '@remotion/cli/config';
Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setCodec('h264');
Config.setCrf(18);
// 用到 @remotion/effects / WebGL 时：
// Config.setChromiumOpenGlRenderer('angle');
```

速度/质量（Windows）：
- `--concurrency` **不要超过 CPU 线程数**（Mason）；WebGL 重的场景用 `--gl=angle --concurrency=1`（官方 maps 技术文档）。
- 〔补充〕`npx remotion benchmark` 可测最佳并发；`--concurrency` 也接受百分比（如 `50%`）。
  `--crf` 越小质量越高（18 视觉无损，23 默认附近）；`--x264-preset` 可在 `veryfast`（快）与 `slow`（小体积）间权衡；
  JPEG 帧格式比 PNG 快，`--jpeg-quality` 默认 80，宣传片可提到 90–95。截至我所知 `--hardware-acceleration` 只在 macOS 生效，
  Windows 上靠多核并发。长片（10 分钟 = 18000 帧）先用 `--frames=0-899` 分段试渲。
- 〔补充〕只渲染某一段：`--frames=1800-2700`；静音预览版：`--muted`。

### 7.1 平台规格
Every 的表（仅 X 相关）：X 横屏 1920×1080 / 竖屏 1080×1920，最长 2:20；YouTube 1920×1080；Shorts/Reels/TikTok 1080×1920。

〔补充〕中文平台（发布前请再核对平台最新要求）：

| 平台 | 建议画幅 | 尺寸 | 备注 |
|---|---|---|---|
| B 站 | 16:9 | 1920×1080（可 4K） | 长片主阵地；章节标题对应「分段章节」时间戳；封面单独做 |
| 知乎 | 16:9 | 1920×1080 | 偏讲解，教程/原理向剪辑 |
| 小红书 | 3:4 或 9:16 | 1080×1440 / 1080×1920 | 前 3 秒决定一切；大字幕；单功能短片（30–90s） |
| X | 16:9 或 9:16 | 1920×1080 / 1080×1920 | 英文版；≤ 2:20，长片发预告 + 链接 |

每种画幅**单独一个 Composition**（共享场景组件，布局按宽高分支），不要后期裁切。

## 8. 值得复制的组件 / 文件
| 来源 | 路径（`D:/develop/remotion-research/` 下） | 用途 |
|---|---|---|
| Mason | `mason-plv/product-launch-video/assets/kit/anim.ts` | `k()` 带 clamp 的关键帧插值（单点自动保持）+ `easeInOut`/`easeOut` |
| Mason | `mason-plv/product-launch-video/assets/kit/beat.ts` | `makeGrid(bpm, fps)`：拍/小节 → 帧号，切点落拍 |
| Mason | `mason-plv/product-launch-video/assets/kit/Cursor.tsx` | 关键帧缓动移动的鼠标光标 + 点击涟漪/按压（教程片核心） |
| Mason | `mason-plv/product-launch-video/assets/kit/Type.tsx` | `Slam`（落拍砸字）、`Stamp`（盖章抖动）、`Annotation`（自绘手写箭头+标签）、`NamedCursor`（Figma 式命名光标） |
| Mason | `mason-plv/product-launch-video/assets/kit/Transitions.tsx` | `MarkerWipe`（马克笔擦除）、`ShutterCut`（快门闭合闪白）、`StickySlap`（便利贴拍上再揭走），放在 `TransitionSeries.Overlay` 里 |
| Mason | `mason-plv/product-launch-video/assets/kit/Sfx.tsx` | 在指定帧放一次性音效（`Sequence layout="none"` + `<Audio>`） |
| Mason | `mason-plv/product-launch-video/assets/kit/Grain.tsx` | 动态胶片颗粒（feTurbulence，每 2 帧换种子），全片顶层 |
| Mason | `mason-plv/product-launch-video/scripts/make_soundtrack.py` | 合成原创配乐 + 8 种 SFX + `beats.json`（Python，需 numpy/scipy） |
| Mason | `mason-plv/product-launch-video/scripts/review_frames.sh` | 批量 still + contact sheet（bash；Windows 用 §6.1 的 PowerShell 版） |
| Memex | `memex-plv/skills/gemini-tts/scripts/generate-tts.mjs` | 一次请求多段配音 → 静音切分 → 每段 mp3 + 时长 JSON |
| Memex | `memex-plv/skills/product-launch-video/SKILL.md` §4.3 | 内联代码片段：`fadeIn`/`springPop`/`useHeroEntrance`/`useCardCascade`/`useTextSlam`/`useAmbientDrift`（需自己补 `slideIn/scaleIn/blurIn/float/pulse`） |
| Every | `everyinc-plv/remotion.config.ts` | 渲染默认值（jpeg 帧、h264、crf 18、覆盖输出） |
| 官方 | `remotion-skills/skills/remotion-best-practices/remotion-markup/transitions.md` | `SlideInPresentation` 自定义转场模板、`LightLeakOverlay` 光晕 Overlay |
| 官方 | `remotion-skills/.../remotion-interactivity/timeline-structure.md` | `Title`/`Chapter` + `Track` + Root `Folder` 完整可编辑结构范例 |
| 官方 | Elements：`npx remotion elements use https://www.remotion.dev/elements/captions/basic-captions/` | 基础字幕组件（安装后不要改生成文件） |

Mason kit 的复制方式：整个 `assets/kit/` → `video/app/src/kit/`；组件都通过 props 换色，不要在 kit 里写死品牌色。
注意 kit 里 `Slam/Stamp` 用的是普通 `div`，不是 `Interactive.Div`——需要 Studio 可编辑时自己包一层 `Interactive.create()`。

## 9. NextGestures 落地建议〔综合推导〕
**目录**
```
video/
  .claude/skills/remotion-best-practices/   # 已复制官方 skill（仅 .md）
  docs/remotion-skill-essence.md            # 本文件
  app/                                      # create-video 生成的 Remotion 项目
    launch-brief.md  storyboard.json
    public/{rec,img,fonts,audio,vo/zh,vo/en}/
    src/kit/                                # Mason kit + 自己的 GestureTrail、KeyCap、AiPanel 等
    src/ng/brand.ts                         # 颜色/字体唯一来源（从 NextGestures src 的主题变量抄）
    src/ng/copy.zh.ts  copy.en.ts           # 双语文案
    src/ng/scenes/*.tsx                     # 一场景一文件
    src/ng/Promo.tsx  Tutorial.tsx          # 编排层：TransitionSeries + Overlay + 音乐 + Sfx + Grain
    src/Root.tsx                            # Promo-{zh,en}-{16x9,3x4}、Tutorial-<feature>-{zh,en}，场景放 Folder
```

**宣传片（3–10 分钟）**：结构 A（问题→方案）开头 60s 内讲完核心主张并给出最强 demo（画手势 → AI 动作完成），
之后按功能分章（结构 B 走查），每章 = 痛点钩子 → 一次完整演示（真实录屏 + 重绘光标 + 手写批注 + 推镜）→ 一句话小结；
章节转场统一用「手势轨迹 wipe」（把 `MarkerWipe` 改成沿 SVG path 描边的轨迹）。片尾：主张回扣 + 下载地址。

**单功能教程（30–90s）**：模板化一个 `Tutorial` Composition，props = `{feature, lang, recording, trim, steps[], captions}`，
用 `calculateMetadata` 按该功能的 VO 时长定片长；步骤用 `KeyCap`（快捷键键帽）+ `Annotation`（箭头）+ `Cursor`；
同一模板批量渲染全部功能 × 两种语言（`--props=./props/<feature>.<lang>.json`）。

**最重要的 5 条**
1. 先写 `launch-brief.md` + `storyboard.json`，过两道 GATE 再写代码。
2. VO 先生成，**音频时长是时间轴唯一事实来源**（calculateMetadata）。
3. 真实 UI、真实文案、真实数据，绝不编造；前 3 秒出产品；字幕烧进画面。
4. 所有动画帧驱动、非线性缓动、切点落拍；转场在编排层统一做，避免 `fade()` 叠字。
5. 每个场景出 still，contact sheet 自审 + 4 路并行评审，最后人耳听一遍并做 −14 LUFS。
