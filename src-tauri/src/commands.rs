use std::sync::atomic::Ordering::Relaxed;

use crate::i18n;
use anyhow::Context;
use gesture_core::{Action, Config, Gesture, KeySequenceEvent, Profile, Settings};
use gesture_platform::keyrec::{self, KeyRecEvent};
use gesture_platform::{hook, hotkey, shell, window};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::state::AppState;

type R<T> = Result<T, String>;

#[derive(Clone, Deserialize, Serialize)]
pub struct GestureHintPreview {
    font_size: f32,
    color: String,
    offset_x: i32,
    offset_y: i32,
}

#[derive(Serialize)]
pub struct VirtualScreenSize {
    width: u32,
    height: u32,
}

#[derive(Serialize)]
pub struct InstalledApp {
    id: String,
    name: String,
    path: String,
    icon: Option<String>,
    profile_target: Option<String>,
}

#[tauri::command]
pub async fn list_installed_apps() -> R<Vec<InstalledApp>> {
    tauri::async_runtime::spawn_blocking(|| {
        shell::installed_apps().map(|apps| {
            apps.into_iter()
                .map(|app| InstalledApp {
                    id: app.id,
                    name: app.name,
                    path: app.path,
                    icon: app.icon,
                    profile_target: app.profile_target,
                })
                .collect()
        })
    })
    .await
    .map_err(err)?
    .map_err(err)
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// 改完配置统一落盘并通知前端
fn commit(app: &AppHandle) -> R<()> {
    app.state::<AppState>().save().map_err(err)
}

#[tauri::command]
pub fn get_config(state: State<AppState>) -> Config {
    state.config.read().unwrap().clone()
}

#[tauri::command]
pub fn config_path(state: State<AppState>) -> String {
    state.path.display().to_string()
}

/// 改动配置：快捷键受影响时先重新注册，失败则回滚，成功后落盘并同步钩子
fn update(state: &AppState, f: impl FnOnce(&mut Config) -> anyhow::Result<()>) -> R<()> {
    state.update(f).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn save_settings(app: AppHandle, state: State<AppState>, settings: Settings) -> R<()> {
    let language = settings.language.clone();
    #[cfg(target_os = "macos")]
    let was_menu_bar_only = state.config.read().unwrap().settings.menu_bar_only;
    update(&state, |cfg| {
        let mut ids = std::collections::HashSet::new();
        for a in &settings.ai.actions {
            anyhow::ensure!(
                !a.id.is_empty() && ids.insert(a.id.as_str()),
                i18n::t("a.cmd.aiIdInvalid")
            );
            anyhow::ensure!(
                !a.name.trim().is_empty() && a.prompt.contains("{{selection}}"),
                i18n::t("a.cmd.aiNeedsFields")
            );
        }
        clear_ai_bindings(cfg, |id| !ids.contains(id));
        cfg.settings = settings;
        Ok(())
    })?;
    // 「触发提示置顶」立即生效，不必等下一次手势
    let _ = crate::overlay::apply_z_order(&app);
    #[cfg(target_os = "macos")]
    if was_menu_bar_only != state.config.read().unwrap().settings.menu_bar_only {
        crate::settings_window::refresh_dock_presence(&app);
    }
    crate::i18n::set(&language);
    crate::refresh_tray_texts(&app);
    // 界面语言等设置变化后，让独立窗口（工具栏、卡片…）跟着刷新
    let _ = app.emit("config:changed", ());
    Ok(())
}

#[tauri::command]
pub fn remove_ai_action(state: State<AppState>, id: String) -> R<()> {
    update(&state, |cfg| {
        cfg.settings.ai.actions.retain(|action| action.id != id);
        clear_ai_bindings(cfg, |bound_id| bound_id == id);
        Ok(())
    })
}

fn clear_ai_bindings(cfg: &mut Config, removed: impl Fn(&str) -> bool) {
    for gesture in cfg.profiles.iter_mut().flat_map(|p| &mut p.gestures) {
        if matches!(&gesture.action, Action::AiCustom { id } if removed(id)) {
            gesture.enabled = false;
            gesture.action = Action::None;
        }
    }
}

#[tauri::command]
pub fn upsert_gesture(state: State<AppState>, profile_id: String, gesture: Gesture) -> R<()> {
    update(&state, |cfg| {
        if let Action::AiCustom { id } = &gesture.action {
            anyhow::ensure!(
                cfg.settings.ai.actions.iter().any(|a| &a.id == id),
                i18n::t("a.cmd.aiDeleted")
            );
        }
        cfg.upsert_gesture(&profile_id, gesture)
    })
}

#[tauri::command]
pub fn remove_gesture(state: State<AppState>, profile_id: String, gesture_id: String) -> R<()> {
    update(&state, |cfg| cfg.remove_gesture(&profile_id, &gesture_id))
}

#[tauri::command]
pub fn set_gesture_enabled(
    state: State<AppState>,
    profile_id: String,
    gesture_id: String,
    enabled: bool,
) -> R<()> {
    update(&state, |cfg| {
        let profile = cfg
            .profile_mut(&profile_id)
            .context(i18n::t("a.cmd.profileNotFound"))?;
        let g = profile
            .gestures
            .iter_mut()
            .find(|g| g.id == gesture_id)
            .context(i18n::t("a.cmd.gestureNotFound"))?;
        g.enabled = enabled;
        Ok(())
    })
}

#[tauri::command]
pub fn upsert_profile(state: State<AppState>, profile: Profile) -> R<()> {
    update(&state, |cfg| {
        anyhow::ensure!(
            !(profile.passthrough && profile.is_global()),
            i18n::t("a.cmd.globalNoPassthrough")
        );
        match cfg.profiles.iter_mut().find(|p| p.id == profile.id) {
            Some(slot) => {
                anyhow::ensure!(
                    !slot.is_global() || profile.is_global(),
                    i18n::t("a.cmd.globalNoProgram")
                );
                slot.name = profile.name;
                slot.exe = profile.exe;
                slot.passthrough = profile.passthrough;
            }
            None => cfg.profiles.push(profile),
        }
        Ok(())
    })
}

#[tauri::command]
pub fn remove_profile(state: State<AppState>, profile_id: String) -> R<()> {
    update(&state, |cfg| {
        anyhow::ensure!(
            !cfg.profiles
                .iter()
                .any(|p| p.id == profile_id && p.is_global()),
            i18n::t("a.cmd.globalNoDelete")
        );
        cfg.profiles.retain(|p| p.id != profile_id);
        Ok(())
    })
}

/// 在该配置组对应的程序里交给程序自带手势（NextGestures 完全不拦截）
#[tauri::command]
pub fn set_profile_passthrough(
    app: AppHandle,
    state: State<AppState>,
    profile_id: String,
    passthrough: bool,
) -> R<()> {
    update(&state, |cfg| {
        let profile = cfg
            .profile_mut(&profile_id)
            .context(i18n::t("a.cmd.profileNotFound"))?;
        anyhow::ensure!(
            !(passthrough && profile.is_global()),
            i18n::t("a.cmd.globalNoPassthrough")
        );
        profile.passthrough = passthrough;
        Ok(())
    })?;
    app.emit("config:changed", ()).map_err(err)
}

/// 最近一次注册时被系统或其他程序占用的快捷键（`keys.join(" + ")`）
#[tauri::command]
pub fn hotkey_failures() -> Vec<String> {
    hotkey::failures()
}

/// 录制期间放开全部触发键，方便用户用任意键录
#[tauri::command]
pub fn start_recording(state: State<AppState>) {
    state.recording.store(true, Relaxed);
    hook::set_trigger_mask(0b1111);
    hook::set_region_mask(0xff);
    // 在任意边角原地单击任意键都录成「边角 + 单击」
    hook::set_click_mask(u32::MAX);
}

#[tauri::command]
pub fn cancel_recording(state: State<AppState>) {
    state.recording.store(false, Relaxed);
    state.push_to_hook();
}

/// 保存手势后进入验证期，返回时长（秒）。期间去别的窗口画手势会得到详细的命中/未命中提示
#[tauri::command]
pub fn start_verify(state: State<AppState>) -> u64 {
    state.set_verify(true);
    crate::state::VERIFY_WINDOW.as_secs()
}

/// 新手教程进度；没有记录（老用户）时返回 None
#[tauri::command]
pub fn get_onboarding(state: State<AppState>) -> Option<String> {
    std::fs::read_to_string(&state.onboarding_path).ok()
}

#[tauri::command]
pub fn set_onboarding(state: State<AppState>, data: String) -> R<()> {
    serde_json::from_str::<serde_json::Value>(&data).map_err(err)?;
    std::fs::write(&state.onboarding_path, data).map_err(err)
}

/// 教程里画出 N 之后把主窗口带回前台（主窗口此前被最小化）
#[tauri::command]
pub fn onboarding_reveal(app: AppHandle) {
    crate::settings_window::show(&app);
}

/// 本程序的可执行文件路径，教程在程序列表里找不到自己时用它建「打开程序」动作
#[tauri::command]
pub fn self_exe() -> R<String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(err)
}

#[tauri::command]
pub fn stop_verify(state: State<AppState>) {
    state.set_verify(false);
}

/// 准心拾取：下一次左键松开时通过 `pick:result` 事件回报 exe
#[tauri::command]
pub fn begin_pick() {
    hook::begin_pick();
}

#[tauri::command]
pub fn cancel_pick() {
    hook::cancel_pick();
}

/// 录制快捷键：由原生键盘钩子抢在系统和其它软件的热键之前截获按键，
/// 按住的修饰键通过 `hotkey:mods` 实时回报，录到的组合键通过 `hotkey:recorded` 回报
#[tauri::command]
pub fn begin_key_recording(app: AppHandle) {
    keyrec::begin(move |ev| {
        let _ = match ev {
            KeyRecEvent::Mods(mods) => app.emit("hotkey:mods", mods),
            KeyRecEvent::Done(keys) => app.emit("hotkey:recorded", keys),
        };
    });
}

#[tauri::command]
pub fn cancel_key_recording() {
    keyrec::cancel();
}

#[derive(Clone, Serialize)]
struct KeySequencePreview {
    id: String,
    event: KeySequenceEvent,
}

#[tauri::command]
pub fn begin_key_sequence(window: tauri::WebviewWindow, id: String) -> R<()> {
    #[cfg(windows)]
    let owner = window.hwnd().map_err(err)?.0 as usize;
    #[cfg(not(windows))]
    let owner = 0;
    let preview_id = id.clone();
    keyrec::sequence::begin(id, owner, move |event| {
        let _ = window.emit(
            "key-sequence:event",
            KeySequencePreview {
                id: preview_id.clone(),
                event,
            },
        );
    })
    .map_err(err)
}

#[tauri::command]
pub async fn stop_key_sequence(id: String) -> R<Vec<KeySequenceEvent>> {
    tauri::async_runtime::spawn_blocking(move || keyrec::sequence::stop(&id))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
pub fn cancel_key_sequence(id: String) {
    keyrec::sequence::cancel(Some(&id));
}

#[tauri::command]
pub fn set_enabled(app: AppHandle, enabled: bool) {
    crate::set_enabled(&app, enabled);
}

#[tauri::command]
pub fn is_enabled() -> bool {
    hook::is_enabled()
}

#[tauri::command]
pub fn foreground_exe() -> String {
    window::foreground_exe()
}

#[tauri::command]
pub fn virtual_screen_size(app: AppHandle) -> VirtualScreenSize {
    let (width, height) = crate::overlay::size(&app);
    VirtualScreenSize { width, height }
}

#[tauri::command]
pub async fn test_action(app: AppHandle, window: tauri::WebviewWindow, action: Action) -> R<()> {
    if matches!(action, Action::KeySequence { .. }) && window.is_focused().map_err(err)? {
        return Err(i18n::t("a.cmd.switchWindow").into());
    }
    tauri::async_runtime::spawn_blocking(move || crate::action::run(&app, &action))
        .await
        .map_err(err)?
        .map_err(|e| format!("{e:#}"))
}

/// 设置页打开「触发提示」时向实际桌面 overlay 投送预览，不写入配置。
#[tauri::command]
pub fn show_gesture_hint_preview(app: AppHandle, hint: GestureHintPreview) {
    crate::overlay::show_preview(&app, hint);
}

#[tauri::command]
pub fn hide_gesture_hint_preview(app: AppHandle) {
    crate::overlay::hide_preview(&app);
}

#[tauri::command]
pub fn hide_settings(app: AppHandle) {
    crate::settings_window::hide(&app);
}

#[tauri::command]
pub fn is_autostart_enabled() -> bool {
    crate::autostart::is_enabled()
}

#[tauri::command]
pub fn set_autostart_enabled(enabled: bool) -> R<()> {
    crate::autostart::set_enabled(enabled)
}

#[tauri::command]
pub fn feedback_chat(
    app: AppHandle,
    backend: State<crate::feedback::Backend>,
) -> R<Vec<crate::feedback::ChatItem>> {
    backend.chat(&app)
}

/// 提交反馈并把昵称写进配置，返回服务端 ack 文案
#[tauri::command]
pub fn feedback_submit(
    app: AppHandle,
    state: State<AppState>,
    backend: State<crate::feedback::Backend>,
    name: String,
    message: String,
) -> R<String> {
    let ack = backend.submit(&app, &name, &message)?;
    if state.config.read().unwrap().settings.feedback_nickname != name {
        state.config.write().unwrap().settings.feedback_nickname = name;
        commit(&app)?;
    }
    Ok(ack)
}

#[tauri::command]
pub fn feedback_ack_unread(app: AppHandle, backend: State<crate::feedback::Backend>) -> R<()> {
    backend.ack_unread(&app)
}
