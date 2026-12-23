use crate::i18n;
use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant};

use crossbeam_channel::{Receiver, RecvTimeoutError};
use gesture_core::{
    Action, Config, FireMode, Gesture, Point, Region, TriggerButton, WheelDir, matcher, recognizer,
};
use gesture_platform::hook::{self, HookEvent};
use gesture_platform::{input, window};
use gesture_platform::diagnostics::{record, Event, Reason};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::overlay;
use crate::state::AppState;

#[derive(Serialize, Clone)]
struct TrailBegin {
    id: u32,
    origin: [i32; 2],
    coordinates_in_screen_points: bool,
    hint_placement: Option<overlay::HintPlacement>,
    color: String,
    width: f32,
    show_trail: bool,
    glow_color: String,
    glow_blur: f32,
    miss_color: String,
    hint_font_size: f32,
    hint_color: String,
    hint_offset_x: i32,
    hint_offset_y: i32,
}

#[derive(Serialize, Clone)]
struct GestureHint {
    name: String,
    font_size: f32,
    color: String,
    offset_x: i32,
    offset_y: i32,
    placement: Option<overlay::HintPlacement>,
}

#[derive(Serialize, Clone)]
struct Recorded {
    trigger: Option<TriggerButton>,
    region: Option<Region>,
    wheel: Vec<WheelDir>,
    left_click: bool,
    points: Vec<Point>,
    times: Vec<f32>,
    raw: Vec<[i32; 2]>,
}

/// 录制过程中实时回传给设置窗口
#[derive(Serialize, Clone)]
struct Live {
    trigger: Option<TriggerButton>,
    region: Option<Region>,
    wheel: Vec<WheelDir>,
    left_click: bool,
    points: Vec<[i32; 2]>,
}

#[derive(Serialize, Clone)]
struct PickInfo {
    exe: String,
    path: String,
    title: String,
    icon: String,
}

impl From<window::WindowInfo> for PickInfo {
    fn from(w: window::WindowInfo) -> Self {
        PickInfo {
            exe: w.exe,
            path: w.path,
            title: w.title,
            icon: w.icon,
        }
    }
}

#[derive(Serialize, Clone)]
struct Fired {
    profile_id: String,
    gesture_id: String,
    name: String,
    score: f32,
    exe: String,
}

struct Hit {
    profile_id: String,
    gesture_id: String,
    name: String,
    score: f32,
    fire_mode: FireMode,
    action: Action,
}

struct Session {
    button: Option<TriggerButton>,
    region: Option<Region>,
    wheel: Vec<WheelDir>,
    left_click: bool,
    exe: String,
    start: (i32, i32),
    raw: Vec<(i32, i32)>,
    live: LiveMatch,
    fired: bool,
    shown_name: Option<String>,
    /// 关闭轨迹显示时不往 overlay 推点
    show_trail: bool,
}

/// 两次向 overlay 推送轨迹点的最小间隔。
/// 鼠标回报率可达 1000Hz，每个点单独 emit 就是一次 WebView2 ExecuteScript；
/// overlay 每帧才重画一次，按 ~250Hz 批量推送观感不变
const TRAIL_FLUSH: Duration = Duration::from_millis(4);
const MATCH_HINT_INTERVAL: Duration = Duration::from_millis(25);

#[derive(Default)]
struct LiveMatch {
    // Config revision and whether the current input can trigger immediately.
    immediate: Option<(u64, bool)>,
    last_move_check: Option<Instant>,
    stroke: recognizer::LiveStroke,
    processed: usize,
}

impl LiveMatch {
    fn check_move(&mut self, now: Instant, immediate: bool, show_hint: bool) -> bool {
        if immediate
            || (show_hint
                && self
                    .last_move_check
                    .is_none_or(|last| now - last >= MATCH_HINT_INTERVAL))
        {
            self.last_move_check = Some(now);
            true
        } else {
            false
        }
    }

    fn normalize(&mut self, raw: &[(i32, i32)]) -> Option<Option<Vec<Point>>> {
        if raw.is_empty() {
            return Some(None);
        }
        for &(x, y) in &raw[self.processed..] {
            self.stroke.push([x as f32, y as f32]);
        }
        self.processed = raw.len();
        self.stroke.normalize().map(Some)
    }
}

fn move_checkpoint(count: usize) -> bool {
    count >= 6 && count % 3 == 0
}

/// 鼠标停在配置了停留手势的边角，到点执行一次
struct Hover {
    region: Region,
    exe: String,
    dwell_at: Instant,
}

