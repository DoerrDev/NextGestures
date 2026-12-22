//! 统计心跳 + 用户反馈：对接 SayHeyServer。
//! 所有网络失败静默（记日志），不影响主功能。

pub mod grab;
mod inbox;
pub mod media;
pub mod notify;

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread;
use std::time::{Duration, Instant};

use reqwest::blocking::{Client, RequestBuilder, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::settings_window::LABEL;
use crate::state::AppState;
use inbox::{Inbox, Message};

const APP_ID: &str = "nextgesture";
const TIMEOUT: Duration = Duration::from_secs(8);
/// 提交后服务端还要同步到别处，多等一会儿
const SUBMIT_TIMEOUT: Duration = Duration::from_secs(20);
/// 窗口反复切换时，两次查询至少隔这么久
const MIN_GAP: Duration = Duration::from_secs(10);
/// 未读数变化事件，payload 为数量
pub const UNREAD_EVENT: &str = "feedback:unread";

pub struct Backend {
    client: Client,
    machine_id: String,
    version: String,
    inbox: Inbox,
    /// 查询和确认已读互斥，避免用确认前的旧结果覆盖未读数
    sync: Mutex<()>,
    wake: Mutex<Option<Sender<Wake>>>,
}

#[derive(Clone, Copy, PartialEq)]
enum Wake {
    /// 设置窗口回到前台
    Focus,
    /// 页面刚刚请求成功，不必继续等待退避
    Recovered,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatItem {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: i64,
    pub content: String,
    #[serde(default)]
    pub attachments: Vec<media::Attachment>,
    pub created_at: String,
    #[serde(default)]
    pub user_name: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub is_read: bool,
    #[serde(default)]
    pub via: String,
}

/// 只把错误类别交给页面，细节写进日志
fn network(error: reqwest::Error) -> String {
    log::warn!("反馈请求失败: {error}");
    if error.is_timeout() {
        "timeout"
    } else if error.is_decode() {
        "invalid_response"
    } else {
        "offline"
    }
    .into()
}

fn checked(response: Response) -> Result<Response, String> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    log::warn!("反馈服务返回 {status}");
    Err(match status.as_u16() {
        403 => "forbidden",
        429 => "rate_limited",
        500.. => "server_error",
        _ => "rejected",
    }
    .into())
}

/// 正式环境只用 HTTPS，本机地址留给测试
fn secure(base: &str) -> bool {
    base.starts_with("https://")
        || ["http://127.0.0.1:", "http://localhost:"]
            .iter()
            .any(|local| {
                base.strip_prefix(local)
                    .is_some_and(|port| port.parse::<u16>().is_ok())
            })
}

impl Backend {
    pub fn new(version: String, state: PathBuf) -> Self {
        Self::with_machine(version, state, machine_id_hash())
    }

    fn with_machine(version: String, state: PathBuf, machine_id: String) -> Self {
        let client = Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("构建 HTTP 客户端失败");
        Self {
            client,
            machine_id,
            version,
            inbox: Inbox::load(state),
            sync: Mutex::new(()),
            wake: Mutex::new(None),
        }
    }

    fn base(app: &AppHandle) -> Result<String, String> {
        let state = app.state::<AppState>();
        let base = state.config.read().unwrap().settings.api_base.clone();
        let base = base.trim_end_matches('/').to_string();
        if !secure(&base) {
            log::warn!("反馈服务地址必须使用 HTTPS");
            return Err("insecure".into());
        }
        Ok(base)
    }

    fn scope(&self, base: &str) -> String {
        format!("{base}|{APP_ID}|{}", self.machine_id)
    }

    fn headers(&self, req: RequestBuilder) -> RequestBuilder {
        req.header("X-App-Id", APP_ID)
            .header("X-Machine-Id", &self.machine_id)
            .header("X-Client-Version", &self.version)
            .header("X-Client-Os", std::env::consts::OS)
    }

    fn send<T: for<'de> Deserialize<'de>>(&self, req: RequestBuilder) -> Result<T, String> {
        let response = checked(self.headers(req).send().map_err(network)?)?;
        response.json().map_err(network)
    }

    fn get<T: for<'de> Deserialize<'de>>(&self, base: &str, path: &str) -> Result<T, String> {
        self.send(self.client.get(format!("{base}{path}")))
    }

    fn post(
        &self,
        base: &str,
        path: &str,
        body: &serde_json::Value,
        timeout: Duration,
    ) -> Result<serde_json::Value, String> {
        self.send(
            self.client
                .post(format!("{base}{path}"))
                .timeout(timeout)
                .json(body),
        )
    }

    fn heartbeat(&self, base: &str) -> Result<(), String> {
        let body = serde_json::json!({
            "machine_id_hash": self.machine_id,
            "app_id": APP_ID,
            "version": self.version,
            "os": std::env::consts::OS,
        });
        self.post(base, "/api/heartbeat", &body, TIMEOUT).map(|_| ())
    }

    /// 查一次未读，返回未读数和还没提醒过的回复
    fn poll(&self, base: &str) -> Result<(usize, Vec<Message>), String> {
        #[derive(Deserialize)]
        struct Count {
            count: u32,
        }
        let _sync = self.sync.lock().unwrap();
        let _ = self.flush(base);
        let count = self
            .get::<Count>(base, "/api/messages/unread-count")?
            .count;
        let unread = if count == 0 {
            Vec::new()
        } else {
            self.get(base, "/api/messages")?
        };
        Ok(self.inbox.receive(&self.scope(base), unread))
    }

    /// 把已经看过的回复报给服务端；失败时编号留在本地，下次再报
    fn flush(&self, base: &str) -> Result<(), String> {
        let scope = self.scope(base);
        let ids = self.inbox.pending(&scope);
        if ids.is_empty() {
            return Ok(());
        }
        let body = serde_json::json!({ "ids": ids });
        self.post(base, "/api/messages/ack", &body, TIMEOUT)?;
        self.inbox.acked(&scope, &ids);
        Ok(())
    }

    fn chat(&self, base: &str) -> Result<Vec<ChatItem>, String> {
        let mut items: Vec<ChatItem> = self.get(base, "/api/chat")?;
        let pending = self.inbox.pending(&self.scope(base));
        for item in items.iter_mut().filter(|i| i.kind == "admin") {
            item.is_read |= pending.contains(&item.id);
        }
        Ok(items)
    }

    /// `after` 是提交前最后一条自己的反馈；之后出现同样内容就说明已经收到。
    fn submitted(&self, base: &str, after: i64, message: &str) -> Result<bool, String> {
        Ok(self.chat(base)?.iter().any(|item| {
            item.kind == "user" && item.id > after && item.content.trim() == message.trim()
        }))
    }

    /// 提交反馈。`retry` 表示上次结果不确定，先查历史再决定要不要重发。
    fn submit(
        &self,
        base: &str,
        name: &str,
        message: &str,
        after: i64,
        retry: bool,
    ) -> Result<(), String> {
        if retry && self.submitted(base, after, message)? {
            return Ok(());
        }
        let body = serde_json::json!({
            "name": name,
            "message": message,
            "machine_id_hash": self.machine_id,
            "app_id": APP_ID,
        });
        let result = self.post(base, "/api/feature-request", &body, SUBMIT_TIMEOUT);
        match result {
            Err(error) if uncertain(&error) => match self.submitted(base, after, message) {
                Ok(true) => Ok(()),
                _ => Err(error),
            },
            result => result.map(|_| ()),
        }
    }

    fn wake(&self, reason: Wake) {
        if let Some(sender) = &*self.wake.lock().unwrap() {
            let _ = sender.send(reason);
        }
    }
}

/// 服务端可能已经处理了请求，只是结果没有送到
fn uncertain(error: &str) -> bool {
    matches!(
        error,
        "timeout" | "offline" | "server_error" | "invalid_response"
    )
}

/// 启动：先发一次心跳，之后定时查未读（服务端会顺带记心跳）
pub fn start(app: &AppHandle) {
    notify::setup(app);
    let app = app.clone();
    let (sender, receiver) = mpsc::channel();
    *app.state::<Backend>().wake.lock().unwrap() = Some(sender);
    thread::Builder::new()
        .name("feedback-poll".into())
        .spawn(move || {
            let backend = app.state::<Backend>();
            if let Ok(base) = Backend::base(&app) {
                let _ = backend.heartbeat(&base);
            }
            let mut failures = 0u32;
            loop {
                let result = Backend::base(&app).and_then(|base| backend.poll(&base));
                let delay = match &result {
                    Ok((count, fresh)) => {
                        failures = 0;
                        let _ = app.emit(UNREAD_EVENT, count);
                        remind(&app, fresh);
                        inbox::delay(0, None)
                    }
                    Err(error) => {
                        failures += 1;
                        inbox::delay(failures, Some(error))
                    }
                };
                let checked = Instant::now();
                loop {
                    match receiver.recv_timeout(delay.saturating_sub(checked.elapsed())) {
                        Ok(Wake::Focus) if failures > 0 || checked.elapsed() < MIN_GAP => {}
                        Ok(Wake::Recovered) if failures == 0 => {}
                        Ok(_) | Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            }
        })
        .expect("启动反馈轮询线程失败");
}

/// 正在看设置窗口时用页面里的卡片，否则发系统通知
fn remind(app: &AppHandle, fresh: &[Message]) {
    let Some(last) = fresh.last() else { return };
    let watching = app
        .get_webview_window(LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
    if watching {
        let _ = app.emit_to(LABEL, "feedback:reply", (fresh.len(), &last.content));
    } else {
        notify::show(app, &last.content, fresh.len());
    }
}

pub fn focused(app: &AppHandle) {
    if let Some(backend) = app.try_state::<Backend>() {
        backend.wake(Wake::Focus);
    }
}

/// 在工作线程里执行网络请求，不占用界面线程
async fn blocking<T: Send + 'static>(
    window: WebviewWindow,
    job: impl FnOnce(&AppHandle, &Backend, &str) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    media::check_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        job(app, &app.state::<Backend>(), &Backend::base(app)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn feedback_chat(window: WebviewWindow) -> Result<Vec<ChatItem>, String> {
    blocking(window, |_, backend, base| {
        let items = backend.chat(base)?;
        backend.wake(Wake::Recovered);
        Ok(items)
    })
    .await
}

#[tauri::command]
pub async fn feedback_submit(
    window: WebviewWindow,
    name: String,
    message: String,
    after: i64,
    retry: bool,
) -> Result<(), String> {
    let length = message.trim().chars().count();
    if !(1..=64).contains(&name.chars().count()) || !(1..=4000).contains(&length) {
        return Err("rejected".into());
    }
    blocking(window, move |_, backend, base| {
        backend.submit(base, &name, message.trim(), after, retry)?;
        notify::authorize();
        Ok(())
    })
    .await
}

/// 只确认用户真正看过的回复
#[tauri::command]
pub async fn feedback_ack(window: WebviewWindow, ids: Vec<i64>) -> Result<(), String> {
    blocking(window, move |app, backend, base| {
        // 立即更新角标；确认失败的编号由轮询重试
        let left = backend.inbox.viewed(&backend.scope(base), &ids);
        let _ = app.emit(UNREAD_EVENT, left);
        let _sync = backend.sync.lock().unwrap();
        let _ = backend.flush(base);
        Ok(())
    })
    .await
}

/// sha256("nextgesture:" + 机器码)，机器码取注册表 MachineGuid（macOS 为 IOPlatformUUID），取不到退回主机名
fn machine_id_hash() -> String {
    let raw = machine_guid().unwrap_or_else(hostname);
    let digest = Sha256::digest(format!("{APP_ID}:{raw}").as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(windows)]
fn hostname() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn hostname() -> String {
    std::process::Command::new("hostname")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn machine_guid() -> Option<String> {
    let out = std::process::Command::new("ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().find(|l| l.contains("IOPlatformUUID"))?;
    let uuid = line.split('"').nth(3)?;
    (!uuid.is_empty()).then(|| uuid.to_string())
}

#[cfg(windows)]
fn machine_guid() -> Option<String> {
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        HKEY_LOCAL_MACHINE, KEY_READ, RegCloseKey, RegOpenKeyExW, RegQueryValueExW,
    };
    use windows::core::w;

    unsafe {
        let mut hkey = Default::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\Cryptography"),
            None,
            KEY_READ,
            &mut hkey,
        ) != ERROR_SUCCESS
        {
            return None;
        }
        let mut buf = [0u16; 128];
        let mut len = (buf.len() * 2) as u32;
        let ok = RegQueryValueExW(
            hkey,
            w!("MachineGuid"),
            None,
            None,
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut len),
        ) == ERROR_SUCCESS;
        let _ = RegCloseKey(hkey);
        if !ok {
            return None;
        }
        let n = (len as usize / 2).min(buf.len());
        let s = String::from_utf16_lossy(&buf[..n])
            .trim_end_matches('\0')
            .to_string();
        (!s.is_empty()).then_some(s)
    }
}

#[derive(Serialize)]
pub struct Snapshot {
    os: String,
    arch: &'static str,
    uptime: u64,
    version: &'static str,
    events: Vec<(u64, gesture_platform::diagnostics::Event)>,
}

#[tauri::command]
pub fn diagnostic_snapshot(window: tauri::WebviewWindow) -> Result<Snapshot, String> {
    if window.label() != crate::settings_window::LABEL {
        return Err("Invalid window".into());
    }
    Ok(Snapshot {
        os: system_version(),
        arch: std::env::consts::ARCH,
        uptime: gesture_platform::diagnostics::uptime_secs(),
        version: env!("CARGO_PKG_VERSION"),
        events: gesture_platform::diagnostics::snapshot(),
    })
}

#[tauri::command]
pub fn overlay_diagnostic(window: tauri::WebviewWindow, kind: String, ms: u32) {
    use gesture_platform::diagnostics::{record, Event};
    if window.label() != crate::overlay::LABEL {
        return;
    }
    match kind.as_str() {
        "lost" => record(Event::ContextLost),
        "restored" => record(Event::ContextRestored),
        "hidden" => record(Event::OverlayHidden),
        "visible" => record(Event::OverlayVisible),
        "delay" if ms >= 250 => record(Event::FrameDelay { ms }),
        _ => {}
    }
}

#[cfg(target_os = "macos")]
fn system_version() -> String {
    let v = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    format!("macOS {}.{}.{}", v.majorVersion, v.minorVersion, v.patchVersion)
}

#[cfg(windows)]
fn system_version() -> String {
    "Windows".into()
}

#[cfg(target_os = "macos")]
pub fn watch_system(app: &tauri::AppHandle) {
    use gesture_platform::diagnostics::{record, Event};
    unsafe extern "C" {
        fn ng_watch_system(
            power: extern "C" fn(u32),
            display: extern "C" fn(u32, u32, u32, u32, u32),
        );
    }
    static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
    let _ = APP.set(app.clone());
    extern "C" fn power(event: u32) {
        let (event, woke) = match event {
            0 => (Event::Sleep, false),
            1 => (Event::Wake, true),
            2 => (Event::ScreenSleep, false),
            3 => (Event::ScreenWake, true),
            _ => (Event::Unlock, true),
        };
        record(event);
        if woke && let Some(app) = APP.get() {
            crate::overlay::refresh(app);
        }
    }
    extern "C" fn display(count: u32, index: u32, width: u32, height: u32, scale: u32) {
        record(if index == 0 {
            Event::Displays { count }
        } else {
            Event::Screen { index, width, height, scale }
        });
    }
    // AppKit observers are registered on the main thread with static callbacks.
    unsafe { ng_watch_system(power, display) };
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn trail_summary(
    window: tauri::WebviewWindow,
    id: u32,
    received: u32,
    drawn: u32,
    replaced: bool,
    frames: u32,
    delay: u32,
    hidden: bool,
) {
    use gesture_platform::diagnostics::{record, Event};
    if window.label() == crate::overlay::LABEL && id != 0 && drawn <= received {
        record(Event::Render { id, received, drawn, replaced, frames, delay, hidden });
    }
}

#[cfg(test)]
mod tests;
