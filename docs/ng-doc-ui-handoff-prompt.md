# 任务：把 NextGestures 文档站的内容同步到新 UI（方案 A · Mica 原生）

你在 NextGestures 仓库里工作。NextGestures 是一个 Windows 鼠标手势工具（Tauri + React）。它的文档站在 `NG-Doc/` 目录，用 VitePress 1.6.4 搭建。**`NG-Doc/` 是一个独立的 git 仓库**，嵌套在主仓库里面，所以提交时要在 `NG-Doc/` 目录里执行 git 命令。

文档站的外观已经从原来的「纸墨 + 橙色 + 硬阴影」手绘风，换成了和应用本体一致的 Fluent / Mica 风格。主题框架已经搭好，你的工作是**把内容（配图、动画、页面细节）迁移到新风格**。不要重新设计外壳。

## 一、先读这些

| 文件 | 作用 |
|---|---|
| `src/styles.css`（主仓库） | **设计的唯一来源**。应用的令牌、组件长相都以它为准 |
| `docs/docs-ui-proposals.html`（主仓库） | 选定方案的静态样稿，用浏览器打开后看 `#a`，是你要对齐的视觉目标 |
| `preview_cn.png`（主仓库） | 应用主窗口的简体中文截图 |
| `NG-Doc/.vitepress/theme/tokens.css` | 应用令牌 + VitePress 变量映射 + 旧 `--ng-*` 兼容别名 |
| `NG-Doc/.vitepress/theme/style.css` | 外壳样式：顶栏、侧栏、内容面板、正文排版、提示块、表格、`.ng-fig`、`.shot` |
| `NG-Doc/.vitepress/theme/Home.vue` | 新首页（首屏 + 6 张功能卡片 + 更多入口 + 页脚） |
| `NG-Doc/.vitepress/theme/components/` | 共享组件，用法见下 |
| `NG-Doc/.vitepress/theme/diagrams/*.vue` | 7 个文档配图，**还是旧风格，主要工作在这里** |

旧版首页的 6 个动画演示被移除了，原始代码可以用下面两条命令找回（在 `NG-Doc/` 目录里执行）：

```bash
git show HEAD:.vitepress/theme/Home.vue        # 6 个演示的 SVG 结构
git show HEAD:.vitepress/theme/style.css       # 对应的 keyframes（"功能动画卡片" 一节，类名前缀 a- ~ f-）
```

> 如果框架改动已经提交，`HEAD` 就不是旧版了。先用 `git log --oneline -- .vitepress/theme/Home.vue` 找到改版前的那个提交，再用 `git show <提交>:路径` 读取。

## 二、设计规则（必须遵守）

1. **颜色只用令牌**，例如 `var(--text)`、`var(--text-2)`、`var(--text-3)`、`var(--line)`、`var(--line-strong)`、`var(--surface)`、`var(--surface-2)`、`var(--bg)`、`var(--accent)`、`var(--accent-soft)`、`var(--accent-line)`、`var(--subtle)`、`var(--ok)`、`var(--warn)`、`var(--danger)`。
   - SVG 里不允许出现写死的十六进制颜色，`#fff`、`#fbfaf6`、`#1c1b19` 这类全都要换掉。半透明用 `color-mix(in srgb, var(--accent) 20%, transparent)`。
   - 深色模式（`html.dark`）必须同样好看，令牌会自动切换，前提是你没有写死颜色。
2. **动作分类色**：按键 `--c-key`、网址 `--c-url`、程序 `--c-app`、AI `--c-ai`、截图/贴图/录屏等工具 `--c-tool`；触发方式统一用 `--accent`。配图里出现某类动作时，用对应的分类色。
3. **字体**：正文和标签用 `var(--sans)`，键名、网址、尺寸数字用 `var(--mono)`。手写体（`var(--hand)` / `var(--hand-zh)`）**只用于少量批注**（每张图最多 1～2 处），不要再整段使用。
4. **形状语言**跟着应用走：
   - 圆角：小元素 4～6px，卡片 8～12px。
   - 1px `--line` 细边框，阴影用 `--shadow` / `--shadow-lg`。**不要硬投影**（旧版那种 `5px 5px 0` 的实色偏移阴影）。
   - 不要粗黑描边。原来的「黑色显示器边框」「黑色工具栏」改成 `--surface` 加 `--line-strong` 描边，或者用 `--text` 做小面积的强调。
   - 鼠标轨迹：`--accent` 色，stroke-width 3～5，圆头圆角，起点画实心圆、拐点画空心圆，参考应用里的轨迹回放和样稿方案 B 的画布。
   - 光标：`fill: var(--surface)`，`stroke: var(--text)`。
   - 键帽：用 `<Keys>` 组件；SVG 里画的键帽要模仿它（`--surface` 底、`--line-strong` 边框、等宽字体）。
5. **动画**只用 CSS keyframes，不引入 JS 动画库。保留原有的演示含义和节奏，循环时长 5～7 秒。必须支持 `prefers-reduced-motion`：停在一帧能看懂结果的画面上，不能整体隐藏。
6. 每个 SVG 都要有 `viewBox`、`role="img"` 和描述动画内容的中文 `aria-label`。
7. 类名放在 `<style scoped>` 里，或者加组件专属前缀，避免多个配图之间互相污染。
8. **不要改** `tokens.css` 里的令牌值（要改就先改应用的 `src/styles.css`，再同步过来），也不要改 `style.css` 的外壳部分。除非发现明确的 bug，改了要在汇报里说明。除了 reduced-motion 的场景，不要用 `!important`。

## 三、可直接用的组件（已全局注册，Markdown 和 Vue 里都能用）

