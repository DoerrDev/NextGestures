#![allow(dead_code)]

//! 前台程序黑名单。TODO(macos-phase2): foreground() 用前台 App 的进程名匹配。

use std::sync::{LazyLock, RwLock};

static NAMES: LazyLock<RwLock<Vec<String>>> = LazyLock::new(|| RwLock::new(Vec::new()));

pub fn replace(names: Vec<String>) {
    *NAMES.write().unwrap() = names.into_iter().map(|s| s.trim().to_ascii_lowercase()).collect();
}

pub fn active() -> bool {
    !NAMES.read().unwrap().is_empty()
}

pub fn foreground() -> bool {
    false
}
