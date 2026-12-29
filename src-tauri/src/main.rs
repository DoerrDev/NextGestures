#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod action;
mod lua;
mod ai_check;
mod autostart;
mod capture;
mod commands;
mod config_io;
mod engine;
mod feedback;
mod help_agent;
mod i18n;
mod image_io;
mod native_window;
#[cfg(windows)]
mod occlusion;
mod overlay;
mod permissions;
mod pin;
mod quickformater;
mod ocr;
mod recorder;
mod settings_window;
mod skins;
mod state;
#[cfg_attr(not(windows), allow(dead_code))]
mod tray_menu;
mod update_sources;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, MenuItem};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, RunEvent, WindowEvent, Wry};

use gesture_platform::hotkey;
use state::AppState;

/// Recheck for reuse on the main thread before destroying idle windows.
fn after_window_idle(app: &AppHandle, cleanup: impl FnOnce(&AppHandle) + Send + 'static) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        let owner = app.clone();
        let _ = app.run_on_main_thread(move || cleanup(&owner));
    });
}

struct TrayToggles {
    open: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    pause: CheckMenuItem<Wry>,
}

/// 统一的总开关入口：鼠标手势 + 快捷键 + 托盘状态 + 通知前端
pub fn set_enabled(app: &AppHandle, on: bool) {
    let state = app.state::<AppState>();
    let message = match state.set_paused(!on) {
        Ok(()) if on => {
            let failed = hotkey::failures();
            if failed.is_empty() {
                i18n::t("toast.resumed").to_string()
            } else {
                i18n::t("toast.resumedBusy").replace("{}", &failed.join(i18n::t("listSep")))
            }
        }
        Ok(()) => i18n::t("toast.paused").to_string(),
        Err(error) => {
            log::warn!("切换总开关时更新快捷键失败: {error:#}");
            i18n::t("toast.toggleFailed").to_string()
        }
    };
    overlay::sync_mode(app);
    let paused = state.paused();
    if let Some(toggles) = app.try_state::<TrayToggles>() {
        let _ = toggles.pause.set_checked(paused);
    }
    refresh_tray_icon(app, paused);
    let _ = app.emit("enabled:changed", !paused);
    engine::toast(app, &message);
}

#[cfg(windows)]
fn data_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("APPDATA").expect("缺少 APPDATA"))
}

#[cfg(target_os = "macos")]
fn data_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("HOME").expect("缺少 HOME"))
        .join("Library/Application Support")
}

