# 发布清单与文案

成片在 `video/app/out/final/`，封面在 `video/app/out/covers/`（`node scripts/render-covers.mjs` 重新生成）。
链接统一用：GitHub `https://github.com/DoerrDev/NextGestures`，文档 `https://doerrdev.github.io/NG-Doc/`。

| 片子 | 文件 | 规格 | 时长 | 封面 | 平台 |
|---|---|---|---|---|---|
| A 产品介绍 | `promo-a.zh-CN.mp4` | 1920×1080 | 4:08 | `cover-a.jpg` | B 站、知乎 |
| B 竖版 | `promo-b.zh-CN.mp4` | 1080×1440 | 3:54 | `cover-b.jpg` | 小红书 |
| C 英文 | `promo-c.en.mp4` | 1920×1080 | 3:40 | `cover-c.jpg` | X |
| D 设计与实现 | `promo-d.zh-CN.mp4` | 1920×1080 | 7:00 | `cover-d.jpg` | 知乎（也适合 B 站科技区） |
| E 皮肤与笔刷 | `promo-e.zh-CN.mp4` / `promo-e-xhs.zh-CN.mp4` | 16:9 / 3:4 | 3:02 | `cover-e.jpg` / `cover-e-xhs.jpg` | B 站 / 小红书 |

所有成片响度已归一到 −14 LUFS（各平台的推荐值），配音为 edge-tts 合成音，配乐为本仓库 `scripts/ambient.py` 生成，无版权问题。
B 站投稿时建议在「声明」里勾选「AI 合成音」。

---

## A · B 站 / 知乎

**标题**：鼠标会说话：按住右键画一笔，后退、关标签、开软件、AI 翻译全搞定｜NextGestures

**简介**：
NextGestures 是一款免费开源的鼠标手势工具，支持 Windows 10 / 11 和 macOS 12 及以上（Apple Silicon 与 Intel 通用）。
按住右键画一笔就能执行操作：后退、关闭标签页、打开程序、发送快捷键、截图录屏，选中文字还能直接交给 AI 翻译或改写。
每个程序可以有自己的一套手势，内置 33 套皮肤和 37 种轨迹笔刷，第一次打开有上手教程。

下载与源码：https://github.com/DoerrDev/NextGestures
使用文档：https://doerrdev.github.io/NG-Doc/

**分P / 章节**：
```
00:00 开场
00:18 NextGestures 是什么
00:34 基础手势
01:01 自己做一个手势
01:22 一个手势能做什么
01:45 不画线也能触发
02:07 每个程序各一套
02:36 选中文字交给 AI
03:06 截图、贴图、录屏
03:26 皮肤与笔刷
03:43 上手教程
03:54 下载
```

**标签**：鼠标手势, Windows, macOS, Mac 软件, 效率工具, 开源软件, 软件推荐, 生产力, AI 翻译, 截图工具, Rust, Tauri

**知乎**：标题同上；正文可贴简介 + 章节，问题挂到「有哪些好用的 Windows 效率工具？」「Mac 上有哪些好用的效率软件？」「有哪些冷门但好用的软件？」一类话题下。

---

## B · 小红书（竖版）

**标题**（≤20 字）：右键画一笔就够了｜免费开源效率神器

**正文**：
用了这个以后，我几乎不再点浏览器的后退按钮了 🖱️
按住鼠标右键画一笔：
← 后退　↓→ 关标签　↑→ 恢复刚关的标签
画个 N 打开记事本，选中英文画一笔直接 AI 翻译
截图、贴图、录屏也是一笔
每个软件可以有自己的一套手势，还有 33 套皮肤可换 ✨
免费开源，Windows 和 Mac 都能用
GitHub 搜 NextGestures（链接放评论区）

**话题**：#效率工具 #windows #电脑技巧 #软件推荐 #开源软件 #办公技巧 #鼠标手势

---

## C · X（英文）

