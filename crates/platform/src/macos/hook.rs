//! 全局鼠标钩子：Quartz CGEventTap（会话级、默认/可过滤）。参照 windows/hook.rs，状态机一致。
//!
//! 约定（与 input 模块共享）：
//! - 坐标：全局显示坐标，原点在主屏左上、单位是「点」(point)，不是物理像素。
//!   应用收到的所有 `(i32, i32)` 坐标在 macOS 上都是点坐标（与覆盖层一致）。
//! - 自合成事件放行：我们自己发的事件必须把 `kCGEventSourceUserData`（CGEventField 42）
//!   设为 [`MAGIC`]，钩子遇到就原样放行（对应 Windows 的 dwExtraInfo == MAGIC）。
//!   input::click / input::press 发事件时必须：
//!   `CGEvent::set_integer_value_field(Some(&ev), CGEventField::EventSourceUserData, MAGIC as i64)`。
//! - 滚轮：统一折算成 Windows 的 WHEEL_DELTA(120) 刻度；方向跟随系统「自然滚动」设置。
//! - 时间戳：自进程启动起的毫秒数（u32，回绕安全）。

use std::cell::RefCell;
use std::ffi::c_void;
use std::ptr::{NonNull, null_mut};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicPtr, AtomicU8, AtomicU32, AtomicIsize, Ordering::Relaxed};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crossbeam_channel::Sender;
use gesture_core::{Region, TriggerButton, WheelDir};
use objc2_core_foundation::{
    CFAbsoluteTimeGetCurrent, CFMachPort, CFRunLoop, CFRunLoopTimer, kCFRunLoopCommonModes,
};
use objc2_core_graphics::{
    CGDisplayBounds, CGEvent, CGEventField, CGEventTapLocation, CGEventTapOptions,
    CGEventTapPlacement, CGEventTapProxy, CGEventType, CGGetActiveDisplayList,
};

/// 打在 kCGEventSourceUserData 上，用来识别并放行我们自己合成的输入
pub const MAGIC: usize = 0x4E47_5354;

/// 贴边判定厚度（点）：鼠标被屏幕边缘挡住时坐标正好落在最外一两个点
const EDGE_SIZE: i32 = 3;
/// 角落沿两条边各延伸的长度（点），贴着边滑进这段就算角
const CORNER_SIZE: i32 = 32;
/// 显示器矩形缓存有效期：鼠标移动频率很高，不必每次都查询显示器
const MONITOR_CACHE_MS: u64 = 1000;
/// 无按键手势：滚轮停这么久就算一次手势结束
const IDLE_MS: u64 = 400;
/// 会话进行中的空闲检测步长
const IDLE_TICK_MS: u64 = 50;
/// 一格滚轮折算的 delta（与 Windows 的 WHEEL_DELTA 对齐）
const WHEEL_DELTA: i32 = 120;
/// 连续滚动（触控板 / Magic Mouse）累计多少像素算一格
const PIXELS_PER_NOTCH: f64 = 40.0;
const MAX_STROKE_POINTS: usize = 8192;
const MAX_STROKE_MS: u32 = 20_000;
/// 创建事件监听失败（通常是没有辅助功能权限）后的重试间隔
const RETRY_MS: u64 = 2000;
/// kCGEventSourceUserData
const USER_DATA: CGEventField = CGEventField::EventSourceUserData;

pub use crate::types::HookEvent;

static TX: OnceLock<Sender<HookEvent>> = OnceLock::new();
static START: OnceLock<Instant> = OnceLock::new();
static TRIGGER_MASK: AtomicU8 = AtomicU8::new(0);
static REGION_MASK: AtomicU8 = AtomicU8::new(0);
static CLICK_MASK: AtomicU32 = AtomicU32::new(0);
static HOVER: AtomicBool = AtomicBool::new(false);
static MOVE_THRESHOLD: AtomicI32 = AtomicI32::new(20);
static ENABLED: AtomicBool = AtomicBool::new(true);
static PICKING: AtomicBool = AtomicBool::new(false);
/// 累计的滚轮 delta（120 一格），take_wheel 取走整格
static WHEEL: AtomicI32 = AtomicI32::new(0);
static PICK_LAST_HWND: AtomicIsize = AtomicIsize::new(0);
/// 有无按键手势会话在进行，只有这时空闲定时器才干活
static TICKING: AtomicBool = AtomicBool::new(false);
/// 当前事件监听的 mach port，被系统停用时用来重新启用
static TAP: AtomicPtr<CFMachPort> = AtomicPtr::new(null_mut());

pub fn set_trigger_mask(mask: u8) {
    TRIGGER_MASK.store(mask, Relaxed);
}

/// 允许无按键触发的边角掩码（Region::bit）
pub fn set_region_mask(mask: u8) {
    REGION_MASK.store(mask, Relaxed);
}

/// 边角单击掩码（Region::click_bit）
pub fn set_click_mask(mask: u32) {
    CLICK_MASK.store(mask, Relaxed);
}

/// 是否回报鼠标进出边角（停留手势需要）
pub fn set_hover(on: bool) {
    HOVER.store(on, Relaxed);
}

pub fn set_move_threshold(px: i32) {
    MOVE_THRESHOLD.store(px.max(1), Relaxed);
}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Relaxed);
}

pub fn set_blacklist(names: Vec<String>) {
    super::blacklist::replace(names);
}

pub fn is_enabled() -> bool {
    ENABLED.load(Relaxed)
}

/// 进入准心拾取模式：下一次左键松开时回报目标窗口
pub fn begin_pick() {
    PICKING.store(true, Relaxed);
    PICK_LAST_HWND.store(0, Relaxed);
    super::window::set_pick_cursor();
}

pub fn cancel_pick() {
    if PICKING.swap(false, Relaxed) {
        PICK_LAST_HWND.store(0, Relaxed);
        super::window::restore_cursor();
    }
}

/// 取走累计的滚轮刻度（不足一格的余量保留）
pub fn take_wheel() -> i32 {
    let v = WHEEL.swap(0, Relaxed);
    WHEEL.fetch_add(v % WHEEL_DELTA, Relaxed);
    v / WHEEL_DELTA
}

fn now_ms() -> u32 {
    START.get_or_init(Instant::now).elapsed().as_millis() as u32
}

