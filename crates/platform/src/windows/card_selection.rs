use std::io::Write;
use std::sync::Mutex;
use std::thread::sleep;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, ensure};
use crate::input;
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND, WPARAM, LPARAM};
use windows::Win32::System::{DataExchange::*, Memory::*};
use windows::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};
use windows::core::w;

const UNICODE_TEXT: u32 = 13;

/// 剪贴板所有者：常驻的隐藏消息窗口，不依赖任何 Tauri 窗口是否存在。
/// 窗口随创建线程存亡，因此放在专用线程里并跑消息循环。
pub fn clipboard_owner() -> Result<usize> {
    use std::sync::OnceLock;
    static OWNER: OnceLock<usize> = OnceLock::new();
    if let Some(owner) = OWNER.get() {
        return Ok(*owner);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("clipboard-owner".into())
        .spawn(move || unsafe {
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!("NextGesturesClipboardOwner"),
                WINDOW_STYLE::default(),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            );
            let _ = tx.send(hwnd.map(|h| h.0 as usize).map_err(|e| e.to_string()));
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = DispatchMessageW(&msg);
            }
        })?;
    let owner = rx
        .recv()
        .context("剪贴板所有者线程启动失败")?
        .map_err(|e| anyhow::anyhow!("创建剪贴板所有者窗口失败: {e}"))?;
    Ok(*OWNER.get_or_init(|| owner))
}
static CLIPBOARD_ACCESS: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Target {
    foreground: usize,
    focus: usize,
}

impl Target {
    pub fn current() -> Option<Self> {
        unsafe {
            let foreground = GetForegroundWindow();
            if foreground.0.is_null() {
                return None;
            }
            let thread = GetWindowThreadProcessId(foreground, None);
            let mut info = GUITHREADINFO {
                cbSize: size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            GetGUIThreadInfo(thread, &mut info).ok()?;
            Some(Self {
                foreground: foreground.0 as usize,
                focus: info.hwndFocus.0 as usize,
            })
        }
    }

    pub fn foreground(self) -> usize {
        self.foreground
    }

    pub fn is_current(self) -> bool {
        Self::current() == Some(self)
    }

    // Win32 Edit and RichEdit expose exact selection offsets and a read-only style,
    // so they get a precise "selection unchanged" token. Every other control
    // (browsers, Electron, Office, Qt...) has no such API: paste into it as long
    // as the same window still has focus; the token is then a constant.
    pub fn writable_range(self) -> Option<usize> {
        unsafe {
            if !self.is_current() { return None; }
            let hwnd = HWND(self.focus as _);
            if hwnd.0.is_null() { return Some(0); }
            let mut name = [0u16; 64];
            let len = GetClassNameW(hwnd, &mut name) as usize;
            let class = String::from_utf16_lossy(&name[..len]).to_ascii_lowercase();
            if !(class == "edit" || class.starts_with("richedit")) {
                return Some(0);
            }
            if GetWindowLongW(hwnd, GWL_STYLE) as u32 & ES_READONLY as u32 != 0
                || !IsWindowEnabled(hwnd).as_bool() { return None; }
            let mut range = 0usize;
            let sent = SendMessageTimeoutW(hwnd, 0x00b0 /* EM_GETSEL */, WPARAM(0), LPARAM(0),
                SMTO_ABORTIFHUNG, 150, Some(&mut range));
            (sent.0 != 0 && range as u32 != u32::MAX && (range & 0xffff) < ((range >> 16) & 0xffff)).then_some(range)
        }
    }

    fn clipboard_ownership(self) -> ClipboardOwnership {
        unsafe {
            let owner = GetClipboardOwner().ok();
            let (mut owner_pid, mut foreground_pid, mut focus_pid) = (0, 0, 0);
            if let Some(owner) = owner {
                GetWindowThreadProcessId(owner, Some(&mut owner_pid));
            }
            GetWindowThreadProcessId(HWND(self.foreground as _), Some(&mut foreground_pid));
            if self.focus != 0 {
                GetWindowThreadProcessId(HWND(self.focus as _), Some(&mut focus_pid));
            }
            let owner_ancestors = if owner_pid != 0
                && owner_pid != foreground_pid
                && owner_pid != focus_pid
            {
                process_ancestors(owner_pid)
            } else {
                Vec::new()
            };
            ClipboardOwnership { owner_pid, foreground_pid, focus_pid, owner_ancestors }
        }
    }
}

struct ClipboardOwnership {
    owner_pid: u32,
    foreground_pid: u32,
    focus_pid: u32,
    /// 所有者进程的祖先链（父、祖父……）。WebView2/CEF/Electron 宿主把复制交给
    /// 自己启动的浏览器子进程完成，剪贴板所有者就是这些子进程。
    owner_ancestors: Vec<u32>,
}

impl ClipboardOwnership {
    fn matches_target(&self) -> bool {
        let is_target = |pid: u32| pid != 0 && (pid == self.foreground_pid || pid == self.focus_pid);
        self.owner_pid != 0
            && (is_target(self.owner_pid) || self.owner_ancestors.iter().any(|&pid| is_target(pid)))
    }
}

/// 向上追溯最多 4 层父进程。父 PID 可能已退出并被复用，
/// 因此要求父进程的创建时间不晚于子进程，否则停止追溯。
fn process_ancestors(pid: u32) -> Vec<u32> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    let mut parents = std::collections::HashMap::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return Vec::new();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut next = Process32FirstW(snapshot, &mut entry);
        while next.is_ok() {
            parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            next = Process32NextW(snapshot, &mut entry);
        }
        let _ = CloseHandle(snapshot);
    }
    let mut ancestors = Vec::new();
    let mut child = pid;
    let Some(mut child_created) = process_creation_time(child) else {
        return ancestors;
    };
    for _ in 0..4 {
        let Some(&parent) = parents.get(&child) else { break };
        if parent == 0 || parent == child {
            break;
        }
        let Some(parent_created) = process_creation_time(parent) else { break };
        if parent_created > child_created {
            break;
        }
        ancestors.push(parent);
        child = parent;
        child_created = parent_created;
    }
    ancestors
}

