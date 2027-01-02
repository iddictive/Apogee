#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>

// Arcade-scale flight and geometry for the Phonk ship. These profiles are
// deliberately independent of warhead and impact handling.
namespace storm::ship::phonk::missile
{
enum class Type : uint32_t { Kinzhal = 0, Kalibr = 1, Shtorm = 2, Oreshnik = 4, Patriot = 5, Pantsir = 6, Zircon = 7 };
[[nodiscard]] constexpr bool isAirDefense(Type type) noexcept { return type == Type::Patriot || type == Type::Pantsir; }

struct Vec3 { float x, y, z; };
[[nodiscard]] constexpr Vec3 operator+(Vec3 a, Vec3 b) noexcept { return {a.x+b.x, a.y+b.y, a.z+b.z}; }
[[nodiscard]] constexpr Vec3 operator-(Vec3 a, Vec3 b) noexcept { return {a.x-b.x, a.y-b.y, a.z-b.z}; }
[[nodiscard]] constexpr Vec3 operator*(Vec3 a, float s) noexcept { return {a.x*s, a.y*s, a.z*s}; }
[[nodiscard]] inline bool isFiniteVec3(Vec3 v) noexcept { return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z); }
[[nodiscard]] inline float magnitude(Vec3 v) noexcept { return std::sqrt(v.x*v.x + v.y*v.y + v.z*v.z); }

inline void guide(Vec3 desiredPoint, float dt, float speed, Vec3 &target, Vec3 &velocity, float acceleration = 1800.f) noexcept
{
    if (!isFiniteVec3(desiredPoint) || !isFiniteVec3(target) || !isFiniteVec3(velocity) ||
        !std::isfinite(dt) || dt <= 0.f || !std::isfinite(speed) || speed <= 0.f) return;
    const auto correction = desiredPoint - target;
    const float length = magnitude(correction);
    if (!std::isfinite(length)) return;
    if (!std::isfinite(acceleration) || acceleration <= 0.f) return;
    // Brake before reaching the aim point; snapping the retained velocity to
    // zero at arrival produces an instantaneous turn in the flight path.
    const float desiredSpeed = std::min({speed, std::sqrt(2.f * acceleration * length) * .8f, length / .2f});
    const auto desired = length > .00001f ? correction * (desiredSpeed / length) : Vec3{0.f,0.f,0.f};
    const auto change = desired - velocity;
    const float changeLength = magnitude(change);
    if (std::isfinite(changeLength) && changeLength > .001f)
        velocity = velocity + change * (std::min(changeLength, acceleration * dt) / changeLength);
    target = target + velocity * dt;
}

