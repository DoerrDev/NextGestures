use anyhow::Result;
use gesture_platform::capture::{Monitor, Rect};
use tauri::{AppHandle, WebviewWindow};

#[derive(Clone, Copy)]
pub enum Level {
    Capture,
    Floating,
    NonActivating,
}

pub fn on_main<T: Send + 'static>(
    app: &AppHandle,
    operation: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = send.send(operation());
    })?;
    receive.recv()?
}

pub fn near_monitor(monitors: &[Monitor], point: (i32, i32)) -> Option<Monitor> {
    monitors.iter().copied().min_by_key(|monitor| {
        let b = monitor.bounds;
        let dx = i64::from(point.0) - i64::from(point.0.clamp(b.x, b.right() - 1));
        let dy = i64::from(point.1) - i64::from(point.1.clamp(b.y, b.bottom() - 1));
        dx.saturating_mul(dx).saturating_add(dy.saturating_mul(dy))
    })
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use anyhow::Context;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSApplication, NSWindow, NSWindowCollectionBehavior, NSWindowOcclusionState,
    };
    use objc2_core_graphics::{CGDisplayBounds, CGMainDisplayID};
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    fn native(window: &WebviewWindow) -> Result<&NSWindow> {
        MainThreadMarker::new().context("原生窗口操作需要主线程")?;
        Ok(unsafe { &*window.ns_window()?.cast::<NSWindow>() })
    }

    /// 系统当前是否认为窗口不可见，仅用于诊断
    pub fn occluded(window: &WebviewWindow) -> bool {
        native(window)
            .is_ok_and(|w| !w.occlusionState().contains(NSWindowOcclusionState::Visible))
    }

    /// WebKit 会暂停它认为被遮挡的页面，透明的轨迹层可能被误判。
    /// 没有公开接口可以关闭，系统不支持这个私有方法时跳过。
    pub fn disable_occlusion_detection(window: &WebviewWindow) -> Result<()> {
        use objc2::{msg_send, runtime::AnyObject, sel};
        window.with_webview(|webview| unsafe {
            let view: &AnyObject = &*webview.inner().cast();
            let supported: bool = msg_send![
                view,
                respondsToSelector: sel!(_setWindowOcclusionDetectionEnabled:)
            ];
            use gesture_platform::diagnostics::{Event, record};
            record(Event::OverlayGuard { supported });
            if supported {
                let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            } else {
                log::warn!("系统不支持关闭轨迹层遮挡检测");
            }
        })?;
        Ok(())
    }

    pub fn window_number(window: &WebviewWindow) -> Result<u32> {
        let number = native(window)?.windowNumber();
        anyhow::ensure!(number > 0, "Invalid selection window");
        Ok(number.try_into()?)
    }

    pub fn configure(window: &WebviewWindow, level: Level) -> Result<()> {
        let native = native(window)?;
        let floating = match level {
            Level::Capture => 1000,
            _ => 101,
        };
        native.setLevel(floating);
        native.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        Ok(())
    }

    pub fn set_frame(window: &WebviewWindow, rect: Rect) -> Result<()> {
        let native = native(window)?;
        let top = CGDisplayBounds(CGMainDisplayID()).size.height;
        let frame = NSRect::new(
            NSPoint::new(f64::from(rect.x), top - f64::from(rect.bottom())),
            NSSize::new(f64::from(rect.w), f64::from(rect.h)),
        );
        native.setFrame_display(frame, true);
        Ok(())
    }

    pub fn frame(window: &WebviewWindow) -> Result<Rect> {
        let frame = native(window)?.frame();
        let top = CGDisplayBounds(CGMainDisplayID()).size.height;
        Ok(Rect {
            x: frame.origin.x.round() as i32,
            y: (top - frame.origin.y - frame.size.height).round() as i32,
            w: frame.size.width.round() as u32,
            h: frame.size.height.round() as u32,
        })
    }

    pub fn foreground(window: &WebviewWindow) -> Result<()> {
        let mtm = MainThreadMarker::new().context("原生窗口操作需要主线程")?;
        let application = NSApplication::sharedApplication(mtm);
        #[allow(deprecated)]
        application.activateIgnoringOtherApps(true);
        native(window)?.makeKeyAndOrderFront(None);
        Ok(())
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::*;

    fn handle(window: &WebviewWindow) -> Result<HWND> {
        Ok(HWND(window.hwnd()?.0))
    }

    pub fn configure(window: &WebviewWindow, level: Level) -> Result<()> {
        let hwnd = handle(window)?;
        unsafe {
            // Skip the DWM open/close animation so popups appear in place instead of zooming in.
            let disabled = windows::core::BOOL::from(true);
            let _ = windows::Win32::Graphics::Dwm::DwmSetWindowAttribute(
                hwnd,
                windows::Win32::Graphics::Dwm::DWMWA_TRANSITIONS_FORCEDISABLED,
                (&disabled as *const windows::core::BOOL).cast(),
                size_of::<windows::core::BOOL>() as u32,
            );
            if matches!(level, Level::NonActivating) {
                let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                SetWindowLongPtrW(
                    hwnd,
                    GWL_EXSTYLE,
                    style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0 as isize,
                );
            }
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
            )?;
        }
        Ok(())
    }

    pub fn set_frame(window: &WebviewWindow, rect: Rect) -> Result<()> {
        unsafe {
            SetWindowPos(
                handle(window)?,
                None,
                rect.x,
                rect.y,
                rect.w as i32,
                rect.h as i32,
                SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER,
            )?;
        }
        Ok(())
    }

    pub fn frame(window: &WebviewWindow) -> Result<Rect> {
        let mut frame = windows::Win32::Foundation::RECT::default();
        unsafe {
            GetWindowRect(handle(window)?, &mut frame)?;
        }
        Rect::from_edges(frame.left, frame.top, frame.right, frame.bottom)
            .ok_or_else(|| anyhow::anyhow!("无效的窗口位置"))
    }

    pub fn foreground(window: &WebviewWindow) -> Result<()> {
        let hwnd = handle(window)?;
        unsafe {
            let current = GetCurrentThreadId();
            let previous = GetWindowThreadProcessId(GetForegroundWindow(), None);
            let attached = previous != 0
                && previous != current
                && AttachThreadInput(current, previous, true).as_bool();
            let _ = SetForegroundWindow(hwnd);
            if attached {
                let _ = AttachThreadInput(current, previous, false);
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub use platform::{disable_occlusion_detection, occluded, window_number};
pub use platform::{configure, foreground, frame, set_frame};