/// 待推送给 overlay 的轨迹点。距上次推送已超过 TRAIL_FLUSH 时立即发出（低速移动零额外延迟），
/// 否则攒着等到点或下一个事件到来再一起发
struct TrailBuf {
    id: u32,
    sent: usize,
    pts: Vec<[i32; 2]>,
    last: Instant,
}

impl TrailBuf {
    fn push(&mut self, app: &AppHandle, p: (i32, i32)) {
        self.pts.push([p.0, p.1]);
        if self.last.elapsed() >= TRAIL_FLUSH {
            self.flush(app);
        }
    }

    fn flush(&mut self, app: &AppHandle) {
        if self.pts.is_empty() {
            return;
        }
        if overlay::emit(app, "trail:points", &self.pts) {
            self.sent += self.pts.len();
        }
        self.pts.clear();
        self.last = Instant::now();
    }

    fn finish(&mut self, id: u32, reason: Reason, s: Option<&Session>, times: &[u32]) {
        let same = id == self.id;
        let moves = s
            .filter(|_| same)
            .map_or(0, |s| s.raw.len().saturating_sub(1));
        record(Event::End {
            id,
            reason,
            points: (!times.is_empty()).then_some(times.len()),
            moves,
            sent: if same { self.sent } else { 0 },
            ms: times
                .last()
                .zip(times.first())
                .map(|(end, start)| end.wrapping_sub(*start)),
        });
        self.id = 0;
        self.sent = 0;
    }

    /// 有积压时，最迟何时必须发出
    fn deadline(&self) -> Option<Instant> {
        (!self.pts.is_empty()).then(|| self.last + TRAIL_FLUSH)
    }
}

pub fn spawn(app: AppHandle, rx: Receiver<HookEvent>) {
    std::thread::Builder::new()
        .name("gesture-engine".into())
        .spawn(move || run(app, rx))
        .expect("spawn gesture-engine thread");
}

