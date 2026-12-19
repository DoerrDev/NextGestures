use std::fs::OpenOptions;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::sync::OnceLock;
use std::time::SystemTime;

static FILE: OnceLock<std::fs::File> = OnceLock::new();

pub fn install() {
    let Some(home) = std::env::var_os("HOME") else {
        return;
    };
    let dir = std::path::PathBuf::from(home).join("Library/Logs/NextGestures");
    let path = dir.join("capture.log");
    let _ = std::fs::create_dir_all(&dir);
    if path.metadata().is_ok_and(|m| m.len() > 5_000_000) {
        let _ = std::fs::rename(&path, dir.join("capture.previous.log"));
    }
    let Ok(file) = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(path)
    else {
        log::warn!("Cannot open capture diagnostic log");
        return;
    };
    let _ = FILE.set(file);
    write(format_args!("start version={}", env!("CARGO_PKG_VERSION")));
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(loc) = info.location() {
            write(format_args!(
                "panic {}:{}",
                loc.file().rsplit('/').next().unwrap_or("?"),
                loc.line()
            ));
        }
        previous(info);
    }));
}

pub fn write(event: std::fmt::Arguments<'_>) {
    if let Some(mut file) = FILE.get() {
        let ms = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let _ = file.write_all(format!("{ms} pid={} {event}\n", std::process::id()).as_bytes());
    }
}

#[tauri::command]
pub fn capture_trace(window: tauri::WebviewWindow, event: String) {
    if window.label().starts_with("capture-")
        && event.len() <= 256
        && !event.contains(char::is_control)
    {
        write(format_args!("{} {event}", window.label()));
    }
}

/// A selection helper may restore the previous pasteboard after a simulated copy.
/// Compare change counters only. Never read any pasteboard items.
pub fn check_copy(id: u32) {
    use gesture_platform::clipboard::sequence_number;
    let copied = sequence_number();
    let _ = std::thread::Builder::new().spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let changed = sequence_number() != copied;
        write(format_args!(
            "sid={id} clipboard_changed_within_500ms={changed}"
        ));
    });
}
