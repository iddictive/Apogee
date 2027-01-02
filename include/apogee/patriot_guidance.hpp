#pragma once

#include "guidance.hpp"
#include "profiles.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>

namespace apogee::patriot
{

using apogee::guidance::InterceptorProfile;
using apogee::guidance::cross;
using apogee::guidance::dot;
using apogee::guidance::interceptorProfile;
using apogee::guidance::patriotMotorActive;
using apogee::guidance::turnToward;

inline constexpr float kFixedStepSeconds = 0.025f;
inline constexpr unsigned kMaxCatchUpSteps = 16u;
inline constexpr float kMaxLateralG = 130.f;
inline constexpr float kGravity = 9.81f;
inline constexpr float kMaxTurnRadiansPerStep = 3.f;
inline constexpr float kPostBurnDragRate = 0.14f;
inline constexpr float kMinCoastSpeed = 120.f;
inline constexpr float kOverspeedBleed = 350.f;
inline constexpr float kSensorEnableSpeed = 350.f;
inline constexpr float kMaxObservedAcceleration = 250.f;
inline constexpr float kApnNavGain = 4.0f;
inline constexpr float kHitToKillRadius = 4.5f;
inline constexpr float kAcmTriggerG = 28.f;
inline constexpr float kAcmBoostG = 85.f;
inline constexpr float kAcmTerminalWindow = 1.35f;
inline constexpr float kAcmMinPulseSeconds = 0.030f;
inline constexpr float kAcmMaxPulseSeconds = 0.075f;
inline constexpr float kAcmCooldownSeconds = 0.045f;

/// Deterministic [0, 1] per-shot hash matching the original ordnance variation.
[[nodiscard]] constexpr float shotVariation(uint32_t serial, uint32_t owner, uint32_t salt) noexcept
{
    uint32_t bits = serial * 0x9e3779b9u ^ owner ^ salt;
    bits ^= bits >> 16;
    bits *= 0x7feb352du;
    bits ^= bits >> 15;
    return float(bits & 65535u) / 65535.f;
}

[[nodiscard]] inline bool isFinite(Vec3 v) noexcept
{
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

[[nodiscard]] inline Vec3 safeNormalize(Vec3 v, Vec3 fallback = {0.f, 1.f, 0.f}) noexcept
{
    if (!isFinite(v)) return fallback;
    const float lenSq = dot(v, v);
    if (!std::isfinite(lenSq) || lenSq < 1.e-6f) return fallback;
    return v * (1.f / std::sqrt(lenSq));
}

/// Exact continuous closest point of approach between two linear sub-step trajectories.
struct SweptApproach
{
    float fraction = 0.f;
    float distance = std::numeric_limits<float>::infinity();
    Vec3 pointA{0.f, 0.f, 0.f};
    Vec3 pointB{0.f, 0.f, 0.f};
};

[[nodiscard]] inline SweptApproach sweptClosestApproach(Vec3 a0, Vec3 a1, Vec3 b0, Vec3 b1) noexcept
{
    SweptApproach out{};
    if (!isFinite(a0) || !isFinite(a1) || !isFinite(b0) || !isFinite(b1)) return out;
    const Vec3 p = a0 - b0;
    const Vec3 v = (a1 - a0) - (b1 - b0);
    const float vv = dot(v, v);
    const float u = (std::isfinite(vv) && vv > 1.e-8f) ? std::clamp(-dot(p, v) / vv, 0.f, 1.f) : 0.f;
    out.fraction = u;
    out.pointA = a0 + (a1 - a0) * u;
    out.pointB = b0 + (b1 - b0) * u;
    out.distance = magnitude(out.pointA - out.pointB);
    return out;
}

/// Computes a deterministic lofted/displaced launch direction so salvo shots fan out cleanly.
[[nodiscard]] inline Vec3 patriotLaunchFanDirection(uint32_t serial, uint32_t owner, Vec3 heading) noexcept
{
    Vec3 dir = safeNormalize(heading, {0.f, 1.f, 0.f});
    Vec3 side = cross(dir, {0.f, 1.f, 0.f});
    if (dot(side, side) < 0.001f) side = cross(dir, {1.f, 0.f, 0.f});
    if (dot(side, side) < 0.001f) return dir;
    side = safeNormalize(side, {1.f, 0.f, 0.f});
    const Vec3 up = safeNormalize(cross(dir, side), {0.f, 1.f, 0.f});
    const float fanAng = 6.2831853f * shotVariation(serial, owner, 0x2c49e10bu);
    const float fanSpread = 0.035f + 0.060f * shotVariation(serial, owner, 0x9b51f327u);
    const float loftBias = 0.025f + 0.065f * shotVariation(serial, owner, 0x61d24c9au);
    return safeNormalize(
        dir + side * (fanSpread * std::cos(fanAng)) + up * (fanSpread * std::sin(fanAng) + loftBias),
        dir);
}

/// Computes a smooth per-interceptor lateral approach corridor that collapses cleanly to zero at <= 180 m.
[[nodiscard]] inline Vec3 patriotApproachOffset(uint32_t serial, uint32_t owner, Vec3 from, Vec3 aim, float seaFloorY = 0.f) noexcept
{
    if (!isFinite(from) || !isFinite(aim)) return {0.f, 0.f, 0.f};
    const float safeSeaFloor = std::isfinite(seaFloorY) ? seaFloorY : 0.f;
    const Vec3 toAim = aim - from;
    const float distSq = dot(toAim, toAim);
    const float dist = std::sqrt(distSq);
    if (!std::isfinite(dist) || dist <= 180.f) return {0.f, 0.f, 0.f};
    const Vec3 dir = toAim * (1.f / dist);
    Vec3 side = cross(dir, {0.f, 1.f, 0.f});
    if (dot(side, side) < 0.001f) side = cross(dir, {1.f, 0.f, 0.f});
    if (dot(side, side) < 0.001f) return {0.f, 0.f, 0.f};
    side = safeNormalize(side, {1.f, 0.f, 0.f});
    const Vec3 up = safeNormalize(cross(dir, side), {0.f, 1.f, 0.f});
    const float u = std::clamp((dist - 180.f) / 1020.f, 0.f, 1.f);
    const float env = u * u * (3.f - 2.f * u);
    const float angle = 6.2831853f * shotVariation(serial, owner, 0x91e4a2b7u);
    const float magFrac = 0.045f + 0.065f * shotVariation(serial, owner, 0x3c7d8519u);
    const float radius = std::min(190.f, dist * magFrac) * env;
    Vec3 offset = side * (radius * std::cos(angle)) + up * (radius * std::sin(angle));
    const float minY = safeSeaFloor + 6.f;
    if (aim.y + offset.y < minY) offset.y = std::max(0.f, minY - aim.y);
    return offset;
}

/// Complete standalone simulation state for one Patriot / PAC-3 interceptor.
struct PatriotState
{
    uint32_t serial = 0u;
    uint32_t targetOwner = 0u;
    uint32_t targetShot = 0u;
    uint32_t targetVariant = 0u;
    bool isFortTarget = false;

    bool patriot = true;
    bool finished = false;

    Vec3 launch{0.f, 0.f, 0.f};
    Vec3 launchVelocity{0.f, 0.f, 0.f};
    Vec3 position{0.f, 0.f, 0.f};
    Vec3 previousPosition{0.f, 0.f, 0.f};
    Vec3 visualPreviousPosition{0.f, 0.f, 0.f};
    Vec3 velocity{0.f, 0.f, 0.f};
    Vec3 target{0.f, 0.f, 0.f};

    float age = 0.f;
    float duration = 12.f;
    float simulationDebt = 0.f;
    float missSelfDestructDelay = 1.f;
    float speedScale = 1.f;
    float accelerationScale = 1.f;
    float sensorEnableAge = std::numeric_limits<float>::quiet_NaN();

    // Optional caller speed/acceleration multipliers and finite-G actuator envelope
    // (defaults preserve exact baseline C++20 nominal H2K ABI <= 4.5 m)
    float configuredSpeed = 1.f;
    float configuredAcceleration = 1.f;
    float maxLateralG = kMaxLateralG;
    float acmBoostG = kAcmBoostG;
    float actuatorLagSeconds = 0.f;
    Vec3 appliedLateralAccel{0.f, 0.f, 0.f};

    // Seeker tracking state with range/speed-dependent measurement noise
    float seekerInterval = 0.1f;
    float seekerTimer = 0.f;
    float seekerElapsed = 0.f;
    bool seekerHasObservation = false;
    Vec3 seekerPosition{0.f, 0.f, 0.f};
    Vec3 seekerVelocity{0.f, 0.f, 0.f};
    Vec3 seekerAcceleration{0.f, 0.f, 0.f};

    // PAC-3 lateral attitude-control motor (ACM) discrete divert squib state
    bool diverting = false;
    Vec3 divertExhaust{0.f, 0.f, 0.f};
    uint32_t divertSteps = 0u;
    float acmPulseRemaining = 0.f;
    float acmCooldownRemaining = 0.f;
    uint32_t acmPulseCount = 0u;

    // Proximity/non-tracked target fuse and CPA miss-release state
    float blastRadius = 0.f;
    float fuseDelay = 0.f;
    float fuseAtAge = -1.f;
    float minTargetRange = std::numeric_limits<float>::infinity();
    Vec3 closestMissilePosition{0.f, 0.f, 0.f};
    Vec3 closestTargetPosition{0.f, 0.f, 0.f};
    float closestApproachAge = -1.f;
    float lostTargetTime = 0.f;
    float missCoastTime = 0.f;
    float nextTargetSearch = 0.f;
    uint32_t missedOwner = 0u;
    uint32_t missedShot = 0u;
    uint32_t missedVariant = 0u;
    bool missedFort = false;
};

inline void initializePatriot(PatriotState &i, Vec3 observed) noexcept
{
    if (!isFinite(i.launch)) i.launch = {0.f, 0.f, 0.f};
    if (!isFinite(i.launchVelocity)) i.launchVelocity = {0.f, 0.f, 0.f};
    const Vec3 safeObserved = isFinite(observed) ? observed : (i.launch + Vec3{0.f, 1.f, 0.f});
    i.patriot = true;
    i.finished = false;
    i.position = i.previousPosition = i.visualPreviousPosition = i.launch;
    uint32_t bits = i.serial * 0x9e3779b9u ^ i.targetOwner;
    bits ^= bits >> 16;
    bits *= 0x7feb352du;
    bits ^= bits >> 15;
    bits *= 0x846ca68bu;
    bits ^= bits >> 16;
    const uint32_t laneOwner = i.targetOwner ^ i.targetShot;
    i.duration = 12.f + 6.f * float((bits >> 16) & 65535u) / 65535.f;
    i.missSelfDestructDelay = 0.50f + 2.00f * shotVariation(i.serial, laneOwner, 0x51a7c239u);
    uint32_t latencyBits = bits ^ 0xa3429bd1u;
    latencyBits ^= latencyBits >> 16;
    latencyBits *= 0x7feb352du;
    latencyBits ^= latencyBits >> 15;
    i.seekerInterval = 0.05f + 0.2f * float(latencyBits & 65535u) / 65535.f;
    i.seekerTimer = i.seekerElapsed = 0.f;
    i.seekerHasObservation = false;
    i.seekerPosition = i.seekerVelocity = i.seekerAcceleration = {0.f, 0.f, 0.f};
    i.diverting = false;
    i.divertExhaust = {0.f, 0.f, 0.f};
    i.divertSteps = 0u;
    i.acmPulseRemaining = 0.f;
    i.acmCooldownRemaining = 0.f;
    i.acmPulseCount = 0u;
    i.appliedLateralAccel = {0.f, 0.f, 0.f};
    const float cfgSpeed = settingScale(i.configuredSpeed);
    const float cfgAccel = settingScale(i.configuredAcceleration);
    i.speedScale = (0.90f + 0.20f * float(bits & 65535u) / 65535.f) * cfgSpeed;
    i.accelerationScale = (0.88f + 0.24f * float(bits >> 16) / 65535.f) * cfgAccel;
    i.sensorEnableAge = std::numeric_limits<float>::quiet_NaN();
    i.minTargetRange = std::numeric_limits<float>::infinity();
    i.closestMissilePosition = i.launch;
    i.closestTargetPosition = safeObserved;
    i.closestApproachAge = -1.f;
    i.lostTargetTime = 0.f;
    i.missCoastTime = 0.f;
    i.missedOwner = 0u;
    i.missedShot = 0u;
    i.missedVariant = 0u;
    i.missedFort = false;
    i.fuseAtAge = -1.f;
    i.age = 0.f;
    i.simulationDebt = 0.f;

    const Vec3 launchDirection = patriotLaunchFanDirection(i.serial, laneOwner, safeObserved - i.launch);
    i.velocity = i.launchVelocity + launchDirection * (interceptorProfile(true).initialSpeed * i.speedScale);
}

/// Returns true while the interceptor has not finished, missed, or lost its assigned track.
[[nodiscard]] constexpr bool interceptorStillChasing(const PatriotState &launched) noexcept
{
    if (launched.finished) return false;
    return launched.missCoastTime <= 0.f && launched.lostTargetTime <= 0.f && launched.missedShot == 0u;
}

/// Generic fixed-step Patriot / PAC-3 guidance integration (<= 25 ms outer step, up to 16 steps/call).
/// Uses true 3D Zero-Effort-Miss Augmented Proportional Navigation (N'=4.0, 130 G limit) with
/// active Ka-band terminal homing, discrete 30-75 ms ACM divert squib pulses, and continuous swept CPA.
template <class PositionFn, class VelocityFn>
inline void advancePatriot(PatriotState &i,
                           float elapsed,
                           bool hasTarget,
                           float targetAge,
                           bool manualFlight,
                           PositionFn &&targetPosFn,
                           VelocityFn &&targetVelFn,
                           float seaFloorY = 0.f)
{
    if (!std::isfinite(elapsed) || elapsed <= 0.f) return;
    if (!isFinite(i.position) || !isFinite(i.velocity)) return;
    if (!std::isfinite(i.simulationDebt) || i.simulationDebt < 0.f) i.simulationDebt = 0.f;
    const float safeSeaFloor = std::isfinite(seaFloorY) ? seaFloorY : 0.f;
    const float safeTargetAge = std::isfinite(targetAge) ? std::max(0.f, targetAge) : 0.f;

    i.previousPosition = i.position;
    i.simulationDebt += elapsed;
    bool tracking = hasTarget;

    for (unsigned n = 0; n < kMaxCatchUpSteps && i.simulationDebt > 0.000001f && i.age < i.duration; ++n) {
        const float step = std::min(kFixedStepSeconds, i.simulationDebt);
        const float remaining = std::max(0.f, i.simulationDebt - step);
        const float stepStartTargetAge = std::max(0.f, safeTargetAge - i.simulationDebt);

        // Subdivide into 5 ms micro-steps inside active Ka-band terminal homing (< 1600 m)
        // so high-closing-rate 3D ZEM/APN remains unconditionally inside its Euler stability limit.
        unsigned subSteps = 1u;
        if (tracking) {
            const Vec3 probePos = targetPosFn(std::max(0.f, safeTargetAge - remaining));
            if (isFinite(probePos) && magnitude(probePos - i.position) < 1600.f) {
                subSteps = 5u;
            }
        }
        const float subDt = step / float(subSteps);
        bool divertedThisTick = false;

        for (unsigned sub = 0u; sub < subSteps && i.age < i.duration; ++sub) {
            const float subPrevTargetAge = stepStartTargetAge + float(sub) * subDt;
            const float subCurTargetAge = stepStartTargetAge + float(sub + 1u) * subDt;
            Vec3 observed = isFinite(i.target) ? i.target : i.position;
            Vec3 targetVelocity{0.f, 0.f, 0.f};

            if (tracking) {
                const Vec3 truePosNow = targetPosFn(subCurTargetAge);
                const Vec3 trueVelNow = targetVelFn(subCurTargetAge);
                const bool validSample = isFinite(truePosNow) && isFinite(trueVelNow);
                const float rawDist = validSample ? magnitude(truePosNow - i.position) : 1.e6f;
                const bool activeTerminal = rawDist < 1600.f;

                i.seekerTimer -= subDt;
                if (validSample && (!i.seekerHasObservation || i.seekerTimer <= 0.f || activeTerminal)) {
                    const auto measurement = [&](float age) -> Vec3 {
                        const Vec3 pos = targetPosFn(age);
                        if (!isFinite(pos)) return truePosNow;
                        const Vec3 sight = pos - i.position;
                        const float distance = magnitude(sight);
                        if (distance < 0.001f || !std::isfinite(distance)) return pos;
                        // Active Ka-band millimeter-wave seeker locks onto skin inside 1600 m,
                        // collapsing midcourse radar glint smoothly to zero for kinetic hit-to-kill.
                        const float midcourseNoise = std::clamp((distance - 900.f) / 1100.f, 0.f, 1.f);
                        if (midcourseNoise <= 1.e-4f) return pos;
                        const Vec3 direction = sight * (1.f / distance);
                        Vec3 lateral = cross(direction, {0.f, 1.f, 0.f});
                        if (dot(lateral, lateral) < 0.001f) lateral = cross(direction, {1.f, 0.f, 0.f});
                        lateral = safeNormalize(lateral, {1.f, 0.f, 0.f});
                        const Vec3 up = safeNormalize(cross(direction, lateral), {0.f, 1.f, 0.f});
                        uint32_t bits = i.serial * 0x9e3779b9u ^ i.targetOwner;
                        bits ^= bits >> 16;
                        bits *= 0x7feb352du;
                        bits ^= bits >> 15;
                        const float phase = 6.2831853f * float(bits & 65535u) / 65535.f;
                        const float extraSeconds = std::max(0.f, distance / interceptorProfile(true).planningSpeed - 1.f);
                        const Vec3 velSample = targetVelFn(age);
                        const float targetSpeed = isFinite(velSample) ? magnitude(velSample) : 0.f;
                        const float vNorm = targetSpeed * 0.001f;
                        const float speedBlur = 3.5f + targetSpeed * 0.0025f + 2.2f * vNorm * vNorm;
                        const float radius = (0.003f * distance * (1.f + 0.2f * extraSeconds) + speedBlur) *
                                             midcourseNoise * midcourseNoise;
                        return pos + lateral * (radius * std::sin(age * 0.7f + phase)) +
                               up * (radius * 0.6f * std::sin(age * 0.47f - phase));
                    };

                    const bool hadPrevious = i.seekerHasObservation;
                    const Vec3 priorVelocity = i.seekerVelocity;
                    const float previousInterval = i.seekerElapsed + subDt;
                    const Vec3 measuredPos = measurement(subCurTargetAge);
                    const float earlier = std::max(0.f, subCurTargetAge - (activeTerminal ? 0.015f : 0.12f));
                    const float sample = subCurTargetAge - earlier;
                    const float noiseBlend = std::clamp((rawDist - 900.f) / 1100.f, 0.f, 1.f);
                    Vec3 measuredVel = trueVelNow;
                    if (sample > 0.001f && !manualFlight && noiseBlend > 1.e-4f) {
                        const Vec3 fdVel = (measuredPos - measurement(earlier)) * (1.f / sample);
                        if (isFinite(fdVel)) {
                            measuredVel = trueVelNow * (1.f - noiseBlend) + fdVel * noiseBlend;
                        }
                    }
                    if (isFinite(measuredPos) && isFinite(measuredVel)) {
                        i.seekerPosition = measuredPos;
                        i.seekerVelocity = measuredVel;
                        if (hadPrevious && previousInterval > 0.001f) {
                            Vec3 acceleration = (i.seekerVelocity - priorVelocity) * (1.f / previousInterval);
                            const float magSq = dot(acceleration, acceleration);
                            const float maxObsAcc = activeTerminal
                                ? (kMaxLateralG * kGravity * 2.0f)
                                : kMaxObservedAcceleration;
                            if (std::isfinite(magSq) && magSq > maxObsAcc * maxObsAcc) {
                                acceleration = acceleration * (maxObsAcc / std::sqrt(magSq));
                            }
                            if (isFinite(acceleration)) i.seekerAcceleration = acceleration;
                        } else {
                            i.seekerAcceleration = {0.f, 0.f, 0.f};
                        }
                        i.seekerTimer = activeTerminal ? subDt : i.seekerInterval;
                        i.seekerElapsed = 0.f;
                        i.seekerHasObservation = true;
                    }
                } else if (i.seekerHasObservation) {
                    i.seekerElapsed += subDt;
                }

                if (i.seekerHasObservation) {
                    targetVelocity = i.seekerVelocity;
                    observed = i.seekerPosition + targetVelocity * i.seekerElapsed;
                } else {
                    tracking = false;
                }
            }

            const float speed = magnitude(i.velocity);
            const float cfgMaxG = (std::isfinite(i.maxLateralG) && i.maxLateralG > 1.f) ? i.maxLateralG : kMaxLateralG;
            const float cfgAcmG = (std::isfinite(i.acmBoostG) && i.acmBoostG >= 0.f) ? i.acmBoostG : kAcmBoostG;
            const float aMax = cfgMaxG * kGravity;
            Vec3 aCmd{0.f, 0.f, 0.f};
            float tGo = 4.0f;

            constexpr InterceptorProfile prof = interceptorProfile(true);
            const float baseBoostAccel = i.age < 2.5f
                ? prof.boostAcceleration
                : ((i.age >= 4.f && i.age < 5.f) ? prof.sustainAcceleration : 0.f);
            const float curLongAccel = (speed < prof.maxSpeed * i.speedScale)
                ? (baseBoostAccel * i.accelerationScale)
                : 0.f;

            if (tracking) {
                const float rawRange = magnitude(observed - i.position);
                // Smooth corridor loft strictly in midcourse (> 1200 m), tapering to zero before
                // active Ka-band terminal homing so APN enters on a clean collision triangle.
                const float corridorWeight = std::clamp((rawRange - 1200.f) / 1400.f, 0.f, 1.f);
                const Vec3 corridor = corridorWeight > 1.e-4f
                    ? patriotApproachOffset(i.serial, i.targetOwner ^ i.targetShot, i.position, observed, safeSeaFloor) *
                      (0.35f * corridorWeight * corridorWeight)
                    : Vec3{0.f, 0.f, 0.f};
                Vec3 aimPoint = observed + corridor;
                if (rawRange > 180.f) {
                    aimPoint.y = std::max(safeSeaFloor + 2.0f, aimPoint.y);
                }

                const Vec3 r = aimPoint - i.position;
                const float dist = magnitude(r);
                const Vec3 vr = targetVelocity - i.velocity;
                const float vc = dist > 0.001f ? -dot(r, vr) / dist : 0.f;
                // Account for own ongoing rocket boost when estimating time-to-go.
                const float effVc = std::max(250.f, vc);
                float rawTGo = dist / effVc;
                if (curLongAccel > 10.f && vc > 0.f) {
                    const float boostWindow = std::max(0.f, (prof.maxSpeed * i.speedScale - speed) / curLongAccel);
                    const float approxT = (-effVc + std::sqrt(effVc * effVc + 2.f * curLongAccel * dist)) / curLongAccel;
                    if (approxT <= boostWindow) {
                        rawTGo = approxT;
                    } else {
                        const float distDuringBoost = effVc * boostWindow + 0.5f * curLongAccel * boostWindow * boostWindow;
                        const float postVc = effVc + curLongAccel * boostWindow;
                        rawTGo = boostWindow + std::max(0.f, dist - distDuringBoost) / std::max(250.f, postVc);
                    }
                }
                tGo = std::clamp(rawTGo, 0.02f, 4.0f);

                const float activeInterval = dist < 1600.f ? subDt : i.seekerInterval;
                constexpr float observationScale = 120.f;
                const float disp = magnitude(targetVelocity) * activeInterval / observationScale;
                const float conf = i.seekerHasObservation ? (1.f / (1.f + disp * disp)) : 0.f;
                // Bound acceleration feedforward horizon so curved midcourse hooks don't over-extrapolate,
                // while preserving exact 0.5*a_T*tGo^2 APN compensation across terminal homing (tGo <= 0.35 s).
                const float accHorizon = std::min(tGo, 0.35f);

                // True 3D Zero-Effort-Miss Augmented Proportional Navigation (N' = 4.0)
                Vec3 zem = r + vr * tGo + i.seekerAcceleration * (0.5f * conf * accHorizon * accHorizon);
                const Vec3 uVel = safeNormalize(i.velocity, safeNormalize(r, {0.f, 1.f, 0.f}));
                Vec3 zemPerp = zem - uVel * dot(zem, uVel);
                if (dot(zemPerp, zemPerp) < 1.e-6f && dist > 1.f && dot(r, uVel) < 0.f) {
                    // Anti-parallel launch fallback: pick lateral vector to break gimbal lock cleanly
                    Vec3 fallbackSide = cross(uVel, {0.f, 1.f, 0.f});
                    if (dot(fallbackSide, fallbackSide) < 1.e-4f) fallbackSide = cross(uVel, {1.f, 0.f, 0.f});
                    zemPerp = safeNormalize(fallbackSide, {1.f, 0.f, 0.f}) * dist;
                }
                const Vec3 rawACmd = zemPerp * (kApnNavGain / (tGo * tGo));
                const float rawAMag = magnitude(rawACmd);
                const bool acmActiveNow = (i.acmPulseRemaining > 0.f) ||
                                          (tGo < 0.55f && speed >= kSensorEnableSpeed && rawAMag > kAcmTriggerG * kGravity) ||
                                          (i.acmCooldownRemaining <= 0.f && speed >= kSensorEnableSpeed &&
                                           tGo < kAcmTerminalWindow && rawAMag > kAcmTriggerG * kGravity);
                // Forebody solid-propellant ACM thrusters augment aerodynamic fin authority during terminal pulses.
                const float effAMax = acmActiveNow ? ((cfgMaxG + cfgAcmG) * kGravity) : aMax;
                aCmd = rawACmd;
                if (std::isfinite(rawAMag) && rawAMag > effAMax) {
                    aCmd = aCmd * (effAMax / rawAMag);
                }

                Vec3 aApplied = aCmd;
                if (std::isfinite(i.actuatorLagSeconds) && i.actuatorLagSeconds > 1.e-4f) {
                    const float lagAlpha = 1.f - std::exp(-subDt / i.actuatorLagSeconds);
                    i.appliedLateralAccel = i.appliedLateralAccel * (1.f - lagAlpha) + aCmd * lagAlpha;
                    aApplied = i.appliedLateralAccel - uVel * dot(i.appliedLateralAccel, uVel);
                    const float appMag = magnitude(aApplied);
                    if (std::isfinite(appMag) && appMag > effAMax) {
                        aApplied = aApplied * (effAMax / appMag);
                    }
                } else {
                    i.appliedLateralAccel = aCmd;
                }

                const Vec3 desiredDir = safeNormalize(i.velocity + aApplied * subDt, uVel);
                const float maxAngle = std::min(kMaxTurnRadiansPerStep, effAMax / std::max(speed, 1.f)) * subDt;
                i.velocity = turnToward(i.velocity, desiredDir, maxAngle);
            } else if (i.targetOwner == 0u && isFinite(i.target)) {
                const float maxAngle = std::min(kMaxTurnRadiansPerStep, aMax / std::max(speed, 0.001f)) * subDt;
                const Vec3 oldVel = i.velocity;
                i.velocity = turnToward(i.velocity, i.target - i.position, maxAngle);
                aCmd = (i.velocity - oldVel) * (1.f / std::max(subDt, 1e-5f));
            }

            // Discrete PAC-3 forebody ACM lateral divert squib pulse gate (30-75 ms pulses, 45 ms cooldown)
            const float aLat = isFinite(aCmd) ? magnitude(aCmd) : 0.f;
            const float latG = aLat / kGravity;
            if (i.acmPulseRemaining > 0.f) {
                i.acmPulseRemaining = std::max(0.f, i.acmPulseRemaining - subDt);
                i.diverting = true;
                divertedThisTick = true;
                if (aLat > 1.f) i.divertExhaust = aCmd * -1.f;
                if (i.acmPulseRemaining <= 0.f) {
                    i.acmCooldownRemaining = kAcmCooldownSeconds;
                }
            } else {
                i.diverting = false;
                if (i.acmCooldownRemaining > 0.f) {
                    i.acmCooldownRemaining = std::max(0.f, i.acmCooldownRemaining - subDt);
                }
                const bool acmDemand = tracking && speed >= kSensorEnableSpeed &&
                                       (latG > kAcmTriggerG || (tGo < kAcmTerminalWindow && latG > 4.0f));
                if (i.acmCooldownRemaining <= 0.f && acmDemand) {
                    const float pulseFrac = std::clamp((latG - 4.f) / 80.f, 0.f, 1.f);
                    const float pulseDur = kAcmMinPulseSeconds + (kAcmMaxPulseSeconds - kAcmMinPulseSeconds) * pulseFrac;
                    i.acmPulseRemaining = std::max(0.f, pulseDur - subDt);
                    if (i.acmPulseRemaining <= 0.f) {
                        i.acmCooldownRemaining = kAcmCooldownSeconds;
                    }
                    i.diverting = true;
                    divertedThisTick = true;
                    i.divertExhaust = aCmd * -1.f;
                    ++i.acmPulseCount;
                }
            }

            if (!patriotMotorActive(i.age) && i.age >= 5.f) {
                const float decay = std::exp(-kPostBurnDragRate * subDt);
                i.velocity = i.velocity * decay + Vec3{0.f, -kGravity * subDt, 0.f};
                const float postSpeedSq = dot(i.velocity, i.velocity);
                if (postSpeedSq > 0.001f && postSpeedSq < kMinCoastSpeed * kMinCoastSpeed) {
                    i.velocity = i.velocity * (kMinCoastSpeed / std::sqrt(postSpeedSq));
                }
            } else {
                const float acceleration = baseBoostAccel * i.accelerationScale;
                const float maxSpeed = prof.maxSpeed * i.speedScale;
                const float nextSpeed = speed > maxSpeed
                    ? std::max(maxSpeed, speed - kOverspeedBleed * subDt)
                    : std::min(maxSpeed, speed + acceleration * subDt);
                if (dot(i.velocity, i.velocity) > 0.001f) {
                    i.velocity = safeNormalize(i.velocity, {0.f, 1.f, 0.f}) * nextSpeed;
                }
            }

            const float currentSpeed = magnitude(i.velocity);
            if (!std::isfinite(i.sensorEnableAge) && currentSpeed >= kSensorEnableSpeed) {
                const float fraction = speed >= kSensorEnableSpeed
                    ? 0.f
                    : std::clamp((kSensorEnableSpeed - speed) / std::max(0.000001f, currentSpeed - speed), 0.f, 1.f);
                i.sensorEnableAge = i.age + fraction * subDt;
            }

            const Vec3 from = i.position;
            i.visualPreviousPosition = i.position;
            i.position = i.position + i.velocity * subDt;

            if (i.targetOwner == 0u && i.fuseAtAge < 0.f && currentSpeed >= kSensorEnableSpeed && isFinite(i.target)) {
                const Vec3 relative = from - i.target;
                const Vec3 movement = i.position - from;
                const float lengthSq = dot(movement, movement);
                const float first = std::clamp((i.sensorEnableAge - i.age) / subDt, 0.f, 1.f);
                const float along = lengthSq > 0.001f ? std::clamp(-dot(relative, movement) / lengthSq, first, 1.f) : first;
                const Vec3 closest = relative + movement * along;
                if (dot(closest, closest) <= i.blastRadius * i.blastRadius) {
                    i.fuseAtAge = i.age + along * subDt + i.fuseDelay;
                }
            }

            const float subAgeStart = i.age;
            i.age = std::min(i.duration, i.age + subDt);

            if (tracking) {
                const Vec3 prevTruePos = targetPosFn(subPrevTargetAge);
                const Vec3 actualPos = targetPosFn(subCurTargetAge);
                const Vec3 actualVel = targetVelFn(subCurTargetAge);
                if (isFinite(prevTruePos) && isFinite(actualPos) && isFinite(actualVel)) {
                    const SweptApproach cpa = sweptClosestApproach(from, i.position, prevTruePos, actualPos);
                    if (std::isfinite(cpa.distance) && cpa.distance < i.minTargetRange) {
                        i.minTargetRange = cpa.distance;
                        i.closestMissilePosition = cpa.pointA;
                        i.closestTargetPosition = cpa.pointB;
                        i.closestApproachAge = subAgeStart + cpa.fraction * subDt;
                    }
                    const Vec3 relTrue = actualPos - i.position;
                    const float trueDist = magnitude(relTrue);
                    if (std::isfinite(trueDist)) {
                        const float rangeRateDot = dot(actualVel - i.velocity, relTrue);
                        const bool passedCpa = i.age >= 0.45f && i.minTargetRange < 260.f &&
                                               trueDist > i.minTargetRange + 35.f && rangeRateDot > 0.f;
                        const bool passedBehind = i.age >= 1.25f && rangeRateDot > 0.f && dot(relTrue, i.velocity) < 0.f;
                        if (passedCpa || passedBehind) {
                            i.missedOwner = i.targetOwner;
                            i.missedShot = i.targetShot;
                            i.missedVariant = i.targetVariant;
                            i.missedFort = i.isFortTarget;
                            i.seekerHasObservation = false;
                            i.nextTargetSearch = 0.f;
                            i.lostTargetTime = std::max(i.lostTargetTime, 0.001f);
                            i.missCoastTime = std::max(i.missCoastTime, subDt);
                            tracking = false;
                        } else {
                            i.missCoastTime = 0.f;
                        }
                    }
                }
            }
        }

        if (divertedThisTick) {
            i.diverting = true;
            ++i.divertSteps;
        }
        i.simulationDebt = remaining;
    }

    if (i.age >= i.duration) i.target = i.position;
}

/// Coast/untracked convenience overload.
inline void advancePatriot(PatriotState &i, float elapsed, float seaFloorY = 0.f)
{
    const auto zero = [](float) noexcept -> Vec3 { return {0.f, 0.f, 0.f}; };
    advancePatriot(i, elapsed, false, 0.f, false, zero, zero, seaFloorY);
}

/// Convenience overload directly tracking an Apogee missile trajectory.
inline void advancePatriot(PatriotState &i,
                           float elapsed,
                           Type targetType,
                           Vec3 targetStart,
                           Vec3 targetEnd,
                           float targetAge,
                           float targetDuration,
                           FlightVariation targetVariation = {},
                           float seaFloorY = 0.f)
{
    const float safeDur = (std::isfinite(targetDuration) && targetDuration > 0.01f) ? targetDuration : 0.01f;
    const auto posFn = [&](float age) noexcept -> Vec3 {
        const float u = std::clamp(age / safeDur, 0.f, 1.f);
        return position(targetType, targetStart, targetEnd, u, safeDur, targetVariation);
    };
    const auto velFn = [&](float age) noexcept -> Vec3 {
        constexpr float h = 0.015f;
        const float a0 = std::max(0.f, age - h);
        const float a1 = std::min(safeDur, age + h);
        const float dt = a1 - a0;
        if (dt <= 1.e-4f) return {0.f, 0.f, 0.f};
        return (posFn(a1) - posFn(a0)) * (1.f / dt);
    };
    advancePatriot(i, elapsed, true, targetAge, false, posFn, velFn, seaFloorY);
}

} // namespace apogee::patriot
