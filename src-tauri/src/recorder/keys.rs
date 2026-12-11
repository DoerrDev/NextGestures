//! 录屏时把按下的键显示在屏幕上：只读的全局键盘监听，不拦截任何按键。
//! 监听到的组合（修饰键 + 主键）以显示用的文字交给回调，由覆盖窗口负责绘制。

#[cfg(windows)]
pub(super) use imp::KeyListener;

#[cfg(windows)]
mod imp {
    use anyhow::{Context, Result};
    use std::sync::Mutex;
    use std::sync::mpsc::{self, Sender};
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, PeekMessageW,
        PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_KEYDOWN,
        WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    /// 钩子回调里只做一次 send，格式化和发给前端都放到工作线程
    static EVENTS: Mutex<Option<Sender<(u32, bool)>>> = Mutex::new(None);

    pub struct KeyListener {
        hook_thread: u32,
    }

    impl KeyListener {
        pub fn start(mut on_keys: impl FnMut(Vec<String>) + Send + 'static) -> Result<Self> {
            let (events, receiver) = mpsc::channel();
            *EVENTS.lock().unwrap() = Some(events);
            let (ready, started) = mpsc::channel();
            std::thread::Builder::new()
                .name("rec-key-hook".into())
                .spawn(move || unsafe { run(ready) })
                .context("无法启动按键监听")?;
            let hook_thread = started.recv().context("无法启动按键监听")??;
            std::thread::Builder::new()
                .name("rec-key-labels".into())
                .spawn(move || {
                    let mut mods = Modifiers::default();
                    while let Ok((vk, down)) = receiver.recv() {
                        if let Some(keys) = mods.feed(vk, down) {
                            on_keys(keys);
                        }
                    }
                })
                .context("无法启动按键监听")?;
            Ok(Self { hook_thread })
        }
    }

    impl Drop for KeyListener {
        fn drop(&mut self) {
            // 在这里同步断开通道，工作线程随之退出。不能等钩子线程退出时再清：
            // 那时下一次录制可能已经装好了新的通道，会被误清掉。
            *EVENTS.lock().unwrap() = None;
            unsafe {
                let _ = PostThreadMessageW(self.hook_thread, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }

    unsafe fn run(ready: Sender<Result<u32>>) {
        unsafe {
            let mut msg = MSG::default();
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let hook = match SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), None, 0) {
                Ok(hook) => hook,
                Err(error) => {
                    let _ = ready.send(Err(error).context("安装按键监听失败"));
                    return;
                }
            };
            let _ = ready.send(Ok(GetCurrentThreadId()));
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {}
            let _ = UnhookWindowsHookEx(hook);
        }
    }

    unsafe extern "system" fn hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            let key = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let down = match wparam.0 as u32 {
                WM_KEYDOWN | WM_SYSKEYDOWN => Some(true),
                WM_KEYUP | WM_SYSKEYUP => Some(false),
                _ => None,
            };
            if let (Some(down), Ok(events)) = (down, EVENTS.try_lock()) {
                if let Some(events) = events.as_ref() {
                    let _ = events.send((key.vkCode, down));
                }
            }
        }
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    #[derive(Default)]
    struct Modifiers {
        held: [bool; 4],
    }

    const CTRL: usize = 0;
    const ALT: usize = 1;
    const SHIFT: usize = 2;
    const WIN: usize = 3;
    const MOD_LABELS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Win"];

    fn modifier(vk: u32) -> Option<usize> {
        Some(match VIRTUAL_KEY(vk as u16) {
            VK_CONTROL | VK_LCONTROL | VK_RCONTROL => CTRL,
            VK_MENU | VK_LMENU | VK_RMENU => ALT,
            VK_SHIFT | VK_LSHIFT | VK_RSHIFT => SHIFT,
            VK_LWIN | VK_RWIN => WIN,
            _ => return None,
        })
    }

    impl Modifiers {
        /// 返回需要显示的按键；松开按键不产生显示，由前端自己淡出。
        fn feed(&mut self, vk: u32, down: bool) -> Option<Vec<String>> {
            if let Some(index) = modifier(vk) {
                self.held[index] = down;
                return down.then(|| self.labels(None));
            }
            if !down {
                return None;
            }
            label(vk).map(|key| self.labels(Some(key)))
        }