```vue
<Keys k="Ctrl+W" />                 <!-- 组合键键帽；size="sm" 小号；含加号键用 :keys="['Ctrl','+']" -->
<ActIcon icon="cut" kind="tool" />  <!-- 分类色图标块；icon 见 components/icons.ts，kind: trigger|key|url|app|ai|tool；size: sm|md|lg -->
<DemoStage grid label="演示：……">   <!-- 动画舞台：grid=应用画布网格，dots=点阵；loop 秒数会写进 var(--ng-loop) -->
  <svg viewBox="0 0 320 200">…</svg>
</DemoStage>
<FeatureCard icon="corner" title="…" tag="…" link="/guide/…">
  <template #stage>…</template>     <!-- 可选：动画 -->
  描述文字
  <template #eg>…</template>        <!-- 可选：底部示例 -->
</FeatureCard>
<AppWindow />                       <!-- 应用主窗口缩略（HTML 还原），数据写在组件内 -->
```

需要新图标时加到 `components/icons.ts`，规格是 24×24、`stroke="currentColor"` 的线性图标。

## 四、要做的事（按顺序）

### 1. 迁移 7 个文档配图（`diagrams/*.vue`）

| 组件 | 用在 |
|---|---|
| `EdgeZones.vue` | `guide/triggers/edge.md` |
| `WheelSequence.vue` | `guide/triggers/wheel.md` |
| `FireTiming.vue` | `guide/timing/on-release.md`, `guide/timing/immediate.md` |
| `ProfileResolve.vue` | `guide/profiles/global.md`, `guide/profiles/passthrough.md` |
| `AiModes.vue` | `guide/ai/index.md` |
| `ScreenshotFlow.vue` | `guide/actions/screenshot.md` |
| `PinOps.vue` | `guide/actions/pin.md` |

每个配图都要：
- 按第二节的规则重画配色、字体和形状，**图里表达的信息和动画顺序保持不变**。
- 外层保持 `<figure class="ng-fig">…<figcaption>…</figcaption></figure>`，画框样式由 `style.css` 统一提供。
- 修正图注里过时的描述，例如 `EdgeZones.vue` 的图注写着「8 个边角区域（橙色）」，现在应该是蓝色。
- 清理 `--ng-ink`、`--ng-paper`、`--ng-accent`、`--ng-muted`、`--ng-rule`、`--ng-zh-hand`、`--vp-font-family-base`，全部换成新令牌。

### 2. 首页 6 张功能卡片的动画演示

在 `Home.vue` 每个 `<FeatureCard>` 里加 `#stage` 插槽，用 `<DemoStage>` 包 SVG，把旧版的 6 个演示（边角触发、滚轮触发、截图贴图、AI 翻译、选中就搜、区域录屏）用新风格重做。
- 建议每个演示拆成一个组件，放在 `components/demos/`（例如 `EdgeDemo.vue`），在 `Home.vue` 里引入。
- 演示里的动作颜色要和卡片的 `kind` 一致：截图和录屏用 `--c-tool`，AI 用 `--c-ai`，网址用 `--c-url`。
- 加上舞台后检查卡片高度是否整齐、在 3 列 / 2 列 / 1 列下是否正常（断点是 1080px 和 640px）。

### 3. 正文细节同步

- 按键组合：正文里像 `Ctrl + W` 这样描述快捷键的地方，可以换成 `<Keys k="Ctrl+W" />`。只换明确表示按键的地方，不要动代码示例。
- 界面用语：文档里引用的按钮名、标签名，要和应用当前的中文文案一致（见 `src/locales/zh-CN.json`）。发现不一致就改文档，并在汇报里列出来。
- 文档最后一次大更新是 v1.4.3，应用现在是 v1.6.0（新增多语言支持）。如果某个功能的描述明显过时，修正它；拿不准的列出来，不要猜。

### 4. 截图（只检查，不改图）

`NG-Doc/public/images/ui/*.png` 一共 25 张，是旧版应用的截图。你没法生成真实截图，**不要编辑、替换或伪造图片**。逐张对照 `preview_cn.png` 和当前 UI 代码，列出明显过时的截图和原因，留给人工重拍。

### 5. 收尾

- 全部配图迁移完成后，用 `grep -rn "\-\-ng-" NG-Doc/.vitepress` 确认没有残留引用，然后删除 `tokens.css` 里的「旧令牌兼容别名」那一段。
- 如果 `Ma Shan Zheng` 字体已经没有地方使用，从 `config.mts` 的 Google Fonts 链接里去掉它。

## 五、验证

在 `NG-Doc/` 目录里：

```bash
npm ci            # 首次
npm run dev       # http://127.0.0.1:4175/NG-Doc/
npm run build     # 必须通过
```

逐项检查，最好用浏览器截图实际看：
- [ ] 首页和每个带配图的页面，在 **1440px** 和 **390px** 两种宽度下都正常
- [ ] **浅色和深色**都检查（点顶栏的外观开关，或者给 `html` 加上 `dark` class）；深色下不能出现白底块、看不见的黑线或黑字
- [ ] 打开系统的「减少动态效果」后，每个动画都停在一帧能看懂的画面
- [ ] SVG 里搜不到写死的十六进制颜色：`grep -n "#[0-9a-fA-F]\{3,6\}" NG-Doc/.vitepress/theme/diagrams/*.vue NG-Doc/.vitepress/theme/components/demos/*.vue`
- [ ] `npm run build` 没有报错

## 六、汇报

完成后汇报：
1. 改了哪些文件，每个配图改了什么；
2. 正文里修正过的界面用语和过时描述；
3. 需要人工重拍的截图清单；
4. 拿不准、没有改的地方。

**不要 push。** 要提交的话，在 `NG-Doc/` 仓库里分几次提交（配图、首页演示、正文各一次），提交信息用英文，风格参考 `git log`。
