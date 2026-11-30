#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>

// NFR-SEC-03 on iOS. Apps can't block screenshots, but they can tell when the screen is being
// recorded or mirrored (UIScreen.isCaptured). While a sensitive screen is shown and the screen is
// captured, an opaque cover sits above the whole window, so the recording shows nothing.
@interface PocketlySecureScreen : NSObject <RCTBridgeModule>
@end

/// A color that follows the system appearance: [light] or [dark], each 0xRRGGBB.
static UIColor *PocketlyThemed(NSUInteger light, NSUInteger dark)
{
  UIColor *(^rgb)(NSUInteger) = ^UIColor *(NSUInteger c) {
    return [UIColor colorWithRed:((c >> 16) & 0xFF) / 255.0 green:((c >> 8) & 0xFF) / 255.0 blue:(c & 0xFF) / 255.0 alpha:1];
  };
  return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
    return traits.userInterfaceStyle == UIUserInterfaceStyleLight ? rgb(light) : rgb(dark);
  }];
}

@implementation PocketlySecureScreen {
  BOOL _enabled;
  UIView *_cover;
}

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (instancetype)init
{
  if (self = [super init]) {
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(update)
                                                 name:UIScreenCapturedDidChangeNotification
                                               object:nil];
  }
  return self;
}

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
}

RCT_EXPORT_METHOD(setEnabled:(BOOL)enabled)
{
  _enabled = enabled;
  [self update];
}

- (void)update
{
  if (![NSThread isMainThread]) {
    dispatch_async(dispatch_get_main_queue(), ^{ [self update]; });
    return;
  }
  BOOL captured = UIScreen.mainScreen.isCaptured;
  if (_enabled && captured) {
    UIWindow *window = RCTKeyWindow();
    if (window == nil) return;
    if (_cover == nil) {
      _cover = [[UIView alloc] initWithFrame:window.bounds];
      _cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
      // colors.background, light or dark with the system (ADR-0023, apps/mobile/src/theme/tokens.ts)
      _cover.backgroundColor = PocketlyThemed(0xF4F6F9, 0x090D16);
      UILabel *label = [[UILabel alloc] initWithFrame:_cover.bounds];
      label.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
      label.text = @"Hidden while the screen is recorded";
      label.textColor = PocketlyThemed(0x4A5566, 0x8B95A7); // colors.textSecondary (AA on the background)
      label.textAlignment = NSTextAlignmentCenter;
      [_cover addSubview:label];
    }
    if (_cover.superview != window) [window addSubview:_cover];
    [window bringSubviewToFront:_cover];
  } else {
    [_cover removeFromSuperview];
  }
}

@end
