use super::audio::{self, AudioTrack};
use super::common::{CaptureSpec, Command, FrameClock, GIF_PERIOD, GifExport, gif_dimensions};
use crate::i18n;
use anyhow::{Context, Result, bail, ensure};
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::sync::mpsc::Receiver;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::Media::{timeBeginPeriod, timeEndPeriod};
use windows::Win32::System::Com::*;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::WindowsAndMessaging::{
    CURSOR_SHOWING, CURSORINFO, DI_NORMAL, DrawIconEx, GetCursorInfo, GetIconInfo, HICON, ICONINFO,
};
use windows::core::{Interface, PCWSTR};

#[derive(Clone, Copy)]
struct DesktopRegion {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

pub(super) fn export_gif(source: &Path, destination: &mut std::fs::File) -> Result<()> {
    let _media = MediaFoundation::start()?;
    let url: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        let reader = MFCreateSourceReaderFromURL(PCWSTR(url.as_ptr()), None::<&IMFAttributes>)?;
        let stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        let output = MFCreateMediaType()?;
        output.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        output.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
        reader.SetCurrentMediaType(stream, None, &output)?;
        let format = reader.GetCurrentMediaType(stream)?;
        let size = format.GetUINT64(&MF_MT_FRAME_SIZE)?;
        let (width, height) = ((size >> 32) as usize, (size & 0xffff_ffff) as usize);
        ensure!(
            width > 0 && height > 0 && width % 2 == 0 && height % 2 == 0,
            "GIF 视频源尺寸无效"
        );
        let stride = format
            .GetUINT32(&MF_MT_DEFAULT_STRIDE)
            .unwrap_or(width as u32) as usize;
        let (out_width, out_height) = gif_dimensions(width, height);
        let mut gif = GifExport::new(destination, out_width, out_height)?;
        let mut packed = Vec::new();
        let mut rgb = vec![0; out_width * out_height * 3];
        let mut end = 0;
        loop {
            let mut sample = None;
            let mut time = 0;
            let mut flags = 0;
            reader.ReadSample(
                stream,
                0,
                None,
                Some(&mut flags),
                Some(&mut time),
                Some(&mut sample),
            )?;
            ensure!(
                flags & MF_SOURCE_READERF_ERROR.0 as u32 == 0,
                "解码 GIF 视频源失败"
            );
            if let Some(sample) = sample {
                end = time + sample.GetSampleDuration().unwrap_or(GIF_PERIOD);
                if gif.wants_frame(time) {
                    let buffer = sample.ConvertToContiguousBuffer()?;
                    if let Ok(surface) = buffer.cast::<IMF2DBuffer>() {
                        let length = surface.GetContiguousLength()? as usize;
                        let (pitch, plane_height) = nv12_layout(width, height, width, length)
                            .context("GIF 视频源像素布局无效")?;
                        packed.resize(length, 0);
                        surface.ContiguousCopyTo(&mut packed)?;
                        nv12_to_gif_rgb(
                            &packed,
                            (width, height),
                            (pitch, plane_height),
                            &mut rgb,
                            (out_width, out_height),
                        );
                    } else {
                        let mut address = std::ptr::null_mut();
                        let mut length = 0;
                        buffer.Lock(&mut address, None, Some(&mut length))?;
                        let length = length as usize;
                        if let Some(layout) = nv12_layout(width, height, stride, length) {
                            let source = std::slice::from_raw_parts(address, length);
                            nv12_to_gif_rgb(
                                source,
                                (width, height),
                                layout,
                                &mut rgb,
                                (out_width, out_height),
                            );
                            buffer.Unlock()?;
                        } else {
                            buffer.Unlock()?;
                            bail!("GIF 视频源像素布局无效");
                        }
                    }
                    gif.push(time, &rgb)?;
                }
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        gif.finish(end)?;
    }
    Ok(())
}

fn nv12_layout(
    width: usize,
    height: usize,
    stride: usize,
    length: usize,
) -> Option<(usize, usize)> {
    // H.264 packs in 16×16 macroblocks. The decoded NV12 surface may still have that
    // coded size even when the stream reports the smaller, visible frame.
    let (coded_width, coded_height) = (width.next_multiple_of(16), height.next_multiple_of(16));
    [
        (width, height),
        (coded_width, coded_height),
        (stride, height),
        (stride, coded_height),
    ]
    .into_iter()
    .find(|&(pitch, rows)| pitch >= width && pitch * rows * 3 / 2 == length)
}

fn nv12_to_gif_rgb(
    source: &[u8],
    visible: (usize, usize),
    layout: (usize, usize),
    rgb: &mut [u8],
    output: (usize, usize),
) {
    let (width, height) = visible;
    let (out_width, out_height) = output;
    let (stride, plane_height) = layout;
    let (luma, chroma) = source.split_at(stride * plane_height);
    for row in 0..out_height {
        for column in 0..out_width {
            let x = column * width / out_width;
            let y = row * height / out_height;
            let uv = y / 2 * stride + (x & !1);
            let c = (i32::from(luma[y * stride + x]) - 16).max(0) * 298;
            let d = i32::from(chroma[uv]) - 128;
            let e = i32::from(chroma[uv + 1]) - 128;
            let clamp = |v: i32| ((v + 128) >> 8).clamp(0, 255) as u8;
            let index = (row * out_width + column) * 3;
            rgb[index] = clamp(c + 409 * e);
            rgb[index + 1] = clamp(c - 100 * d - 208 * e);
            rgb[index + 2] = clamp(c + 516 * d);
        }
    }
}

struct MediaFoundation;
impl MediaFoundation {
    fn start() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .context("初始化录屏线程失败")?;
            if let Err(error) = MFStartup(MF_VERSION, MFSTARTUP_FULL) {
                CoUninitialize();
                return Err(error)
                    .context(i18n::t("b.rec.winMf"));
            }
        }
        Ok(Self)
    }
}
impl Drop for MediaFoundation {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}

