use super::common::{CaptureSpec, Command, FrameClock, GIF_PERIOD, GifExport, gif_dimensions};
use crate::i18n;
use anyhow::{Context, Result, anyhow, ensure};
use std::ffi::{CStr, CString, c_char, c_void};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::ptr::NonNull;
use std::sync::mpsc::Receiver;

const ERROR_SIZE: usize = 1024;

unsafe extern "C" {
    fn ng_recording_available() -> bool;
    fn ng_recording_window_id(window: *mut c_void) -> u32;
    fn ng_capture_start(
        display_id: u32,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        output_width: u32,
        output_height: u32,
        fps: u32,
        shows_cursor: bool,
        excluded_windows: *const u32,
        error: *mut c_char,
    ) -> *mut c_void;
    fn ng_capture_frame(capture: *mut c_void, error: *mut c_char) -> *mut c_void;
    fn ng_capture_release(capture: *mut c_void);
    fn ng_pixel_release(pixel: *mut c_void);
    fn ng_writer_start(
        path: *const c_char,
        width: u32,
        height: u32,
        fps: u32,
        bitrate: u32,
        hardware: bool,
        error: *mut c_char,
    ) -> *mut c_void;
    fn ng_writer_push(
        writer: *mut c_void,
        pixel: *mut c_void,
        start: i64,
        duration: i64,
        error: *mut c_char,
    ) -> bool;
    fn ng_writer_finish(writer: *mut c_void, end: i64, error: *mut c_char) -> bool;
    fn ng_writer_release(writer: *mut c_void);
    fn ng_reader_open(
        path: *const c_char,
        width: *mut u32,
        height: *mut u32,
        error: *mut c_char,
    ) -> *mut c_void;
    fn ng_reader_next(
        reader: *mut c_void,
        threshold: i64,
        width: u32,
        height: u32,
        rgb: *mut u8,
        pts: *mut i64,
        end: *mut i64,
        error: *mut c_char,
    ) -> i32;
    fn ng_reader_release(reader: *mut c_void);
}

type ErrorBuffer = [c_char; ERROR_SIZE];

fn native_error(error: &ErrorBuffer) -> anyhow::Error {
    // All native routines write a nul-terminated UTF-8 message into this zeroed buffer.
    let message = unsafe { CStr::from_ptr(error.as_ptr()) }.to_string_lossy();
    if message.is_empty() {
        anyhow!(i18n::t("b.rec.macMedia"))
    } else {
        anyhow!("{}", message)
    }
}

pub(super) fn available() -> bool {
    unsafe { ng_recording_available() }
}

pub(super) fn window_number(window: &tauri::WebviewWindow) -> Result<u32> {
    let id = unsafe { ng_recording_window_id(window.ns_window()?) };
    ensure!(id != 0, "无法读取录屏窗口标识");
    Ok(id)
}

struct Capture(NonNull<c_void>);

impl Capture {
    fn start(spec: &CaptureSpec) -> Result<Self> {
        let mut error = [0; ERROR_SIZE];
        let capture = unsafe {
            ng_capture_start(
                spec.display_id,
                spec.rect.x - spec.display_rect.x,
                spec.rect.y - spec.display_rect.y,
                spec.rect.w,
                spec.rect.h,
                spec.out_w,
                spec.out_h,
                spec.fps,
                spec.cursor,
                spec.exclude.as_ptr(),
                error.as_mut_ptr(),
            )
        };
        NonNull::new(capture)
            .map(Self)
            .ok_or_else(|| native_error(&error))
    }

    fn frame(&self) -> Result<Pixel> {
        let mut error = [0; ERROR_SIZE];
        let pixel = unsafe { ng_capture_frame(self.0.as_ptr(), error.as_mut_ptr()) };
        NonNull::new(pixel)
            .map(Pixel)
            .ok_or_else(|| native_error(&error))
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        unsafe { ng_capture_release(self.0.as_ptr()) }
    }
}

struct Pixel(NonNull<c_void>);

impl Drop for Pixel {
    fn drop(&mut self) {
        unsafe { ng_pixel_release(self.0.as_ptr()) }
    }
}

