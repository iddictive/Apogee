#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>

namespace storm::ship::phonk
{
enum class WarheadKind : uint32_t {
    Conventional = 1,
    Nuclear = 2,
    Cluster = 4,
    Thermobaric = 6,
    Focused = 7,
    Kinetic = 8,
};

inline constexpr float nuclearRange = 9000.f;
inline constexpr float maximumMissileRange = 20000.f;
[[nodiscard]] inline float missileRange(float value) noexcept
{
    return std::isfinite(value) ? std::clamp(value, 500.f, maximumMissileRange) : nuclearRange;
}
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
inline constexpr float clusterMinArmRange = 180.f;
inline constexpr float clusterMinArmTraveled = 90.f;
inline constexpr float interceptionFragmentAirDrag = .08f;
inline constexpr float kalibrEvasionRamp = .7f;
inline constexpr float kalibrEvasionDuration = 1.7f;
inline constexpr float kalibrEvasionAcceleration = 30.f * 9.81f;
// Smoothstep's largest second derivative is six divided by ramp squared.
inline constexpr float kalibrEvasionOffsetLimit =
    kalibrEvasionAcceleration * kalibrEvasionRamp * kalibrEvasionRamp / 6.f;

[[nodiscard]] inline float dragTravelTime(float drag, float elapsed) noexcept
{
    if (!std::isfinite(drag) || !std::isfinite(elapsed) || elapsed <= 0.f) return 0.f;
    if (drag <= 1e-6f) return elapsed;
    return -std::expm1(-drag * elapsed) / drag;
}

[[nodiscard]] inline float clusterFallSeconds(float height, float verticalSpeed) noexcept
{
    if (!std::isfinite(height) || height <= 0.f || !std::isfinite(verticalSpeed)) return 0.f;
    float lo = 0.f, hi = 20.f;
    const auto altitude = [&](float seconds) noexcept {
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

[[nodiscard]] inline float clusterFallTravel(float height, float verticalSpeed) noexcept
{
    return dragTravelTime(clusterAirDrag, clusterFallSeconds(height, verticalSpeed));
}

[[nodiscard]] inline bool canOpenManualCluster(float speedSquared) noexcept
{
    return std::isfinite(speedSquared) && speedSquared >= clusterMinOpenSpeed * clusterMinOpenSpeed;
}

[[nodiscard]] inline bool canOpenCluster(float height, float speedSquared, float verticalSpeed) noexcept
{
    return canOpenManualCluster(speedSquared) &&
           std::isfinite(height) && height >= clusterMinOpenHeight && std::isfinite(verticalSpeed) &&
           clusterFallSeconds(height, verticalSpeed) >= clusterMinOpenFallSeconds;
}

struct ClusterSurfaceProjection
{
    bool hasHit = false;
    bool isLand = false;
    bool carrierImminent = false;
    float hitSeconds = 0.f;
    float hitX = 0.f;
    float hitY = 0.f;
    float hitZ = 0.f;
};

struct ClusterReleaseCheck
{
    bool ready = false;
    bool surfaceProjected = false;
    float fallSeconds = 0.f;
    float fallTravel = 0.f;
    float missDistance = 0.f;
    float impactX = 0.f;
    float impactY = 0.f;
    float impactZ = 0.f;
};

// Unified physics-driven automatic cluster release evaluator for all missile types.
// Evaluates both horizontal water/target-floor fall AND forward 3D ballistic projection
// onto elevated/sloped terrain (islands, cliffs), so shallow/perpendicular mountain
// strikes open cleanly onto the projected rock surface instead of slamming unopened.
[[nodiscard]] inline ClusterReleaseCheck evaluateAutoClusterRelease(
    float px, float py, float pz,
    float vx, float vy, float vz,
    float ax, float ay, float az,
    float floorY,
    float flightDistance,
    float traveledDistance,
    bool bypassArmRange = false,
    ClusterSurfaceProjection surface = {}) noexcept
{
    ClusterReleaseCheck out{};
    if (!std::isfinite(px) || !std::isfinite(py) || !std::isfinite(pz) ||
        !std::isfinite(vx) || !std::isfinite(vy) || !std::isfinite(vz) ||
        !std::isfinite(ax) || !std::isfinite(ay) || !std::isfinite(az) ||
        !std::isfinite(floorY) || !std::isfinite(flightDistance) || !std::isfinite(traveledDistance)) {
        return out;
    }
    const float speedSq = vx * vx + vy * vy + vz * vz;
    if (!canOpenManualCluster(speedSq)) return out;
    const float speed = std::sqrt(speedSq);
    const float seaClearance = py - floorY;
    if (!std::isfinite(seaClearance) || seaClearance < 4.f) return out;
    if (!bypassArmRange && seaClearance < 120.f &&
        (flightDistance < clusterMinArmRange || traveledDistance < clusterMinArmTraveled))
        return out;

    const float dx = ax - px, dy = ay - py, dz = az - pz;
    const float distSq = dx * dx + dy * dy + dz * dz;
    if (!std::isfinite(distSq) || distSq <= 1.f) return out;
    const float dist = std::sqrt(distSq);

    // 1) Standard downward fall to horizontal effectiveFloor = max(floorY, ay)
    bool floorReady = false;
    float floorFallSec = 0.f;
    float floorTravel = 0.f;
    float floorMissDist = 0.f;
    float floorLandX = ax;
    float floorLandZ = az;
    const float effectiveFloor = std::max(floorY, ay);
    const float h = py - effectiveFloor;
    const bool closingOnTarget = (dx * vx + dy * vy + dz * vz) > 0.f;
    if (closingOnTarget && std::isfinite(h) && h >= clusterMinOpenHeight &&
        (h > 60.f ? (vy <= -speed * .12f) : (vy < -.5f))) {
        const float fallSec = clusterFallSeconds(h, vy);
        const float maxFallSec = std::min(clusterMaxOpenFallSeconds, (220.f + 8.f * h) / speed);
        const bool imminentFloor = fallSec > 0.005f && fallSec < clusterMinOpenFallSeconds && h >= 6.f;
        if (std::isfinite(fallSec) && (fallSec >= clusterMinOpenFallSeconds || imminentFloor) && fallSec <= maxFallSec) {
            const float travel = dragTravelTime(clusterAirDrag, fallSec);
            if (std::isfinite(travel) && travel > .005f && (speed * travel >= clusterMinOpenCarry || imminentFloor)) {
                const float landX = px + vx * travel;
                const float landZ = pz + vz * travel;
                const float missDist = std::hypot(ax - landX, az - landZ);
                const float vCorr = missDist / travel;
                const float timeFrac = std::clamp((fallSec - .12f) / (clusterMaxOpenFallSeconds - .12f), 0.f, 1.f);
                const float maxMissRatio = .42f - .28f * timeFrac;
                const float maxMissMeters = std::min(160.f, std::max(36.f, dist * maxMissRatio));
                const float maxCorrSpeed = (45.f - 15.f * timeFrac) + (.38f - .20f * timeFrac) * speed;
                if ((missDist <= maxMissMeters && vCorr <= maxCorrSpeed) || (imminentFloor && missDist <= 75.f)) {
                    floorReady = true;
                    floorFallSec = fallSec;
                    floorTravel = travel;
                    floorMissDist = missDist;
                    floorLandX = landX;
                    floorLandZ = landZ;
                }
            }
        }
    }

    // 2) 3D Terrain surface projection along submunition ballistic trajectory
    bool projReady = false;
    float projTravel = 0.f;
    float projMiss3D = 0.f;
    if (surface.hasHit && surface.isLand && std::isfinite(surface.hitSeconds) &&
        std::isfinite(surface.hitX) && std::isfinite(surface.hitY) && std::isfinite(surface.hitZ) &&
        surface.hitSeconds >= clusterMinOpenFallSeconds) {
        const float sx = surface.hitX - px, sy = surface.hitY - py, sz = surface.hitZ - pz;
        const float projDist = std::sqrt(sx * sx + sy * sy + sz * sz);
        const float effectiveClearance = std::max(seaClearance, projDist * .35f);
        const float maxProjSec = std::min(clusterMaxOpenFallSeconds, (220.f + 8.f * effectiveClearance) / speed);
        if (std::isfinite(projDist) && surface.hitSeconds <= maxProjSec && (sx * vx + sy * vy + sz * vz) > 0.f) {
            projTravel = dragTravelTime(clusterAirDrag, surface.hitSeconds);
            if (std::isfinite(projTravel) && projTravel > .01f && speed * projTravel >= clusterMinOpenCarry) {
                projMiss3D = std::sqrt((surface.hitX - ax) * (surface.hitX - ax) +
                                       (surface.hitY - ay) * (surface.hitY - ay) +
                                       (surface.hitZ - az) * (surface.hitZ - az));
                const float maxTerrainMiss = std::max(140.f, dist * .45f);
                const bool nearAim = std::isfinite(projMiss3D) && projMiss3D <= maxTerrainMiss;
                const bool imminent = surface.carrierImminent && surface.hitSeconds <= std::min(.28f, maxProjSec);
                if (nearAim || imminent) projReady = true;
            }
        }
    }

    // Pick whichever genuine physical contact happens first (e.g. a ship in front of
    // a cliff uses floorReady; an island cliff/slope rising before water uses projReady).
    if (projReady && (!floorReady || surface.hitSeconds <= floorFallSec + .02f)) {
        out.ready = true;
        out.surfaceProjected = true;
        out.fallSeconds = surface.hitSeconds;
        out.fallTravel = projTravel;
        out.missDistance = projMiss3D;
        out.impactX = surface.hitX;
        out.impactY = surface.hitY;
        out.impactZ = surface.hitZ;
        return out;
    }
    if (floorReady) {
        out.ready = true;
        out.surfaceProjected = false;
        out.fallSeconds = floorFallSec;
        out.fallTravel = floorTravel;
        out.missDistance = floorMissDist;
        out.impactX = floorLandX;
        out.impactY = effectiveFloor;
        out.impactZ = floorLandZ;
        return out;
    }
    return out;
}

struct NuclearYield
{
    uint32_t tier = 1;
    float radius = nuclearRadius, effectRadius = 600.f, fireRadius = 200.f, visibleRadius = 2500.f;
};

[[nodiscard]] inline NuclearYield nuclearYieldForTier(uint32_t tier) noexcept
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

[[nodiscard]] inline NuclearYield nuclearYield(float severity) noexcept
{
    if (!std::isfinite(severity) || severity < 0.f || severity > 1.f) return {};
    return nuclearYieldForTier(std::min(10u, 1u + uint32_t(severity * 10.f)));
}

[[nodiscard]] inline NuclearYield nuclearChargedYield(float seconds) noexcept
{
    if (!std::isfinite(seconds)) return {};
    // Frame-sized float additions must not leave an exact three-second hold at x9.
    return nuclearYieldForTier(1u + uint32_t(9.f * std::clamp(seconds / nuclearChargeTime, 0.f, 1.f) + .0001f));
}

[[nodiscard]] inline float nuclearPressureFront(const NuclearYield &yield, float age) noexcept
{
    if (!std::isfinite(yield.visibleRadius) || yield.visibleRadius <= 0.f || !std::isfinite(age)) return 0.f;
    return yield.visibleRadius * std::clamp(age / nuclearPressureLife, 0.f, 1.f);
}

[[nodiscard]] inline float nuclearPressureStrength(const NuclearYield &yield, float distance) noexcept
{
    if (!std::isfinite(yield.effectRadius) || !std::isfinite(yield.radius) || !std::isfinite(distance)) return 0.f;
    const float denom = std::max(1e-4f, yield.effectRadius - yield.radius);
    return std::clamp((yield.effectRadius - distance) / denom, 0.f, 1.f);
}

[[nodiscard]] inline float nuclearPressureDamage(const NuclearYield &yield, float distance) noexcept
{
    return std::min(1.f, .12f * float(yield.tier)) * nuclearPressureStrength(yield, distance);
}

[[nodiscard]] inline float nuclearPressureImpulse(const NuclearYield &yield, float distance) noexcept
{
    return 18.f * std::sqrt(float(yield.tier)) * nuclearPressureStrength(yield, distance);
}

struct NuclearPressureContact
{
    uint64_t ship = 0;
    float signedDistance = 0.f;
    bool initialized = false, arrived = false, directDamage = false;
    bool Query(float distance, float front) noexcept
    {
        if (!std::isfinite(distance) || !std::isfinite(front)) return false;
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

[[nodiscard]] inline float nuclearFireStrength(const NuclearYield &yield, float distance) noexcept
{
    if (!std::isfinite(yield.fireRadius) || yield.fireRadius <= 0.f || !std::isfinite(distance)) return 0.f;
    const float denom = std::max(1e-4f, yield.fireRadius * .5f);
    return std::clamp((yield.fireRadius - distance) / denom, 0.f, 1.f);
}

[[nodiscard]] constexpr float warheadMassScale(uint32_t warhead, float balance) noexcept
{
    const bool kinetic = warhead == uint32_t(WarheadKind::Kinetic);
    constexpr float maxFloat = std::numeric_limits<float>::max();
    const bool finite = balance >= -maxFloat && balance <= maxFloat;
    if (!finite || balance < 0.f) return kinetic ? .85f : 1.f;
    const float b = std::clamp(balance, 0.f, 1.f);
    // For kinetic rod, slider scales actual rod mass (0.40x light .. 1.80x heavy).
    // For explosive warheads, total warhead mass stays fixed while explosive<->casing ratio shifts.
    return kinetic ? (.40f + 1.40f * b) : 1.f;
}

[[nodiscard]] constexpr float coastGravityFor(bool isBallisticSub, bool isFragment) noexcept
{
    if (isBallisticSub) return 9.81f;
    return isFragment ? 34.f : 28.f;
}

struct WaterRicochetResult
{
    bool ricochet = false;
    bool shattered = false;
    uint8_t damageHits = 0;
    float vx = 0.f, vy = 0.f, vz = 0.f;
    float speedRetention = 1.f;
};

// Deterministic surface-normal ricochet for shallow grazing impacts on water or solid rock/cliffs.
// Uses the real local 3D surface normal (nx, ny, nz) so opposing slopes/waves catch
// and plunge/detonate the missile while shallow faces cleanly deflect it.
[[nodiscard]] inline WaterRicochetResult evaluateWaterRicochet(
    float vx, float vy, float vz,
    float nx, float ny, float nz,
    uint32_t warhead,
    uint32_t ricochetCount,
    float dragVariation = 0.5f,
    bool solidSurface = false) noexcept
{
    WaterRicochetResult out{};
    if (!std::isfinite(vx) || !std::isfinite(vy) || !std::isfinite(vz) ||
        !std::isfinite(nx) || !std::isfinite(ny) || !std::isfinite(nz)) {
        return out;
    }
    // Bounce count is naturally bounded by speed loss, angle, and surface normals (only guard against degenerate loops).
    if (ricochetCount >= 8u || (!solidSurface && vy >= -0.5f)) return out;
    const float speedSq = vx * vx + vy * vy + vz * vz;
    if (!std::isfinite(speedSq) || speedSq < 260.f * 260.f) return out;
    const float speed = std::sqrt(speedSq);
    const float nLen = std::sqrt(nx * nx + ny * ny + nz * nz);
    const float ux = (std::isfinite(nLen) && nLen > 1e-4f) ? nx / nLen : 0.f;
    const float uy = (std::isfinite(nLen) && nLen > 1e-4f) ? ny / nLen : 1.f;
    const float uz = (std::isfinite(nLen) && nLen > 1e-4f) ? nz / nLen : 0.f;
    const float vn = vx * ux + vy * uy + vz * uz;
    if (vn >= 0.f) return out; // moving away from surface
    const float sinTheta = -vn / speed;
    const float speedFactor = std::clamp((speed - 220.f) / 780.f, .35f, 1.f);
    // Above Mach ~3.2 impact pressure rises as v^2, plunging/shattering hypersonic
    // airframes unless the grazing angle is genuinely shallow.
    const float hypersonicPlunge = std::clamp(1.f - (speed - 1100.f) / 2000.f, .42f, 1.f);
    const bool kinetic = warhead == uint32_t(WarheadKind::Kinetic);
    const bool tandem = warhead == uint32_t(WarheadKind::Focused);
    const float baseSin = solidSurface
        ? (kinetic ? .26f : tandem ? .05f : .15f)
        : (kinetic ? .195f : tandem ? .062f : .135f);
    const float critSin = baseSin * speedFactor * hypersonicPlunge;
    if (critSin <= 1e-6f || sinTheta <= 0.f || sinTheta >= critSin) return out;
    const float stress = sinTheta / critSin;
    // Violent slap on a live explosive casing or hard rock breaks it up on impact.
    const float shatterStress = solidSurface ? .62f : .78f;
    if (!kinetic && ((stress > shatterStress && speed > 650.f) || (ricochetCount >= 1u && stress > .55f))) {
        out.shattered = true;
        out.damageHits = 2u;
        return out;
    }
    const float u = 1.f - stress;
    // Reflect across local 3D surface normal with inelastic normal damping & random tangential drag (~15-38% speed loss).
    const float restitution = (solidSurface ? .48f : .42f) + .26f * u;
    const float baseRetain = (kinetic ? .86f : .78f) - .90f * sinTheta;
    const float safeDragVar = std::isfinite(dragVariation) ? std::clamp(dragVariation, 0.f, 1.f) : 0.5f;
    const float dragJitter = .78f + .24f * safeDragVar;
    const float tangentialRetain = std::clamp(baseRetain * dragJitter, .62f, .86f);
    const float tx = vx - vn * ux, ty = vy - vn * uy, tz = vz - vn * uz;
    const float outVn = std::max(-vn * restitution, speed * (.035f + .035f * u));
    out.vx = tx * tangentialRetain + ux * outVn;
    out.vy = ty * tangentialRetain + uy * outVn;
    out.vz = tz * tangentialRetain + uz * outVn;
    if (!solidSurface && out.vy < 6.f) out.vy = 6.f;
    out.ricochet = true;
    out.damageHits = (solidSurface || stress > .58f || speed > 1350.f || ricochetCount > 0u) ? 2u : 1u;
    out.speedRetention = std::sqrt(out.vx * out.vx + out.vy * out.vy + out.vz * out.vz) / speed;
    return out;
}
}

namespace apogee::warheads { using namespace storm::ship::phonk; }
