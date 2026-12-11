//! 系统声音录制（Windows）：WASAPI 环回采集默认播放设备，编码成 AAC 混进 MP4。

use crate::i18n;
use anyhow::{Context, Result};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

pub(super) const RATE: u32 = 48_000;
const CHANNELS: u16 = 2;
const BITS: u16 = 16;
const FRAME_BYTES: usize = (CHANNELS * BITS / 8) as usize;
const HNS: i64 = 10_000_000;
/// 设备给的时间戳与已写入长度相差不到 20 ms 视为连续，避免来回插入碎静音
const TOLERANCE: u64 = RATE as u64 / 50;
/// 静音铺到比录屏时间晚这么久的位置（100 ns），其间设备送来的数据按时间戳覆盖
const SILENCE_LAG: i64 = HNS / 5;
/// 设备缓冲 1 秒，视频循环在帧率很低或编码短暂卡住时也不会丢声音
const BUFFER: i64 = HNS;

struct Loopback {
    client: IAudioClient,
    capture: IAudioCaptureClient,
}

impl Loopback {
    fn start() -> Result<Self> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = WAVEFORMATEX {
                wFormatTag: 1,
                nChannels: CHANNELS,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * FRAME_BYTES as u32,
                nBlockAlign: FRAME_BYTES as u16,
                wBitsPerSample: BITS,
                cbSize: 0,
            };
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                BUFFER,
                0,
                &format,
                None,
            )?;
            let capture: IAudioCaptureClient = client.GetService()?;
            client.Start()?;
            Ok(Self { client, capture })
        }
    }

    /// 取走设备里已有的全部数据，回调参数：QPC 时间（100 ns）与 16-bit 立体声 PCM。
    fn drain(&self, mut sink: impl FnMut(u64, &[u8]) -> Result<()>) -> Result<()> {
        unsafe {
            while self.capture.GetNextPacketSize()? > 0 {
                let mut data = std::ptr::null_mut();
                let mut frames = 0;
                let mut flags = 0;
                let mut qpc = 0;
                self.capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut qpc))?;
                let length = frames as usize * FRAME_BYTES;
                let result = if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                    sink(qpc, &vec![0; length])
                } else {
                    sink(qpc, std::slice::from_raw_parts(data, length))
                };
                self.capture.ReleaseBuffer(frames)?;
                result?;
            }
        }
        Ok(())
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

fn qpc_now() -> i64 {
    let (mut counter, mut frequency) = (0, 0);
    unsafe {
        let _ = QueryPerformanceFrequency(&mut frequency);
        let _ = QueryPerformanceCounter(&mut counter);
    }
    (i128::from(counter) * i128::from(HNS) / i128::from(frequency.max(1))) as i64
}

fn audio_type(subtype: &windows::core::GUID) -> Result<IMFMediaType> {
    unsafe {
        let media = MFCreateMediaType()?;
        media.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        media.SetGUID(&MF_MT_SUBTYPE, subtype)?;
        media.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, u32::from(BITS))?;
        media.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE)?;
        media.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, u32::from(CHANNELS))?;
        Ok(media)
    }
}

/// 给 Sink Writer 加一条 AAC 音轨，返回流序号。
pub(super) fn add_stream(writer: &IMFSinkWriter) -> Result<u32> {
    unsafe {
        let output = audio_type(&MFAudioFormat_AAC)?;
        output.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 20_000)?;
        output.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)?;
        output.SetUINT32(&MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29)?;
        let stream = writer.AddStream(&output).context(i18n::t("b.rec.winAudio"))?;
        let input = audio_type(&MFAudioFormat_PCM)?;
        input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, FRAME_BYTES as u32)?;
        input.SetUINT32(
            &MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
            RATE * FRAME_BYTES as u32,
        )?;
        writer
            .SetInputMediaType(stream, &input, None::<&IMFAttributes>)
            .context(i18n::t("b.rec.winAudio"))?;
        Ok(stream)
    }
}

/// 把环回采集的声音按设备时间戳对齐到录屏时间线上写入。
/// 设备没有声音输出时不会产生数据，缺口用静音补齐，保证音画同步。
pub(super) struct AudioTrack {
    loopback: Loopback,
    stream: u32,
    origin: i64,
    written: u64,
}

