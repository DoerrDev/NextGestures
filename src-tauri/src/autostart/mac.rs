//! 开机自启：用户级 LaunchAgent，下次登录时由 launchd 拉起。

use std::path::PathBuf;

const LABEL: &str = "com.nextgestures.app";

fn plist_path() -> Result<PathBuf, String> {
    let home =
        std::env::var("HOME").map_err(|_| crate::i18n::t("a.autostart.noHome").to_string())?;
    Ok(PathBuf::from(home)
        .join("Library/LaunchAgents")
        .join(format!("{LABEL}.plist")))
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn is_enabled() -> bool {
    plist_path().is_ok_and(|p| p.exists())
}

pub fn set_enabled(enabled: bool) -> Result<(), String> {
    let path = plist_path()?;
    if !enabled {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(crate::i18n::t_with(
                "a.autostart.removeFailed",
                &[("error", &e.to_string())],
            )),
            _ => Ok(()),
        };
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{}</string>
        <string>{}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>
"#,
        xml_escape(&exe.display().to_string()),
        crate::settings_window::TRAY_ARG,
    );
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&path, plist)
        .map_err(|e| crate::i18n::t_with("a.autostart.writeFailed", &[("error", &e.to_string())]))
}
