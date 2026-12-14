//! 系统权限状态（macOS 的辅助功能 / 屏幕录制 / 输入监控）。Windows 无此类权限，恒为已授权。

use serde::Serialize;

#[derive(Serialize)]
pub struct PermissionStatus {
    /// 该平台是否存在需要用户授权的权限
    pub required: bool,
    pub accessibility: bool,
    pub screen_capture: bool,
    pub input_monitoring: bool,
}

#[tauri::command]
pub fn permission_status() -> PermissionStatus {
    #[cfg(target_os = "macos")]
    {
        use gesture_platform::permissions as p;
        PermissionStatus {
            required: true,
            accessibility: p::accessibility_trusted(),
            screen_capture: p::screen_capture_allowed(),
            input_monitoring: p::input_monitoring_allowed(),
        }
    }
    #[cfg(not(target_os = "macos"))]
    PermissionStatus {
        required: false,
        accessibility: true,
        screen_capture: true,
        input_monitoring: true,
    }
}

/// kind: accessibility / screen / input。先触发系统授权提示，再打开对应的系统设置页
#[tauri::command]
pub fn open_privacy_settings(kind: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use gesture_platform::permissions as p;
        let kind = p::PrivacyKind::parse(&kind)
            .ok_or_else(|| crate::i18n::t_with("a.perm.unknownKind", &[("kind", &kind)]))?;
        match kind {
            p::PrivacyKind::Accessibility => {
                p::request_accessibility();
            }
            p::PrivacyKind::ScreenCapture => {
                p::request_screen_capture();
            }
            p::PrivacyKind::InputMonitoring => {
                p::request_input_monitoring();
            }
        }
        p::open_privacy_settings(kind).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Ok(())
    }
}