/// 事件监听必须挂在带 CFRunLoop 的线程上；没权限时每 RETRY_MS 重试，授权后无需重启
pub fn start(tx: Sender<HookEvent>) -> JoinHandle<()> {
    let _ = TX.set(tx);
    START.get_or_init(Instant::now);
    std::thread::Builder::new()
        .name("mouse-hook".into())
        .spawn(|| {
            let mut warned = false;
            loop {
                if !run_tap() {
                    if !warned {
                        warned = true;
                        log::warn!(
                            "创建鼠标事件监听失败：请在 系统设置 > 隐私与安全性 > 辅助功能 中授权，授权后会自动重试"
                        );
                    }
                    std::thread::sleep(Duration::from_millis(RETRY_MS));
                }
            }
        })
        .expect("spawn mouse-hook thread")
}

fn mask_of(types: &[CGEventType]) -> u64 {
    types.iter().fold(0, |m, t| m | 1u64 << t.0)
}

/// 创建并运行事件监听；创建失败返回 false，run loop 退出后返回 true
fn run_tap() -> bool {
    let mask = mask_of(&[
        CGEventType::LeftMouseDown,
        CGEventType::LeftMouseUp,
        CGEventType::RightMouseDown,
        CGEventType::RightMouseUp,
        CGEventType::OtherMouseDown,
        CGEventType::OtherMouseUp,
        CGEventType::MouseMoved,
        CGEventType::LeftMouseDragged,
        CGEventType::RightMouseDragged,
        CGEventType::OtherMouseDragged,
        CGEventType::ScrollWheel,
    ]);
    let tap = unsafe {
        CGEvent::tap_create(
            CGEventTapLocation::SessionEventTap,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::Default,
            mask,
            Some(tap_callback),
            null_mut(),
        )
    };
    let Some(tap) = tap else { return false };
    let Some(source) = CFMachPort::new_run_loop_source(None, Some(&tap), 0) else {
        return false;
    };
    let Some(rl) = CFRunLoop::current() else { return false };
    let timer = unsafe {
        CFRunLoopTimer::new(
            None,
            CFAbsoluteTimeGetCurrent() + IDLE_TICK_MS as f64 / 1000.0,
            IDLE_TICK_MS as f64 / 1000.0,
            0,
            0,
            Some(timer_callback),
            null_mut(),
        )
    };
    unsafe {
        let mode = kCFRunLoopCommonModes;
        rl.add_source(Some(&source), mode);
        if let Some(t) = &timer {
            rl.add_timer(Some(t), mode);
        }
    }
    TAP.store(&*tap as *const CFMachPort as *mut CFMachPort, Relaxed);
    CGEvent::tap_enable(&tap, true);
    log::info!("鼠标事件监听已启动");
    CFRunLoop::run();
    TAP.store(null_mut(), Relaxed);
    if let Some(t) = timer {
        t.invalidate();
    }
    true
}

unsafe extern "C-unwind" fn timer_callback(_: *mut CFRunLoopTimer, _: *mut c_void) {
    if TICKING.load(Relaxed) {
        let _ = std::panic::catch_unwind(|| STATE.with(|s| on_idle(&mut s.borrow_mut())));
    }
}

unsafe extern "C-unwind" fn tap_callback(
    _proxy: CGEventTapProxy,
    ty: CGEventType,
    event: NonNull<CGEvent>,
    _user: *mut c_void,
) -> *mut CGEvent {
    if ty == CGEventType::TapDisabledByTimeout || ty == CGEventType::TapDisabledByUserInput {
        // 被系统停用后丢了事件，按键状态不可信，复位后重新启用
        use crate::diagnostics::{record, Event};
        log::warn!("鼠标事件监听被系统停用，重新启用");
        let _ = STATE.try_with(|s| {
            let mut st = s.borrow_mut();
            record(Event::TapReset {
                id: st.stroke_id,
                timeout: ty == CGEventType::TapDisabledByTimeout,
            });
            reset(&mut st);
            st.bypass_button = None;
            st.canceled_button = None;
            st.swallowed_left_down = false;
        });
        let tap = TAP.load(Relaxed);
        if !tap.is_null() {
            CGEvent::tap_enable(unsafe { &*tap }, true);
        }
        return event.as_ptr();
    }
    let ev = unsafe { event.as_ref() };
    if CGEvent::integer_value_field(Some(ev), USER_DATA) == MAGIC as i64 {
        return event.as_ptr();
    }
    let Some(input) = parse(ty, ev) else { return event.as_ptr() };
    if !matches!(input.kind, Kind::Move(Drag::None)) {
        crate::pause::cancel_tap();
    }
    let swallow = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        STATE.with(|s| handle(&mut s.borrow_mut(), &RealEnv, &input))
    }))
    .unwrap_or(false);
    if swallow { null_mut() } else { event.as_ptr() }
}

/// CGEvent -> 与平台无关的输入
fn parse(ty: CGEventType, ev: &CGEvent) -> Option<Input> {
    let loc = CGEvent::location(Some(ev));
    let pt = (loc.x.round() as i32, loc.y.round() as i32);
    let button_number = || CGEvent::integer_value_field(Some(ev), CGEventField::MouseEventButtonNumber);
    let kind = match ty {
        CGEventType::MouseMoved => Kind::Move(Drag::None),
        CGEventType::LeftMouseDragged => Kind::Move(Drag::Left),
        CGEventType::RightMouseDragged => Kind::Move(Drag::Trigger(TriggerButton::Right)),
        CGEventType::OtherMouseDragged => match other_button(button_number()) {
            Some(b) => Kind::Move(Drag::Trigger(b)),
            None => Kind::Move(Drag::None),
        },
        CGEventType::LeftMouseDown => Kind::LeftDown,
        CGEventType::LeftMouseUp => Kind::LeftUp,
        CGEventType::RightMouseDown => Kind::Down(TriggerButton::Right),
        CGEventType::RightMouseUp => Kind::Up(TriggerButton::Right),
        CGEventType::OtherMouseDown => Kind::Down(other_button(button_number())?),
        CGEventType::OtherMouseUp => Kind::Up(other_button(button_number())?),
        CGEventType::ScrollWheel => {
            let continuous =
                CGEvent::integer_value_field(Some(ev), CGEventField::ScrollWheelEventIsContinuous) != 0;
            let momentum =
                continuous && CGEvent::integer_value_field(Some(ev), CGEventField::ScrollWheelEventMomentumPhase) != 0;
            let raw = if continuous {
                CGEvent::double_value_field(Some(ev), CGEventField::ScrollWheelEventPointDeltaAxis1)
            } else {
                CGEvent::double_value_field(Some(ev), CGEventField::ScrollWheelEventFixedPtDeltaAxis1)
            };
            Kind::Wheel { delta: wheel_units(continuous, raw), momentum }
        }
        _ => return None,
    };
    Some(Input { kind, pt, time: now_ms() })
}