fn process_creation_time(pid: u32) -> Option<u64> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut created, mut exited, mut kernel, mut user) =
            (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let result = GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user);
        let _ = CloseHandle(handle);
        result.ok()?;
        Some((u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
    }
}

#[derive(Default)]
struct CaptureTrace {
    original_sequence: Option<u32>,
    changed: Option<(u32, u128)>,
    checked: Option<(u32, ClipboardOwnership)>,
}

impl CaptureTrace {
    fn write(&self, path: &std::ffi::OsStr, started: Instant, result: &Result<String>) {
        let format_process = |pid| {
            let name = crate::window::process_exe_name(pid).unwrap_or_default();
            format!("{pid}/{name}")
        };
        let checked = self.checked.as_ref().map(|(sequence, ownership)| {
            format!(
                "checked_seq={sequence} owner={} owner_ancestors={:?} foreground={} focus={} owner_matches={}",
                format_process(ownership.owner_pid),
                ownership.owner_ancestors,
                format_process(ownership.foreground_pid),
                format_process(ownership.focus_pid),
                ownership.matches_target(),
            )
        });
        let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
        let outcome = match result {
            Ok(_) => "ok".to_owned(),
            Err(error) => format!("error: {error}"),
        };
        let line = format!(
            "utc_epoch_ms={timestamp} pid={} elapsed_ms={} original_seq={:?} first_change_seq_and_ms={:?} {} outcome={outcome:?}\n",
            std::process::id(),
            started.elapsed().as_millis(),
            self.original_sequence,
            self.changed,
            checked.as_deref().unwrap_or("ownership_check=not_reached"),
        );
        let written = std::fs::OpenOptions::new().create(true).append(true).open(path)
            .and_then(|mut file| file.write_all(line.as_bytes()));
        if let Err(error) = written {
            log::warn!("写入取词诊断日志失败: {error}");
        }
    }
}

struct Clipboard;

impl Clipboard {
    fn open(owner: HWND) -> Result<Self> {
        for _ in 0..12 {
            if unsafe { OpenClipboard(Some(owner)) }.is_ok() {
                return Ok(Self);
            }
            sleep(Duration::from_millis(15));
        }
        anyhow::bail!("剪贴板正被占用，请稍后重试")
    }

