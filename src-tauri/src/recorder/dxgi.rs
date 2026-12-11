//! DXGI 桌面复制：直接从 GPU 拿合成好的桌面画面。全屏 1080p 下 GDI BitBlt
//! 每帧要 20~30ms，到不了 60/120 帧；桌面复制只需要一次 GPU 拷贝加一次读回。
//! 画面不含鼠标指针，指针仍由调用方自己画。

use anyhow::{Context, Result, bail, ensure};
use windows::Win32::Foundation::HMODULE;
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::core::Interface;

pub(super) struct Duplicator {
    context: ID3D11DeviceContext,
    device: ID3D11Device,
    output: IDXGIOutput1,
    duplication: Option<IDXGIOutputDuplication>,
    staging: ID3D11Texture2D,
    /// 录制区域相对于该显示器左上角的位置
    left: u32,
    top: u32,
    width: u32,
    height: u32,
    has_frame: bool,
}

impl Duplicator {
    /// 录制区域必须完整落在一块未旋转的显示器内，否则返回错误由调用方退回 GDI。
    pub fn new(x: i32, y: i32, width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "录制区域无效");
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
            let (adapter, output, desc) = find_output(&factory, x, y, width, height)?;
            let mut device = None;
            let mut context = None;
            D3D11CreateDevice(
                &adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let device = device.context("创建 D3D11 设备失败")?;
            let context = context.context("创建 D3D11 设备失败")?;
            let staging_desc = D3D11_TEXTURE2D_DESC {
                Width: width as u32,
                Height: height as u32,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut staging = None;
            device.CreateTexture2D(&staging_desc, None, Some(&mut staging))?;
            let mut duplicator = Self {
                staging: staging.context("创建读回纹理失败")?,
                duplication: None,
                left: (x - desc.DesktopCoordinates.left) as u32,
                top: (y - desc.DesktopCoordinates.top) as u32,
                width: width as u32,
                height: height as u32,
                has_frame: false,
                output,
                device,
                context,
            };
            // 刚建好的复制第一次取帧会拿到整张桌面；拿不到就别用这条路
            for _ in 0..10 {
                duplicator.acquire(100)?;
                if duplicator.has_frame {
                    return Ok(duplicator);
                }
            }
            bail!("桌面复制取不到画面")
        }
    }

    /// 把最新的桌面画面按 BGRA、自上而下、紧密排列写进 `destination`。
    /// 桌面没有变化时保留上一帧的内容。
    pub fn copy_to(&mut self, destination: &mut [u8]) -> Result<()> {
        let row = self.width as usize * 4;
        ensure!(
            destination.len() >= row * self.height as usize,
            "录屏缓冲区太小"
        );
        unsafe {
            self.acquire(0)?;
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let source = mapped.pData as *const u8;
            let pitch = mapped.RowPitch as usize;
            for (index, line) in destination
                .chunks_exact_mut(row)
                .take(self.height as usize)
                .enumerate()
            {
                line.copy_from_slice(std::slice::from_raw_parts(source.add(index * pitch), row));
            }
            self.context.Unmap(&self.staging, 0);
        }
        Ok(())
    }

    /// 有新画面就拷进读回纹理。桌面切换（UAC、锁屏、改分辨率）会让复制失效，
    /// 这时重建复制，重建失败就先沿用上一帧。
    unsafe fn acquire(&mut self, timeout: u32) -> Result<()> {
        unsafe {
            if self.duplication.is_none() {
                match self.output.DuplicateOutput(&self.device) {
                    Ok(duplication) => {
                        let desc = duplication.GetDesc();
                        ensure!(
                            desc.Rotation == DXGI_MODE_ROTATION_IDENTITY
                                || desc.Rotation == DXGI_MODE_ROTATION_UNSPECIFIED,
                            "显示器处于旋转状态"
                        );
                        self.duplication = Some(duplication);
                    }
                    Err(error) if self.has_frame => {
                        log::debug!("桌面复制暂不可用：{error}");
                        return Ok(());
                    }
                    Err(error) => return Err(error).context("无法复制桌面"),
                }
            }
            let Some(duplication) = &self.duplication else {
                return Ok(());
            };
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            match duplication.AcquireNextFrame(timeout, &mut info, &mut resource) {
                Ok(()) => {}
                Err(error) if error.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(()),
                Err(error) if error.code() == DXGI_ERROR_ACCESS_LOST => {
                    self.duplication = None;
                    return Ok(());
                }
                Err(error) => return Err(error).context("读取桌面画面失败"),
            }
            // 只有指针移动时 LastPresentTime 为 0，画面没变，不用拷
            let copied = (|| -> Result<()> {
                if info.LastPresentTime == 0 && self.has_frame {
                    return Ok(());
                }
                let texture: ID3D11Texture2D = resource.context("桌面画面为空")?.cast()?;
                let area = D3D11_BOX {
                    left: self.left,
                    top: self.top,
                    front: 0,
                    right: self.left + self.width,
                    bottom: self.top + self.height,
                    back: 1,
                };
                self.context.CopySubresourceRegion(
                    &self.staging,
                    0,
                    0,
                    0,
                    0,
                    &texture,
                    0,
                    Some(&area),
                );
                self.has_frame = true;
                Ok(())
            })();
            let _ = duplication.ReleaseFrame();
            copied
        }
    }
}

unsafe fn find_output(
    factory: &IDXGIFactory1,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(IDXGIAdapter1, IDXGIOutput1, DXGI_OUTPUT_DESC)> {
    unsafe {
        let mut adapter_index = 0;
        while let Ok(adapter) = factory.EnumAdapters1(adapter_index) {
            adapter_index += 1;
            let mut output_index = 0;
            while let Ok(output) = adapter.EnumOutputs(output_index) {
                output_index += 1;
                let desc = output.GetDesc()?;
                let r = desc.DesktopCoordinates;
                if desc.AttachedToDesktop.as_bool()
                    && x >= r.left
                    && y >= r.top
                    && x + width <= r.right
                    && y + height <= r.bottom
                {
                    return Ok((adapter, output.cast()?, desc));
                }
            }
        }
        bail!("录制区域不在单块显示器内")
    }
}
