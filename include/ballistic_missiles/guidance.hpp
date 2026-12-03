#pragma once

#include "profiles.hpp"
#include <algorithm>
#include <cmath>

namespace ballistic_missiles::guidance
{
inline float dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(Vec3 a, Vec3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }

inline Vec3 turnToward(Vec3 velocity, Vec3 aim, float maxAngle)
{
    const float speed = magnitude(velocity), aimLength = magnitude(aim);
    if (!std::isfinite(speed) || !std::isfinite(aimLength) || speed < .001f || aimLength < .001f ||
        !std::isfinite(maxAngle) || maxAngle <= 0.f) return velocity;
    const Vec3 direction = velocity * (1.f / speed), desired = aim * (1.f / aimLength);
    const float cosine = std::clamp(dot(direction, desired), -1.f, 1.f);
    const float angle = std::acos(cosine);
    if (angle <= maxAngle) return desired * speed;
    Vec3 tangent = desired - direction * cosine;
    if (dot(tangent, tangent) < 1.e-8f) {
        tangent = cross(direction, {0.f, 1.f, 0.f});
        if (dot(tangent, tangent) < 1.e-8f) tangent = cross(direction, {1.f, 0.f, 0.f});
    }
    const float tLen = magnitude(tangent);
    if (tLen > 1.e-6f) tangent = tangent * (1.f / tLen);
    return (direction * std::cos(maxAngle) + tangent * std::sin(maxAngle)) * speed;
}

struct InterceptorProfile { float planningSpeed, initialSpeed, boostAcceleration, sustainAcceleration, maxSpeed; };

constexpr InterceptorProfile interceptorProfile(bool patriot)
{
    return patriot ? InterceptorProfile{1750.f, 95.f, 1050.f, 250.f, 2050.f}
                   : InterceptorProfile{1250.f, 0.f, 0.f, 0.f, 1250.f};
}

inline bool patriotMotorActive(float age) { return age < 2.5f || (age >= 4.f && age < 5.f); }

inline float interceptorAimSpread(float detectionRange, float flight, float planningSpeed, float targetSpeed = 0.f)
{
    const float vNorm = targetSpeed * .001f;
    const float speedPenalty = 1.f + .22f * vNorm + .26f * vNorm * vNorm;
    const float base = 11.f + std::min(16.f, std::max(0.f, detectionRange) * .0014f + std::max(0.f, flight) * .12f);
    const float extraSeconds = std::max(0.f, detectionRange / std::max(1.f, planningSpeed) - 1.f);
    return base * (1.f + .12f * extraSeconds) * speedPenalty;
}

inline float interceptorTimingUncertainty(float flight)
{
    return .020f + std::min(.020f, std::max(0.f, flight) * .0006f);
}
}
