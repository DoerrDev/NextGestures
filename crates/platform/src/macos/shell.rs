//! 已安装应用与打开链接：扫描 .app 包，`open` 启动。
//! 应用 id = bundle identifier（缺失时为 .app 路径），与窗口身份约定一致。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use anyhow::{Result, anyhow, bail};
use objc2_foundation::{NSDictionary, NSFileManager, NSNumber, NSString, NSURL};
use objc2::runtime::AnyObject;

use super::appinfo;
pub use crate::types::InstalledApp;

fn app_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = [
        "/Applications",
        "/Applications/Utilities",
        "/System/Applications",
        "/System/Applications/Utilities",
    ]
    .into_iter()
    .map(PathBuf::from)
    .collect();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join("Applications"));
    }
    dirs
}

/// 目录下的 .app；非 .app 的子目录再下探一层（如 /Applications/Microsoft Office）
fn find_bundles(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.extension().is_some_and(|e| e == "app") {
            out.push(p);
        } else if depth > 0 && p.is_dir() && !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) {
            find_bundles(&p, depth - 1, out);
        }
    }
}

/// Info.plist 里与展示相关的字段
#[derive(Debug, Default, PartialEq)]
struct PlistInfo {
    bundle_id: Option<String>,
    executable: Option<String>,
    display_name: Option<String>,
    name: Option<String>,
    background_only: bool,
}

fn read_plist(app: &Path) -> Option<PlistInfo> {
    let file = app.join("Contents/Info.plist");
    let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
    // 值类型不保证，下面逐项 downcast
    let dict = unsafe { NSDictionary::<NSString, AnyObject>::dictionaryWithContentsOfURL_error(&url) }.ok()?;
    let s = |k: &str| {
        dict.objectForKey(&NSString::from_str(k))
            .and_then(|v| v.downcast::<NSString>().ok())
            .map(|v| v.to_string())
    };
    let b = |k: &str| {
        dict.objectForKey(&NSString::from_str(k))
            .and_then(|v| v.downcast::<NSNumber>().ok())
            .is_some_and(|v| v.boolValue())
    };
    Some(PlistInfo {
        bundle_id: s("CFBundleIdentifier"),
        executable: s("CFBundleExecutable"),
        display_name: s("CFBundleDisplayName"),
        name: s("CFBundleName"),
        background_only: b("LSBackgroundOnly"),
    })
}

/// 显示名优先级：系统本地化名 > CFBundleDisplayName > CFBundleName > 文件名
fn pick_name(localized: Option<String>, info: &PlistInfo, stem: &str) -> String {
    [localized, info.display_name.clone(), info.name.clone()]
        .into_iter()
        .flatten()
        .map(|s| s.trim().to_owned())
        .find(|s| !s.is_empty())
        .unwrap_or_else(|| stem.to_owned())
}

fn localized_name(path: &Path) -> Option<String> {
    let name = NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&path.to_string_lossy())).to_string();
    Some(name.strip_suffix(".app").unwrap_or(&name).to_owned())
}

/// 扫描常见目录里的 .app。图标并行渲染并按路径缓存
pub fn installed_apps() -> Result<Vec<InstalledApp>> {
    let mut bundles = Vec::new();
    for dir in app_dirs() {
        find_bundles(&dir, 1, &mut bundles);
    }
    let mut seen = HashSet::new();
    let mut apps = Vec::new();
    for path in bundles {
        let Some(info) = read_plist(&path) else { continue };
        if info.background_only {
            continue;
        }
        let path_str = path.to_string_lossy().into_owned();
        let id = info.bundle_id.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| path_str.clone());
        if !seen.insert(id.to_lowercase()) {
            continue;
        }
        let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let name = pick_name(localized_name(&path), &info, &stem);
        let target = appinfo::identity(info.bundle_id.as_deref(), info.executable.as_deref());
        let profile_target = (!target.is_empty()).then_some(target);
        apps.push(InstalledApp { id, name, path: path_str, icon: None, profile_target });
    }
    fill_icons(&mut apps);
    Ok(apps)
}

fn fill_icons(apps: &mut [InstalledApp]) {
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).min(8);
    let chunk = apps.len().div_ceil(threads).max(1);
    std::thread::scope(|scope| {
        for part in apps.chunks_mut(chunk) {
            scope.spawn(move || {
                for app in part {
                    let url = appinfo::icon_for_path(&app.path);
                    app.icon = (!url.is_empty()).then_some(url);
                }
            });
        }
    });
}

/// id 为 bundle identifier（或 .app 路径）
pub fn open_installed_app(id: &str) -> Result<()> {
    if id.trim().is_empty() || id.contains('\0') {
        bail!("无效的应用标识");
    }
    let mut cmd = std::process::Command::new("open");
    if id.starts_with('/') {
        cmd.arg(id);
    } else {
        cmd.args(["-b", id]);
    }
    let status = cmd.status()?;
    if status.success() { Ok(()) } else { Err(anyhow!("找不到该应用: {id}")) }
}

pub fn open_url(url: &str) -> Result<()> {
    let status = std::process::Command::new("open").arg(url).status()?;
    if status.success() { Ok(()) } else { Err(anyhow!("打开链接失败: {url}")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_priority() {
        let info = PlistInfo { display_name: Some("Disp".into()), name: Some("N".into()), ..Default::default() };
        assert_eq!(pick_name(Some("Loc".into()), &info, "stem"), "Loc");
        assert_eq!(pick_name(None, &info, "stem"), "Disp");
        assert_eq!(pick_name(Some(" ".into()), &PlistInfo::default(), "stem"), "stem");
    }

    #[test]
    fn reads_real_info_plist() {
        let info = read_plist(Path::new("/System/Applications/Calculator.app")).unwrap();
        assert_eq!(info.bundle_id.as_deref(), Some("com.apple.calculator"));
        assert!(!info.background_only);
        assert!(read_plist(Path::new("/nonexistent.app")).is_none());
    }

    #[test]
    fn open_rejects_bad_id() {
        assert!(open_installed_app("").is_err());
    }

    #[test]
    fn scan_installed_apps_timing() {
        let t = std::time::Instant::now();
        let apps = installed_apps().unwrap();
        println!("installed_apps: {} in {:?}", apps.len(), t.elapsed());
        for a in apps.iter().take(5) {
            println!("  {} | {} | {} | icon={}", a.id, a.name, a.path, a.icon.as_ref().map_or(0, |i| i.len()));
        }
        assert!(apps.iter().any(|a| a.id == "com.apple.calculator"));
        let mut ids: Vec<_> = apps.iter().map(|a| a.id.to_lowercase()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), apps.len());
    }
}