struct DesktopFrame {
    screen: HDC,
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    bits: *const u8,
    region: DesktopRegion,
    width: i32,
    height: i32,
    cursor: bool,
    cursor_shape: Option<CursorShape>,
}

/// 指针形状在换指针之前不变，缓存下来避免每帧创建、销毁 GDI 位图。
struct CursorShape {
    handle: isize,
    hotspot: (i32, i32),
    size: (i32, i32),
}
impl DesktopFrame {
    unsafe fn new(
        region: DesktopRegion,
        width: u32,
        height: u32,
        cursor: bool,
    ) -> Result<Self> {
        unsafe {
            let screen = GetDC(None);
            ensure!(!screen.is_invalid(), "读取桌面设备失败");
            let mut frame = Self {
                screen,
                dc: HDC::default(),
                bitmap: HBITMAP::default(),
                previous: HGDIOBJ::default(),
                bits: std::ptr::null(),
                region,
                width: width as i32,
                height: height as i32,
                cursor,
                cursor_shape: None,
            };
            frame.dc = CreateCompatibleDC(Some(screen));
            ensure!(!frame.dc.is_invalid(), "创建录屏缓冲区失败");
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: frame.width,
                    biHeight: -frame.height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            frame.bitmap =
                CreateDIBSection(Some(frame.dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)?;
            frame.bits = bits.cast();
            frame.previous = SelectObject(frame.dc, frame.bitmap.into());
            ensure!(
                !frame.previous.is_invalid() && !frame.bits.is_null(),
                "无法访问录屏像素缓冲区"
            );
            if frame.width != region.width || frame.height != region.height {
                SetStretchBltMode(frame.dc, COLORONCOLOR);
            }
            Ok(frame)
        }
    }

    fn next(&mut self) -> Result<&[u8]> {
        let r = self.region;
        unsafe {
            if self.width == r.width && self.height == r.height {
                BitBlt(
                    self.dc,
                    0,
                    0,
                    self.width,
                    self.height,
                    Some(self.screen),
                    r.x,
                    r.y,
                    SRCCOPY | CAPTUREBLT,
                )
                .context(i18n::t("b.rec.winCapture"))?;
            } else {
                StretchBlt(
                    self.dc,
                    0,
                    0,
                    self.width,
                    self.height,
                    Some(self.screen),
                    r.x,
                    r.y,
                    r.width,
                    r.height,
                    SRCCOPY | CAPTUREBLT,
                )
                .ok()
                .context(i18n::t("b.rec.winScaledCapture"))?;
            }
            if self.cursor {
                self.draw_cursor();
            }
            let _ = GdiFlush();
            Ok(std::slice::from_raw_parts(
                self.bits,
                self.width as usize * self.height as usize * 4,
            ))
        }
    }
}
impl DesktopFrame {
    /// BitBlt 不带鼠标指针，按当前位置把它画到缓冲区里（随缩放同比例）。
    unsafe fn draw_cursor(&mut self) {
        unsafe {
            let mut info = CURSORINFO {
                cbSize: size_of::<CURSORINFO>() as u32,
                ..Default::default()
            };
            if GetCursorInfo(&mut info).is_err() || info.flags.0 & CURSOR_SHOWING.0 == 0 {
                return;
            }
            let icon = HICON(info.hCursor.0);
            let handle = info.hCursor.0 as isize;
            if self.cursor_shape.as_ref().is_none_or(|shape| shape.handle != handle) {
                self.cursor_shape = cursor_shape(icon, handle);
            }
            let Some(shape) = &self.cursor_shape else {
                return;
            };
            let r = self.region;
            let scale = |value: i32, from: i32, to: i32| (value as i64 * to as i64 / from as i64) as i32;
            let x = scale(info.ptScreenPos.x - shape.hotspot.0 - r.x, r.width, self.width);
            let y = scale(info.ptScreenPos.y - shape.hotspot.1 - r.y, r.height, self.height);
            let _ = DrawIconEx(
                self.dc,
                x,
                y,
                icon,
                scale(shape.size.0, r.width, self.width).max(1),
                scale(shape.size.1, r.height, self.height).max(1),
                0,
                None,
                DI_NORMAL,
            );
        }
    }
}

unsafe fn cursor_shape(icon: HICON, handle: isize) -> Option<CursorShape> {
    unsafe {
        let mut details = ICONINFO::default();
        GetIconInfo(icon, &mut details).ok()?;
        let mut mask = BITMAP::default();
        let have_size = GetObjectW(
            details.hbmMask.into(),
            size_of::<BITMAP>() as i32,
            Some((&mut mask as *mut BITMAP).cast()),
        ) != 0;
        // 单色指针的位图是 AND/XOR 两张叠在一起，高度要减半
        let height = if details.hbmColor.is_invalid() { mask.bmHeight / 2 } else { mask.bmHeight };
        if !details.hbmMask.is_invalid() {
            let _ = DeleteObject(details.hbmMask.into());
        }
        if !details.hbmColor.is_invalid() {
            let _ = DeleteObject(details.hbmColor.into());
        }
        (have_size && mask.bmWidth > 0 && height > 0).then_some(CursorShape {
            handle,
            hotspot: (details.xHotspot as i32, details.yHotspot as i32),
            size: (mask.bmWidth, height),
        })
    }
}

impl Drop for DesktopFrame {
    fn drop(&mut self) {
        unsafe {
            if !self.previous.is_invalid() {
                SelectObject(self.dc, self.previous);
            }
            if !self.bitmap.is_invalid() {
                let _ = DeleteObject(self.bitmap.into());
            }
            if !self.dc.is_invalid() {
                let _ = DeleteDC(self.dc);
            }
            let _ = ReleaseDC(None, self.screen);
        }
    }
}

fn media_type(
    subtype: &windows::core::GUID,
    width: u32,
    height: u32,
    fps: u32,
) -> Result<IMFMediaType> {
    unsafe {
        let media = MFCreateMediaType()?;
        media.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        media.SetGUID(&MF_MT_SUBTYPE, subtype)?;
        media.SetUINT64(
            &MF_MT_FRAME_SIZE,
            (u64::from(width) << 32) | u64::from(height),
        )?;
        media.SetUINT64(&MF_MT_FRAME_RATE, (u64::from(fps) << 32) | 1)?;
        media.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1 << 32) | 1)?;
        media.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        Ok(media)
    }
}