struct Profile { float speed, minDuration, maxAltitude, altitudeFraction; };
[[nodiscard]] inline float blastPower(float distance, float radius) noexcept
{
    if (!std::isfinite(distance) || !std::isfinite(radius) || radius <= 0.f || distance >= radius) return 0.f;
    const float remaining = 1.f - std::max(0.f, distance) / radius;
    return remaining * remaining;
}
[[nodiscard]] constexpr Profile profile(Type type) noexcept
{
    // Gameplay values, not real-world performance specifications.
    return type == Type::Oreshnik ? Profile{3800.f, 1.2f, 9000.f, .75f}
         : type == Type::Shtorm ? Profile{640.f, .5f, 1600.f, .25f}
         : type == Type::Kalibr ? Profile{1300.f, 2.f, 42.f, .035f}
         : type == Type::Patriot ? Profile{1800.f, .2f, 350.f, .08f}
         : type == Type::Pantsir ? Profile{1450.f, .15f, 240.f, .05f}
         : type == Type::Zircon ? Profile{2300.f, .25f, 24.f, .01f}
                                 : Profile{1800.f, .35f, 650.f, .16f};
}
// Integral of a smooth velocity ramp, in seconds at cruise speed. The ramp
// reaches cruise without easing back down at the target.
[[nodiscard]] inline float travelTime(float seconds, float ramp, float initial) noexcept
{
    if (!std::isfinite(seconds) || !std::isfinite(ramp) || !std::isfinite(initial) || seconds <= 0.f) return 0.f;
    if (ramp <= 1e-6f) return seconds;
    if (seconds >= ramp) return seconds - (1.f-initial)*ramp*.5f;
    const float u = std::max(0.f, seconds) / ramp;
    return ramp * (initial*u + (1.f-initial)*(u*u*u - .5f*u*u*u*u));
}
[[nodiscard]] constexpr float rampTime(Type type) noexcept { return type == Type::Oreshnik ? 11.5f : type == Type::Shtorm ? 3.5f : type == Type::Kalibr ? 27.1f : type == Type::Patriot ? 2.2f : type == Type::Pantsir ? .75f : type == Type::Zircon ? 3.35f : 2.7f; }
[[nodiscard]] constexpr float initialSpeed(Type type) noexcept { return type == Type::Oreshnik ? .02f : type == Type::Shtorm ? .05f : type == Type::Kalibr ? 0.f : type == Type::Patriot ? .05f : type == Type::Zircon ? .015f : .1f; }
// A heavy carrier clears the deck before entering its normal acceleration ramp.
// The time warp joins the powered phase with matching position and speed.
[[nodiscard]] inline float oreshnikPoweredTime(float seconds) noexcept
{
    if (!std::isfinite(seconds)) return 0.f;
    seconds = std::max(0.f, seconds);
    // Start with a small forward velocity and join the normal clock with the
    // same speed at two seconds, avoiding a stationary first frame.
    return seconds < 2.f ? seconds * (.2f + .2f * seconds) : seconds - .8f;
}
// One stable value per shot; callers choose the random values and retain them.
// startScale applies to absolute start speed, not its fraction of cruise speed.
struct FlightVariation { float speedScale = 1.f, rampScale = 1.f, startScale = 1.f, configuredSpeed = 1.f, configuredAcceleration = 1.f, arcScale = 1.f; unsigned arcPattern = 0; uint32_t approachSeed = 0; bool cluster = false; };
[[nodiscard]] inline float flightScale(float scale) noexcept { return std::isfinite(scale) ? std::clamp(scale, .92f, 1.08f) : 1.f; }
[[nodiscard]] inline float settingScale(float scale) noexcept { return std::isfinite(scale) ? std::clamp(scale, .25f, 4.f) : 1.f; }
[[nodiscard]] constexpr float trajectorySpeedLimit(Type type) noexcept { return type == Type::Shtorm ? 1120.f : type == Type::Kinzhal ? 5000.f : type == Type::Zircon ? 3600.f : type == Type::Patriot ? 2200.f : type == Type::Pantsir ? 1800.f : profile(type).speed; }
[[nodiscard]] inline float variedCruise(Type type, FlightVariation v) noexcept { return profile(type).speed * flightScale(v.speedScale) * settingScale(v.configuredSpeed); }
[[nodiscard]] inline float variedRamp(Type type, FlightVariation v) noexcept { return rampTime(type) * flightScale(v.rampScale) * settingScale(v.configuredSpeed) / settingScale(v.configuredAcceleration); }
[[nodiscard]] inline float variedInitial(Type type, FlightVariation v) noexcept
{
    return initialSpeed(type) * flightScale(v.startScale) / (flightScale(v.speedScale) * settingScale(v.configuredSpeed));
}
inline constexpr float kalibrEjectTime = .14f;
inline constexpr float kalibrTurnTime = 1.24f;
inline constexpr float kalibrCoastTime = .34f;
inline constexpr float kalibrEjectHeight = 20.f;
inline constexpr float kalibrPivotTime = kalibrTurnTime - kalibrCoastTime;
inline constexpr float kalibrStarterLead = 0.f;
inline constexpr float kalibrGravity = 34.f;
inline constexpr float kalibrStarterAcceleration = 26.f;
[[nodiscard]] inline float kalibrSample(float value, float low, float high) noexcept
{
    if (!std::isfinite(value) || !std::isfinite(low) || !std::isfinite(high) || std::abs(high - low) < 1e-6f) return .5f;
    return std::clamp((value-low)/(high-low), 0.f, 1.f);
}
// The three existing per-shot samples also own the launch timing; every
// consumer derives its phase boundaries from the same retained variation.
[[nodiscard]] inline float kalibrEjectionDuration(FlightVariation v) noexcept { return kalibrEjectTime * (.90f + .20f * kalibrSample(v.startScale, .96f, 1.04f)); }
[[nodiscard]] inline float kalibrCoastDuration(FlightVariation v) noexcept { return kalibrCoastTime * (.88f + .24f * kalibrSample(v.speedScale, .97f, 1.03f)); }
[[nodiscard]] inline float kalibrPivotDuration(FlightVariation v) noexcept { return kalibrPivotTime * (.80f + .40f * kalibrSample(v.rampScale, .98f, 1.02f)); }
[[nodiscard]] inline float kalibrPivotStart(FlightVariation v) noexcept { return kalibrEjectionDuration(v) + kalibrCoastDuration(v); }
[[nodiscard]] inline float kalibrLaunchDuration(FlightVariation v) noexcept { return kalibrPivotStart(v) + kalibrPivotDuration(v); }
// Fictional game units: near-original acceleration with a finite speed cap.
inline constexpr float kalibrAcceleration = 48.f;
[[nodiscard]] inline float variedKalibrAcceleration(FlightVariation v) noexcept
{
    return kalibrAcceleration * flightScale(v.speedScale) / flightScale(v.rampScale) * settingScale(v.configuredSpeed) * settingScale(v.configuredAcceleration);
}
// Monotonic boost + sustain motor curve up to cruise cap; duration() and
// trajectoryProgress() share the exact same distance function.
[[nodiscard]] inline float kalibrBaseDistance(float seconds, FlightVariation v) noexcept
{
    if (!std::isfinite(seconds)) return 0.f;
    const float time = std::max(0.f, seconds);
    const float acceleration = variedKalibrAcceleration(v), cap = variedCruise(Type::Kalibr, v);
    if (acceleration <= 1e-6f) return 0.f;
    const float ramp = cap / acceleration;
    return time < ramp ? .5f * acceleration * time * time : cap * (time - .5f * ramp);
}
struct KalibrMotor { float a, c, dvBoost, tau, tCap, dCap; };
[[nodiscard]] inline KalibrMotor kalibrMotor(FlightVariation v) noexcept
{
    const float a = std::max(1e-6f, variedKalibrAcceleration(v));
    const float c = variedCruise(Type::Kalibr, v);
    const float dvBoost = .14f * c;
    const float tau = std::max(1e-6f, .65f * flightScale(v.rampScale) / settingScale(v.configuredAcceleration));
    float tCap = (c - dvBoost) / a;
    for (int i = 0; i < 6; ++i) {
        const float e = std::exp(-tCap / tau);
        const float f = dvBoost * (1.f - e) + a * tCap - c;
        const float df = (dvBoost / tau) * e + a;
        if (df > 1e-6f) tCap = std::max(0.f, tCap - f / df);
    }
    const float dCap = dvBoost * (tCap + tau * std::expm1(-tCap / tau)) + .5f * a * tCap * tCap;
    return {a, c, dvBoost, tau, tCap, dCap};
}
[[nodiscard]] inline float kalibrPoweredDistance(float seconds, FlightVariation v) noexcept
{
    if (!std::isfinite(seconds)) return 0.f;
    const float time = std::max(0.f, seconds);
    const auto m = kalibrMotor(v);
    if (time <= m.tCap)
        return m.dvBoost * (time + m.tau * std::expm1(-time / m.tau)) + .5f * m.a * time * time;
    return m.dCap + m.c * (time - m.tCap);
}
[[nodiscard]] inline float kalibrPoweredAcceleration(float seconds, FlightVariation v) noexcept
{
    if (!std::isfinite(seconds)) return 0.f;
    const float time = std::max(0.f, seconds);
    const auto m = kalibrMotor(v);
    if (time >= m.tCap) return 0.f;
    return (m.dvBoost / std::max(1e-6f, m.tau)) * std::exp(-time / std::max(1e-6f, m.tau)) + m.a;
}
[[nodiscard]] constexpr float variationBit(uint32_t seed, uint32_t salt, unsigned shift = 0) noexcept
{
    uint32_t x = seed ^ (salt * 0x9e3779b9u);
    x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
    return float((x >> shift) & 65535u) / 65535.f;
}
[[nodiscard]] inline float arcAltitude(Type type, float distance, FlightVariation variation) noexcept
{
    if (isAirDefense(type) || type == Type::Zircon) return 0.f;
    if (!std::isfinite(distance)) distance = 0.f;
    distance = std::max(0.f, distance);
    const auto p = profile(type);
    const float scale = std::isfinite(variation.arcScale) ? std::clamp(variation.arcScale, .3f, 1.65f) : 1.f;
    float base = distance * p.altitudeFraction;
    if (type == Type::Oreshnik) {
        // Oreshnik always strikes from ballistic altitude even at short range,
        // pairing that height with a wide looping arc so it enters steeply (>= 30 deg).
        base = std::max(1250.f, distance * p.altitudeFraction);
    }
    float factor = .9f + .2f * (scale - .3f) / 1.35f;
    if (type == Type::Kinzhal) {
        const float shortU = std::clamp((distance - 200.f) / 700.f, 0.f, 1.f);
        const float shortSmooth = shortU * shortU * (3.f - 2.f * shortU);
        const float shortScale = .55f + .35f * (scale - .3f) / 1.35f;
        factor = shortScale + (scale - shortScale) * shortSmooth;
    } else if (type == Type::Kalibr) {
        factor = .55f + .55f * (scale - .3f) / 1.35f;
    }
    return std::min(p.maxAltitude, base) * factor;
}
struct OreshnikCurve { float horizontal, vertical, altitude, loopWidth, loopSweep; };
[[nodiscard]] inline OreshnikCurve oreshnikCurve(float horizontal, float vertical, float altitude, FlightVariation variation = {}) noexcept
{
    constexpr float pi = 3.14159265358979323846f;
    const float safeHorizontal = std::isfinite(horizontal) ? std::max(0.f, horizontal) : 0.f;
    const float safeVertical = std::isfinite(vertical) ? vertical : 0.f;
    const float safeAltitude = std::isfinite(altitude) ? std::max(0.f, altitude) : 0.f;
    // At short/medium range Oreshnik swings wide and high to turn smoothly onto
    // a steep (>= 30 deg) terminal dive; at long range it launches straight toward the target.
    const float shortU = std::clamp((2600.f - safeHorizontal) / 2400.f, 0.f, 1.f);
    const float loopFactor = shortU * shortU * (3.f - 2.f * shortU);
    const float side = (!variation.approachSeed || variationBit(variation.approachSeed, 1u) < .5f) ? 1.f : -1.f;
    const float widthVar = variation.approachSeed ? (.82f + .36f * variationBit(variation.approachSeed, 3u)) : 1.f;
    const float loopWidth = side * 960.f * widthVar * loopFactor;
    const float loopSweep = 340.f * widthVar * loopFactor;
    // Guarantee terminal impact angle stays >= ~33 deg (tan > 0.65) even against elevated targets.
    const float endDx = -pi * loopWidth;
    const float endDz = safeHorizontal - 2.f * pi * loopSweep;
    const float endHoriz = std::hypot(endDx, endDz);
    const float minAlt = (std::max(0.f, safeVertical) + .65f * endHoriz) * .25f;
    return {safeHorizontal, safeVertical, std::max(safeAltitude, minAlt), loopWidth, loopSweep};
}
[[nodiscard]] inline float lateralOffset(Type type, float horizontal, float progress, FlightVariation variation) noexcept
{
    if (isAirDefense(type)) return 0.f;
    if (!variation.approachSeed || !std::isfinite(horizontal) || horizontal <= 10.f || !std::isfinite(progress)) return 0.f;
    const float p = std::clamp(progress, 0.f, 1.f);
    if (p <= 0.f || p >= 1.f) return 0.f;
    const unsigned mode = (variation.approachSeed >> 28) & 3u;
    const float side = variationBit(variation.approachSeed, 1u) < .5f ? -1.f : 1.f;
    const float frac = variationBit(variation.approachSeed, 2u);
    const float env = 16.f * p * p * (1.f - p) * (1.f - p);
    if (type == Type::Zircon) {
        // Subtle salvo spread so dense short-range volleys fan slightly without breaking the flat hypersonic line.
        return side * std::min(32.f, horizontal * (.018f + .022f * frac)) * env;
    }
    const float rangeStart = type == Type::Oreshnik ? 1600.f : 300.f;
    const float rangeSpan = type == Type::Oreshnik ? 1400.f : 900.f;
    const float rangeU = std::clamp((horizontal - rangeStart) / rangeSpan, 0.f, 1.f);
    const float smoothRange = rangeU * rangeU * (3.f - 2.f * rangeU);
    // Keep a gentle salvo fan at short range while fading out aggressive hooks; Oreshnik uses its 3D loop at short range.
    const float rangeScale = type == Type::Oreshnik ? smoothRange : (.16f + .84f * smoothRange);
    if (rangeScale <= 0.f) return 0.f;
    const auto smoother = [](float x) noexcept { return x * x * x * (10.f - 15.f * x + 6.f * x * x); };
    const auto hook = [p, smoother](float peak) noexcept {
        const float u = std::clamp(p / std::max(1e-6f, peak), 0.f, 1.f);
        const float w = std::clamp((p - peak) / std::max(.05f, 1.f - peak), 0.f, 1.f);
        return smoother(u) * (1.f - smoother(w));
    };
    if (type == Type::Kalibr) {
        // Single-sided smooth flanking arcs (never S-snake sign reversals):
        // direct-ish cruise, medium arc, wider flanking arc, or subtle late turn.
        if (mode == 0) return rangeScale * side * std::min(90.f, horizontal * (.03f + .03f * frac)) * env;
        if (mode == 1) return rangeScale * side * std::min(220.f, horizontal * (.07f + .06f * frac)) * hook(.48f + .10f * frac);
        if (mode == 2) return rangeScale * side * std::min(320.f, horizontal * (.10f + .06f * frac)) * hook(.40f + .12f * frac);
        return rangeScale * side * std::min(160.f, horizontal * (.05f + .04f * frac)) * hook(.62f + .08f * frac);
    }
    if (type == Type::Kinzhal) {
        if (mode == 0) return rangeScale * side * std::min(160.f, horizontal * .07f) * env * (.5f + .5f * frac);
        if (mode == 1) return -rangeScale * std::min(440.f, horizontal * (.16f + .08f * frac)) * hook(.46f + .08f * frac);
        if (mode == 2) return rangeScale * std::min(440.f, horizontal * (.16f + .08f * frac)) * hook(.46f + .08f * frac);
        return rangeScale * side * std::min(340.f, horizontal * .15f) * env * (1.f - 2.f * p);
    }
    if (type == Type::Shtorm) {
        // Shtorm flies a simple parabolic arc with only mild lateral spread (no S-maneuvers).
        return rangeScale * side * std::min(95.f, horizontal * (.03f + .04f * frac)) * (env * .28f);
    }
    // Oreshnik exo-atmospheric azimuthal bank
    return rangeScale * side * std::min(560.f, horizontal * (.12f + .08f * frac)) * hook(.52f + .14f * frac);
}
[[nodiscard]] constexpr float kinzhalPatternBlend(float distance) noexcept
{
    constexpr float maxFloat = std::numeric_limits<float>::max();
    if (!(distance >= -maxFloat && distance <= maxFloat)) return 0.f;
    const float u = std::clamp((distance - 250.f) / 650.f, 0.f, 1.f);
    return u * u * (3.f - 2.f * u);
}
[[nodiscard]] constexpr float arcProgress(Type type, float travel, FlightVariation variation, float distance = 10000.f) noexcept
{
    constexpr float maxFloat = std::numeric_limits<float>::max();
    if (!(travel >= -maxFloat && travel <= maxFloat)) return 0.f;
    if (type == Type::Kinzhal && (variation.arcPattern == 1 || variation.arcPattern == 2)) {
        const float shaped = variation.arcPattern == 1 ? travel * travel * travel : 1.f - (1.f - travel) * (1.f - travel);
        const float blend = kinzhalPatternBlend(distance);
        return travel + (shaped - travel) * blend;
    }
    return travel;
}
[[nodiscard]] inline double oreshnikCurveSpeed(const OreshnikCurve &c, double u) noexcept
{
    constexpr double pi = 3.14159265358979323846;
    const double dx = pi * c.loopWidth * std::cos(pi * u);
    const double dz = c.horizontal - 2. * pi * c.loopSweep * std::cos(2. * pi * u);
    const double dy = c.vertical + 4. * c.altitude * (1. - 2. * u);
    return std::sqrt(dx * dx + dy * dy + dz * dz);
}
// Four bounded Gauss-Legendre panels integrate the actual 3D curve rather than
// charging extra distance for turning.  The same mapping owns all consumers.
[[nodiscard]] inline double oreshnikLength(const OreshnikCurve &c, double u) noexcept
{
    if (!std::isfinite(u) || u <= 0.) return 0.;
    constexpr double x[] = {.1834346424956498, .5255324099163290, .7966664774136267, .9602898564975363};
    constexpr double w[] = {.3626837833783620, .3137066458778873, .2223810344533745, .1012285362903763};
    double length = 0.;
    for (unsigned panel = 0; panel < 4; ++panel) {
        const double midpoint = u * (double(panel) + .5) * .25, half = u * .125;
        for (unsigned i = 0; i < 4; ++i)
            length += half * w[i] * (oreshnikCurveSpeed(c, midpoint - half*x[i]) + oreshnikCurveSpeed(c, midpoint + half*x[i]));
    }
    return length;
}
[[nodiscard]] inline double oreshnikMinimumRadius(const OreshnikCurve &c) noexcept
{
    constexpr double pi = 3.14159265358979323846;
    double radius = std::numeric_limits<double>::infinity();
    for (unsigned i = 0; i <= 48; ++i) {
        const double u = double(i) / 48.;
        const double dx = pi * c.loopWidth * std::cos(pi * u);
        const double dz = c.horizontal - 2. * pi * c.loopSweep * std::cos(2. * pi * u);
        const double dy = c.vertical + 4. * c.altitude * (1. - 2. * u);
        const double ddx = -pi * pi * c.loopWidth * std::sin(pi * u);
        const double ddz = 4. * pi * pi * c.loopSweep * std::sin(2. * pi * u);
        const double ddy = -8. * c.altitude;
        const double speed = std::sqrt(dx * dx + dy * dy + dz * dz);
        const double cx = dy * ddz - dz * ddy;
        const double cy = dz * ddx - dx * ddz;
        const double cz = dx * ddy - dy * ddx;
        const double cross = std::sqrt(cx * cx + cy * cy + cz * cz);
        if (cross > 1.e-9) radius = std::min(radius, speed*speed*speed/cross);
    }
    return radius;
}
[[nodiscard]] inline float oreshnikParameter(const OreshnikCurve &c, float fraction) noexcept
{
    if (!std::isfinite(fraction)) return 0.f;
    if (fraction <= 0.f || fraction >= 1.f) return std::clamp(fraction, 0.f, 1.f);
    const double length = oreshnikLength(c, 1.);
    if (!std::isfinite(length) || length <= .001) return fraction;
    const double desired = length * fraction;
    double lo = 0., hi = 1., u = fraction;
    for (unsigned i = 0; i < 8; ++i) {
        const double error = oreshnikLength(c, u) - desired;
        if (std::abs(error) <= length * 1.e-7) break;
        if (error < 0.) lo = u; else hi = u;
        const double derivative = oreshnikCurveSpeed(c, u);
        const double next = derivative > .001 ? u - error / derivative : (lo + hi)*.5;
        u = next > lo && next < hi ? next : (lo + hi)*.5;
    }
    return float(u);
}
// Parameterize arched 3D ballistic paths by true arc length so launch speed
// and acceleration depend only on time since ignition, never target distance.
[[nodiscard]] inline double arcCurveSpeed(Type type, Vec3 d, Vec3 right, float horizontal, float altitude, double u, FlightVariation variation) noexcept
{
    const float uf = float(u);
    const float eps = 1.e-3f;
    const float u0 = std::max(0.f, uf - eps), u1 = std::min(1.f, uf + eps);
    const float span = std::max(1.e-5f, u1 - u0);
    const float a0 = arcProgress(type, u0, variation, horizontal);
    const float a1 = arcProgress(type, u1, variation, horizontal);
    const Vec3 p0 = d * u0 + Vec3{0.f, 4.f * altitude * a0 * (1.f - a0), 0.f} + right * lateralOffset(type, horizontal, u0, variation);
    const Vec3 p1 = d * u1 + Vec3{0.f, 4.f * altitude * a1 * (1.f - a1), 0.f} + right * lateralOffset(type, horizontal, u1, variation);
    return double(magnitude(p1 - p0)) / double(span);
}
[[nodiscard]] inline double arcCurveLength(Type type, Vec3 d, Vec3 right, float horizontal, float altitude, double u, FlightVariation variation) noexcept
{
    if (!std::isfinite(u) || u <= 0.) return 0.;
    constexpr double x[] = {.1834346424956498, .5255324099163290, .7966664774136267, .9602898564975363};
    constexpr double w[] = {.3626837833783620, .3137066458778873, .2223810344533745, .1012285362903763};
    double length = 0.;
    for (unsigned panel = 0; panel < 4; ++panel) {
        const double midpoint = u * (double(panel) + .5) * .25, half = u * .125;
        for (unsigned i = 0; i < 4; ++i)
            length += half * w[i] * (arcCurveSpeed(type, d, right, horizontal, altitude, midpoint - half*x[i], variation) +
                                     arcCurveSpeed(type, d, right, horizontal, altitude, midpoint + half*x[i], variation));
    }
    return length;
}
[[nodiscard]] inline float arcCurveParameter(Type type, Vec3 d, Vec3 right, float horizontal, float altitude, float fraction, FlightVariation variation) noexcept
{
    if (!std::isfinite(fraction)) return 0.f;
    if (fraction <= 0.f || fraction >= 1.f) return std::clamp(fraction, 0.f, 1.f);
    const double length = arcCurveLength(type, d, right, horizontal, altitude, 1., variation);
    if (!std::isfinite(length) || length <= .001) return fraction;
    const double desired = length * fraction;
    double lo = 0., hi = 1., u = fraction;
    for (unsigned i = 0; i < 8; ++i) {
        const double error = arcCurveLength(type, d, right, horizontal, altitude, u, variation) - desired;
        if (std::abs(error) <= length * 1.e-6) break;
        if (error < 0.) lo = u; else hi = u;
        const double derivative = arcCurveSpeed(type, d, right, horizontal, altitude, u, variation);
        const double next = derivative > .001 ? u - error / derivative : (lo + hi) * .5;
        u = next > lo && next < hi ? next : (lo + hi) * .5;
    }
    return float(u);
}
// Arcade drag: approximate density along arc length with a bounded quadratic
// fitted to endpoint heights and an estimated midpoint. This is a time warp, not a
// force integration; in particular it does not model v^2 drag or gravity.
struct OreshnikAir { float a, b, c; };
inline constexpr float oreshnikDrag = .08f;
// Bounded arcade approximation of gravity adding speed on the descending leg.
inline constexpr float oreshnikDescentBias = .08f;
[[nodiscard]] inline OreshnikAir oreshnikAir(float startHeight, float targetHeight, float altitude) noexcept
{
    const float sh = std::isfinite(startHeight) ? startHeight : 0.f;
    const float th = std::isfinite(targetHeight) ? targetHeight : 0.f;
    const float alt = std::isfinite(altitude) ? altitude : 0.f;
    const auto density = [](float h) noexcept { return 1.f / (1.f + std::max(0.f, h) / 8000.f); };
    const float first = density(sh), last = density(th);
    const float middle = density((sh + th) * .5f + alt);
    const float control = std::clamp(2.f*middle - .5f*(first + last), 0.f, 1.f);
    return {first, 2.f*(control-first), first-2.f*control+last};
}
[[nodiscard]] constexpr float oreshnikAirDistance(OreshnikAir air, float fraction) noexcept
{
    constexpr float maxFloat = std::numeric_limits<float>::max();
    if (!(fraction >= -maxFloat && fraction <= maxFloat)) return 0.f;
    return fraction * (1.f + oreshnikDrag * (air.a + fraction * (.5f*air.b + fraction*air.c/3.f)));
}
[[nodiscard]] inline float oreshnikAirProgress(OreshnikAir air, float fraction) noexcept
{
    if (!std::isfinite(fraction)) return 0.f;
    if (fraction <= 0.f || fraction >= 1.f) return std::clamp(fraction, 0.f, 1.f);
    const float desired = fraction * oreshnikAirDistance(air, 1.f);
    float u = fraction;
    for (unsigned i = 0; i < 4; ++i) {
        const float density = air.a + u*(air.b + u*air.c);
        const float denom = std::max(1e-6f, 1.f + oreshnikDrag*density);
        u = std::clamp(u - (oreshnikAirDistance(air, u) - desired) / denom, 0.f, 1.f);
    }
    return u - oreshnikDescentBias * u * u * (1.f - u);
}
[[nodiscard]] inline float zirconTraveled(float seconds, FlightVariation v) noexcept
{
    if (!std::isfinite(seconds)) return 0.f;
    const float t = std::max(0.f, seconds);
    const float vBase = variedCruise(Type::Zircon, v);
    const float ramp = variedRamp(Type::Zircon, v);
    const float init = variedInitial(Type::Zircon, v);
    const float gain = 220.f * flightScale(v.speedScale) * settingScale(v.configuredSpeed);
    constexpr float k = .85f;
    // Let the booster clear the deck smoothly before scramjet over-speed kicks in.
    const float tScram = std::max(0.f, t - .45f * ramp);
    return vBase * travelTime(t, ramp, init) + gain * ((tScram + 1.f / k) * std::log1p(k * tScram) - tScram);
}
// Instantaneous powered speed matching each missile's automatic launch/boost curve,
// so manual flight preserves the exact heavy deck-clear ramp (e.g. Oreshnik, Zircon)
// instead of jumping immediately to full linear cruise acceleration.
[[nodiscard]] inline float manualProfileSpeed(Type type, float elapsed, FlightVariation v = {}) noexcept
{
    if (!std::isfinite(elapsed)) return 0.f;
    const float t = std::max(0.f, elapsed);
    const float cruise = variedCruise(type, v);
    const float ramp = std::max(.05f, variedRamp(type, v));
    const float init = variedInitial(type, v);
    if (type == Type::Oreshnik) {
        const float pt = oreshnikPoweredTime(t);
        const float dpt = t < 2.f ? (.2f + .4f * t) : 1.f;
        const float frac = init + (1.f - init) * std::clamp(pt / ramp, 0.f, 1.f);
        return cruise * frac * dpt;
    }
    if (type == Type::Zircon) {
        constexpr float h = .01f;
        return std::min(trajectorySpeedLimit(Type::Zircon),
                        (zirconTraveled(t + h, v) - zirconTraveled(t, v)) / h);
    }
    return cruise * (init + (1.f - init) * std::clamp(t / ramp, 0.f, 1.f));
}
// Smooth C2 cubic Hermite velocity integral on [0, duration] from (vA, aA) to (vB, aB).
[[nodiscard]] inline double oreshnikHermiteDistance(double vA, double aA, double vB, double aB, double durationSec, double dt) noexcept
{
    if (durationSec <= 1e-9 || dt <= 0.) return 0.;
    const double u = std::clamp(dt / durationSec, 0., 1.);
    const double u2 = u * u, u3 = u2 * u, u4 = u3 * u;
    const double i00 = u - u3 + .5 * u4;
    const double i10 = .5 * u2 - (2. / 3.) * u3 + .25 * u4;
    const double i01 = u3 - .5 * u4;
    const double i11 = -(1. / 3.) * u3 + .25 * u4;
    return durationSec * (i00 * vA + i10 * (aA * durationSec) + i01 * vB + i11 * (aB * durationSec));
}
// True Newtonian two-stage ballistic Oreshnik trajectory plan:
//   - Boost (0 -> 36% of flight): range-invariant vertical VLS deck-clear [0, t1] ->
//     Stage-1 steep gravity-turn climb -> brief interstage coast -> Stage-2 burn -> MECO,
//     building BOTH strong forward horizontal velocity vz_m AND upward vertical velocity vy_m.
//   - Ballistic Coast & Reentry (36% -> 100%):
//     * Horizontal velocity vz(tau) = vz_m * (1 - cd_h * (tau/Tb)^3) remains smooth and
//       continuous with only subtle lower-atmosphere drag (NEVER stalls in midair!).
//     * Vertical velocity vy(tau) evolves smoothly under real constant visual gravity g_eff
//       (vy = vy_m - g_eff * tau + subtle lower-atmosphere drag taper on final reentry),
//       crossing vy = 0 cleanly at apogee (~57-61%) and accelerating into a steep plunge.
struct OreshnikBallisticPlan
{
    double safeR, effR, y0, y1;
    double t1, tSep, tIgn2, tMeco, tBall, totalDuration;
    double d12, d23, d34;
    double v0, a0, j0, v1, a1, yT1;
    double fSepZ, fIgnZ, azSepU, zSepU, zIgnU, zMU;
    double vzM, vyM, vySep, aySep, vyIgn, ayIgn2;
    double ySep, yIgn, yM;
    double gEff, cdH, cdY;
};
struct OreshnikPlanarPoint { double z, y; };
[[nodiscard]] inline OreshnikBallisticPlan oreshnikBallisticPlan(float startY, float targetY, float horizontal, FlightVariation v = {}) noexcept
{
    constexpr double pi = 3.14159265358979323846;
    constexpr double g0 = 9.81;
    OreshnikBallisticPlan pl{};
    const double safeR = (std::isfinite(horizontal) && horizontal > 0.f) ? double(horizontal) : 0.;
    const double y0 = std::isfinite(startY) ? double(startY) : 0.;
    const double y1 = std::isfinite(targetY) ? double(targetY) : 0.;
    const double spdScale = double(flightScale(v.speedScale)) * double(settingScale(v.configuredSpeed));
    const double accScale = std::max(.25, double(settingScale(v.configuredAcceleration)) / double(flightScale(v.rampScale)));
    const double startScl = double(flightScale(v.startScale));
    const double sqrtA = std::sqrt(accScale);
    const double arcScl = std::isfinite(v.arcScale) ? std::clamp(double(v.arcScale), .3, 1.65) : 1.;
    const double arcFrac = (arcScl - .3) / 1.35;

    // MECO flight-path angle (default arcScale=1.0 -> 36.6 deg, cos=0.803 -> spd_apogee / spd_meco ~ 0.80).
    const double gamDeg = 33.5 + 6.5 * arcFrac;
    const double gam = gamDeg * (pi / 180.);
    const double sinGam = std::sin(gam);
    const double tanGam = std::tan(gam);

    // Range-invariant vertical VLS liftoff [0, t1]: identical early speed across R = 600..18000 m.
    const double t1 = .85 / sqrtA;
    const double v0 = 26. * startScl;
    const double a0 = 44. * accScale;
    const double j0 = 152. * accScale * sqrtA;
    const double v1 = v0 + a0 * t1 + .5 * j0 * t1 * t1;
    const double a1 = a0 + j0 * t1;
    const double yT1 = y0 + v0 * t1 + .5 * a0 * t1 * t1 + (1. / 6.) * j0 * t1 * t1 * t1;

    constexpr double cdH = .08;
    constexpr double cdY = .06;
    constexpr double tmFrac = .36;
    const double effR = std::max(80., safeR);
    // Constant visual gravity g_eff targeting tangential gravity component -24.0 G right after MECO
    // (strictly >= -28 G everywhere across R = 2200, 3200, 5000 m!).
    const double gTarget = (24.0 * g0 / std::max(.1, sinGam)) * std::pow(spdScale, 1.2);

    const auto buildForT = [&](double T) noexcept -> OreshnikBallisticPlan {
        OreshnikBallisticPlan st{};
        st.safeR = safeR;
        st.effR = effR;
        st.y0 = y0;
        st.y1 = y1;
        st.t1 = t1;
        st.v0 = v0;
        st.a0 = a0;
        st.j0 = j0;
        st.v1 = v1;
        st.a1 = a1;
        st.yT1 = yT1;
        st.cdH = cdH;
        st.cdY = cdY;

        const double tm = tmFrac * T;
        const double Tb = T - tm;
        const double tSep = std::max(t1 + .25 / sqrtA, std::min(tm - .38 / sqrtA, .205 * T));
        const double tCoast = std::clamp(.018 * T, .05 / sqrtA, .14 / sqrtA);
        const double tIgn2 = std::min(tm - .28 / sqrtA, tSep + tCoast);
        const double d12 = std::max(.12, tSep - t1);
        const double d23 = std::max(.03, tIgn2 - tSep);
        const double d34 = std::max(.20, tm - tIgn2);

        const double burnFrac1 = d12 / std::max(.1, d12 + d34);
        const double fSepZ = std::clamp(.78 * burnFrac1, .14, .42);
        const double fIgnZ = std::min(.46, fSepZ + .02);
        const double azSepU = (fSepZ / d12) * 1.10;
        const double zSepU = oreshnikHermiteDistance(0., 0., fSepZ, azSepU, d12, d12);
        const double zIgnU = zSepU + oreshnikHermiteDistance(fSepZ, azSepU, fIgnZ, 0., d23, d23);
        const double zMU = zIgnU + oreshnikHermiteDistance(fIgnZ, 0., 1., 0., d34, d34);

        const double vzM = effR / (zMU + Tb * (1. - cdH * .25));
        double vyM = vzM * tanGam;

        const double fSepY = std::clamp(1.55 * burnFrac1, .42, .86);
        double vySep = v1 + std::max(0., vyM - v1) * fSepY;
        double aySep = std::clamp(((vySep - v1) / d12) * 1.02, 0., a1 * 1.25);
        double vyIgn = std::min(vyM, vySep + .12 * aySep * d23);
        double ayIgn2 = std::clamp(((vyM - vyIgn) / d34) * 1.35, 0., 320. * accScale);

        double ySep = yT1 + oreshnikHermiteDistance(v1, a1, vySep, aySep, d12, d12);
        double yIgn = ySep + oreshnikHermiteDistance(vySep, aySep, vyIgn, 0., d23, d23);
        double yM = yIgn + oreshnikHermiteDistance(vyIgn, ayIgn2, vyM, 0., d34, d34);

        const double minYM = y1 + std::max(40., .12 * effR);
        if (yM < minYM) {
            vyM += (minYM - yM) / std::max(.25, .5 * (d12 + d34));
            vySep = v1 + std::max(0., vyM - v1) * fSepY;
            aySep = std::clamp(((vySep - v1) / d12) * 1.02, 0., a1 * 1.25);
            vyIgn = std::min(vyM, vySep + .12 * aySep * d23);
            ayIgn2 = std::clamp(((vyM - vyIgn) / d34) * 1.35, 0., 320. * accScale);
            ySep = yT1 + oreshnikHermiteDistance(v1, a1, vySep, aySep, d12, d12);
            yIgn = ySep + oreshnikHermiteDistance(vySep, aySep, vyIgn, 0., d23, d23);
            yM = yIgn + oreshnikHermiteDistance(vyIgn, ayIgn2, vyM, 0., d34, d34);
        }

        const double gEff = std::max(g0, ((yM - y1) + vyM * Tb) / (Tb * Tb * (.5 - cdY / 20.)));
        st.tSep = tSep;
        st.tIgn2 = tIgn2;
        st.tMeco = tm;
        st.tBall = Tb;
        st.totalDuration = T;
        st.d12 = d12;
        st.d23 = d23;
        st.d34 = d34;
        st.fSepZ = fSepZ;
        st.fIgnZ = fIgnZ;
        st.azSepU = azSepU;
        st.zSepU = zSepU;
        st.zIgnU = zIgnU;
        st.zMU = zMU;
        st.vzM = vzM;
        st.vyM = vyM;
        st.vySep = vySep;
        st.aySep = aySep;
        st.vyIgn = vyIgn;
        st.ayIgn2 = ayIgn2;
        st.ySep = ySep;
        st.yIgn = yIgn;
        st.yM = yM;
        st.gEff = gEff;
        return st;
    };

    double tLo = std::max(2.4 / sqrtA, (t1 + .65 / sqrtA) / tmFrac);
    double tHi = std::max(tLo + 4., 25.);
    while (buildForT(tHi).gEff > gTarget && tHi < 140.) tHi *= 1.6;
    for (unsigned i = 0u; i < 36u; ++i) {
        const double mid = .5 * (tLo + tHi);
        if (buildForT(mid).gEff > gTarget) tLo = mid; else tHi = mid;
    }
    pl = buildForT(.5 * (tLo + tHi));
    return pl;
}
[[nodiscard]] inline OreshnikPlanarPoint oreshnikBallisticEval(const OreshnikBallisticPlan &pl, double elapsedSec) noexcept
{
    if (!std::isfinite(elapsedSec) || elapsedSec <= 0.) return {0., pl.y0};
    if (elapsedSec >= pl.totalDuration) return {pl.safeR, pl.y1};
    const double zScale = pl.effR > 1e-6 ? (pl.safeR / pl.effR) : 0.;
    if (elapsedSec <= pl.t1) {
        const double y = pl.y0 + pl.v0 * elapsedSec + .5 * pl.a0 * elapsedSec * elapsedSec +
                         (1. / 6.) * pl.j0 * elapsedSec * elapsedSec * elapsedSec;
        return {0., y};
    }
    if (elapsedSec <= pl.tSep) {
        const double dt = elapsedSec - pl.t1;
        const double z = pl.vzM * oreshnikHermiteDistance(0., 0., pl.fSepZ, pl.azSepU, pl.d12, dt);
        const double y = pl.yT1 + oreshnikHermiteDistance(pl.v1, pl.a1, pl.vySep, pl.aySep, pl.d12, dt);
        return {z * zScale, y};
    }
    if (elapsedSec <= pl.tIgn2) {
        const double dt = elapsedSec - pl.tSep;
        const double z = pl.vzM * (pl.zSepU + oreshnikHermiteDistance(pl.fSepZ, pl.azSepU, pl.fIgnZ, 0., pl.d23, dt));
        const double y = pl.ySep + oreshnikHermiteDistance(pl.vySep, pl.aySep, pl.vyIgn, 0., pl.d23, dt);
        return {z * zScale, y};
    }
    if (elapsedSec <= pl.tMeco) {
        const double dt = elapsedSec - pl.tIgn2;
        const double z = pl.vzM * (pl.zIgnU + oreshnikHermiteDistance(pl.fIgnZ, 0., 1., 0., pl.d34, dt));
        const double y = pl.yIgn + oreshnikHermiteDistance(pl.vyIgn, pl.ayIgn2, pl.vyM, 0., pl.d34, dt);
        return {z * zScale, y};
    }
    const double tau = elapsedSec - pl.tMeco;
    const double u = std::clamp(tau / std::max(1e-6, pl.tBall), 0., 1.);
    const double u3 = u * u * u;
    const double u5 = u3 * u * u;
    const double z = pl.vzM * pl.zMU + pl.vzM * tau * (1. - (pl.cdH * .25) * u3);
    const double y = pl.yM + pl.vyM * tau - .5 * pl.gEff * tau * tau + pl.cdY * pl.gEff * pl.tBall * pl.tBall * (u5 / 20.);
    return {z * zScale, y};
}
[[nodiscard]] inline float duration(Type type, Vec3 start, Vec3 target, FlightVariation variation = {}) noexcept
{
    if (!isFiniteVec3(start) || !isFiniteVec3(target)) {
        return type == Type::Kalibr ? (kalibrLaunchDuration(variation) + .1f) : profile(type).minDuration;
    }
    const auto d = target - start;
    const float horizontal = std::sqrt(d.x*d.x + d.z*d.z);
    if (!std::isfinite(horizontal) || !std::isfinite(d.y)) {
        return type == Type::Kalibr ? (kalibrLaunchDuration(variation) + .1f) : profile(type).minDuration;
    }
    if (type == Type::Zircon) {
        const float dist = horizontal > 0.f ? horizontal : std::abs(d.y);
        float lo = 0.f, hi = std::max(2.f, dist / std::max(200.f, variedCruise(Type::Zircon, variation) * .5f) + variedRamp(Type::Zircon, variation) + 2.f);
        while (zirconTraveled(hi, variation) < dist && hi < 600.f) hi *= 2.f;
        for (int i = 0; i < 28; ++i) {
            const float mid = .5f * (lo + hi);
            if (zirconTraveled(mid, variation) < dist) lo = mid; else hi = mid;
        }
        return std::max(profile(type).minDuration, .5f * (lo + hi));
    }
    const Vec3 right = horizontal > .001f ? Vec3{-d.z / horizontal, 0.f, d.x / horizontal} : Vec3{1.f, 0.f, 0.f};
    if (type == Type::Kalibr) {
        // A vertical-only target still gets a finite powered phase.
        float distance = horizontal > 0.f ? horizontal : std::abs(d.y);
        if (horizontal > 10.f && variation.approachSeed != 0) {
            const Vec3 hDelta{d.x, 0.f, d.z};
            float curved = 0.f;
            Vec3 prev{0.f, 0.f, 0.f};
            for (unsigned i = 1; i <= 24; ++i) {
                const float u = float(i) / 24.f;
                const Vec3 pt = hDelta * u + right * lateralOffset(type, horizontal, u, variation);
                curved += magnitude(pt - prev);
                prev = pt;
            }
            distance = std::max(distance, curved);
        }
        const auto m = kalibrMotor(variation);
        float powered = 0.f;
        if (distance >= m.dCap) {
            powered = m.tCap + (distance - m.dCap) / std::max(1e-6f, m.c);
        } else if (distance > 0.f) {
            float lo = 0.f, hi = m.tCap;
            for (int i = 0; i < 28; ++i) {
                const float mid = .5f * (lo + hi);
                if (kalibrPoweredDistance(mid, variation) < distance) lo = mid; else hi = mid;
            }
            powered = .5f * (lo + hi);
        }
        return kalibrLaunchDuration(variation) + std::max(.1f, powered);
    }
    const auto p = profile(type);
    if (type == Type::Oreshnik) {
        const auto plan = oreshnikBallisticPlan(start.y, target.y, horizontal, variation);
        return std::max(p.minDuration, float(plan.totalDuration));
    }
    const float altitude = arcAltitude(type, horizontal, variation);
    const float cruiseSpeed = variedCruise(type, variation);
    const float distance = float(arcCurveLength(type, d, right, horizontal, altitude, 1., variation));
    const float ramp = variedRamp(type, variation), initial = variedInitial(type, variation);
    const auto solveFlight = [ramp, initial](float dist, float speed) noexcept {
        const float needed = dist / std::max(.001f, speed);
        float flight = needed + (1.f - initial) * ramp * .5f;
        if (flight < ramp) {
            float lo = 0.f, hi = ramp;
            for (unsigned n = 0; n < 20; ++n) {
                const float mid = (lo + hi) * .5f;
                if (travelTime(mid, ramp, initial) < needed) lo = mid; else hi = mid;
            }
            flight = hi;
        }
        return flight;
    };
    const float flight = solveFlight(distance, cruiseSpeed);
    return std::max(p.minDuration, flight);
}
[[nodiscard]] inline float ignitionFraction(float flightDuration, FlightVariation variation = {}) noexcept
{
    const float safeDur = std::isfinite(flightDuration) ? std::max(.1f, flightDuration) : .1f;
    return std::min(kalibrLaunchDuration(variation) / safeDur, .999999f);
}
// Weight of the linear target interpolation. During vertical ejection the
// missile does not follow target movement. Arc altitude also depends on the
// target's horizontal distance and has its own contribution to velocity.
[[nodiscard]] inline float trajectoryProgress(Type type, float t, float flightDuration, FlightVariation variation = {}) noexcept
{
    if (!std::isfinite(t) || !std::isfinite(flightDuration) || flightDuration <= 0.f) return 0.f;
    t = std::clamp(t, 0.f, 1.f);
    const float ejectEnd = type == Type::Kalibr ? ignitionFraction(flightDuration, variation) : 0.f;
    if (t <= ejectEnd) return 0.f;
    const float poweredTime = flightDuration * (1.f-ejectEnd);
    const float elapsed = flightDuration * (t-ejectEnd);
    if (type == Type::Kalibr) {
        const float totalDist = kalibrPoweredDistance(poweredTime, variation);
        return totalDist > 1e-6f ? std::clamp(kalibrPoweredDistance(elapsed, variation) / totalDist, 0.f, 1.f) : 0.f;
    }
    if (type == Type::Zircon) {
        const float total = zirconTraveled(poweredTime, variation);
        return total > 1e-6f ? std::clamp(zirconTraveled(elapsed, variation) / total, 0.f, 1.f) : 0.f;
    }
    if (type == Type::Oreshnik) {
        const float nominalRange = std::clamp((poweredTime - 2.4f) * 780.f, 600.f, 18000.f);
        const auto plan = oreshnikBallisticPlan(0.f, 0.f, nominalRange, variation);
        const auto pt = oreshnikBallisticEval(plan, double(t) * plan.totalDuration);
        return plan.effR > 1e-6 ? std::clamp(float(pt.z / plan.effR), 0.f, 1.f) : t;
    }
    const float ramp = variedRamp(type, variation), init = variedInitial(type, variation);
    const float totalTravel = travelTime(poweredTime, ramp, init);
    return totalTravel > 1e-6f ? std::clamp(travelTime(elapsed, ramp, init) / totalTravel, 0.f, 1.f) : 0.f;
}
[[nodiscard]] inline float kalibrLaunchHeight(FlightVariation variation, float distance = 10000.f) noexcept
{
    const float safeDist = std::isfinite(distance) ? distance : 10000.f;
    const float scale = std::isfinite(variation.arcScale) ? std::clamp(variation.arcScale, .3f, 1.65f) : 1.f;
    const float u = std::clamp((safeDist - 100.f) / 350.f, 0.f, 1.f);
    const float shortScale = .62f + .38f * (u * u * (3.f - 2.f * u));
    return kalibrEjectHeight * shortScale * (.75f + .50f * (scale - .3f) / 1.35f);
}
[[nodiscard]] inline Vec3 kalibrEjectionVelocity(float fx, float fz, FlightVariation variation, float distance = 10000.f) noexcept
{
    const float safeFx = std::isfinite(fx) ? fx : 0.f;
    const float safeFz = std::isfinite(fz) ? fz : 1.f;
    const float safeDist = std::isfinite(distance) ? distance : 10000.f;
    const float side = (kalibrSample(variation.rampScale, .98f, 1.02f) - .5f) * 6.f;
    const float forward = (kalibrSample(variation.speedScale, .97f, 1.03f) - .5f) * 4.f;
    const float scale = std::isfinite(variation.arcScale) ? std::clamp(variation.arcScale, .3f, 1.65f) : 1.f;
    const float scaleFrac = (scale - .3f) / 1.35f;
    const float u = std::clamp((safeDist - 100.f) / 350.f, 0.f, 1.f);
    const float shortScale = .84f + .16f * (u * u * (3.f - 2.f * u));
    // Snappy real-time naval canister mortar exit (~30.4..33.6 m/s under 34 m/s^2 ballistic pull):
    // pops violently above the warship bridge roof (~16 m above VLS deck at ~1.05 s), sags cleanly
    // ~1.8 m under gravity during cold-gas pitch-over (~1.38 s total), then booster catches C2-smoothly.
    const float vy0 = (30.4f + 3.2f * scaleFrac) * shortScale;
    return {safeFx*forward - safeFz*side, vy0, safeFz*forward + safeFx*side};
}
[[nodiscard]] inline float kalibrStarterThrottle(float age, FlightVariation variation = {}) noexcept
{
    if (!std::isfinite(age)) return 0.f;
    const float start = kalibrPivotStart(variation) - kalibrStarterLead;
    const float span = std::max(1e-6f, kalibrStarterLead + kalibrPivotDuration(variation));
    const float u = std::clamp((age - start) / span, 0.f, 1.f);
    return u*u*(3.f-2.f*u);
}
[[nodiscard]] inline bool kalibrLaunchJetActive(float age, FlightVariation variation) noexcept
{
    if (!std::isfinite(age)) return false;
    const float u = (age - kalibrPivotStart(variation)) / std::max(1e-6f, kalibrPivotDuration(variation));
    if (variation.arcPattern % 2u != 0u)
        return (u > .02f && u < .24f) || (u > .38f && u < .62f) || (u > .76f && u < .98f);
    return u > .02f && u < .98f && (u < .40f || u > .60f);
}
[[nodiscard]] inline bool kalibrLaunchJetBraking(float age, FlightVariation variation) noexcept
{
    if (!std::isfinite(age)) return false;
    const float u = (age - kalibrPivotStart(variation)) / std::max(1e-6f, kalibrPivotDuration(variation));
    return u > (variation.arcPattern % 2u != 0u ? .70f : .50f);
}
[[nodiscard]] inline Vec3 position(Type type, Vec3 start, Vec3 target, float t, float flightDuration = 0.f, FlightVariation variation = {}) noexcept
{
    if (!isFiniteVec3(start)) return {0.f, 0.f, 0.f};
    if (!isFiniteVec3(target) || !std::isfinite(t)) return start;
    t = std::clamp(t, 0.f, 1.f);
    const auto d = target - start;
    const float distance = std::sqrt(d.x*d.x+d.z*d.z);
    if (!std::isfinite(distance) || !std::isfinite(d.y)) return start;
    const Vec3 right = distance > .001f ? Vec3{-d.z / distance, 0.f, d.x / distance} : Vec3{1.f, 0.f, 0.f};
    const float altitude = arcAltitude(type, distance, variation);
    const float total = (std::isfinite(flightDuration) && flightDuration > 0.f) ? flightDuration : duration(type, start, target, variation);
    float travel = trajectoryProgress(type, t, total, variation);
    if (type == Type::Oreshnik) {
        if (t <= 0.f) return start;
        if (t >= 1.f) return target;
        const auto plan = oreshnikBallisticPlan(start.y, target.y, distance, variation);
        const auto pt = oreshnikBallisticEval(plan, double(t) * plan.totalDuration);
        const float fx = distance > .001f ? d.x / distance : 0.f;
        const float fz = distance > .001f ? d.z / distance : 0.f;
        const float uLat = distance > .001f ? std::clamp(float(pt.z / double(distance)), 0.f, 1.f) : t;
        const float lat = lateralOffset(type, distance, uLat, variation);
        return {
            start.x + fx * float(pt.z) + right.x * lat,
            float(pt.y),
            start.z + fz * float(pt.z) + right.z * lat
        };
    }
    if (type == Type::Zircon) {
        const float traveled = travel * distance;
        Vec3 result = start + d * travel + right * lateralOffset(type, distance, travel, variation);
        const float arcFrac = std::isfinite(variation.arcScale) ? std::clamp((variation.arcScale - .3f) / 1.35f, 0.f, 1.f) : .5f;
        // Low hypersonic sea-skimming cruise (22-26 m above water) with zero terminal
        // upward pop-up hump: smooth boost settle, flat skim, then shallow monotonic dive.
        const float cruiseSkim = 22.f + 4.f * arcFrac;
        const float settleLen = std::max(1.f, std::min(distance * .42f,
            std::max(240.f, std::abs(cruiseSkim - start.y) * 14.f)));
        const float settle = std::clamp(traveled / settleLen, 0.f, 1.f);
        const float sSmooth = settle * settle * settle * (10.f - 15.f * settle + 6.f * settle * settle);
        const float skimY = start.y + (cruiseSkim - start.y) * sSmooth;
        float diveLen = std::min(distance * .52f, 520.f);
        if (start.y > target.y + 15.f) {
            diveLen = std::max(diveLen, std::min(distance * .65f, (start.y - target.y) * 12.f));
        }
        const float rem = distance - traveled;
        float flatProfileY = skimY;
        if (rem < diveLen && diveLen > 1.f) {
            const float w = 1.f - rem / diveLen;
            // C1-smooth pitch-over from cruise altitude into a steady downward glide onto target.y.
            constexpr float kPitch = .35f;
            const float denom = 1.f - .5f * kPitch;
            const float diveFrac = w < kPitch ? (.5f * w * w / kPitch) / denom : (w - .5f * kPitch) / denom;
            flatProfileY = skimY + (target.y - skimY) * diveFrac;
        }
        // When shooting uphill toward an elevated island or fort, climb smoothly along the
        // chord with a gentle upper arch instead of dipping to sea level and spiking up late.
        const float uphillArch = std::min(38.f, std::max(12.f, distance * .014f)) + (arcFrac - .5f) * 2.f;
        const float uphillY = start.y + d.y * travel + 4.f * uphillArch * travel * (1.f - travel);
        const float uphillU = std::clamp((target.y - (cruiseSkim - 4.f)) / 16.f, 0.f, 1.f);
        const float uphillBlend = uphillU * uphillU * (3.f - 2.f * uphillU);
        const float skimProfileY = flatProfileY + (uphillY - flatProfileY) * uphillBlend;
        // At short range (< ~750 m), blend from one clean low direct arc into the sea-skim profile.
        const float directArcBase = start.y > target.y + 15.f
            ? std::min(6.f, distance * .022f)
            : std::clamp(distance * .045f, 11.f, 16.f);
        const float directArc = std::max(3.f, directArcBase + (arcFrac - .5f) * 1.5f);
        const float directY = start.y + d.y * travel + 4.f * directArc * travel * (1.f - travel);
        const float skimBlendU = std::clamp((distance - 300.f) / 450.f, 0.f, 1.f);
        const float skimBlend = skimBlendU * skimBlendU * (3.f - 2.f * skimBlendU);
        result.y = directY + (skimProfileY - directY) * skimBlend;
        return result;
    }
    if (type != Type::Kalibr) {
        travel = arcCurveParameter(type, d, right, distance, altitude, travel, variation);
        const float arc = arcProgress(type, travel, variation, distance);
        return start + d*travel + Vec3{0.f, 4.f*altitude*arc*(1.f-arc), 0.f} +
            right * lateralOffset(type, distance, travel, variation);
    }
    // True Newtonian cold launch: short canister mortar acceleration (0..ejectTime) imparting
    // real upward exit velocity vy0, followed by pure -g ballistic coast + thruster pitch-over
    // through apex (vy = 0) and visible gravity sag (vy < 0) until main booster ignition catches it.
    const float elapsedFlight = t * total;
    const float horizontal = std::sqrt(d.x*d.x + d.z*d.z);
    const float fx = horizontal > .001f ? d.x / horizontal : 0.f;
    const float fz = horizontal > .001f ? d.z / horizontal : 1.f;
    const Vec3 ejectVelocity = kalibrEjectionVelocity(fx, fz, variation, horizontal);
    const float ejectTime = std::max(1e-6f, kalibrEjectionDuration(variation));
    const float coastTime = kalibrCoastDuration(variation);
    const float pivotTime = std::max(1e-6f, kalibrPivotDuration(variation));
    const float pivotStart = kalibrPivotStart(variation);
    const float launchEnd = kalibrLaunchDuration(variation);
    const float mortarHeight = .5f * ejectVelocity.y * ejectTime;
    if (elapsedFlight < ejectTime) {
        const float u = elapsedFlight / ejectTime;
        const float elapsed = u * ejectTime;
        // Constant upward mortar acceleration (+vy0 / ejectTime), zero fake braking
        return start + Vec3{ejectVelocity.x * elapsed, mortarHeight * u * u,
                            ejectVelocity.z * elapsed};
    }
    const float lift = std::clamp(travel / (.16f + .03f * float(variation.arcPattern % 3u)), 0.f, 1.f);
    const float diveSpan = variation.cluster
        ? std::min(.22f, 480.f / std::max(1.f, distance))
        : (.42f + .04f * float(variation.arcPattern % 3u));
    const float dive = std::clamp((1.f-travel) / std::max(1e-6f, diveSpan), 0.f, 1.f);
    const float smoothLift = lift*lift*(3.f-2.f*lift);
    const float smoothDive = dive*dive*(3.f-2.f*dive);
    const Vec3 ejected = start + Vec3{ejectVelocity.x * ejectTime, mortarHeight,
                                     ejectVelocity.z * ejectTime};
    // Pure Newtonian ballistic freefall (-kalibrGravity) through coast & pitch-over:
    // decelerates to apex (vy = 0), hangs briefly, and visibly drops before main ignition.
    const float coast = std::clamp(elapsedFlight - ejectTime, 0.f, coastTime + pivotTime);
    const float pivot = std::clamp(elapsedFlight - pivotStart, 0.f, pivotTime);
    const float forward = kalibrStarterAcceleration * pivot*pivot*pivot / (6.f * pivotTime);
    const Vec3 drift{fx*forward, -.5f*kalibrGravity*coast*coast, fz*forward};
    const Vec3 raised = ejected + ejectVelocity * coast + drift;
    if (elapsedFlight < launchEnd) {
        return raised;
    }
    // Preserve velocity AND C2 vertical acceleration through main ignition
    // (matches y'(0) = exitVelocity.y < 0 and y''(0) = -kalibrGravity -> smooth booster catch, ZERO jerk!).
    const Vec3 exitVelocity{ejectVelocity.x + fx*kalibrStarterAcceleration*pivotTime*.5f,
                            ejectVelocity.y - kalibrGravity*(coastTime + pivotTime),
                            ejectVelocity.z + fz*kalibrStarterAcceleration*pivotTime*.5f};
    const float poweredAge = elapsedFlight - launchEnd;
    const float remaining = 1.f - travel;
    const float rem2 = remaining * remaining;
    const float carryH = poweredAge / (1.f + poweredAge / .35f) * rem2;
    constexpr float vyTau = .26f;
    const float vyCoeff = exitVelocity.y / vyTau - kalibrGravity;
    const float vyExp = std::exp(-poweredAge / vyTau);
    const float carryY = (vyTau * (exitVelocity.y + vyCoeff * vyTau) * (1.f - vyExp) -
                          vyCoeff * vyTau * poweredAge * vyExp) * rem2;
    const float cruiseBias = std::max(0.f, altitude - (raised.y - start.y) * .65f);
    return raised + (target-raised)*travel + Vec3{exitVelocity.x*carryH, carryY, exitVelocity.z*carryH} +
           Vec3{0.f, cruiseBias*smoothLift*smoothDive, 0.f} +
           right * lateralOffset(type, distance, travel, variation);
}