struct Writer(NonNull<c_void>);

impl Writer {
    fn start(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        bitrate: u32,
        hardware: bool,
    ) -> Result<Self> {
        let path = CString::new(path.as_os_str().as_bytes())?;
        let mut error = [0; ERROR_SIZE];
        let writer = unsafe {
            ng_writer_start(
                path.as_ptr(),
                width,
                height,
                fps,
                bitrate,
                hardware,
                error.as_mut_ptr(),
            )
        };
        NonNull::new(writer)
            .map(Self)
            .ok_or_else(|| native_error(&error))
    }

    fn push(&self, pixel: &Pixel, end: i64, duration: i64) -> Result<()> {
        let mut error = [0; ERROR_SIZE];
        if unsafe {
            ng_writer_push(
                self.0.as_ptr(),
                pixel.0.as_ptr(),
                end - duration,
                duration,
                error.as_mut_ptr(),
            )
        } {
            Ok(())
        } else {
            Err(native_error(&error))
        }
    }

    fn finish(&self, end: i64) -> Result<()> {
        let mut error = [0; ERROR_SIZE];
        if unsafe { ng_writer_finish(self.0.as_ptr(), end, error.as_mut_ptr()) } {
            Ok(())
        } else {
            Err(native_error(&error))
        }
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        unsafe { ng_writer_release(self.0.as_ptr()) }
    }
}

pub(super) fn record(spec: CaptureSpec, command: Receiver<Command>, path: &Path) -> Result<()> {
    let (w, h, fps, bitrate) = (spec.out_w, spec.out_h, spec.fps, spec.bitrate);
    let capture = Capture::start(&spec)?;
    let writer = match Writer::start(path, w, h, fps, bitrate, true) {
        Ok(writer) => writer,
        Err(error) => {
            log::debug!("录屏硬件编码初始化回退：{error:#}");
            if path.exists() {
                std::fs::remove_file(path).context(i18n::t("b.rec.cleanupFailed"))?;
            }
            Writer::start(path, w, h, fps, bitrate, false).with_context(|| {
                crate::i18n::t_with(
                    "b.rec.encoderFailed",
                    &[
                        ("w", &w.to_string()),
                        ("h", &h.to_string()),
                        ("fps", &fps.to_string()),
                    ],
                )
            })?
        }
    };
    let mut pixel = capture.frame()?;
    let mut clock = FrameClock::new(fps);
    let end = loop {
        let step = clock.next(&command)?;
        writer.push(&pixel, step.end, step.duration)?;
        if step.last {
            break step.end;
        }
        pixel = capture.frame()?;
    };
    drop(capture);
    clock.log(w, h);
    writer.finish(end)
}

struct Reader(NonNull<c_void>);

impl Drop for Reader {
    fn drop(&mut self) {
        unsafe { ng_reader_release(self.0.as_ptr()) }
    }
}

pub(super) fn record_gif(
    spec: CaptureSpec,
    command: Receiver<Command>,
    path: &Path,
    quality: super::Quality,
) -> Result<()> {
    let video = path.with_extension("mp4");
    record(spec, command, &video)?;
    convert_gif(&video, &mut std::fs::File::create(path)?, Some(quality))
}

pub(super) fn export_gif(source: &Path, destination: &mut std::fs::File) -> Result<()> {
    convert_gif(source, destination, None)
}