fn create_writer(
    path: &Path,
    width: u32,
    height: u32,
    fps: u32,
    bitrate: u32,
    allow_hardware: bool,
    audio: bool,
) -> Result<(IMFSinkWriter, u32, Option<u32>)> {
    let url: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        let mut attributes = None;
        MFCreateAttributes(&mut attributes, 2)?;
        let attributes = attributes.context("创建编码器配置失败")?;
        attributes.SetUINT32(
            &MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS,
            u32::from(allow_hardware),
        )?;
        if allow_hardware {
            attributes.SetUINT32(&MF_LOW_LATENCY, 1)?;
        }
        let writer =
            MFCreateSinkWriterFromURL(PCWSTR(url.as_ptr()), None::<&IMFByteStream>, &attributes)
                .context(i18n::t("b.rec.winMp4Failed"))?;
        let output = media_type(&MFVideoFormat_H264, width, height, fps)?;
        output.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
        let stream = writer
            .AddStream(&output)
            .context(i18n::t("b.rec.winH264Size"))?;
        let input = media_type(&MFVideoFormat_NV12, width, height, fps)?;
        input.SetUINT32(&MF_MT_DEFAULT_STRIDE, width)?;
        writer
            .SetInputMediaType(stream, &input, None::<&IMFAttributes>)
            .context(i18n::t("b.rec.winH264Init"))?;
        let audio = if audio { Some(audio::add_stream(&writer)?) } else { None };
        writer.BeginWriting().context(i18n::t("b.rec.winBeginFailed"))?;
        Ok((writer, stream, audio))
    }
}

