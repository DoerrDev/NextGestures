<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="NextGestures icon" />

  # NextGestures

  **简体中文** · [English](README.en.md) · [繁體中文](README.zh-TW.md)

  一款轻量、可自由定制的 Windows 鼠标手势工具

  [下载](../../releases/latest) · [使用文档](https://doerrdev.github.io/NG-Doc/) · [发布说明](Release.md)

</div>

<div align="center">
  <img src="preview_cn.png" alt="NextGestures 简体中文界面" width="100%" />
</div>

## 这是什么

NextGestures 常驻在系统托盘。按住鼠标右键画一笔、在屏幕边角滚一下滚轮，或者按一个快捷键，就能按下组合键、启动程序、打开网页、发送 HTTP 请求、截图贴图录屏，或者把选中的文字交给 AI 处理。同一个手势在不同程序里可以做不同的事。

## 功能一览

| | |
| --- | --- |
| **触发方式** | [鼠标轨迹](https://doerrdev.github.io/NG-Doc/guide/triggers/gesture)（右键 / 中键 / 侧键）、[滚轮组合](https://doerrdev.github.io/NG-Doc/guide/triggers/wheel)、[屏幕边角](https://doerrdev.github.io/NG-Doc/guide/triggers/edge)单击或停留、[全局快捷键](https://doerrdev.github.io/NG-Doc/guide/triggers/hotkey) |
| **动作** | [发送按键](https://doerrdev.github.io/NG-Doc/guide/actions/hotkey)、[按键序列](https://doerrdev.github.io/NG-Doc/guide/actions/key-sequence)、[启动程序](https://doerrdev.github.io/NG-Doc/guide/actions/launch-app)、[打开网址](https://doerrdev.github.io/NG-Doc/guide/actions/open-url)、[HTTP 请求](https://doerrdev.github.io/NG-Doc/guide/actions/http-request) |
| **截图工具** | [区域截图与标注](https://doerrdev.github.io/NG-Doc/guide/actions/screenshot)、[贴图](https://doerrdev.github.io/NG-Doc/guide/actions/pin)、[区域录屏](https://doerrdev.github.io/NG-Doc/guide/actions/record)（MP4 / GIF） |
| **AI 动作** | 接入 OpenAI 兼容服务，翻译、润色、自定义 Prompt，[结果显示在卡片里或直接替换原文](https://doerrdev.github.io/NG-Doc/guide/ai/) |
| **按程序配置** | [程序配置组](https://doerrdev.github.io/NG-Doc/guide/profiles/apps)、[交给程序自带手势](https://doerrdev.github.io/NG-Doc/guide/profiles/passthrough)、[导入与导出配置](https://doerrdev.github.io/NG-Doc/guide/profiles/import-export) |

另外还有轨迹冲突检测、轨迹与提示外观自定义、开机自启和自动更新。完整说明见[使用文档](https://doerrdev.github.io/NG-Doc/)，主窗口左侧的「文档」也能打开。

## 安装

从 [Releases](../../releases/latest) 下载 Windows 安装包并运行。启动后程序待在托盘里，单击托盘图标打开主窗口，然后跟着[快速上手](https://doerrdev.github.io/NG-Doc/guide/)录第一个手势。

## 缘起

灵感来自 [WGesture](https://github.com/lujjjh/WGesture)。它在我的新电脑上有兼容性问题，项目也很久没有维护，于是自己写了这个替代品。

## 开发

- 前端：React + TypeScript + Vite
- 桌面壳层：[Tauri 2](https://tauri.app/)
- 核心：Rust（`crates/core` 手势识别与配置，`crates/platform` Windows 平台交互，`src-tauri` 应用层）

```bash
npm install
npm run tauri dev    # 启动开发环境
npm run tauri build  # 打包安装包
```

使用文档在单独的仓库 [NG-Doc](https://github.com/DoerrDev/NG-Doc)。
