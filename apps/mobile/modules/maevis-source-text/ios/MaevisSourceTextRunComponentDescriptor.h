#pragma once

#include "MaevisSourceTextRunShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using MaevisSourceTextRunComponentDescriptor =
    ConcreteComponentDescriptor<MaevisSourceTextRunShadowNode>;

void MaevisSourceTextRunSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
