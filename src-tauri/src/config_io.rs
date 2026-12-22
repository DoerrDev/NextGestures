//! 配置导入 / 导出：系统文件对话框、导入前自动备份，合并规则见 `gesture_core::transfer`。

#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};

#[cfg(windows)]
use anyhow::ensure;
use anyhow::{Context, Result};
use gesture_core::transfer::{self, ExportMeta, ExportOptions, Mode, Report};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
#[cfg(windows)]
use windows::Win32::Foundation::HWND;
#[cfg(windows)]
use windows::Win32::System::SystemInformation::GetLocalTime;
#[cfg(windows)]
use windows::Win32::UI::Controls::Dialogs::*;
#[cfg(windows)]
use windows::core::{PCWSTR, PWSTR, w};

use crate::i18n;
use crate::state::AppState;

type R<T> = Result<T, String>;

/// 自动备份最多保留的份数
const KEEP_BACKUPS: usize = 20;

fn err(e: impl std::fmt::Display) -> String {
    format!("{e:#}")
}

/// 文件对话框的父级：Windows 为窗口句柄，macOS 用 AppHandle 调对话框插件
#[cfg(windows)]
type Owner = usize;
#[cfg(target_os = "macos")]
type Owner = AppHandle;

#[cfg(windows)]
fn owner(window: &WebviewWindow) -> R<Owner> {
    Ok(window.hwnd().map_err(err)?.0 as usize)
}

#[cfg(target_os = "macos")]
fn owner(window: &WebviewWindow) -> R<Owner> {
    use tauri::Manager;
    Ok(window.app_handle().clone())
}

/// 本地时间，`sep` 用于日期与时间之间
#[cfg(windows)]
fn now(date_sep: &str, sep: &str, time_sep: &str) -> String {
    let t = unsafe { GetLocalTime() };
    format!(
        "{:04}{date_sep}{:02}{date_sep}{:02}{sep}{:02}{time_sep}{:02}{time_sep}{:02}",
        t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond
    )
}

#[cfg(target_os = "macos")]
fn now(date_sep: &str, sep: &str, time_sep: &str) -> String {
    use chrono::{Datelike, Timelike};
    let t = chrono::Local::now();
    format!(
        "{:04}{date_sep}{:02}{date_sep}{:02}{sep}{:02}{time_sep}{:02}{time_sep}{:02}",
        t.year(),
        t.month(),
        t.day(),
        t.hour(),
        t.minute(),
        t.second()
    )
}

#[cfg(windows)]
fn file_dialog(owner: usize, save: bool, default_name: &str) -> Result<Option<PathBuf>> {
    let mut file = vec![0u16; 32_768];
    for (slot, unit) in file.iter_mut().zip(default_name.encode_utf16()) {
        *slot = unit;
    }
    let wide = |s: &str| {
        s.encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let filter = wide(&format!(
        "{} (*.toml)\0*.toml\0{} (*.*)\0*.*\0",
        i18n::t("a.io.filterName"),
        i18n::t("a.io.allFiles")
    ));
    let title = wide(i18n::t(if save {
        "a.io.exportTitle"
    } else {
        "a.io.importTitle"
    }));
    let mut dialog = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: HWND(owner as *mut std::ffi::c_void),
        lpstrFilter: PCWSTR(filter.as_ptr()),
        nFilterIndex: 1,
        lpstrFile: PWSTR(file.as_mut_ptr()),
        nMaxFile: file.len() as u32,
        lpstrTitle: PCWSTR(title.as_ptr()),
        lpstrDefExt: w!("toml"),
        Flags: OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_PATHMUSTEXIST
            | if save {
                OFN_OVERWRITEPROMPT
            } else {
                OFN_FILEMUSTEXIST
            },
        ..Default::default()
    };
    let ok = unsafe {
        if save {
            GetSaveFileNameW(&mut dialog)
        } else {
            GetOpenFileNameW(&mut dialog)
        }
    };
    if !ok.as_bool() {
        let code = unsafe { CommDlgExtendedError() }.0;
        ensure!(
            code == 0,
            i18n::t_with("a.io.dialogFailed", &[("code", &format!("{code:04x}"))])
        );
        return Ok(None);
    }
    let end = file.iter().position(|&c| c == 0).unwrap_or(file.len());
    Ok(Some(PathBuf::from(std::ffi::OsString::from_wide(
        &file[..end],
    ))))
}

#[cfg(target_os = "macos")]
fn file_dialog(owner: AppHandle, save: bool, default_name: &str) -> Result<Option<PathBuf>> {
    use tauri_plugin_dialog::DialogExt;
    let builder = owner
        .dialog()
        .file()
        .add_filter(i18n::t("a.io.filterName"), &["toml"])
        .set_title(i18n::t(if save {
            "a.io.exportTitle"
        } else {
            "a.io.importTitle"
        }));
    let picked = if save {
        builder.set_file_name(default_name).blocking_save_file()
    } else {
        builder.blocking_pick_file()
    };
    picked
        .map(|p| p.into_path().context(i18n::t("a.io.badPath")))
        .transpose()
}

