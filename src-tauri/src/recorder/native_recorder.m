#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <VideoToolbox/VideoToolbox.h>
#include <stdbool.h>

static const int32_t NGTimeScale = 10000000;
static const uint64_t NGStartTimeout = 5 * NSEC_PER_SEC;

static NSURL *file_url(const char *path) {
    return [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
}

static void report(char *error, NSString *message, NSError *underlying) {
    NSString *description = underlying
        ? [NSString stringWithFormat:@"%@：%@", message, underlying.localizedDescription]
        : message;
    snprintf(error, 1024, "%s", description.UTF8String);
}

static dispatch_time_t after(uint64_t nanoseconds) {
    return dispatch_time(DISPATCH_TIME_NOW, (int64_t)nanoseconds);
}

API_AVAILABLE(macos(12.3))
@interface NGScreenCapture : NSObject <SCStreamOutput, SCStreamDelegate>
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) NSCondition *condition;
@property(nonatomic, strong) NSError *streamError;
@property(nonatomic) CVPixelBufferRef latest;
@property(nonatomic) CVPixelBufferPoolRef pool;
@property(nonatomic) uint32_t width;
@property(nonatomic) uint32_t height;
@end

@implementation NGScreenCapture
- (instancetype)init {
    if ((self = [super init])) {
        _condition = [NSCondition new];
    }
    return self;
}

- (void)dealloc {
    if (_latest) CVPixelBufferRelease(_latest);
    if (_pool) CVPixelBufferPoolRelease(_pool);
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    [self.condition lock];
    self.streamError = error;
    [self.condition signal];
    [self.condition unlock];
}

- (void)stream:(SCStream *)stream
    didOutputSampleBuffer:(CMSampleBufferRef)sample
                  ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (type != SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample)) return;
        NSArray *attachments = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
        NSNumber *status = attachments.firstObject[SCStreamFrameInfoStatus];
        if (status && status.integerValue != SCFrameStatusComplete &&
            status.integerValue != SCFrameStatusStarted) return;

        CVPixelBufferRef image = CMSampleBufferGetImageBuffer(sample);
        if (!image || CVPixelBufferGetWidth(image) != self.width ||
            CVPixelBufferGetHeight(image) != self.height) return;

        CVPixelBufferRetain(image);
        [self.condition lock];
        CVPixelBufferRef previous = self.latest;
        self.latest = image;
        [self.condition signal];
        [self.condition unlock];
        if (previous) CVPixelBufferRelease(previous);
    }
}
@end

bool ng_recording_available(void) {
    if (@available(macOS 12.3, *)) return true;
    return false;
}

uint32_t ng_recording_window_id(void *window) {
    NSInteger number = [(__bridge NSWindow *)window windowNumber];
    return number > 0 && number <= UINT32_MAX ? (uint32_t)number : 0;
}

static SCShareableContent *shareable_content(char *error) API_AVAILABLE(macos(12.3)) {
    dispatch_semaphore_t complete = dispatch_semaphore_create(0);
    __block SCShareableContent *content;
    __block NSError *failure;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO
                                              onScreenWindowsOnly:NO
                                                completionHandler:^(SCShareableContent *result, NSError *cause) {
        content = result;
        failure = cause;
        dispatch_semaphore_signal(complete);
    }];
    if (dispatch_semaphore_wait(complete, after(NGStartTimeout)) != 0) {
        report(error, @"读取屏幕和窗口列表超时", nil);
        return nil;
    }
    if (!content) report(error, @"无法读取屏幕和窗口列表，请检查屏幕录制权限", failure);
    return content;
}

