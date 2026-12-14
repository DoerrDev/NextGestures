//! 引擎提示文案（分片 b）：[zh-CN, zh-TW, en]
pub const ENTRIES: &[(&str, [&str; 3])] = &[
    (
        "b.pin.title",
        [
            "贴图 · 拖动移动 / 滚轮缩放 / 空格编辑 / 单按 Ctrl 折叠 / Esc 关闭",
            "貼圖 · 拖曳移動 / 滾輪縮放 / 空白鍵編輯 / 單按 Ctrl 摺疊 / Esc 關閉",
            "Pin · drag to move / wheel to zoom / Space to edit / tap Ctrl to collapse / Esc to close",
        ],
    ),
    (
        "b.pin.limit",
        [
            "已有 20 张贴图，请先关闭部分贴图",
            "已有 20 張貼圖，請先關閉部分貼圖",
            "20 pins are already open. Close some first.",
        ],
    ),
    (
        "b.pin.nothing",
        [
            "剪贴板里没有图片或文字，也没有可恢复的贴图",
            "剪貼簿裡沒有圖片或文字，也沒有可還原的貼圖",
            "The clipboard has no image or text, and there are no pins to restore.",
        ],
    ),
    (
        "b.pin.badPixels",
        [
            "图片像素长度错误",
            "圖片像素長度錯誤",
            "Invalid image pixel data length",
        ],
    ),
    (
        "b.pin.noMonitor",
        ["没有可用的显示器", "沒有可用的螢幕", "No display available"],
    ),
    (
        "b.pin.historyBroken",
        [
            "贴图历史损坏",
            "貼圖歷史記錄已損毀",
            "Pin history is corrupted",
        ],
    ),
    (
        "b.pin.loadTimeout",
        [
            "贴图窗口加载超时",
            "貼圖視窗載入逾時",
            "Pin window timed out while loading",
        ],
    ),
    (
        "b.pin.closed",
        ["贴图已关闭", "貼圖已關閉", "The pin has been closed"],
    ),
    (
        "b.pin.toolbarTitle",
        ["贴图工具栏", "貼圖工具列", "Pin toolbar"],
    ),
    (
        "b.img.needBinary",
        [
            "需要二进制图片数据",
            "需要二進位圖片資料",
            "Binary image data required",
        ],
    ),
    (
        "b.img.noMeta",
        [
            "缺少图片元数据",
            "缺少圖片中繼資料",
            "Image metadata is missing",
        ],
    ),
    (
        "b.img.metaTooBig",
        [
            "图片元数据过大",
            "圖片中繼資料過大",
            "Image metadata is too large",
        ],
    ),
    (
        "b.img.metaIncomplete",
        [
            "图片元数据不完整",
            "圖片中繼資料不完整",
            "Image metadata is incomplete",
        ],
    ),
    (
        "b.img.encodeFailed",
        ["图片编码失败", "圖片編碼失敗", "Failed to encode image"],
    ),
    ("b.img.pngFilter", ["PNG 图片", "PNG 圖片", "PNG image"]),
    (
        "b.img.badPath",
        ["无效的保存路径", "無效的儲存路徑", "Invalid save path"],
    ),
    (
        "b.ov.noMonitor",
        ["没有可用显示器", "沒有可用的螢幕", "No display available"],
    ),
    (
        "b.ov.badBounds",
        [
            "无效的显示器范围",
            "無效的螢幕範圍",
            "Invalid display bounds",
        ],
    ),
    (
        "b.cap.openAlready",
        [
            "已有框选窗口打开",
            "已有框選視窗開啟",
            "A selection window is already open",
        ],
    ),
    (
        "b.cap.needPerm",
        [
            "请在系统设置中授予屏幕录制权限",
            "請在系統設定中授予螢幕錄影權限",
            "Grant screen recording permission in System Settings",
        ],
    ),
    (
        "b.cap.threadDied",
        [
            "截图线程异常退出",
            "截圖執行緒異常結束",
            "The screenshot thread exited unexpectedly",
        ],
    ),
    (
        "b.cap.selClosed",
        [
            "选区已经关闭",
            "選取範圍已關閉",
            "The selection has been closed",
        ],
    ),
    (
        "b.cap.selTitle",
        [
            "框选区域 · Esc 取消",
            "框選區域 · Esc 取消",
            "Select area · Esc to cancel",
        ],
    ),
    (
        "b.cap.selTimeout",
        [
            "框选窗口加载超时",
            "框選視窗載入逾時",
            "Selection window timed out while loading",
        ],
    ),
    (
        "b.cap.layoutChanged",
        [
            "显示器布局已变化",
            "螢幕配置已變更",
            "Display layout has changed",
        ],
    ),
    (
        "b.cap.monitorGone",
        [
            "显示器已断开",
            "螢幕已中斷連線",
            "The display has been disconnected",
        ],
    ),
    (
        "b.cap.selWinClosed",
        [
            "框选窗口已关闭",
            "框選視窗已關閉",
            "The selection window has been closed",
        ],
    ),
    (
        "b.cap.tooSmall",
        [
            "截图区域至少为 16 × 16 像素，且必须位于同一显示器",
            "截圖區域至少為 16 × 16 像素，且必須位於同一個螢幕",
            "The screenshot area must be at least 16 × 16 pixels and on a single display",
        ],
    ),
    (
        "b.cap.editStarted",
        [
            "已经进入截图编辑",
            "已進入截圖編輯",
            "Screenshot editing has already started",
        ],
    ),
    (
        "b.cap.recSelClosed",
        [
            "录屏选区已关闭",
            "螢幕錄影選取範圍已關閉",
            "The recording selection has been closed",
        ],
    ),
    (
        "b.cap.editClosed",
        [
            "截图编辑已关闭",
            "截圖編輯已關閉",
            "Screenshot editing has been closed",
        ],
    ),
    (
        "b.cap.shotFailed",
        [
            "截图失败：{error}",
            "截圖失敗：{error}",
            "Screenshot failed: {error}",
        ],
    ),
    (
        "b.cap.recFailed",
        [
            "录屏失败：{error}",
            "螢幕錄影失敗：{error}",
            "Recording failed: {error}",
        ],
    ),
    (
        "b.rec.already",
        [
            "已有一个录屏任务",
            "已有一個螢幕錄影工作",
            "A recording is already in progress",
        ],
    ),
    (
        "b.rec.needMac",
        [
            "录屏需要 macOS 12.3 或更新版本",
            "螢幕錄影需要 macOS 12.3 或更新版本",
            "Screen recording requires macOS 12.3 or later",
        ],
    ),
    (
        "b.rec.needPerm",
        [
            "请在系统设置中授予 NextGestures 屏幕录制权限",
            "請在系統設定中授予 NextGestures 螢幕錄影權限",
            "Grant NextGestures screen recording permission in System Settings",
        ],
    ),
    (
        "b.rec.winAudio",
        [
            "无法录制系统声音，请检查默认播放设备",
            "無法錄製系統聲音，請檢查預設播放裝置",
            "Unable to record system audio. Check the default playback device",
        ],
    ),
    (
        "b.rec.keysFailed",
        ["无法显示按键", "無法顯示按鍵", "Unable to show key presses"],
    ),
    (
        "b.rec.optionUnsupported",
        [
            "当前系统不支持这个录制选项",
            "目前系統不支援這個錄影選項",
            "This recording option is not supported on this system",
        ],
    ),
    (
        "b.rec.noSelection",
        [
            "没有打开的录屏选区",
            "沒有開啟的螢幕錄影選取範圍",
            "No recording selection is open",
        ],
    ),
    (
        "b.rec.toolbarTimeout",
        [
            "录屏工具栏加载超时",
            "螢幕錄影工具列載入逾時",
            "Recording toolbar timed out while loading",
        ],
    ),
    ("b.rec.title", ["录屏", "螢幕錄影", "Screen recording"]),
    (
        "b.rec.ended",
        [
            "录屏任务已结束",
            "螢幕錄影工作已結束",
            "The recording has ended",
        ],
    ),
    (
        "b.rec.started",
        [
            "录屏已启动",
            "螢幕錄影已啟動",
            "Recording has already started",
        ],
    ),
    (
        "b.rec.threadDied",
        [
            "录屏线程异常退出",
            "螢幕錄影執行緒異常結束",
            "The recording thread exited unexpectedly",
        ],
    ),
    (
        "b.rec.notRecording",
        [
            "没有正在进行的录屏",
            "沒有進行中的螢幕錄影",
            "No recording in progress",
        ],
    ),
    (
        "b.rec.saving",
        [
            "录屏正在保存",
            "螢幕錄影正在儲存",
            "The recording is being saved",
        ],
    ),
    (
        "b.rec.running",
        [
            "录屏正在进行",
            "螢幕錄影正在進行",
            "A recording is in progress",
        ],
    ),
    (
        "b.rec.badFps",
        [
            "无效的录屏帧率",
            "無效的螢幕錄影影格率",
            "Invalid recording frame rate",
        ],
    ),
    (
        "b.rec.cancelled",
        ["录屏已取消", "螢幕錄影已取消", "Recording cancelled"],
    ),
    ("b.rec.mp4Filter", ["MP4 视频", "MP4 影片", "MP4 video"]),
    ("b.rec.gifFilter", ["GIF 动图", "GIF 動畫", "GIF animation"]),
    (
        "b.rec.badExt",
        [
            "请使用 .mp4 或 .gif 文件扩展名",
            "請使用 .mp4 或 .gif 副檔名",
            "Use a .mp4 or .gif file extension",
        ],
    ),
    (
        "b.rec.exportThreadDied",
        [
            "录屏导出线程异常退出",
            "螢幕錄影匯出執行緒異常結束",
            "The recording export thread exited unexpectedly",
        ],
    ),
    (
        "b.rec.saveFailedTitle",
        [
            "保存录屏失败",
            "儲存螢幕錄影失敗",
            "Failed to save recording",
        ],
    ),
    (
        "b.rec.savedTo",
        [
            "录屏已保存：{path}",
            "螢幕錄影已儲存：{path}",
            "Recording saved: {path}",
        ],
    ),
    (
        "b.rec.sourceKept",
        [
            "{error}\n\n原始 MP4 保存在：\n{path}",
            "{error}\n\n原始 MP4 儲存於：\n{path}",
            "{error}\n\nThe original MP4 is saved at:\n{path}",
        ],
    ),
    (
        "b.rec.tooSmallOutput",
        [
            "输出画面的宽高至少需要 16 像素，请扩大选区",
            "輸出畫面的寬高至少需要 16 像素，請擴大選取範圍",
            "The output must be at least 16 pixels in width and height. Enlarge the selection.",
        ],
    ),
    (
        "b.rec.noFolder",
        [
            "找不到录屏的保存目录",
            "找不到螢幕錄影的儲存資料夾",
            "Cannot find the folder to save the recording",
        ],
    ),
    (
        "b.rec.tempFailed",
        [
            "创建临时输出文件失败",
            "建立暫存輸出檔案失敗",
            "Failed to create temporary output file",
        ],
    ),
    (
        "b.rec.gifFailed",
        ["导出 GIF 失败", "匯出 GIF 失敗", "Failed to export GIF"],
    ),
    (
        "b.rec.mp4WriteFailed",
        ["写入 MP4 失败", "寫入 MP4 失敗", "Failed to write MP4"],
    ),
    (
        "b.rec.saveFailed",
        [
            "保存录屏失败",
            "儲存螢幕錄影失敗",
            "Failed to save recording",
        ],
    ),
    (
        "b.rec.noGifFrames",
        [
            "录屏没有可导出的 GIF 画面",
            "螢幕錄影沒有可匯出的 GIF 畫面",
            "The recording has no frames to export as GIF",
        ],
    ),
    (
        "b.rec.cleanupFailed",
        [
            "清理上一次录屏编码初始化失败",
            "清理上一次螢幕錄影編碼初始化失敗",
            "Failed to clean up the previous encoder initialization",
        ],
    ),
    (
        "b.rec.encoderFailed",
        [
            "编码器启动失败（{w}×{h}，{fps} FPS），请降低清晰度或帧率",
            "編碼器啟動失敗（{w}×{h}，{fps} FPS），請降低畫質或影格率",
            "Failed to start the encoder ({w}×{h}, {fps} FPS). Lower the quality or frame rate.",
        ],
    ),
    (
        "b.rec.macMedia",
        [
            "macOS 媒体框架操作失败",
            "macOS 媒體框架操作失敗",
            "macOS media framework operation failed",
        ],
    ),
    (
        "b.rec.winMf",
        [
            "启动 Windows Media Foundation 失败，请检查是否安装媒体功能包",
            "啟動 Windows Media Foundation 失敗，請檢查是否已安裝媒體功能套件",
            "Failed to start Windows Media Foundation. Check that the Media Feature Pack is installed.",
        ],
    ),
    (
        "b.rec.winH264Init",
        [
            "初始化 H.264 编码器失败，请检查 Windows 媒体功能",
            "初始化 H.264 編碼器失敗，請檢查 Windows 媒體功能",
            "Failed to initialize the H.264 encoder. Check Windows media features.",
        ],
    ),
    (
        "b.rec.winH264Size",
        [
            "Windows H.264 编码器拒绝此画面大小",
            "Windows H.264 編碼器拒絕此畫面大小",
            "The Windows H.264 encoder rejected this frame size",
        ],
    ),
    (
        "b.rec.winMp4Failed",
        [
            "创建 MP4 编码器失败",
            "建立 MP4 編碼器失敗",
            "Failed to create MP4 encoder",
        ],
    ),
    (
        "b.rec.winBeginFailed",
        [
            "启动 MP4 编码失败",
            "啟動 MP4 編碼失敗",
            "Failed to start MP4 encoding",
        ],
    ),
    (
        "b.rec.winFrameFailed",
        [
            "写入视频帧失败",
            "寫入影片影格失敗",
            "Failed to write video frame",
        ],
    ),
    (
        "b.rec.winFinalize",
        [
            "完成 MP4 文件失败",
            "完成 MP4 檔案失敗",
            "Failed to finalize MP4 file",
        ],
    ),
    (
        "b.rec.winCapture",
        ["桌面捕获失败", "桌面擷取失敗", "Desktop capture failed"],
    ),
    (
        "b.rec.winScaledCapture",
        [
            "桌面缩放捕获失败",
            "桌面縮放擷取失敗",
            "Scaled desktop capture failed",
        ],
    ),
];