impl AudioTrack {
    /// 必须在视频时钟开始计时之前调用，时间原点就是这一刻。
    pub fn start(stream: u32) -> Result<Self> {
        let loopback = Loopback::start().context(i18n::t("b.rec.winAudio"))?;
        Ok(Self {
            loopback,
            stream,
            origin: qpc_now(),
            written: 0,
        })
    }

    /// `now` 为录屏已经走过的时间（100 ns）。
    pub fn pump(&mut self, writer: &IMFSinkWriter, now: i64) -> Result<()> {
        let mut packets = Vec::new();
        self.loopback.drain(|qpc, pcm| {
            packets.push((qpc, pcm.to_vec()));
            Ok(())
        })?;
        for (qpc, pcm) in packets {
            let offset = (qpc as i64 - self.origin) * i64::from(RATE) / HNS;
            self.write_at(writer, offset, &pcm)?;
        }
        // MP4 写入器要求音视频大致同步推进，音轨落后太多会把视频写入一并卡住（实测
        // 会停约 1 秒）。所以设备没声音时也要用静音把音轨铺到「现在 - 延迟」，
        // 留出的延迟用来接设备稍后才送到的真实数据。
        let safe = ((now - SILENCE_LAG).max(0) as u64) * u64::from(RATE) / HNS as u64;
        if safe > self.written {
            self.silence(writer, safe - self.written)?;
        }
        Ok(())
    }

    /// `end` 为录屏结束时刻（100 ns），把音轨补到同样长度。
    pub fn finish(&mut self, writer: &IMFSinkWriter, end: i64) -> Result<()> {
        self.pump(writer, end)?;
        let target = (end.max(0) as u64) * u64::from(RATE) / HNS as u64;
        if target > self.written {
            self.silence(writer, target - self.written)?;
        }
        Ok(())
    }

    fn write_at(&mut self, writer: &IMFSinkWriter, offset: i64, pcm: &[u8]) -> Result<()> {
        let mut pcm = pcm;
        let mut at = offset;
        if at < 0 {
            // 开始录制之前设备里就缓存着的声音，丢掉
            let skip = (at.unsigned_abs() as usize).min(pcm.len() / FRAME_BYTES);
            pcm = &pcm[skip * FRAME_BYTES..];
            at = 0;
        }
        if pcm.is_empty() {
            return Ok(());
        }
        let at = at as u64;
        if at > self.written + TOLERANCE {
            self.silence(writer, at - self.written)?;
        } else if at < self.written {
            // 这段时间已经用静音（或上一包）占住了，只保留超出的部分
            let skip = ((self.written - at) as usize).min(pcm.len() / FRAME_BYTES);
            pcm = &pcm[skip * FRAME_BYTES..];
        }
        self.write(writer, pcm)
    }

    fn silence(&mut self, writer: &IMFSinkWriter, mut frames: u64) -> Result<()> {
        const CHUNK: u64 = RATE as u64;
        let zeros = vec![0; (frames.min(CHUNK) as usize) * FRAME_BYTES];
        while frames > 0 {
            let count = frames.min(CHUNK);
            self.write(writer, &zeros[..count as usize * FRAME_BYTES])?;
            frames -= count;
        }
        Ok(())
    }

    fn write(&mut self, writer: &IMFSinkWriter, pcm: &[u8]) -> Result<()> {
        let frames = (pcm.len() / FRAME_BYTES) as u64;
        if frames == 0 {
            return Ok(());
        }
        let time = |frames: u64| (frames * HNS as u64 / u64::from(RATE)) as i64;
        unsafe {
            let buffer = MFCreateMemoryBuffer(pcm.len() as u32)?;
            let mut address = std::ptr::null_mut();
            buffer.Lock(&mut address, None, None)?;
            std::ptr::copy_nonoverlapping(pcm.as_ptr(), address, pcm.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(pcm.len() as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time(self.written))?;
            sample.SetSampleDuration(time(self.written + frames) - time(self.written))?;
            writer
                .WriteSample(self.stream, &sample)
                .context(i18n::t("b.rec.winAudio"))?;
        }
        self.written += frames;
        Ok(())
    }
}
