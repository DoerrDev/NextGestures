//! 辅助功能 / 屏幕录制 / 输入监控权限。

use anyhow::{Result, anyhow};
use objc2_application_services::{AXIsProcessTrusted, AXIsProcessTrustedWithOptions, kAXTrustedCheckOptionPrompt};
use objc2_core_foundation::{CFBoolean, CFDictionary, CFString};
use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrivacyKind {
    Accessibility,
    ScreenCapture,
    InputMonitoring,
}

impl PrivacyKind {
    fn url(self) -> &'static str {
        match self {
            Self::Accessibility => "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
            Self::ScreenCapture => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            Self::InputMonitoring => "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
        }
    }

    /// 前端传来的名字：accessibility / screen / input
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "accessibility" => Some(Self::Accessibility),
            "screen" | "screen_capture" => Some(Self::ScreenCapture),
            "input" | "input_monitoring" => Some(Self::InputMonitoring),
            _ => None,
        }
    }
}

/// 是否已获得辅助功能权限
pub fn accessibility_trusted() -> bool {
    unsafe { AXIsProcessTrusted() }
}

/// 未授权时弹出系统授权提示（同时把本 App 加入辅助功能列表），返回当前是否已授权
pub fn request_accessibility() -> bool {
    let key: &CFString = unsafe { kAXTrustedCheckOptionPrompt };
    let value = CFBoolean::new(true);
    let opts = CFDictionary::from_slices(&[key], &[value]);
    unsafe { AXIsProcessTrustedWithOptions(Some(opts.as_opaque())) }
}

pub fn screen_capture_allowed() -> bool {
    CGPreflightScreenCaptureAccess()
}

/// 触发系统的屏幕录制授权提示，返回当前是否已授权
pub fn request_screen_capture() -> bool {
    CGRequestScreenCaptureAccess()
}

/// 输入监控（事件 tap 监听）权限
pub fn input_monitoring_allowed() -> bool {
    unsafe extern "C" {
        fn CGPreflightListenEventAccess() -> bool;
    }
    unsafe { CGPreflightListenEventAccess() }
}

/// 触发系统的输入监控授权提示（同时把本 App 加入输入监控列表），返回当前是否已授权
pub fn request_input_monitoring() -> bool {
    unsafe extern "C" {
        fn CGRequestListenEventAccess() -> bool;
    }
    unsafe { CGRequestListenEventAccess() }
}

pub fn open_privacy_settings(kind: PrivacyKind) -> Result<()> {
    let status = std::process::Command::new("open").arg(kind.url()).status()?;
    if status.success() { Ok(()) } else { Err(anyhow!("无法打开系统设置")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_parse() {
        assert_eq!(PrivacyKind::parse("accessibility"), Some(PrivacyKind::Accessibility));
        assert_eq!(PrivacyKind::parse("screen"), Some(PrivacyKind::ScreenCapture));
        assert_eq!(PrivacyKind::parse("x"), None);
    }

    #[test]
    fn status_queries_do_not_crash() {
        println!(
            "ax={} screen={} input={}",
            accessibility_trusted(),
            screen_capture_allowed(),
            input_monitoring_allowed()
        );
    }
}