void *ng_capture_start(uint32_t display_id, int32_t x, int32_t y, uint32_t width, uint32_t height,
                       uint32_t out_width, uint32_t out_height, uint32_t fps, bool shows_cursor,
                       const uint32_t *excluded, char *error) {
    @autoreleasepool {
        if (@available(macOS 12.3, *)) {
            SCShareableContent *content = shareable_content(error);
            if (!content) return NULL;
            SCDisplay *display = nil;
            for (SCDisplay *candidate in content.displays) {
                if (candidate.displayID == display_id) {
                    display = candidate;
                    break;
                }
            }
            if (!display) {
                report(error, @"录屏显示器已断开", nil);
                return NULL;
            }
            NSMutableArray<SCWindow *> *windows = [NSMutableArray arrayWithCapacity:2];
            for (SCWindow *window in content.windows) {
                if (window.windowID == excluded[0] || window.windowID == excluded[1]) {
                    [windows addObject:window];
                }
            }
            SCContentFilter *filter;
            if (windows.count == 2) {
                filter = [[SCContentFilter alloc] initWithDisplay:display excludingWindows:windows];
            } else {
                // Protected windows may be absent from the enumeration. Exclude this app
                // in that case so a toolkit change cannot put the controls into a recording.
                NSMutableArray<SCRunningApplication *> *apps = [NSMutableArray arrayWithCapacity:1];
                for (SCRunningApplication *app in content.applications) {
                    if (app.processID == NSProcessInfo.processInfo.processIdentifier) [apps addObject:app];
                }
                if (apps.count == 0) {
                    report(error, @"无法从录屏中排除工具栏和边框", nil);
                    return NULL;
                }
                filter = [[SCContentFilter alloc] initWithDisplay:display excludingApplications:apps exceptingWindows:@[]];
            }
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.sourceRect = CGRectMake(x, y, width, height);
            config.width = out_width;
            config.height = out_height;
            config.pixelFormat = kCVPixelFormatType_32BGRA;
            config.minimumFrameInterval = CMTimeMake(1, (int32_t)fps);
            config.queueDepth = 3;
            config.showsCursor = shows_cursor;
            if (@available(macOS 13.0, *)) config.capturesAudio = NO;
            if (@available(macOS 14.0, *)) config.preservesAspectRatio = NO;

            NGScreenCapture *capture = [NGScreenCapture new];
            capture.width = out_width;
            capture.height = out_height;
            CVPixelBufferPoolRef pool = NULL;
            NSDictionary *pixels = @{
                (__bridge NSString *)kCVPixelBufferWidthKey: @(out_width),
                (__bridge NSString *)kCVPixelBufferHeightKey: @(out_height),
                (__bridge NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
                (__bridge NSString *)kCVPixelBufferIOSurfacePropertiesKey: @{},
            };
            if (CVPixelBufferPoolCreate(kCFAllocatorDefault, NULL, (__bridge CFDictionaryRef)pixels, &pool) != kCVReturnSuccess) {
                report(error, @"创建录屏帧缓冲区失败", nil);
                return NULL;
            }
            capture.pool = pool;
            capture.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:capture];
            dispatch_queue_t frames = dispatch_queue_create("com.nextgestures.recorder.screen", DISPATCH_QUEUE_SERIAL);
            NSError *failure = nil;
            if (![capture.stream addStreamOutput:capture type:SCStreamOutputTypeScreen sampleHandlerQueue:frames error:&failure]) {
                report(error, @"无法启动屏幕取帧", failure);
                return NULL;
            }
            dispatch_semaphore_t complete = dispatch_semaphore_create(0);
            __block NSError *startError;
            [capture.stream startCaptureWithCompletionHandler:^(NSError *cause) {
                startError = cause;
                dispatch_semaphore_signal(complete);
            }];
            if (dispatch_semaphore_wait(complete, after(NGStartTimeout)) != 0) {
                [capture.stream stopCaptureWithCompletionHandler:nil];
                report(error, @"启动屏幕录制超时", nil);
                return NULL;
            }
            if (startError) {
                report(error, @"启动屏幕录制失败，请检查屏幕录制权限", startError);
                return NULL;
            }
            return (__bridge_retained void *)capture;
        }
        report(error, @"录屏需要 macOS 12.3 或更新版本", nil);
        return NULL;
    }
}

static CVPixelBufferRef copy_pixel(CVPixelBufferPoolRef pool, CVPixelBufferRef source) {
    CVPixelBufferRef destination = NULL;
    if (CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &destination) != kCVReturnSuccess) return NULL;
    if (CVPixelBufferLockBaseAddress(source, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) {
        CVPixelBufferRelease(destination);
        return NULL;
    }
    if (CVPixelBufferLockBaseAddress(destination, 0) != kCVReturnSuccess) {
        CVPixelBufferUnlockBaseAddress(source, kCVPixelBufferLock_ReadOnly);
        CVPixelBufferRelease(destination);
        return NULL;
    }
    const uint8_t *src = CVPixelBufferGetBaseAddress(source);
    uint8_t *dst = CVPixelBufferGetBaseAddress(destination);
    size_t src_stride = CVPixelBufferGetBytesPerRow(source);
    size_t dst_stride = CVPixelBufferGetBytesPerRow(destination);
    size_t row_bytes = CVPixelBufferGetWidth(source) * 4;
    for (size_t row = 0; row < CVPixelBufferGetHeight(source); ++row) {
        memcpy(dst + row * dst_stride, src + row * src_stride, row_bytes);
    }
    CVPixelBufferUnlockBaseAddress(destination, 0);
    CVPixelBufferUnlockBaseAddress(source, kCVPixelBufferLock_ReadOnly);
    CVBufferPropagateAttachments(source, destination);
    return destination;
}

