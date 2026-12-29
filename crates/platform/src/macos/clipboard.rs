//! 剪贴板：NSPasteboard。选区读取优先走辅助功能 API，失败再回落到 Cmd+C。

use std::ptr::NonNull;
use std::time::{Duration, Instant};

use anyhow::{Result, bail, ensure};
use objc2::rc::Retained;
use objc2::AnyThread;
use objc2::runtime::ProtocolObject;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSPasteboard, NSPasteboardItem,
    NSPasteboardType, NSPasteboardTypePNG, NSPasteboardTypeRTF, NSPasteboardTypeString,
    NSPasteboardTypeTIFF, NSPasteboardWriting,
};
use objc2_application_services::{AXError, AXUIElement, AXValue, AXValueType};
use objc2_core_foundation::{CFRange, CFRetained, CFString, CFType};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
};
use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};

pub use crate::types::PinContent;

/// 与 Windows 钩子一致的自注入事件标记（CGEventSourceUserData）
const MAGIC: i64 = 0x4E47_5354;
const KEY_C: u16 = 8;
const KEY_V: u16 = 9;
/// 剪贴板管理器约定：带这些类型的内容不记录历史
const TRANSIENT: &str = "org.nspasteboard.TransientType";
const CONCEALED: &str = "org.nspasteboard.ConcealedType";

fn pb() -> Retained<NSPasteboard> {
    NSPasteboard::generalPasteboard()
}

pub fn get_text() -> Result<String> {
    let s = unsafe { pb().stringForType(NSPasteboardTypeString) };
    s.map(|s| s.to_string()).ok_or_else(|| anyhow::anyhow!("剪贴板里没有文字"))
}

pub fn set_text(text: &str) -> Result<()> {
    let pb = pb();
    pb.clearContents();
    ensure!(unsafe { pb.setString_forType(&NSString::from_str(text), NSPasteboardTypeString) }, "写入剪贴板失败");
    Ok(())
}

/// 剪贴板内容每次变化都会递增（NSPasteboard.changeCount）
pub fn sequence_number() -> u32 {
    pb().changeCount() as u32
}

fn nsdata(bytes: &[u8]) -> Retained<NSData> {
    NSData::with_bytes(bytes)
}

fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, width, height);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header()?.write_image_data(rgba)?;
    Ok(out)
}

pub fn set_image_rgba(width: i32, height: i32, pixels: &[u8]) -> Result<()> {
    ensure!(
        width > 0 && height > 0 && width as u64 * height as u64 * 4 == pixels.len() as u64,
        "图片像素长度错误"
    );
    let png = encode_png(width as u32, height as u32, pixels)?;
    let pb = pb();
    pb.clearContents();
    let mut ok = unsafe { pb.setData_forType(Some(&nsdata(&png)), NSPasteboardTypePNG) };
    // 同时给 TIFF，兼容只认 TIFF 的老程序
    if let Some(tiff) = NSImage::initWithData(NSImage::alloc(), &nsdata(&png)).and_then(|i| i.TIFFRepresentation()) {
        ok |= unsafe { pb.setData_forType(Some(&tiff), NSPasteboardTypeTIFF) };
    }
    ensure!(ok, "写入图片剪贴板失败");
    Ok(())
}

// ---------- 贴图内容 ----------

/// 直通 alpha 的像素合成到白底，输出不透明 RGBA。
fn over_white(red: u8, green: u8, blue: u8, alpha: u8) -> [u8; 4] {
    let mix = |c: u8| ((u32::from(c) * u32::from(alpha) + 255 * (255 - u32::from(alpha)) + 127) / 255) as u8;
    [mix(red), mix(green), mix(blue), 255]
}

fn decode_png(bytes: &[u8]) -> Result<(i32, i32, Vec<u8>)> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info()?;
    let size = reader.output_buffer_size().ok_or_else(|| anyhow::anyhow!("PNG 尺寸过大"))?;
    let mut buffer = vec![0; size];
    let info = reader.next_frame(&mut buffer)?;
    let (width, height) = (info.width as usize, info.height as usize);
    let channels = match info.color_type {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        other => bail!("不支持的 PNG 颜色类型 {other:?}"),
    };
    let mut pixels = Vec::with_capacity(width * height * 4);
    for row in buffer.chunks(info.line_size).take(height) {
        for px in row.chunks_exact(channels).take(width) {
            let (r, g, b, a) = match channels {
                1 => (px[0], px[0], px[0], 255),
                2 => (px[0], px[0], px[0], px[1]),
                3 => (px[0], px[1], px[2], 255),
                _ => (px[0], px[1], px[2], px[3]),
            };
            pixels.extend_from_slice(&over_white(r, g, b, a));
        }
    }
    ensure!(pixels.len() == width * height * 4, "PNG 数据不完整");
    Ok((width as i32, height as i32, pixels))
}

