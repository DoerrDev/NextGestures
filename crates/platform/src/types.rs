//! 各平台后端共用的、与系统 API 无关的类型。

use gesture_core::{Region, TriggerButton, WheelDir};

#[derive(Debug)]
pub enum HookEvent {
    /// A rate-limited wake signal. Never carries cursor positions.
    PointerActivity,
    /// 移动超过阈值，正式进入手势态
    Start { id: u32, button: Option<TriggerButton>, region: Option<Region>, point: (i32, i32) },
    Move { point: (i32, i32) },
    Wheel { dir: WheelDir, region: Option<Region>, point: (i32, i32) },
    LeftClick { point: (i32, i32) },
    End {
        id: u32,
        button: Option<TriggerButton>,
        region: Option<Region>,
        /// 没有画轨迹（纯滚轮）时为空
        points: Vec<(i32, i32)>,
        times: Vec<u32>,
        wheel: Vec<WheelDir>,
        left_click: bool,
    },
    Cancel,
    StrokeLimit { timeout: bool },
    /// 候选态直接松手，需要补发一次真实点击
    PassThroughClick { button: TriggerButton },
    /// 鼠标进出屏幕边角（配置了停留手势时才回报）
    EdgeHover { region: Option<Region> },
    /// 在边角内单击了触发键；未命中手势时需补发真实点击
    EdgeClick { button: TriggerButton, region: Region, point: (i32, i32) },
    /// 只为边角单击接管的按键被拖动了，补发按下交还给系统
    PassThroughPress { button: TriggerButton },
    /// 准心拾取结果
    Picked(Option<WindowInfo>),
    /// 拾取拖动中，当前指向窗口变化
    PickHover(Option<WindowInfo>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyRecEvent {
    /// 当前按住的修饰键，用于实时显示
    Mods(Vec<String>),
    /// 录到一个完整组合键，或暂停设置允许的单个修饰键
    Done(Vec<String>),
}

/// 等到全部松开才确认单个修饰键，不能把 Win+D 或 Ctrl+Alt 误录为单键。
#[derive(Default)]
pub(crate) struct ModifierRecorder(u32);

impl ModifierRecorder {
    pub fn update(&mut self, mods: u32) -> Option<u32> {
        if mods != 0 {
            self.0 |= mods;
            return None;
        }
        let seen = std::mem::take(&mut self.0);
        seen.is_power_of_two().then_some(seen)
    }
}

#[test]
fn modifier_recording_requires_a_single_modifier_and_release() {
    let mut rec = ModifierRecorder::default();
    for mask in [1, 3, 2, 0, 8] {
        assert_eq!(rec.update(mask), None);
    }
    assert_eq!(rec.update(0), Some(8));
    assert_eq!(rec.update(0), None);
}

/// 拾取到的窗口信息，供前端在拾取弹窗里做确认展示
#[derive(Debug, Clone, Default)]
pub struct WindowInfo {
    /// 平台窗口句柄（Windows 为 HWND）
    pub hwnd: isize,
    pub exe: String,
    pub path: String,
    pub title: String,
    /// `data:image/png;base64,...`，取不到则为空串
    pub icon: String,
}

pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub path: String,
    pub icon: Option<String>,
    /// Profile target using the same identity as window matching, when available.
    pub profile_target: Option<String>,
}

/// 贴图可用的剪贴板内容。
pub enum PinContent {
    /// 不透明 RGBA 像素（带透明度的图片已合成到白底上）。
    Image { width: i32, height: i32, pixels: Vec<u8> },
    /// 纯文本，以及来源程序提供的 RTF（Word、WPS、写字板等）。
    Text { text: String, rtf: Option<Vec<u8>> },
}

/// 全局快捷键：(修饰键位掩码, 主键码)。
/// 修饰键位沿用 Win32 的 MOD_* 取值：alt=1 ctrl=2 shift=4 meta(Win/Cmd)=8；
/// 主键码由各平台后端定义（Windows 为虚拟键码）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Chord(pub u32, pub u32);
