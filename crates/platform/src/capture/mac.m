#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <dlfcn.h>

CGImageRef ng_capture_display(uint32_t display, size_t width, size_t height, CGWindowID excluded) {
    @autoreleasepool {
        if (@available(macOS 14.0, *)) {
            dispatch_semaphore_t done = dispatch_semaphore_create(0);
            NSObject *lock = [NSObject new];
            __block CGImageRef result = NULL;
            __block BOOL expired = NO;
            [SCShareableContent getShareableContentExcludingDesktopWindows:NO
                                                        onScreenWindowsOnly:YES
                                                           completionHandler:^(SCShareableContent *content, NSError *error) {
                SCDisplay *screen = nil;
                for (SCDisplay *item in content.displays) {
                    if (item.displayID == display) {
                        screen = item;
                        break;
                    }
                }
                if (!screen || error) {
                    dispatch_semaphore_signal(done);
                    return;
                }
                NSMutableArray<SCWindow *> *omit = [NSMutableArray array];
                if (excluded) {
                    for (SCWindow *window in content.windows) {
                        if (window.windowID == excluded) [omit addObject:window];
                    }
                    // Never return the dimmed overlay as a successful screenshot.
                    if (!omit.count) {
                        dispatch_semaphore_signal(done);
                        return;
                    }
                }
                SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:screen excludingWindows:omit];
                SCStreamConfiguration *configuration = [SCStreamConfiguration new];
                configuration.width = width;
                configuration.height = height;
                configuration.showsCursor = NO;
                [SCScreenshotManager captureImageWithFilter:filter configuration:configuration
                                          completionHandler:^(CGImageRef image, NSError *captureError) {
                    @synchronized (lock) {
                        if (!expired && image && !captureError) result = CGImageRetain(image);
                    }
                    dispatch_semaphore_signal(done);
                }];
            }];
            dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC));
            @synchronized (lock) {
                expired = YES;
                return result;
            }
        }
        if (excluded) {
            // macOS 12–13: capture the desktop below the topmost selection window.
            CGImageRef (*below)(CGRect, CGWindowListOption, CGWindowID, CGWindowImageOption)
                = dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
            return below ? below(CGDisplayBounds(display), kCGWindowListOptionOnScreenBelowWindow,
                                 excluded, kCGWindowImageBestResolution) : NULL;
        }
        CGImageRef (*legacy)(CGDirectDisplayID) = dlsym(RTLD_DEFAULT, "CGDisplayCreateImage");
        return legacy ? legacy(display) : NULL;
    }
}

typedef void (*NGElement)(void *, CGRect, uint8_t);

static CFTypeRef copyAttribute(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    AXUIElementCopyAttributeValue(element, key, &value);
    return value;
}

static uint8_t priority(NSString *role) {
    if ([@[@"AXRow", @"AXCell", @"AXOutlineRow"] containsObject:role]) return 0;
    if ([@[@"AXButton", @"AXTextField", @"AXTextArea", @"AXComboBox", @"AXCheckBox", @"AXRadioButton",
            @"AXTab", @"AXMenuItem", @"AXSlider", @"AXLink", @"AXImage", @"AXPopUpButton"] containsObject:role]) return 1;
    if ([@[@"AXGroup", @"AXToolbar"] containsObject:role]) return 2;
    // Containers are never picked on hover; they are the parents the wheel expands to.
    if ([@[@"AXScrollArea", @"AXList", @"AXTable", @"AXOutline", @"AXSplitGroup", @"AXWebArea",
            @"AXTabGroup"] containsObject:role]) return 3;
    return UINT8_MAX;
}

static CGRect elementFrame(AXUIElementRef element) {
    id position = CFBridgingRelease(copyAttribute(element, kAXPositionAttribute));
    id size = CFBridgingRelease(copyAttribute(element, kAXSizeAttribute));
    CGPoint origin;
    CGSize extent;
    if (!position || !size
        || CFGetTypeID((__bridge CFTypeRef)position) != AXValueGetTypeID()
        || CFGetTypeID((__bridge CFTypeRef)size) != AXValueGetTypeID()
        || !AXValueGetValue((__bridge AXValueRef)position, kAXValueCGPointType, &origin)
        || !AXValueGetValue((__bridge AXValueRef)size, kAXValueCGSizeType, &extent)) return CGRectNull;
    return (CGRect){origin, extent};
}

static void collect(AXUIElementRef element, CGRect clip, int depth, int *remaining, void *context, NGElement add) {
    if (depth > 80 || (*remaining)-- <= 0) return;
    NSString *role = CFBridgingRelease(copyAttribute(element, kAXRoleAttribute));
    if (![role isKindOfClass:[NSString class]]) return;
    CGRect frame = CGRectIntersection(clip, elementFrame(element));
    uint8_t rank = priority(role);
    if (!CGRectIsNull(frame) && frame.size.width >= 16 && frame.size.height >= 16 && rank < UINT8_MAX) {
        add(context, frame, rank);
    }
    if ([@[@"AXScrollArea", @"AXList", @"AXTable", @"AXOutline", @"AXSplitGroup"] containsObject:role]) {
        if (CGRectIsNull(frame)) return;
        clip = frame;
    }
    NSArray *children = CFBridgingRelease(copyAttribute(element, kAXChildrenAttribute));
    if (![children isKindOfClass:[NSArray class]]) return;
    for (id child in children) {
        if (*remaining <= 0) break;
        if (CFGetTypeID((__bridge CFTypeRef)child) == AXUIElementGetTypeID()) {
            collect((__bridge AXUIElementRef)child, clip, depth + 1, remaining, context, add);
        }
    }
}

void ng_capture_elements(uint32_t pid, CGRect bounds, void *context, NGElement add) {
    // Our own windows are WebViews; WebKit crashes when their AX tree is queried off the main thread.
    if (!AXIsProcessTrusted() || pid == (uint32_t)getpid()) return;
    @autoreleasepool {
        AXUIElementRef app = AXUIElementCreateApplication(pid);
        AXUIElementSetMessagingTimeout(app, 0.25);
        NSArray *windows = CFBridgingRelease(copyAttribute(app, kAXWindowsAttribute));
        CFRelease(app);
        if (![windows isKindOfClass:[NSArray class]]) return;
        for (id item in windows) {
            AXUIElementRef window = (__bridge AXUIElementRef)item;
            CGRect frame = elementFrame(window);
            if (CGRectIsNull(frame) || fabs(frame.origin.x - bounds.origin.x) > 2
                || fabs(frame.origin.y - bounds.origin.y) > 2
                || fabs(frame.size.width - bounds.size.width) > 2
                || fabs(frame.size.height - bounds.size.height) > 2) continue;
            int remaining = 4000;
            collect(window, bounds, 0, &remaining, context, add);
            break;
        }
    }
}