fn convert_gif(
    source: &Path,
    destination: &mut std::fs::File,
    quality: Option<super::Quality>,
) -> Result<()> {
    let source = CString::new(source.as_os_str().as_bytes())?;
    let mut error = [0; ERROR_SIZE];
    let mut width = 0;
    let mut height = 0;
    let reader =
        unsafe { ng_reader_open(source.as_ptr(), &mut width, &mut height, error.as_mut_ptr()) };
    let reader = NonNull::new(reader)
        .map(Reader)
        .ok_or_else(|| native_error(&error))?;
    ensure!(width > 0 && height > 0, "GIF 视频源尺寸无效");
    let (width, height) = gif_dimensions(width as usize, height as usize);
    let mut gif = GifExport::new(destination, width, height)?;
    if let Some(q) = quality {
        gif.set_quality(q);
    }
    let mut rgb = vec![0; width * height * 3];
    let mut threshold = 0;
    let mut time = 0;
    let mut end = 0;
    loop {
        let status = unsafe {
            ng_reader_next(
                reader.0.as_ptr(),
                threshold,
                width as u32,
                height as u32,
                rgb.as_mut_ptr(),
                &mut time,
                &mut end,
                error.as_mut_ptr(),
            )
        };
        match status {
            0 => return gif.finish(end),
            1 => {
                debug_assert!(quality.is_some() || gif.wants_frame(time));
                gif.push(time, &rgb)?;
                threshold = if quality.is_some() {
                    time + 1
                } else {
                    (time / GIF_PERIOD + 1) * GIF_PERIOD
                };
            }
            _ => return Err(native_error(&error)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    unsafe extern "C" {
        fn CVPixelBufferCreate(
            allocator: *const c_void,
            width: usize,
            height: usize,
            pixel_format: u32,
            attributes: *const c_void,
            buffer: *mut *mut c_void,
        ) -> i32;
        fn CVPixelBufferLockBaseAddress(buffer: *mut c_void, flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(buffer: *mut c_void, flags: u64) -> i32;
        fn CVPixelBufferGetBaseAddress(buffer: *mut c_void) -> *mut u8;
        fn CVPixelBufferGetBytesPerRow(buffer: *mut c_void) -> usize;
    }

    fn synthetic_frame(width: usize, height: usize) -> Pixel {
        let mut buffer = std::ptr::null_mut();
        unsafe {
            assert_eq!(
                CVPixelBufferCreate(
                    std::ptr::null(),
                    width,
                    height,
                    u32::from_be_bytes(*b"BGRA"),
                    std::ptr::null(),
                    &mut buffer
                ),
                0
            );
            let pixel = Pixel(NonNull::new(buffer).unwrap());
            assert_eq!(CVPixelBufferLockBaseAddress(buffer, 0), 0);
            let address = CVPixelBufferGetBaseAddress(buffer);
            let stride = CVPixelBufferGetBytesPerRow(buffer);
            for y in 0..height {
                let color = if y < height / 2 {
                    [0, 0, 255, 255]
                } else {
                    [255, 0, 0, 255]
                };
                let row = std::slice::from_raw_parts_mut(address.add(y * stride), width * 4);
                for p in row.chunks_exact_mut(4) {
                    p.copy_from_slice(&color);
                }
            }
            assert_eq!(CVPixelBufferUnlockBaseAddress(buffer, 0), 0);
            pixel
        }
    }

    #[test]
    fn software_h264_round_trip_preserves_gif_colors_and_timing() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let mp4 = directory.path().join("roundtrip.mp4");
        let gif = directory.path().join("roundtrip.gif");
        let (width, height) = (132, 86);
        let pixel = synthetic_frame(width as usize, height as usize);
        let writer = Writer::start(&mp4, width, height, 24, 750_000, false)?;
        let duration = 416_667;
        for index in 1..=24 {
            writer.push(&pixel, index * duration, duration)?;
        }
        writer.finish(24 * duration)?;
        super::super::common::save_recording(&mp4, &gif)?;

        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        let mut decoder = options.read_info(std::fs::File::open(gif)?)?;
        assert_eq!(
            (decoder.width(), decoder.height()),
            (width as u16, height as u16)
        );
        let mut total_delay = 0;
        let mut frames = 0;
        while let Some(frame) = decoder.read_next_frame()? {
            let upper = &frame.buffer[(10 * width as usize + 10) * 4..][..3];
            let lower = &frame.buffer[((height as usize - 10) * width as usize + 10) * 4..][..3];
            assert!(upper[0] > 180 && upper[2] < 40, "top: {upper:?}");
            assert!(lower[0] < 40 && lower[2] > 180, "bottom: {lower:?}");
            total_delay += frame.delay;
            frames += 1;
        }
        assert_eq!(frames, 10);
        assert!(
            (98..=102).contains(&total_delay),
            "duration: {total_delay} cs"
        );
        Ok(())
    }
}
