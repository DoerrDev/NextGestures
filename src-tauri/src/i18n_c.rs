//! quickformater（AI 动作、结果卡片）的提示文案。条目顺序：[zh-CN, zh-TW, en]

pub const ENTRIES: &[(&str, [&str; 3])] = &[
    (
        "c.ai.wrongAction",
        ["动作类型错误", "動作類型錯誤", "Wrong action type"],
    ),
    (
        "c.ai.actionDeleted",
        [
            "AI 动作已删除",
            "AI 動作已刪除",
            "This AI action has been deleted",
        ],
    ),
    (
        "c.ai.urlInvalid",
        [
            "AI 接口地址格式错误",
            "AI 介面位址格式錯誤",
            "Invalid AI endpoint URL",
        ],
    ),
    (
        "c.ai.urlScheme",
        [
            "AI 接口地址须使用 HTTP 或 HTTPS",
            "AI 介面位址須使用 HTTP 或 HTTPS",
            "The AI endpoint URL must use HTTP or HTTPS",
        ],
    ),
    (
        "c.ai.urlNoHost",
        [
            "AI 接口地址缺少主机名",
            "AI 介面位址缺少主機名稱",
            "The AI endpoint URL is missing a host name",
        ],
    ),
    (
        "c.ai.urlNotBase",
        [
            "AI 接口请填写基本地址",
            "AI 介面請填寫基本位址",
            "Enter only the base URL of the AI endpoint",
        ],
    ),
    (
        "c.ai.selectionTooLong",
        [
            "选中的文字过长，请缩短选区",
            "選取的文字過長，請縮短選取範圍",
            "The selected text is too long. Select less text.",
        ],
    ),
    (
        "c.ai.promptTooLarge",
        [
            "请检查 Prompt 占位符或缩短选文",
            "請檢查 Prompt 預留位置或縮短選取文字",
            "Check the prompt placeholders or shorten the selected text",
        ],
    ),
    (
        "c.ai.timeout",
        ["AI 请求超时", "AI 要求逾時", "AI request timed out"],
    ),
    (
        "c.ai.connectFailed",
        [
            "连接 AI 接口失败，请检查地址及网络",
            "連線 AI 介面失敗，請檢查位址及網路",
            "Failed to connect to the AI endpoint. Check the URL and your network.",
        ],
    ),
    (
        "c.ai.authFailed",
        [
            "AI 接口鉴权失败（HTTP {status}），请检查 API Key",
            "AI 介面驗證失敗（HTTP {status}），請檢查 API Key",
            "AI endpoint authentication failed (HTTP {status}). Check your API key.",
        ],
    ),
    (
        "c.ai.notFound",
        [
            "AI 接口地址或模型不存在（HTTP 404）",
            "AI 介面位址或模型不存在（HTTP 404）",
            "AI endpoint or model not found (HTTP 404)",
        ],
    ),
    (
        "c.ai.rateLimited",
        [
            "AI 接口请求受限（HTTP 429），请稍后重试",
            "AI 介面要求受限（HTTP 429），請稍後重試",
            "AI endpoint rate limited (HTTP 429). Try again later.",
        ],
    ),
    (
        "c.ai.requestFailed",
        [
            "AI 接口请求失败（HTTP {status}）",
            "AI 介面要求失敗（HTTP {status}）",
            "AI endpoint request failed (HTTP {status})",
        ],
    ),
    (
        "c.ai.readFailed",
        [
            "读取 AI 响应失败",
            "讀取 AI 回應失敗",
            "Failed to read the AI response",
        ],
    ),
    (
        "c.ai.responseTooLarge",
        [
            "AI 响应超过大小限制",
            "AI 回應超過大小限制",
            "The AI response exceeds the size limit",
        ],
    ),
    (
        "c.ai.streamBadFormat",
        [
            "AI 流式响应格式错误",
            "AI 串流回應格式錯誤",
            "Invalid AI streaming response format",
        ],
    ),
    (
        "c.ai.serviceError",
        [
            "AI 服务返回错误",
            "AI 服務回傳錯誤",
            "The AI service returned an error",
        ],
    ),
    (
        "c.ai.incomplete",
        [
            "AI 回复未完整生成",
            "AI 回覆未完整產生",
            "The AI reply was not fully generated",
        ],
    ),
    (
        "c.ai.streamInterrupted",
        [
            "AI 流式响应提前中断",
            "AI 串流回應提前中斷",
            "The AI streaming response ended early",
        ],
    ),
    (
        "c.ai.badFormat",
        [
            "AI 响应格式错误",
            "AI 回應格式錯誤",
            "Invalid AI response format",
        ],
    ),
    (
        "c.ai.noText",
        [
            "AI 响应缺少文本内容",
            "AI 回應缺少文字內容",
            "The AI response contains no text",
        ],
    ),
    (
        "c.ai.empty",
        [
            "AI 返回了空内容",
            "AI 回傳了空白內容",
            "The AI returned empty content",
        ],
    ),
    (
        "c.ai.noWindow",
        [
            "没有可获取选中文本的前台窗口",
            "沒有可取得選取文字的前景視窗",
            "No foreground window to get selected text from",
        ],
    ),
    (
        "c.ai.busy",
        [
            "已有 AI 动作正在处理，请稍候",
            "已有 AI 動作正在處理，請稍候",
            "Another AI action is in progress. Please wait.",
        ],
    ),
    (
        "c.card.loadFailed",
        [
            "卡片页面加载失败",
            "卡片頁面載入失敗",
            "Failed to load the card page",
        ],
    ),
    (
        "c.card.layoutFailed",
        [
            "卡片页面布局失败",
            "卡片頁面版面配置失敗",
            "Failed to lay out the card page",
        ],
    ),
    (
        "c.card.noMonitor",
        [
            "找不到 AI 卡片所在显示器",
            "找不到 AI 卡片所在的螢幕",
            "Could not find the monitor for the AI card",
        ],
    ),
    (
        "c.card.alreadyOpen",
        [
            "已有结果卡片打开，请稍候",
            "已有結果卡片開啟，請稍候",
            "A result card is already open. Please wait.",
        ],
    ),
    (
        "c.card.noModel",
        [
            "请先在「AI 动作 → AI 服务」中填写模型",
            "請先在「AI 動作 → AI 服務」中填寫模型",
            "Set a model first under AI Actions → AI Service",
        ],
    ),
    (
        "c.card.processFailed",
        [
            "AI 结果处理失败",
            "AI 結果處理失敗",
            "Failed to process the AI result",
        ],
    ),
    (
        "c.card.alreadyNatural",
        [
            "原文已经很自然，无需修改 👍",
            "原文已經很自然，無需修改 👍",
            "The text already reads naturally. No changes needed 👍",
        ],
    ),
];