fn run(app: AppHandle, rx: Receiver<HookEvent>) {
    let mut session: Option<Session> = None;
    let mut trail = TrailBuf {
        id: 0,
        sent: 0,
        pts: Vec::new(),
        last: Instant::now(),
    };
    let mut hover: Option<Hover> = None;
    let mut last_miss: Option<(Instant, String)> = None;
    loop {
        let deadline = match (trail.deadline(), hover.as_ref().map(|h| h.dwell_at)) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        let ev = match deadline {
            Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                Ok(ev) => ev,
                Err(RecvTimeoutError::Timeout) => {
                    if trail.deadline().is_some_and(|t| t <= Instant::now()) {
                        trail.flush(&app);
                    }
                    if hover.as_ref().is_some_and(|h| h.dwell_at <= Instant::now()) {
                        // 停留一次只触发一次，离开边角再回来才会重新计时
                        fire_dwell(&app, hover.take().unwrap());
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            },
            None => match rx.recv() {
                Ok(ev) => ev,
                Err(_) => break,
            },
        };
        // 其它事件（命中提示、结束等）必须排在已画出的点之后到达 overlay
        if !matches!(ev, HookEvent::Move { .. }) {
            trail.flush(&app);
        }
        match ev {
            HookEvent::PointerActivity => overlay::pointer_activity(&app),
            HookEvent::PassThroughClick { button } => input::click(button),
            HookEvent::PassThroughPress { button } => input::press(button),
            HookEvent::EdgeHover { region } => {
                hover = region.and_then(|r| enter_edge(&app, r));
            }
            HookEvent::EdgeClick {
                button,
                region,
                point,
            } => {
                if recording(&app) {
                    finish_recording(&app, Some(button), Some(region), &[], &[], vec![], false);
                    continue;
                }
                let exe = window::foreground_exe();
                let hit = lookup(&app, &exe, Some(button), Some(region), &[], false, &[]);
                match hit {
                    Some(hit) => fire(&app, &exe, hit, Some(point)),
                    None => input::click(button),
                }
            }
            HookEvent::Picked(info) => {
                let _ = app.emit("pick:result", info.map(PickInfo::from));
            }
            HookEvent::PickHover(info) => {
                let _ = app.emit("pick:hover", info.map(PickInfo::from));
            }
            HookEvent::Start {
                id,
                button,
                region,
                point,
            } => {
                if trail.id != 0 {
                    trail.finish(trail.id, Reason::Replaced, session.as_ref(), &[]);
                }
                trail.id = id;
                trail.sent = 0;
                log::debug!("手势开始 {button:?} {region:?} @ {point:?}");
                let wheel = session.take().map(|s| s.wheel).unwrap_or_default();
                session = Some(Session {
                    button,
                    region,
                    wheel,
                    left_click: false,
                    exe: window::foreground_exe(),
                    start: point,
                    raw: vec![point],
                    live: LiveMatch::default(),
                    fired: false,
                    shown_name: None,
                    show_trail: begin_trail(&app, point, id),
                });
                let started = session.as_ref().unwrap();
                record(Event::Begin { id, visible: started.show_trail });
                emit_live(&app, started);
            }
            HookEvent::Wheel { dir, region, point } => {
                let s = session.get_or_insert_with(|| Session {
                    button: None,
                    region,
                    wheel: vec![],
                    left_click: false,
                    exe: window::foreground_exe(),
                    start: point,
                    raw: vec![],
                    live: LiveMatch::default(),
                    fired: false,
                    shown_name: None,
                    show_trail: false, // 纯滚轮手势没有轨迹
                });
                s.wheel.push(dir);
                s.live.immediate = None;
                emit_live(&app, s);
                if !recording(&app) && !s.fired {
                    on_wheel_partial(&app, s);
                }
            }
            HookEvent::Move { point } => {
                let Some(s) = session.as_mut() else { continue };
                s.raw.push(point);
                if s.show_trail {
                    trail.push(&app, point);
                }
                if recording(&app) {
                    // 只有设置窗口的录制面板关心，不必广播给 overlay
                    let _ = app.emit_to("main", "gesture:live-point", [point.0, point.1]);
                } else if !s.fired && move_checkpoint(s.raw.len()) {
                    on_partial(&app, s, true);
                }
            }
            HookEvent::LeftClick { point } => {
                let Some(s) = session.as_mut() else { continue };
                s.left_click = true;
                s.live.immediate = None;
                s.raw.push(point);
                if s.show_trail {
                    trail.push(&app, point);
                    trail.flush(&app);
                }
                emit_live(&app, s);
                if !recording(&app) && !s.fired {
                    on_partial(&app, s, false);
                }
            }
            HookEvent::End {
                id,
                button,
                region,
                points,
                times,
                wheel,
                left_click,
            } => {
                let s = session.take();
                if trail.id != 0 && trail.id != id {
                    trail.finish(trail.id, Reason::Replaced, s.as_ref(), &[]);
                }
                if id != 0 {
                    trail.finish(id, Reason::Release, s.as_ref(), &times);
                }
                if recording(&app) {
                    overlay::emit(&app, "trail:end", ());
                    finish_recording(&app, button, region, &points, &times, wheel, left_click);
                    continue;
                }
                if s.as_ref().is_some_and(|s| s.fired) {
                    overlay::emit(&app, "trail:end", ());
                    continue;
                }
                let exe = s
                    .as_ref()
                    .map(|s| s.exe.clone())
                    .unwrap_or_else(window::foreground_exe);
                match lookup(&app, &exe, button, region, &wheel, left_click, &points) {
                    Some(hit) => {
                        record(Event::Matched { id });
                        let show_hint = s
                            .as_ref()
                            .is_none_or(|s| s.shown_name.as_deref() != Some(hit.name.as_str()));
                        let point = s
                            .as_ref()
                            .map(|s| s.start)
                            .or_else(|| points.first().copied());
                        fire(
                            &app,
                            &exe,
                            hit,
                            show_hint.then(|| point.unwrap_or_else(input::cursor_pos)),
                        )
                    }
                    None => {
                        record(Event::Missed { id });
                        let start = s
                            .as_ref()
                            .map(|s| s.start)
                            .or_else(|| points.first().copied());
                        let miss = Miss {
                            button,
                            region,
                            wheel: &wheel,
                            left_click,
                            raw: &points,
                            start,
                        };
                        on_miss(&app, &exe, miss, &mut last_miss);
                    }
                }
                overlay::emit(&app, "trail:end", ());
            }
            HookEvent::Cancel => {
                trail.finish(trail.id, Reason::Interrupted, session.as_ref(), &[]);
                let s = session.take();
                overlay::emit(&app, "trail:end", ());
                if s.is_none_or(|s| s.button.is_some()) {
                    stop_recording(&app);
                }
            }
            HookEvent::StrokeLimit { timeout } => {
                let reason = if timeout { Reason::Timeout } else { Reason::PointLimit };
                trail.finish(trail.id, reason, session.as_ref(), &[]);
                let message = i18n::t("a.engine.tooBored");
                session = None;
                overlay::emit(&app, "trail:end", ());
                if recording(&app) {
                    stop_recording(&app);
                    let _ = app.emit("gesture:record-failed", message);
                } else {
                    toast(&app, message);
                }
            }
        }
    }
}

/// 返回本次手势是否显示轨迹
fn begin_trail(app: &AppHandle, point: (i32, i32), id: u32) -> bool {
    let state = app.state::<AppState>();
    let mut style = {
        let cfg = state.config.read().unwrap();
        if cfg.settings.quiet_mode {
            return false;
        }
        TrailBegin {
            id,
            origin: [0, 0],
            coordinates_in_screen_points: cfg!(target_os = "macos"),
            hint_placement: None,
            color: cfg.settings.trail_color.clone(),
            width: cfg.settings.trail_width,
            show_trail: cfg.settings.show_trail,
            glow_color: cfg.settings.glow_color.clone(),
            glow_blur: cfg.settings.glow_blur,
            miss_color: cfg.settings.miss_color.clone(),
            hint_font_size: cfg.settings.gesture_hint_font_size,
            hint_color: cfg.settings.gesture_hint_color.clone(),
            hint_offset_x: cfg.settings.gesture_hint_offset_x,
            hint_offset_y: cfg.settings.gesture_hint_offset_y,
        }
    };
    (style.origin, style.hint_placement) = overlay::gesture_geometry(app, point);
    let show_trail = style.show_trail;
    overlay::emit(app, "trail:begin", style);
    show_trail
}

fn show_match_hint(app: &AppHandle) -> bool {
    !app.state::<AppState>()
        .config
        .read()
        .unwrap()
        .settings
        .quiet_mode
}

fn emit_live(app: &AppHandle, s: &Session) {
    if !recording(app) {
        return;
    }
    let _ = app.emit(
        "gesture:live",
        Live {
            trigger: s.button,
            region: s.region,
            wheel: s.wheel.clone(),
            left_click: s.left_click,
            points: s.raw.iter().map(|p| [p.0, p.1]).collect(),
        },
    );
}

fn recording(app: &AppHandle) -> bool {
    app.state::<AppState>().recording.load(Relaxed)
}

fn stop_recording(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.recording.swap(false, Relaxed) {
        state.push_to_hook();
    }
}

fn finish_recording(
    app: &AppHandle,
    button: Option<TriggerButton>,
    region: Option<Region>,
    points: &[(i32, i32)],
    times: &[u32],
    wheel: Vec<WheelDir>,
    left_click: bool,
) {
    stop_recording(app);
    // 按键手势只在边角单击时带区域，录制的轨迹 / 滚轮不限边角
    let edge_click = button.is_some() && region.is_some() && points.is_empty() && wheel.is_empty();
    let region = if button.is_some() && !edge_click {
        None
    } else {
        region
    };
    let raw: Vec<[i32; 2]> = points.iter().map(|p| [p.0, p.1]).collect();
    let pts = to_points(points);
    let stroke = if pts.is_empty() {
        Some((vec![], vec![]))
    } else {
        recognizer::normalize(&pts).map(|norm| {
            let times = recognizer::timeline(&pts, times);
            (norm, times)
        })
    };
    match stroke {
        Some((norm, times)) if !norm.is_empty() || !wheel.is_empty() || edge_click => {
            let _ = app.emit(
                "gesture:recorded",
                Recorded {
                    trigger: button,
                    region,
                    wheel,
                    left_click,
                    points: norm,
                    times,
                    raw,
                },
            );
        }
        _ => {
            let _ = app.emit("gesture:record-failed", i18n::t("a.engine.strokeTooShort"));
        }
    }
}

/// 画的过程中实时提示命中的手势名；Immediate 模式直接执行
fn on_partial(app: &AppHandle, s: &mut Session, movement: bool) {
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    let show_hint = !cfg.settings.quiet_mode;
    let input = to_input(s.button, s.region, &s.wheel, s.left_click, None);
    if movement {
        let revision = state.config_revision();
        let immediate = match s.live.immediate {
            Some((cached, value)) if cached == revision => value,
            _ => {
                let value = has_immediate_stroke(&cfg, &s.exe, input);
                s.live.immediate = Some((revision, value));
                value
            }
        };
        if !s.live.check_move(Instant::now(), immediate, show_hint) {
            return;
        }
    }
    let hit = s.live.normalize(&s.raw).and_then(|norm| {
        lookup_input(
            &cfg,
            &s.exe,
            matcher::Input {
                stroke: norm.as_deref(),
                ..input
            },
        )
    });
    drop(cfg);
    let name = hit.as_ref().map(|h| h.name.clone());
    if name != s.shown_name {
        s.shown_name = name.clone();
        if show_hint {
            overlay::emit(app, "trail:match", name);
        }
    }
    if let Some(hit) = hit
        && hit.fire_mode == FireMode::Immediate
    {
        record(Event::Immediate);
        s.fired = true;
        let exe = s.exe.clone();
        fire(app, &exe, hit, None);
    }
}

/// 滚轮手势的 Immediate 模式：攒到一格就立刻执行，不等滚轮停
fn on_wheel_partial(app: &AppHandle, s: &mut Session) {
    let Some(norm) = s.live.normalize(&s.raw) else {
        return;
    };
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    let hit = lookup_input(
        &cfg,
        &s.exe,
        to_input(s.button, s.region, &s.wheel, s.left_click, norm.as_deref()),
    );
    drop(cfg);
    let Some(hit) = hit else {
        return;
    };
    if hit.fire_mode != FireMode::Immediate {
        return;
    }
    s.fired = true;
    s.shown_name = Some(hit.name.clone());
    let exe = s.exe.clone();
    fire(app, &exe, hit, Some(s.start));
}

fn to_input<'a>(
    button: Option<TriggerButton>,
    region: Option<Region>,
    wheel: &'a [WheelDir],
    left_click: bool,
    norm: Option<&'a [Point]>,
) -> matcher::Input<'a> {
    matcher::Input {
        button,
        region,
        wheel,
        left_click,
        dwell: false,
        stroke: norm,
    }
}

