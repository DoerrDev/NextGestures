use super::*;
use anyhow::{Context, Result};
use objc2::MainThreadMarker;
use objc2_app_kit::NSScreen;
use objc2_core_foundation::{CFRetained, CGRect};
use objc2_core_graphics::{CGColorSpace, CGContext, CGDisplayBounds, CGImage, CGMainDisplayID};
use objc2_foundation::{NSNumber, NSString};
use std::ffi::c_void;
use std::ptr::NonNull;

unsafe extern "C" {
    fn ng_capture_display(id: u32, width: usize, height: usize, excluded: u32) -> Option<NonNull<CGImage>>;
    fn ng_capture_elements(
        pid: u32,
        bounds: CGRect,
        context: *mut c_void,
        add: extern "C" fn(*mut c_void, CGRect, u8),
    );

}

fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
    Rect {
        x: x.round() as i32,
        y: y.round() as i32,
        w: w.round() as u32,
        h: h.round() as u32,
    }
}

fn cg_rect(r: Rect) -> CGRect {
    CGRect::new(
        objc2_core_foundation::CGPoint::new(r.x.into(), r.y.into()),
        objc2_core_foundation::CGSize::new(r.w.into(), r.h.into()),
    )
}

pub fn monitors() -> Result<Vec<Monitor>> {
    let mtm = MainThreadMarker::new().context("显示器需要在主线程查询")?;
    let top = CGDisplayBounds(CGMainDisplayID()).size.height;
    let key = NSString::from_str("NSScreenNumber");
    Ok(NSScreen::screens(mtm)
        .iter()
        .filter_map(|screen| {
            let id = screen
                .deviceDescription()
                .objectForKey(&key)?
                .downcast::<NSNumber>()
                .ok()?
                .unsignedIntValue();
            let bounds = CGDisplayBounds(id);
            let work = screen.visibleFrame();
            Some(Monitor {
                id,
                bounds: rect(
                    bounds.origin.x,
                    bounds.origin.y,
                    bounds.size.width,
                    bounds.size.height,
                ),
                work: rect(
                    work.origin.x,
                    top - work.origin.y - work.size.height,
                    work.size.width,
                    work.size.height,
                ),
                pixel_per_unit: screen.backingScaleFactor(),
                css_scale: 1.0,
            })
        })
        .collect())
}

pub fn windows() -> Vec<WindowBounds> {
    crate::macos::window::on_screen_windows()
        .into_iter()
        .filter(|window| window.layer == 0 && window.alpha > 0.0)
        .filter_map(|window| {
            let (x, y, w, h) = window.bounds;
            let rect = rect(x, y, w, h);
            (rect.w >= 16 && rect.h >= 16).then_some(WindowBounds {
                id: window.number as usize,
                pid: window.pid as u32,
                rect,
            })
        })
        .collect()
}

pub fn elements(window: WindowBounds) -> Vec<Element> {
    extern "C" fn add(context: *mut c_void, bounds: CGRect, priority: u8) {
        let elements = unsafe { &mut *context.cast::<Vec<Element>>() };
        elements.push(Element {
            rect: rect(
                bounds.origin.x,
                bounds.origin.y,
                bounds.size.width,
                bounds.size.height,
            ),
            priority,
        });
    }
    let mut elements = Vec::new();
    unsafe {
        ng_capture_elements(
            window.pid,
            cg_rect(window.rect),
            (&mut elements as *mut Vec<Element>).cast(),
            add,
        )
    };
    elements
}

pub fn capture(monitor: Monitor) -> Result<Frame> {
    capture_excluding(monitor, 0)
}

pub fn capture_excluding(monitor: Monitor, excluded: u32) -> Result<Frame> {
    let w = (f64::from(monitor.bounds.w) * monitor.pixel_per_unit).round() as usize;
    let h = (f64::from(monitor.bounds.h) * monitor.pixel_per_unit).round() as usize;
    let image =
        unsafe { ng_capture_display(monitor.id, w, h, excluded).map(|ptr| CFRetained::from_raw(ptr)) }
            .context("无法读取显示器画面，请检查屏幕录制权限")?;
    let w = CGImage::width(Some(&image)) as u32;
    let h = CGImage::height(Some(&image)) as u32;
    let mut rgba = vec![255; validate_image(w, h)?];
    let space = CGColorSpace::new_device_rgb().context("无法创建截图色彩空间")?;
    unsafe extern "C-unwind" {
        fn CGBitmapContextCreate(
            data: *mut c_void,
            w: usize,
            h: usize,
            bpc: usize,
            bpr: usize,
            space: Option<&CGColorSpace>,
            info: u32,
        ) -> Option<NonNull<CGContext>>;
    }
    let context = unsafe {
        CGBitmapContextCreate(
            rgba.as_mut_ptr().cast(),
            w as usize,
            h as usize,
            8,
            w as usize * 4,
            Some(&space),
            5,
        )
        .map(|ptr| CFRetained::from_raw(ptr))
    }
    .context("无法创建截图缓冲")?;
    CGContext::draw_image(
        Some(&context),
        cg_rect(Rect { x: 0, y: 0, w, h }),
        Some(&image),
    );
    drop(context);
    Ok(Frame { rgba, w, h })
}