void *ng_capture_frame(void *handle, char *error) {
    @autoreleasepool {
        if (@available(macOS 12.3, *)) {
            NGScreenCapture *capture = (__bridge NGScreenCapture *)handle;
            [capture.condition lock];
            NSDate *deadline = nil;
            while (!capture.latest && !capture.streamError) {
                if (!deadline) deadline = [NSDate dateWithTimeIntervalSinceNow:5];
                if (![capture.condition waitUntilDate:deadline]) break;
            }
            CVPixelBufferRef image = NULL;
            if (!capture.streamError && capture.latest) image = CVPixelBufferRetain(capture.latest);
            NSError *failure = capture.streamError;
            [capture.condition unlock];
            if (!image) {
                report(error, @"读取屏幕画面失败", failure);
                return NULL;
            }
            // ScreenCaptureKit needs its IOSurfaces back while AVAssetWriter retains
            // frames asynchronously. Pass the writer a frame from our own pool.
            CVPixelBufferRef copy = copy_pixel(capture.pool, image);
            CVPixelBufferRelease(image);
            if (!copy) report(error, @"复制录屏帧失败", nil);
            return copy;
        }
        report(error, @"录屏需要 macOS 12.3 或更新版本", nil);
        return NULL;
    }
}

void ng_capture_release(void *handle) {
    @autoreleasepool {
        if (@available(macOS 12.3, *)) {
            NGScreenCapture *capture = (__bridge_transfer NGScreenCapture *)handle;
            SCStream *stream = capture.stream;
            capture.stream = nil;
            [stream removeStreamOutput:capture type:SCStreamOutputTypeScreen error:NULL];
            [stream stopCaptureWithCompletionHandler:nil];
        }
    }
}

void ng_pixel_release(void *pixel) {
    CVPixelBufferRelease((CVPixelBufferRef)pixel);
}

@interface NGVideoWriter : NSObject
@property(nonatomic, strong) AVAssetWriter *writer;
@property(nonatomic, strong) AVAssetWriterInput *input;
@property(nonatomic) CMVideoFormatDescriptionRef format;
@end

@implementation NGVideoWriter
- (void)dealloc {
    if (_format) CFRelease(_format);
}
@end

void *ng_writer_start(const char *path, uint32_t width, uint32_t height, uint32_t fps,
                      uint32_t bitrate, bool hardware, char *error) {
    @autoreleasepool {
        NSError *failure;
        AVAssetWriter *writer = [[AVAssetWriter alloc] initWithURL:file_url(path) fileType:AVFileTypeMPEG4 error:&failure];
        if (!writer) {
            report(error, @"创建 MP4 编码器失败", failure);
            return NULL;
        }
        NSDictionary *encoder = hardware
            ? @{(__bridge NSString *)kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: @YES}
            : @{(__bridge NSString *)kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: @NO};
        NSDictionary *settings = @{
            AVVideoCodecKey: AVVideoCodecTypeH264,
            AVVideoWidthKey: @(width),
            AVVideoHeightKey: @(height),
            AVVideoEncoderSpecificationKey: encoder,
            AVVideoCompressionPropertiesKey: @{
                AVVideoAverageBitRateKey: @(bitrate),
                AVVideoExpectedSourceFrameRateKey: @(fps),
                AVVideoAllowFrameReorderingKey: @NO,
            },
        };
        if (![writer canApplyOutputSettings:settings forMediaType:AVMediaTypeVideo]) {
            report(error, @"H.264 编码器拒绝此画面大小", nil);
            return NULL;
        }
        AVAssetWriterInput *input = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
        input.expectsMediaDataInRealTime = YES;
        if (![writer canAddInput:input]) {
            report(error, @"无法初始化 H.264 视频轨道", nil);
            return NULL;
        }
        [writer addInput:input];
        if (![writer startWriting]) {
            report(error, @"启动 MP4 编码失败", writer.error);
            return NULL;
        }
        [writer startSessionAtSourceTime:kCMTimeZero];
        NGVideoWriter *video = [NGVideoWriter new];
        video.writer = writer;
        video.input = input;
        return (__bridge_retained void *)video;
    }
}