/// 鼠标进入边角：有停留手势才开始计时；全屏、暂停、直通程序、录制时不触发
fn enter_edge(app: &AppHandle, region: Region) -> Option<Hover> {
    if recording(app) || !hook::is_enabled() || window::foreground_fullscreen() {
        return None;
    }
    let exe = window::foreground_exe();
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    if cfg.is_passthrough(&exe) {
        return None;
    }
    let ms = dwell_gesture(&cfg, &exe, region)?.gesture.dwell_ms;
    Some(Hover {
        region,
        exe,
        dwell_at: Instant::now() + Duration::from_millis(ms as u64),
    })
}

fn dwell_gesture<'a>(
    cfg: &'a gesture_core::Config,
    exe: &str,
    region: Region,
) -> Option<matcher::Matched<'a>> {
    let input = matcher::Input {
        button: None,
        region: Some(region),
        wheel: &[],
        left_click: false,
        dwell: true,
        stroke: None,
    };
    matcher::best(cfg, exe, input)
}

fn fire_dwell(app: &AppHandle, h: Hover) {
    if !hook::is_enabled() || gesture_platform::pause::held() {
        return;
    }
    let hit = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        dwell_gesture(&cfg, &h.exe, h.region).map(|m| Hit {
            profile_id: m.profile_id.to_string(),
            gesture_id: m.gesture.id.clone(),
            name: m.gesture.name.clone(),
            score: m.score,
            fire_mode: FireMode::Immediate,
            action: m.gesture.action.clone(),
        })
    };
    if let Some(hit) = hit {
        fire(app, &h.exe, hit, Some(input::cursor_pos()));
    }
}

