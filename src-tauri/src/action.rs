use crate::i18n;
use std::process::Command;
use std::time::Duration;

use anyhow::{Context, Result};
use gesture_core::{Action, HttpHeader, HttpResponse};
use gesture_platform::{clipboard, hotkey, input, shell, window};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

#[cfg(windows)]
mod app_window;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 动作可能阻塞（起进程 / 取选中文字），单独开线程执行
pub fn spawn(app: AppHandle, action: Action, gesture_id: String) {
    spawn_internal(app, action, None, gesture_id);
}

pub fn spawn_from_shortcut(app: AppHandle, action: Action, chord: hotkey::Chord, gesture_id: String) {
    if matches!(action, Action::Pin) {
        match crate::capture::request_pin(&app) {
            Ok(true) => return,
            Ok(false) => {}
            Err(error) => {
                log::warn!("贴图失败: {error:#}");
                std::thread::spawn(move || crate::engine::toast(&app, &error.to_string()));
                return;
            }
        }
    }
    spawn_internal(app, action, Some(chord), gesture_id);
}

fn spawn_internal(app: AppHandle, action: Action, chord: Option<hotkey::Chord>, gesture_id: String) {
    let foreground = chord.map(|_| window::foreground_hwnd());
    std::thread::spawn(move || {
        // Capture the screen while the key is still down; only showing the selection waits.
        if let (Action::Screenshot, Some(chord)) = (&action, chord) {
            let Some(id) = crate::capture::screenshot_on_release(app.clone()) else {
                return;
            };
            let ok = chord.wait_for_release()
                && foreground == Some(window::foreground_hwnd())
                && !app.state::<AppState>().paused();
            crate::capture::release(&app, id, ok);
            return;
        }
        if let Some(chord) = chord
            && (!chord.wait_for_release()
                || foreground != Some(window::foreground_hwnd())
                || app.state::<AppState>().paused())
        {
            return;
        }
        if let Err(e) = run_for(&app, &action, &gesture_id) {
            log::error!("执行动作失败: {e:#}");
            // The AI worker handles errors after it starts. This covers launch and URL errors.
            if action.is_ai()
                || matches!(action, Action::LuaScript { .. })
                || matches!(
                    action,
                    Action::LaunchApp { .. } | Action::OpenUrl { .. } | Action::HttpRequest { .. }
                )
            {
                crate::engine::toast(&app, &e.to_string());
            }
        }
    });
}

pub fn run(app: &AppHandle, action: &Action) -> Result<()> {
    run_for(app, action, "")
}

fn run_for(app: &AppHandle, action: &Action, _gesture_id: &str) -> Result<()> {
    match action {
        Action::None => Ok(()),
        Action::Unsupported => anyhow::bail!(i18n::t("a.action.unsupported")),
        Action::Screenshot => {
            crate::capture::screenshot(app.clone());
            Ok(())
        }
        Action::Pin => {
            crate::pin::spawn_paste(app.clone());
            Ok(())
        }
        Action::RecordRegion => {
            crate::capture::record(app.clone());
            Ok(())
        }
        Action::LuaScript { id, output } => crate::lua::run(app, id, output),
        Action::AiCustom { .. } => {
            let ai = app
                .state::<AppState>()
                .config
                .read()
                .unwrap()
                .settings
                .ai
                .clone();
            crate::quickformater::spawn(app, action, &ai)
        }
        Action::Command {
            program,
            args,
            shell,
        } => run_command(program, args, *shell),
        Action::LaunchApp { app_id, name, window: options } => {
            let launch = || shell::open_installed_app(app_id)
                .with_context(|| i18n::t_with("a.action.launchFailed", &[("name", name)]));
            #[cfg(windows)]
            if let Some(options) = options {
                return app_window::execute(_gesture_id, app_id, name, options, launch);
            }
            launch()
        }
        Action::Hotkey { keys } => input::send_hotkey(keys),
        Action::KeySequence { steps, events } => {
            if !events.is_empty() {
                return input::replay_sequence(events);
            }
            for (index, step) in steps.iter().enumerate() {
                if index > 0 {
                    std::thread::sleep(Duration::from_millis(30));
                }
                input::send_hotkey(step)?;
            }
            Ok(())
        }
        Action::OpenUrl { url } => open_url(url),
        Action::HttpRequest {
            method,
            url,
            headers,
            body,
            response,
        } => {
            let reply = send_http_request(method, url, headers, body)?;
            let status = reply.status;
            let shown = if reply.body.trim().is_empty() {
                i18n::t("a.http.emptyBody").to_string()
            } else {
                reply.body.clone()
            };
            if !reply.ok {
                crate::quickformater::show_card(
                    app,
                    i18n::t_with("a.http.failedTitle", &[("status", &status.to_string())]),
                    shown,
                    true,
                );
                return Ok(());
            }
            match response {
                HttpResponse::Notice => crate::engine::toast(
                    app,
                    &i18n::t_with("a.http.sent", &[("status", &status.to_string())]),
                ),
                HttpResponse::Popup => {
                    crate::quickformater::show_card(app, format!("HTTP {status}"), shown, false)
                }
                HttpResponse::Copy if reply.body.is_empty() => {
                    crate::engine::toast(
                        app,
                        &i18n::t_with("a.http.sentEmpty", &[("status", &status.to_string())]),
                    );
                }
                HttpResponse::Copy => {
                    clipboard::set_text(&reply.body)?;
                    crate::engine::toast(
                        app,
                        &i18n::t_with("a.http.copied", &[("status", &status.to_string())]),
                    );
                }
            }
            Ok(())
        }
    }
}

