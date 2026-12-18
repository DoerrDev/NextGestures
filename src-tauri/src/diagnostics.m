#import <AppKit/AppKit.h>

// Installed once during app setup. The notification centers own these observers
// for the lifetime of the process. No display identifiers or positions leave AppKit.
typedef void (*NGPower)(bool asleep);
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
                    usingBlock:^(NSNotification * __unused note) { power(true); }];
    [center addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { power(false); reportScreens(display); }];
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification
                    object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification * __unused note) { reportScreens(display); }];
    reportScreens(display);
}