fn data_for(pb: &NSPasteboard, ty: &NSPasteboardType) -> Option<Vec<u8>> {
    let d = pb.dataForType(ty)?;
    let v = d.to_vec();
    (!v.is_empty()).then_some(v)
}

/// TIFF → PNG 字节（借 NSBitmapImageRep 转码）
fn tiff_to_png(tiff: &[u8]) -> Option<Vec<u8>> {
    let rep = NSBitmapImageRep::imageRepWithData(&nsdata(tiff))?;
    let out = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(out.to_vec())
}

/// 图片优先（PNG 保留透明度，其次 TIFF），否则取文字（附 RTF）；都没有返回 None。
pub fn pin_content() -> Result<Option<PinContent>> {
    let pb = pb();
    let png = unsafe { data_for(&pb, NSPasteboardTypePNG) }
        .or_else(|| unsafe { data_for(&pb, NSPasteboardTypeTIFF) }.and_then(|t| tiff_to_png(&t)));
    if let Some(bytes) = png {
        match decode_png(&bytes) {
            Ok((width, height, pixels)) => return Ok(Some(PinContent::Image { width, height, pixels })),
            Err(e) => log::warn!("剪贴板图片解码失败: {e:#}"),
        }
    }
    let text = unsafe { pb.stringForType(NSPasteboardTypeString) }.map(|s| s.to_string());
    let rtf = unsafe { data_for(&pb, NSPasteboardTypeRTF) };
    Ok(match (text, rtf) {
        (Some(text), rtf) if !text.trim().is_empty() => Some(PinContent::Text { text, rtf }),
        (_, Some(rtf)) => Some(PinContent::Text { text: String::new(), rtf: Some(rtf) }),
        _ => None,
    })
}

// ---------- 快照 / 还原 ----------

/// 每个 item 的 (类型, 数据)
pub struct Snapshot(Vec<Vec<(String, Vec<u8>)>>);

const SNAPSHOT_LIMIT: usize = 64 * 1024 * 1024;

pub fn snapshot() -> Result<Snapshot> {
    let pb = pb();
    let mut remaining = SNAPSHOT_LIMIT;
    let mut items = Vec::new();
    if let Some(list) = pb.pasteboardItems() {
        for item in list.iter() {
            let mut entries = Vec::new();
            for ty in item.types().iter() {
                let name = ty.to_string();
                // 动态类型由系统按需生成，不能原样写回
                if name.starts_with("dyn.") {
                    continue;
                }
                if let Some(data) = item.dataForType(&ty) {
                    let v = data.to_vec();
                    ensure!(v.len() <= remaining, "当前剪贴板内容过大，无法备份");
                    remaining -= v.len();
                    entries.push((name, v));
                }
            }
            if !entries.is_empty() {
                items.push(entries);
            }
        }
    }
    Ok(Snapshot(items))
}

impl Snapshot {
    pub fn restore(self) -> Result<()> {
        let pb = pb();
        pb.clearContents();
        if self.0.is_empty() {
            return Ok(());
        }
        let mut objs: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = Vec::new();
        for entries in &self.0 {
            let item = NSPasteboardItem::new();
            for (ty, data) in entries {
                item.setData_forType(&nsdata(data), &NSString::from_str(ty));
            }
            objs.push(ProtocolObject::from_retained(item));
        }
        ensure!(pb.writeObjects(&NSArray::from_retained_slice(&objs)), "还原剪贴板失败");
        Ok(())
    }
}

// ---------- 选区 ----------

/// 向前台程序发 Cmd+V
pub(crate) fn send_paste() -> Result<()> {
    post_cmd_key(KEY_V)
}