    fn snapshot(&self) -> Result<Snapshot> {
        let mut saved = Vec::new();
        let mut remaining = 64 * 1024 * 1024;
        unsafe {
            let mut format = EnumClipboardFormats(0);
            while format != 0 {
                // GDI/私有句柄不能按字节复制。位图还有可完整保存的 DIB 格式。
                if !matches!(format, 2 | 3 | 9 | 14 | 0x80..=0x8f | 0x200..=0x3ff) {
                    let handle = GetClipboardData(format)
                        .with_context(|| format!("读取剪贴板格式 {format:#x} 失败"))?;
                    let memory = HGLOBAL(handle.0);
                    let len = GlobalSize(memory);
                    ensure!(len <= remaining, "当前剪贴板内容过大，请先清理后重试");
                    let bytes = GlobalLock(memory);
                    ensure!(!bytes.is_null(), "锁定剪贴板格式 {format:#x} 失败");
                    let data = std::slice::from_raw_parts(bytes.cast::<u8>(), len).to_vec();
                    let _ = GlobalUnlock(memory);
                    saved.push((format, data));
                    remaining -= len;
                }
                format = EnumClipboardFormats(format);
            }
        }
        Ok(Snapshot(saved))
    }

    fn read_text(&self) -> Option<String> {
        unsafe {
            let memory = HGLOBAL(GetClipboardData(UNICODE_TEXT).ok()?.0);
            let len = GlobalSize(memory) / size_of::<u16>();
            let text = GlobalLock(memory).cast::<u16>();
            if text.is_null() {
                return None;
            }
            let units = std::slice::from_raw_parts(text, len);
            let end = units.iter().position(|unit| *unit == 0).unwrap_or(len);
            let value = String::from_utf16_lossy(&units[..end]);
            let _ = GlobalUnlock(memory);
            Some(value)
        }
    }

