//! 悬浮结果窗：显示翻译（流式增长）、提示信息或错误。
//! - 只有一行淡色小标题 + 正文，没有按钮；配色跟随系统深浅色
//! - 点击卡片复制结果；提示 / 出错卡片点击即关闭
//! - 不抢焦点（WS_EX_NOACTIVATE），Esc / 点击外部 / 目标窗口切换时关闭
//! - 位置像右键菜单一样自适应：优先放在选区上方，其次下方、右侧、左侧，始终不超出显示器工作区
//! - 内容超过可用高度时可滚轮滚动，流式输出时自动跟随到底部

use super::WM_APP_WHEEL;
use super::anchor;
use super::drawing;
use super::theme;
use super::utf16;
use std::cell::RefCell;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::w;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// AI 动作结果（气泡显示，或替换失败时改为显示），标题为动作名
    Result,
    /// 已替换原文后显示的说明（动作开启了「显示说明」）
    Tutor,
    Info,
    Error,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side {
    Above,
    Below,
    Right,
    Left,
    /// 四周都放不下时退化为靠近鼠标，不可避免地会遮挡部分文字
    Overlay,
}

const WM_MOUSELEAVE: u32 = 0x02A3;
const TIMER_FG: usize = 1;
const TIMER_AUTOCLOSE: usize = 2;
/// 流式生成时标题前小圆点的呼吸动画
const TIMER_PULSE: usize = 3;
/// 「已复制」反馈结束后恢复标题
const TIMER_COPIED: usize = 4;
const PULSE_MS: u32 = 60;
const COPIED_MS: u32 = 1400;

struct Popup {
    hwnd: HWND,
    kind: Kind,
    palette: theme::Palette,
    /// 自定义标题（动作名），空串时用 Kind 的默认标题
    title: String,
    anchor: RECT,
    work: RECT,
    scale: f32,
    side: Option<Side>,
    /// 放在选区上方时记住卡片顶部：之后高度变化只移动底边，标题和正文不跳
    pinned_top: Option<i32>,
    text: String,
    estimate: Option<String>,
    streaming: bool,
    failed: bool,
    font: HFONT,
    title_font: HFONT,
    line_h: i32,
    text_w: i32,
    content_h: i32,
    view_h: i32,
    scroll: i32,
    follow: bool,
    w: i32,
    h: i32,
    /// 鼠标是否在卡片上
    hover: bool,
    tracking: bool,
    pulse: u32,
    copied: bool,
    fg: HWND,
}

thread_local! {
    static POPUP: RefCell<Option<Popup>> = const { RefCell::new(None) };
}

pub struct Options<'a> {
    pub kind: Kind,
    pub title: &'a str,
    pub text: &'a str,
    /// 用于预估最终尺寸（翻译模式传原文），减少流式过程中窗口跳动
    pub estimate: Option<&'a str>,
    pub streaming: bool,
    pub font_size: f32,
    pub auto_close_ms: u32,
}

pub fn is_open() -> bool {
    POPUP.with(|p| p.borrow().is_some())
}

fn make_font(pt: f32, scale: f32, weight: i32) -> HFONT {
    let mut lf = LOGFONTW {
        lfHeight: -(pt * 96.0 * scale / 72.0).round() as i32,
        lfWeight: weight,
        lfQuality: CLEARTYPE_QUALITY,
        ..Default::default()
    };
    let face = utf16("Microsoft YaHei UI");
    lf.lfFaceName[..face.len()].copy_from_slice(&face);
    unsafe { CreateFontIndirectW(&lf) }
}

pub fn open(anchor: RECT, o: Options) {
    close();
    let work = anchor::work_area(&anchor);
    let scale = anchor::scale_for(&anchor);
    unsafe {
        let hinst = GetModuleHandleW(None).unwrap_or_default();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(wndproc),
            hInstance: hinst.into(),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            lpszClassName: w!("NextGesturesQuickFormaterPopup"),
            ..Default::default()
        };
        RegisterClassW(&wc);
        let Ok(hwnd) = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("NextGesturesQuickFormaterPopup"),
            w!("QuickFormater"),
            WS_POPUP,
            0,
            0,
            1,
            1,
            None,
            None,
            Some(hinst.into()),
            None,
        ) else {
            return;
        };
        let font = make_font(o.font_size, scale, 400);
        let title_font = make_font(9.0, scale, 400);
        let mut p = Popup {
            hwnd,
            kind: o.kind,
            palette: theme::current(),
            title: o.title.to_owned(),
            anchor,
            work,
            scale,
            side: None,
            pinned_top: None,
            text: normalize(o.text),
            estimate: o.estimate.map(normalize),
            streaming: o.streaming,
            failed: o.kind == Kind::Error,
            font,
            title_font,
            line_h: 0,
            text_w: 0,
            content_h: 0,
            view_h: 0,
            scroll: 0,
            follow: true,
            w: 0,
            h: 0,
            hover: false,
            tracking: false,
            pulse: 0,
            copied: false,
            fg: GetForegroundWindow(),
        };
        p.relayout();
        POPUP.with(|s| *s.borrow_mut() = Some(p));

        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        super::hooks::set_popup(hwnd, (theme::SHADOW_PAD * scale).round() as i32);
        SetTimer(Some(hwnd), TIMER_FG, 250, None);
        if o.streaming {
            SetTimer(Some(hwnd), TIMER_PULSE, PULSE_MS, None);
        }
        if o.auto_close_ms > 0 {
            SetTimer(Some(hwnd), TIMER_AUTOCLOSE, o.auto_close_ms, None);
        }
    }
}