// Convert the capture's top-down BGRA pixels to the H.264 encoder's required NV12
// layout. BT.601 limited-range luma is full size. Chroma is averaged over each 2×2 block.
fn bgra_to_nv12(source: &[u8], destination: &mut [u8], width: usize, height: usize) {
    let (luma, chroma) = destination.split_at_mut(width * height);
    let luma_pixel = |r: i32, g: i32, b: i32| (((66 * r + 129 * g + 25 * b + 128) >> 8) + 16) as u8;
    for ((source, luma), uv) in source
        .chunks_exact(width * 8)
        .zip(luma.chunks_exact_mut(width * 2))
        .zip(chroma.chunks_exact_mut(width))
    {
        let (top, bottom) = source.split_at(width * 4);
        let (luma_top, luma_bottom) = luma.split_at_mut(width);
        for ((((top, bottom), luma_top), luma_bottom), uv) in top
            .chunks_exact(8)
            .zip(bottom.chunks_exact(8))
            .zip(luma_top.chunks_exact_mut(2))
            .zip(luma_bottom.chunks_exact_mut(2))
            .zip(uv.chunks_exact_mut(2))
        {
            let [b0, g0, r0, _, b1, g1, r1, _] = top else {
                unreachable!()
            };
            let [b2, g2, r2, _, b3, g3, r3, _] = bottom else {
                unreachable!()
            };
            let [b0, g0, r0, b1, g1, r1, b2, g2, r2, b3, g3, r3] =
                [*b0, *g0, *r0, *b1, *g1, *r1, *b2, *g2, *r2, *b3, *g3, *r3].map(i32::from);
            luma_top[0] = luma_pixel(r0, g0, b0);
            luma_top[1] = luma_pixel(r1, g1, b1);
            luma_bottom[0] = luma_pixel(r2, g2, b2);
            luma_bottom[1] = luma_pixel(r3, g3, b3);
            let (r, g, b) = (r0 + r1 + r2 + r3, g0 + g1 + g2 + g3, b0 + b1 + b2 + b3);
            uv[0] = (((-38 * r - 74 * g + 112 * b + 512) >> 10) + 128) as u8;
            uv[1] = (((112 * r - 94 * g - 18 * b + 512) >> 10) + 128) as u8;
        }
    }
}

fn frame_sample(width: u32, height: u32, pixels: &[u8], time: i64) -> Result<IMFSample> {
    let (width, height) = (width as usize, height as usize);
    let length = width * height * 3 / 2;
    unsafe {
        let buffer = MFCreateMemoryBuffer(length as u32)?;
        let mut address = std::ptr::null_mut();
        buffer.Lock(&mut address, None, None)?;
        bgra_to_nv12(
            pixels,
            std::slice::from_raw_parts_mut(address, length),
            width,
            height,
        );
        buffer.Unlock()?;
        buffer.SetCurrentLength(length as u32)?;
        let sample = MFCreateSample()?;
        sample.AddBuffer(&buffer)?;
        sample.SetSampleTime(time)?;
        Ok(sample)
    }
}

