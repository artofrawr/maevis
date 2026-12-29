#pragma once

#include <react/renderer/components/MaevisSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/MaevisSourceTextSpec/Props.h>
#include <react/renderer/components/MaevisSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char MaevisSourceTextRunComponentName[];

using MaevisSourceTextRunShadowNode =
    ConcreteViewShadowNode<MaevisSourceTextRunComponentName, MaevisSourceTextRunProps,
                           MaevisSourceTextRunEventEmitter, MaevisSourceTextRunState>;
} // namespace facebook::react
