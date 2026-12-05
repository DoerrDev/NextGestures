#![allow(dead_code)]

//! 前台程序黑名单：名单里是 bundle id / 回落的可执行文件名（小写），与前台 App 身份比较。

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{LazyLock, RwLock};

static NAMES: LazyLock<RwLock<Vec<String>>> = LazyLock::new(|| RwLock::new(Vec::new()));
static ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn replace(names: Vec<String>) {
    let names: Vec<_> = names.into_iter().map(|s| s.trim().to_ascii_lowercase()).collect();
    let mut cur = NAMES.write().unwrap();
    ACTIVE.store(!names.is_empty(), Relaxed);
    *cur = names;
}

pub fn active() -> bool {
    ACTIVE.load(Relaxed)
}

fn listed(names: &[String], exe: &str) -> bool {
    !exe.is_empty() && names.iter().any(|n| n.eq_ignore_ascii_case(exe))
}

/// 与识别引擎一致使用前台程序
pub fn foreground() -> bool {
    if !active() {
        return false;
    }
    listed(&NAMES.read().unwrap(), &super::window::foreground_exe())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_is_case_insensitive_and_ignores_empty() {
        let names = vec!["com.google.chrome".to_owned()];
        assert!(listed(&names, "com.google.Chrome"));
        assert!(!listed(&names, "com.apple.Safari"));
        assert!(!listed(&[String::new()], ""));
    }
}
