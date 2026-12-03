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
inline constexpr float clusterMinOpenSpeed = 180.f;
inline constexpr float clusterMinOpenHeight = 8.f;
inline constexpr float clusterMinOpenFallSeconds = .06f;
inline constexpr float clusterMaxOpenFallSeconds = .70f;
inline constexpr float clusterMinOpenCarry = 45.f;
inline constexpr float clusterMinArmRange = 320.f;
inline constexpr float clusterMinArmTraveled = 180.f;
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

struct ClusterReleaseCheck
{
    bool ready = false;
    float fallSeconds = 0.f;
    float fallTravel = 0.f;
    float missDistance = 0.f;
};

// Unified physics-driven automatic cluster release evaluator for all missile types.
// No per-missile hardcoded release radii: a carrier opens once it is armed, fast enough,
// past its climb and closing on the target inside [clusterMinOpenFallSeconds, clusterMaxOpenFallSeconds],
// and its unguided ballistic landing point aligns stably with the target aim point.
inline ClusterReleaseCheck evaluateAutoClusterRelease(
    float px, float py, float pz,
    float vx, float vy, float vz,
    float ax, float ay, float az,
    float floorY,
    float flightDistance,
    float traveledDistance,
    bool bypassArmRange = false)
{
    ClusterReleaseCheck out{};
    const float speedSq = vx * vx + vy * vy + vz * vz;
    if (!canOpenManualCluster(speedSq)) return out;
    const float speed = std::sqrt(speedSq);
    const float effectiveFloor = std::max(floorY, ay);
    const float h = py - effectiveFloor;
    if (!std::isfinite(h) || h < clusterMinOpenHeight) return out;
    if (!bypassArmRange && h < 120.f &&
        (flightDistance < clusterMinArmRange || traveledDistance < clusterMinArmTraveled))
        return out;

    const float dx = ax - px, dy = ay - py, dz = az - pz;
    const float distSq = dx * dx + dy * dy + dz * dz;
    if (!std::isfinite(distSq) || distSq <= 1.f) return out;
    const float dist = std::sqrt(distSq);
    // Must be approaching the target; high-arcing missiles must have pitched cleanly
    // into terminal descent (never opening near flat apex), while low sea-skimmers may be level.
    if (dx * vx + dy * vy + dz * vz <= 0.f) return out;
    if (h > 60.f ? (vy > -speed * .12f) : (vy > speed * .05f)) return out;

    const float fallSec = clusterFallSeconds(h, vy);
    const float directSec = dist / speed;
    // Use the earlier of surface-fall time and 3D slant approach time so both steep
    // ballistic divers (Oreshnik/Kinzhal) and fast low sea-skimmers (Zircon/Kalibr)
    // evaluate their unguided ballistic pass right at the target volume.
    const float approachSec = std::min(fallSec, directSec * 1.15f);
    // Two pure-physics ceilings: max ballistic spread time (0.70 s) AND low-altitude
    // glide-slope wave clearance (slant distance <= 200 m + 8 * h), so slow cruise
    // missiles still open cleanly while hypersonic sea-skimmers hold until ~350-450 m.
    const float maxApproachSec = std::min(clusterMaxOpenFallSeconds, (200.f + 8.f * h) / speed);
    if (!std::isfinite(fallSec) || fallSec < clusterMinOpenFallSeconds ||
        !std::isfinite(approachSec) || approachSec < clusterMinOpenFallSeconds ||
        approachSec > maxApproachSec)
        return out;
    const float travel = dragTravelTime(clusterAirDrag, approachSec);
    if (!std::isfinite(travel) || travel <= .01f || speed * travel < clusterMinOpenCarry)
        return out;

    // Predict 3D unguided ballistic position at approachSec and measure true 3D miss.
    const float predX = px + vx * travel;
    const float predY = py + vy * travel - 9.81f * (approachSec - travel) / clusterAirDrag;
    const float predZ = pz + vz * travel;
    const float missDist = std::sqrt((ax - predX) * (ax - predX) +
                                     (ay - predY) * (ay - predY) +
                                     (az - predZ) * (az - predZ));
    const float vCorr = missDist / travel;

    // Require strict ballistic alignment far out in time (0.5..0.7 s), relaxing smoothly
    // closer to impact so sea-skimmers and maneuvering targets still release cleanly.
    const float timeFrac = std::clamp((approachSec - .20f) / (clusterMaxOpenFallSeconds - .20f), 0.f, 1.f);
    const float maxMissRatio = .36f - .20f * timeFrac;
    const float maxMissMeters = std::max(38.f, dist * maxMissRatio);
    const float maxCorrSpeed = (45.f - 15.f * timeFrac) + (.42f - .22f * timeFrac) * speed;

    out.fallSeconds = approachSec;
    out.fallTravel = travel;
    out.missDistance = missDist;
    out.ready = (missDist <= maxMissMeters && vCorr <= maxCorrSpeed);
    return out;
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
