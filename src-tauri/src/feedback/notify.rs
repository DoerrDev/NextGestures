//! 开发者回复的系统通知；没有权限或系统不支持时退回应用自己的提示。
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

use tauri::{AppHandle, Emitter};

use crate::{i18n, settings_window};

/// 点了通知但设置页还没加载完，等页面来取
static OPEN: AtomicBool = AtomicBool::new(false);

pub fn show(app: &AppHandle, content: &str, count: usize) {
    let title = if count > 1 {
        i18n::t("feedback.replies").replace("{}", &count.to_string())
    } else {
        i18n::t("feedback.reply").to_string()
    };
    platform::show(app, &title, &preview(content));
}

/// 通知里只放一行摘要
fn preview(content: &str) -> String {
    let line = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= 120 {
        return line;
    }
    line.chars().take(119).chain(['…']).collect()
}

fn open(app: &AppHandle) {
    OPEN.store(true, Relaxed);
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        settings_window::show(&handle);
        let _ = handle.emit_to(settings_window::LABEL, "feedback:open", ());
    });
}

fn fallback(app: &AppHandle) {
    crate::engine::toast(app, i18n::t("feedback.reply"));
}

#[tauri::command]
pub fn feedback_take_open(window: tauri::WebviewWindow) -> bool {
    window.label() == settings_window::LABEL && OPEN.swap(false, Relaxed)
}

pub use platform::{authorize, setup};

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::Mutex;
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{
        NotificationSetting, ToastNotification, ToastNotificationManager,
    };
    use windows::core::HSTRING;

    /// 通知对象释放后就收不到点击，所以要留着最近一条
    static LAST: Mutex<Option<ToastNotification>> = Mutex::new(None);

    pub fn setup(_: &AppHandle) {}
    pub fn authorize() {}

    pub fn show(app: &AppHandle, title: &str, body: &str) {
        match send(app, title, body) {
            Ok(true) => {}
            Ok(false) => fallback(app),
            Err(error) => {
                log::warn!("发送系统通知失败: {error}");
                fallback(app);
            }
        }
    }

    pub fn document(title: &str, body: &str) -> windows::core::Result<XmlDocument> {
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from(
            "<toast><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual></toast>",
        ))?;
        let texts = xml.GetElementsByTagName(&HSTRING::from("text"))?;
        for (i, value) in [title, body].into_iter().enumerate() {
            // 作为文本节点写入，回复里的标签不会被解析
            let node = xml.CreateTextNode(&HSTRING::from(value))?;
            texts.Item(i as u32)?.AppendChild(&node)?;
        }
        Ok(xml)
    }

    fn send(app: &AppHandle, title: &str, body: &str) -> windows::core::Result<bool> {
        // 安装程序创建的快捷方式使用同一个 AppUserModelID
        let id = HSTRING::from(app.config().identifier.as_str());
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&id)?;
        if notifier.Setting()? != NotificationSetting::Enabled {
            return Ok(false);
        }
        let toast = ToastNotification::CreateToastNotification(&document(title, body)?)?;
        let handle = app.clone();
        toast.Activated(&TypedEventHandler::new(move |_, _| {
            open(&handle);
            Ok(())
        }))?;
        notifier.Show(&toast)?;
        *LAST.lock().unwrap() = Some(toast);
        Ok(true)
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::ffi::{CString, c_char};
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    unsafe extern "C" {
        fn ng_notify_setup(open: extern "C" fn());
        fn ng_notify_authorize();
        fn ng_notify(title: *const c_char, body: *const c_char, result: extern "C" fn(bool));
    }

    extern "C" fn opened() {
        if let Some(app) = APP.get() {
            open(app);
        }
    }
    extern "C" fn finished(shown: bool) {
        if !shown && let Some(app) = APP.get() {
            fallback(app);
        }
    }

    pub fn setup(app: &AppHandle) {
        let _ = APP.set(app.clone());
        unsafe { ng_notify_setup(opened) };
    }

    /// 用户提交过反馈后再询问，这时能看懂为什么需要通知
    pub fn authorize() {
        unsafe { ng_notify_authorize() };
    }

    pub fn show(app: &AppHandle, title: &str, body: &str) {
        let text = |s: &str| CString::new(s.replace('\0', ""));
        let (Ok(title), Ok(body)) = (text(title), text(body)) else {
            return fallback(app);
        };
        // 字符串在函数返回前已复制
        unsafe { ng_notify(title.as_ptr(), body.as_ptr(), finished) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previews_are_short_single_lines() {
        assert_eq!(preview("a\n  b"), "a b");
        assert_eq!(preview(&"字".repeat(300)).chars().count(), 120);
    }

    #[cfg(windows)]
    #[test]
    fn reply_markup_stays_plain_text() {
        let xml = platform::document("回复", "<text>&amp;</text>").unwrap();
        let xml = xml.GetXml().unwrap().to_string();
        assert!(xml.contains("&lt;text&gt;&amp;amp;&lt;/text&gt;"), "{xml}");
    }
}