bool ng_writer_push(void *handle, void *pixel, int64_t start, int64_t duration, char *error) {
    @autoreleasepool {
        NGVideoWriter *video = (__bridge NGVideoWriter *)handle;
        CVPixelBufferRef image = (CVPixelBufferRef)pixel;
        if (!video.format) {
            CMVideoFormatDescriptionRef format = NULL;
            if (CMVideoFormatDescriptionCreateForImageBuffer(kCFAllocatorDefault, image, &format) != noErr) {
                report(error, @"确定视频帧格式失败", nil);
                return false;
            }
            video.format = format;
        }
        CMSampleTimingInfo timing = {
            .duration = CMTimeMake(duration, NGTimeScale),
            .presentationTimeStamp = CMTimeMake(start, NGTimeScale),
            .decodeTimeStamp = kCMTimeInvalid,
        };
        CMSampleBufferRef sample = NULL;
        if (CMSampleBufferCreateReadyWithImageBuffer(kCFAllocatorDefault, image, video.format, &timing, &sample) != noErr) {
            report(error, @"创建视频帧失败", nil);
            return false;
        }
        dispatch_time_t deadline = after(NSEC_PER_SEC);
        while (!video.input.readyForMoreMediaData &&
               video.writer.status == AVAssetWriterStatusWriting &&
               dispatch_time(DISPATCH_TIME_NOW, 0) < deadline) {
            [NSThread sleepForTimeInterval:0.001];
        }
        bool success = video.input.readyForMoreMediaData && [video.input appendSampleBuffer:sample];
        CFRelease(sample);
        if (!success) report(error, @"写入视频帧失败", video.writer.error);
        return success;
    }
}

bool ng_writer_finish(void *handle, int64_t end, char *error) {
    @autoreleasepool {
        NGVideoWriter *video = (__bridge NGVideoWriter *)handle;
        [video.writer endSessionAtSourceTime:CMTimeMake(end, NGTimeScale)];
        [video.input markAsFinished];
        dispatch_semaphore_t finalized = dispatch_semaphore_create(0);
        [video.writer finishWritingWithCompletionHandler:^{
            dispatch_semaphore_signal(finalized);
        }];
        if (dispatch_semaphore_wait(finalized, after(30 * NSEC_PER_SEC)) != 0) {
            report(error, @"完成 MP4 文件超时", nil);
            return false;
        }
        if (video.writer.status != AVAssetWriterStatusCompleted) {
            report(error, @"完成 MP4 文件失败", video.writer.error);
            return false;
        }
        return true;
    }
}

void ng_writer_release(void *handle) {
    @autoreleasepool {
        NGVideoWriter *video = (__bridge_transfer NGVideoWriter *)handle;
        if (video.writer.status == AVAssetWriterStatusWriting) [video.writer cancelWriting];
    }
}

@interface NGVideoReader : NSObject
@property(nonatomic, strong) AVAssetReader *reader;
@property(nonatomic, strong) AVAssetReaderTrackOutput *output;
@property(nonatomic) CMSampleBufferRef firstSample;
@property(nonatomic) CMTime trackEnd;
@end

@implementation NGVideoReader
- (void)dealloc {
    if (_firstSample) CFRelease(_firstSample);
}
@end