// The body rotates independently while ejection momentum carries its centre.
// Flight and collision continue to use position().
[[nodiscard]] inline Vec3 kalibrLaunchAxis(Vec3 start, Vec3 target, float elapsed, FlightVariation variation = {}) noexcept
{
    if (!isFiniteVec3(start) || !isFiniteVec3(target) || !std::isfinite(elapsed)) return {0.f, 1.f, 0.f};
    const Vec3 d = target - start;
    const float horizontal = std::sqrt(d.x*d.x + d.z*d.z);
    if (!std::isfinite(horizontal)) return {0.f, 1.f, 0.f};
    const float fx = horizontal > .001f ? d.x / horizontal : 0.f;
    const float fz = horizontal > .001f ? d.z / horizontal : 1.f;
    const float pivotDur = std::max(1e-6f, kalibrPivotDuration(variation));
    const float u = std::clamp((elapsed - kalibrPivotStart(variation)) / pivotDur, 0.f, 1.f);
    const float smooth = u*u*(3.f-2.f*u);
    const float angle = smooth * 1.57079632679f;
    const Vec3 launch = kalibrEjectionVelocity(fx, fz, variation, horizontal);
    const float launchLen = magnitude(launch);
    const Vec3 initial = (std::isfinite(launchLen) && launchLen > 1e-6f) ? launch * (1.f / launchLen) : Vec3{0.f, 1.f, 0.f};
    const Vec3 axis = initial * std::cos(angle) + Vec3{fx,0.f,fz} * std::sin(angle);
    const float axisLen = magnitude(axis);
    return (std::isfinite(axisLen) && axisLen > 1e-6f) ? axis * (1.f / axisLen) : initial;
}

