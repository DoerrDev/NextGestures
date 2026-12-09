<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="NextGestures 圖示" />

  # NextGestures

  [简体中文](README.md) · [English](README.en.md) · **繁體中文**

  一款輕量、可自由自訂的 Windows 滑鼠手勢工具

  [下載](https://github.com/DoerrDev/NextGestures/releases/latest) · [使用文件](https://doerrdev.github.io/NG-Doc/zh-TW/) · [版本說明](Release.md)

</div>

<div align="center">
  <img src="preview_tw.png" alt="NextGestures 繁體中文介面" width="100%" />
</div>

## 這是什麼

NextGestures 常駐在系統匣。按住滑鼠右鍵畫一筆、在螢幕邊角滾動滾輪，或按下快速鍵，就能傳送組合鍵、啟動程式、開啟網頁、傳送 HTTP 請求、截圖、貼圖、錄影，或把選取的文字交給 AI 處理。同一個手勢在不同程式中可以執行不同的動作。

## 功能一覽

| | |
| --- | --- |
| **觸發方式** | [滑鼠手勢](https://doerrdev.github.io/NG-Doc/zh-TW/guide/triggers/gesture.html)（右鍵／中鍵／側鍵）、[滾輪組合](https://doerrdev.github.io/NG-Doc/zh-TW/guide/triggers/wheel.html)、[螢幕邊角](https://doerrdev.github.io/NG-Doc/zh-TW/guide/triggers/edge.html)點按或停留、[全域快速鍵](https://doerrdev.github.io/NG-Doc/zh-TW/guide/triggers/hotkey.html) |
| **動作** | [傳送按鍵](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/hotkey.html)、[按鍵序列](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/key-sequence.html)、[啟動程式](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/launch-app.html)、[開啟網址](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/open-url.html)、[HTTP 請求](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/http-request.html) |
| **擷取工具** | [區域截圖與標註](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/screenshot.html)、[貼圖](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/pin.html)、[區域螢幕錄影](https://doerrdev.github.io/NG-Doc/zh-TW/guide/actions/record.html)（MP4／GIF） |
| **AI 動作** | 連接 OpenAI 相容服務進行翻譯、潤色，或執行自訂提示詞。[將結果顯示在卡片中，或直接取代選取的文字](https://doerrdev.github.io/NG-Doc/zh-TW/guide/ai/)。 |
| **依程式設定** | [程式設定組](https://doerrdev.github.io/NG-Doc/zh-TW/guide/profiles/apps.html)、[交給程式內建手勢](https://doerrdev.github.io/NG-Doc/zh-TW/guide/profiles/passthrough.html)、[匯入與匯出設定](https://doerrdev.github.io/NG-Doc/zh-TW/guide/profiles/import-export.html) |

NextGestures 也支援手勢衝突偵測、自訂軌跡與提示外觀、開機時啟動和自動更新。你可以從這裡或主視窗左側開啟[使用文件](https://doerrdev.github.io/NG-Doc/zh-TW/)。

## 安裝

從 [Releases](https://github.com/DoerrDev/NextGestures/releases/latest) 下載並執行 Windows 安裝程式。啟動後，點選系統匣圖示開啟主視窗，再依照[快速上手](https://doerrdev.github.io/NG-Doc/zh-TW/guide/)錄製第一個手勢。

## 緣起

靈感來自 [WGesture](https://github.com/lujjjh/WGesture)。它在我的新電腦上有相容性問題，專案也很久沒有維護，於是我自己寫了替代工具。

## 開發

- 前端：React + TypeScript + Vite
- 桌面框架：[Tauri 2](https://tauri.app/)
- 核心：Rust（`crates/core` 負責手勢辨識與設定，`crates/platform` 負責 Windows 平台互動，`src-tauri` 是應用程式層）

```bash
npm install
npm run tauri dev    # 啟動開發環境
npm run tauri build  # 建置安裝程式
```

使用文件放在獨立的 [NG-Doc](https://github.com/DoerrDev/NG-Doc) 儲存庫。
