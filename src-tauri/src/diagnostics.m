#import <AppKit/AppKit.h>

// Installed once during app setup. The notification centers own these observers
// for the lifetime of the process. No display identifiers or positions leave AppKit.
// Keep in sync with watch_system in feedback.rs.
enum { NGSleep, NGWake, NGScreenSleep, NGScreenWake, NGUnlock };
typedef void (*NGPower)(uint32_t event);
typedef void (*NGDisplay)(uint32_t count, uint32_t index, uint32_t width, uint32_t height, uint32_t scale);

static void reportScreens(NGDisplay report) {
    NSArray<NSScreen *> *screens = NSScreen.screens;
    report((uint32_t)screens.count, 0, 0, 0, 0);
    uint32_t index = 0;
    for (NSScreen *screen in screens) {
        NSSize size = [screen convertRectToBacking:screen.frame].size;
        report((uint32_t)screens.count, ++index, (uint32_t)size.width,
               (uint32_t)size.height, (uint32_t)(100 * screen.backingScaleFactor));
    }
}

void ng_watch_system(NGPower power, NGDisplay display) {
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    [center addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:nil
                    usingBlock:^(NSNotification * __unused note) { power(NGSleep); }];
    [center addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(NGWake); reportScreens(display); }];
    [center addObserverForName:NSWorkspaceScreensDidSleepNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(NGScreenSleep); }];
    [center addObserverForName:NSWorkspaceScreensDidWakeNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(NGScreenWake); }];
    [center addObserverForName:NSWorkspaceSessionDidBecomeActiveNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(NGUnlock); }];
    // AppKit has no public notification for unlocking the screen.
    [NSDistributedNotificationCenter.defaultCenter addObserverForName:@"com.apple.screenIsUnlocked"
                    object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(NGUnlock); }];
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification
                    object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { reportScreens(display); }];
    reportScreens(display);
}