pub fn close() {
    let hwnd = POPUP.with(|p| p.borrow().as_ref().map(|p| p.hwnd));
    if let Some(hwnd) = hwnd {
        super::hooks::set_popup(HWND::default(), 0);
        unsafe {
            let _ = DestroyWindow(hwnd);
        }
    }
}

fn with_popup(f: impl FnOnce(&mut Popup)) {
    POPUP.with(|p| {
        if let Ok(mut b) = p.try_borrow_mut() {
            if let Some(p) = b.as_mut() {
                f(p);
            }
        }
    });
}

pub fn append(s: &str) {
    with_popup(|p| {
        p.text.push_str(&normalize(s));
        p.relayout();
    });
}

/// 结束加载 / 流式输出，换成最终内容；替换模式下 `kind` 可能变成说明或提示
pub fn finish(kind: Kind, text: &str, auto_close_ms: u32) {
    with_popup(|p| {
        if kind != p.kind {
            // 预估宽度只对同类结果有意义，换类型后按实际内容收缩
            p.kind = kind;
            p.estimate = None;
        }
        p.text = normalize(text);
        p.stop_streaming();
        if auto_close_ms > 0 {
            unsafe {
                SetTimer(Some(p.hwnd), TIMER_AUTOCLOSE, auto_close_ms, None);
            }
        }
        if p.text.trim().is_empty() {
            p.text = "AI 返回了空内容".into();
            p.failed = true;
        }
        p.relayout();
    });
}

pub fn fail(msg: &str) {
    with_popup(|p| {
        p.stop_streaming();
        p.failed = true;
        if p.text.trim().is_empty() {
            p.text = msg.to_string();
            p.kind = Kind::Error;
        } else {
            p.text.push_str("\n\n⚠ ");
            p.text.push_str(msg);
        }
        p.relayout();
    });
}

/// 按 t（0..=1）从 a 过渡到 b
fn mix(a: COLORREF, b: COLORREF, t: f32) -> COLORREF {
    let ch = |c: COLORREF, shift: u32| ((c.0 >> shift) & 255) as f32;
    let lerp =
        |shift: u32| ((ch(a, shift) + (ch(b, shift) - ch(a, shift)) * t).round() as u32) << shift;
    COLORREF(lerp(0) | lerp(8) | lerp(16))
}

