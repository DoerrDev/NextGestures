//! Coordinates a transient webview, selection access, and streaming updates.

mod completion;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use crate::i18n;
use anyhow::{Context, Result, ensure};
use gesture_core::AiSettings;
use gesture_platform::capture::{Monitor, Rect, monitors};
use gesture_platform::card_input::{
    Dismiss, foreground_token, selection, selection_anchor, watch_dismiss,
};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use super::{InProgress, Mode, endpoint, request};
use crate::native_window::{self, Level, near_monitor, on_main};
use completion::{Completion, complete};

const LABEL: &str = "card";
const SHADOW_PAD: f64 = 16.0;
const FOREGROUND_INTERVAL: Duration = Duration::from_millis(250);
static NEXT_SESSION: AtomicU32 = AtomicU32::new(1);
static SINGLE_CARD: Mutex<()> = Mutex::new(());
struct Session {
    id: u32,
    sender: mpsc::Sender<Event>,
    manual_action: Option<String>,
}

static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);

pub(super) fn refocus(action: &str) -> bool {
    ACTIVE.lock().unwrap().as_ref().is_some_and(|session| {
        session.manual_action.as_deref() == Some(action)
            && session.sender.send(Event::Focus).is_ok()
    })
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Bounds {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl From<Rect> for Bounds {
    fn from(rect: Rect) -> Self {
        Self {
            left: rect.x,
            top: rect.y,
            right: rect.x.saturating_add_unsigned(rect.w),
            bottom: rect.y.saturating_add_unsigned(rect.h),
        }
    }
}

impl Bounds {
    fn contains(self, x: i32, y: i32) -> bool {
        self.left <= x && x < self.right && self.top <= y && y < self.bottom
    }

    fn intersection(self, other: Self) -> Option<Self> {
        let clipped = Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        };
        (clipped.right > clipped.left && clipped.bottom > clipped.top).then_some(clipped)
    }

    fn with_shadow(self, pad: i32) -> Rect {
        Rect {
            x: self.left.saturating_sub(pad),
            y: self.top.saturating_sub(pad),
            w: self
                .right
                .abs_diff(self.left)
                .saturating_add(2 * pad as u32),
            h: self
                .bottom
                .abs_diff(self.top)
                .saturating_add(2 * pad as u32),
        }
    }

    fn overlap(self, other: Self) -> u64 {
        self.intersection(other).map_or(0, |r| {
            u64::from(r.right.abs_diff(r.left)) * u64::from(r.bottom.abs_diff(r.top))
        })
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Input,
    Result,
    Tutor,
    Info,
    Error,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Open<'a> {
    kind: Kind,
    title: &'a str,
    text: &'a str,
    estimate: Option<&'a str>,
    streaming: bool,
    anchor: Bounds,
    work: Bounds,
    scale: f64,
    cursor: (i32, i32),
    auto_close: u32,
    /// 把回复里的 `<option>` 显示成可单独粘贴的版本（仅气泡模式）
    choices: bool,
    translation: bool,
    polish: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Finish {
    kind: Kind,
    text: String,
    auto_close: u32,
}

enum Event {
    Focus,
    Submit(String, Vec<[String; 2]>),
    Pin(bool),
    Ready,
    Frame(Bounds),
    Copy(String),
    /// 复制并粘贴到原窗口，成功后关闭卡片
    Paste(String),
    /// 卡片里各版本的正文，供数字键选择
    Choices(Vec<String>),
    /// 按下数字键 n（从 1 开始）
    Choose(u8),
    Close,
    Escape,
    Outside,
    Wheel(i32),
    Delta,
    Done(Result<Completion>),
}

fn command(window: &WebviewWindow, session: u32, event: Event) {
    if window.label() != LABEL {
        return;
    }
    if let Some(Session { id, sender, .. }) = &*ACTIVE.lock().unwrap()
        && *id == session
    {
        let _ = sender.send(event);
    }
}

#[tauri::command]
pub fn card_submit(window: WebviewWindow, session: u32, text: String, history: Vec<[String; 2]>) {
    command(&window, session, Event::Submit(text, history));
}

#[tauri::command]
pub fn card_pin(window: WebviewWindow, session: u32, pinned: bool) {
    command(&window, session, Event::Pin(pinned));
}

#[tauri::command]
pub fn card_ready(window: WebviewWindow, session: u32) {
    command(&window, session, Event::Ready);
}

#[tauri::command]
pub fn card_set_rect(window: WebviewWindow, session: u32, rect: Bounds) {
    command(&window, session, Event::Frame(rect));
}

#[tauri::command]
pub fn card_copy(window: WebviewWindow, session: u32, text: String) {
    command(&window, session, Event::Copy(text));
}

#[tauri::command]
pub fn card_paste(window: WebviewWindow, session: u32, text: String) {
    command(&window, session, Event::Paste(text));
}

#[tauri::command]
pub fn card_choices(window: WebviewWindow, session: u32, choices: Vec<String>) {
    command(&window, session, Event::Choices(choices));
}

#[tauri::command]
pub fn card_close(window: WebviewWindow, session: u32) {
    command(&window, session, Event::Close);
}

fn trace_card(reason: &'static str) {
    log::info!("AI card: {reason}");
    gesture_platform::diagnostics::record(gesture_platform::diagnostics::Event::Card { reason });
}

// A transient layer-0 window on macOS can briefly outrank the selected window.
// Debounce display dismissal only; selection and paste still check the exact target.
fn dismiss_on_change(original: u64, current: u64, tolerate: bool, misses: &mut u8) -> bool {
    if original == current {
        *misses = 0;
        return false;
    }
    if !tolerate || (current >> 32 != 0 && current >> 32 != original >> 32) {
        return true;
    }
    *misses = misses.saturating_add(1);
    *misses >= 3
}

#[cfg(test)]
mod foreground_tests {
    use super::dismiss_on_change;

    #[test]
    fn temporary_window_recovers_but_persistent_switch_closes() {
        let mut n = 0;
        let app = 7_u64 << 32;
        for current in [0, app + 2, app + 1, app + 2, app + 2] {
            assert!(!dismiss_on_change(app + 1, current, true, &mut n));
        }
        assert!(dismiss_on_change(app + 1, app + 2, true, &mut n));
    }

    #[test]
    fn different_app_and_strict_mode_close_immediately() {
        let app = 7_u64 << 32;
        assert!(dismiss_on_change(app, 8_u64 << 32, true, &mut 0));
        assert!(dismiss_on_change(app, app + 1, false, &mut 0));
    }
}

struct Card {
    window: WebviewWindow,
    events: mpsc::Receiver<Event>,
    foreground: u64,
    work: Bounds,
    shadow: i32,
    bounds: Arc<Mutex<Option<Bounds>>>,
    shown: bool,
    owner: usize,
    /// 选区所在窗口，点选版本后粘贴回这里；纯提示卡片没有
    target: Option<selection::Target>,
    choices: Arc<Mutex<Vec<String>>>,
    cancelled: Arc<AtomicBool>,
    worker: Option<tauri::async_runtime::JoinHandle<()>>,
}

impl Card {
    fn create(
        app: &AppHandle,
        open: Open<'_>,
        owner: usize,
        foreground: u64,
    ) -> Result<(Self, mpsc::Sender<Event>)> {
        let id = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
        let (send, events) = mpsc::channel();
        *ACTIVE.lock().unwrap() = Some(Session { id, sender: send.clone(), manual_action: None });
        let app_handle = app.clone();
        let destroyed = send.clone();
        let interactive = matches!(open.kind, Kind::Input);
        let window = on_main(app, move || {
            let window =
                WebviewWindowBuilder::new(&app_handle, LABEL, WebviewUrl::App("card.html".into()))
                    .inner_size(200.0, 100.0)
                    .initialization_script(format!("window.__nextGesturesCardSession = {id};"))
                    .title("NextGestures")
                    .transparent(true)
                    .decorations(false)
                    .visible(false)
                    .focused(false)
                    .focusable(interactive)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .shadow(false)
                    .resizable(false)
                    .build()?;
            if !interactive && let Err(error) = native_window::configure(&window, Level::NonActivating) {
                let _ = window.destroy();
                return Err(error);
            }
            window.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    let _ = destroyed.send(Event::Close);
                }
            });
            Ok(window)
        });
        let window = match window {
            Ok(window) => window,
            Err(error) => {
                *ACTIVE.lock().unwrap() = None;
                return Err(error);
            }
        };
        let mut card = Self {
            window,
            events,
            foreground,
            work: open.work,
            shadow: (SHADOW_PAD * open.scale).round() as i32,
            bounds: Arc::new(Mutex::new(None)),
            shown: false,
            owner,
            target: None,
            choices: Arc::default(),
            cancelled: Arc::new(AtomicBool::new(false)),
            worker: None,
        };
        ensure!(
            matches!(
                card.events.recv_timeout(Duration::from_secs(5)),
                Ok(Event::Ready)
            ),
            i18n::t("c.card.loadFailed")
        );
        card.window.emit_to(LABEL, "card:open", &open)?;
        if interactive {
            let work = open.work;
            let w = ((650.0 * open.scale) as i32).min(work.right - work.left);
            let h = ((645.0 * open.scale) as i32).min(work.bottom - work.top);
            let left = work.left + (work.right - work.left - w) / 2;
            let top = work.top + (work.bottom - work.top - h) / 2;
            ensure!(card.frame(Bounds { left, top, right: left + w, bottom: top + h })?,
                i18n::t("c.card.layoutFailed"));
            card.window.set_focus()?;
            return Ok((card, send));
        }
        ensure!(
            matches!(card.events.recv_timeout(Duration::from_secs(5)), Ok(Event::Frame(rect)) if card.frame(rect)?),
            i18n::t("c.card.layoutFailed")
        );
        Ok((card, send))
    }

    fn frame(&mut self, bounds: Bounds) -> Result<bool> {
        if bounds.intersection(self.work) != Some(bounds) {
            return Ok(false);
        }
        let frame = bounds.with_shadow(self.shadow);
        let window = self.window.clone();
        let show = !self.shown;
        on_main(self.window.app_handle(), move || {
            native_window::set_frame(&window, frame)?;
            if show {
                window.show()?;
            }
            Ok(())
        })?;
        self.shown = true;
        *self.bounds.lock().unwrap() = Some(bounds);
        Ok(true)
    }

    fn observe(
        &mut self,
        sender: mpsc::Sender<Event>,
        replace: bool,
        mut pending: bool,
        streaming: Arc<Mutex<StreamBuffer>>,
        auto_close: u32,
    ) -> Result<()> {
        let bounds = self.bounds.clone();
        let choices = self.choices.clone();
        let _watch = watch_dismiss(move |event| {
            let inside = |x, y| {
                bounds
                    .lock()
                    .unwrap()
                    .is_some_and(|bounds| bounds.contains(x, y))
            };
            match event {
                Dismiss::Escape => {
                    let _ = sender.send(Event::Escape);
                }
                Dismiss::MouseDown(x, y) if !inside(x, y) => {
                    let _ = sender.send(Event::Outside);
                }
                Dismiss::Wheel(x, y, delta) if inside(x, y) => {
                    return sender.send(Event::Wheel(delta)).is_ok();
                }
                Dismiss::Choice(n) if usize::from(n) <= choices.lock().unwrap().len() => {
                    return sender.send(Event::Choose(n)).is_ok();
                }
                _ => {}
            }
            false
        })
        .ok();
        trace_card(if pending { "request_started" } else { "notice" });
        let tolerate = cfg!(target_os = "macos") && pending && !replace;
        let mut misses = 0;
        let mut poll_at = Instant::now() + FOREGROUND_INTERVAL;
        let mut deadline = close_at(auto_close);
        loop {
            let now = Instant::now();
            if deadline.is_some_and(|deadline| now >= deadline) {
                trace_card("close_timeout");
                break;
            }
            if now >= poll_at {
                let current = foreground_token();
                if dismiss_on_change(self.foreground, current, tolerate, &mut misses) {
                    trace_card("close_foreground");
                    log::debug!(
                        "AI 卡片关闭: 前台变化 {:#x} -> {current:#x}",
                        self.foreground
                    );
                    break;
                }
                poll_at = now + FOREGROUND_INTERVAL;
            }
            let wait_until = deadline.map_or(poll_at, |deadline| deadline.min(poll_at));
            let event = match self
                .events
                .recv_timeout(wait_until.saturating_duration_since(now))
            {
                Ok(event) => event,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            };
            match event {
                Event::Close | Event::Escape => {
                    trace_card("close_button_or_escape");
                    break;
                }
                Event::Outside if !pending || !replace => {
                    trace_card("close_outside");
                    break;
                }
                Event::Frame(bounds) => {
                    self.frame(bounds)?;
                }
                Event::Copy(text) if !pending && !text.trim().is_empty() => {
                    match selection::copy_result(self.owner, text.trim()) {
                        Ok(()) => self.window.emit_to(LABEL, "card:copied", ())?,
                        Err(error) => log::warn!("复制 AI 结果失败: {error:#}"),
                    }
                }
                Event::Paste(text) if !pending && !text.trim().is_empty() => {
                    if self.paste(text.trim())? {
                        break;
                    }
                }
                Event::Choices(list) if !pending => *self.choices.lock().unwrap() = list,
                Event::Choose(n) => {
                    let text = self
                        .choices
                        .lock()
                        .unwrap()
                        .get(usize::from(n) - 1)
                        .cloned();
                    if let Some(text) = text
                        && self.paste(&text)?
                    {
                        break;
                    }
                }
                Event::Wheel(delta) => self.window.emit_to(LABEL, "card:wheel", delta)?,
                Event::Delta => {
                    let delta = {
                        let mut stream = streaming.lock().unwrap();
                        stream.notified = false;
                        std::mem::take(&mut stream.text)
                    };
                    self.window.emit_to(LABEL, "card:append", delta)?;
                }
                Event::Done(result) => {
                    trace_card(if result.is_ok() { "request_done" } else { "request_failed" });
                    pending = false;
                    match result {
                        Ok(Completion::Silent) => break,
                        Ok(Completion::Card(kind, text, auto_close)) => {
                            self.window.emit_to(
                                LABEL,
                                "card:finish",
                                Finish {
                                    kind,
                                    text,
                                    auto_close,
                                },
                            )?;
                            deadline = close_at(auto_close);
                        }
                        Err(error) => self.window.emit_to(LABEL, "card:fail", error.to_string())?,
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
}

impl Card {
    /// 复制并粘贴到原窗口；没能粘贴时卡片保持打开，提示用户手动粘贴
    fn paste(&self, text: &str) -> Result<bool> {
        let result = match self.target {
            Some(target) => selection::paste_result(self.owner, target, text),
            None => selection::copy_result(self.owner, text).map(|()| false),
        };
        let copied = match result {
            Ok(true) => return Ok(true),
            Ok(false) => true,
            Err(error) => {
                log::warn!("粘贴 AI 结果失败: {error:#}");
                false
            }
        };
        self.window.emit_to(LABEL, "card:paste-failed", copied)?;
        Ok(false)
    }
}

impl Drop for Card {
    fn drop(&mut self) {
        trace_card("destroy");
        self.cancelled.store(true, Ordering::Release);
        if let Some(worker) = &self.worker {
            worker.abort();
        }
        *ACTIVE.lock().unwrap() = None;
        let window = self.window.clone();
        let _ = on_main(self.window.app_handle(), move || {
            window.destroy().map_err(Into::into)
        });
    }
}

fn close_at(milliseconds: u32) -> Option<Instant> {
    (milliseconds != 0).then(|| Instant::now() + Duration::from_millis(u64::from(milliseconds)))
}

#[derive(Default)]
struct StreamBuffer {
    text: String,
    notified: bool,
}

fn placement(
    monitors: &[Monitor],
    selected: Option<(i32, i32, i32, i32)>,
    cursor: (i32, i32),
) -> Result<(Bounds, Monitor)> {
    if let Some((left, top, right, bottom)) = selected {
        let bounds = Bounds {
            left,
            top,
            right,
            bottom,
        };
        if let Some(monitor) = monitors
            .iter()
            .max_by_key(|monitor| bounds.overlap(monitor.bounds.into()))
            && let Some(anchor) = bounds.intersection(monitor.bounds.into())
        {
            return Ok((anchor, *monitor));
        }
    }
    let monitor = near_monitor(monitors, cursor).context(i18n::t("c.card.noMonitor"))?;
    let (x, y) = cursor;
    let h = (10.0 * monitor.css_scale).round() as i32;
    Ok((
        Bounds {
            left: x - 1,
            top: y - h,
            right: x + 1,
            bottom: y + h,
        },
        monitor,
    ))
}

struct Placement {
    anchor: Bounds,
    work: Bounds,
    scale: f64,
    cursor: (i32, i32),
}

impl Placement {
    fn new(
        app: &AppHandle,
        selected: Option<(i32, i32, i32, i32)>,
        cursor: (i32, i32),
    ) -> Result<Self> {
        let monitors = on_main(app, monitors)?;
        let (anchor, monitor) = placement(&monitors, selected, cursor)?;
        Ok(Self {
            anchor,
            work: monitor.work.into(),
            scale: monitor.css_scale,
            cursor,
        })
    }

    fn open<'a>(
        &self,
        kind: Kind,
        title: &'a str,
        text: &'a str,
        estimate: Option<&'a str>,
        auto_close: u32,
    ) -> Open<'a> {
        Open {
            kind,
            title,
            text,
            estimate,
            streaming: estimate.is_some(),
            anchor: self.anchor,
            work: self.work,
            scale: self.scale,
            cursor: self.cursor,
            auto_close,
            choices: false,
            translation: false,
            polish: false,
        }
    }
}

// Interactive cards own keyboard focus: the passive foreground watcher would dismiss them.
fn manual(
    app: &AppHandle, position: Placement, owner: usize, mut mode: Mode,
    config: AiSettings, url: reqwest::Url,
) -> Result<()> {
    mode.replace = false;
    mode.notes = false;
    let polish = config.actions[mode.index].id == gesture_core::ai_presets::POLISH_ID;
    let title = config.actions[mode.index].name.trim();
    let open = Open {
        translation: config.actions[mode.index].id == gesture_core::ai_presets::TRANSLATE_ID,
        polish,
        ..position.open(Kind::Input, title, "", None, 0)
    };
    let (mut card, sender) = Card::create(app, open, owner, 0)?;
    if let Some(session) = ACTIVE.lock().unwrap().as_mut() {
        session.manual_action = Some(config.actions[mode.index].id.clone());
    }
    let config = Arc::new(config);
    while let Ok(event) = card.events.recv() {
        match event {
            Event::Close => break,
            Event::Focus => {
                let _ = card.window.unminimize();
                let _ = card.window.set_focus();
            }
            Event::Pin(pinned) => card.window.set_always_on_top(pinned)?,
            Event::Frame(bounds) => { card.frame(bounds)?; }
            Event::Submit(source, history) if card.worker.is_none() && !source.trim().is_empty() => {
                let config = config.clone();
                let url = url.clone();
                let sender = sender.clone();
                let window = card.window.clone();
                card.worker = Some(tauri::async_runtime::spawn(async move {
                    let result = request(&config, url, mode, &source, &history, |delta| {
                        window.emit_to(LABEL, "card:append", delta)?;
                        Ok(())
                    }).await.and_then(|output| {
                        let (body, notes) = if polish {
                            super::split_notes(&output)
                        } else {
                            (output.as_str(), "")
                        };
                        let result = complete(mode, &source, body, |_| false)?;
                        if !notes.is_empty() {
                            window.emit_to(LABEL, "card:notes", notes)?;
                        }
                        Ok(result)
                    });
                    let _ = sender.send(Event::Done(result));
                }));
            }
            Event::Done(result) => {
                card.worker = None;
                match result {
                    Ok(Completion::Card(kind, text, auto_close)) => card.window.emit_to(
                        LABEL, "card:finish", Finish { kind, text, auto_close },
                    )?,
                    Err(error) => card.window.emit_to(LABEL, "card:fail", error.to_string())?,
                    Ok(Completion::Silent) => break,
                }
            }
            Event::Copy(text) if !text.trim().is_empty() => {
                let event = if selection::copy_result(owner, &text).is_ok() {
                    "card:copied"
                } else { "card:copy-error" };
                card.window.emit_to(LABEL, event, ())?;
            }
            _ => {}
        }
    }
    Ok(())
}

fn confirmed_selection(
    current: impl Fn() -> bool,
    read: impl FnOnce() -> Option<String>,
) -> Result<String> {
    ensure!(current(), gesture_platform::card_input::EmptySelection);
    let text = read();
    ensure!(current(), gesture_platform::card_input::EmptySelection);
    text.filter(|s| !s.trim().is_empty())
        .context(gesture_platform::card_input::EmptySelection)
}

#[test]
fn auto_requires_nonblank_selection_from_same_window() {
    for text in [None, Some("  ")] {
        assert!(confirmed_selection(|| true, || text.map(str::to_owned))
            .unwrap_err().is::<gesture_platform::card_input::EmptySelection>());
    }
    let current = std::cell::Cell::new(true);
    assert!(confirmed_selection(|| current.replace(false), || Some("old".into())).is_err());
    assert_eq!(confirmed_selection(|| true, || Some(" x ".into())).unwrap(), " x ");
}

pub(super) fn run(
    app: &AppHandle,
    mode: Mode,
    config: AiSettings,
    target: Option<selection::Target>,
    cursor: (i32, i32),
    foreground: u64,
    progress: Arc<InProgress>,
) -> Result<()> {
    let _singleton = SINGLE_CARD
        .try_lock()
        .map_err(|_| anyhow::anyhow!(i18n::t("c.card.alreadyOpen")))?;
    let owner = selection::clipboard_owner()?;
    let url = endpoint(&config.base_url).and_then(|url| {
        ensure!(!config.model.trim().is_empty(), i18n::t("c.card.noModel"));
        Ok(url)
    });
    let url = match url {
        Ok(url) => url,
        Err(error) => {
            return show_notice(
                app,
                Placement::new(app, None, cursor)?,
                owner,
                foreground,
                Kind::Error,
                "",
                &error.to_string(),
                0,
            );
        }
    };

    let Some(target) = target else {
        return manual(app, Placement::new(app, None, cursor)?, owner, mode, config, url);
    };
    let (send_anchor, receive_anchor) = mpsc::sync_channel(1);
    let anchor_start = Instant::now();
    let _anchor_worker = thread::Builder::new()
        .name("quick-formater-anchor".into())
        .spawn(move || {
            let selected = selection_anchor();
            if target.is_current() && anchor_start.elapsed() <= Duration::from_millis(200) {
                let _ = send_anchor.send(selected);
            }
        })?;
    let range = mode.replace.then(|| target.writable_range()).flatten();
    let captured = if config.actions[mode.index].input == gesture_core::AiInputMode::Auto {
        confirmed_selection(|| target.is_current(), || selection::selected_text(target))
    } else {
        selection::capture(owner, target)
    };
    let anchor = receive_anchor
        .recv_timeout(Duration::from_millis(200).saturating_sub(anchor_start.elapsed()))
        .ok()
        .flatten()
        .filter(|_| target.is_current());
    let position = Placement::new(app, anchor, cursor)?;
    let source = match captured {
        Ok(text) => text,
        Err(error) if config.actions[mode.index].input == gesture_core::AiInputMode::Auto
            && error.is::<gesture_platform::card_input::EmptySelection>() => {
            return manual(app, position, owner, mode, config, url);
        }
        Err(error) => {
            return show_notice(
                app,
                position,
                owner,
                foreground_token(),
                Kind::Info,
                "",
                &error.to_string(),
                2500,
            );
        }
    };
    let title = config.actions[mode.index].name.trim();
    let open = Open {
        choices: !mode.replace,
        ..position.open(Kind::Result, title, "", Some(&source), 0)
    };
    let (mut card, events) = Card::create(app, open, owner, foreground)?;
    card.target = Some(target);
    let cancelled = card.cancelled.clone();
    let sender = events.clone();
    let streaming = Arc::new(Mutex::new(StreamBuffer::default()));
    let worker_streaming = streaming.clone();
    card.worker = Some(tauri::async_runtime::spawn(async move {
        let result = request(&config, url, mode, &source, &[], |delta| {
            if !mode.replace && !delta.is_empty() {
                let mut stream = worker_streaming.lock().unwrap();
                stream.text.push_str(delta);
                if !stream.notified {
                    stream.notified = events.send(Event::Delta).is_ok();
                }
            }
            Ok(())
        })
        .await;
        let result = match result {
            Ok(output) if !cancelled.load(Ordering::Acquire) => {
                let action_cancelled = cancelled.clone();
                // Clipboard revalidation and paste must finish restoring the snapshot
                // even if the webview closes while the target app processes Cmd/Ctrl+V.
                tauri::async_runtime::spawn_blocking(move || {
                    let _progress = progress;
                    let active = || {
                        !action_cancelled.load(Ordering::Acquire)
                            && range.is_some()
                            && range == target.writable_range()
                    };
                    complete(mode, &source, &output, |text| {
                        active()
                            && selection::replace(owner, target, &source, text, active)
                                .unwrap_or(false)
                    })
                })
                .await
                .context(i18n::t("c.card.processFailed"))
                .and_then(|result| result)
            }
            Ok(_) => return,
            Err(error) => Err(error),
        };
        if !cancelled.load(Ordering::Acquire) {
            let _ = events.send(Event::Done(result));
        }
    }));
    card.observe(sender, mode.replace, true, streaming, 0)
}

#[allow(clippy::too_many_arguments)]
fn show_notice(
    app: &AppHandle,
    position: Placement,
    owner: usize,
    foreground: u64,
    kind: Kind,
    title: &str,
    text: &str,
    auto_close: u32,
) -> Result<()> {
    let (mut card, sender) = Card::create(
        app,
        position.open(kind, title, text, None, auto_close),
        owner,
        foreground,
    )?;
    card.observe(sender, false, false, Arc::default(), auto_close)
}

pub(super) fn show_result(app: &AppHandle, title: &str, text: String, error: bool) -> Result<()> {
    let _singleton = SINGLE_CARD
        .try_lock()
        .map_err(|_| anyhow::anyhow!(i18n::t("c.card.alreadyOpen")))?;
    let position = Placement::new(app, None, gesture_platform::input::cursor_pos())?;
    let kind = if error { Kind::Error } else { Kind::Result };
    show_notice(
        app,
        position,
        selection::clipboard_owner()?,
        foreground_token(),
        kind,
        title,
        &text,
        0,
    )
}