// Length is along +z. Ring radius and fin positions are model-relative;
// renderer transforms these triangles into the missile's live orientation.
struct Vertex { Vec3 position; uint32_t color; };
[[nodiscard]] constexpr std::array<uint32_t, 12> materialShades(uint32_t color) noexcept
{
    constexpr std::array<unsigned, 12> light{230, 248, 255, 247, 224, 195, 170, 155, 162, 181, 202, 220};
    std::array<uint32_t, 12> shades{};
    for (unsigned i = 0; i < shades.size(); ++i) {
        const auto channel = [&](unsigned shift) noexcept { return (((color >> shift) & 255u) * light[i] / 255u) << shift; };
        shades[i] = 0xff000000u | channel(16) | channel(8) | channel(0);
    }
    return shades;
}
struct MassSpec
{
    float shellKg;
    float warheadKg;
    float fuelKg;
    float stage1ShellKg;
    float stage1FuelKg;
};

[[nodiscard]] constexpr MassSpec massSpec(Type type) noexcept
{
    switch (type) {
    // Oreshnik is a 2-stage IRBM: Stage 1 (3700 kg shell + 6400 kg propellant) lifts the stack
    // almost to apogee, then detaches; Stage 2 retains 1500 kg bus/fairing + 1800 kg upper burn + warhead.
    case Type::Oreshnik: return {5200.f, 1600.f, 8200.f, 3700.f, 6400.f};
    case Type::Shtorm:   return {420.f,  220.f,  260.f,  0.f,    0.f};
    case Type::Zircon:   return {1350.f, 400.f,  1750.f, 0.f,    0.f};
    case Type::Kinzhal:  return {1400.f, 500.f,  1900.f, 0.f,    0.f};
    case Type::Kalibr:
    default:             return {780.f,  450.f,  550.f,  0.f,    0.f};
    }
}

