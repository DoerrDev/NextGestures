//! 原生 UI 的共享设计令牌：浅色 / 深色两套配色，打开浮窗时按系统「应用模式」选择。
use windows::Win32::Foundation::{COLORREF, ERROR_SUCCESS};
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
use windows::core::w;

const fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
    COLORREF(r as u32 | (g as u32) << 8 | (b as u32) << 16)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Palette {
    pub surface: COLORREF,
    pub border: COLORREF,
    pub text: COLORREF,
    /// 标题等次要文字
    pub muted: COLORREF,
    /// 悬停时「点击复制」这类更弱的提示
    pub faint: COLORREF,
    pub accent: COLORREF,
    pub error: COLORREF,
    pub scroll: COLORREF,
    /// 加载占位条底色与扫过的亮带
    pub skeleton: COLORREF,
    pub skeleton_hi: COLORREF,
}

pub const LIGHT: Palette = Palette {
    surface: rgb(255, 255, 255),
    border: rgb(228, 229, 233),
    text: rgb(29, 29, 31),
    muted: rgb(138, 138, 146),
    faint: rgb(180, 180, 187),
    accent: rgb(0, 113, 227),
    error: rgb(207, 62, 62),
    scroll: rgb(196, 201, 209),
    skeleton: rgb(231, 233, 237),
    skeleton_hi: rgb(246, 247, 249),
};

pub const DARK: Palette = Palette {
    surface: rgb(38, 39, 43),
    border: rgb(60, 61, 67),
    text: rgb(236, 236, 239),
    muted: rgb(142, 142, 151),
    faint: rgb(100, 100, 108),
    accent: rgb(90, 168, 255),
    error: rgb(255, 123, 123),
    scroll: rgb(85, 87, 94),
    skeleton: rgb(52, 53, 58),
    skeleton_hi: rgb(68, 69, 76),
};

/// 读取系统「默认应用模式」；读不到时按浅色处理。
pub fn system_is_dark() -> bool {
    let mut value: u32 = 1;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut _),
            Some(&mut size),
        )
    };
    status == ERROR_SUCCESS && value == 0
}

pub fn current() -> Palette {
    if system_is_dark() { DARK } else { LIGHT }
}

// 以下为 96 DPI 下的逻辑像素，绘制前按所在显示器缩放。
pub const PAD_X: f32 = 16.0;
pub const PAD_TOP: f32 = 11.0;
pub const PAD_BOTTOM: f32 = 13.0;
/// 无标题（提示类）时的上下内边距
pub const PAD_Y_BARE: f32 = 10.0;
pub const TITLE_H: f32 = 18.0;
pub const TITLE_GAP: f32 = 3.0;
pub const MIN_TEXT_W: f32 = 160.0;
pub const MAX_TEXT_W: f32 = 370.0;
pub const ANCHOR_GAP: f32 = 8.0;
pub const WINDOW_RADIUS: f32 = 12.0;
pub const SHADOW_PAD: f32 = 16.0;
