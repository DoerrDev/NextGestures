//! Rust 端的界面文案（托盘菜单、托盘触发的提示）。
//! 前端的文案在 src/locales/*.json，这里只放原生菜单和提示用到的少量条目。
//! 语言取自 settings.language：具体语言码，或 "auto"（跟随系统）。

use std::sync::atomic::{AtomicU8, Ordering};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    ZhCn = 0,
    ZhTw = 1,
    En = 2,
}

static CURRENT: AtomicU8 = AtomicU8::new(Lang::ZhCn as u8);

/// 把系统语言标签（如 zh-Hant-TW、en-US）映射到支持的语言，没有匹配项时用 zh-CN
fn detect(tag: &str) -> Lang {
    let s = tag.to_lowercase().replace('_', "-");
    if s.starts_with("zh") {
        if ["-tw", "-hk", "-mo", "hant"].iter().any(|m| s.contains(m)) {
            Lang::ZhTw
        } else {
            Lang::ZhCn
        }
    } else if s.starts_with("en") {
        Lang::En
    } else {
        Lang::ZhCn
    }
}

pub fn resolve(setting: &str) -> Lang {
    match setting {
        "zh-CN" => Lang::ZhCn,
        "zh-TW" => Lang::ZhTw,
        "en" => Lang::En,
        _ => detect(&sys_locale::get_locale().unwrap_or_default()),
    }
}

/// 应用 settings.language
pub fn set(setting: &str) {
    CURRENT.store(resolve(setting) as u8, Ordering::Relaxed);
}

pub fn current() -> Lang {
    match CURRENT.load(Ordering::Relaxed) {
        1 => Lang::ZhTw,
        2 => Lang::En,
        _ => Lang::ZhCn,
    }
}

/// 条目顺序：[zh-CN, zh-TW, en]
const TABLE: &[(&str, [&str; 3])] = &[
    ("tray.settings", ["设置", "設定", "Settings"]),
    ("tray.enabled", ["启用手势", "啟用手勢", "Enable gestures"]),
    ("tray.shortcutsPaused", ["暂停快捷键", "暫停快速鍵", "Pause hotkeys"]),
    ("tray.quit", ["退出", "結束", "Quit"]),
    ("toast.gesturesOn", ["手势已启用", "手勢已啟用", "Gestures enabled"]),
    ("toast.gesturesOff", ["手势已停用", "手勢已停用", "Gestures disabled"]),
    ("toast.hotkeysPaused", ["快捷键已暂停", "快速鍵已暫停", "Hotkeys paused"]),
    ("toast.hotkeysResumed", ["快捷键已恢复", "快速鍵已恢復", "Hotkeys resumed"]),
    (
        "toast.hotkeysResumedBusy",
        [
            "快捷键已恢复，以下组合键被占用：{}",
            "快速鍵已恢復，以下組合鍵被佔用：{}",
            "Hotkeys resumed, these combinations are in use: {}",
        ],
    ),
    (
        "toast.hotkeysToggleFailed",
        ["切换快捷键暂停状态失败", "切換快速鍵暫停狀態失敗", "Failed to toggle hotkey pause"],
    ),
    ("listSep", ["、", "、", ", "]),
];

// 引擎提示按区域分片，各自维护自己的条目
#[path = "i18n_a.rs"]
mod frag_a;
#[path = "i18n_b.rs"]
mod frag_b;
#[path = "i18n_c.rs"]
mod frag_c;

/// 取文案；key 不存在时原样返回 key，便于发现遗漏
pub fn t(key: &'static str) -> &'static str {
    [TABLE, frag_a::ENTRIES, frag_b::ENTRIES, frag_c::ENTRIES]
        .iter()
        .flat_map(|table| table.iter())
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v[current() as usize])
        .unwrap_or(key)
}

/// 带占位符的文案：t_with("action.failed", &[("name", &name)]) 把 {name} 换成实际值
pub fn t_with(key: &'static str, args: &[(&str, &str)]) -> String {
    let mut text = t(key).to_string();
    for (name, value) in args {
        text = text.replace(&format!("{{{name}}}"), value);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_system_locale() {
        assert_eq!(detect("zh-TW"), Lang::ZhTw);
        assert_eq!(detect("zh_Hant_TW"), Lang::ZhTw);
        assert_eq!(detect("zh-HK"), Lang::ZhTw);
        assert_eq!(detect("zh-CN"), Lang::ZhCn);
        assert_eq!(detect("zh-Hans-CN"), Lang::ZhCn);
        assert_eq!(detect("en-US"), Lang::En);
        assert_eq!(detect("ja-JP"), Lang::ZhCn);
    }

    #[test]
    fn every_entry_is_filled() {
        let mut seen = std::collections::HashSet::new();
        for table in [TABLE, frag_a::ENTRIES, frag_b::ENTRIES, frag_c::ENTRIES] {
            for (key, values) in table {
                assert!(values.iter().all(|v| !v.is_empty()), "{key} 有空文案");
                assert!(seen.insert(*key), "{key} 重复");
                let holes = |s: &str| {
                    let mut v: Vec<&str> = s.match_indices('{').map(|(i, _)| &s[i..s[i..].find('}').map_or(s.len(), |e| i + e + 1)]).collect();
                    v.sort();
                    v.join("")
                };
                assert!(values.iter().all(|v| holes(v) == holes(values[0])), "{key} 占位符不一致");
            }
        }
    }
}