**Post**：
Hold right-click. Draw a stroke. That's it.

NextGestures is a free, open-source mouse gesture app for Windows 10/11 and macOS 12+ (Apple Silicon & Intel):
← back · ↓→ close tab · draw N to open Notepad
per-app gesture sets, AI translate/rewrite on selected text, screenshot & screen recording, 33 skins, 37 trail brushes.

https://github.com/DoerrDev/NextGestures

**Thread follow-up**（可选）：Built with Tauri 2 + Rust: a system mouse hook on its own thread (WH_MOUSE_LL on Windows, CGEventTap on macOS), a $1-style recognizer without rotation normalization, and a deterministic Canvas brush engine. Docs: https://doerrdev.github.io/NG-Doc/

X 单条视频上限对普通账号是 2:20。如果账号没有长视频权限，请改发前 2 分钟的剪辑：
`ffmpeg -i out/final/promo-c.en.mp4 -t 140 -c copy out/final/promo-c.en.x-short.mp4`
剪的时候在 2:16（AI 段开头）前收尾更自然：`-t 136`。

---

## D · 知乎（深度版）

**标题**：按住右键画的这一笔，经历了什么？——一个跨 Windows 和 macOS 的鼠标手势软件的设计与实现

**导语**：
做一个鼠标手势软件听起来简单：记下轨迹，认出形状，执行动作。真做起来每一步都有坑：右键还得能正常弹菜单，轨迹要跟手，认错一次用户就不想再用了。
这期视频从系统鼠标钩子（Windows 低级钩子 / macOS CGEventTap）讲到识别算法、笔刷引擎、读取选中文字和截图录屏，全部基于 NextGestures 的实际代码（Tauri 2 + Rust，MIT 协议）。

**章节**：
```
00:00 开场
00:23 项目概况
00:46 整体结构：钩子线程、通道、引擎线程
01:31 右键的两种身份
01:59 认出这一笔：改进的 $1 识别
02:55 每个程序各不相同
03:39 轨迹与笔刷
03:59 皮肤与 CSS 清洗
04:25 拿到选中的文字
05:08 交给 AI
05:40 截图与录屏
06:14 看不见的细节
06:44 开源与反馈
```

**话题**：Windows 开发, macOS 开发, Rust, 软件开发, 开源项目, 人机交互

源码：https://github.com/DoerrDev/NextGestures

---

## E · 皮肤与笔刷（B 站 16:9 / 小红书 3:4）

**B 站标题**：37 种笔刷、33 套皮肤：鼠标手势也能这么好看｜NextGestures

**简介**：
NextGestures 的轨迹笔刷和界面皮肤合集：彗星、刀光、樱枝、花吹雪、毛笔、星河、霓虹、萤火……
轨迹颜色、粗细、辉光都能调；33 套内置皮肤，每套自带一支相配的笔刷。
想自己做？一套皮肤就是一个 CSS 文件加一份 skin.json，点「用 AI 设计」复制提示词交给 AI 就能生成。
下载：https://github.com/DoerrDev/NextGestures
皮肤教程：https://doerrdev.github.io/NG-Doc/

**章节**：
```
00:00 三十七种笔刷
00:43 每天的那几笔
01:05 调出自己的轨迹
01:28 三十多套皮肤
01:50 自己做一套
02:35 浅色与深色
02:48 下载
```

**小红书标题**：鼠标轨迹也能这么好看？37 种笔刷随便换

**小红书正文**：
给鼠标手势换了个皮肤 🎨
彗星、樱枝、花吹雪、毛笔、霓虹、萤火……一共 37 种轨迹笔刷
界面也有 33 套皮肤，琥珀色老显示器、白瓷、黑色电影雨夜都很好看
不满意还能让 AI 帮你写一套自己的
免费开源，Windows 和 Mac 都能用，GitHub 搜 NextGestures

**话题**：#桌面美化 #windows美化 #效率工具 #软件推荐 #开源软件
