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

/// Deterministic [0, 1] per-shot hash matching the original ordnance variation.
inline float shotVariation(uint32_t serial, uint32_t owner, uint32_t salt) noexcept
{
    uint32_t bits = serial * 0x9e3779b9u ^ owner ^ salt;
    bits ^= bits >> 16;
    bits *= 0x7feb352du;
    bits ^= bits >> 15;
    return float(bits & 65535u) / 65535.f;
}

inline Vec3 safeNormalize(Vec3 v, Vec3 fallback = {0.f, 1.f, 0.f}) noexcept
{
    const float lenSq = dot(v, v);
    if (!std::isfinite(lenSq) || lenSq < 1.e-6f) return fallback;
    return v * (1.f / std::sqrt(lenSq));
}

inline bool isFinite(Vec3 v) noexcept
{
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

/// Computes a deterministic lofted/displaced launch direction so salvo shots fan out cleanly.
inline Vec3 patriotLaunchFanDirection(uint32_t serial, uint32_t owner, Vec3 heading) noexcept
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

/// Computes a smooth per-interceptor lateral approach corridor that collapses to zero at <140 m.
inline Vec3 patriotApproachOffset(uint32_t serial, uint32_t owner, Vec3 from, Vec3 aim, float seaFloorY = 0.f) noexcept
{
    const Vec3 toAim = aim - from;
    const float distSq = dot(toAim, toAim);
    const float dist = std::sqrt(distSq);
    if (!std::isfinite(dist) || dist < 140.f) return {0.f, 0.f, 0.f};
    const Vec3 dir = toAim * (1.f / dist);
    Vec3 side = cross(dir, {0.f, 1.f, 0.f});
    if (dot(side, side) < 0.001f) side = cross(dir, {1.f, 0.f, 0.f});
    if (dot(side, side) < 0.001f) return {0.f, 0.f, 0.f};
    side = safeNormalize(side, {1.f, 0.f, 0.f});
    const Vec3 up = safeNormalize(cross(dir, side), {0.f, 1.f, 0.f});
    const float u = std::clamp((dist - 140.f) / 1060.f, 0.f, 1.f);
    const float env = u * u * (3.f - 2.f * u);
    const float angle = 6.2831853f * shotVariation(serial, owner, 0x91e4a2b7u);
    const float magFrac = 0.045f + 0.065f * shotVariation(serial, owner, 0x3c7d8519u);
    const float radius = std::min(190.f, dist * magFrac) * env;
    Vec3 offset = side * (radius * std::cos(angle)) + up * (radius * std::sin(angle));
    const float minY = seaFloorY + 6.f;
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

    // Seeker tracking state with range/speed-dependent measurement noise
    float seekerInterval = 0.1f;
    float seekerTimer = 0.f;
    float seekerElapsed = 0.f;
    bool seekerHasObservation = false;
    Vec3 seekerPosition{0.f, 0.f, 0.f};
    Vec3 seekerVelocity{0.f, 0.f, 0.f};
    Vec3 seekerAcceleration{0.f, 0.f, 0.f};

    // PAC-3 lateral attitude-control motor (ACM) divert state
    bool diverting = false;
    Vec3 divertExhaust{0.f, 0.f, 0.f};
    uint32_t divertSteps = 0u;

    // Proximity/non-tracked target fuse and CPA miss-release state
    float blastRadius = 0.f;
    float fuseDelay = 0.f;
    float fuseAtAge = -1.f;
    float minTargetRange = std::numeric_limits<float>::infinity();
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
    i.speedScale = 0.90f + 0.20f * float(bits & 65535u) / 65535.f;
    i.accelerationScale = 0.88f + 0.24f * float(bits >> 16) / 65535.f;
    i.sensorEnableAge = std::numeric_limits<float>::quiet_NaN();
    i.minTargetRange = std::numeric_limits<float>::infinity();
    i.lostTargetTime = 0.f;
    i.missCoastTime = 0.f;
    i.missedOwner = 0u;
    i.missedShot = 0u;
    i.missedVariant = 0u;
    i.missedFort = false;
    i.fuseAtAge = -1.f;
    i.age = 0.f;
    i.simulationDebt = 0.f;

    const Vec3 launchDirection = patriotLaunchFanDirection(i.serial, laneOwner, observed - i.launch);
    i.velocity = i.launchVelocity + launchDirection * (interceptorProfile(true).initialSpeed * i.speedScale);
}

/// Returns true while the interceptor has not finished, missed, or lost its assigned track.
inline bool interceptorStillChasing(const PatriotState &launched) noexcept
{
    if (launched.finished) return false;
    return launched.missCoastTime <= 0.f && launched.lostTargetTime <= 0.f && launched.missedShot == 0u;
}

/// Generic fixed-step Patriot / PAC-3 guidance integration (<= 25 ms step, up to 16 steps/call).
/// Decoupled from any game engine via position/velocity sampler callables.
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
    i.previousPosition = i.position;
    i.simulationDebt += std::max(0.f, elapsed);
    bool tracking = hasTarget;

    for (unsigned n = 0; n < kMaxCatchUpSteps && i.simulationDebt > 0.000001f && i.age < i.duration; ++n) {
        const float step = std::min(kFixedStepSeconds, i.simulationDebt);
        const float remaining = std::max(0.f, i.simulationDebt - step);
        Vec3 observed = i.target;
        Vec3 targetVelocity{0.f, 0.f, 0.f};

        if (tracking) {
            const float currentAge = std::max(0.f, targetAge - remaining);
            i.seekerTimer -= step;
            if (!i.seekerHasObservation || i.seekerTimer <= 0.f) {
                const auto measurement = [&](float age) -> Vec3 {
                    const Vec3 pos = targetPosFn(age);
                    const Vec3 sight = pos - i.position;
                    const float distance = magnitude(sight);
                    if (distance < 0.001f || !std::isfinite(distance)) return pos;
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
                    const float targetSpeed = magnitude(targetVelFn(age));
                    const float vNorm = targetSpeed * 0.001f;
                    const float speedBlur = 3.5f + targetSpeed * 0.0025f + 2.2f * vNorm * vNorm;
                    const float radius = 0.003f * distance * (1.f + 0.2f * extraSeconds) + speedBlur;
                    return pos + lateral * (radius * std::sin(age * 0.7f + phase)) +
                           up * (radius * 0.6f * std::sin(age * 0.47f - phase));
                };

                const bool hadPrevious = i.seekerHasObservation;
                const Vec3 priorVelocity = i.seekerVelocity;
                const float previousInterval = i.seekerElapsed + step;
                i.seekerPosition = measurement(currentAge);
                const float earlier = std::max(0.f, currentAge - 0.12f);
                const float sample = currentAge - earlier;
                i.seekerVelocity = (sample > 0.001f && !manualFlight)
                    ? (i.seekerPosition - measurement(earlier)) * (1.f / sample)
                    : targetVelFn(currentAge);
                if (hadPrevious && previousInterval > 0.001f) {
                    Vec3 acceleration = (i.seekerVelocity - priorVelocity) * (1.f / previousInterval);
                    const float magSq = dot(acceleration, acceleration);
                    if (magSq > kMaxObservedAcceleration * kMaxObservedAcceleration) {
                        acceleration = acceleration * (kMaxObservedAcceleration / std::sqrt(magSq));
                    }
                    i.seekerAcceleration = acceleration;
                } else {
                    i.seekerAcceleration = {0.f, 0.f, 0.f};
                }
                i.seekerTimer = i.seekerInterval;
                i.seekerElapsed = 0.f;
                i.seekerHasObservation = true;
            } else {
                i.seekerElapsed += step;
            }
            targetVelocity = i.seekerVelocity;
            observed = i.seekerPosition + targetVelocity * i.seekerElapsed;
        }

        const float speed = magnitude(i.velocity);
        const Vec3 relativePosition = observed - i.position;
        const float distance = magnitude(relativePosition);
        const float closing = distance > 0.001f ? -dot(targetVelocity, relativePosition) / distance : 0.f;
        const float lead = std::clamp(0.95f * distance / std::max(400.f, speed + closing), 0.f, 2.f);
        Vec3 aim = tracking ? (observed + targetVelocity * lead) : i.target;

        if (tracking && i.seekerHasObservation) {
            constexpr float observationScale = 100.f;
            const float displacement = magnitude(targetVelocity) * i.seekerInterval / observationScale;
            const float confidence = 1.f / (1.f + displacement * displacement);
            const float horizon = std::min(0.6f, lead + i.seekerElapsed);
            aim = aim + i.seekerAcceleration * (confidence * 0.5f * horizon * horizon);
        }
        if (tracking) {
            aim = aim + patriotApproachOffset(i.serial, i.targetOwner ^ i.targetShot, i.position, aim, seaFloorY);
            aim.y = std::max(seaFloorY + 2.0f, aim.y);
        }

        const Vec3 oldVelocity = i.velocity;
        if (tracking || i.targetOwner == 0u) {
            const float maxAngle = std::min(kMaxTurnRadiansPerStep,
                kMaxLateralG * kGravity / std::max(speed, 0.001f)) * step;
            i.velocity = turnToward(i.velocity, aim - i.position, maxAngle);
        }

        const Vec3 correction = i.velocity - oldVelocity;
        const float visibleCorrection = std::max(8.f, speed * 0.02f);
        i.diverting = dot(correction, correction) > visibleCorrection * visibleCorrection;
        if (i.diverting) {
            i.divertExhaust = correction * -1.f;
            ++i.divertSteps;
        }

        constexpr InterceptorProfile prof = interceptorProfile(true);
        if (!patriotMotorActive(i.age) && i.age >= 5.f) {
            const float decay = std::exp(-kPostBurnDragRate * step);
            i.velocity = i.velocity * decay + Vec3{0.f, -kGravity * step, 0.f};
            const float postSpeedSq = dot(i.velocity, i.velocity);
            if (postSpeedSq > 0.001f && postSpeedSq < kMinCoastSpeed * kMinCoastSpeed) {
                i.velocity = i.velocity * (kMinCoastSpeed / std::sqrt(postSpeedSq));
            }
        } else {
            const float baseAccel = i.age < 2.5f
                ? prof.boostAcceleration
                : ((i.age >= 4.f && i.age < 5.f) ? prof.sustainAcceleration : 0.f);
            const float acceleration = baseAccel * i.accelerationScale;
            const float maxSpeed = prof.maxSpeed * i.speedScale;
            const float nextSpeed = speed > maxSpeed
                ? std::max(maxSpeed, speed - kOverspeedBleed * step)
                : std::min(maxSpeed, speed + acceleration * step);
            if (dot(i.velocity, i.velocity) > 0.001f) {
                i.velocity = safeNormalize(i.velocity, {0.f, 1.f, 0.f}) * nextSpeed;
            }
        }

        const float currentSpeed = magnitude(i.velocity);
        if (!std::isfinite(i.sensorEnableAge) && currentSpeed >= kSensorEnableSpeed) {
            const float fraction = speed >= kSensorEnableSpeed
                ? 0.f
                : std::clamp((kSensorEnableSpeed - speed) / std::max(0.000001f, currentSpeed - speed), 0.f, 1.f);
            i.sensorEnableAge = i.age + fraction * step;
        }

        const Vec3 from = i.position;
        i.visualPreviousPosition = i.position;
        i.position = i.position + i.velocity * step;

        if (i.targetOwner == 0u && i.fuseAtAge < 0.f && currentSpeed >= kSensorEnableSpeed) {
            const Vec3 relative = from - i.target;
            const Vec3 movement = i.position - from;
            const float lengthSq = dot(movement, movement);
            const float first = std::clamp((i.sensorEnableAge - i.age) / step, 0.f, 1.f);
            const float along = lengthSq > 0.001f ? std::clamp(-dot(relative, movement) / lengthSq, first, 1.f) : first;
            const Vec3 closest = relative + movement * along;
            if (dot(closest, closest) <= i.blastRadius * i.blastRadius) {
                i.fuseAtAge = i.age + along * step + i.fuseDelay;
            }
        }

        i.age = std::min(i.duration, i.age + step);
        i.simulationDebt = remaining;

        if (tracking) {
            const float currentAge = std::max(0.f, targetAge - remaining);
            const Vec3 actualPos = targetPosFn(currentAge);
            const Vec3 actualVel = targetVelFn(currentAge);
            const Vec3 relTrue = actualPos - i.position;
            const float trueDist = magnitude(relTrue);
            if (std::isfinite(trueDist)) {
                i.minTargetRange = std::min(i.minTargetRange, trueDist);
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
                    i.missCoastTime = std::max(i.missCoastTime, step);
                    tracking = false;
                } else {
                    i.missCoastTime = 0.f;
                }
            }
        }
    }

    if (i.age >= i.duration) i.target = i.position;
}

/// Coast/untracked convenience overload.
inline void advancePatriot(PatriotState &i, float elapsed, float seaFloorY = 0.f)
{
    const auto zero = [](float) -> Vec3 { return {0.f, 0.f, 0.f}; };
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
    const float safeDur = std::max(0.01f, targetDuration);
    const auto posFn = [&](float age) -> Vec3 {
        const float u = std::clamp(age / safeDur, 0.f, 1.f);
        return position(targetType, targetStart, targetEnd, u, safeDur, targetVariation);
    };
    const auto velFn = [&](float age) -> Vec3 {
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
