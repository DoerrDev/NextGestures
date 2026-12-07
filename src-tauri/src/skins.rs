//! 皮肤：配置目录下 `skins/` 里的文件夹（skin.css + 可选 skin.json + assets/）或单个 .css 文件。
//! 这里只负责读文件，元信息解析和 CSS 校验在前端（src/skins）。

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::state::AppState;

type R<T> = Result<T, String>;

const MAX_CSS: u64 = 512 * 1024;
const MAX_ASSET: u64 = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct RawSkin {
    /// 目录名或 .css 文件名，在 skins/ 下唯一
    id: String,
    /// "dir" | "file"
    kind: &'static str,
    css: Option<String>,
    /// skin.json 原文
    manifest: Option<String>,
    /// 错误码：missing_css / too_large / read，前端负责翻译
    error: Option<String>,
    detail: Option<String>,
}

fn skins_path(state: &AppState) -> PathBuf {
    state.path.parent().map(|p| p.join("skins")).unwrap_or_else(|| PathBuf::from("skins"))
}

fn ensure_dir(state: &AppState) -> R<PathBuf> {
    let dir = skins_path(state);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir)
}

#[tauri::command]
pub fn skins_dir(state: State<AppState>) -> R<String> {
    Ok(ensure_dir(&state)?.display().to_string())
}

#[tauri::command]
pub fn list_skins(state: State<AppState>) -> R<Vec<RawSkin>> {
    let dir = ensure_dir(&state)?;
    let mut out = Vec::new();
    let entries = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.starts_with('_') {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            out.push(read_dir_skin(name, &path));
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("css")) {
            out.push(read_file_skin(name, &path, &dir));
        }
    }
    out.sort_by(|a, b| a.id.to_lowercase().cmp(&b.id.to_lowercase()));
    Ok(out)
}

fn failed(id: String, kind: &'static str, code: &str, detail: Option<String>) -> RawSkin {
    RawSkin { id, kind, css: None, manifest: None, error: Some(code.into()), detail }
}

fn read_css(path: &Path, base: &Path) -> Result<String, (&'static str, Option<String>)> {
    let len = std::fs::metadata(path).map_err(|e| ("read", Some(e.to_string())))?.len();
    if len > MAX_CSS {
        return Err(("too_large", None));
    }
    let css = std::fs::read_to_string(path).map_err(|e| ("read", Some(e.to_string())))?;
    Ok(inline_assets(&css, base))
}

fn read_dir_skin(id: String, dir: &Path) -> RawSkin {
    let css_path = dir.join("skin.css");
    if !css_path.is_file() {
        return failed(id, "dir", "missing_css", None);
    }
    let manifest = std::fs::read_to_string(dir.join("skin.json")).ok();
    match read_css(&css_path, dir) {
        Ok(css) => RawSkin { id, kind: "dir", css: Some(css), manifest, error: None, detail: None },
        Err((code, detail)) => RawSkin { manifest, ..failed(id, "dir", code, detail) },
    }
}

fn read_file_skin(id: String, path: &Path, base: &Path) -> RawSkin {
    match read_css(path, base) {
        Ok(css) => RawSkin { id, kind: "file", css: Some(css), manifest: None, error: None, detail: None },
        Err((code, detail)) => failed(id, "file", code, detail),
    }
}

