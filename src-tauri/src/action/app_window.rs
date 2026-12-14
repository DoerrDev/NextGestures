use crate::i18n;
use anyhow::{Result, bail};
use gesture_core::config::{WindowBehavior, WindowOptions};
use gesture_platform::{hotkey, input, shell, window};
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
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

    fn cloaked(self) -> bool {
        let mut flags = 0u32;
        unsafe {
            DwmGetWindowAttribute(
                self.hwnd(),
                DWMWA_CLOAKED,
                std::ptr::from_mut(&mut flags).cast(),
                size_of::<u32>() as u32,
            )
            .is_ok()
                && flags != 0
        }
    }

    fn shown(self) -> bool {
        unsafe {
            IsWindowVisible(self.hwnd()).as_bool()
                && !IsIconic(self.hwnd()).as_bool()
                && !self.cloaked()
        }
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
    prefer_wechat: bool,
    best: Option<(u8, Target)>,
}

fn wechat_main(hwnd: HWND) -> bool {
    let mut buf = [0u16; 80];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    let class = String::from_utf16_lossy(&buf[..n as usize]);
    if class == "WeChatMainWndForPC" {
        return true;
    }
    if !class.starts_with("Qt") || !class.ends_with("QWindowIcon") {
        return false;
    }
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    matches!(
        String::from_utf16_lossy(&buf[..n as usize]).as_str(),
        "Weixin" | "WeChat" | "微信"
    )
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
    let rank = if search.prefer_wechat {
        // Weixin's hidden Qt main window has no WS_SYSMENU. Ignore tray helpers and chats.
        if !wechat_main(hwnd) || unsafe { GetWindow(hwnd, GW_OWNER).is_ok() } {
            return true.into();
        }
        if Some(target) == search.last {
            6
        } else if target.shown() {
            5
        } else {
            4
        }
    } else if Some(target) == search.last {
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

fn find(ids: &HashSet<u32>, last: Option<Target>, prefer_wechat: bool) -> Result<Option<Target>> {
    let mut search = Search {
        ids,
        last,
        prefer_wechat,
        best: None,
    };
    unsafe { EnumWindows(Some(collect), LPARAM(&mut search as *mut _ as isize))? };
    Ok(search.best.map(|(_, t)| t))
}

// Let Qt restore its own tray state; SW_SHOW alone can expose a stale frame.
fn invoke_wechat_tray() -> bool {
    use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{AccessibleObjectFromWindow, IAccessible};
    use windows::core::{Interface, w};

    fn press(toolbar: HWND) -> windows::core::Result<bool> {
        unsafe {
            let mut raw = std::ptr::null_mut();
            AccessibleObjectFromWindow(
                toolbar,
                OBJID_CLIENT.0 as u32,
                &IAccessible::IID,
                &mut raw,
            )?;
            if raw.is_null() {
                return Ok(false);
            }
            let icons = IAccessible::from_raw(raw);
            for index in 1..=icons.accChildCount()? {
                let child = VARIANT::from(index);
                if let Ok(name) = icons.get_accName(&child)
                    && matches!(name.to_string().as_str(), "Weixin" | "WeChat" | "微信")
                {
                    icons.accDoDefaultAction(&child)?;
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return false;
        }
        let pager = FindWindowW(w!("Shell_TrayWnd"), None)
            .and_then(|h| FindWindowExW(Some(h), None, w!("TrayNotifyWnd"), None))
            .and_then(|h| FindWindowExW(Some(h), None, w!("SysPager"), None));
        let overflow = FindWindowW(w!("NotifyIconOverflowWindow"), None);
        let invoked = [pager, overflow].into_iter().flatten().any(|h| {
            FindWindowExW(Some(h), None, w!("ToolbarWindow32"), None)
                .and_then(press)
                .unwrap_or(false)
        });
        CoUninitialize();
        invoked
    }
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
        } else if target.cloaked() {
            // Showing a tray window behind the app's back can leave it focused but invisible.
            return Ok(false);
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
        if GetForegroundWindow() != hwnd && !SetForegroundWindow(hwnd).as_bool() {
            use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
            let current = GetCurrentThreadId();
            let foreground = GetWindowThreadProcessId(GetForegroundWindow(), None);
            if foreground != 0
                && foreground != current
                && AttachThreadInput(current, foreground, true).as_bool()
            {
                let _ = SetForegroundWindow(hwnd);
                let _ = AttachThreadInput(current, foreground, false);
            }
        }
        for _ in 0..10 {
            if GetForegroundWindow() == hwnd && target.shown() {
                return Ok(true);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Ok(false)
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
            let target = find(&ids, Some(remembered), false)?.unwrap();
            assert!(find(&ids, None, true)?.is_none());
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
        let target = find(&ids, None, is_wechat(&path))?;
        println!(
            "exe={path}, processes={}, window_visible={:?}",
            ids.len(),
            target.map(Target::shown)
        );
        Ok(())
    }
}

fn is_wechat(path: &str) -> bool {
    let exe = path.rsplit('\\').next().unwrap_or(path);
    exe.eq_ignore_ascii_case("Weixin.exe") || exe.eq_ignore_ascii_case("WeChat.exe")
}

#[test]
#[ignore = "requires WeChat configured to close to tray"]
fn wechat_tray_cycles() -> Result<()> {
    let id = std::env::var("NG_TEST_APP_ID")?;
    let path = shell::installed_executable(&id)?;
    assert!(is_wechat(&path));
    let ids = processes(&path)?;
    let options = WindowOptions {
        behavior: WindowBehavior::Close,
        wake_keys: vec![],
    };
    let fire = || {
        execute("cycle", &id, "WeChat", &options, || {
            bail!("unexpected launch")
        })
    };
    for cycle in 1..=3 {
        let t = find(&ids, None, true)?.unwrap();
        if t.shown() {
            fire()?;
            std::thread::sleep(Duration::from_millis(500));
            assert!(!t.shown());
        }
        fire()?;
        std::thread::sleep(Duration::from_millis(350));
        let t = find(&ids, None, true)?.unwrap();
        assert!(t.shown());
        assert!(!unsafe { IsHungAppWindow(t.hwnd()) }.as_bool());
        assert_eq!(unsafe { GetForegroundWindow() }, t.hwnd());
        println!("cycle {cycle}: visible and foreground, pid={}", t.pid);
    }
    Ok(())
}

#[test]
#[ignore = "brings an existing WeChat main window to the foreground"]
fn activate_existing_wechat() -> Result<()> {
    let id = std::env::var("NG_TEST_APP_ID")?;
    assert!(is_wechat(&shell::installed_executable(&id)?));
    execute(
        "test-wechat",
        &id,
        "WeChat",
        &WindowOptions {
            behavior: WindowBehavior::Activate,
            wake_keys: vec![],
        },
        || bail!("no running WeChat instance"),
    )?;
    let target = SESSION.lock().unwrap().last["test-wechat"];
    assert!(target.shown() && wechat_main(target.hwnd()));
    assert_eq!(unsafe { GetForegroundWindow() }, target.hwnd());
    Ok(())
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
    let target = if ids.is_empty() {
        None
    } else {
        find(&ids, last, is_wechat(&path))?
    };
    // Telegram's tray window is managed by Qt. SW_SHOW can make it visible to
    // Win32 but leave it cloaked by DWM. Let the existing instance restore it.
    let telegram_tray = id.eq_ignore_ascii_case("Telegram.TelegramDesktop")
        && options.wake_keys.is_empty()
        && target.is_none_or(|t| t.cloaked() || !unsafe { IsWindowVisible(t.hwnd()).as_bool() });
    let wechat_tray = is_wechat(&path)
        && target.is_none_or(|t| t.cloaked() || !unsafe { IsWindowVisible(t.hwnd()).as_bool() });
    if ids.is_empty() || telegram_tray {
        launch()?;
    } else if wechat_tray {
        if !invoke_wechat_tray() {
            if hotkey::Chord::parse(&options.wake_keys).is_err() {
                bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
            }
            input::send_hotkey(&options.wake_keys)?;
        }
    } else {
        if let Some(target) = target {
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
        if let Some(t) = find(&processes(&path)?, None, is_wechat(&path))?.filter(|t| t.shown()) {
            if wechat_tray && !ids.is_empty() {
                // Wait for Explorer to finish restoring focus after the tray action.
                std::thread::sleep(Duration::from_millis(350));
                if !t.valid() || !t.shown() || !operate(t, WindowBehavior::Activate)? {
                    bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
                }
            }
            SESSION.lock().unwrap().last.insert(gesture.to_owned(), t);
            return Ok(());
        }
    }
    if !ids.is_empty() {
        bail!(i18n::t_with("a.action.wakeFailed", &[("name", name)]));
    }
    Ok(())
}