    fn put(&self, format: u32, bytes: &[u8]) -> Result<()> {
        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1))?;
            let data = GlobalLock(memory).cast::<u8>();
            if data.is_null() {
                let _ = GlobalFree(Some(memory));
                anyhow::bail!("分配剪贴板内存失败");
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), data, bytes.len());
            let _ = GlobalUnlock(memory);
            if let Err(error) = SetClipboardData(format, Some(HANDLE(memory.0))) {
                let _ = GlobalFree(Some(memory));
                return Err(error.into());
            }
        }
        Ok(())
    }

    fn write_text(&self, text: &str, temporary: bool) -> Result<()> {
        let normalized = text.replace("\r\n", "\n").replace('\n', "\r\n");
        let bytes: Vec<_> = normalized
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect();
        unsafe { EmptyClipboard()? };
        self.put(UNICODE_TEXT, &bytes)?;
        if temporary {
            self.exclude_from_history();
        }
        Ok(())
    }

    fn exclude_from_history(&self) {
        let format =
            unsafe { RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")) };
        if format != 0 {
            let _ = self.put(format, &[0; 4]);
        }
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

struct Snapshot(Vec<(u32, Vec<u8>)>);

impl Snapshot {
    fn restore(self, clipboard: &Clipboard) -> Result<()> {
        unsafe { EmptyClipboard()? };
        for (format, data) in self.0 {
            clipboard.put(format, &data)
                .with_context(|| format!("恢复剪贴板格式 {format:#x} 失败"))?;
        }
        clipboard.exclude_from_history();
        Ok(())
    }
}

fn sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

fn modifiers_released() -> bool {
    let deadline = Instant::now() + Duration::from_millis(700);
    loop {
        if ![VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
            .iter()
            .any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0)
        {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        sleep(Duration::from_millis(15));
    }
}

/// Auto mode must never synthesize Copy: some editors copy the current line at a caret.
pub fn selected_text(target: Target) -> Option<String> {
    direct_selection(target)
}

pub fn capture(owner: usize, target: Target) -> Result<String> {
    let Some(path) = std::env::var_os("NEXTGESTURES_SELECTION_TRACE") else {
        return capture_inner(owner, target, None);
    };
    let started = Instant::now();
    let mut trace = CaptureTrace::default();
    let result = capture_inner(owner, target, Some((&mut trace, started)));
    trace.write(&path, started, &result);
    result
}

enum CaptureStart {
    Copy(Snapshot, u32),
    Direct(String),
}

fn prepare_capture(
    mut snapshot: impl FnMut() -> Result<(Snapshot, u32)>,
    direct: impl FnOnce() -> Option<String>,
    current: impl Fn() -> bool,
) -> Result<CaptureStart> {
    // Release the clipboard between attempts so a VM clipboard bridge can publish data.
    let mut backup = snapshot();
    if backup.as_ref().is_err_and(|e| e.is::<windows::core::Error>()) {
        sleep(Duration::from_millis(50));
        ensure!(current(), "取词过程中窗口已切换");
        backup = snapshot();
    }
    match backup {
        Ok((saved, seq)) => Ok(CaptureStart::Copy(saved, seq)),
        Err(error) => {
            log::warn!("剪贴板备份失败，尝试直接读取选区: {error:#}");
            ensure!(current(), "取词过程中窗口已切换");
            let text = direct();
            ensure!(current(), "取词过程中窗口已切换");
            // Never send Ctrl+C with a partial backup.
            text.map(CaptureStart::Direct).ok_or(error)
        }
    }
}

fn direct_selection(target: Target) -> Option<String> {
    // UI Automation providers can block; don't let one stall the AI worker.
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("selection-uia".into())
        .spawn(move || {
            if target.is_current() {
                let _ = tx.send(super::focused_selection());
            }
        })
        .ok()?;
    rx.recv_timeout(Duration::from_millis(800)).ok()?
}

fn capture_inner(
    owner: usize,
    target: Target,
    mut trace: Option<(&mut CaptureTrace, Instant)>,
) -> Result<String> {
    let _access = CLIPBOARD_ACCESS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    ensure!(
        modifiers_released() && target.is_current(),
        "选区所在窗口已切换或修饰键仍按下"
    );
    let owner = HWND(owner as _);
    let (snapshot, original_sequence) = match prepare_capture(
        || {
            let clipboard = Clipboard::open(owner)?;
            Ok((clipboard.snapshot()?, sequence()))
        },
        || direct_selection(target),
        || target.is_current(),
    )? {
        CaptureStart::Copy(saved, seq) => (saved, seq),
        CaptureStart::Direct(text) => return Ok(text),
    };
    if let Some((trace, _)) = &mut trace {
        trace.original_sequence = Some(original_sequence);
    }
    ensure!(
        target.is_current() && sequence() == original_sequence,
        "取词过程中窗口或剪贴板已变化"
    );
    input::send_hotkey(&["ctrl".into(), "c".into()])?;
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        let observed_sequence = sequence();
        if observed_sequence != original_sequence {
            if let Some((trace, started)) = &mut trace {
                trace.changed = Some((observed_sequence, started.elapsed().as_millis()));
            }
            // 等待目标程序提交 Unicode 和富文本格式。
            sleep(Duration::from_millis(40));
            let clipboard = Clipboard::open(owner)?;
            let ownership = target.clipboard_ownership();
            let matches_target = ownership.matches_target();
            if let Some((trace, _)) = &mut trace {
                trace.checked = Some((sequence(), ownership));
            }
            ensure!(matches_target, "剪贴板已被其他程序更新，请重试");
            let text = clipboard.read_text();
            snapshot.restore(&clipboard).context("恢复原剪贴板失败，请重新复制后重试")?;
            ensure!(target.is_current(), "取词过程中窗口已切换");
            return text
                .filter(|text| !text.trim().is_empty())
                .context(crate::card_input::EmptySelection);
        }
        sleep(Duration::from_millis(10));
    }
    anyhow::bail!(crate::card_input::EmptySelection)
}

pub fn replace(
    owner: usize,
    target: Target,
    original: &str,
    result: &str,
    active: impl Fn() -> bool,
) -> Result<bool> {
    if !active() || !target.is_current() {
        return Ok(false);
    }
    if capture(owner, target).as_deref().ok() != Some(original) {
        return Ok(false);
    }
    if !active() || !modifiers_released() || !target.is_current() {
        return Ok(false);
    }
    let sent = {
        let _access = CLIPBOARD_ACCESS
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if !target.is_current() {
            return Ok(false);
        }
        let hwnd = HWND(owner as _);
        let snapshot = {
            let clipboard = Clipboard::open(hwnd)?;
            let snapshot = clipboard.snapshot()?;
            if let Err(error) = clipboard.write_text(result, true) {
                let _ = snapshot.restore(&clipboard);
                return Err(error);
            }
            snapshot
        };
        // Windows updates the sequence when CloseClipboard publishes our write.
        let paste_sequence = sequence();
        let still_ours =
            || unsafe { GetClipboardOwner() }.ok() == Some(hwnd) && sequence() == paste_sequence;
        let paste = if active() && target.is_current() && still_ours() {
            input::send_hotkey(&["ctrl".into(), "v".into()]).map(|()| true)
        } else {
            Ok(false)
        };
        if paste.as_ref().is_ok_and(|sent| *sent) {
            sleep(Duration::from_millis(500));
        }
        let clipboard = Clipboard::open(hwnd)?;
        if still_ours() {
            snapshot.restore(&clipboard)?;
        }
        paste?
    };
    // 回读校验：粘贴成功后选区会折叠；只读区域里原文仍被选中，此时按失败处理以便弹出结果。
    // 取词出错（无选区、窗口切换等）无法证明失败，按成功处理。
    Ok(sent && !still_selected(owner, target, original))
}

fn still_selected(owner: usize, target: Target, original: &str) -> bool {
    capture(owner, target).as_deref().ok() == Some(original)
}

pub fn copy_result(owner: usize, text: &str) -> Result<()> {
    let _access = CLIPBOARD_ACCESS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    Clipboard::open(HWND(owner as _))?.write_text(text, false)
}

/// 把文字留在剪贴板里（粘贴没生效时用户还能手动 Ctrl+V），再向原窗口发送 Ctrl+V。
/// 原窗口已不在前台或修饰键仍按着时只复制，返回 false。
pub fn paste_result(owner: usize, target: Target, text: &str) -> Result<bool> {
    copy_result(owner, text)?;
    if !modifiers_released() || !target.is_current() {
        return Ok(false);
    }
    input::send_hotkey(&["ctrl".into(), "v".into()])?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::{CaptureStart, ClipboardOwnership, Snapshot, prepare_capture};

    fn unavailable_format() -> anyhow::Result<(Snapshot, u32)> {
        let zero = windows::core::Error::from_hresult(windows::core::HRESULT(0));
        Err(anyhow::Error::new(zero).context("读取剪贴板格式 0xc123 失败"))
    }

    #[test]
    fn normal_snapshot_never_calls_uia() {
        let result = prepare_capture(
            || Ok((Snapshot(vec![]), 42)),
            || panic!("unexpected UIA"),
            || true,
        );
        assert!(matches!(result, Ok(CaptureStart::Copy(_, 42))));
    }

    #[test]
    fn delayed_format_retries_with_fresh_snapshot_and_sequence() {
        let mut attempts = 0;
        let result = prepare_capture(
            || {
                attempts += 1;
                if attempts == 1 {
                    return unavailable_format();
                }
                Ok((Snapshot(vec![(13, vec![1, 2])]), 43))
            },
            || panic!("unexpected UIA"),
            || true,
        );
        assert_eq!(attempts, 2);
        assert!(matches!(result, Ok(CaptureStart::Copy(saved, 43)) if saved.0.len() == 1));
    }

    #[test]
    fn zero_error_uses_selection_without_copying() {
        let result = prepare_capture(unavailable_format, || Some(" hello ".into()), || true);
        assert!(matches!(result, Ok(CaptureStart::Direct(text)) if text == " hello "));
    }

    #[test]
    fn failed_uia_preserves_format_context_not_success_message() {
        let result = prepare_capture(unavailable_format, || None, || true);
        assert_eq!(result.err().unwrap().to_string(), "读取剪贴板格式 0xc123 失败");
    }

    #[test]
    fn changed_target_discards_direct_selection() {
        let current = std::cell::Cell::new(true);
        let result = prepare_capture(
            || anyhow::bail!("剪贴板正被占用"),
            || {
                current.set(false);
                Some("other window".into())
            },
            || current.get(),
        );
        assert_eq!(result.err().unwrap().to_string(), "取词过程中窗口已切换");
    }

    fn ownership(owner_pid: u32, owner_ancestors: Vec<u32>) -> ClipboardOwnership {
        ClipboardOwnership { owner_pid, foreground_pid: 38428, focus_pid: 38428, owner_ancestors }
    }

    #[test]
    fn owner_in_target_process_tree_matches() {
        assert!(ownership(38428, vec![]).matches_target());
        // WhatsApp.Root.exe -> msedgewebview2.exe 持有剪贴板
        assert!(ownership(28424, vec![38428, 1000]).matches_target());
        assert!(ownership(28424, vec![5555, 38428]).matches_target());
    }

    #[test]
    fn unrelated_owner_does_not_match() {
        assert!(!ownership(0, vec![]).matches_target());
        assert!(!ownership(28424, vec![]).matches_target());
        assert!(!ownership(28424, vec![1000, 4]).matches_target());
    }
}
