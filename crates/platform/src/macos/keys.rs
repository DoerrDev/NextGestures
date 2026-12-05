//! 按键名 <-> macOS 虚拟键码（kVK_*，ANSI 布局的物理位置）。
//!
//! 名字集合与 Windows 后端一致（小写规范名：f1、a、left、-、ctrl/alt/shift/win 等）：
//! - ctrl=Control，alt=Option，win/meta/super=Command（另接受 cmd/command/option/opt）
//! - insert 映射到 Help 键（PC 键盘 Insert 的位置），delete 是向前删除，backspace 是退格
//! - F1..F20（Mac 没有 F21..F24）
//! - 无对应键：printscreen/prtsc、apps；媒体键在 macOS 上不是键码（NX 系统事件），不支持
//! - 小键盘不提供名字（Windows 也没有），只在序列录制里用 `numpad_label` 给标签

/// 修饰键位，沿用 types::Chord 的约定
pub const ALT: u32 = 1;
pub const CTRL: u32 = 2;
pub const SHIFT: u32 = 4;
pub const META: u32 = 8;

pub const KC_CAPS_LOCK: u32 = 0x39;

/// 修饰键描述：键码、Chord 位、规范名、CGEventFlags 通用掩码、设备相关位（NX_DEVICE*KEYMASK）
pub struct Modifier {
    pub code: u32,
    pub bit: u32,
    pub name: &'static str,
    pub mask: u64,
    pub device: u64,
}

const M_SHIFT: u64 = 0x0002_0000;
const M_CTRL: u64 = 0x0004_0000;
const M_ALT: u64 = 0x0008_0000;
const M_CMD: u64 = 0x0010_0000;

pub const MODIFIERS: [Modifier; 8] = [
    Modifier { code: 0x3B, bit: CTRL, name: "ctrl", mask: M_CTRL, device: 0x0000_0001 },
    Modifier { code: 0x3E, bit: CTRL, name: "ctrl", mask: M_CTRL, device: 0x0000_2000 },
    Modifier { code: 0x3A, bit: ALT, name: "alt", mask: M_ALT, device: 0x0000_0020 },
    Modifier { code: 0x3D, bit: ALT, name: "alt", mask: M_ALT, device: 0x0000_0040 },
    Modifier { code: 0x38, bit: SHIFT, name: "shift", mask: M_SHIFT, device: 0x0000_0002 },
    Modifier { code: 0x3C, bit: SHIFT, name: "shift", mask: M_SHIFT, device: 0x0000_0004 },
    Modifier { code: 0x37, bit: META, name: "win", mask: M_CMD, device: 0x0000_0008 },
    Modifier { code: 0x36, bit: META, name: "win", mask: M_CMD, device: 0x0000_0010 },
];

pub fn modifier(code: u32) -> Option<&'static Modifier> {
    MODIFIERS.iter().find(|m| m.code == code)
}

/// 一组修饰键位（Chord 位）-> CGEventFlags 通用掩码
#[cfg(test)]
pub fn flags_for_bits(bits: u32) -> u64 {
    let mut flags = 0;
    for (bit, mask) in [(ALT, M_ALT), (CTRL, M_CTRL), (SHIFT, M_SHIFT), (META, M_CMD)] {
        if bits & bit != 0 {
            flags |= mask;
        }
    }
    flags
}

/// CGEventFlags 通用掩码 -> 一组修饰键位（Chord 位）
pub fn bits_for_flags(flags: u64) -> u32 {
    let mut bits = 0;
    for (bit, mask) in [(ALT, M_ALT), (CTRL, M_CTRL), (SHIFT, M_SHIFT), (META, M_CMD)] {
        if flags & mask != 0 {
            bits |= bit;
        }
    }
    bits
}

/// 字母/数字键（ANSI 物理位置，不随输入法布局变化）
const LETTERS: [(char, u32); 36] = [
    ('a', 0x00), ('b', 0x0B), ('c', 0x08), ('d', 0x02), ('e', 0x0E), ('f', 0x03),
    ('g', 0x05), ('h', 0x04), ('i', 0x22), ('j', 0x26), ('k', 0x28), ('l', 0x25),
    ('m', 0x2E), ('n', 0x2D), ('o', 0x1F), ('p', 0x23), ('q', 0x0C), ('r', 0x0F),
    ('s', 0x01), ('t', 0x11), ('u', 0x20), ('v', 0x09), ('w', 0x0D), ('x', 0x07),
    ('y', 0x10), ('z', 0x06),
    ('0', 0x1D), ('1', 0x12), ('2', 0x13), ('3', 0x14), ('4', 0x15), ('5', 0x17),
    ('6', 0x16), ('7', 0x1A), ('8', 0x1C), ('9', 0x19),
];

/// F1..F20
const FKEYS: [u32; 20] = [
    0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F, 0x69, 0x6B, 0x71,
    0x6A, 0x40, 0x4F, 0x50, 0x5A,
];

/// 其余规范名（key_name 输出的名字）
const NAMED: [(&str, u32); 26] = [
    ("tab", 0x30),
    ("enter", 0x24),
    ("esc", 0x35),
    ("space", 0x31),
    ("backspace", 0x33),
    ("delete", 0x75),
    ("insert", 0x72),
    ("home", 0x73),
    ("end", 0x77),
    ("pgup", 0x74),
    ("pgdn", 0x79),
    ("up", 0x7E),
    ("down", 0x7D),
    ("left", 0x7B),
    ("right", 0x7C),
    ("capslock", KC_CAPS_LOCK),
    ("-", 0x1B),
    ("=", 0x18),
    (",", 0x2B),
    (".", 0x2F),
    ("/", 0x2C),
    (";", 0x29),
    ("'", 0x27),
    ("[", 0x21),
    ("]", 0x1E),
    ("\\", 0x2A),
];
const BACKTICK: u32 = 0x32;