        fn labels(&self, key: Option<String>) -> Vec<String> {
            let mut keys: Vec<String> = MOD_LABELS
                .iter()
                .zip(self.held)
                .filter(|(_, held)| *held)
                .map(|(name, _)| (*name).to_string())
                .collect();
            keys.extend(key);
            keys
        }
    }

    fn label(vk: u32) -> Option<String> {
        let key = VIRTUAL_KEY(vk as u16);
        if (VK_F1.0..=VK_F24.0).contains(&key.0) {
            return Some(format!("F{}", key.0 - VK_F1.0 + 1));
        }
        if (VK_NUMPAD0.0..=VK_NUMPAD9.0).contains(&key.0) {
            return Some(format!("Num{}", key.0 - VK_NUMPAD0.0));
        }
        let name = match key {
            VK_RETURN => "Enter",
            VK_ESCAPE => "Esc",
            VK_SPACE => "Space",
            VK_TAB => "Tab",
            VK_BACK => "Backspace",
            VK_DELETE => "Del",
            VK_INSERT => "Ins",
            VK_HOME => "Home",
            VK_END => "End",
            VK_PRIOR => "PgUp",
            VK_NEXT => "PgDn",
            VK_UP => "↑",
            VK_DOWN => "↓",
            VK_LEFT => "←",
            VK_RIGHT => "→",
            VK_CAPITAL => "Caps",
            VK_NUMLOCK => "NumLock",
            VK_SCROLL => "ScrLk",
            VK_SNAPSHOT => "PrtSc",
            VK_PAUSE => "Pause",
            VK_APPS => "Menu",
            VK_MULTIPLY => "Num*",
            VK_ADD => "Num+",
            VK_SUBTRACT => "Num-",
            VK_DIVIDE => "Num/",
            VK_DECIMAL => "Num.",
            _ => {
                // 字母、数字和各种符号键：按当前键盘布局取字符
                let ch = unsafe { MapVirtualKeyW(vk, MAPVK_VK_TO_CHAR) } & 0x7fff_ffff;
                let ch = char::from_u32(ch).filter(|c| !c.is_control())?;
                return Some(ch.to_uppercase().collect());
            }
        };
        Some(name.to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        #[ignore = "injects real key presses into the desktop session"]
        fn listener_receives_injected_keys() -> Result<()> {
            let (sender, receiver) = mpsc::channel();
            let _listener = KeyListener::start(move |keys| {
                let _ = sender.send(keys);
            })?;
            let key = |vk: VIRTUAL_KEY, up: bool| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        dwFlags: if up {
                            KEYEVENTF_KEYUP
                        } else {
                            KEYBD_EVENT_FLAGS(0)
                        },
                        ..Default::default()
                    },
                },
            };
            let inputs = [key(VK_F13, false), key(VK_F13, true)];
            unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) };
            let got = receiver.recv_timeout(std::time::Duration::from_secs(2))?;
            assert_eq!(got, vec!["F13".to_string()]);
            Ok(())
        }

        #[test]
        fn shows_modifiers_with_the_main_key() {
            let mut mods = Modifiers::default();
            assert_eq!(
                mods.feed(VK_LCONTROL.0.into(), true),
                Some(vec!["Ctrl".into()])
            );
            assert_eq!(
                mods.feed(VK_LSHIFT.0.into(), true),
                Some(vec!["Ctrl".into(), "Shift".into()])
            );
            assert_eq!(
                mods.feed(0x53, true),
                Some(vec!["Ctrl".into(), "Shift".into(), "S".into()])
            );
            assert_eq!(mods.feed(0x53, false), None);
            mods.feed(VK_LCONTROL.0.into(), false);
            assert_eq!(
                mods.feed(VK_RETURN.0.into(), true),
                Some(vec!["Shift".into(), "Enter".into()])
            );
        }
    }
}

#[cfg(not(windows))]
pub(super) struct KeyListener;

#[cfg(not(windows))]
impl KeyListener {
    pub fn start(_on_keys: impl FnMut(Vec<String>) + Send + 'static) -> anyhow::Result<Self> {
        anyhow::bail!("当前系统暂不支持显示按键")
    }
}