/// 有轨迹但归一化失败（太短）返回 None
fn norm_of(raw: &[(i32, i32)]) -> Option<Option<Vec<Point>>> {
    if raw.is_empty() {
        return Some(None);
    }
    recognizer::normalize(&to_points(raw)).map(Some)
}

fn lookup(
    app: &AppHandle,
    exe: &str,
    button: Option<TriggerButton>,
    region: Option<Region>,
    wheel: &[WheelDir],
    left_click: bool,
    raw: &[(i32, i32)],
) -> Option<Hit> {
    let norm = norm_of(raw)?;
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    lookup_input(
        &cfg,
        exe,
        to_input(button, region, wheel, left_click, norm.as_deref()),
    )
}

fn must_release(cfg: &Config, exe: &str, input: matcher::Input<'_>) -> bool {
    // 右键组合存在时保留追加左键的机会，统一在右键松开时执行。
    input.left_click || matcher::requires_release(cfg, exe, input.button)
}

fn allows_immediate(gesture: &Gesture) -> bool {
    gesture.fire_mode == FireMode::Immediate
        && !gesture.action.is_ai()
        && !matches!(
            gesture.action,
            Action::Screenshot | Action::Pin | Action::RecordRegion
        )
}

fn has_immediate_stroke(cfg: &Config, exe: &str, input: matcher::Input<'_>) -> bool {
    !must_release(cfg, exe, input)
        && matcher::has_stroke_candidate(cfg, exe, input, allows_immediate)
}