/// 配置里的按键名 -> macOS keycode
pub fn parse_key(name: &str) -> Option<u32> {
    let n = name.trim().to_ascii_lowercase();
    if let Some(num) = n.strip_prefix('f').and_then(|s| s.parse::<usize>().ok())
        && (1..=FKEYS.len()).contains(&num)
    {
        return Some(FKEYS[num - 1]);
    }
    if n.len() == 1 {
        let c = n.as_bytes()[0] as char;
        if let Some((_, code)) = LETTERS.iter().find(|(l, _)| *l == c) {
            return Some(*code);
        }
    }
    let alias = Some(match n.as_str() {
        "ctrl" | "control" | "lctrl" => 0x3B,
        "rctrl" => 0x3E,
        "alt" | "menu" | "option" | "opt" | "lalt" => 0x3A,
        "ralt" => 0x3D,
        "shift" | "lshift" => 0x38,
        "rshift" => 0x3C,
        "win" | "meta" | "super" | "lwin" | "cmd" | "command" => 0x37,
        "rwin" | "rcmd" => 0x36,
        "return" => 0x24,
        "escape" => 0x35,
        "back" => 0x33,
        "del" => 0x75,
        "ins" => 0x72,
        "pageup" | "prior" => 0x74,
        "pagedown" | "next" => 0x79,
        "minus" => 0x1B,
        "plus" => 0x18,
        "`" => BACKTICK,
        _ => 0xFFFF,
    })
    .filter(|&c| c != 0xFFFF);
    if alias.is_some() {
        return alias;
    }
    NAMED.iter().find(|(k, _)| *k == n).map(|(_, v)| *v)
}

/// parse_key 的反向；修饰键不在此列
pub fn key_name(code: u32) -> Option<String> {
    if let Some(i) = FKEYS.iter().position(|&c| c == code) {
        return Some(format!("f{}", i + 1));
    }
    if let Some((c, _)) = LETTERS.iter().find(|(_, v)| *v == code) {
        return Some(c.to_string());
    }
    if code == BACKTICK {
        return Some("`".into());
    }
    NAMED.iter().find(|(_, v)| *v == code).map(|(k, _)| k.to_string())
}

/// 小键盘键在序列录制里的标签（与 Windows 的 "num 0" 一致）
pub fn numpad_label(code: u32) -> Option<&'static str> {
    Some(match code {
        0x52 => "num 0",
        0x53 => "num 1",
        0x54 => "num 2",
        0x55 => "num 3",
        0x56 => "num 4",
        0x57 => "num 5",
        0x58 => "num 6",
        0x59 => "num 7",
        0x5B => "num 8",
        0x5C => "num 9",
        0x45 => "num +",
        0x4E => "num −",
        0x43 => "num *",
        0x4B => "num /",
        0x41 => "num .",
        0x4C => "num enter",
        0x51 => "num =",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_names_round_trip_through_parse_key() {
        let mut named = 0;
        for code in 0..=0xFFu32 {
            if let Some(name) = key_name(code) {
                assert_eq!(parse_key(&name), Some(code), "{name}");
                named += 1;
            }
        }
        // 26 字母/数字 + 10 数字 + 20 F 键 + 反引号 + 26 其余
        assert_eq!(named, 36 + 20 + 1 + NAMED.len());
        for (_, code) in LETTERS {
            assert!(key_name(code).is_some());
        }
    }

    #[test]
    fn canonical_names_match_windows() {
        for (name, code) in [
            ("a", 0x00),
            ("z", 0x06),
            ("0", 0x1D),
            ("f1", 0x7A),
            ("f12", 0x6F),
            ("f20", 0x5A),
            ("enter", 0x24),
            ("esc", 0x35),
            ("left", 0x7B),
            ("pgup", 0x74),
            ("`", 0x32),
            ("\\", 0x2A),
        ] {
            assert_eq!(parse_key(name), Some(code), "{name}");
            assert_eq!(key_name(code).as_deref(), Some(name));
        }
        // 修饰键、不存在的键
        for code in MODIFIERS.iter().map(|m| m.code) {
            assert_eq!(key_name(code), None);
        }
        assert_eq!(key_name(0x7C).as_deref(), Some("right"));
        assert_eq!(parse_key("f21"), None);
        assert_eq!(parse_key("printscreen"), None);
        assert_eq!(parse_key("no-such-key"), None);
        assert_eq!(parse_key(""), None);
    }

    #[test]
    fn modifier_aliases() {
        for n in ["Ctrl", "control", "lctrl"] {
            assert_eq!(parse_key(n), Some(0x3B));
        }
        for n in ["Alt", "option", "menu"] {
            assert_eq!(parse_key(n), Some(0x3A));
        }
        for n in ["Win", "Meta", "Super", "cmd", "COMMAND"] {
            assert_eq!(parse_key(n), Some(0x37));
        }
        assert_eq!(parse_key("Shift"), Some(0x38));
        assert_eq!(parse_key(" F5 "), Some(0x60));
        assert_eq!(parse_key("Enter"), Some(0x24));
        assert_eq!(parse_key("PgDn"), Some(0x79));
        assert_eq!(parse_key("insert"), Some(0x72));
    }

    #[test]
    fn flag_conversion() {
        assert_eq!(flags_for_bits(0), 0);
        assert_eq!(flags_for_bits(META | SHIFT), M_CMD | M_SHIFT);
        assert_eq!(bits_for_flags(M_CTRL | M_ALT | 0x100), CTRL | ALT);
        for bits in 0..16 {
            assert_eq!(bits_for_flags(flags_for_bits(bits)), bits);
        }
    }
}
