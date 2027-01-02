#pragma once

#include "profiles.hpp"
#include <algorithm>
#include <cmath>
#include <limits>

namespace apogee::guidance
{
[[nodiscard]] constexpr float dot(Vec3 a, Vec3 b) noexcept { return a.x * b.x + a.y * b.y + a.z * b.z; }
[[nodiscard]] constexpr Vec3 cross(Vec3 a, Vec3 b) noexcept
{
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}

[[nodiscard]] inline Vec3 turnToward(Vec3 velocity, Vec3 aim, float maxAngle) noexcept
{
    if (!std::isfinite(velocity.x) || !std::isfinite(velocity.y) || !std::isfinite(velocity.z)) {
        return {0.f, 0.f, 0.f};
    }
    if (!std::isfinite(aim.x) || !std::isfinite(aim.y) || !std::isfinite(aim.z)) {
        return velocity;
    }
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

[[nodiscard]] constexpr InterceptorProfile interceptorProfile(bool patriot) noexcept
{
    return patriot ? InterceptorProfile{1750.f, 95.f, 1050.f, 250.f, 2050.f}
                   : InterceptorProfile{1250.f, 0.f, 0.f, 0.f, 1250.f};
}

[[nodiscard]] constexpr bool patriotMotorActive(float age) noexcept
{
    constexpr float maxFloat = std::numeric_limits<float>::max();
    if (!(age >= -maxFloat && age <= maxFloat) || age < 0.f) return false;
    return age < 2.5f || (age >= 4.f && age < 5.f);
}

[[nodiscard]] inline float interceptorAimSpread(float detectionRange,
                                                float flight,
                                                float planningSpeed,
                                                float targetSpeed = 0.f) noexcept
{
    const float safeRange = std::isfinite(detectionRange) ? std::max(0.f, detectionRange) : 0.f;
    const float safeFlight = std::isfinite(flight) ? std::max(0.f, flight) : 0.f;
    const float safePlan = std::isfinite(planningSpeed) ? std::max(1.f, planningSpeed) : 1.f;
    const float safeTargetSpeed = std::isfinite(targetSpeed) ? std::max(0.f, targetSpeed) : 0.f;
    const float vNorm = safeTargetSpeed * .001f;
    const float speedPenalty = 1.f + .22f * vNorm + .26f * vNorm * vNorm;
    const float base = 11.f + std::min(16.f, safeRange * .0014f + safeFlight * .12f);
    const float extraSeconds = std::max(0.f, safeRange / safePlan - 1.f);
    return base * (1.f + .12f * extraSeconds) * speedPenalty;
}

[[nodiscard]] inline float interceptorTimingUncertainty(float flight) noexcept
{
    const float safeFlight = std::isfinite(flight) ? std::max(0.f, flight) : 0.f;
    return .020f + std::min(.020f, safeFlight * .0006f);
}
}
