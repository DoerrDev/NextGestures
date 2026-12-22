#import <UserNotifications/UserNotifications.h>

typedef void (*NGOpen)(void);
typedef void (*NGShown)(bool shown);

@interface NGNotifier : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic) NGOpen open;
@end

@implementation NGNotifier
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
             withCompletionHandler:(void (^)(void))completion {
    if ([response.actionIdentifier isEqualToString:UNNotificationDefaultActionIdentifier]) self.open();
    completion();
}
@end

// The center raises an exception when the process is not running from an app bundle.
static UNUserNotificationCenter *center(void) {
    if (!NSBundle.mainBundle.bundleIdentifier || ![NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) return nil;
    return UNUserNotificationCenter.currentNotificationCenter;
}

void ng_notify_setup(NGOpen open) {
    static NGNotifier *notifier; // The center keeps only a weak reference.
    notifier = [NGNotifier new];
    notifier.open = open;
    center().delegate = notifier;
}

void ng_notify_authorize(void) {
    [center() requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                            completionHandler:^(BOOL granted, NSError *error) { }];
}

void ng_notify(const char *title, const char *body, NGShown shown) {
    UNUserNotificationCenter *target = center();
    if (!target) return shown(false);
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = @(title) ?: @"";
    content.body = @(body) ?: @"";
    // Prompts only while the user has not decided yet.
    [target requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                          completionHandler:^(BOOL granted, NSError *error) {
        if (!granted) return shown(false);
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:@"feedback-reply"
                                                                             content:content trigger:nil];
        [target addNotificationRequest:request withCompletionHandler:^(NSError *failure) { shown(failure == nil); }];
    }];
}
