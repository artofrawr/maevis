#pragma once

#include "HybridMaevisHighlightsSpec.hpp"

namespace margelo::nitro::maevishighlights {

class HybridMaevisHighlights : public HybridMaevisHighlightsSpec {
public:
  HybridMaevisHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::maevishighlights