fn submit_frame(
    writer: &IMFSinkWriter,
    stream: u32,
    frame: &IMFSample,
    duration: i64,
) -> Result<()> {
    unsafe {
        frame.SetSampleDuration(duration)?;
        writer
            .WriteSample(stream, frame)
            .context(i18n::t("b.rec.winFrameFailed"))?;
    }
    Ok(())
}

struct TimerResolution(bool);
impl TimerResolution {
    fn for_rate(fps: u32) -> Self {
        Self(fps >= 60 && unsafe { timeBeginPeriod(1) } == 0)
    }
}
impl Drop for TimerResolution {
    fn drop(&mut self) {
        if self.0 {
            unsafe { timeEndPeriod(1) };
        }
    }
}

pub(super) fn record(spec: CaptureSpec, command: Receiver<Command>, path: &Path) -> Result<()> {
    let region = DesktopRegion {
        x: spec.rect.x,
        y: spec.rect.y,
        width: (spec.rect.w & !1) as i32,
        height: (spec.rect.h & !1) as i32,
    };
    let (width, height, fps) = (spec.out_w, spec.out_h, spec.fps);
    let _media = MediaFoundation::start()?;
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let mut capture = unsafe { DesktopFrame::new(region, width, height, spec.cursor) }?;
    let bitrate = spec.bitrate;
    let (writer, stream, audio_stream) = match create_writer(path, width, height, fps, bitrate, true, spec.audio) {
        Ok(writer) => writer,
        Err(error) => {
            log::debug!("录屏硬件编码初始化回退：{error:#}");
            if path.exists() {
                std::fs::remove_file(path).context(i18n::t("b.rec.cleanupFailed"))?;
            }
            create_writer(path, width, height, fps, bitrate, false, spec.audio).with_context(|| {
                crate::i18n::t_with("b.rec.encoderFailed", &[("w", &width.to_string()), ("h", &height.to_string()), ("fps", &fps.to_string())])
            })?
        }
    };
    let _timer = TimerResolution::for_rate(fps);
    let mut audio = audio_stream.map(AudioTrack::start).transpose()?;
    let mut clock = FrameClock::new(fps);
    let mut sample = frame_sample(width, height, capture.next()?, 0)?;
    loop {
        let step = clock.next(&command)?;
        if let Some(audio) = &mut audio {
            audio.pump(&writer, step.end)?;
        }
        if step.last {
            submit_frame(&writer, stream, &sample, step.duration)?;
            if let Some(audio) = &mut audio {
                audio.finish(&writer, step.end)?;
            }
            break;
        }
        let new_sample = frame_sample(width, height, capture.next()?, step.end)?;
        submit_frame(&writer, stream, &sample, step.duration)?;
        sample = new_sample;
    }
    clock.log(width, height);
    unsafe { writer.Finalize().context(i18n::t("b.rec.winFinalize"))? };
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recorder::common::save_recording;

    /// 读出某条流最后一个样本的结束时间（秒）。
    unsafe fn stream_end(reader: &IMFSourceReader, stream: u32) -> Result<f64> {
        unsafe {
            let mut end = 0;
            loop {
                let (mut flags, mut time, mut sample) = (0, 0, None);
                reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut time), Some(&mut sample))?;
                if let Some(sample) = sample {
                    end = time + sample.GetSampleDuration().unwrap_or(0);
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    return Ok(end as f64 / 1e7);
                }
            }
        }
    }

    #[test]
    #[ignore = "requires a desktop session, an audio output device and the Media Foundation AAC encoder"]
    fn system_audio_track_matches_video_length() -> Result<()> {
        use gesture_platform::capture::Rect;
        let directory = tempfile::tempdir()?;
        let path = directory.path().join("audio.mp4");
        let spec = CaptureSpec {
            rect: Rect { x: 0, y: 0, w: 320, h: 200 },
            out_w: 320,
            out_h: 200,
            fps: 30,
            bitrate: 2_000_000,
            cursor: true,
            audio: true,
        };
        let (sender, receiver) = std::sync::mpsc::channel();
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            let _ = sender.send(Command::Stop);
        });
        record(spec, receiver, &path)?;
        stopper.join().unwrap();
        let _media = MediaFoundation::start()?;
        let url: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            let reader = MFCreateSourceReaderFromURL(PCWSTR(url.as_ptr()), None::<&IMFAttributes>)?;
            let video = stream_end(&reader, MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32)?;
            let audio = stream_end(&reader, MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32)?;
            eprintln!("video ends {video:.3}s, audio ends {audio:.3}s");
            if std::env::var_os("EXPECT_SOUND").is_some() {
                let reader =
                    MFCreateSourceReaderFromURL(PCWSTR(url.as_ptr()), None::<&IMFAttributes>)?;
                let stream = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
                let output = MFCreateMediaType()?;
                output.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
                output.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)?;
                reader.SetCurrentMediaType(stream, None, &output)?;
                let format = reader.GetCurrentMediaType(stream)?;
                let channels = format.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)? as usize;
                // 每 100 ms 一格统计是否有明显的声音
                let mut loud = std::collections::BTreeSet::new();
                loop {
                    let (mut flags, mut time, mut sample) = (0, 0, None);
                    reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut time), Some(&mut sample))?;
                    if let Some(sample) = sample {
                        let buffer = sample.ConvertToContiguousBuffer()?;
                        let (mut address, mut length) = (std::ptr::null_mut(), 0);
                        buffer.Lock(&mut address, None, Some(&mut length))?;
                        let pcm = std::slice::from_raw_parts(address.cast::<i16>(), length as usize / 2);
                        let rate = 48_000.0;
                        for (index, frame) in pcm.chunks_exact(channels).enumerate() {
                            if frame[0].unsigned_abs() > 2000 {
                                let seconds = time as f64 / 1e7 + index as f64 / rate;
                                loud.insert((seconds * 10.0) as u32);
                            }
                        }
                        buffer.Unlock()?;
                    }
                    if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                        break;
                    }
                }
                eprintln!("loud 100ms slots: {loud:?}");
                assert!(loud.len() >= 8, "recorded sound is too short: {loud:?}");
            }
            assert!(video > 1.5, "video {video}");
            assert!((audio - video).abs() < 0.1, "video {video} vs audio {audio}");
        }
        Ok(())
    }

    #[test]
    #[ignore = "requires Windows Media Foundation with H.264 encoder and decoder"]
    fn media_foundation_roundtrip_cropped_frame() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let mp4 = directory.path().join("roundtrip.mp4");
        let region = DesktopRegion {
            x: 0,
            y: 0,
            width: 462,
            height: 286,
        };
        let (width, height) = (region.width as usize, region.height as usize);
        {
            let _media = MediaFoundation::start()?;
            let (writer, stream, _) =
                create_writer(&mp4, width as u32, height as u32, 24, 750_000, false, false)?;
            let mut pixels = vec![0; width * height * 4];
            for frame in 0..24 {
                for (index, pixel) in pixels.chunks_exact_mut(4).enumerate() {
                    let color = if index / width < height / 2 && index % width < frame * 20 {
                        [255, 0, 0, 255]
                    } else {
                        [0, 0, 255, 255]
                    };
                    pixel.copy_from_slice(&color);
                }
                let sample =
                    frame_sample(width as u32, height as u32, &pixels, frame as i64 * 416_667)?;
                submit_frame(&writer, stream, &sample, 416_667)?;
            }
            unsafe { writer.Finalize()? };
        }
        let gif = directory.path().join("roundtrip.gif");
        save_recording(&mp4, &gif)?;
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        let mut decoder = options.read_info(std::fs::File::open(gif)?)?;
        assert_eq!(
            (decoder.width(), decoder.height()),
            (width as u16, height as u16)
        );

        let mut count = 0;
        while let Some(frame) = decoder.read_next_frame()? {
            let upper = &frame.buffer[(20 * width + 20) * 4..][..3];
            let lower = &frame.buffer[((height - 20) * width + 20) * 4..][..3];
            if count == 0 {
                assert!(upper[0] > 180 && upper[2] < 40, "first frame: {upper:?}");
            }
            if count >= 5 {
                assert!(upper[0] < 40 && upper[2] > 180, "later frame: {upper:?}");
            }
            assert!(lower[0] > 180 && lower[2] < 40, "bottom: {lower:?}");
            count += 1;
        }
        assert_eq!(count, 10);
        Ok(())
    }
}
