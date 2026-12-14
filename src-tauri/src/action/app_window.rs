use crate::i18n;
use anyhow::{Result, bail};
use gesture_core::config::{WindowBehavior, WindowOptions};
use gesture_platform::{hotkey, input, shell, window};
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
use windows::Win32::System::Diagnostics::ToolHelp::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::BOOL;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Target {
    handle: usize,
    pid: u32,
}

impl Target {
    fn hwnd(self) -> HWND {
        HWND(self.handle as _)
    }

    fn shown(self) -> bool {
        unsafe { IsWindowVisible(self.hwnd()).as_bool() && !IsIconic(self.hwnd()).as_bool() }
    }

    fn valid(self) -> bool {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(self.hwnd(), Some(&mut pid)) };
        pid == self.pid
    }
}

#[derive(Default)]
struct Session {
    busy: HashSet<String>,
    last: HashMap<String, Target>,
}

static SESSION: LazyLock<Mutex<Session>> = LazyLock::new(Default::default);

struct Busy(String);
impl Drop for Busy {
    fn drop(&mut self) {
        SESSION.lock().unwrap().busy.remove(&self.0);
    }
}

fn processes(path: &str) -> Result<HashSet<u32>> {
    let mut ids = HashSet::new();
    let file = path.rsplit('\\').next().unwrap_or(path);
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as _,
            ..Default::default()
        };
        let first = Process32FirstW(snapshot, &mut entry);
        if first.is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&x| x == 0)
                    .unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..len]).eq_ignore_ascii_case(file)
                    && window::process_path(entry.th32ProcessID)
                        .is_some_and(|p| p.eq_ignore_ascii_case(path))
                {
                    ids.insert(entry.th32ProcessID);
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
        first?;
    }
    Ok(ids)
}

struct Search<'a> {
    ids: &'a HashSet<u32>,
    last: Option<Target>,
    best: Option<(u8, Target)>,
}

unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> BOOL {
    let search = unsafe { &mut *(param.0 as *mut Search<'_>) };
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if !search.ids.contains(&pid) {
        return true.into();
    }
    let target = Target {
        handle: hwnd.0 as usize,
        pid,
    };
    let rank = if Some(target) == search.last {
        4
    } else {
        unsafe {
            if GetWindow(hwnd, GW_OWNER).is_ok()
                || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0
                || GetWindowTextLengthW(hwnd) == 0
            {
                return true.into();
            }
            if target.shown() {
                3
            } else if IsIconic(hwnd).as_bool() {
                2
            } else if GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_SYSMENU.0 != 0 {
                1
            } else {
                return true.into();
            }
        }
    };
    if search.best.is_none_or(|(score, _)| rank > score) {
        search.best = Some((rank, target));
    }
    true.into()
}

fn find(ids: &HashSet<u32>, last: Option<Target>) -> Result<Option<Target>> {
    let mut search = Search {
        ids,
        last,
        best: None,
    };
    unsafe { EnumWindows(Some(collect), LPARAM(&mut search as *mut _ as isize))? };
    Ok(search.best.map(|(_, t)| t))
}

fn operate(target: Target, behavior: WindowBehavior) -> Result<bool> {
    if !target.valid() {
        return Ok(false);
    }
    let hwnd = target.hwnd();
    unsafe {
        if target.shown() {
            match behavior {
                WindowBehavior::Minimize => {
                    ShowWindowAsync(hwnd, SW_SHOWMINNOACTIVE).ok()?;
                    return Ok(true);
                }
                WindowBehavior::Close => {
                    PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0))?;
                    return Ok(true);
                }
                WindowBehavior::Activate => {}
            }
        } else {
            let cmd = if IsIconic(hwnd).as_bool() {
                SW_RESTORE
            } else {
                SW_SHOW
            };
            let _ = ShowWindowAsync(hwnd, cmd);
            for _ in 0..12 {
                if target.shown() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
        }
        if !target.valid() || !target.shown() {
            return Ok(false);
        }
        let _ = SetForegroundWindow(hwnd);
        Ok(GetForegroundWindow() == hwnd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;

    #[test]
    #[ignore = "requires a Windows desktop; uses only test-owned windows"]
    fn background_window() -> Result<()> {
        let pid = std::process::id();
        let path = window::process_path(pid).unwrap();
        let ids = processes(&path)?;
        assert!(ids.contains(&pid));
        unsafe {
            let create = || {
                CreateWindowExW(
                    WS_EX_NOACTIVATE,
                    w!("STATIC"),
                    w!("Gesture window test"),
                    WS_OVERLAPPEDWINDOW,
                    -3000,
                    -3000,
                    180,
                    100,
                    None,
                    None,
                    None,
                    None,
                )
            };
            let a = create()?;
            let b = create()?;
            let _ = ShowWindow(a, SW_SHOWNOACTIVATE);
            let _ = ShowWindow(b, SW_SHOWNOACTIVATE);
            let remembered = Target {
                handle: a.0 as usize,
                pid,
            };
            let target = find(&ids, Some(remembered))?.unwrap();
            assert_eq!(target, remembered);
            let before = GetForegroundWindow();
            operate(target, WindowBehavior::Minimize)?;
            let mut msg = MSG::default();
            let pump = |msg: &mut MSG| {
                while PeekMessageW(msg, Some(a), 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(msg);
                }
            };
            pump(&mut msg);
            assert!(IsIconic(a).as_bool());
            assert_eq!(before, GetForegroundWindow());
            let _ = ShowWindow(a, SW_SHOWNOACTIVATE);
            assert!(target.shown());
            operate(target, WindowBehavior::Close)?;
            pump(&mut msg);
            assert!(!IsWindow(Some(a)).as_bool());
            assert!(IsWindowVisible(b).as_bool());
            DestroyWindow(b)?;
        }
        Ok(())
    }

    #[test]
    #[ignore = "read-only inspection of a local AppsFolder entry"]
    fn inspect_app() -> Result<()> {
        let id = std::env::var("NG_TEST_APP_ID")?;
        let path = shell::installed_executable(&id)?;
        let ids = processes(&path)?;
        let target = find(&ids, None)?;
        println!(
            "exe={path}, processes={}, window_visible={:?}",
            ids.len(),
            target.map(Target::shown)
        );
        Ok(())
    }
}

pub(super) fn execute(
    gesture: &str,
    id: &str,
    name: &str,
    options: &WindowOptions,
    launch: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let path = shell::installed_executable(id)
        .map_err(|_| anyhow::anyhow!(i18n::t_with("a.action.noWindowTarget", &[("name", name)])))?;
    let key = path.to_lowercase();
    let last = {
        let mut state = SESSION.lock().unwrap();
        if !state.busy.insert(key.clone()) {
            return Ok(());
        }
        state.last.get(gesture).copied()
    };
    let _guard = Busy(key);
    let ids = processes(&path)?;
    if ids.is_empty() {
        launch()?;
    } else {
        if let Some(target) = find(&ids, last)? {
            if operate(target, options.behavior)? {
                SESSION
                    .lock()
                    .unwrap()
                    .last
                    .insert(gesture.to_owned(), target);
                return Ok(());
            }
            // A global toggle could hide a window that has already been restored.
            if target.shown() {
                bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
            }
        }
        if hotkey::Chord::parse(&options.wake_keys).is_err() {
            bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
        }
        input::send_hotkey(&options.wake_keys)?;
    }
    // Track the window created by the launch before another instance takes focus.
    for _ in 0..30 {
        std::thread::sleep(Duration::from_millis(100));
        if let Some(t) = find(&processes(&path)?, None)?.filter(|t| t.shown()) {
            SESSION.lock().unwrap().last.insert(gesture.to_owned(), t);
            return Ok(());
        }
    }
    if !ids.is_empty() {
        bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
    }
    Ok(())
}