/// 向前台程序发 Cmd+<key>；事件带自注入标记
fn post_cmd_key(key: u16) -> Result<()> {
    let source = CGEventSource::new(CGEventSourceStateID::CombinedSessionState);
    for down in [true, false] {
        let ev = CGEvent::new_keyboard_event(source.as_deref(), key, down)
            .ok_or_else(|| anyhow::anyhow!("创建键盘事件失败"))?;
        CGEvent::set_flags(Some(&ev), CGEventFlags::MaskCommand);
        CGEvent::set_integer_value_field(Some(&ev), CGEventField::EventSourceUserData, MAGIC);
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&ev));
    }
    Ok(())
}

// Some editors copy the whole line at a caret. In auto mode, keep an
// explicit empty selection distinct from an unavailable AX attribute.
fn selection_or_copy(
    text: Option<String>,
    range_length: impl FnOnce() -> Option<isize>,
    copy: impl FnOnce() -> Option<String>,
) -> Option<String> {
    if text.as_ref().is_some_and(|s| !s.is_empty()) {
        return text;
    }
    // A non-empty range takes precedence over an empty AXSelectedText.
    match range_length() {
        Some(0) => None,
        None if text.is_some() => None,
        _ => copy(),
    }
}

fn ax_attribute(el: &AXUIElement, name: &str) -> Option<CFRetained<CFType>> {
    let mut out = std::ptr::null();
    let err = unsafe { el.copy_attribute_value(&CFString::from_str(name), NonNull::from(&mut out)) };
    (err == AXError::Success).then_some(())?;
    NonNull::new(out.cast_mut()).map(|p| unsafe { CFRetained::from_raw(p) })
}

fn focused_element() -> Option<CFRetained<AXUIElement>> {
    if !super::permissions::accessibility_trusted() {
        return None;
    }
    let system = unsafe { AXUIElement::new_system_wide() };
    ax_attribute(&system, "AXFocusedUIElement")?.downcast().ok()
}

fn ax_selected_text(focused: &AXUIElement) -> Option<String> {
    Some(ax_attribute(focused, "AXSelectedText")?.downcast::<CFString>().ok()?.to_string())
}

fn ax_selection_length(focused: &AXUIElement) -> Option<isize> {
    let range = ax_attribute(focused, "AXSelectedTextRange")?.downcast::<AXValue>().ok()?;
    let mut span = CFRange { location: 0, length: 0 };
    let valid = unsafe { range.value(AXValueType::CFRange, NonNull::from(&mut span).cast()) };
    (valid && span.location >= 0 && span.length >= 0).then_some(span.length)
}

pub(crate) fn auto_selection(copy: impl FnOnce() -> Option<String>) -> Option<String> {
    let focused = focused_element();
    selection_or_copy(
        focused.as_deref().and_then(ax_selected_text),
        || focused.as_deref().and_then(ax_selection_length),
        copy,
    )
}

/// 取当前选中文本：先走辅助功能，取不到再「备份剪贴板 → Cmd+C → 等变化 → 读 → 还原」
pub fn read_selection() -> Result<String> {
    read_selection_while(|| true)
}

static SELECTION_CLIPBOARD: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn read_selection_while(active: impl Fn() -> bool) -> Result<String> {
    ensure!(active(), "取词过程中窗口已切换");
    if let Some(text) = focused_element()
        .as_deref()
        .and_then(ax_selected_text)
        .filter(|text| !text.is_empty())
    {
        ensure!(active(), "取词过程中窗口已切换");
        return Ok(text);
    }

    copy_selection_while(active)
}

pub(crate) fn copy_selection_while(active: impl Fn() -> bool) -> Result<String> {
    let _access = SELECTION_CLIPBOARD.lock().unwrap_or_else(|error| error.into_inner());
    let before = sequence_number();
    let backup = snapshot()?;
    ensure!(active() && sequence_number() == before, "取词过程中窗口或剪贴板已变化");
    post_cmd_key(KEY_C)?;
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
        ensure!(active(), "取词过程中窗口已切换");
        let copied = sequence_number();
        if copied != before {
            std::thread::sleep(Duration::from_millis(40));
            let text = get_text().unwrap_or_default();
            ensure!(sequence_number() == copied, "剪贴板已被其他程序更新，请重试");
            backup.restore()?;
            ensure!(active(), "取词过程中窗口已切换");
            return Ok(text);
        }
    }
    Ok(String::new())
}