fn lookup_input(cfg: &Config, exe: &str, input: matcher::Input<'_>) -> Option<Hit> {
    let m = matcher::best(cfg, exe, input)?;
    Some(Hit {
        profile_id: m.profile_id.to_string(),
        gesture_id: m.gesture.id.clone(),
        name: m.gesture.name.clone(),
        score: m.score,
        fire_mode: if allows_immediate(m.gesture) && !must_release(cfg, exe, input) {
            FireMode::Immediate
        } else {
            FireMode::OnRelease
        },
        action: m.gesture.action.clone(),
    })
}

/// 相似度比识别阈值低这么多以内，才说"最接近某某"，差太远说了反而误导
const NEAR_MARGIN: f32 = 0.12;
/// 熟练用户在这段时间内连续两次没画出同一个手势，第二次给文字提示
const STREAK_WINDOW: Duration = Duration::from_secs(10);

struct Miss<'a> {
    button: Option<TriggerButton>,
    region: Option<Region>,
    wheel: &'a [WheelDir],
    left_click: bool,
    raw: &'a [(i32, i32)],
    start: Option<(i32, i32)>,
}

#[derive(Serialize, Clone)]
struct Missed {
    text: String,
    exe: String,
}

/// 画了轨迹但没命中。上手期、验证期或连续失败时说明原因，其余时候只在提示条位置简短地说"未识别"
fn on_miss(app: &AppHandle, exe: &str, miss: Miss<'_>, last_miss: &mut Option<(Instant, String)>) {
    // 纯滚轮、太短的轨迹不提示
    let Some(Some(norm)) = norm_of(miss.raw) else {
        return;
    };
    let placement = miss.start.and_then(|p| overlay::gesture_geometry(app, p).1);
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    let input = to_input(
        miss.button,
        miss.region,
        miss.wheel,
        miss.left_click,
        Some(&norm),
    );
    let nearest = matcher::best_above(&cfg, exe, input, 0.0);
    let candidate = nearest.as_ref().map_or("-".into(), |m| {
        format!("{} ({:.3})", m.gesture.name, m.score)
    });
    crate::help_agent::record(
        exe,
        format!(
            "unmatched: {:?} {:?} {:?}, samples={}, nearest={candidate}",
            miss.button,
            miss.region,
            miss.wheel,
            miss.raw.len()
        ),
    );
    log::debug!("手势结束未命中 @ {exe} 最接近: {candidate}");

    let elsewhere = matcher::best_elsewhere(&cfg, exe, input);
    let close = nearest.filter(|m| m.score >= cfg.settings.match_threshold - NEAR_MARGIN);
    let text = if let Some(m) = &elsewhere {
        let app_name = cfg
            .profiles
            .iter()
            .find(|p| p.id == m.profile_id)
            .map_or(m.profile_id, |p| p.name.as_str());
        i18n::t_with(
            "a.engine.missElsewhere",
            &[("name", &m.gesture.name), ("app", app_name)],
        )
    } else if let Some(m) = &close {
        i18n::t_with("a.engine.missNearest", &[("name", &m.gesture.name)])
    } else {
        i18n::t("a.engine.miss").to_string()
    };

    let now = Instant::now();
    let key = elsewhere.or(close).map(|m| m.gesture.id.clone());
    let streak = key.is_some()
        && last_miss
            .as_ref()
            .is_some_and(|(at, k)| now - *at <= STREAK_WINDOW && Some(k) == key.as_ref());
    *last_miss = key.map(|k| (now, k));

    let verifying = state.verifying();
    let verbose = streak || state.learning();
    let silent = cfg.settings.quiet_mode && !verifying;
    // 熟练用户只在提示条位置看到一个淡淡的"未识别"，不说原因
    let shown = if verbose {
        text.clone()
    } else {
        i18n::t("a.engine.miss").to_string()
    };
    let hint = MissHint {
        hint: hint_of(&cfg, shown, placement),
        brief: !verbose,
    };
    drop(cfg);

    let _ = app.emit_to(
        "main",
        "gesture:missed",
        Missed {
            text,
            exe: exe.to_string(),
        },
    );
    if !silent {
        overlay::emit(app, "trail:miss", hint);
    }
}

#[derive(Serialize, Clone)]
struct MissHint {
    #[serde(flatten)]
    hint: GestureHint,
    /// 熟练用户的简短提示：更淡、更小、停留更短
    brief: bool,
}