fn main() {
    gesture_platform::diagnostics::start();
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    #[cfg(target_os = "macos")]
    capture::diagnostics::install();
    let context = tauri::generate_context!();
    #[cfg(all(target_os = "macos", debug_assertions))]
    if std::env::args_os()
        .skip(1)
        .any(|arg| arg == recorder::smoke::ARG)
    {
        tauri::Builder::default()
            .setup(|app| {
                recorder::smoke::start(app.handle());
                Ok(())
            })
            .run(context)
            .expect("无法启动录屏测试");
        return;
    }
    let tray_only = std::env::args_os()
        .skip(1)
        .any(|arg| arg == settings_window::TRAY_ARG);

    // 必须在 Builder 构建窗口之前注入，否则前端首帧 invoke 会拿不到 State
    let dir = data_dir().join("com.nextgestures.app");
    let state = AppState::load(dir.join("config.toml")).expect("加载配置失败");
    i18n::set(&state.config.read().unwrap().settings.language);

    let builder = tauri::Builder::default()
        // 默认情况下窗口聚焦时会注册 Raw Input，此时系统不再回调本进程的低级键盘钩子，
        // 设置窗口在前台时快捷键录制就一个键都收不到。我们不用 DeviceEvent，直接关掉
        .device_event_filter(tauri::DeviceEventFilter::Always)
        // 只允许一个后台实例运行；重复启动时唤醒首实例的设置窗口。
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args
                .iter()
                .skip(1)
                .any(|arg| arg == settings_window::TRAY_ARG)
            {
                settings_window::show(app);
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("ngcap", |ctx, request, responder| {
            let app = ctx.app_handle();
            let label = ctx.webview_label();
            let path = request.uri().path();
            responder.respond(
                capture::protocol_frame(app, label, path)
                    .or_else(|| pin::protocol_frame(app, label, path))
                    .unwrap_or_else(|| {
                        tauri::http::Response::builder()
                            .status(404)
                            .body(Vec::new())
                            .unwrap()
                    }),
            );
        })
        .manage(capture::Capture::default())
        .manage(pin::State::default())
        .manage(state)
        .manage(settings_window::Lifecycle::load(dir.join("settings-window.json")))
        .manage(overlay::Overlay::default())
        .manage(feedback::media::Upload::default())
        .manage(feedback::grab::Grab::default())
        .manage(feedback::Backend::new(
            context.package_info().version.to_string(),
            dir.join("feedback-state.json"),
        ))
        .manage(tray_menu::TrayMenu::default())
        .invoke_handler(tauri::generate_handler![
            update_sources::check_release,
            update_sources::install_release,
            capture::capture_init,
            capture::capture_attach,
            capture::capture_frame_shared,
            capture::capture_ready,
            capture::capture_elements,
            #[cfg(target_os = "macos")]
            capture::diagnostics::capture_trace,
            capture::capture_cancel,
            capture::capture_live_frame,
            capture::capture_stage,
            capture::capture_focus,
            capture::capture_done,
            capture::capture_export,
            pin::pin_init,
            pin::pin_ready,
            pin::pin_text_image,
            pin::pin_update,
            pin::pin_export,
            pin::pin_close,
            pin::toolbar_ready,
            pin::toolbar_command,
            quickformater::card::card_ready,
            quickformater::card::card_submit,
            quickformater::card::card_pin,
            quickformater::card::card_set_rect,
            quickformater::card::card_copy,
            quickformater::card::card_paste,
            quickformater::card::card_choices,
            quickformater::card::card_close,
            recorder::rec_ready,
            recorder::rec_start,
            recorder::rec_stop,
            recorder::rec_cancel,
            recorder::rec_set_options,
            recorder::rec_keys_ready,
            commands::get_config,
            ocr::screenshot_settings,
            ocr::recognize_image,
            ocr::close_ocr,
            ocr::ocr_copy,
            ocr::pin_ocr_panel,
            commands::config_path,
            commands::save_settings,
            commands::remove_ai_action,
            commands::upsert_gesture,
            commands::remove_gesture,
            commands::set_gesture_enabled,
            commands::upsert_profile,
            commands::remove_profile,
            commands::set_profile_passthrough,
            commands::hotkey_failures,
            commands::start_recording,
            commands::cancel_recording,
            commands::start_verify,
            commands::stop_verify,
            commands::get_onboarding,
            commands::set_onboarding,
            commands::onboarding_reveal,
            commands::self_exe,
            commands::begin_pick,
            commands::cancel_pick,
            commands::begin_key_recording,
            commands::cancel_key_recording,
            commands::begin_key_sequence,
            commands::stop_key_sequence,
            commands::cancel_key_sequence,
            commands::set_enabled,
            commands::is_enabled,
            commands::foreground_exe,
            permissions::permission_status,
            permissions::open_privacy_settings,
            commands::virtual_screen_size,
            commands::test_action,
            lua::test_lua,
            commands::list_installed_apps,
            commands::show_gesture_hint_preview,
            commands::hide_gesture_hint_preview,
            overlay::overlay_ready,
            commands::hide_settings,
            settings_window::release_settings,
            commands::is_autostart_enabled,
            commands::set_autostart_enabled,
            feedback::diagnostic_snapshot,
            feedback::overlay_diagnostic,
            feedback::trail_summary,
            feedback::media::feedback_upload,
            feedback::media::feedback_cancel,
            feedback::media::feedback_attachment,
            feedback::feedback_chat,
            feedback::feedback_submit,
            feedback::feedback_ack,
            feedback::notify::feedback_take_open,
            feedback::grab::feedback_grab,
            feedback::grab::feedback_take_grab,
            help_agent::help_answer,
            ai_check::ai_test_connection,
            help_agent::help_open_source,
            config_io::export_config,
            config_io::pick_import_file,
            config_io::preview_import,
            config_io::import_config,
            config_io::open_config_folder,
            skins::skins_dir,
            skins::list_skins,
            skins::active_skin_script,
            skins::set_skin_script,
            skins::skins_stamp,
            skins::delete_skin,
            skins::open_skins_folder,
            tray_menu::tray_menu_ready,
            tray_menu::tray_menu_show,
            tray_menu::tray_menu_hide,
            tray_menu::tray_menu_pick,
        ])
        .setup(move |app| {
            // 纯托盘应用：不在 Dock 显示图标
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            #[cfg(target_os = "macos")]
            feedback::watch_system(app.handle());
            engine::start(app.handle());
            build_tray(app)?;
            feedback::start(app.handle());
            let handle = app.handle().clone();
            hotkey::start(move |chord| dispatch_shortcut(&handle, chord));
            app.state::<AppState>().init_shortcuts()?;
            overlay::sync_mode(app.handle());
            if !tray_only {
                settings_window::show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|win, event| {
            if win.label().starts_with("pin-") {
                pin::on_event(win, event);
            }
            if win.label() != settings_window::LABEL {
                return;
            }
            match event {
                WindowEvent::Focused(false) => gesture_platform::keyrec::sequence::cancel(None),
                // 从被遮挡状态切回前台时立即恢复动画，不等下一轮遮挡检查
                WindowEvent::Focused(true) => {
                    #[cfg(windows)]
                    settings_window::recheck_visibility(win.app_handle());
                    feedback::focused(win.app_handle());
                }
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    settings_window::hide(win.app_handle());
                }
                WindowEvent::Resized(size) => {
                    let shown = win.is_visible().unwrap_or(true) && !win.is_minimized().unwrap_or(false);
                    if shown {
                        settings_window::remember_layout(win, *size);
                    }
                    notify_main_visibility(win.app_handle(), shown);
                }
                _ => {}
            }
        })
        .build(context)
        .expect("启动 NextGestures 失败")
        .run(|app, event| match event {
            RunEvent::Exit => {
                settings_window::save_layout(app);
                pin::discard_history(app);
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => settings_window::show(app),
            // 最后一个 WebView 被释放后，托盘、手势和快捷键仍需运行。
            RunEvent::ExitRequested {
                code: None, api, ..
            } => api.prevent_exit(),
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::Destroyed,
                ..
            } => {
                if label == settings_window::LABEL {
                    settings_window::on_destroyed(app);
                } else if label == overlay::LABEL {
                    overlay::on_destroyed(app);
                } else if label.starts_with("pin-") {
                    pin::on_destroyed(app, &label);
                } else if label.starts_with("capture-") {
                    capture::on_destroyed(app, &label);
                }
            }
            _ => {}
        });
}

fn dispatch_shortcut(app: &AppHandle, chord: hotkey::Chord) {
    use gesture_platform::window;
    let state = app.state::<AppState>();
    // Registration updates wait for this thread, so never block on the configuration lock here.
    let Ok(config) = state.config.try_read() else {
        return;
    };
    // 暂停期间只有总开关快捷键保持注册，用来恢复
    if config.settings.pause_mode == gesture_core::config::PauseMode::Toggle
        && hotkey::Chord::parse_pause(&config.settings.toggle_hotkey).ok() == Some(chord)
    {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let paused = handle.state::<AppState>().paused();
            set_enabled(&handle, paused);
        });
        return;
    }
    if state.paused() {
        return;
    }
    // 前台程序的配置组优先，其次 Global；「交给程序自带手势」的程序里不响应
    let exe = window::foreground_exe();
    let Some(hit) = gesture_core::matcher::hotkey_gesture(&config, &exe, |keys| {
        hotkey::Chord::parse(keys).ok() == Some(chord)
    }) else {
        return;
    };
    let action = hit.gesture.action.clone();
    let gesture_id = hit.gesture.id.clone();
    let hit_name = hit.gesture.name.clone();
    drop(config);
    log::info!("命中快捷键 {} @ {}", hit_name, exe);
    gesture_platform::diagnostics::record(gesture_platform::diagnostics::Event::Shortcut {
        ai: action.is_ai(),
    });
    action::spawn_from_shortcut(app.clone(), action, chord, gesture_id);
}