async fn dialog(owner: Owner, save: bool, default_name: String) -> R<Option<PathBuf>> {
    tauri::async_runtime::spawn_blocking(move || file_dialog(owner, save, &default_name))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
pub async fn export_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    profile_ids: Vec<String>,
    include_ai: bool,
    include_settings: bool,
) -> R<Option<String>> {
    let text = {
        let cfg = state.config.read().unwrap();
        transfer::export(
            &cfg,
            &ExportOptions {
                profile_ids: &profile_ids,
                include_ai,
                include_settings,
                app_version: &app.package_info().version.to_string(),
                exported_at: &now("-", " ", ":"),
            },
        )
        .map_err(err)?
    };
    let name = format!(
        "NextGestures-{}.toml",
        now("", "-", "").get(..13).unwrap_or_default()
    );
    let Some(path) = dialog(owner(&window)?, true, name).await? else {
        return Ok(None);
    };
    std::fs::write(&path, text)
        .with_context(|| i18n::t_with("a.io.writeFailed", &[("path", &path.display().to_string())]))
        .map_err(err)?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
pub async fn pick_import_file(window: WebviewWindow) -> R<Option<String>> {
    Ok(dialog(owner(&window)?, false, String::new())
        .await?
        .map(|p| p.display().to_string()))
}

#[derive(Serialize)]
pub struct ImportPreview {
    file_name: String,
    meta: Option<ExportMeta>,
    profiles: usize,
    gestures: usize,
    ai_actions: usize,
    has_settings: bool,
    /// 按所选方式导入后的结果（试算，不落盘）
    report: Report,
}

fn read_bundle(path: &str) -> Result<transfer::Bundle> {
    let text = std::fs::read_to_string(path)
        .with_context(|| i18n::t_with("a.io.readFailed", &[("path", path)]))?;
    transfer::parse(&text)
}

#[tauri::command]
pub fn preview_import(state: State<AppState>, path: String, mode: Mode) -> R<ImportPreview> {
    let bundle = read_bundle(&path).map_err(err)?;
    let preview = ImportPreview {
        file_name: Path::new(&path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(path.clone()),
        meta: bundle.meta.clone(),
        profiles: bundle.config.profiles.len(),
        gestures: bundle
            .config
            .profiles
            .iter()
            .map(|p| p.gestures.len())
            .sum(),
        ai_actions: bundle.config.settings.ai.actions.len(),
        has_settings: bundle.has_settings,
        report: Report::default(),
    };
    let mut scratch = state.config.read().unwrap().clone();
    let report = transfer::apply(&mut scratch, bundle, mode);
    Ok(ImportPreview { report, ..preview })
}

#[tauri::command]
pub fn import_config(
    app: AppHandle,
    state: State<AppState>,
    path: String,
    mode: Mode,
) -> R<Report> {
    let bundle = read_bundle(&path).map_err(err)?;
    backup(&state.path).map_err(err)?;
    #[cfg(target_os = "macos")]
    let was_menu_bar_only = state.config.read().unwrap().settings.menu_bar_only;
    let mut report = None;
    state
        .update_with(false, |cfg| {
            report = Some(transfer::apply(cfg, bundle, mode));
            Ok(())
        })
        .map_err(err)?;
    crate::overlay::sync_mode(&app);
    let _ = crate::overlay::apply_z_order(&app);
    #[cfg(target_os = "macos")]
    if was_menu_bar_only != state.config.read().unwrap().settings.menu_bar_only {
        crate::settings_window::refresh_dock_presence(&app);
    }
    crate::i18n::set(&state.config.read().unwrap().settings.language);
    crate::refresh_tray_texts(&app);
    let _ = app.emit("config:changed", ());
    Ok(report.unwrap_or_default())
}

fn backup_dir(config: &Path) -> PathBuf {
    config.parent().unwrap_or(Path::new(".")).join("backups")
}

/// 导入前把当前配置复制到 backups 目录，只保留最近 KEEP_BACKUPS 份
fn backup(config: &Path) -> Result<()> {
    if !config.exists() {
        return Ok(());
    }
    let dir = backup_dir(config);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(format!("config-{}.toml", now("", "-", "")));
    std::fs::copy(config, &target).with_context(|| {
        i18n::t_with(
            "a.io.backupFailed",
            &[("path", &target.display().to_string())],
        )
    })?;
    let mut old: Vec<PathBuf> = std::fs::read_dir(&dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("config-") && n.ends_with(".toml"))
        })
        .collect();
    old.sort();
    let excess = old.len().saturating_sub(KEEP_BACKUPS);
    for path in &old[..excess] {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

/// 在资源管理器中打开配置文件所在文件夹并选中它
#[tauri::command]
pub fn open_config_folder(state: State<AppState>) -> R<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", state.path.display()))
            .spawn()
            .map_err(err)?;
    }
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg("-R")
        .arg(&state.path)
        .spawn()
        .map_err(err)?;
    Ok(())
}