/// 把 url(相对路径) 换成 data URI：注入到 <style> 后相对路径无法解析，也不必为此开放 asset 协议。
/// 只处理皮肤目录内、体积不大的常见图片和字体，其他引用原样保留。
fn inline_assets(css: &str, base: &Path) -> String {
    let Ok(root) = base.canonicalize() else { return css.to_string() };
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(i) = rest.find("url(") {
        out.push_str(&rest[..i + 4]);
        rest = &rest[i + 4..];
        let Some(end) = rest.find(')') else { break };
        let raw = rest[..end].trim();
        let target = raw.trim_matches(|c| c == '"' || c == '\'');
        match data_uri(&root, target) {
            Some(uri) => out.push_str(&format!("\"{uri}\"")),
            None => out.push_str(&rest[..end]),
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

fn data_uri(root: &Path, target: &str) -> Option<String> {
    let lower = target.to_ascii_lowercase();
    if target.is_empty() || lower.starts_with("data:") || lower.contains("://") || target.starts_with('#') || target.starts_with('/') {
        return None;
    }
    let path = root.join(target).canonicalize().ok()?;
    if !path.starts_with(root) {
        return None;
    }
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => return None,
    };
    if std::fs::metadata(&path).ok()?.len() > MAX_ASSET {
        return None;
    }
    let bytes = std::fs::read(&path).ok()?;
    Some(format!("data:{mime};base64,{}", base64(&bytes)))
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

/// 皮肤目录的变化指纹（文件名、大小、修改时间），前端开启自动重新加载时轮询它
#[tauri::command]
pub fn skins_stamp(state: State<AppState>) -> u64 {
    let mut h = DefaultHasher::new();
    walk(&skins_path(&state), 0, &mut h);
    h.finish()
}

fn walk(dir: &Path, depth: u8, h: &mut DefaultHasher) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut list: Vec<_> = entries.flatten().collect();
    list.sort_by_key(|e| e.file_name());
    for e in list {
        e.file_name().hash(h);
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            if depth < 3 {
                walk(&e.path(), depth + 1, h);
            }
        } else {
            meta.len().hash(h);
            if let Ok(t) = meta.modified() {
                t.hash(h);
            }
        }
    }
}

/// 删除一套用户皮肤：id 是 skins/ 下的目录名或 .css 文件名，不接受路径
#[tauri::command]
pub fn delete_skin(state: State<AppState>, id: String) -> R<()> {
    let dir = ensure_dir(&state)?;
    remove_skin(&dir, &id)
}

fn remove_skin(dir: &Path, id: &str) -> R<()> {
    let plain = !id.is_empty() && id != ".." && !id.starts_with(['.', '_']) && !id.contains(['/', '\\', ':']);
    if !plain {
        return Err(format!("invalid skin id: {id}"));
    }
    let path = dir.join(id);
    let meta = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        std::fs::remove_dir_all(&path).map_err(|e| e.to_string())
    } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("css")) {
        std::fs::remove_file(&path).map_err(|e| e.to_string())
    } else {
        Err(format!("not a skin: {id}"))
    }
}

#[tauri::command]
pub fn open_skins_folder(state: State<AppState>) -> R<()> {
    let dir = ensure_dir(&state)?;
    #[cfg(windows)]
    std::process::Command::new("explorer.exe").arg(&dir).spawn().map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg(&dir).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_reference() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn removes_skins_but_not_outside_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("skins");
        std::fs::create_dir_all(dir.join("a")).unwrap();
        std::fs::write(dir.join("a/skin.css"), "x").unwrap();
        std::fs::write(dir.join("b.css"), "x").unwrap();
        std::fs::write(dir.join("note.txt"), "x").unwrap();
        std::fs::write(tmp.path().join("secret.css"), "x").unwrap();
        assert!(remove_skin(&dir, "a").is_ok() && !dir.join("a").exists());
        assert!(remove_skin(&dir, "b.css").is_ok() && !dir.join("b.css").exists());
        assert!(remove_skin(&dir, "note.txt").is_err());
        assert!(remove_skin(&dir, "../secret.css").is_err());
        assert!(remove_skin(&dir, "..").is_err());
        assert!(tmp.path().join("secret.css").exists());
    }

    #[test]
    fn inlines_only_files_inside_the_skin() {
        let tmp = tempfile::tempdir().unwrap();
        let skin = tmp.path().join("s");
        std::fs::create_dir_all(skin.join("assets")).unwrap();
        std::fs::write(skin.join("assets/a.png"), b"foo").unwrap();
        std::fs::write(tmp.path().join("secret.png"), b"x").unwrap();
        let css = r#"a{background:url("assets/a.png")} b{background:url(../secret.png)} c{background:url(https://x/y.png)}"#;
        let out = inline_assets(css, &skin);
        assert!(out.contains(r#"url("data:image/png;base64,Zm9v")"#));
        assert!(out.contains("url(../secret.png)"));
        assert!(out.contains("url(https://x/y.png)"));
    }
}