const SELECTION: &str = "{selection}";
const SELECTION_JSON: &str = "{selection_json}";

struct HttpReply {
    status: u16,
    ok: bool,
    /// JSON 响应会格式化后返回
    body: String,
}

fn send_http_request(
    method: &str,
    url: &str,
    headers: &[HttpHeader],
    body: &str,
) -> Result<HttpReply> {
    let uses_selection = |s: &str| s.contains(SELECTION) || s.contains(SELECTION_JSON);
    let needs_text = uses_selection(url)
        || uses_selection(body)
        || headers
            .iter()
            .any(|h| uses_selection(&h.name) || uses_selection(&h.value));
    let text = if needs_text {
        clipboard::read_selection()
            .unwrap_or_default()
            .trim()
            .to_string()
    } else {
        String::new()
    };
    anyhow::ensure!(
        !needs_text || !text.is_empty(),
        i18n::t("a.http.noSelection")
    );
    let json_text = {
        let quoted = serde_json::to_string(&text)?;
        quoted[1..quoted.len() - 1].to_string()
    };
    let raw = |s: &str| {
        s.replace(SELECTION_JSON, &json_text)
            .replace(SELECTION, &text)
    };

    let url = url
        .replace(SELECTION_JSON, &json_text)
        .replace(SELECTION, &percent_encode(&text));
    let url = url.trim();
    anyhow::ensure!(
        url.starts_with("https://") || url.starts_with("http://"),
        i18n::t("a.http.badUrl")
    );
    let method = reqwest::Method::from_bytes(method.trim().to_ascii_uppercase().as_bytes())
        .with_context(|| i18n::t_with("a.http.badMethod", &[("method", method)]))?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()?;
    let mut request = client.request(method, url);
    for header in headers.iter().filter(|h| !h.name.trim().is_empty()) {
        request = request.header(header.name.trim(), raw(&header.value));
    }
    if !body.is_empty() {
        request = request.body(raw(body));
    }
    let response = request.send().context(i18n::t("a.http.requestFailed"))?;
    let status = response.status();
    let mut bytes = Vec::new();
    let _ = std::io::Read::read_to_end(&mut std::io::Read::take(response, 256 * 1024), &mut bytes);
    let text = String::from_utf8_lossy(&bytes).trim().to_string();
    let body = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| serde_json::to_string_pretty(&value).ok())
        .unwrap_or(text);
    Ok(HttpReply {
        status: status.as_u16(),
        ok: status.is_success(),
        body,
    })
}

fn open_url(template: &str) -> Result<()> {
    let url = if template.contains(SELECTION) {
        let text = clipboard::read_selection().unwrap_or_default();
        template.replace(SELECTION, &percent_encode(text.trim()))
    } else {
        template.to_string()
    };
    shell::open_url(&url)
}

/// URL 查询串编码，未保留字符原样保留，其余按 UTF-8 逐字节转义
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn run_command(program: &str, args: &[String], shell: bool) -> Result<()> {
    let mut cmd = if shell {
        #[cfg(windows)]
        let mut c = Command::new("cmd");
        #[cfg(windows)]
        c.arg("/C").arg(program).args(args);
        #[cfg(target_os = "macos")]
        let mut c = Command::new("sh");
        #[cfg(target_os = "macos")]
        c.arg("-c").arg(program).args(args);
        c
    } else {
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .with_context(|| i18n::t_with("a.action.launchFailed", &[("name", program)]))?;
    Ok(())
}
