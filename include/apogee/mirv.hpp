#pragma once

#include "profiles.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <vector>

namespace storm::ship::phonk::missile::mirv
{

inline constexpr float kDefaultSplitFraction = 0.54f;
inline constexpr float kDefaultStaggerSpanSec = 0.75f;
inline constexpr float kDefaultCiwsMuzzleSpeedMps = 1080.f;
inline constexpr float kDefaultGravityMps2 = 9.81f;
inline constexpr std::size_t kDefaultMirvCount = 6u;
inline constexpr std::size_t kMaxMirvCount = 16u;

[[nodiscard]] constexpr float hash01(uint32_t seed, uint32_t index, uint32_t salt) noexcept
{
    uint32_t x = seed ^ ((index + 1u) * 0x9e3779b9u) ^ (salt * 0x85ebca6bu);
    x ^= x >> 16;
    x *= 0x7feb352du;
    x ^= x >> 15;
    x *= 0x846ca68bu;
    x ^= x >> 16;
    return float(x & 0x00ffffffu) * (1.f / 16777215.f);
}

[[nodiscard]] inline Vec3 safeNormalizeVec3(Vec3 v, Vec3 fallback = {0.f, 0.f, 1.f}) noexcept
{
    if (!isFiniteVec3(v)) return fallback;
    const float lenSq = v.x * v.x + v.y * v.y + v.z * v.z;
    if (!std::isfinite(lenSq) || lenSq <= 1.e-10f) return fallback;
    const float invLen = 1.f / std::sqrt(lenSq);
    return {v.x * invLen, v.y * invLen, v.z * invLen};
}

/// Independent post-apogee hypersonic MIRV reentry vehicle trajectory plan.
struct MirvWarheadPlan
{
    uint32_t index = 0u;
    uint32_t seed = 0u;
    float splitTimeSec = 0.f;
    float impactTimeSec = 0.f;
    float flightDurationSec = 0.f;
    float staggerDelaySec = 0.f;
    Vec3 splitPos{0.f, 0.f, 0.f};
    Vec3 initialVel{0.f, 0.f, 0.f};
    Vec3 separationImpulse{0.f, 0.f, 0.f};
    Vec3 targetPos{0.f, 0.f, 0.f};
    Vec3 impactVel{0.f, 0.f, 0.f};
    float impactSpeedMps = 0.f;
    float plungeAngleRad = 0.f;
    float effectiveGravity = kDefaultGravityMps2;
    float horizDrag = 0.08f;
    float vertDrag = 0.06f;

    /// Evaluates the exact Newtonian steep-plunge 3D position at elapsed mission time `flightTimeSec`.
    [[nodiscard]] inline Vec3 positionAt(float flightTimeSec) const noexcept
    {
        if (!std::isfinite(flightTimeSec) || flightTimeSec <= splitTimeSec) {
            return splitPos;
        }
        if (flightTimeSec >= impactTimeSec || !std::isfinite(flightDurationSec) || flightDurationSec <= 1.e-5f) {
            return targetPos;
        }
        const double tau = double(flightTimeSec - splitTimeSec);
        const double span = double(flightDurationSec);
        const double u = std::clamp(tau / span, 0.0, 1.0);
        const double u3 = u * u * u;
        const double u5 = u3 * u * u;
        const double cdH = std::isfinite(horizDrag) ? double(horizDrag) : 0.0;
        const double cdY = std::isfinite(vertDrag) ? double(vertDrag) : 0.0;
        const double grav = std::isfinite(effectiveGravity) ? double(effectiveGravity) : double(kDefaultGravityMps2);
        const double horizFactor = tau * (1.0 - 0.25 * cdH * u3);
        const double px = double(splitPos.x) + double(initialVel.x) * horizFactor;
        const double pz = double(splitPos.z) + double(initialVel.z) * horizFactor;
        const double py = double(splitPos.y) + double(initialVel.y) * tau -
                          0.5 * grav * tau * tau + cdY * grav * span * span * (u5 / 20.0);
        return {float(px), float(py), float(pz)};
    }

