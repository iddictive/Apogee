#pragma once

#include "profiles.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace apogee::reentry
{
// Visual response to aerodynamic load, not a physical temperature model.
[[nodiscard]] inline float advanceHeat(float heat, Vec3 velocity, float altitude, float dt, bool carrier) noexcept
{
    if (!std::isfinite(heat)) heat = 0.f;
    heat = std::clamp(heat, 0.f, 1.f);
    if (!std::isfinite(dt) || dt <= 0.f) return heat;
    const float speedSquared = velocity.x * velocity.x + velocity.y * velocity.y + velocity.z * velocity.z;
    float target = 0.f;
    if (std::isfinite(velocity.x) && std::isfinite(velocity.y) && std::isfinite(velocity.z) &&
        std::isfinite(speedSquared) && std::isfinite(altitude)) {
        const float density = std::exp(-std::max(altitude, 0.f) / 8500.f);
        const float load = density * (std::min(speedSquared, 12000.f * 12000.f) / (2000.f * 2000.f));
        target = load / (1.f + load);
        if (carrier) {
            const float onset = std::clamp((std::sqrt(speedSquared) - 900.f) / 600.f, 0.f, 1.f);
            target *= onset * onset * (3.f - 2.f * onset);
        }
    }
    const float timeConstant = target > heat ? 1.8f : 12.f;
    return std::clamp(heat + (target - heat) * -std::expm1(-dt / timeConstant), 0.f, 1.f);
}

[[nodiscard]] inline float heatTone(float heat) noexcept
{
    if (!std::isfinite(heat)) return 0.f;
    const float hot = std::clamp((heat - .12f) / .45f, 0.f, 1.f);
    return hot * hot * (3.f - 2.f * hot);
}

[[nodiscard]] inline float heatStrength(float heat) noexcept
{
    if (!std::isfinite(heat)) return 0.f;
    const float visible = std::clamp((heat - .08f) / .37f, 0.f, 1.f);
    return visible * visible * (3.f - 2.f * visible) * .9f;
}

[[nodiscard]] inline uint32_t heatedBodyColor(uint32_t color,
                                              float z,
                                              float strength,
                                              float tone,
                                              float start,
                                              float span) noexcept
{
    if (!std::isfinite(z) || !std::isfinite(strength) || !std::isfinite(tone) ||
        !std::isfinite(start) || !std::isfinite(span) || std::abs(span) < 1e-6f) {
        return color;
    }
    const float clampedStrength = std::clamp(strength, 0.f, 1.f);
    const float clampedTone = std::clamp(tone, 0.f, 1.f);
    const float nose = std::clamp((z - start) / span, 0.f, 1.f);
    const float blend = clampedStrength * nose * nose * (3.f - 2.f * nose);
    const auto channel = [&](unsigned shift, float hot) noexcept {
        const float original = float((color >> shift) & 255u);
        return uint32_t(std::clamp(original + (hot - original) * blend, 0.f, 255.f)) << shift;
    };
    return (color & 0xff000000u) | channel(16, 205.f + 50.f * clampedTone) |
           channel(8, 48.f + 163.f * clampedTone) | channel(0, 24.f + 121.f * clampedTone);
}
}
