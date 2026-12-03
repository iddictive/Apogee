#pragma once

namespace storm_metal {

struct ObservedTrailSpan
{
    float duration, endLag;
};

// Render-only projection of the end of an observed, possibly clipped substep
// into the current visual frame. No temporal debt is replayed after a stall.
inline ObservedTrailSpan observedTrailSpan(float frameSeconds, unsigned steps, unsigned step, float visibleFraction)
{
    const float duration = frameSeconds / float(steps);
    return {duration * visibleFraction, duration * (float(steps - step) - visibleFraction)};
}

}

namespace ballistic_missiles::trail { using namespace storm_metal; }
