use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use anyhow::{Context, Result, ensure};
use gesture_platform::capture::{Rect, monitors};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder, window::Color};

use super::{CaptureSpec, Command, Quality, backend, save_recording};
use crate::{
    capture::Area,
    native_window::{self, Level},
};

pub(crate) const ARG: &str = "--recording-smoke";

pub(crate) fn start(app: &AppHandle) {
    let deadline = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(30));
        eprintln!("recording smoke failed: 录屏测试超时");
        deadline.exit(1);
    });
    let app = app.clone();
    thread::spawn(move || match exercise(&app) {
        Ok(()) => {
            eprintln!("recording smoke passed");
            app.exit(0);
        }
        Err(error) => {
            eprintln!("recording smoke failed: {error:#}");
            app.exit(1);
        }
    });
}

fn exercise(app: &AppHandle) -> Result<()> {
    ensure!(backend::available(), "录屏需要 macOS 12.3 或更新版本");
    ensure!(
        gesture_platform::permissions::screen_capture_allowed(),
        "当前 NextGestures 调试包缺少屏幕录制权限"
    );
    let owner = app.clone();
    let (area, excluded, _windows) = native_window::on_main(app, move || {
        let monitor = monitors()?.into_iter().next().context("没有可用的显示器")?;
        let work = monitor.work;
        ensure!(
            work.w >= 400 && work.h >= 260,
            "测试需要至少 400 × 260 的可用桌面"
        );
        let rect = Rect {
            x: work.x + (work.w as i32 - 320) / 2,
            y: work.y + (work.h as i32 - 200) / 2,
            w: 320,
            h: 200,
        };
        let scene = Rect {
            x: rect.x - 24,
            y: rect.y - 24,
            w: 368,
            h: 248,
        };
        let cover = Rect {
            x: rect.x + 40,
            y: rect.y + 30,
            w: 100,
            h: 80,
        };
        let mut windows = Vec::new();
        for (name, frame, color) in [
            ("recording-smoke-scene", scene, Color(245, 18, 199, 255)),
            ("recording-smoke-cover", cover, Color(20, 225, 35, 255)),
        ] {
            let window = WebviewWindowBuilder::new(
                &owner,
                name,
                WebviewUrl::External("about:blank".parse()?),
            )
            .visible(false)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .background_color(color)
            .build()?;
            native_window::configure(&window, Level::Floating)?;
            native_window::set_frame(&window, frame)?;
            window.show()?;
            native_window::foreground(&window)?;
            windows.push(window);
        }
        let excluded = backend::window_number(&windows[1])?;
        Ok((Area { monitor, rect }, [excluded, excluded], windows))
    })?;
    // Let the compositor present both test windows before capture begins.
    thread::sleep(Duration::from_millis(600));
    let spec = CaptureSpec::new(
        &area,
        super::common::Resolution::Original,
        Quality::Ultra,
        24,
        excluded,
    )?;
    let directory = tempfile::tempdir()?;
    let mp4 = directory.path().join("capture.mp4");
    let gif = directory.path().join("export.gif");
    let (send, receive) = mpsc::channel();
    let recording = thread::spawn(move || backend::record(spec, receive, &mp4).map(|_| mp4));
    thread::sleep(Duration::from_secs(2));
    let _ = send.send(Command::Stop);
    let mp4 = recording
        .join()
        .map_err(|_| anyhow::anyhow!("录屏线程异常退出"))??;
    ensure!(std::fs::metadata(&mp4)?.len() > 1000, "生成的 MP4 为空");
    save_recording(&mp4, &gif)?;

    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(std::fs::File::open(gif)?)?;
    let (w, h) = (usize::from(decoder.width()), usize::from(decoder.height()));
    let mut frames = 0;
    let mut duration = 0;
    while let Some(frame) = decoder.read_next_frame()? {
        ensure!(
            usize::from(frame.width) == w
                && usize::from(frame.height) == h
                && frame.buffer.len() == w * h * 4,
            "GIF 帧尺寸错误"
        );
        for (x, y) in [(w / 4, h / 4), (w * 3 / 4, h / 2)] {
            let offset = (y * w + x) * 4;
            let rgb = &frame.buffer[offset..offset + 3];
            ensure!(
                rgb[0] > 170 && rgb[1] < 100 && rgb[2] > 130,
                "录屏内容与测试画面不一致，检查选区或窗口排除"
            );
        }
        frames += 1;
        duration += u32::from(frame.delay);
    }
    ensure!(frames >= 8 && duration >= 80, "录屏帧数或时长不足");
    eprintln!("MP4 和 GIF 已验证，GIF {w}×{h}，{frames} 帧，{duration} 厘秒");
    Ok(())
}
