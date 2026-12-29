#import "MaevisSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "MaevisSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/MaevisSourceTextSpec/Props.h>
#import <react/renderer/components/MaevisSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface MaevisSourceTextRun () <RCTMaevisSourceTextRunViewProtocol>

@end

@implementation MaevisSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      MaevisSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const MaevisSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<MaevisSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<MaevisSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> MaevisSourceTextRunCls(void) {
  return MaevisSourceTextRun.class;
}

@end
