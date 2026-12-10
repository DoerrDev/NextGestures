// 视频截图用的示例数据。由 capture.mjs 通过 addInitScript 注入：先设置 window.__NG_LANG__，再执行本文件。
// devMock.ts 读到 window.__NG_MOCK__ 后用这里的配置代替默认数据。
;(() => {
  const lang = window.__NG_LANG__ || 'zh-CN'
  const L = (zh, en, tw) => (lang === 'en' ? en : lang === 'zh-TW' ? tw : zh)

  const apps = [
    { id: 'ng', name: 'NextGestures', path: 'C:\\Program Files\\NextGestures\\NextGestures.exe', icon: null, profile_target: null },
    { id: 'notepad', name: L('记事本', 'Notepad', '記事本'), path: 'C:\\Windows\\System32\\notepad.exe', icon: null, profile_target: 'notepad.exe' },
    { id: 'calc', name: L('计算器', 'Calculator', '小算盤'), path: 'Microsoft.WindowsCalculator', icon: null, profile_target: null },
    { id: 'code', name: 'Visual Studio Code', path: 'C:\\Users\\you\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', icon: null, profile_target: 'code.exe' },
    { id: 'chrome', name: 'Google Chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', icon: null, profile_target: 'chrome.exe' },
    { id: 'ps', name: 'Adobe Photoshop 2025', path: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Photoshop.exe', icon: null, profile_target: 'photoshop.exe' },
    { id: 'music', name: L('网易云音乐', 'Spotify', 'Spotify'), path: 'C:\\Program Files\\Music\\music.exe', icon: null, profile_target: null },
  ]

  window.__NG_MOCK__ = {
    apps,
    build: ({ g, hk, edge, btn }) => {
      const global = {
        id: 'global',
        name: 'Global',
        exe: '',
        gestures: [
          g(L('关闭标签页', 'Close tab', '關閉分頁'), hk('Ctrl', 'W'), { poly: [[0, 0], [0, 120], [110, 120]] }),
          g(L('后退', 'Back', '上一頁'), hk('Alt', 'Left'), { poly: [[120, 0], [0, 0]], fire_mode: 'Immediate' }),
          g(L('前进', 'Forward', '下一頁'), hk('Alt', 'Right'), { poly: [[0, 0], [120, 0]], fire_mode: 'Immediate' }),
          g(L('重新打开标签页', 'Reopen closed tab', '重新開啟分頁'), hk('Ctrl', 'Shift', 'T'), { poly: [[0, 120], [0, 0], [110, 0]] }),
          g(L('最小化窗口', 'Minimize window', '最小化視窗'), hk('Win', 'Down'), { poly: [[0, 0], [0, 120]] }),
          g(L('最大化窗口', 'Maximize window', '最大化視窗'), hk('Win', 'Up'), { poly: [[0, 120], [0, 0]] }),
          g(L('上一个桌面', 'Previous desktop', '上一個桌面'), hk('Ctrl', 'Win', 'Left'), { ...btn('Middle'), poly: [[120, 0], [0, 0]] }),
          g(L('下一个桌面', 'Next desktop', '下一個桌面'), hk('Ctrl', 'Win', 'Right'), { ...btn('Middle'), poly: [[0, 0], [120, 0]] }),
          g(L('搜索选中文字', 'Search selection', '搜尋選取文字'), { kind: 'open_url', url: 'https://www.google.com/search?q={selection}' }, { poly: [[0, 120], [60, 0], [120, 120]] }),
          g(L('打开 GitHub', 'Open GitHub', '開啟 GitHub'), { kind: 'open_url', url: 'https://github.com/' }, { poly: [[100, 0], [0, 0], [0, 120], [100, 120], [100, 60], [50, 60]] }),
          g(L('AI 翻译', 'AI translate', 'AI 翻譯'), { kind: 'ai_custom', id: 'ai-tr' }, { ...btn('Middle'), poly: [[0, 120], [0, 0]], hotkey: ['Ctrl', 'Alt', 'T'] }),
          g(L('AI 润色', 'AI polish', 'AI 潤飾'), { kind: 'ai_custom', id: 'ai-pol' }, { poly: [[0, 0], [100, 0], [0, 100], [100, 100]], hotkey: ['Ctrl', 'Alt', 'P'] }),
          g(L('改成正式邮件', 'Turn into a formal email', '改寫成正式郵件'), { kind: 'ai_custom', id: 'ai-mail' }, { trigger: null, hotkey: ['Ctrl', 'Alt', 'M'] }),
          g(L('区域截图', 'Screenshot', '區域截圖'), { kind: 'screenshot' }, { ...edge('Right', 'Up'), hotkey: ['F1'] }),
          g(L('贴图', 'Pin to screen', '貼圖'), { kind: 'pin' }, { trigger: null, hotkey: ['F3'] }),
          g(L('区域录屏', 'Record screen', '區域錄影'), { kind: 'record_region' }, { ...edge('Right', 'Down'), hotkey: ['F4'] }),
          g(L('显示桌面', 'Show desktop', '顯示桌面'), hk('Win', 'D'), { trigger: null, region: 'TopRight', dwell_ms: 600 }),
          g(L('切换标签页', 'Next tab', '切換分頁'), hk('Ctrl', 'Tab'), edge('Left', 'Down')),
          g(L('打开音乐', 'Open music', '開啟音樂'), { kind: 'launch_app', app_id: 'music', name: apps[6].name }, edge('BottomLeft', 'Down')),
          g(
            L('发到笔记', 'Send to notes', '傳到筆記'),
            {
              kind: 'http_request',
              method: 'POST',
              url: 'https://notes.example.com/api/notes',
              headers: [{ name: 'Content-Type', value: 'application/json' }],
              body: '{"text": "{selection_json}", "source": "NextGestures"}',
              response: 'notice',
            },
            { trigger: null, hotkey: ['Ctrl', 'Alt', 'N'] },
          ),
        ],
      }
      return {
        version: 1,
        settings: {
          trigger_buttons: ['Right', 'Middle', 'X1', 'X2'],
          move_threshold: 8,
          match_threshold: 0.8,
          show_trail: true,
          quiet_mode: false,
          trail_color: '#2f6fec',
          trail_width: 4,
          glow_color: '#6fc2ff',
          glow_blur: 8,
          miss_color: '#a1a1a1',
          gesture_hint_font_size: 16,
          gesture_hint_color: '#383838',
          gesture_hint_offset_x: 0,
          gesture_hint_offset_y: 24,
          gesture_hint_topmost: true,
          toggle_hotkey: ['Ctrl', 'Alt', 'G'],
          language: lang,
          api_base: '',
          feedback_nickname: '',
          ai: {
            actions: [
              { id: 'ai-tr', name: L('AI 翻译', 'AI translate', 'AI 翻譯'), prompt: L('把下面的文字翻译成中文，只输出译文：\n\n{{selection}}', 'Translate the text below into English. Output only the translation:\n\n{{selection}}', '把下面的文字翻譯成繁體中文，只輸出譯文：\n\n{{selection}}'), mode: 'bubble', icon: 'Languages' },
              { id: 'ai-pol', name: L('AI 润色', 'AI polish', 'AI 潤飾'), prompt: L('润色下面的文字，让它更通顺自然，保持原意：\n\n{{selection}}', 'Polish the text below so it reads naturally. Keep the meaning:\n\n{{selection}}', '潤飾下面的文字，讓它更通順自然，保持原意：\n\n{{selection}}'), mode: 'replace', icon: 'PenLine' },
              { id: 'ai-mail', name: L('改成正式邮件', 'Turn into a formal email', '改寫成正式郵件'), prompt: L('把下面的内容改写成一封礼貌、简洁的工作邮件，只输出邮件正文：\n\n{{selection}}', 'Rewrite the text below as a short, polite work email. Output only the email body:\n\n{{selection}}', '把下面的內容改寫成一封禮貌、簡潔的工作郵件，只輸出郵件內文：\n\n{{selection}}'), mode: 'replace', icon: 'Mail' },
              { id: 'ai-sum', name: L('总结要点', 'Summarize', '摘要重點'), prompt: L('把下面的内容总结成三条要点：\n\n{{selection}}', 'Summarize the text below in three bullet points:\n\n{{selection}}', '把下面的內容摘要成三個重點：\n\n{{selection}}'), mode: 'bubble', icon: 'ListChecks' },
            ],
            base_url: 'https://api.openai.com/v1',
            api_key: 'sk-••••••••',
            model: 'gpt-4o-mini',
            presets_seeded: true,
          },
        },
        profiles: [
          global,
          {
            id: 'chrome',
            name: 'Chrome',
            exe: 'chrome.exe',
            gestures: [
              g(L('刷新', 'Reload', '重新整理'), hk('F5'), { poly: [[100, 0], [0, 50], [100, 100]] }),
              g(L('开发者工具', 'DevTools', '開發人員工具'), hk('F12'), { poly: [[0, 0], [60, 120], [120, 0]] }),
            ],
          },
          {
            id: 'ps',
            name: 'Photoshop',
            exe: 'photoshop.exe',
            gestures: [
              g(L('撤销', 'Undo', '復原'), hk('Ctrl', 'Z'), { poly: [[120, 0], [0, 0]] }),
              g(L('画笔工具', 'Brush tool', '筆刷工具'), hk('B'), { poly: [[0, 0], [40, 100], [80, 0]] }),
              g(L('放大', 'Zoom in', '放大'), hk('Ctrl', '='), { trigger: 'Right', wheel: ['Up'] }),
            ],
          },
          {
            id: 'code',
            name: 'VS Code',
            exe: 'code.exe',
            gestures: [
              g(L('格式化文档', 'Format document', '格式化文件'), hk('Shift', 'Alt', 'F'), { poly: [[0, 0], [0, 120], [90, 120], [90, 0]] }),
              g(L('运行', 'Run', '執行'), hk('F5'), { poly: [[0, 0], [120, 0], [120, 100]] }),
            ],
          },
          { id: 'game', name: L('游戏', 'Game', '遊戲'), exe: 'game.exe', passthrough: true, gestures: [] },
        ],
      }
    },
  }
})()
