//! 引擎提示文案（分片 a）：[zh-CN, zh-TW, en]
pub const ENTRIES: &[(&str, [&str; 3])] = &[
    (
        "a.action.wakeFailed",
        [
            "{name} 已运行，请在高级设置中检查托盘唤醒快捷键",
            "{name} 已執行，請在進階設定中檢查系統匣喚醒快捷鍵",
            "{name} is running. Check its tray shortcut in advanced settings.",
        ],
    ),
    (
        "a.action.noWindowTarget",
        [
            "找不到 {name} 的可执行文件，请选择「再次启动程序」",
            "找不到 {name} 的執行檔，請選擇「再次啟動程式」",
            "No executable found for {name}. Select “launch it again”.",
        ],
    ),
    (
        "a.action.unsupported",
        [
            "当前版本不支持此动作",
            "目前版本不支援此動作",
            "This action is not supported in this version",
        ],
    ),
    (
        "a.action.launchFailed",
        [
            "启动失败: {name}",
            "啟動失敗：{name}",
            "Failed to launch: {name}",
        ],
    ),
    (
        "a.http.emptyBody",
        ["（响应内容为空）", "（回應內容為空）", "(empty response)"],
    ),
    (
        "a.http.failedTitle",
        [
            "请求失败 · HTTP {status}",
            "請求失敗 · HTTP {status}",
            "Request failed · HTTP {status}",
        ],
    ),
    (
        "a.http.sent",
        [
            "请求已发送 ({status})",
            "請求已送出 ({status})",
            "Request sent ({status})",
        ],
    ),
    (
        "a.http.sentEmpty",
        [
            "请求已发送 ({status})，响应为空",
            "請求已送出 ({status})，回應為空",
            "Request sent ({status}), empty response",
        ],
    ),
    (
        "a.http.copied",
        [
            "已复制响应内容 ({status})",
            "已複製回應內容 ({status})",
            "Response copied ({status})",
        ],
    ),
    (
        "a.http.noSelection",
        [
            "没有取到选中的文字，请先选中内容",
            "沒有取得選取的文字，請先選取內容",
            "No text selected. Select some text first",
        ],
    ),
    (
        "a.http.badUrl",
        [
            "请求地址需以 http:// 或 https:// 开头",
            "請求網址需以 http:// 或 https:// 開頭",
            "The URL must start with http:// or https://",
        ],
    ),
    (
        "a.http.badMethod",
        [
            "不支持的请求方法: {method}",
            "不支援的請求方法：{method}",
            "Unsupported request method: {method}",
        ],
    ),
    (
        "a.http.requestFailed",
        ["请求失败", "請求失敗", "Request failed"],
    ),
    (
        "a.cmd.aiIdInvalid",
        [
            "AI 动作 ID 无效或重复",
            "AI 動作 ID 無效或重複",
            "AI action ID is invalid or duplicated",
        ],
    ),
    (
        "a.cmd.aiNeedsFields",
        [
            "AI 动作需要名称与选文占位符",
            "AI 動作需要名稱與選取文字預留位置",
            "An AI action needs a name and the selection placeholder",
        ],
    ),
    (
        "a.cmd.aiDeleted",
        [
            "AI 动作已删除",
            "AI 動作已刪除",
            "The AI action was deleted",
        ],
    ),
    (
        "a.cmd.profileNotFound",
        ["未找到配置组", "找不到設定群組", "Profile not found"],
    ),
    (
        "a.cmd.gestureNotFound",
        ["未找到手势", "找不到手勢", "Gesture not found"],
    ),
    (
        "a.cmd.globalNoPassthrough",
        [
            "Global 配置组不能交给程序自带手势",
            "Global 設定群組不能交給程式內建手勢",
            "The Global profile cannot defer to an app's own gestures",
        ],
    ),
    (
        "a.cmd.globalNoProgram",
        [
            "Global 配置组不能指定程序",
            "Global 設定群組不能指定程式",
            "The Global profile cannot be bound to a program",
        ],
    ),
    (
        "a.cmd.globalNoDelete",
        [
            "Global 配置组不能删除",
            "Global 設定群組不能刪除",
            "The Global profile cannot be deleted",
        ],
    ),
    (
        "a.cmd.switchWindow",
        [
            "请在倒计时结束前切换到要测试的窗口",
            "請在倒數結束前切換到要測試的視窗",
            "Switch to the window you want to test before the countdown ends",
        ],
    ),
    (
        "a.perm.unknownKind",
        [
            "未知权限类型: {kind}",
            "未知的權限類型：{kind}",
            "Unknown permission type: {kind}",
        ],
    ),
    (
        "a.autostart.noHome",
        ["缺少 HOME", "缺少 HOME", "HOME is not set"],
    ),
    (
        "a.autostart.removeFailed",
        [
            "删除启动项失败: {error}",
            "刪除啟動項失敗：{error}",
            "Failed to remove the startup item: {error}",
        ],
    ),
    (
        "a.autostart.writeFailed",
        [
            "写入启动项失败: {error}",
            "寫入啟動項失敗：{error}",
            "Failed to write the startup item: {error}",
        ],
    ),
    (
        "a.autostart.regOpen",
        [
            "打开注册表项失败",
            "開啟登錄檔項目失敗",
            "Failed to open the registry key",
        ],
    ),
    (
        "a.autostart.regWrite",
        [
            "写入注册表失败",
            "寫入登錄檔失敗",
            "Failed to write to the registry",
        ],
    ),
    (
        "a.hotkey.toggleCtx",
        [
            "总开关快捷键 [{label}]",
            "總開關快速鍵 [{label}]",
            "Master toggle hotkey [{label}]",
        ],
    ),
    (
        "a.hotkey.ctx",
        ["快捷键 [{label}]", "快速鍵 [{label}]", "Hotkey [{label}]"],
    ),
    (
        "a.hotkey.sameAsToggle",
        [
            "快捷键 {label} 已被用作总开关快捷键，请换一个组合",
            "快速鍵 {label} 已被用作總開關快速鍵，請換一個組合",
            "Hotkey {label} is already the master toggle hotkey. Choose another combination",
        ],
    ),
    (
        "a.hotkey.dupInProfile",
        [
            "同一配置组内已有手势使用 {label}",
            "同一設定群組內已有手勢使用 {label}",
            "Another gesture in this profile already uses {label}",
        ],
    ),
    (
        "a.engine.tooBored",
        ["你也太无聊了", "你也太無聊了", "You must be really bored"],
    ),
    ("a.engine.miss", ["未识别", "未辨識", "Not recognized"]),
    (
        "a.engine.missNearest",
        [
            "未识别 · 最接近：{name}",
            "未辨識 · 最接近：{name}",
            "Not recognized · Closest: {name}",
        ],
    ),
    (
        "a.engine.missElsewhere",
        [
            "「{name}」只在 {app} 里有效",
            "「{name}」只在 {app} 裡有效",
            "\"{name}\" only works in {app}",
        ],
    ),
    ("a.engine.verifyHit", ["✓ {name}", "✓ {name}", "✓ {name}"]),
    (
        "a.engine.strokeTooShort",
        [
            "轨迹太短，请重新录制",
            "軌跡太短，請重新錄製",
            "The stroke is too short. Please record again",
        ],
    ),
    (
        "a.io.writeFailed",
        [
            "写入失败: {path}",
            "寫入失敗：{path}",
            "Failed to write: {path}",
        ],
    ),
    (
        "a.io.readFailed",
        [
            "读取失败: {path}",
            "讀取失敗：{path}",
            "Failed to read: {path}",
        ],
    ),
    (
        "a.io.backupFailed",
        [
            "备份当前配置失败: {path}",
            "備份目前設定失敗：{path}",
            "Failed to back up the current config: {path}",
        ],
    ),
    (
        "a.io.badPath",
        ["无效的文件路径", "無效的檔案路徑", "Invalid file path"],
    ),
    (
        "a.io.dialogFailed",
        [
            "打开文件窗口失败（0x{code}）",
            "開啟檔案視窗失敗（0x{code}）",
            "Failed to open the file dialog (0x{code})",
        ],
    ),
    (
        "a.io.filterName",
        [
            "NextGestures 配置",
            "NextGestures 設定",
            "NextGestures config",
        ],
    ),
    ("a.io.allFiles", ["所有文件", "所有檔案", "All files"]),
    (
        "a.io.exportTitle",
        ["导出配置", "匯出設定", "Export config"],
    ),
    (
        "a.io.importTitle",
        ["导入配置", "匯入設定", "Import config"],
    ),
];
