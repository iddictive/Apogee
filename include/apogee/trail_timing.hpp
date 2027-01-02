#pragma once

#include <algorithm>
#include <limits>

namespace storm_metal {

struct ObservedTrailSpan
{
    float duration, endLag;
};

// Render-only projection of the end of an observed, possibly clipped substep
// into the current visual frame. No temporal debt is replayed after a stall.
[[nodiscard]] constexpr ObservedTrailSpan observedTrailSpan(float frameSeconds,
                                                            unsigned steps,
                                                            unsigned step,
                                                            float visibleFraction) noexcept
{
    constexpr float maxFloat = std::numeric_limits<float>::max();
    const bool frameFinite = frameSeconds >= -maxFloat && frameSeconds <= maxFloat;
    if (steps == 0u || !frameFinite || frameSeconds <= 0.f) return {0.f, 0.f};
    const bool fracFinite = visibleFraction >= -maxFloat && visibleFraction <= maxFloat;
    const float clampedFraction = fracFinite ? std::clamp(visibleFraction, 0.f, 1.f) : 0.f;
    const unsigned clampedStep = std::min(step, steps);
    const float duration = frameSeconds / float(steps);
    const float endLag = std::max(0.f, duration * (float(steps - clampedStep) - clampedFraction));
    return {duration * clampedFraction, endLag};
}

}

namespace apogee::trail { using namespace storm_metal; }
