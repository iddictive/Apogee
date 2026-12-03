#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace storm::ship::phonk
{
enum class WarheadKind : uint32_t {
    Conventional = 1,
    Nuclear = 2,
    Cluster = 4,
    Thermobaric = 6,
    Focused = 7,
};

inline constexpr float nuclearRange = 9000.f;
inline constexpr float maximumMissileRange = 20000.f;
inline float missileRange(float value) { return std::isfinite(value) ? std::clamp(value, 500.f, maximumMissileRange) : nuclearRange; }
inline constexpr float nuclearRadius = 220.f;
inline constexpr float nuclearReload = 1.f;
inline constexpr float nuclearChargeTime = 3.f;
inline constexpr float nuclearBlastLife = 9.f;
inline constexpr float nuclearPressureLife = 8.f;
inline constexpr float clusterAirDrag = .16f;
inline constexpr float clusterMinOpenSpeed = 260.f;
inline constexpr float clusterMinOpenHeight = 10.f;
inline constexpr float clusterMinOpenFallSeconds = .25f;
inline constexpr float clusterMinOpenCarry = 70.f;
inline constexpr float clusterMinArmRange = 360.f;
inline constexpr float clusterMinArmTraveled = 220.f;
inline constexpr float interceptionFragmentAirDrag = .08f;
inline constexpr float kalibrEvasionRamp = .7f;
inline constexpr float kalibrEvasionDuration = 1.7f;
inline constexpr float kalibrEvasionAcceleration = 30.f * 9.81f;
// Smoothstep's largest second derivative is six divided by ramp squared.
inline constexpr float kalibrEvasionOffsetLimit =
    kalibrEvasionAcceleration * kalibrEvasionRamp * kalibrEvasionRamp / 6.f;

inline float dragTravelTime(float drag, float elapsed) { return -std::expm1(-drag * elapsed) / drag; }

inline float clusterFallSeconds(float height, float verticalSpeed)
{
    if (!std::isfinite(height) || height <= 0.f || !std::isfinite(verticalSpeed)) return 0.f;
    float lo = 0.f, hi = 20.f;
    const auto altitude = [&](float seconds) {
        const float travel = dragTravelTime(clusterAirDrag, seconds);
        return height + verticalSpeed * travel - 9.81f * (seconds - travel) / clusterAirDrag;
    };
    for (unsigned step = 0; step < 12 && altitude(hi) > 0.f; ++step) hi *= 2.f;
    for (unsigned step = 0; step < 20; ++step) {
        const float mid = (lo + hi) * .5f;
        if (altitude(mid) > 0.f) lo = mid; else hi = mid;
    }
    return (lo + hi) * .5f;
}

inline float clusterFallTravel(float height, float verticalSpeed)
{ return dragTravelTime(clusterAirDrag, clusterFallSeconds(height, verticalSpeed)); }

inline bool canOpenManualCluster(float speedSquared)
{
    return std::isfinite(speedSquared) && speedSquared >= clusterMinOpenSpeed * clusterMinOpenSpeed;
}

inline bool canOpenCluster(float height, float speedSquared, float verticalSpeed)
{
    return canOpenManualCluster(speedSquared) &&
           std::isfinite(height) && height >= clusterMinOpenHeight && std::isfinite(verticalSpeed) &&
           clusterFallSeconds(height, verticalSpeed) >= clusterMinOpenFallSeconds;
}

struct NuclearYield
{
    uint32_t tier = 1;
    float radius = nuclearRadius, effectRadius = 600.f, fireRadius = 200.f, visibleRadius = 2500.f;
};

inline NuclearYield nuclearYieldForTier(uint32_t tier)
{
    tier = std::clamp(tier, 1u, 10u);
    NuclearYield yield;
    yield.tier = tier;
    // Nuclear blast radii scale sublinearly with yield (cube-root thermal/fireball,
    // ~0.45 power blast radius -> ~1.7 km effect at 10x instead of an inflated 6 km).
    const float t = float(tier);
    const float cubeScale = std::cbrtf(t);
    yield.radius *= cubeScale;
    yield.fireRadius *= cubeScale;
    yield.effectRadius *= std::pow(t, .45f);
    yield.visibleRadius *= std::pow(t, .35f);
    return yield;
}

inline NuclearYield nuclearYield(float severity)
{
    if (!std::isfinite(severity) || severity < 0.f || severity > 1.f) return {};
    return nuclearYieldForTier(std::min(10u, 1u + uint32_t(severity * 10.f)));
}

inline NuclearYield nuclearChargedYield(float seconds)
{
    if (!std::isfinite(seconds)) return {};
    // Frame-sized float additions must not leave an exact three-second hold at x9.
    return nuclearYieldForTier(1u + uint32_t(9.f * std::clamp(seconds / nuclearChargeTime, 0.f, 1.f) + .0001f));
}

inline float nuclearPressureFront(const NuclearYield &yield, float age)
{
    return yield.visibleRadius * std::clamp(age / nuclearPressureLife, 0.f, 1.f);
}

inline float nuclearPressureStrength(const NuclearYield &yield, float distance)
{
    return std::clamp((yield.effectRadius - distance) / (yield.effectRadius - yield.radius), 0.f, 1.f);
}

inline float nuclearPressureDamage(const NuclearYield &yield, float distance)
{
    return std::min(1.f, .12f * yield.tier) * nuclearPressureStrength(yield, distance);
}

inline float nuclearPressureImpulse(const NuclearYield &yield, float distance)
{
    return 18.f * std::sqrt(float(yield.tier)) * nuclearPressureStrength(yield, distance);
}

struct NuclearPressureContact
{
    uint64_t ship = 0;
    float signedDistance = 0.f;
    bool initialized = false, arrived = false, directDamage = false;
    bool Query(float distance, float front)
    {
        const float next = distance - front;
        if (!initialized) {
            initialized = true; signedDistance = next; arrived = next <= 0.f;
            return false;
        }
        if (arrived) return false;
        const bool crossed = signedDistance > 0.f && next <= 0.f;
        signedDistance = next;
        arrived |= crossed;
        return crossed;
    }
};

inline float nuclearFireStrength(const NuclearYield &yield, float distance)
{
    return std::clamp((yield.fireRadius - distance) / (yield.fireRadius * .5f), 0.f, 1.f);
}
}

namespace ballistic_missiles::warheads { using namespace storm::ship::phonk; }