fn hint_of(cfg: &Config, name: String, placement: Option<overlay::HintPlacement>) -> GestureHint {
    GestureHint {
        name,
        font_size: cfg.settings.gesture_hint_font_size,
        color: cfg.settings.gesture_hint_color.clone(),
        offset_x: cfg.settings.gesture_hint_offset_x,
        offset_y: cfg.settings.gesture_hint_offset_y,
        placement,
    }
}

fn fire(app: &AppHandle, exe: &str, hit: Hit, hint_at: Option<(i32, i32)>) {
    log::info!("命中手势 {} (score {:.3}) @ {}", hit.name, hit.score, exe);
    crate::help_agent::record(
        exe,
        format!("matched: {} (score {:.3})", hit.name, hit.score),
    );
    let state = app.state::<AppState>();
    state.count_fire();
    let verifying = state.verifying();
    if let Some(point) = hint_at
        && show_match_hint(app)
        && !verifying
    {
        let (_, placement) = overlay::gesture_geometry(app, point);
        let cfg = state.config.read().unwrap();
        overlay::emit(
            app,
            "gesture:hint-show",
            hint_of(&cfg, hit.name.clone(), placement),
        );
    }
    overlay::emit(app, "gesture:execute", &hit.name);
    // 验证期：不管有没有显示过名称，都在执行后明确告诉用户"这一笔成功了"
    if verifying {
        let point = hint_at.unwrap_or_else(input::cursor_pos);
        let (_, placement) = overlay::gesture_geometry(app, point);
        let cfg = state.config.read().unwrap();
        let hint = hint_of(
            &cfg,
            i18n::t_with("a.engine.verifyHit", &[("name", &hit.name)]),
            placement,
        );
        drop(cfg);
        overlay::emit(app, "gesture:toast", hint);
    }
    let _ = app.emit(
        "gesture:fired",
        Fired {
            profile_id: hit.profile_id,
            gesture_id: hit.gesture_id.clone(),
            name: hit.name,
            score: hit.score,
            exe: exe.to_string(),
        },
    );
    crate::action::spawn(app.clone(), hit.action, hit.gesture_id);
}

/// 在桌面 overlay 上弹一条短提示，样式沿用手势提示的字体/颜色/偏移
pub fn toast(app: &AppHandle, text: &str) {
    let state = app.state::<AppState>();
    let cfg = state.config.read().unwrap();
    overlay::emit(app, "gesture:toast", hint_of(&cfg, text.to_string(), None));
}

fn to_points(raw: &[(i32, i32)]) -> Vec<Point> {
    raw.iter().map(|p| [p.0 as f32, p.1 as f32]).collect()
}

/// 配置文件热加载轮询
pub fn spawn_config_watcher(app: AppHandle) {
    std::thread::Builder::new()
        .name("config-watcher".into())
        .spawn(move || {
            loop {
                std::thread::sleep(std::time::Duration::from_millis(1000));
                let state = app.state::<AppState>();
                match state.reload_if_changed() {
                    Ok(true) => {
                        log::info!("检测到配置变更，已重新加载");
                        overlay::sync_mode(&app);
                        let _ = app.emit("config:changed", ());
                    }
                    Ok(false) => {}
                    Err(e) => log::warn!("重新加载配置失败: {e:#}"),
                }
            }
        })
        .expect("spawn config-watcher thread");
}

pub fn start(app: &AppHandle) {
    let (tx, rx) = crossbeam_channel::bounded(1024);
    hook::start(tx);
    spawn(app.clone(), rx);
    spawn_config_watcher(app.clone());
}

#[cfg(test)]
mod tests {
    use super::*;
    use gesture_core::Profile;

    fn gesture(id: &str, mode: FireMode, stroke: &[Point]) -> Gesture {
        Gesture {
            id: id.into(),
            name: id.into(),
            enabled: true,
            deletable: true,
            trigger: Some(TriggerButton::Right),
            region: None,
            wheel: vec![],
            left_click: false,
            dwell_ms: 0,
            fire_mode: mode,
            points: stroke.to_vec(),
            times: vec![],
            action: Action::None,
            hotkey: vec![],
        }
    }

    fn profile(exe: &str, gestures: Vec<Gesture>) -> Profile {
        Profile {
            id: exe.into(),
            name: exe.into(),
            exe: exe.into(),
            gestures,
            passthrough: false,
        }
    }