[[nodiscard]] inline float oreshnikStageSeparationAge(float duration, FlightVariation variation = {}) noexcept
{
    if (!std::isfinite(duration) || duration <= 0.f) return 1.8f;
    const float sepVar = variation.approachSeed
        ? (.90f + .20f * variationBit(variation.approachSeed, 7u))
        : 1.f;
    const float target = duration * .25f * sepVar;
    return std::clamp(target, 1.8f, std::max(1.8f, duration * .56f));
}

[[nodiscard]] constexpr float oreshnikStage2NozzleZ() noexcept { return 4.2f; }
[[nodiscard]] constexpr float oreshnikStage2CoastDuration() noexcept { return .22f; }
[[nodiscard]] constexpr float oreshnikStage2RampDuration() noexcept { return .28f; }
[[nodiscard]] inline float oreshnikStage2Throttle(float sinceSeparation) noexcept
{
    if (!std::isfinite(sinceSeparation) || sinceSeparation < oreshnikStage2CoastDuration()) return 0.f;
    const float u = std::clamp((sinceSeparation - oreshnikStage2CoastDuration()) / oreshnikStage2RampDuration(), 0.f, 1.f);
    return u * u * (3.f - 2.f * u);
}

[[nodiscard]] constexpr float noseTip(Type type) noexcept
{
    return type == Type::Oreshnik ? 15.f : type == Type::Zircon ? 6.8f : type == Type::Shtorm ? 6.f : type == Type::Kalibr ? 4.5f : type == Type::Patriot ? 4.6f : type == Type::Pantsir ? 3.6f : 5.3f;
}
[[nodiscard]] constexpr float tailTip(Type type) noexcept
{
    return type == Type::Shtorm ? -6.f : type == Type::Zircon ? -4.6f : type == Type::Kalibr ? -4.f : type == Type::Patriot ? -3.8f : type == Type::Pantsir ? -2.8f : -5.f;
}
[[nodiscard]] constexpr float bodyRadius(Type type) noexcept
{
    return type == Type::Oreshnik ? 1.55f : type == Type::Shtorm ? 1.05f : type == Type::Zircon ? .44f : type == Type::Kalibr ? .6f : type == Type::Patriot ? .52f : type == Type::Pantsir ? .38f : .72f;
}
[[nodiscard]] constexpr float outerRadius(Type type) noexcept
{
    return type == Type::Oreshnik ? bodyRadius(type) : type == Type::Shtorm ? 1.85f : type == Type::Zircon ? .95f : type == Type::Kalibr ? 1.65f : type == Type::Patriot ? .85f : type == Type::Pantsir ? .65f : 1.25f;
}
template<class Emit> inline void geometry(Type type, Emit emit)
{
    constexpr unsigned sides = 12;
    constexpr float tau = 6.283185307179586f;
    const bool cruise = type == Type::Kalibr;
    const bool heavy = type == Type::Shtorm;
    const bool ballistic = type == Type::Oreshnik;
    const bool waverider = type == Type::Zircon;
    const bool pantsir = type == Type::Pantsir;
    const bool patriot = type == Type::Patriot;
    // Stylized ballistic carrier, not a scale reconstruction. Keep the tail
    // at -5 so the existing motor emitter remains attached to the model.
    const std::array<float, 6> z = ballistic ? std::array<float,6>{tailTip(type),-4.5f,5.f,9.f,12.5f,noseTip(type)}
                                  : waverider ? std::array<float,6>{tailTip(type),-3.7f,-.2f,2.9f,4.9f,noseTip(type)}
                                  : heavy ? std::array<float,6>{tailTip(type),-5.2f,-.5f,3.f,5.2f,noseTip(type)}
                                  : cruise ? std::array<float,6>{tailTip(type),-3.4f,-.4f,2.2f,4.f,noseTip(type)}
                                  : pantsir ? std::array<float,6>{tailTip(type),-1.0f,-.45f,1.8f,2.85f,noseTip(type)}
                                  : patriot ? std::array<float,6>{tailTip(type),-3.1f,-.2f,2.4f,3.8f,noseTip(type)}
                                          : std::array<float,6>{tailTip(type),-4.3f,-.4f,2.4f,4.5f,noseTip(type)};
    const float body = bodyRadius(type);
    const std::array<float, 6> radius = ballistic ? std::array<float,6>{1.2f,body,body,1.48f,.9f,0.f}
                                       : waverider ? std::array<float,6>{.32f,body,body,.42f,.24f,0.f}
                                       : heavy ? std::array<float,6>{.7f,body,body,body,.62f,0.f}
                                       : cruise ? std::array<float,6>{.42f,body,body,body,.28f,0.f}
                                       : pantsir ? std::array<float,6>{.42f,.45f,.23f,.23f,.16f,0.f}
                                       : patriot ? std::array<float,6>{.40f,body,body,body,.32f,0.f}
                                               : std::array<float,6>{.46f,body,body,body,.38f,0.f};
    static constexpr auto tail = materialShades(0xff667072u);
    static constexpr auto kinzhalBody = materialShades(0xff737c78u);
    static constexpr auto kinzhalAft = materialShades(0xff59645fu);
    static constexpr auto kinzhalNose = materialShades(0xff4b5651u);
    static constexpr auto kalibrBody = materialShades(0xff747e6cu);
    static constexpr auto kalibrAft = materialShades(0xff626c5cu);
    static constexpr auto kalibrNose = materialShades(0xff515d4du);
    static constexpr auto shtormBody = materialShades(0xff485765u);
    static constexpr auto shtormAft = materialShades(0xff354351u);
    static constexpr auto shtormNose = materialShades(0xff253543u);
    static constexpr auto ballisticBody = materialShades(0xff777d6bu);
    static constexpr auto ballisticAft = materialShades(0xff5c6455u);
    static constexpr auto ballisticNose = materialShades(0xff60695du);
    static constexpr auto zirconBody = materialShades(0xff5b6773u);
    static constexpr auto zirconAft = materialShades(0xff3e4954u);
    static constexpr auto zirconNose = materialShades(0xff778490u);
    static constexpr auto pantsirBody = materialShades(0xff9ea8a4u);
    static constexpr auto pantsirAft = materialShades(0xff47524au);
    static constexpr auto pantsirNose = materialShades(0xff38413eu);
    static constexpr auto patriotBody = materialShades(0xff8c928au);
    static constexpr auto patriotAft = materialShades(0xff5b615bu);
    static constexpr auto patriotNose = materialShades(0xff6b726bu);
    const auto point = [&](unsigned ring, unsigned side) {
        const float a = tau * float(side % sides) / float(sides);
        const float xScale = waverider ? 1.08f : 1.f;
        const float yScale = waverider ? .76f : 1.f;
        return Vec3{radius[ring]*xScale*std::cos(a), radius[ring]*yScale*std::sin(a), z[ring]};
    };
    for (unsigned ring=0; ring+1<z.size(); ++ring)
        for (unsigned side=0; side<sides; ++side) {
            const auto &shades = ring == 0 ? (pantsir ? pantsirAft : tail) : ring >= 3 ?
                (ballistic ? ballisticNose : waverider ? zirconNose : heavy ? shtormNose : cruise ? kalibrNose : pantsir ? pantsirNose : patriot ? patriotNose : kinzhalNose) : ring == 1 ?
                (ballistic ? ballisticAft : waverider ? zirconAft : heavy ? shtormAft : cruise ? kalibrAft : pantsir ? pantsirAft : patriot ? patriotAft : kinzhalAft) : (ballistic ? ballisticBody : waverider ? zirconBody : heavy ? shtormBody : cruise ? kalibrBody : pantsir ? pantsirBody : patriot ? patriotBody : kinzhalBody);
            const uint32_t nearColor = shades[side], nextColor = shades[(side+1)%sides];
            const Vertex a{point(ring,side),nearColor}, b{point(ring,side+1),nextColor};
            const Vertex c{point(ring+1,side+1),nextColor}, d{point(ring+1,side),nearColor};
            emit(a,b,c);
            if (ring+2 < z.size()) {
                emit(a,c,d);
            } else {
                // Spend the redundant tip triangle on a shaded, recessed
                // game-art cavity instead of a flat disk. Keep its outer rim,
                // tail attachment point and the exact triangle budget.
                constexpr uint32_t inside = 0xff091016u;
                constexpr uint32_t rim = 0xff465052u;
                emit(Vertex{{0.f,0.f,z.front()+radius.front()*.48f},inside},
                     Vertex{point(0,side+1),rim}, Vertex{point(0,side),rim});
            }
        }
    // 3D beveled wedge fin (non-coplanar left/right faces + aft edge) to eliminate
    // double-sided z-fighting flicker and bright flat-strip appearance.
    const auto emitWedgeFin = [&](float angle, float root, float span,
                                  float zFwd, float zAft, float zTip, float halfThick,
                                  uint32_t cFwd, uint32_t cAft, uint32_t cTip) {
        const Vec3 rad{std::cos(angle), std::sin(angle), 0.f};
        const Vec3 tan{-std::sin(angle), std::cos(angle), 0.f};
        const Vec3 pFwd = rad * root + Vec3{0.f, 0.f, zFwd};
        const Vec3 pAftL = rad * root + tan * halfThick + Vec3{0.f, 0.f, zAft};
        const Vec3 pAftR = rad * root - tan * halfThick + Vec3{0.f, 0.f, zAft};
        const Vec3 pTip = rad * span + Vec3{0.f, 0.f, zTip};
        emit(Vertex{pFwd, cFwd}, Vertex{pAftL, cAft}, Vertex{pTip, cTip});
        emit(Vertex{pFwd, cFwd}, Vertex{pTip, cTip}, Vertex{pAftR, cAft});
        emit(Vertex{pAftR, cAft}, Vertex{pTip, cTip}, Vertex{pAftL, cAft});
    };
    if (pantsir) {
        for (unsigned fin = 0; fin < 4u; ++fin) {
            const float a = tau * float(fin) / 4.f;
            emitWedgeFin(a, .41f, .72f, -1.55f, -2.72f, -2.65f, .025f, 0xff5a665eu, 0xff3b443eu, 0xff6b7870u);
            emitWedgeFin(a, .21f, .38f, 2.42f, 1.92f, 1.98f, .018f, 0xff808a86u, 0xff5a6360u, 0xff949e9au);
        }
    } else if (waverider) {
        for (unsigned fin = 0; fin < 4u; ++fin) {
            const float a = tau * float(fin) / 4.f + tau * .125f;
            emitWedgeFin(a, body * .86f, outerRadius(type), -2.5f, -4.3f, -4.1f, .032f, 0xff586572u, 0xff36404au, 0xff6e7c8au);
        }
    } else if (ballistic) {
        // Dark scorched interstage separation collar between Stage 1 (z=-5..5) and Stage 2 (z=5..15)
        // plus 4 stubby aft booster stabilizer fins.
        for (unsigned side = 0; side < sides; ++side) {
            const float a0 = tau * float(side) / float(sides);
            const float a1 = tau * float((side + 1u) % sides) / float(sides);
            const float rCollar = body * 1.02f;
            const Vec3 p0{rCollar * std::cos(a0), rCollar * std::sin(a0), 4.65f};
            const Vec3 p1{rCollar * std::cos(a1), rCollar * std::sin(a1), 4.65f};
            const Vec3 p2{rCollar * std::cos(a1), rCollar * std::sin(a1), 5.35f};
            const Vec3 p3{rCollar * std::cos(a0), rCollar * std::sin(a0), 5.35f};
            constexpr uint32_t collarDark = 0xff222826u;
            constexpr uint32_t collarEdge = 0xff343c38u;
            emit(Vertex{p0, collarDark}, Vertex{p1, collarDark}, Vertex{p2, collarEdge});
            emit(Vertex{p0, collarDark}, Vertex{p2, collarEdge}, Vertex{p3, collarEdge});
        }
        for (unsigned fin = 0; fin < 4u; ++fin) {
            const float a = tau * float(fin) / 4.f + tau * .125f;
            emitWedgeFin(a, body * .96f, body * 1.38f, -2.4f, -4.6f, -4.4f, .055f, 0xff464f42u, 0xff2f362du, 0xff586254u);
        }
    } else for (unsigned fin=0; fin<(ballistic ? 0u : 4u); ++fin) {
        const float a = tau * float(fin) / 4.f;
        const float root = heavy ? .96f : cruise ? .54f : patriot ? .48f : .65f;
        const float span = outerRadius(type);
        const float forward = heavy ? -3.1f : cruise ? -.2f : patriot ? -2.2f : -2.7f;
        const float aft = heavy ? -5.2f : patriot ? -3.6f : -3.9f;
        const float tip = heavy ? -4.9f : patriot ? -3.3f : -3.5f;
        const float thick = heavy ? .065f : .042f;
        emitWedgeFin(a, root, span, forward, aft, tip, thick,
                     heavy ? 0xff4e5f6bu : 0xff6d7774u,
                     heavy ? 0xff364550u : 0xff525b59u,
                     heavy ? 0xff627480u : 0xff808a86u);
    }
}