/// 用 `text` 替换前台程序的当前选区：临时写入剪贴板 → Cmd+V → 还原原剪贴板。
pub fn replace_selection(text: &str) -> Result<bool> {
    replace_selection_while(text, || true)
}

pub(crate) fn replace_selection_while(text: &str, active: impl Fn() -> bool) -> Result<bool> {
    let _access = SELECTION_CLIPBOARD.lock().unwrap_or_else(|error| error.into_inner());
    let before = sequence_number();
    let backup = snapshot()?;
    if !active() || sequence_number() != before {
        return Ok(false);
    }

    let pb = pb();
    let item = NSPasteboardItem::new();
    unsafe {
        item.setString_forType(&NSString::from_str(text), NSPasteboardTypeString);
        item.setData_forType(&nsdata(b""), &NSString::from_str(TRANSIENT));
        item.setData_forType(&nsdata(b""), &NSString::from_str(CONCEALED));
    }
    let cleared = pb.clearContents() as u32;
    if !pb.writeObjects(&NSArray::from_retained_slice(&[ProtocolObject::from_retained(item)])) {
        if sequence_number() == cleared {
            backup.restore()?;
        }
        bail!("写入剪贴板失败");
    }
    let ours = sequence_number();
    let sent = if active() && sequence_number() == ours {
        post_cmd_key(KEY_V).map(|()| true)
    } else {
        Ok(false)
    };
    if sent.as_ref().is_ok_and(|sent| *sent) {
        std::thread::sleep(Duration::from_millis(500));
    }
    if sequence_number() == ours {
        backup.restore()?;
    }
    sent
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bgra_swap_and_png_flatten() {
        let png = encode_png(2, 1, &[255, 0, 0, 255, 0, 0, 0, 0]).unwrap();
        assert_eq!(decode_png(&png).unwrap(), (2, 1, vec![255, 0, 0, 255, 255, 255, 255, 255]));
    }

    /// 读写真实剪贴板；测试内保存并还原用户原内容
    #[test]
    fn pasteboard_text_round_trip_restores_user_clipboard() {
        let backup = snapshot().unwrap();
        let before = sequence_number();
        set_text("ng-clipboard-test ✓").unwrap();
        assert_ne!(sequence_number(), before);
        assert_eq!(get_text().unwrap(), "ng-clipboard-test ✓");
        match pin_content().unwrap() {
            Some(PinContent::Text { text, .. }) => assert_eq!(text, "ng-clipboard-test ✓"),
            _ => panic!("应为文字"),
        }
        set_image_rgba(2, 1, &[255, 0, 0, 255, 0, 255, 0, 255]).unwrap();
        match pin_content().unwrap() {
            Some(PinContent::Image { width, height, pixels }) => {
                assert_eq!((width, height), (2, 1));
                assert_eq!(&pixels[..4], &[255, 0, 0, 255]);
            }
            _ => panic!("应为图片"),
        }
        backup.restore().unwrap();
    }

    #[test]
    fn auto_selection_avoids_copy_for_known_text_or_caret() {
        let no_copy = || panic!("unexpected Cmd+C");
        for text in ["selected", "  "] {
            assert_eq!(
                selection_or_copy(Some(text.into()), || panic!("unexpected range query"), no_copy),
                Some(text.into())
            );
        }
        for text in [None, Some(String::new())] {
            assert_eq!(selection_or_copy(text, || Some(0), no_copy), None);
        }
        assert_eq!(selection_or_copy(Some(String::new()), || None, no_copy), None);
    }

    #[test]
    fn auto_selection_copies_when_ax_cannot_read_selection() {
        let copy = || Some("copied".to_owned());
        assert_eq!(selection_or_copy(None, || None, copy), copy());
        assert_eq!(selection_or_copy(None, || Some(3), copy), copy());
        assert_eq!(selection_or_copy(Some(String::new()), || Some(3), copy), copy());
        assert_eq!(selection_or_copy(None, || None, || None), None);
    }

    #[test]
    fn ax_probe_does_not_crash() {
        let _ = auto_selection(|| None);
    }

    #[test]
    #[ignore = "向桌面发 Cmd+C，手动运行"]
    fn read_selection_live() {
        println!("{:?}", read_selection());
    }
}
