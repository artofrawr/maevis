#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface MaevisSourceTextManager : RCTViewManager
@end

@implementation MaevisSourceTextManager

RCT_EXPORT_MODULE(MaevisSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface MaevisSourceTextRunManager : RCTViewManager
@end

@implementation MaevisSourceTextRunManager

RCT_EXPORT_MODULE(MaevisSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