// Detached Oreshnik Stage 1 booster (z = -5.0 .. +5.0) with scorched hollow interstage cavity.
template<class Emit> inline void oreshnikStage1Geometry(Emit emit)
{
    constexpr unsigned sides = 12;
    constexpr float tau = 6.283185307179586f;
    const float body = bodyRadius(Type::Oreshnik);
    const std::array<float, 4> z{-5.f, -4.5f, 4.65f, 5.15f};
    const std::array<float, 4> radius{1.2f, body, body, body * .98f};
    static constexpr auto tail = materialShades(0xff667072u);
    static constexpr auto aft = materialShades(0xff5c6455u);
    static constexpr auto collar = materialShades(0xff252b28u);
    const auto pt = [&](unsigned ring, unsigned side) {
        const float a = tau * float(side % sides) / float(sides);
        return Vec3{radius[ring] * std::cos(a), radius[ring] * std::sin(a), z[ring]};
    };
    for (unsigned ring = 0; ring + 1 < z.size(); ++ring) {
        const auto &sh = ring == 0 ? tail : ring == 2 ? collar : aft;
        for (unsigned side = 0; side < sides; ++side) {
            const uint32_t c0 = sh[side], c1 = sh[(side + 1u) % sides];
            const Vertex a{pt(ring, side), c0}, b{pt(ring, side + 1u), c1};
            const Vertex c{pt(ring + 1u, side + 1u), c1}, d{pt(ring + 1u, side), c0};
            emit(a, b, c);
            emit(a, c, d);
        }
    }
    constexpr uint32_t inside = 0xff091016u, rim = 0xff40484au;
    for (unsigned side = 0; side < sides; ++side) {
        // Aft nozzle cavity
        emit(Vertex{{0.f, 0.f, -4.42f}, inside}, Vertex{pt(0, side + 1u), rim}, Vertex{pt(0, side), rim});
        // Forward interstage hollow cavity
        emit(Vertex{{0.f, 0.f, 4.15f}, inside}, Vertex{pt(3, side), rim}, Vertex{pt(3, side + 1u), rim});
    }
    for (unsigned fin = 0; fin < 4u; ++fin) {
        const float a = tau * float(fin) / 4.f + tau * .125f;
        const Vec3 rad{std::cos(a), std::sin(a), 0.f};
        const Vec3 tan{-std::sin(a), std::cos(a), 0.f};
        const Vec3 pFwd = rad * (body * .96f) + Vec3{0.f, 0.f, -2.4f};
        const Vec3 pAftL = rad * (body * .96f) + tan * .055f + Vec3{0.f, 0.f, -4.6f};
        const Vec3 pAftR = rad * (body * .96f) - tan * .055f + Vec3{0.f, 0.f, -4.6f};
        const Vec3 pTip = rad * (body * 1.38f) + Vec3{0.f, 0.f, -4.4f};
        emit(Vertex{pFwd, 0xff464f42u}, Vertex{pAftL, 0xff2f362du}, Vertex{pTip, 0xff586254u});
        emit(Vertex{pFwd, 0xff464f42u}, Vertex{pTip, 0xff586254u}, Vertex{pAftR, 0xff2f362du});
        emit(Vertex{pAftR, 0xff2f362du}, Vertex{pTip, 0xff586254u}, Vertex{pAftL, 0xff2f362du});
    }
}