void *ng_reader_open(const char *path, uint32_t *width, uint32_t *height, char *error) {
    @autoreleasepool {
        AVURLAsset *asset = [AVURLAsset URLAssetWithURL:file_url(path) options:@{
            AVURLAssetPreferPreciseDurationAndTimingKey: @YES,
        }];
        dispatch_semaphore_t loaded = dispatch_semaphore_create(0);
        __block AVAssetTrack *track;
        __block NSError *loadError;
        [asset loadTracksWithMediaType:AVMediaTypeVideo completionHandler:^(NSArray<AVAssetTrack *> *tracks, NSError *cause) {
            track = tracks.firstObject;
            loadError = cause;
            dispatch_semaphore_signal(loaded);
        }];
        if (dispatch_semaphore_wait(loaded, after(NGStartTimeout)) != 0) {
            [asset cancelLoading];
            report(error, @"读取视频轨道超时", nil);
            return NULL;
        }
        if (!track) {
            report(error, @"录屏没有可导出的 GIF 画面", loadError);
            return NULL;
        }
        NSError *failure;
        AVAssetReader *reader = [[AVAssetReader alloc] initWithAsset:asset error:&failure];
        if (!reader) {
            report(error, @"打开录屏文件失败", failure);
            return NULL;
        }
        AVAssetReaderTrackOutput *output = [AVAssetReaderTrackOutput assetReaderTrackOutputWithTrack:track outputSettings:@{
            (__bridge NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
        }];
        output.alwaysCopiesSampleData = NO;
        if (![reader canAddOutput:output]) {
            report(error, @"初始化 GIF 视频源失败", nil);
            return NULL;
        }
        [reader addOutput:output];
        if (![reader startReading]) {
            report(error, @"无法解码 GIF 视频源", reader.error);
            return NULL;
        }
        CMSampleBufferRef first = [output copyNextSampleBuffer];
        CVPixelBufferRef image = first ? CMSampleBufferGetImageBuffer(first) : NULL;
        if (!image) {
            if (first) CFRelease(first);
            report(error, @"录屏没有可导出的 GIF 画面", reader.error);
            return NULL;
        }
        *width = (uint32_t)CVPixelBufferGetWidth(image);
        *height = (uint32_t)CVPixelBufferGetHeight(image);
        NGVideoReader *video = [NGVideoReader new];
        video.reader = reader;
        video.output = output;
        video.firstSample = first;
        video.trackEnd = CMTimeRangeGetEnd(track.timeRange);
        return (__bridge_retained void *)video;
    }
}

static int64_t ticks(CMTime time, int64_t fallback) {
    return CMTIME_IS_NUMERIC(time) ? CMTimeConvertScale(time, NGTimeScale, kCMTimeRoundingMethod_Default).value : fallback;
}

static bool resize_rgb(CVPixelBufferRef image, size_t out_width, size_t out_height, uint8_t *rgb) {
    if (CVPixelBufferLockBaseAddress(image, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) return false;
    size_t width = CVPixelBufferGetWidth(image);
    size_t height = CVPixelBufferGetHeight(image);
    size_t stride = CVPixelBufferGetBytesPerRow(image);
    const uint8_t *base = CVPixelBufferGetBaseAddress(image);
    for (size_t y = 0; y < out_height; ++y) {
        const uint8_t *row = base + (y * height / out_height) * stride;
        for (size_t x = 0; x < out_width; ++x) {
            const uint8_t *pixel = row + (x * width / out_width) * 4;
            *rgb++ = pixel[2];
            *rgb++ = pixel[1];
            *rgb++ = pixel[0];
        }
    }
    CVPixelBufferUnlockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
    return true;
}

int32_t ng_reader_next(void *handle, int64_t threshold, uint32_t width, uint32_t height,
                       uint8_t *rgb, int64_t *pts, int64_t *end, char *error) {
    @autoreleasepool {
        NGVideoReader *video = (__bridge NGVideoReader *)handle;
        for (;;) {
            CMSampleBufferRef sample = video.firstSample;
            video.firstSample = NULL;
            if (!sample) sample = [video.output copyNextSampleBuffer];
            if (!sample) {
                if (video.reader.status == AVAssetReaderStatusFailed) {
                    report(error, @"解码 GIF 视频源失败", video.reader.error);
                    return -1;
                }
                *end = ticks(video.trackEnd, *end);
                return 0;
            }
            int64_t start = ticks(CMSampleBufferGetPresentationTimeStamp(sample), *end);
            int64_t duration = ticks(CMSampleBufferGetDuration(sample), NGTimeScale / 10);
            *end = MAX(*end, start + duration);
            if (start >= threshold) {
                CVPixelBufferRef image = CMSampleBufferGetImageBuffer(sample);
                bool copied = image && resize_rgb(image, width, height, rgb);
                CFRelease(sample);
                if (!copied) {
                    report(error, @"GIF 视频源像素布局无效", nil);
                    return -1;
                }
                *pts = start;
                return 1;
            }
            CFRelease(sample);
        }
    }
}

void ng_reader_release(void *handle) {
    @autoreleasepool {
        NGVideoReader *video = (__bridge_transfer NGVideoReader *)handle;
        if (video.reader.status == AVAssetReaderStatusReading) [video.reader cancelReading];
    }
}