    /// Evaluates the exact analytical 3D velocity (d/dt of positionAt) at elapsed mission time `flightTimeSec`.
    [[nodiscard]] inline Vec3 velocityAt(float flightTimeSec) const noexcept
    {
        if (!std::isfinite(flightTimeSec) || flightTimeSec <= splitTimeSec) {
            return initialVel;
        }
        if (flightTimeSec >= impactTimeSec || !std::isfinite(flightDurationSec) || flightDurationSec <= 1.e-5f) {
            return impactVel;
        }
        const double tau = double(flightTimeSec - splitTimeSec);
        const double span = double(flightDurationSec);
        const double u = std::clamp(tau / span, 0.0, 1.0);
        const double u3 = u * u * u;
        const double u4 = u3 * u;
        const double cdH = std::isfinite(horizDrag) ? double(horizDrag) : 0.0;
        const double cdY = std::isfinite(vertDrag) ? double(vertDrag) : 0.0;
        const double grav = std::isfinite(effectiveGravity) ? double(effectiveGravity) : double(kDefaultGravityMps2);
        const double horizVelFactor = 1.0 - cdH * u3;
        const double vx = double(initialVel.x) * horizVelFactor;
        const double vz = double(initialVel.z) * horizVelFactor;
        const double vy = double(initialVel.y) - grav * tau + 0.25 * cdY * grav * span * u4;
        return {float(vx), float(vy), float(vz)};
    }
};

[[nodiscard]] inline Vec3 sampleMirvWarheadPosition(const MirvWarheadPlan &plan, float flightTimeSec) noexcept
{
    return plan.positionAt(flightTimeSec);
}

[[nodiscard]] inline Vec3 sampleMirvWarheadVelocity(const MirvWarheadPlan &plan, float flightTimeSec) noexcept
{
    return plan.velocityAt(flightTimeSec);
}

/// Computes an Oreshnik post-apogee MIRV dispersal salvo (default 6 RVs) with deterministic
/// elliptical target footprint (~180-340 m at tactical range), staggered cascading volley timing (~0.75 s),
/// and exact Newtonian steep-plunge reentry trajectories matching `demo/mirv_ciws_system.js`.
[[nodiscard]] inline std::vector<MirvWarheadPlan> buildOreshnikMirvSalvo(
    Vec3 start,
    Vec3 target,
    float dur,
    FlightVariation variation = {},
    uint32_t seed = 0x51a7f3c9u,
    std::size_t count = kDefaultMirvCount)
{
    std::vector<MirvWarheadPlan> salvo;
    if (!isFiniteVec3(start) || !isFiniteVec3(target) || count == 0u) {
        return salvo;
    }

    const std::size_t rvCount = std::min(count, kMaxMirvCount);
    const float busDur = (std::isfinite(dur) && dur > 0.05f)
        ? dur
        : duration(Type::Oreshnik, start, target, variation);
    if (!std::isfinite(busDur) || busDur <= 0.05f) {
        return salvo;
    }

    const Vec3 delta = target - start;
    const float horizDist = std::hypot(delta.x, delta.z);
    const Vec3 fwd = horizDist > 1.e-3f
        ? Vec3{delta.x / horizDist, 0.f, delta.z / horizDist}
        : Vec3{0.f, 0.f, 1.f};
    const Vec3 right{-fwd.z, 0.f, fwd.x};

    // Sample the Oreshnik bus state at post-MECO / near-apogee separation (tSplit = 0.54 * busDur)
    constexpr float kSplitFrac = kDefaultSplitFraction;
    const float splitTimeSec = kSplitFrac * busDur;
    const Vec3 busSplitPos = position(Type::Oreshnik, start, target, kSplitFrac, busDur, variation);
    constexpr float kDiffFrac = 0.002f;
    const Vec3 pPrev = position(Type::Oreshnik, start, target, kSplitFrac - kDiffFrac, busDur, variation);
    const Vec3 pNext = position(Type::Oreshnik, start, target, kSplitFrac + kDiffFrac, busDur, variation);
    const Vec3 busSplitVel = (pNext - pPrev) * (1.f / std::max(1.e-5f, 2.f * kDiffFrac * busDur));

    const auto busPlan = oreshnikBallisticPlan(start.y, target.y, horizDist, variation);
    const double busGravity = std::max(double(kDefaultGravityMps2), busPlan.gEff);

    // Lethal elliptical footprint (~180-340 m diameter at tactical range, scaled smoothly for short range)
    constexpr float kTwoPi = 6.28318530717958647692f;
    const float rangeFactor = std::clamp(horizDist / 1600.f, 0.25f, 1.0f);
    const float semiMajor = 155.f * rangeFactor;
    const float semiMinor = 115.f * rangeFactor;
    const float phaseOffset = kTwoPi * hash01(seed, 0u, 0x71c3a501u);
    const float staggerSpan = (rvCount > 1u) ? std::min(kDefaultStaggerSpanSec, 0.22f * busDur) : 0.f;

    constexpr double cdH = 0.08;
    constexpr double cdY = 0.06;

    salvo.reserve(rvCount);
    for (std::size_t i = 0u; i < rvCount; ++i) {
        const uint32_t idx = static_cast<uint32_t>(i);
        const uint32_t rvSeed = seed ^ ((idx + 1u) * 0x9e3779b9u);

        Vec3 rvTarget = target;
        float staggerSec = 0.f;
        if (rvCount > 1u) {
            const float denom = float(rvCount - 1u);
            const float baseAngle = kTwoPi * (float(i) / float(rvCount)) + phaseOffset;
            const float jitterScale = 0.34f / std::max(1.f, float(rvCount) / 6.f);
            const float angle = baseAngle + (hash01(seed, idx, 0x11u) - 0.5f) * jitterScale;
            const float radialFrac = 0.62f + 0.36f * hash01(seed, idx, 0x23u);
            const float along = std::cos(angle) * semiMajor * radialFrac;
            const float crossOff = std::sin(angle) * semiMinor * radialFrac;
            rvTarget = {
                target.x + fwd.x * along + right.x * crossOff,
                target.y,
                target.z + fwd.z * along + right.z * crossOff
            };

            const float baseStagger = staggerSpan * (float(i) / denom);
            const float staggerJitter = (i == 0u || i + 1u == rvCount)
                ? 0.f
                : (hash01(seed, idx, 0x37u) - 0.5f) * (0.18f * staggerSpan / denom);
            staggerSec = std::clamp(baseStagger + staggerJitter, 0.f, staggerSpan);
        }

        const float impactTimeSec = busDur + staggerSec;
        const double flightSpan = std::max(0.10, double(impactTimeSec - splitTimeSec));

        // Exact Newtonian horizontal velocity with smooth lower-atmosphere reentry drag
        const double hScale = flightSpan * (1.0 - 0.25 * cdH);
        const double vx0 = double(rvTarget.x - busSplitPos.x) / hScale;
        const double vz0 = double(rvTarget.z - busSplitPos.z) / hScale;

        // C1-continuous vertical launch velocity + deterministic pyro separation kick, solving exact plunge gravity
        const double pitchKick = (rvCount > 1u) ? (double(hash01(seed, idx, 0x4bu)) - 0.5) * 16.0 : 0.0;
        double vy0 = double(busSplitVel.y) + pitchKick;
        const double gravDenom = flightSpan * flightSpan * (0.5 - cdY / 20.0);
        double gravRv = (double(busSplitPos.y) - double(rvTarget.y) + vy0 * flightSpan) / gravDenom;
        if (!std::isfinite(gravRv) || gravRv < double(kDefaultGravityMps2)) {
            gravRv = busGravity;
            vy0 = (double(rvTarget.y) - double(busSplitPos.y) + gravRv * gravDenom) / flightSpan;
        }

        const Vec3 initVel{float(vx0), float(vy0), float(vz0)};
        const Vec3 sepImpulse = initVel - busSplitVel;
        const Vec3 impVel{
            float(vx0 * (1.0 - cdH)),
            float(vy0 - gravRv * flightSpan * (1.0 - 0.25 * cdY)),
            float(vz0 * (1.0 - cdH))
        };
        const float impSpeed = magnitude(impVel);
        const float impHoriz = std::hypot(impVel.x, impVel.z);
        const float plungeAngle = std::atan2(std::max(0.f, -impVel.y), std::max(1.e-4f, impHoriz));

        MirvWarheadPlan plan{};
        plan.index = idx;
        plan.seed = rvSeed;
        plan.splitTimeSec = splitTimeSec;
        plan.impactTimeSec = splitTimeSec + float(flightSpan);
        plan.flightDurationSec = float(flightSpan);
        plan.staggerDelaySec = staggerSec;
        plan.splitPos = busSplitPos;
        plan.initialVel = initVel;
        plan.separationImpulse = sepImpulse;
        plan.targetPos = rvTarget;
        plan.impactVel = impVel;
        plan.impactSpeedMps = impSpeed;
        plan.plungeAngleRad = plungeAngle;
        plan.effectiveGravity = float(gravRv);
        plan.horizDrag = float(cdH);
        plan.vertDrag = float(cdY);
        salvo.push_back(plan);
    }

    return salvo;
}

/// Exact 3D ballistic lead solution for a 30 mm CIWS / Pantsir point-defense rotary gun.
struct CiwsLeadSolution
{
    bool valid = false;
    float interceptTimeSec = 0.f;
    Vec3 aimDirection{0.f, 0.f, 1.f};
    Vec3 predictedImpactPoint{0.f, 0.f, 0.f};
    float leadDistanceM = 0.f;
    float dropCompensationM = 0.f;
    float slantRangeM = 0.f;
};

namespace detail
{

[[nodiscard]] inline std::size_t solveRealCubic(double a3, double a2, double a1, double a0,
                                                std::array<double, 3> &roots) noexcept
{
    if (!std::isfinite(a3) || std::fabs(a3) < 1.e-15) {
        return 0u;
    }
    const double A = a2 / a3;
    const double B = a1 / a3;
    const double C = a0 / a3;
    const double A3 = A / 3.0;
    const double p = B - A * A3;
    const double q = (2.0 * A * A * A) / 27.0 - (A * B) / 3.0 + C;
    const double halfQ = 0.5 * q;
    const double thirdP = p / 3.0;
    const double disc = halfQ * halfQ + thirdP * thirdP * thirdP;

    std::size_t count = 0u;
    if (disc > 1.e-18) {
        const double sqrtD = std::sqrt(disc);
        const double u = std::cbrt(-halfQ + sqrtD);
        const double v = std::cbrt(-halfQ - sqrtD);
        roots[count++] = (u + v) - A3;
    } else if (p < -1.e-18) {
        constexpr double kTwoPiThirds = 2.09439510239319549231;
        const double radius = 2.0 * std::sqrt(-thirdP);
        const double denom = std::sqrt(std::max(1.e-30, -(thirdP * thirdP * thirdP)));
        const double cosArg = std::clamp(-halfQ / denom, -1.0, 1.0);
        const double phi = std::acos(cosArg) / 3.0;
        roots[count++] = radius * std::cos(phi) - A3;
        roots[count++] = radius * std::cos(phi - kTwoPiThirds) - A3;
        roots[count++] = radius * std::cos(phi - 2.0 * kTwoPiThirds) - A3;
    } else {
        roots[count++] = -std::cbrt(q) - A3;
    }

    // Two guarded Newton polish iterations remove depressed-cubic cancellation drift
    for (std::size_t k = 0u; k < count; ++k) {
        double r = roots[k];
        for (int it = 0; it < 2; ++it) {
            const double f = ((r + A) * r + B) * r + C;
            const double df = (3.0 * r + 2.0 * A) * r + B;
            if (std::isfinite(df) && std::fabs(df) > 1.e-12) {
                const double next = r - f / df;
                if (std::isfinite(next)) r = next;
            }
        }
        roots[k] = r;
    }

    std::sort(roots.begin(), roots.begin() + static_cast<std::ptrdiff_t>(count));
    return count;
}

} // namespace detail

/// Solves exact 3D ballistic lead intercept for a projectile with muzzle speed `muzzleSpeedMps`
/// under downward gravity `-gravity * Y`, returning the earliest positive intercept time,
/// unit aim direction, and predicted 3D intercept point. 100% NaN/Inf safe.
[[nodiscard]] inline CiwsLeadSolution solveCiwsBallisticLead(
    Vec3 gunPos,
    Vec3 targetPos,
    Vec3 targetVel,
    float muzzleSpeedMps = kDefaultCiwsMuzzleSpeedMps,
    float gravity = kDefaultGravityMps2) noexcept
{
    CiwsLeadSolution out{};
    if (!isFiniteVec3(gunPos) || !isFiniteVec3(targetPos) || !isFiniteVec3(targetVel) ||
        !std::isfinite(muzzleSpeedMps) || !(muzzleSpeedMps > 1.e-3f) ||
        !std::isfinite(gravity) || gravity < 0.f) {
        return out;
    }

    const Vec3 rel = targetPos - gunPos;
    const double rx = double(rel.x);
    const double ry = double(rel.y);
    const double rz = double(rel.z);
    const double vx = double(targetVel.x);
    const double vy = double(targetVel.y);
    const double vz = double(targetVel.z);
    const double spd = double(muzzleSpeedMps);
    const double grav = double(gravity);

    const double distSq = rx * rx + ry * ry + rz * rz;
    if (!std::isfinite(distSq)) {
        return out;
    }

    out.predictedImpactPoint = targetPos;
    out.aimDirection = safeNormalizeVec3(rel, {0.f, 0.f, 1.f});

    // Degenerate zero-range: immediate point-blank intercept
    if (distSq <= 1.e-10) {
        out.valid = true;
        out.interceptTimeSec = 0.f;
        out.aimDirection = safeNormalizeVec3(targetVel, {0.f, 0.f, 1.f});
        out.predictedImpactPoint = targetPos;
        out.leadDistanceM = 0.f;
        out.dropCompensationM = 0.f;
        out.slantRangeM = 0.f;
        return out;
    }

    // Quartic intercept equation:
    //   |r + v*t + (0, 0.5*g*t^2, 0)|^2 - s^2 * t^2 = 0
    //   c4*t^4 + c3*t^3 + c2*t^2 + c1*t + c0 = 0
    const double c4 = 0.25 * grav * grav;
    const double c3 = grav * vy;
    const double c2 = (vx * vx + vy * vy + vz * vz) + grav * ry - spd * spd;
    const double c1 = 2.0 * (rx * vx + ry * vy + rz * vz);
    const double c0 = distSq;

    double bestT = -1.0;

    if (c4 <= 1.e-14) {
        // Zero-gravity exact quadratic: c2*t^2 + c1*t + c0 = 0
        if (std::fabs(c2) <= 1.e-12) {
            if (c1 < -1.e-12) {
                bestT = -c0 / c1;
            }
        } else {
            const double disc = c1 * c1 - 4.0 * c2 * c0;
            if (disc >= 0.0) {
                const double sqrtD = std::sqrt(disc);
                const double t1 = (-c1 - sqrtD) / (2.0 * c2);
                const double t2 = (-c1 + sqrtD) / (2.0 * c2);
                if (t1 > 0.0 && t2 > 0.0) {
                    bestT = std::min(t1, t2);
                } else if (t1 > 0.0) {
                    bestT = t1;
                } else if (t2 > 0.0) {
                    bestT = t2;
                }
            }
        }
    } else {
        // Exact quartic via critical points of f'(t) = 4*c4*t^3 + 3*c3*t^2 + 2*c2*t + c1 = 0.
        // Because f(0) = c0 > 0 and f(+inf) = +inf, the smallest positive real root MUST lie
        // on the first interval [tLeft, tCrit] where f(tCrit) <= 0.
        const auto evalF = [&](double t) noexcept -> double {
            return (((c4 * t + c3) * t + c2) * t + c1) * t + c0;
        };
        const auto evalDF = [&](double t) noexcept -> double {
            return ((4.0 * c4 * t + 3.0 * c3) * t + 2.0 * c2) * t + c1;
        };

        std::array<double, 3> critRoots{};
        const std::size_t nCrit = detail::solveRealCubic(4.0 * c4, 3.0 * c3, 2.0 * c2, c1, critRoots);

        double tLeft = 0.0;
        double fLeft = c0;
        for (std::size_t k = 0u; k < nCrit; ++k) {
            const double tRight = critRoots[k];
            if (!std::isfinite(tRight) || tRight <= tLeft) continue;
            const double fRight = evalF(tRight);
            if (!std::isfinite(fRight)) continue;

            if (fRight <= 0.0) {
                // Safeguarded Newton-bisection on strictly decreasing bracket [tLeft, tRight]
                double lo = tLeft;
                double hi = tRight;
                double t = 0.5 * (lo + hi);
                for (int it = 0; it < 48; ++it) {
                    const double ft = evalF(t);
                    if (std::fabs(ft) <= 1.e-12 * std::max(1.0, c0)) break;
                    if (ft > 0.0) {
                        lo = t;
                    } else {
                        hi = t;
                    }
                    const double dft = evalDF(t);
                    const double cand = (std::isfinite(dft) && std::fabs(dft) > 1.e-12) ? (t - ft / dft) : -1.0;
                    t = (cand > lo && cand < hi) ? cand : 0.5 * (lo + hi);
                }
                bestT = t;
                break;
            }
            // Near-tangent grazing root right at the local minimum
            if (fRight > 0.0 && fRight <= 1.e-6 * std::max(1.0, c0)) {
                bestT = tRight;
                break;
            }
            if (fRight > 0.0) {
                tLeft = tRight;
                fLeft = fRight;
                (void)fLeft;
            }
        }
    }

    if (!std::isfinite(bestT) || !(bestT > 0.0)) {
        return out;
    }

    const double impX = double(targetPos.x) + vx * bestT;
    const double impY = double(targetPos.y) + vy * bestT;
    const double impZ = double(targetPos.z) + vz * bestT;

    const double dropM = 0.5 * grav * bestT * bestT;
    const double aimX = rx + vx * bestT;
    const double aimY = ry + vy * bestT + dropM;
    const double aimZ = rz + vz * bestT;
    const double aimLen = std::sqrt(aimX * aimX + aimY * aimY + aimZ * aimZ);

    if (!std::isfinite(aimLen) || aimLen <= 1.e-6) {
        return out;
    }

    const Vec3 predImpact{float(impX), float(impY), float(impZ)};
    const Vec3 aimDir{float(aimX / aimLen), float(aimY / aimLen), float(aimZ / aimLen)};

    // Final ballistic consistency check (guards grazing false positives)
    const double bulletX = double(gunPos.x) + double(aimDir.x) * spd * bestT;
    const double bulletY = double(gunPos.y) + double(aimDir.y) * spd * bestT - dropM;
    const double bulletZ = double(gunPos.z) + double(aimDir.z) * spd * bestT;
    const double errM = std::sqrt(
        (bulletX - impX) * (bulletX - impX) +
        (bulletY - impY) * (bulletY - impY) +
        (bulletZ - impZ) * (bulletZ - impZ));
    if (!std::isfinite(errM) || errM > 0.5) {
        return out;
    }

    out.valid = true;
    out.interceptTimeSec = float(bestT);
    out.aimDirection = aimDir;
    out.predictedImpactPoint = predImpact;
    out.leadDistanceM = magnitude(predImpact - targetPos);
    out.dropCompensationM = float(dropM);
    out.slantRangeM = magnitude(predImpact - gunPos);
    return out;
}

} // namespace storm::ship::phonk::missile::mirv

namespace apogee
{
using storm::ship::phonk::missile::mirv::CiwsLeadSolution;
using storm::ship::phonk::missile::mirv::MirvWarheadPlan;
using storm::ship::phonk::missile::mirv::buildOreshnikMirvSalvo;
using storm::ship::phonk::missile::mirv::sampleMirvWarheadPosition;
using storm::ship::phonk::missile::mirv::sampleMirvWarheadVelocity;
using storm::ship::phonk::missile::mirv::solveCiwsBallisticLead;
} // namespace apogee