// Detached Oreshnik Stage 2 upper bus & warhead fairing (z = +4.2 .. +15.0, nose stays at +15.0).
template<class Emit> inline void oreshnikStage2Geometry(Emit emit)
{
    constexpr unsigned sides = 12;
    constexpr float tau = 6.283185307179586f;
    const std::array<float, 5> z{oreshnikStage2NozzleZ(), 5.0f, 9.0f, 12.5f, noseTip(Type::Oreshnik)};
    const std::array<float, 5> radius{.95f, 1.50f, 1.48f, .90f, 0.f};
    static constexpr auto nozzle = materialShades(0xff5a6365u);
    static constexpr auto bodySh = materialShades(0xff777d6bu);
    static constexpr auto noseSh = materialShades(0xff60695du);
    const auto pt = [&](unsigned ring, unsigned side) {
        const float a = tau * float(side % sides) / float(sides);
        return Vec3{radius[ring] * std::cos(a), radius[ring] * std::sin(a), z[ring]};
    };
    for (unsigned ring = 0; ring + 1 < z.size(); ++ring) {
        const auto &sh = ring == 0 ? nozzle : ring >= 2 ? noseSh : bodySh;
        for (unsigned side = 0; side < sides; ++side) {
            const uint32_t c0 = sh[side], c1 = sh[(side + 1u) % sides];
            const Vertex a{pt(ring, side), c0}, b{pt(ring, side + 1u), c1};
            const Vertex c{pt(ring + 1u, side + 1u), c1}, d{pt(ring + 1u, side), c0};
            emit(a, b, c);
            if (ring + 2 < z.size()) {
                emit(a, c, d);
            } else {
                constexpr uint32_t inside = 0xff091016u, rim = 0xff465052u;
                emit(Vertex{{0.f, 0.f, z.front() + radius.front() * .42f}, inside},
                     Vertex{pt(0, side + 1u), rim}, Vertex{pt(0, side), rim});
            }
        }
    }
}

