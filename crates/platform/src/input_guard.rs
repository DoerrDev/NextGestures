use std::sync::RwLock;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::capture::Rect;

static NATIVE_INPUT: RwLock<Vec<Rect>> = RwLock::new(Vec::new());
static RECORDING_INPUT: RwLock<Option<Rect>> = RwLock::new(None);
static SUSPENDED: AtomicBool = AtomicBool::new(false);

pub fn set_native_input_rects(rects: Vec<Rect>) {
    *NATIVE_INPUT.write().unwrap() = rects;
}

pub fn set_recording_input_rect(rect: Option<Rect>) {
    *RECORDING_INPUT.write().unwrap() = rect;
}

pub fn set_gestures_suspended(suspended: bool) {
    SUSPENDED.store(suspended, Ordering::Relaxed);
}

pub(crate) fn gestures_suspended() -> bool {
    SUSPENDED.load(Ordering::Relaxed)
}

pub(crate) fn native_input_at(point: (i32, i32)) -> bool {
    RECORDING_INPUT
        .read()
        .unwrap()
        .is_some_and(|rect| rect.contains(point))
        || NATIVE_INPUT
            .read()
            .unwrap()
            .iter()
            .any(|rect| rect.contains(point))
}
