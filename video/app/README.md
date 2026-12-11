# NextGestures 视频

用 [Remotion](https://www.remotion.dev/) 做的宣传片和 NG-Doc 功能教学视频。画面里的界面全部是应用的真实截图，轨迹用的是应用自己的笔刷代码（`src/vendor/brushes.ts`）。

| 合成 | 内容 | 规格 |
|---|---|---|
| `PromoA-zh` / `PromoC-en` | 产品介绍（中 / 英） | 1920×1080，约 4 分钟 |
| `PromoB-xhs` | 小红书竖版 | 1080×1440 |
| `PromoD-zhihu` | 设计与实现（深度版） | 1920×1080，约 6.5 分钟 |
| `PromoE-looks` / `PromoE-xhs` | 皮肤与笔刷专题 | 16:9 / 3:4，约 3 分钟 |
| `cover-*` | 各平台封面 | 静帧 |
| `Tut-<id>-<lang>` | 功能教学（28 个 × 3 种语言） | 1920×1080，静音 |

发布文案、章节时间和平台说明见 `../docs/publish.md`；D 片里所有技术说法的出处见 `../docs/tech-facts.md`。

## 准备

```console
npm i
pip install edge-tts numpy scipy pillow   # 配音、配乐、联系表；另需 ffmpeg
```

截图、配音和配乐体积大且都能重新生成，所以不进 Git（只提交 `public/ui/*/manifest.json`）。新检出后按顺序生成：

```console
node scripts/sync-app.mjs                 # 从应用复制笔刷代码、笔刷名
# 另开终端在仓库根目录：npx vite --port 1430 --strictPort
node capture/capture.mjs                  # 真实界面截图 → public/ui/<lang>/
node capture/check-tutorials.mjs          # 校验教学脚本里的截图和目标框
python scripts/tts.py promo-a.zh-CN       # 配音 + 逐词字幕；其余：promo-b.zh-CN promo-c.en promo-d.zh-CN promo-e.zh-CN
python scripts/ambient.py 250 public/audio/promo-a.m4a
python scripts/ambient.py 236 public/audio/promo-b.m4a --seed 11 --key F --bpm 80
python scripts/ambient.py 230 public/audio/promo-c.m4a --seed 5 --key E --bpm 88
python scripts/ambient.py 422 public/audio/promo-d.m4a --seed 21 --key C --bpm 76
python scripts/ambient.py 186 public/audio/promo-e.m4a --seed 7 --key F --bpm 92
```

配乐是 `scripts/ambient.py` 现场合成的（固定种子，结果可复现），没有第三方素材。

## 常用命令

```console
npm run dev                                           # Remotion Studio 预览
node scripts/stills.mjs PromoE-looks 60,400,900       # 抽几帧拼成联系表，检查画面
python scripts/frames.py promo-e.zh-CN                # 看各场景、各句配音的帧位置

# 宣传片：渲染后两遍 loudnorm 到 −14 LUFS
npx remotion render PromoA-zh out/raw/promo-a.zh-CN.mp4 --crf=18 --timeout=120000
python scripts/finalize.py out/raw/promo-a.zh-CN.mp4 out/final/promo-a.zh-CN.mp4

node scripts/render-covers.mjs                        # 封面 → out/covers/

# 教学视频 → ../../NG-Doc/public/videos/<lang>/<id>.mp4 + 海报 .jpg，再插进文档页
node scripts/tut-index.mjs
node scripts/render-tutorials.mjs
node scripts/embed-docs.mjs
```

## 目录

- `content/` 配音稿（`promo-*.json`）和教学脚本（`tutorials/*.json`）
- `src/promo/` 宣传片：`Promo.tsx` 负责编排、字幕、转场、配乐，`scenes/` 是各个场景，`pace-*.json` 是句间停顿
- `src/tutorial/` 教学视频：步骤按阅读时间排开，相邻的界面步骤共用一个镜头
- `src/kit/` 通用部件：`AppShot`（截图 + 镜头 + 框选）、`Trail`（笔刷轨迹）、`recognizer`（与 Rust 同参数的识别算法）
- `capture/` 用 Playwright 驱动应用的浏览器模拟版截图，同时记下各控件的位置

## 许可

Remotion 对 3 人以内的团队和个人免费，更大的公司需要购买公司许可，见 [LICENSE](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)。