/// macOS 其它鼠标键编号：2 中键，3 后退(X1)，4 前进(X2)
fn other_button(n: i64) -> Option<TriggerButton> {
    match n {
        2 => Some(TriggerButton::Middle),
        3 => Some(TriggerButton::X1),
        4 => Some(TriggerButton::X2),
        _ => None,
    }
}

/// 滚轮原始增量 -> WHEEL_DELTA 刻度：滚轮是行数，连续滚动是像素
fn wheel_units(continuous: bool, raw: f64) -> i32 {
    let per_unit = if continuous { WHEEL_DELTA as f64 / PIXELS_PER_NOTCH } else { WHEEL_DELTA as f64 };
    (raw * per_unit).round() as i32
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Drag {
    /// 无键移动，或不关心的键
    None,
    Left,
    Trigger(TriggerButton),
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Kind {
    /// 移动；带键拖动时说明是哪个键（macOS 把拖动作为独立事件类型）
    Move(Drag),
    LeftDown,
    LeftUp,
    Down(TriggerButton),
    Up(TriggerButton),
    /// momentum：触控板惯性阶段，只吞/放，不参与计数
    Wheel { delta: i32, momentum: bool },
}

#[derive(Debug, Clone, Copy)]
struct Input {
    kind: Kind,
    pt: (i32, i32),
    time: u32,
}

/// 状态机依赖的外部环境（配置、窗口查询、事件出口），便于测试替换
trait Env {
    fn enabled(&self) -> bool;
    fn trigger_mask(&self) -> u8;
    fn threshold(&self) -> i32;
    fn hover_on(&self) -> bool;
    fn picking(&self) -> bool;
    /// 黑名单窗口中开始的按键 / 滚轮序列整段放行
    fn blacklisted(&self, input: &Input) -> bool;
    fn suspended(&self) -> bool { false }
    fn edge_region(&self, pt: (i32, i32)) -> Option<Region>;
    fn edge_click_region(&self, pt: (i32, i32), btn: TriggerButton) -> Option<Region>;
    fn hover_region(&self, pt: (i32, i32)) -> Option<Region>;
    fn pick_move(&self, pt: (i32, i32));
    fn pick_up(&self, pt: (i32, i32));
    fn send(&self, ev: HookEvent);
}

struct RealEnv;

impl Env for RealEnv {
    fn enabled(&self) -> bool {
        ENABLED.load(Relaxed)
    }
    fn trigger_mask(&self) -> u8 {
        TRIGGER_MASK.load(Relaxed)
    }
    fn threshold(&self) -> i32 {
        MOVE_THRESHOLD.load(Relaxed)
    }
    fn hover_on(&self) -> bool {
        HOVER.load(Relaxed)
    }
    fn picking(&self) -> bool {
        PICKING.load(Relaxed)
    }
    fn suspended(&self) -> bool {
        crate::input_guard::gestures_suspended()
    }
    fn blacklisted(&self, input: &Input) -> bool {
        // 和贴图一样，按住暂停键开始的拖动全程放行，直到鼠标抬起。
        if crate::pause::held() || crate::input_guard::native_input_at(input.pt) {
            return true;
        }
        self.enabled()
            && super::blacklist::active()
            && match input.kind {
                Kind::Down(button) => {
                    self.trigger_mask() & button.bit() != 0 || CLICK_MASK.load(Relaxed) != 0
                }
                Kind::Wheel { .. } => self.edge_region(input.pt).is_some(),
                _ => false,
            }
            && super::blacklist::foreground()
    }
    fn edge_region(&self, pt: (i32, i32)) -> Option<Region> {
        region_at(pt)
            .filter(|r| REGION_MASK.load(Relaxed) & r.bit() != 0)
            .filter(|_| !super::window::foreground_fullscreen())
    }
    fn edge_click_region(&self, pt: (i32, i32), btn: TriggerButton) -> Option<Region> {
        let mask = CLICK_MASK.load(Relaxed);
        if mask == 0 {
            return None;
        }
        region_at(pt)
            .filter(|r| mask & r.click_bit(btn) != 0)
            .filter(|_| !super::window::foreground_fullscreen())
    }
    fn hover_region(&self, pt: (i32, i32)) -> Option<Region> {
        region_at(pt)
    }
    fn pick_move(&self, pt: (i32, i32)) {
        let hwnd = super::window::root_hwnd_at(pt);
        if hwnd != PICK_LAST_HWND.swap(hwnd, Relaxed) {
            self.send(HookEvent::PickHover(super::window::window_info_from_point(pt)));
        }
    }
    fn pick_up(&self, pt: (i32, i32)) {
        PICKING.store(false, Relaxed);
        let info = super::window::window_info_from_point(pt);
        super::window::restore_cursor();
        PICK_LAST_HWND.store(0, Relaxed);
        self.send(HookEvent::Picked(info));
    }
    fn send(&self, ev: HookEvent) {
        if let Some(tx) = TX.get() {
            crate::diagnostics::enqueue(tx, ev);
        }
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Phase {
    Idle,
    Candidate,
    Gesture,
}

struct HookState {
    /// 黑名单窗口中开始的按键序列始终原样放行，直到对应按键松开。
    bypass_button: Option<TriggerButton>,
    /// 超长手势取消后，继续吞掉尚未配对的触发键。
    canceled_button: Option<TriggerButton>,
    phase: Phase,
    /// None 表示无按键的边角手势
    button: Option<TriggerButton>,
    region: Option<Region>,
    start: (i32, i32),
    /// 是否已经移动超过阈值（画了轨迹）
    moved: bool,
    stroke_id: u32,
    stroke_started: Option<u32>,
    points: Vec<(i32, i32)>,
    /// 与 points 一一对应的时间戳（ms）
    times: Vec<u32>,
    /// 折叠后的滚轮序列：同向连续滚动只算一格，方向反转才追加
    wheel: Vec<WheelDir>,
    /// 还没攒满一格的滚轮 delta
    wheel_acc: i32,
    /// 最后一次滚轮时间，用来判定"滚轮停了"
    last_wheel: Option<Instant>,
    left_click: bool,
    /// 吞掉按下后，即使会话已经结束也要吞掉对应的抬起。
    swallowed_left_down: bool,
    /// 鼠标当前所在的边角，变化时回报 EdgeHover
    hover: Option<Region>,
}

impl HookState {
    const fn new() -> Self {
        Self {
            bypass_button: None,
            canceled_button: None,
            phase: Phase::Idle,
            button: None,
            region: None,
            start: (0, 0),
            moved: false,
            stroke_id: 0,
            stroke_started: None,
            points: Vec::new(),
            times: Vec::new(),
            wheel: Vec::new(),
            wheel_acc: 0,
            last_wheel: None,
            left_click: false,
            swallowed_left_down: false,
            hover: None,
        }
    }
}

thread_local! {
    static STATE: RefCell<HookState> = const { RefCell::new(HookState::new()) };
    /// 最近一次查询到的显示器矩形与查询时间
    static MONITORS: RefCell<Option<(Vec<Rect>, Instant)>> = const { RefCell::new(None) };
}

fn reset(st: &mut HookState) {
    st.phase = Phase::Idle;
    st.button = None;
    st.region = None;
    st.moved = false;
    st.stroke_id = 0;
    st.stroke_started = None;
    st.points.clear();
    st.times.clear();
    st.wheel.clear();
    st.wheel_acc = 0;
    st.last_wheel = None;
    st.left_click = false;
    TICKING.store(false, Relaxed);
}

fn cancel_long_stroke(st: &mut HookState, env: &impl Env, trigger_released: bool, timeout: bool) {
    let button = st.button;
    reset(st);
    if !trigger_released {
        st.canceled_button = button;
    }
    env.send(HookEvent::StrokeLimit { timeout });
}

fn begin(st: &mut HookState, button: Option<TriggerButton>, region: Option<Region>, pt: (i32, i32), time: u32) {
    reset(st);
    st.phase = Phase::Candidate;
    st.button = button;
    st.region = region;
    st.start = pt;
    st.points.push(pt);
    st.times.push(time);
}

fn finish(st: &mut HookState, env: &impl Env) {
    let id = st.stroke_id;
    let points = if st.moved { std::mem::take(&mut st.points) } else { Vec::new() };
    let times = if st.moved { std::mem::take(&mut st.times) } else { Vec::new() };
    let wheel = std::mem::take(&mut st.wheel);
    let (button, region, left_click) = (st.button, st.region, st.left_click);
    reset(st);
    env.send(HookEvent::End { id, button, region, points, times, wheel, left_click });
}

/// 无按键手势：滚轮停止 IDLE_MS 就是会话边界
fn on_idle(st: &mut HookState) {
    if st.button.is_some() || st.phase == Phase::Idle {
        return;
    }
    let stopped = st.last_wheel.is_none_or(|t| t.elapsed() >= Duration::from_millis(IDLE_MS));
    if !stopped {
        return;
    }
    match st.phase {
        Phase::Gesture => finish(st, &RealEnv),
        _ => reset(st),
    }
}

fn button_of(input: &Input) -> Option<(TriggerButton, bool)> {
    match input.kind {
        Kind::Down(b) => Some((b, true)),
        Kind::Up(b) => Some((b, false)),
        _ => None,
    }
}

/// 返回 true 表示吞掉这个事件。
/// 与 Windows 版的差别：带键拖动在 macOS 是独立事件，手势进行中对触发键 / 被吞左键的
/// 拖动事件也要吞掉，否则目标程序会收到没有按下的拖动。
fn handle(st: &mut HookState, env: &impl Env, input: &Input) -> bool {
    let swallow = handle_inner(st, env, input);
    if swallow {
        return true;
    }
    match input.kind {
        Kind::Move(Drag::Trigger(b)) => st.phase != Phase::Idle && st.button == Some(b),
        Kind::Move(Drag::Left) => st.swallowed_left_down,
        _ => false,
    }
}

fn handle_inner(st: &mut HookState, env: &impl Env, input: &Input) -> bool {
    let pt = input.pt;
    let kind = input.kind;
    let is_wheel = matches!(kind, Kind::Wheel { .. });

    if kind == Kind::LeftUp && st.swallowed_left_down {
        st.swallowed_left_down = false;
        return true;
    }

    let button_event = button_of(input);
    if let Some(button) = st.canceled_button {
        if let Some((current, down)) = button_event
            && current == button
        {
            if !down {
                st.canceled_button = None;
            }
            return true;
        }
        return false;
    }

    if st.stroke_started.is_some_and(|start| input.time.wrapping_sub(start) >= MAX_STROKE_MS) {
        let trigger_released = button_event.is_some_and(|(button, down)| !down && Some(button) == st.button);
        cancel_long_stroke(st, env, trigger_released, true);
        return trigger_released;
    }

    if env.suspended() {
        return false;
    }

    if env.picking() {
        match kind {
            Kind::LeftDown => return true,
            Kind::Move(_) => {
                env.pick_move(pt);
                return false;
            }
            Kind::LeftUp => {
                env.pick_up(pt);
                return true;
            }
            _ => return false,
        }
    }

    if let Some(button) = st.bypass_button {
        if button_event == Some((button, false)) {
            st.bypass_button = None;
        }
        return false;
    }

    // 在吞掉任何触发事件之前决定是否放行；整段原生手势保留给目标程序。
    if st.phase == Phase::Idle
        && (is_wheel || button_event.is_some_and(|(_, down)| down))
        && !matches!(kind, Kind::Wheel { momentum: true, .. })
        && env.blacklisted(input)
    {
        st.bypass_button = button_event.map(|(button, _)| button);
        return false;
    }

    if let Kind::Wheel { delta, momentum } = kind {
        // 惯性阶段不计数：会话中吞掉（免得滚动目标窗口），否则放行
        if momentum {
            return st.phase != Phase::Idle;
        }
        if st.left_click {
            return true;
        }
        WHEEL.fetch_add(delta, Relaxed);
        if st.phase == Phase::Idle {
            if !env.enabled() {
                return false;
            }
            let Some(r) = env.edge_region(pt) else {
                return false;
            };
            begin(st, None, Some(r), pt, input.time);
        }
        st.phase = Phase::Gesture;
        st.last_wheel = Some(Instant::now());
        TICKING.store(st.button.is_none(), Relaxed);
        accumulate_wheel(st, env, delta);
        return true;
    }

    if matches!(kind, Kind::Move(_)) {
        if st.phase == Phase::Idle && env.enabled() {
            crate::report_pointer_activity(input.time, TX.get());
        }
        track_hover(st, env, pt);
        // 边角滚轮手势不记录轨迹
        if st.phase == Phase::Idle || st.button.is_none() || st.left_click {
            return false;
        }
        if !st.moved {
            let (dx, dy) = (pt.0 - st.start.0, pt.1 - st.start.1);
            let th = env.threshold();
            if dx * dx + dy * dy >= th * th {
                // 这个键不是手势触发键，只是为边角单击接管的：拖动就原样交还
                if let Some(button) = st.button
                    && st.region.is_some()
                    && env.trigger_mask() & button.bit() == 0
                {
                    reset(st);
                    env.send(HookEvent::PassThroughPress { button });
                    return false;
                }
            } else {
                // 还在等待决定是否为点击，保持采样上限，松手仍按普通点击处理。
                if st.points.len() < MAX_STROKE_POINTS {
                    st.points.push(pt);
                    st.times.push(input.time);
                }
                return false;
            }
        }
        if st.points.len() >= MAX_STROKE_POINTS {
            cancel_long_stroke(st, env, false, false);
            return false;
        }
        st.points.push(pt);
        st.times.push(input.time);
        if !st.moved {
            st.moved = true;
            st.stroke_id = crate::diagnostics::next_id();
            st.stroke_started = Some(input.time);
            st.phase = Phase::Gesture;
            env.send(HookEvent::Start { id: st.stroke_id, button: st.button, region: st.region, point: st.start });
        }
        env.send(HookEvent::Move { point: pt });
        return false;
    }

    // 无按键手势遇到任何按键都让位，随后照常处理这次按键
    if st.phase != Phase::Idle
        && st.button.is_none()
        && matches!(kind, Kind::LeftDown | Kind::Down(_))
    {
        reset(st);
    }

    // 手势进行中屏蔽左键，避免误触下层程序
    if st.phase == Phase::Gesture && matches!(kind, Kind::LeftDown | Kind::LeftUp) {
        if kind == Kind::LeftDown {
            st.swallowed_left_down = true;
            if st.button == Some(TriggerButton::Right) && st.moved && !st.left_click {
                if st.points.len() >= MAX_STROKE_POINTS {
                    cancel_long_stroke(st, env, false, false);
                    return true;
                }
                st.points.push(pt);
                st.times.push(input.time);
                st.left_click = true;
                env.send(HookEvent::LeftClick { point: pt });
            }
        }
        return true;
    }

    let Some((btn, down)) = button_event else {
        return false;
    };

    if down {
        if st.phase != Phase::Idle {
            reset(st);
            env.send(HookEvent::Cancel);
            return true;
        }
        if !env.enabled() {
            return false;
        }
        let click_region = env.edge_click_region(pt, btn);
        if env.trigger_mask() & btn.bit() == 0 && click_region.is_none() {
            return false;
        }
        crate::report_pointer_activity(input.time, TX.get());
        begin(st, Some(btn), click_region, pt, input.time);
        return true;
    }

    if st.button != Some(btn) {
        return false;
    }
    match st.phase {
        Phase::Candidate => {
            let region = st.region;
            let point = st.start;
            reset(st);
            env.send(match region {
                Some(region) => HookEvent::EdgeClick { button: btn, region, point },
                None => HookEvent::PassThroughClick { button: btn },
            });
            true
        }
        Phase::Gesture => {
            finish(st, env);
            true
        }
        Phase::Idle => false,
    }
}

/// 攒满一格才算一次，再把同向连续的折叠掉：滚多久、几格都只算一格
fn accumulate_wheel(st: &mut HookState, env: &impl Env, delta: i32) {
    st.wheel_acc += delta;
    while st.wheel_acc.abs() >= WHEEL_DELTA {
        let dir = if st.wheel_acc > 0 { WheelDir::Up } else { WheelDir::Down };
        st.wheel_acc -= st.wheel_acc.signum() * WHEEL_DELTA;
        if st.wheel.last() != Some(&dir) {
            st.wheel.push(dir);
            env.send(HookEvent::Wheel { dir, region: st.region, point: st.start });
        }
    }
}

/// 鼠标进出边角时回报；按键手势进行中不提示
fn track_hover(st: &mut HookState, env: &impl Env, pt: (i32, i32)) {
    let want = env.hover_on() && env.enabled() && st.button.is_none() && !crate::pause::held();
    let region = if want { env.hover_region(pt) } else { None };
    if region != st.hover {
        st.hover = region;
        env.send(HookEvent::EdgeHover { region });
    }
}

/// 显示器矩形，半开区间 [left, right) x [top, bottom)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl Rect {
    fn contains(&self, pt: (i32, i32)) -> bool {
        pt.0 >= self.left && pt.0 < self.right && pt.1 >= self.top && pt.1 < self.bottom
    }

    fn distance2(&self, pt: (i32, i32)) -> i64 {
        let dx = (self.left - pt.0).max(pt.0 - (self.right - 1)).max(0) as i64;
        let dy = (self.top - pt.1).max(pt.1 - (self.bottom - 1)).max(0) as i64;
        dx * dx + dy * dy
    }
}

/// 活动显示器列表（全局点坐标）
fn query_displays() -> Vec<Rect> {
    let mut ids = [0u32; 32];
    let mut n = 0u32;
    let err = unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut n) };
    if err.0 != 0 {
        return Vec::new();
    }
    ids[..n as usize]
        .iter()
        .map(|&id| {
            let b = CGDisplayBounds(id);
            Rect {
                left: b.origin.x.round() as i32,
                top: b.origin.y.round() as i32,
                right: (b.origin.x + b.size.width).round() as i32,
                bottom: (b.origin.y + b.size.height).round() as i32,
            }
        })
        .collect()
}

/// 显示器列表，短时间内复用缓存
fn region_at(pt: (i32, i32)) -> Option<Region> {
    MONITORS.with(|m| {
        let mut m = m.borrow_mut();
        let stale = m.as_ref().is_none_or(|(_, at)| at.elapsed() >= Duration::from_millis(MONITOR_CACHE_MS));
        let miss = m.as_ref().is_some_and(|(rects, _)| !rects.iter().any(|r| r.contains(pt)));
        if stale || miss {
            *m = Some((query_displays(), Instant::now()));
        }
        m.as_ref().and_then(|(rects, _)| region_in(rects, pt))
    })
}

/// 鼠标所在显示器的四角四边；与相邻显示器相接的边不算
fn region_in(rects: &[Rect], pt: (i32, i32)) -> Option<Region> {
    let r = rects
        .iter()
        .min_by_key(|r| r.distance2(pt))?;
    let outer = |x: i32, y: i32| !rects.iter().any(|r| r.contains((x, y)));
    let left = pt.0 < r.left + EDGE_SIZE && outer(r.left - 1, pt.1);
    let right = pt.0 >= r.right - EDGE_SIZE && outer(r.right, pt.1);
    let top = pt.1 < r.top + EDGE_SIZE && outer(pt.0, r.top - 1);
    let bottom = pt.1 >= r.bottom - EDGE_SIZE && outer(pt.0, r.bottom);
    classify(r, pt, top, bottom, left, right)
}

/// 贴着某条边且离角落不超过 CORNER_SIZE 就算角
fn classify(r: &Rect, pt: (i32, i32), top: bool, bottom: bool, left: bool, right: bool) -> Option<Region> {
    let near_left = pt.0 < r.left + CORNER_SIZE;
    let near_right = pt.0 >= r.right - CORNER_SIZE;
    let near_top = pt.1 < r.top + CORNER_SIZE;
    let near_bottom = pt.1 >= r.bottom - CORNER_SIZE;
    Some(match () {
        _ if (top && near_left) || (left && near_top) => Region::TopLeft,
        _ if (top && near_right) || (right && near_top) => Region::TopRight,
        _ if (bottom && near_left) || (left && near_bottom) => Region::BottomLeft,
        _ if (bottom && near_right) || (right && near_bottom) => Region::BottomRight,
        _ if top => Region::Top,
        _ if bottom => Region::Bottom,
        _ if left => Region::Left,
        _ if right => Region::Right,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 可配置的假环境：记录发出的事件
    struct Fake {
        trigger: u8,
        region: Option<Region>,
        click_region: Option<Region>,
        blacklisted: bool,
        picking: bool,
        sent: RefCell<Vec<String>>,
    }

    impl Fake {
        fn new() -> Self {
            Self {
                trigger: 0xf,
                region: None,
                click_region: None,
                blacklisted: false,
                picking: false,
                sent: RefCell::new(vec![]),
            }
        }
        fn sent(&self) -> Vec<String> {
            std::mem::take(&mut *self.sent.borrow_mut())
        }
    }

    impl Env for Fake {
        fn enabled(&self) -> bool { true }
        fn trigger_mask(&self) -> u8 { self.trigger }
        fn threshold(&self) -> i32 { 20 }
        fn hover_on(&self) -> bool { false }
        fn picking(&self) -> bool { self.picking }
        fn blacklisted(&self, _: &Input) -> bool { self.blacklisted }
        fn edge_region(&self, _: (i32, i32)) -> Option<Region> { self.region }
        fn edge_click_region(&self, _: (i32, i32), _: TriggerButton) -> Option<Region> { self.click_region }
        fn hover_region(&self, _: (i32, i32)) -> Option<Region> { None }
        fn pick_move(&self, _: (i32, i32)) {}
        fn pick_up(&self, _: (i32, i32)) { self.sent.borrow_mut().push("picked".into()); }
        fn send(&self, ev: HookEvent) {
            let s = match ev {
                HookEvent::Start { .. } => "start".to_string(),
                HookEvent::Move { .. } => "move".into(),
                HookEvent::Wheel { dir, .. } => format!("wheel {dir:?}"),
                HookEvent::LeftClick { .. } => "leftclick".into(),
                HookEvent::End { points, wheel, .. } => format!("end {} {}", points.len(), wheel.len()),
                HookEvent::Cancel => "cancel".into(),
                HookEvent::StrokeLimit { .. } => "limit".into(),
                HookEvent::PassThroughClick { .. } => "passclick".into(),
                HookEvent::PassThroughPress { .. } => "passpress".into(),
                HookEvent::EdgeClick { .. } => "edgeclick".into(),
                other => format!("{other:?}"),
            };
            self.sent.borrow_mut().push(s);
        }
    }

    fn ev(kind: Kind, x: i32) -> Input {
        Input { kind, pt: (x, 0), time: x as u32 }
    }
    const MOVE: Kind = Kind::Move(Drag::None);
    const R: TriggerButton = TriggerButton::Right;

    fn started(env: &Fake) -> HookState {
        let mut st = HookState::new();
        assert!(handle(&mut st, env, &ev(Kind::Down(R), 0)));
        st
    }

    #[test]
    fn down_move_up_gives_start_move_end() {
        let env = Fake::new();
        let mut st = started(&env);
        assert!(!handle(&mut st, &env, &ev(MOVE, 5)));
        assert_eq!(st.phase, Phase::Candidate);
        assert!(!handle(&mut st, &env, &ev(MOVE, 50)));
        assert_eq!(env.sent(), ["start", "move"]);
        assert!(handle(&mut st, &env, &ev(Kind::Up(R), 50)));
        assert_eq!(env.sent(), ["end 3 0"]);
        assert_eq!(st.phase, Phase::Idle);
    }

    #[test]
    fn release_without_move_is_passthrough_click() {
        let env = Fake::new();
        let mut st = started(&env);
        assert!(handle(&mut st, &env, &ev(Kind::Up(R), 3)));
        assert_eq!(env.sent(), ["passclick"]);
    }

    #[test]
    fn untriggered_button_passes() {
        let mut env = Fake::new();
        env.trigger = TriggerButton::Middle.bit();
        let mut st = HookState::new();
        assert!(!handle(&mut st, &env, &ev(Kind::Down(R), 0)));
        assert!(!handle(&mut st, &env, &ev(Kind::Up(R), 0)));
    }

    #[test]
    fn drag_events_of_trigger_button_are_swallowed_during_gesture() {
        let env = Fake::new();
        let mut st = started(&env);
        assert!(handle(&mut st, &env, &ev(Kind::Move(Drag::Trigger(R)), 50)));
        // 其它键的拖动不受影响
        assert!(!handle(&mut st, &env, &ev(Kind::Move(Drag::Trigger(TriggerButton::Middle)), 60)));
        handle(&mut st, &env, &ev(Kind::Up(R), 60));
        assert!(!handle(&mut st, &env, &ev(Kind::Move(Drag::Trigger(R)), 70)));
    }

    #[test]
    fn stroke_point_limit_cancels_and_consumes_release() {
        let env = Fake::new();
        let mut st = started(&env);
        for i in 1..MAX_STROKE_POINTS {
            handle(&mut st, &env, &ev(MOVE, 100 + i as i32));
        }
        assert_eq!(st.points.len(), MAX_STROKE_POINTS);
        env.sent();
        assert!(!handle(&mut st, &env, &ev(MOVE, 9000)));
        assert_eq!(env.sent(), ["limit"]);
        assert_eq!(st.canceled_button, Some(R));
        assert!(!handle(&mut st, &env, &ev(Kind::Up(TriggerButton::Middle), 9000)));
        assert!(handle(&mut st, &env, &ev(Kind::Up(R), 9000)));
        assert!(st.canceled_button.is_none());
        assert!(!handle(&mut st, &env, &ev(Kind::Up(R), 9000)));
    }

    #[test]
    fn stroke_timeout_uses_wrapping_time() {
        let env = Fake::new();
        let mut st = started(&env);
        let at = |t| Input { kind: MOVE, pt: (100, 0), time: t };
        let start = u32::MAX - 100;
        handle(&mut st, &env, &at(start));
        assert_eq!(st.stroke_started, Some(start));
        handle(&mut st, &env, &at(start.wrapping_add(MAX_STROKE_MS - 1)));
        assert_eq!(st.phase, Phase::Gesture);
        let up = Input { kind: Kind::Up(R), pt: (100, 0), time: start.wrapping_add(MAX_STROKE_MS) };
        assert!(handle(&mut st, &env, &up));
        assert_eq!(st.phase, Phase::Idle);
        assert!(st.canceled_button.is_none());
    }

    #[test]
    fn left_click_during_right_stroke_freezes_path() {
        let env = Fake::new();
        let mut st = started(&env);
        handle(&mut st, &env, &ev(MOVE, 100));
        assert!(handle(&mut st, &env, &ev(Kind::LeftDown, 110)));
        assert!(st.left_click);
        let n = st.points.len();
        handle(&mut st, &env, &ev(MOVE, 200));
        assert_eq!(st.points.len(), n);
        assert!(handle(&mut st, &env, &ev(Kind::Wheel { delta: 120, momentum: false }, 200)));
        assert!(st.wheel.is_empty());
        assert!(handle(&mut st, &env, &ev(Kind::LeftUp, 200)));
        assert!(handle(&mut st, &env, &ev(Kind::Up(R), 210)));
        assert!(!st.left_click);
        assert!(!handle(&mut st, &env, &ev(Kind::LeftDown, 210)));
    }

    #[test]
    fn other_button_down_cancels_session() {
        let env = Fake::new();
        let mut st = started(&env);
        handle(&mut st, &env, &ev(MOVE, 100));
        env.sent();
        assert!(handle(&mut st, &env, &ev(Kind::Down(TriggerButton::Middle), 100)));
        assert_eq!(env.sent(), ["cancel"]);
        assert_eq!(st.phase, Phase::Idle);
    }

    #[test]
    fn edge_click_and_drag_hand_back_button() {
        let mut env = Fake::new();
        env.trigger = 0;
        env.click_region = Some(Region::Top);
        let x2 = TriggerButton::X2;
        let mut st = HookState::new();
        assert!(handle(&mut st, &env, &ev(Kind::Down(x2), 0)));
        assert!(handle(&mut st, &env, &ev(Kind::Up(x2), 0)));
        assert_eq!(env.sent(), ["edgeclick"]);
        assert!(handle(&mut st, &env, &ev(Kind::Down(x2), 0)));
        assert!(!handle(&mut st, &env, &ev(Kind::Move(Drag::Trigger(x2)), 100)));
        assert_eq!(env.sent(), ["passpress"]);
        assert!(!handle(&mut st, &env, &ev(Kind::Up(x2), 100)));
    }

    #[test]
    fn blacklisted_sequence_passes_natively() {
        let mut env = Fake::new();
        env.blacklisted = true;
        let mut st = HookState::new();
        assert!(!handle(&mut st, &env, &ev(Kind::Down(R), 0)));
        assert_eq!(st.bypass_button, Some(R));
        env.blacklisted = false;
        assert!(!handle(&mut st, &env, &ev(MOVE, 100)));
        assert!(!handle(&mut st, &env, &ev(Kind::LeftDown, 100)));
        assert!(!handle(&mut st, &env, &ev(Kind::Up(R), 100)));
        assert!(st.bypass_button.is_none());
        assert_eq!(st.phase, Phase::Idle);
    }

    #[test]
    fn corner_wheel_session_folds_direction() {
        let mut env = Fake::new();
        env.region = Some(Region::TopLeft);
        let mut st = HookState::new();
        let w = |d| ev(Kind::Wheel { delta: d, momentum: false }, 0);
        assert!(handle(&mut st, &env, &w(120)));
        assert!(handle(&mut st, &env, &w(240)));
        assert!(handle(&mut st, &env, &w(-120)));
        assert_eq!(env.sent(), ["wheel Up", "wheel Down"]);
        assert_eq!(st.phase, Phase::Gesture);
        on_idle_after(&mut st, &env);
        assert_eq!(env.sent(), ["end 0 2"]);
        // 不在边角：放行
        env.region = None;
        assert!(!handle(&mut st, &env, &w(120)));
    }

    fn on_idle_after(st: &mut HookState, env: &Fake) {
        st.last_wheel = Some(Instant::now() - Duration::from_millis(IDLE_MS + 1));
        assert!(st.button.is_none());
        match st.phase {
            Phase::Gesture => finish(st, env),
            _ => reset(st),
        }
    }

    #[test]
    fn continuous_scroll_accumulates_pixels_and_ignores_momentum() {
        // 40 像素一格；每次 10 像素
        let d = wheel_units(true, 10.0);
        assert_eq!(d, 30);
        let mut env = Fake::new();
        env.region = Some(Region::Top);
        let mut st = HookState::new();
        let w = |momentum| ev(Kind::Wheel { delta: d, momentum }, 0);
        for _ in 0..3 {
            assert!(handle(&mut st, &env, &w(false)));
        }
        assert!(env.sent().is_empty());
        assert!(handle(&mut st, &env, &w(false)));
        assert_eq!(env.sent(), ["wheel Up"]);
        // 惯性阶段：会话中吞掉但不计数
        for _ in 0..10 {
            assert!(handle(&mut st, &env, &w(true)));
        }
        assert!(env.sent().is_empty());
        assert_eq!(st.wheel_acc, 0);
        // 空闲态的惯性事件放行，不开会话
        reset(&mut st);
        assert!(!handle(&mut st, &env, &w(true)));
        assert_eq!(st.phase, Phase::Idle);
    }

    #[test]
    fn line_wheel_units() {
        assert_eq!(wheel_units(false, 1.0), 120);
        assert_eq!(wheel_units(false, -2.0), -240);
        assert_eq!(wheel_units(true, -40.0), -120);
    }

    #[test]
    fn pick_mode_swallows_left_click() {
        let mut env = Fake::new();
        env.picking = true;
        let mut st = HookState::new();
        assert!(handle(&mut st, &env, &ev(Kind::LeftDown, 0)));
        assert!(!handle(&mut st, &env, &ev(MOVE, 5)));
        assert!(handle(&mut st, &env, &ev(Kind::LeftUp, 5)));
        assert_eq!(env.sent(), ["picked"]);
    }

    #[test]
    fn button_mapping() {
        assert_eq!(other_button(2), Some(TriggerButton::Middle));
        assert_eq!(other_button(3), Some(TriggerButton::X1));
        assert_eq!(other_button(4), Some(TriggerButton::X2));
        assert_eq!(other_button(5), None);
    }

    fn r(l: i32, t: i32, rt: i32, b: i32) -> Rect {
        Rect { left: l, top: t, right: rt, bottom: b }
    }

    #[test]
    fn edges_are_thin_and_corners_extend_along_edges() {
        let m = [r(0, 0, 1920, 1080)];
        let at = |x, y| region_in(&m, (x, y));
        assert_eq!(at(960, 0), Some(Region::Top));
        assert_eq!(at(960, 2), Some(Region::Top));
        assert_eq!(at(960, 10), None);
        assert_eq!(at(10, 540), None);
        assert_eq!(at(0, 540), Some(Region::Left));
        assert_eq!(at(1919, 1079), Some(Region::BottomRight));
        assert_eq!(at(20, 0), Some(Region::TopLeft));
        assert_eq!(at(0, 20), Some(Region::TopLeft));
        assert_eq!(at(40, 0), Some(Region::Top));
        assert_eq!(at(1919, 20), Some(Region::TopRight));
    }

    #[test]
    fn shared_edges_between_monitors_do_not_count() {
        // 主屏左、副屏右并排，副屏更矮且顶部对齐
        let m = [r(0, 0, 1440, 900), r(1440, 0, 3360, 1080)];
        // 相接的竖边不算
        assert_eq!(region_in(&m, (1439, 450)), None);
        assert_eq!(region_in(&m, (1440, 450)), None);
        // 主屏最左、副屏最右仍算
        assert_eq!(region_in(&m, (0, 450)), Some(Region::Left));
        assert_eq!(region_in(&m, (3359, 450)), Some(Region::Right));
        // 主屏右下角：底边外无显示器；角按坐标靠近判定（与 Windows 一致），算 BottomRight
        assert_eq!(region_in(&m, (1439, 899)), Some(Region::BottomRight));
        // 离角稍远则只是 Bottom
        assert_eq!(region_in(&m, (1300, 899)), Some(Region::Bottom));
        // 副屏左下角 (x=1440+) 的底边
        assert_eq!(region_in(&m, (2000, 1079)), Some(Region::Bottom));
        // 副屏左缘在 y>=900 处，左侧没有显示器，算 Left
        assert_eq!(region_in(&m, (1440, 1000)), Some(Region::Left));
    }

    #[test]
    fn negative_origin_and_stacked_layouts() {
        // 副屏在主屏上方，且左移（macOS 允许负坐标）
        let m = [r(0, 0, 1440, 900), r(-240, -1080, 1680, 0)];
        assert_eq!(region_in(&m, (700, 0)), None); // 上下相接
        assert_eq!(region_in(&m, (700, -1080)), Some(Region::Top));
        assert_eq!(region_in(&m, (-240, -1080)), Some(Region::TopLeft));
        assert_eq!(region_in(&m, (1679, -100)), Some(Region::Right));
        // 主屏左缘：上方有副屏相接、左侧无显示器 -> Left
        assert_eq!(region_in(&m, (0, 100)), Some(Region::Left));
        // 点落在所有显示器之外时取最近的
        assert_eq!(region_in(&m, (-500, -500)), Some(Region::Left));
    }

    #[test]
    fn empty_display_list_has_no_region() {
        assert_eq!(region_in(&[], (0, 0)), None);
    }

    /// 需要辅助功能权限，且会真的拦截鼠标：手动运行
    /// `cargo test -p gesture-platform -- --ignored hook_tap_smoke --nocapture`
    #[test]
    #[ignore = "needs Accessibility permission; installs a real event tap"]
    fn hook_tap_smoke() {
        let (tx, rx) = crossbeam_channel::bounded(64);
        let _ = start(tx);
        set_trigger_mask(0xf);
        println!("move the mouse / hold right button for 10s");
        let end = Instant::now() + Duration::from_secs(10);
        while Instant::now() < end {
            if let Ok(e) = rx.recv_timeout(Duration::from_millis(100)) {
                println!("{e:?}");
            }
        }
    }
}