inline void applyWaterRicochetWear(Vertex &v, Type type, bool oreshnikUpperStage,
                                   uint32_t dentHits, uint32_t shotSeed) noexcept
{
    if (dentHits == 0u || !isFiniteVec3(v.position)) return;
    const uint32_t hits = std::min(3u, dentHits);
    const float zNose = noseTip(type);
    const float zTail = oreshnikUpperStage ? oreshnikStage2NozzleZ() : tailTip(type);
    const float len = std::max(0.75f, zNose - zTail);
    const float rBody = std::max(0.08f, bodyRadius(type));

    auto hash01 = [](uint32_t seed, uint32_t salt) -> float {
        uint32_t h = seed ^ (salt * 0x9e3779b9u);
        h ^= h >> 16;
        h *= 0x7feb352du;
        h ^= h >> 15;
        h *= 0x846ca68bu;
        h ^= h >> 16;
        return float(h & 0x00ffffffu) * (1.0f / 16777215.0f);
    };

    const float rXY = std::hypot(v.position.x, v.position.y);
    if (rXY < 1.e-4f) return;
    // Preserve thin control fins and outer strakes without radial pinching; only
    // cylindrical/conical fuselage skin within 1.06 * rBody undergoes denting.
    const bool isFuselageSkin = rXY <= rBody * 1.06f;
    const float theta = std::atan2(v.position.y, v.position.x);
    const float baseAzimuth = -1.5707963f + (hash01(shotSeed, 0x31a9c5d1u) - 0.5f) * 0.95f;

    float troughTotal = 0.0f;
    float ridgeTotal = 0.0f;
    float scuffTotal = 0.0f;

    for (uint32_t i = 0; i < hits; ++i)
    {
        const uint32_t salt = 0x51a9d317u + i * 0x1b873593u;
        const float az = baseAzimuth + (float(i) - 0.5f * float(hits - 1u)) * 0.42f +
            (hash01(shotSeed, salt ^ 0x11u) - 0.5f) * 0.18f;
        const float cosAz = std::cos(theta - az);
        if (cosAz <= 0.18f) continue;

        const float angFactor = std::clamp((cosAz - 0.18f) / 0.82f, 0.0f, 1.0f);
        const float zCenter = zTail + len * (0.30f + 0.46f * hash01(shotSeed, salt ^ 0x23u));
        const float zHalfSpan = len * (0.17f + 0.07f * hash01(shotSeed, salt ^ 0x37u));
        const float dz = (v.position.z - zCenter) / std::max(0.12f, zHalfSpan);
        if (std::abs(dz) >= 1.45f) continue;

        const float axial = std::exp(-dz * dz * 1.65f);
        const float core = angFactor * angFactor * axial;
        const float shoulder = std::max(0.0f, angFactor * (1.0f - angFactor) * 3.4f - 0.25f) * axial;
        troughTotal += core * (0.068f + 0.020f * float(i == 0u));
        ridgeTotal += shoulder * 0.018f;

        const float streakPhase = theta * 17.0f + (v.position.z - zTail) * (4.2f / std::max(0.5f, rBody)) +
            hash01(shotSeed, salt ^ 0x4du) * 6.2831853f;
        const float streak = 0.58f + 0.42f * std::sin(streakPhase) * std::cos(streakPhase * 0.63f + dz * 2.1f);
        scuffTotal = std::max(scuffTotal, std::clamp(angFactor * axial * (0.65f + 0.55f * streak), 0.0f, 1.0f));
    }

    if (isFuselageSkin && (troughTotal > 1.e-4f || ridgeTotal > 1.e-4f))
    {
        const float radialDelta = std::clamp(troughTotal, 0.0f, 0.155f) - std::clamp(ridgeTotal, 0.0f, 0.024f);
        const float scale = std::clamp(1.0f - radialDelta, 0.80f, 1.024f);
        v.position.x *= scale;
        v.position.y *= scale;
    }

    if (scuffTotal > 0.08f)
    {
        const float wear = std::clamp((scuffTotal - 0.08f) / 0.92f, 0.0f, 1.0f);
        const float creaseShadow = std::clamp(troughTotal * 5.2f, 0.0f, 0.78f);
        const float edgePolish = std::clamp(wear * (1.0f - 0.65f * creaseShadow) + ridgeTotal * 8.0f, 0.0f, 1.0f);
        const float metalR = 82.0f + 96.0f * edgePolish - 24.0f * creaseShadow;
        const float metalG = 88.0f + 101.0f * edgePolish - 24.0f * creaseShadow;
        const float metalB = 96.0f + 108.0f * edgePolish - 22.0f * creaseShadow;
        const float blend = std::clamp(wear * (0.46f + 0.28f * edgePolish), 0.0f, 0.74f);

        const float origR = float((v.color >> 16) & 255u);
        const float origG = float((v.color >> 8) & 255u);
        const float origB = float(v.color & 255u);
        const uint32_t outR = uint32_t(std::clamp(origR + (metalR - origR) * blend, 0.0f, 255.0f) + 0.5f);
        const uint32_t outG = uint32_t(std::clamp(origG + (metalG - origG) * blend, 0.0f, 255.0f) + 0.5f);
        const uint32_t outB = uint32_t(std::clamp(origB + (metalB - origB) * blend, 0.0f, 255.0f) + 0.5f);
        v.color = (v.color & 0xff000000u) | (outR << 16) | (outG << 8) | outB;
    }
}

}

namespace apogee { using namespace storm::ship::phonk::missile; }