    #[test]
    fn movement_limits_hints_and_preserves_every_immediate_checkpoint() {
        let start = Instant::now();
        let mut invisible = LiveMatch::default();
        let mut hint = LiveMatch::default();
        let mut immediate = LiveMatch::default();
        let mut hints = vec![];
        let mut checks = vec![];
        for count in (1..=90).filter(|&n| move_checkpoint(n)) {
            let now = start + Duration::from_millis(count as u64);
            assert!(!invisible.check_move(now, false, false));
            if hint.check_move(now, false, true) {
                hints.push(count);
            }
            if immediate.check_move(now, true, false) {
                checks.push(count);
            }
        }
        assert_eq!(checks, (6..=90).step_by(3).collect::<Vec<_>>());
        assert_eq!(hints, [6, 33, 60, 87]);
        assert!(hint.check_move(start + Duration::from_millis(90), true, true));
    }

    #[test]
    fn cached_stroke_preserves_first_immediate_hit_and_full_release_winner() {
        let mut raw: Vec<(i32, i32)> = (0..130).map(|x| (x * 5, 0)).collect();
        raw.extend((1..180).map(|y| (645, y * 5)));
        let short = norm_of(&raw[..30]).unwrap().unwrap();
        let long = norm_of(&raw).unwrap().unwrap();
        let global = gesture("short", FireMode::Immediate, &short);
        let release = gesture("long", FireMode::OnRelease, &long);
        let cfg = Config {
            profiles: vec![profile("", vec![global, release])],
            ..Config::default()
        };
        let mut live = LiveMatch::default();
        let mut first = None;
        for count in (1..=raw.len()).filter(|&n| move_checkpoint(n)) {
            let legacy = norm_of(&raw[..count]).flatten().unwrap();
            let current = live.normalize(&raw[..count]).flatten().unwrap();
            let hit_for = |stroke: &[Point]| {
                let input = to_input(Some(TriggerButton::Right), None, &[], false, Some(stroke));
                lookup_input(&cfg, "x.exe", input).map(|hit| (hit.gesture_id, hit.fire_mode))
            };
            let current = hit_for(&current);
            assert_eq!(current, hit_for(&legacy), "prefix {count}");
            if first.is_none() && current.is_some_and(|(_, mode)| mode == FireMode::Immediate) {
                first = Some(count);
            }
        }
        assert_eq!(first, Some(6));
        let input = to_input(Some(TriggerButton::Right), None, &[], false, Some(&long));
        assert_eq!(
            lookup_input(&cfg, "x.exe", input).unwrap().gesture_id,
            "long"
        );
    }

    #[test]
    fn immediate_gate_keeps_release_winners_and_respects_combinations() {
        let stroke = recognizer::normalize(&[[0.0, 0.0], [90.0, 0.0]]).unwrap();
        let global = gesture("global", FireMode::Immediate, &stroke);
        let app = gesture("app", FireMode::OnRelease, &stroke);
        let mut cfg = Config {
            profiles: vec![profile("", vec![global]), profile("foo.exe", vec![app])],
            ..Config::default()
        };
        let input = to_input(Some(TriggerButton::Right), None, &[], false, Some(&stroke));
        assert!(has_immediate_stroke(&cfg, "FOO.EXE", input));
        let hit = lookup_input(&cfg, "FOO.EXE", input).unwrap();
        assert_eq!(
            (hit.gesture_id.as_str(), hit.fire_mode),
            ("app", FireMode::OnRelease)
        );

        cfg.profiles[1].gestures[0].left_click = true;
        assert!(!has_immediate_stroke(&cfg, "foo.exe", input));
        let hit = lookup_input(&cfg, "foo.exe", input).unwrap();
        assert_eq!(
            (hit.gesture_id.as_str(), hit.fire_mode),
            ("global", FireMode::OnRelease)
        );
        assert_eq!(
            lookup_input(&cfg, "bar.exe", input).unwrap().fire_mode,
            FireMode::Immediate
        );

        cfg.profiles[0].gestures[0].wheel = vec![WheelDir::Up];
        assert!(!has_immediate_stroke(&cfg, "bar.exe", input));
        let wheel = to_input(
            Some(TriggerButton::Right),
            None,
            &[WheelDir::Up],
            false,
            Some(&stroke),
        );
        assert!(has_immediate_stroke(&cfg, "bar.exe", wheel));

        cfg.profiles[0].gestures[0].action = Action::Screenshot;
        assert!(!has_immediate_stroke(&cfg, "bar.exe", wheel));
        assert_eq!(
            lookup_input(&cfg, "bar.exe", wheel).unwrap().fire_mode,
            FireMode::OnRelease
        );
    }
}
