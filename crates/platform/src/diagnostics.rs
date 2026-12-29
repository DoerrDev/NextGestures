//! Session-only diagnostic events. No free-form strings, coordinates or app names.
use crate::HookEvent;
use crossbeam_channel::Sender;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

#[derive(Clone, Copy, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Event {
    Started,
    Shortcut { ai: bool },
    Card { reason: &'static str },
    Upload { reason: &'static str, bytes: u64, ms: u64, status: u16 },
    Sleep,
    Wake,
    ScreenSleep,
    ScreenWake,
    Unlock,
    Displays {
        count: u32,
    },
    Screen {
        index: u32,
        width: u32,
        height: u32,
        scale: u32,
    },
    TapReset {
        id: u32,
        timeout: bool,
    },
    Begin {
        id: u32,
        visible: bool,
    },
    End {
        id: u32,
        reason: Reason,
        points: Option<usize>,
        moves: usize,
        sent: usize,
        ms: Option<u32>,
    },
    Render {
        id: u32,
        received: u32,
        drawn: u32,
        replaced: bool,
        /// Animation frames that ran during the stroke.
        frames: u32,
        /// Longest wait for a frame, including one still pending at the end.
        delay: u32,
        /// Page visibility when the stroke ended.
        hidden: bool,
    },
    QueueDrops {
        moves: u32,
        starts: u32,
        ends: u32,
        other: u32,
    },
    Matched {
        id: u32,
    },
    Missed {
        id: u32,
    },
    Immediate,
    OverlayReady,
    OverlayClosed,
    /// The page's own visibility, as reported by the web view.
    OverlayHidden,
    OverlayVisible,
    /// The window server considered the overlay hidden when a stroke began or ended.
    OverlayOccluded {
        ended: bool,
    },
    /// The overlay is being replaced after a wake or unlock.
    OverlayRefresh,
    /// Whether WebKit occlusion detection could be turned off.
    OverlayGuard {
        supported: bool,
    },
    ContextLost,
    ContextRestored,
    FrameDelay {
        ms: u32,
    },
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Release,
    Interrupted,
    Timeout,
    PointLimit,
    Replaced,
}

static START: OnceLock<SystemTime> = OnceLock::new();

pub fn start() {
    START.get_or_init(SystemTime::now);
    record(Event::Started);
}

pub fn uptime_secs() -> u64 {
    START
        .get()
        .and_then(|t| t.elapsed().ok())
        .map_or(0, |d| d.as_secs())
}

pub fn next_id() -> u32 {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    NEXT.fetch_add(1, Relaxed)
}

struct Drops {
    moves: AtomicU32,
    starts: AtomicU32,
    ends: AtomicU32,
    other: AtomicU32,
}
static DROPS: Drops = Drops {
    moves: AtomicU32::new(0),
    starts: AtomicU32::new(0),
    ends: AtomicU32::new(0),
    other: AtomicU32::new(0),
};

impl Drops {
    fn add(&self, ev: &HookEvent) {
        let count = match ev {
            HookEvent::Move { .. } => &self.moves,
            HookEvent::Start { .. } => &self.starts,
            HookEvent::End { .. } | HookEvent::Cancel | HookEvent::StrokeLimit { .. } => &self.ends,
            _ => &self.other,
        };
        count.fetch_add(1, Relaxed);
    }

    fn pending(&self) -> bool {
        self.moves.load(Relaxed)
            | self.starts.load(Relaxed)
            | self.ends.load(Relaxed)
            | self.other.load(Relaxed)
            != 0
    }

    fn take(&self) -> Option<Event> {
        let moves = self.moves.swap(0, Relaxed);
        let starts = self.starts.swap(0, Relaxed);
        let ends = self.ends.swap(0, Relaxed);
        let other = self.other.swap(0, Relaxed);
        (moves | starts | ends | other != 0).then_some(Event::QueueDrops {
            moves,
            starts,
            ends,
            other,
        })
    }
}

// Keep the last slot for StrokeLimit. Count rejected events without allocating
// or logging individual points. Flush counts at boundaries or on inspection.
pub(crate) fn enqueue(tx: &Sender<HookEvent>, ev: HookEvent) {
    let boundary = matches!(
        ev,
        HookEvent::Start { .. }
            | HookEvent::End { .. }
            | HookEvent::Cancel
            | HookEvent::StrokeLimit { .. }
    );
    let has_room = tx
        .capacity()
        .is_none_or(|cap| tx.len() < cap.saturating_sub(1));
    if !has_room && !matches!(ev, HookEvent::StrokeLimit { .. }) {
        DROPS.add(&ev);
    } else if let Err(error) = tx.try_send(ev) {
        DROPS.add(&error.into_inner());
    }
    if boundary
        && DROPS.pending()
        && let Ok(mut events) = EVENTS.try_lock()
        && let Some(drops) = DROPS.take()
    {
        push(&mut events, drops);
    }
}

const LIMIT: usize = 2048;
static EVENTS: Mutex<VecDeque<(u64, Event)>> = Mutex::new(VecDeque::new());

pub fn record(event: Event) {
    // A busy snapshot must never stall the input callback.
    if let Ok(mut events) = EVENTS.try_lock() {
        push(&mut events, event);
    }
}

fn push(events: &mut VecDeque<(u64, Event)>, event: Event) {
    if events.is_empty() {
        events.reserve_exact(LIMIT);
    }
    if events.len() == LIMIT {
        events.pop_front();
    }
    let ms = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    events.push_back((ms as u64, event));
}

pub fn snapshot() -> Vec<(u64, Event)> {
    let mut events = EVENTS.lock().unwrap();
    if let Some(drops) = DROPS.take() {
        push(&mut events, drops);
    }
    events.iter().copied().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_and_nonblocking() {
        let mut ring = VecDeque::new();
        for _ in 0..LIMIT {
            push(&mut ring, Event::Started);
        }
        push(&mut ring, Event::Wake);
        assert_eq!(ring.len(), LIMIT);
        assert!(matches!(ring.back(), Some((_, Event::Wake))));
        let _guard = EVENTS.lock().unwrap();
        record(Event::Sleep);
    }

    #[test]
    fn counts_drops_and_keeps_reserved_slot() {
        let (tx, rx) = crossbeam_channel::bounded(2);
        let send = || enqueue(&tx, HookEvent::Move { point: (1, 2) });
        send();
        send();
        enqueue(&tx, HookEvent::Cancel);
        enqueue(&tx, HookEvent::StrokeLimit { timeout: true });
        assert!(matches!(rx.try_recv(), Ok(HookEvent::Move { .. })));
        assert!(matches!(rx.try_recv(), Ok(HookEvent::StrokeLimit { .. })));
        assert!(snapshot().iter().any(|(_, e)| matches!(
            e,
            Event::QueueDrops {
                moves: 1,
                ends: 1,
                ..
            }
        )));
    }
}