/// 隐藏到托盘时 WebView2 不会把页面标成 hidden，前端动画会继续空转吃 GPU，
/// 这里显式告诉前端主窗口是否在屏幕上
pub fn notify_main_visibility(app: &AppHandle, visible: bool) {
    MAIN_SHOWN.store(visible, std::sync::atomic::Ordering::Relaxed);
    let _ = app.emit_to(settings_window::LABEL, "main:visibility", visible);
}

/// 最近一次通知前端的主窗口可见状态；前端页面初始按可见处理
static MAIN_SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

pub fn main_shown() -> bool {
    MAIN_SHOWN.load(std::sync::atomic::Ordering::Relaxed)
}

/// 语言切换后刷新托盘菜单文字
pub fn refresh_tray_texts(app: &AppHandle) {
    if let Some(items) = app.try_state::<TrayToggles>() {
        let _ = items.open.set_text(i18n::t("tray.settings"));
        let _ = items.pause.set_text(i18n::t("tray.pause"));
        let _ = items.quit.set_text(i18n::t("tray.quit"));
    }
    refresh_tray_icon(app, app.state::<AppState>().paused());
}

fn build_tray(app: &mut App) -> tauri::Result<()> {
    let paused = app.state::<AppState>().paused();
    let builder = TrayIconBuilder::with_id(TRAY_ID)
        .icon(tray_icon(paused))
        .tooltip(tray_tooltip(paused));

    // macOS 菜单栏用系统菜单；Windows 用自绘菜单（tray_menu），好跟着皮肤换样式
    #[cfg(target_os = "macos")]
    let builder = {
        let open = MenuItem::with_id(
            app,
            "settings",
            i18n::t("tray.settings"),
            true,
            None::<&str>,
        )?;
        let pause = CheckMenuItem::with_id(
            app,
            "pause",
            i18n::t("tray.pause"),
            true,
            paused,
            None::<&str>,
        )?;
        let quit = MenuItem::with_id(app, "quit", i18n::t("tray.quit"), true, None::<&str>)?;
        let menu = Menu::with_items(
            app,
            &[&open, &pause, &PredefinedMenuItem::separator(app)?, &quit],
        )?;
        app.manage(TrayToggles { open, quit, pause });
        builder
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(move |app, event| match event.id.as_ref() {
                "settings" => settings_window::show(app),
                "pause" => set_enabled(app, app.state::<AppState>().paused()),
                "quit" => app.exit(0),
                _ => {}
            })
    };

    builder
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => {
                settings_window::show(tray.app_handle());
            }
            #[cfg(windows)]
            TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                position,
                ..
            } => {
                tray_menu::open(
                    tray.app_handle(),
                    (position.x.round() as i32, position.y.round() as i32),
                );
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

const TRAY_ID: &str = "tray";

/// 托盘图标：与应用图标同源（icons/icon.svg 生成的 32x32）；暂停时去色并调淡
fn tray_icon(paused: bool) -> Image<'static> {
    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))
        .expect("embedded tray icon is a valid PNG");
    if !paused {
        return icon;
    }
    let mut rgba = icon.rgba().to_vec();
    for px in rgba.chunks_exact_mut(4) {
        let luma =
            (u32::from(px[0]) * 299 + u32::from(px[1]) * 587 + u32::from(px[2]) * 114) / 1000;
        px[..3].fill(luma as u8);
        px[3] = (u32::from(px[3]) * 55 / 100) as u8;
    }
    Image::new_owned(rgba, icon.width(), icon.height())
}

fn tray_tooltip(paused: bool) -> String {
    if paused {
        format!("NextGestures · {}", i18n::t("tray.pausedTip"))
    } else {
        "NextGestures".into()
    }
}

fn refresh_tray_icon(app: &AppHandle, paused: bool) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_icon(Some(tray_icon(paused)));
        let _ = tray.set_tooltip(Some(tray_tooltip(paused)));
    }
}