fn normalize(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

unsafe fn rounded_fill(hdc: HDC, r: RECT, radius: i32, color: COLORREF) {
    drawing::rounded_fill(hdc, r, radius as f32, color);
}

unsafe fn label(hdc: HDC, text: &str, r: &mut RECT, color: COLORREF, align: DRAW_TEXT_FORMAT) {
    SetTextColor(hdc, color);
    draw_text(
        hdc,
        &mut utf16(text),
        r,
        DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS | align,
    );
}

const DT_TEXT: DRAW_TEXT_FORMAT =
    DRAW_TEXT_FORMAT(DT_WORDBREAK.0 | DT_NOPREFIX.0 | DT_EDITCONTROL.0 | DT_EXPANDTABS.0);

/// DrawTextW 的空串保护：windows-rs 对空切片会传入悬空指针，GDI 会因此崩溃
unsafe fn draw_text(hdc: HDC, buf: &mut [u16], r: &mut RECT, fmt: DRAW_TEXT_FORMAT) -> i32 {
    if buf.is_empty() {
        if fmt.contains(DT_CALCRECT) {
            r.right = r.left;
            r.bottom = r.top;
        }
        return 0;
    }
    DrawTextW(hdc, buf, r, fmt)
}

unsafe fn measure_natural(hdc: HDC, s: &str) -> i32 {
    let mut buf = utf16(s);
    let mut r = RECT::default();
    draw_text(
        hdc,
        &mut buf,
        &mut r,
        DT_CALCRECT | DT_NOPREFIX | DT_EXPANDTABS,
    );
    r.right
}

unsafe fn measure_height(hdc: HDC, s: &str, width: i32) -> i32 {
    let mut buf = utf16(s);
    let mut r = RECT {
        left: 0,
        top: 0,
        right: width,
        bottom: 0,
    };
    draw_text(hdc, &mut buf, &mut r, DT_TEXT | DT_CALCRECT);
    r.bottom
}

/// 选择摆放方向并计算窗口矩形。
/// `sticky` 为上次的方向：只要还放得下就不换，避免流式增长时窗口来回跳。
pub fn place(
    anchor: RECT,
    work: RECT,
    w: i32,
    h: i32,
    gap: i32,
    sticky: Option<Side>,
    min_h: i32,
    cursor: POINT,
) -> (Side, RECT) {
    let ww = work.right - work.left;
    let wh = work.bottom - work.top;
    let avail = |s: Side| -> (i32, i32) {
        match s {
            Side::Above => (ww, anchor.top - gap - work.top),
            Side::Below => (ww, work.bottom - anchor.bottom - gap),
            Side::Right => (work.right - anchor.right - gap, wh),
            Side::Left => (anchor.left - gap - work.left, wh),
            Side::Overlay => (ww, wh),
        }
    };
    let fits = |s: Side| {
        let (aw, ah) = avail(s);
        aw >= w && ah >= h
    };
    let order = [Side::Above, Side::Below, Side::Right, Side::Left];
    let min_w = w.min(ww / 3);

    let side = if let Some(s) = sticky.filter(|s| fits(*s)) {
        s
    } else if let Some(s) = order.into_iter().find(|s| fits(*s)) {
        s
    } else {
        // 都放不下完整内容：保持原方向（若仍有合理空间），否则选可见面积最大的方向（内容可滚动）
        let usable = |s: Side| {
            let (aw, ah) = avail(s);
            aw >= min_w && ah >= min_h
        };
        let area = |s: Side| {
            let (aw, ah) = avail(s);
            aw.min(w).max(0) as i64 * ah.min(h).max(0) as i64
        };
        match sticky.filter(|s| *s != Side::Overlay && usable(*s)) {
            Some(s) => s,
            None => order
                .into_iter()
                .filter(|s| usable(*s))
                .max_by_key(|s| area(*s))
                .unwrap_or(Side::Overlay),
        }
    };

    let (aw, ah) = avail(side);
    let rw = w.min(aw).max(1);
    let rh = h.min(ah).max(1);
    let clamp_x = |x: i32| x.min(work.right - rw).max(work.left);
    let clamp_y = |y: i32| y.min(work.bottom - rh).max(work.top);
    let (x, y) = match side {
        Side::Above => (clamp_x(anchor.left), anchor.top - gap - rh),
        Side::Below => (clamp_x(anchor.left), anchor.bottom + gap),
        Side::Right => (anchor.right + gap, clamp_y(anchor.top)),
        Side::Left => (anchor.left - gap - rw, clamp_y(anchor.top)),
        Side::Overlay => (clamp_x(cursor.x + gap * 2), clamp_y(cursor.y + gap * 3)),
    };
    (
        side,
        RECT {
            left: x,
            top: y,
            right: x + rw,
            bottom: y + rh,
        },
    )
}

impl Popup {
    fn s(&self, v: f32) -> i32 {
        (v * self.scale).round() as i32
    }

    /// 提示类只有一句话，不显示标题
    fn has_title(&self) -> bool {
        self.kind != Kind::Info
    }

    /// (水平内边距, 正文顶部, 底部内边距)
    fn chrome(&self) -> (i32, i32, i32) {
        if self.has_title() {
            (
                self.s(theme::PAD_X),
                self.s(theme::PAD_TOP + theme::TITLE_H + theme::TITLE_GAP),
                self.s(theme::PAD_BOTTOM),
            )
        } else {
            (
                self.s(theme::PAD_X),
                self.s(theme::PAD_Y_BARE),
                self.s(theme::PAD_Y_BARE),
            )
        }
    }

    /// 等待 AI 返回第一个字：正文位置显示两条闪光占位条
    fn loading(&self) -> bool {
        self.streaming && self.text.is_empty()
    }

    /// 实际文字高度（决定滚动范围）
    unsafe fn body_h(&self, hdc: HDC) -> i32 {
        if self.loading() {
            self.line_h
        } else {
            measure_height(hdc, &self.text, self.text_w).max(self.line_h)
        }
    }

    /// 正文区域高度：生成过程中按原文预估的最终高度预留，只增不减，结束时才收一次
    unsafe fn box_h(&self, hdc: HDC) -> i32 {
        let reserve = match (&self.estimate, self.streaming) {
            (Some(e), true) => measure_height(hdc, e, self.text_w),
            _ => 0,
        };
        self.content_h.max(reserve)
    }

    /// 占位条：按预留的行数画（最多 3 条），最后一条短一些；一道亮带从左往右扫过
    unsafe fn paint_skeleton(&self, hdc: HDC, left: i32, top: i32) {
        let pal = self.palette;
        let bar_h = self.s(9.0).max(4);
        let radius = bar_h / 2;
        let t = (self.pulse as f32 * PULSE_MS as f32 / 1400.0).fract();
        let rows = (self.view_h / self.line_h).clamp(1, 3);
        let bars = (0..rows).map(|row| {
            let frac = match (rows, row == rows - 1) {
                (1, _) => 0.7,
                (_, true) => 0.62,
                _ => 1.0f32,
            };
            (row, frac)
        });
        for (row, frac) in bars {
            let width = (self.text_w as f32 * frac) as i32;
            let y = top + row * self.line_h + (self.line_h - bar_h) / 2;
            let bar = RECT {
                left,
                top: y,
                right: left + width,
                bottom: y + bar_h,
            };
            rounded_fill(hdc, bar, radius, pal.skeleton);
            // 亮带只画在两端圆角之间，免得把圆角盖成直角
            let center = -0.3 + 1.6 * t;
            let band = 0.25;
            let step = self.s(2.0).max(1);
            let mut x = bar.left + radius;
            while x < bar.right - radius {
                let pos = (x - left) as f32 / self.text_w as f32;
                let k = (1.0 - ((pos - center) / band).abs()).max(0.0);
                if k > 0.0 {
                    let brush = CreateSolidBrush(mix(pal.skeleton, pal.skeleton_hi, k));
                    let strip = RECT {
                        left: x,
                        top: bar.top,
                        right: (x + step).min(bar.right - radius),
                        bottom: bar.bottom,
                    };
                    FillRect(hdc, &strip, brush);
                    let _ = DeleteObject(brush.into());
                }
                x += step;
            }
        }
    }

    fn stop_streaming(&mut self) {
        self.streaming = false;
        unsafe {
            let _ = KillTimer(Some(self.hwnd), TIMER_PULSE);
        }
    }

    fn relayout(&mut self) {
        let (pad, body_top, bpad) = self.chrome();
        let chrome_v = body_top + bpad;
        let work_w = self.work.right - self.work.left;
        let work_h = self.work.bottom - self.work.top;
        let max_text_w = self
            .s(theme::MAX_TEXT_W)
            .min(work_w - 2 * pad - self.s(16.0))
            .max(1);
        let min_text_w = self.s(theme::MIN_TEXT_W).min(max_text_w);
        let max_h = (work_h as f32 * 0.6) as i32;

        unsafe {
            let hdc = GetDC(Some(self.hwnd));
            let old = SelectObject(hdc, self.font.into());
            self.line_h = measure_height(hdc, "国", 1000).max(1);

            let mut natural = measure_natural(hdc, &self.text);
            if let Some(e) = &self.estimate {
                natural = natural.max(measure_natural(hdc, e));
            }
            self.text_w = natural.clamp(min_text_w, max_text_w);
            self.content_h = self.body_h(hdc);
            let est_h = self
                .estimate
                .as_ref()
                .map(|e| measure_height(hdc, e, self.text_w))
                .unwrap_or(0);

            let w = self.text_w + 2 * pad;
            let h = (self.box_h(hdc) + chrome_v).min(max_h);
            let gap = self.s(theme::ANCHOR_GAP);
            let min_h = self.line_h * 2 + chrome_v;
            let cursor = anchor::cursor_pos();

            if self.side.is_none() {
                // 首次摆放按预估的最终高度选方向
                let h_est = (self.content_h.max(est_h) + chrome_v).min(max_h);
                self.side =
                    Some(place(self.anchor, self.work, w, h_est, gap, None, min_h, cursor).0);
            }
            let (mut side, mut r) =
                place(self.anchor, self.work, w, h, gap, self.side, min_h, cursor);
            // 极窄侧边放不下可读的正文，退回屏幕内完整浮窗。
            if r.right - r.left < min_text_w + 2 * pad {
                (side, r) = place(
                    self.anchor,
                    self.work,
                    w,
                    h,
                    gap,
                    Some(Side::Overlay),
                    min_h,
                    cursor,
                );
            }
            // 侧边空间不足时窗口会收窄；按实际正文宽度重新测量，防止长文被右侧裁掉。
            SelectObject(hdc, self.font.into());
            self.text_w = (r.right - r.left - 2 * pad).max(1);
            self.content_h = self.body_h(hdc);
            let actual_h = (self.box_h(hdc) + chrome_v).min(max_h);
            let (side, measured) = place(
                self.anchor,
                self.work,
                r.right - r.left,
                actual_h,
                gap,
                Some(side),
                min_h,
                cursor,
            );
            r = measured;
            // 在选区上方时 place 让底边贴住选区，高度一变顶部就跟着跳；
            // 改为保持上次的顶部，只要底边还压不到选区。
            if side == Side::Above {
                let limit = self.anchor.top - gap;
                let height = r.bottom - r.top;
                if let Some(top) = self.pinned_top.filter(|_| self.side == Some(Side::Above)) {
                    if top + height <= limit {
                        r.top = top;
                        r.bottom = top + height;
                    }
                }
                self.pinned_top = Some(r.top);
            } else {
                self.pinned_top = None;
            }
            SelectObject(hdc, old);
            ReleaseDC(Some(self.hwnd), hdc);
            self.side = Some(side);
            self.w = r.right - r.left;
            self.h = r.bottom - r.top;
            self.view_h = (self.h - chrome_v).max(1);

            let max_scroll = (self.content_h - self.view_h).max(0);
            self.scroll = if self.follow && self.streaming {
                max_scroll
            } else {
                self.scroll.clamp(0, max_scroll)
            };

            let inset = self.s(theme::SHADOW_PAD);
            let _ = SetWindowPos(
                self.hwnd,
                Some(HWND_TOPMOST),
                r.left - inset,
                r.top - inset,
                self.w + 2 * inset,
                self.h + 2 * inset,
                SWP_NOACTIVATE,
            );
            self.present();
        }
    }

    /// 标题文字与颜色；第三项为悬停时追加的弱提示
    fn title_line(&self) -> (&str, COLORREF, Option<&'static str>) {
        let p = &self.palette;
        if self.copied {
            return ("已复制 ✓", p.accent, None);
        }
        if self.failed {
            return ("出错了", p.error, None);
        }
        let title = match self.kind {
            Kind::Result if !self.title.is_empty() => &self.title,
            Kind::Result => "AI 结果",
            Kind::Tutor => "修改说明",
            Kind::Info => "提示",
            Kind::Error => "出错了",
        };
        let hint = (self.hover && self.can_copy()).then_some(" · 点击复制");
        (title, p.muted, hint)
    }

    fn can_copy(&self) -> bool {
        !self.streaming
            && !self.failed
            && matches!(self.kind, Kind::Result | Kind::Tutor)
            && !self.text.trim().is_empty()
    }

    /// 提示 / 出错卡片没有可复制内容，点击即关闭
    fn click_closes(&self) -> bool {
        !self.streaming && !self.can_copy()
    }

    fn card_rect(&self) -> RECT {
        RECT {
            left: 0,
            top: 0,
            right: self.w,
            bottom: self.h,
        }
    }

    fn client_point(&self, pt: POINT) -> POINT {
        let inset = self.s(theme::SHADOW_PAD);
        POINT {
            x: pt.x - inset,
            y: pt.y - inset,
        }
    }

    fn frame(&self) -> Option<drawing::Surface> {
        unsafe {
            let card = drawing::Surface::new(self.w, self.h)?;
            self.paint(card.dc);
            // 在读取 GDI 写入的 DIB 像素之前等待该线程的批处理完成。
            let _ = GdiFlush();
            let inset = self.s(theme::SHADOW_PAD);
            let mut output = drawing::Surface::new(self.w + 2 * inset, self.h + 2 * inset)?;
            drawing::compose(
                &card,
                &mut output,
                inset,
                theme::WINDOW_RADIUS * self.scale,
                self.palette.border,
                self.scale,
            );
            Some(output)
        }
    }

    fn present(&self) {
        unsafe {
            let Some(output) = self.frame() else {
                return;
            };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let size = SIZE {
                cx: output.width,
                cy: output.height,
            };
            let origin = POINT::default();
            if let Err(e) = UpdateLayeredWindow(
                self.hwnd,
                None,
                None,
                Some(&size),
                Some(output.dc),
                Some(&origin),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            ) {
                log::debug!("popup composition failed: {e}");
            }
        }
    }

    unsafe fn paint(&self, hdc: HDC) {
        let (pad, body_top, _bpad) = self.chrome();
        let pal = self.palette;
        let mem = CreateCompatibleDC(Some(hdc));
        let bmp = CreateCompatibleBitmap(hdc, self.w, self.h);
        let old_bmp = SelectObject(mem, bmp.into());
        let bg = CreateSolidBrush(pal.surface);
        FillRect(mem, &self.card_rect(), bg);
        let _ = DeleteObject(bg.into());
        // 表面先作为不透明内容绘制，present 再为圆角和阴影生成覆盖率 alpha。
        SetBkMode(mem, TRANSPARENT);
        let old_font = SelectObject(mem, self.title_font.into());

        // 标题：一行淡色小字；生成中前面有呼吸小圆点，悬停时追加「点击复制」。
        if self.has_title() {
            let top = self.s(theme::PAD_TOP);
            let bottom = top + self.s(theme::TITLE_H);
            let right = self.w - pad;
            let mut left = pad;
            if self.streaming {
                let phase = self.pulse as f32 * PULSE_MS as f32 / 1100.0 * std::f32::consts::TAU;
                let fade = (1.0 - phase.cos()) * 0.5 * 0.75;
                let size = self.s(6.0).max(4);
                let y = (top + bottom - size) / 2;
                rounded_fill(
                    mem,
                    RECT {
                        left,
                        top: y,
                        right: left + size,
                        bottom: y + size,
                    },
                    size / 2,
                    mix(pal.accent, pal.surface, fade),
                );
                left += size + self.s(6.0);
            }
            let (title, color, hint) = self.title_line();
            let mut tr = RECT {
                left,
                top,
                right,
                bottom,
            };
            label(mem, title, &mut tr, color, DT_LEFT);
            if let Some(hint) = hint {
                let mut measured = RECT {
                    left,
                    top,
                    right,
                    bottom,
                };
                draw_text(
                    mem,
                    &mut utf16(title),
                    &mut measured,
                    DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX,
                );
                let mut hr = RECT {
                    left: measured.right,
                    top,
                    right,
                    bottom,
                };
                label(mem, hint, &mut hr, pal.faint, DT_LEFT);
            }
        }

        // 正文：仅裁切正文区域，滚动不影响标题。
        SelectObject(mem, self.font.into());
        let view = RECT {
            left: pad,
            top: body_top,
            right: pad + self.text_w,
            bottom: body_top + self.view_h,
        };
        IntersectClipRect(mem, view.left, view.top, view.right, view.bottom);
        let mut tr = RECT {
            left: pad,
            top: body_top - self.scroll,
            right: pad + self.text_w,
            bottom: body_top - self.scroll + self.content_h,
        };
        if self.loading() {
            self.paint_skeleton(mem, pad, body_top);
        } else {
            SetTextColor(mem, pal.text);
            let mut buf = utf16(&self.text);
            draw_text(mem, &mut buf, &mut tr, DT_TEXT);
        }
        SelectClipRgn(mem, None);

        if self.content_h > self.view_h {
            let track_h = self.view_h;
            let thumb_h = ((track_h as f32 * self.view_h as f32 / self.content_h as f32) as i32)
                .max(self.s(16.0))
                .min(track_h);
            let max_scroll = self.content_h - self.view_h;
            let thumb_y = body_top
                + ((track_h - thumb_h) as f32 * self.scroll as f32 / max_scroll as f32) as i32;
            let x = self.w - self.s(7.0);
            rounded_fill(
                mem,
                RECT {
                    left: x,
                    top: thumb_y,
                    right: x + self.s(3.0),
                    bottom: thumb_y + thumb_h,
                },
                self.s(2.0),
                pal.scroll,
            );
        }

        SelectObject(mem, old_font);
        let _ = BitBlt(hdc, 0, 0, self.w, self.h, Some(mem), 0, 0, SRCCOPY);
        SelectObject(mem, old_bmp);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
    }

    fn scroll_by(&mut self, delta: i32) {
        let max_scroll = (self.content_h - self.view_h).max(0);
        self.scroll = (self.scroll - delta * self.line_h * 3 / 120).clamp(0, max_scroll);
        self.follow = self.scroll >= max_scroll;
        self.present();
    }

    /// 返回 true 表示应关闭浮窗
    fn click(&mut self, pt: POINT) -> bool {
        if !unsafe { PtInRect(&self.card_rect(), pt) }.as_bool() {
            return false;
        }
        if self.click_closes() {
            return true;
        }
        if !self.can_copy() {
            return false;
        }
        match super::super::selection::copy_result(self.hwnd.0 as usize, self.text.trim()) {
            Ok(()) => {
                self.copied = true;
                unsafe {
                    SetTimer(Some(self.hwnd), TIMER_COPIED, COPIED_MS, None);
                }
            }
            Err(e) => log::debug!("copy failed: {e}"),
        }
        self.present();
        false
    }
}

fn lparam_point(lparam: LPARAM) -> POINT {
    POINT {
        x: (lparam.0 & 0xFFFF) as i16 as i32,
        y: ((lparam.0 >> 16) & 0xFFFF) as i16 as i32,
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_ERASEBKGND => return LRESULT(1),
        WM_PRINT | WM_PRINTCLIENT => {
            POPUP.with(|p| {
                if let Ok(b) = p.try_borrow() {
                    if let Some(frame) = b.as_ref().and_then(Popup::frame) {
                        let dest = HDC(wparam.0 as *mut _);
                        let _ = BitBlt(
                            dest,
                            0,
                            0,
                            frame.width,
                            frame.height,
                            Some(frame.dc),
                            0,
                            0,
                            SRCCOPY,
                        );
                    }
                }
            });
            return LRESULT(0);
        }
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let _ = BeginPaint(hwnd, &mut ps);
            POPUP.with(|p| {
                if let Ok(b) = p.try_borrow() {
                    if let Some(p) = b.as_ref() {
                        p.present();
                    }
                }
            });
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        WM_MOUSEMOVE => {
            let pt = lparam_point(lparam);
            with_popup(|p| {
                let pt = p.client_point(pt);
                if !p.tracking {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    p.tracking = TrackMouseEvent(&mut tme).is_ok();
                }
                let hover = PtInRect(&p.card_rect(), pt).as_bool();
                if hover != p.hover {
                    p.hover = hover;
                    p.present();
                }
            });
            return LRESULT(0);
        }
        WM_MOUSELEAVE => {
            with_popup(|p| {
                p.tracking = false;
                if p.hover {
                    p.hover = false;
                    p.present();
                }
            });
            return LRESULT(0);
        }
        WM_SETCURSOR => {
            let mut hover = false;
            with_popup(|p| hover = p.hover && (p.can_copy() || p.click_closes()));
            if hover {
                SetCursor(LoadCursorW(None, IDC_HAND).ok());
                return LRESULT(1);
            }
        }
        WM_LBUTTONDOWN => {
            let pt = lparam_point(lparam);
            let mut dismiss = false;
            with_popup(|p| {
                let pt = p.client_point(pt);
                dismiss = p.click(pt);
            });
            // 借用释放后再销毁；WM_NCDESTROY 需要取出 Popup 并释放字体。
            if dismiss {
                close();
            }
            return LRESULT(0);
        }
        WM_APP_WHEEL => {
            let delta = wparam.0 as isize as i32;
            with_popup(|p| p.scroll_by(delta));
            return LRESULT(0);
        }
        WM_TIMER => {
            match wparam.0 {
                TIMER_PULSE => {
                    with_popup(|p| {
                        if p.streaming {
                            p.pulse = p.pulse.wrapping_add(1);
                            p.present();
                        } else {
                            let _ = KillTimer(Some(hwnd), TIMER_PULSE);
                        }
                    });
                    return LRESULT(0);
                }
                TIMER_COPIED => {
                    let _ = KillTimer(Some(hwnd), TIMER_COPIED);
                    with_popup(|p| {
                        p.copied = false;
                        p.present();
                    });
                    return LRESULT(0);
                }
                _ => {}
            }
            let mut close_it = wparam.0 == TIMER_AUTOCLOSE;
            if wparam.0 == TIMER_FG {
                // 用户切换到别的窗口（Alt+Tab、任务栏等）时自动关闭
                with_popup(|p| close_it = GetForegroundWindow() != p.fg);
            }
            if close_it {
                super::hooks::set_popup(HWND::default(), 0);
                let _ = DestroyWindow(hwnd);
            }
            return LRESULT(0);
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            return LRESULT(0);
        }
        WM_NCDESTROY => {
            let p = POPUP.with(|p| p.try_borrow_mut().ok().and_then(|mut b| b.take()));
            if let Some(p) = p {
                let _ = DeleteObject(p.font.into());
                let _ = DeleteObject(p.title_font.into());
            }
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK: RECT = RECT {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1040,
    };
    const CUR: POINT = POINT { x: 500, y: 500 };

    fn r(l: i32, t: i32, rr: i32, b: i32) -> RECT {
        RECT {
            left: l,
            top: t,
            right: rr,
            bottom: b,
        }
    }

    fn inside(a: &RECT, w: &RECT) -> bool {
        a.left >= w.left && a.top >= w.top && a.right <= w.right && a.bottom <= w.bottom
    }

    fn overlaps(a: &RECT, b: &RECT) -> bool {
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    }

    #[test]
    fn prefers_above() {
        let a = r(100, 500, 400, 520);
        let (s, p) = place(a, WORK, 300, 100, 6, None, 60, CUR);
        assert_eq!(s, Side::Above);
        assert_eq!(p.bottom, 494);
        assert!(!overlaps(&p, &a));
    }

    #[test]
    fn below_when_near_top() {
        let a = r(100, 20, 400, 40);
        let (s, p) = place(a, WORK, 300, 100, 6, None, 60, CUR);
        assert_eq!(s, Side::Below);
        assert!(inside(&p, &WORK) && !overlaps(&p, &a));
    }

    #[test]
    fn clamps_to_right_edge() {
        let a = r(1800, 500, 1900, 520);
        let (_, p) = place(a, WORK, 400, 100, 6, None, 60, CUR);
        assert!(inside(&p, &WORK));
        assert_eq!(p.right, 1920);
    }

    #[test]
    fn tall_selection_goes_sideways() {
        let a = r(100, 30, 900, 1000);
        let (s, p) = place(a, WORK, 400, 300, 6, None, 60, CUR);
        assert_eq!(s, Side::Right);
        assert!(inside(&p, &WORK) && !overlaps(&p, &a));
    }

    #[test]
    fn sticky_side_kept_while_fits() {
        let a = r(100, 300, 400, 320);
        // 下方空间更大，但之前在上方且仍放得下
        let (s, _) = place(a, WORK, 300, 200, 6, Some(Side::Above), 60, CUR);
        assert_eq!(s, Side::Above);
    }

    #[test]
    fn sticky_flips_when_overflow() {
        let a = r(100, 300, 400, 320);
        let (s, p) = place(a, WORK, 300, 400, 6, Some(Side::Above), 60, CUR);
        assert_eq!(s, Side::Below);
        assert!(inside(&p, &WORK));
    }

    #[test]
    fn capped_and_scrollable_when_nothing_fits() {
        let a = r(100, 400, 400, 420);
        let (s, p) = place(a, WORK, 300, 2000, 6, None, 60, CUR);
        // 右侧可见面积最大
        assert_eq!(s, Side::Right);
        assert!(inside(&p, &WORK) && !overlaps(&p, &a));
    }

    #[test]
    fn full_screen_selection_overlays() {
        let a = r(0, 0, 1920, 1040);
        let (s, p) = place(a, WORK, 300, 200, 6, None, 60, CUR);
        assert_eq!(s, Side::Overlay);
        assert!(inside(&p, &WORK));
    }

    fn window_rect() -> RECT {
        let hwnd = POPUP.with(|p| p.borrow().as_ref().map(|p| p.hwnd)).unwrap();
        let mut r = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut r).unwrap() };
        r
    }

    /// 加载 → 流式输出 → 完成：卡片在选区上方时顶部不动，高度在生成过程中只增不减
    #[test]
    fn card_top_stays_put_from_loading_to_done() {
        let anchor = RECT {
            left: 300,
            top: 600,
            right: 600,
            bottom: 624,
        };
        let source = "The real obstacle is rarely ability. It is the habit that makes the old way feel safe, familiar and effortless.";
        open(
            anchor,
            Options {
                kind: Kind::Result,
                title: "AI 翻译",
                text: "",
                estimate: Some(source),
                streaming: true,
                font_size: 10.5,
                auto_close_ms: 0,
            },
        );
        assert_eq!(
            POPUP.with(|p| p.borrow().as_ref().unwrap().side),
            Some(Side::Above)
        );
        let loading = window_rect();
        let mut last_h = loading.bottom - loading.top;
        for chunk in [
            "真正的障碍",
            "很少是能力，",
            "而是让旧方式显得安全、",
            "熟悉、毫不费力的习惯。",
        ] {
            append(chunk);
            let r = window_rect();
            assert_eq!(r.top, loading.top, "streaming moved the title");
            assert!(r.bottom - r.top >= last_h, "height shrank while streaming");
            last_h = r.bottom - r.top;
        }
        finish(
            Kind::Result,
            "真正的障碍很少是能力，而是让旧方式显得安全、熟悉、毫不费力的习惯。",
            0,
        );
        let done = window_rect();
        assert_eq!(done.top, loading.top, "finishing moved the title");
        assert!(done.bottom <= last_h + loading.top);
        // 换成提示卡片（替换模式）同样只动底边
        finish(Kind::Info, "原文已经很自然，无需修改 👍", 0);
        assert_eq!(window_rect().top, loading.top);
        close();
    }
}
