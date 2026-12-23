//! Hold checks the current key state at gesture entry; it never changes the
//! master switch or grabs the key from the foreground application.
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::Relaxed};

use anyhow::Result;

use crate::{Chord, hotkey};

// Key code zero is a real key on macOS. This sentinel never reaches the OS.
pub(crate) const NO_MAIN: u32 = u32::MAX;
static HOLD: AtomicU64 = AtomicU64::new(0);

impl Chord {
    pub fn parse_pause(keys: &[String]) -> Result<Self> {
        if let [name] = keys
            && let Some(bit) = hotkey::single_modifier(name)
        {
            return Ok(Self(bit, NO_MAIN));
        }
        Self::parse(keys)
    }

    fn packed(self) -> u64 {
        // Reserve zero for an unconfigured shortcut (including on macOS).
        ((u64::from(self.0) << 32) | u64::from(self.1)) + 1
    }

    fn unpack(value: u64) -> Option<Self> {
        let raw = value.checked_sub(1)?;
        Some(Self((raw >> 32) as u32, raw as u32))
    }
}

pub fn set_hold(chord: Option<Chord>) {
    HOLD.store(chord.map_or(0, Chord::packed), Relaxed);
}

pub fn held() -> bool {
    Chord::unpack(HOLD.load(Relaxed)).is_some_and(hotkey::held)
}

// A modifier alone cannot be registered as a normal shortcut. Observe only
// while configured, without consuming the key. Any chord or mouse action
// between down and up invalidates the tap.
#[derive(Default)]
struct Tap {
    target: AtomicU32,
    pending: AtomicU32,
}

impl Tap {
    fn configure(&self, target: u32) {
        if self.target.swap(target, Relaxed) != target {
            self.cancel();
        }
    }

    fn cancel(&self) {
        self.pending.store(0, Relaxed);
    }

    fn key(&self, bit: u32, down: bool, alone: impl FnOnce() -> bool) -> Option<Chord> {
        if bit == 0 || bit != self.target.load(Relaxed) {
            self.cancel();
            return None;
        }
        if down {
            self.pending.store(if alone() { bit } else { 0 }, Relaxed);
            return None;
        }
        (self.pending.swap(0, Relaxed) == bit).then_some(Chord(bit, NO_MAIN))
    }
}

static TAP: Tap = Tap {
    target: AtomicU32::new(0),
    pending: AtomicU32::new(0),
};

pub(crate) fn cancel_tap() {
    TAP.cancel();
}

pub(crate) fn key(bit: u32, down: bool, alone: impl FnOnce() -> bool) -> Option<Chord> {
    TAP.key(bit, down, alone)
}

/// Stage the observer before replacing native registrations. On conflict
/// the old bindings and observer stay intact and the staged one is dropped.
pub(crate) fn apply(
    watch: &mut Option<hotkey::ModifierWatch>,
    mut bindings: Vec<hotkey::Binding>,
    strict: bool,
    register: impl FnOnce(Vec<hotkey::Binding>) -> Result<()>,
) -> Result<()> {
    let mut target = 0;
    if let Some(i) = bindings.iter().position(|(chord, _)| chord.1 == NO_MAIN) {
        let (chord, _) = bindings.remove(i);
        target = chord.0;
    }
    let mut staged = None;
    if target != 0 && watch.is_none() {
        match hotkey::ModifierWatch::new() {
            Ok(observer) => staged = Some(observer),
            Err(error) if strict => return Err(error),
            Err(error) => {
                log::warn!("暂停键监听失败: {error:#}");
                target = 0;
            }
        }
    }
    register(bindings)?;
    TAP.configure(target);
    if target == 0 || staged.is_some() {
        *watch = staged;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pause_accepts_a_lone_modifier() {
        for (name, bit) in [("alt", 1), ("Ctrl", 2), ("Shift", 4), ("Win", 8)] {
            let keys = [name.to_owned()];
            assert_eq!(Chord::parse_pause(&keys).unwrap(), Chord(bit, NO_MAIN));
            assert!(Chord::parse(&keys).is_err());
        }
        assert!(Chord::parse_pause(&["ctrl".into(), "shift".into()]).is_err());
        for chord in [Chord(0, 0), Chord(8, NO_MAIN), Chord(3, 80)] {
            assert_eq!(Chord::unpack(chord.packed()), Some(chord));
        }
        assert_eq!(Chord::unpack(0), None);
    }

    #[test]
    fn modifier_toggles_once_on_release_but_not_after_mouse_or_combination() {
        let tap = Tap::default();
        tap.configure(8);
        let down = || tap.key(8, true, || true);
        let up = || tap.key(8, false, || true);
        assert_eq!(down(), None);
        assert_eq!(up(), Some(Chord(8, NO_MAIN)));
        assert_eq!(up(), None);
        down();
        tap.cancel();
        assert_eq!(up(), None);
        down();
        tap.key(0, true, || true);
        assert_eq!(up(), None);
        tap.key(8, true, || false);
        assert_eq!(up(), None);
        down();
        tap.configure(2);
        assert_eq!(up(), None);
    }
}
