<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="NextGestures icon" />

  # NextGestures

  [简体中文](README.md) · **English** · [繁體中文](README.zh-TW.md)

  A lightweight, customizable mouse gesture tool for Windows

  [Download](https://github.com/DoerrDev/NextGestures/releases/latest) · [Documentation](https://doerrdev.github.io/NG-Doc/en/) · [Release notes](Release.md)

</div>

<div align="center">
  <img src="preview_en.png" alt="NextGestures English interface" width="100%" />
</div>

## What is NextGestures?

NextGestures runs in the system tray. Hold the right mouse button and draw a gesture, scroll at a screen corner, or press a hotkey to send keystrokes, launch an app, open a webpage, send an HTTP request, capture or record part of the screen, pin an image, or send selected text to AI. The same gesture can run different actions in different apps.

## Features

| | |
| --- | --- |
| **Triggers** | [Mouse gestures](https://doerrdev.github.io/NG-Doc/en/guide/triggers/gesture.html) (right, middle, or side button), [mouse wheel gestures](https://doerrdev.github.io/NG-Doc/en/guide/triggers/wheel.html), [screen edges and corners](https://doerrdev.github.io/NG-Doc/en/guide/triggers/edge.html) (click or dwell), and [global hotkeys](https://doerrdev.github.io/NG-Doc/en/guide/triggers/hotkey.html) |
| **Actions** | [Send keys](https://doerrdev.github.io/NG-Doc/en/guide/actions/hotkey.html), [key sequences](https://doerrdev.github.io/NG-Doc/en/guide/actions/key-sequence.html), [launch an app](https://doerrdev.github.io/NG-Doc/en/guide/actions/launch-app.html), [open a URL](https://doerrdev.github.io/NG-Doc/en/guide/actions/open-url.html), and [send an HTTP request](https://doerrdev.github.io/NG-Doc/en/guide/actions/http-request.html) |
| **Capture tools** | [Capture and annotate a screen region](https://doerrdev.github.io/NG-Doc/en/guide/actions/screenshot.html), [pin an image to the screen](https://doerrdev.github.io/NG-Doc/en/guide/actions/pin.html), and [record a screen region](https://doerrdev.github.io/NG-Doc/en/guide/actions/record.html) as MP4 or GIF |
| **AI actions** | Connect an OpenAI-compatible service to translate, polish, or run a custom prompt. [Show the result in a card or replace the selected text](https://doerrdev.github.io/NG-Doc/en/guide/ai/). |
| **Per-app settings** | [App profiles](https://doerrdev.github.io/NG-Doc/en/guide/profiles/apps.html), [use the app’s own gestures](https://doerrdev.github.io/NG-Doc/en/guide/profiles/passthrough.html), and [import or export settings](https://doerrdev.github.io/NG-Doc/en/guide/profiles/import-export.html) |

NextGestures also detects gesture conflicts, lets you customize trails and hints, and supports launching at startup and automatic updates. Open the [documentation](https://doerrdev.github.io/NG-Doc/en/) from here or from the sidebar in the main window.

## Installation

Download and run the Windows installer from [Releases](https://github.com/DoerrDev/NextGestures/releases/latest). Once NextGestures is running, click its tray icon to open the main window and follow the [quick start](https://doerrdev.github.io/NG-Doc/en/guide/) to record your first gesture.

## Inspiration

NextGestures was inspired by [WGesture](https://github.com/lujjjh/WGesture). It had compatibility issues on my new computer and hadn’t been maintained for a while, so I built a replacement.

## Development

- Frontend: React + TypeScript + Vite
- Desktop shell: [Tauri 2](https://tauri.app/)
- Rust core: `crates/core` for gesture recognition and configuration, `crates/platform` for Windows integration, and `src-tauri` for the application layer

```bash
npm install
npm run tauri dev    # Start development
npm run tauri build  # Build the installer
```

The documentation lives in the [NG-Doc](https://github.com/DoerrDev/NG-Doc) repository.
