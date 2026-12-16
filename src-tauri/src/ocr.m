#import <Vision/Vision.h>
#include <string.h>
#include <stdlib.h>

char *ng_ocr(const unsigned char *data, size_t len) {
    @autoreleasepool {
        NSData *image = [NSData dataWithBytes:data length:len];
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithData:image options:@{}];
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        if (@available(macOS 13.0, *)) request.automaticallyDetectsLanguage = YES;
        else request.recognitionLanguages = @[@"zh-Hans", @"zh-Hant", @"en-US"];
        if (![handler performRequests:@[request] error:nil]) return NULL;
        NSMutableArray *lines = [NSMutableArray array];
        for (VNRecognizedTextObservation *item in request.results) {
            NSString *text = [item topCandidates:1].firstObject.string;
            if (text) [lines addObject:text];
        }
        return strdup([lines componentsJoinedByString:@"\n"].UTF8String);
    }
}

void ng_ocr_free(char *p) { free(p); }
