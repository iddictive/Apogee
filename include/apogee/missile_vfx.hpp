#pragma once

// Portable zero-dependency C++20 missile VFX state, spatial cohort smoke emitter,
// Prandtl-Glauert Mach shock cone, volumetric exhaust/plasma metadata, PAC-3 divert
// burst, launch steam, explosion flash, and water-entry splash crown generator.
//
// Outputs tightly packed 80-byte Sprite records matching include/apogee/metal/missile_vfx_shaders.hpp
// (or any WebGL2 / Vulkan / D3D12 consumer). Zero Apple-only or GPU framework dependencies.

#include "profiles.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

namespace apogee::vfx
{

enum class VfxType : uint32_t
{
    Kinzhal = 0u,
    Kalibr = 1u,
    Interceptor = 2u,
    Shtorm = 3u,
    Fragment = 4u,
    OreshnikCarrier = 5u,
    OreshnikReentry = 6u,
    Patriot = 7u,
    KalibrEject = 8u,
    ShockCone = 9u,
    WaterSplash = 10u
};

struct Vec4
{
    float x = 0.f;
    float y = 0.f;
    float z = 0.f;
    float w = 0.f;
};

/// Exact 80-byte GPU instance layout matching metal::missileVfxMSL struct S.
/// params.z encodes primitive mode:
///   0 = soft alpha-blended wispy smoke/splash sprite (billboard quad)
///   1 = 2D rocket plume / throat glow fallback (billboard quad)
///   2 = launch / ignition / contact flash (billboard quad)
///   3 = distant reentry streak (billboard quad)
///   4 = 3D raymarched Prandtl-Glauert Mach vapor cone (unit box)
///   5 = 3D raymarched rocket exhaust plume or PAC-3 divert jet (unit box)
///   6 = 3D raymarched detached bow-shock reentry plasma sheath (unit box)
struct Sprite
{
    Vec4 positionSize{};
    Vec4 axisLength{};
    Vec4 params{};
    Vec4 color{};
    Vec4 bend{};
};
static_assert(sizeof(Sprite) == 80, "Missile VFX Sprite must stay 80 bytes for GPU parity");

/// Optional finite capacity limits (0 = unlimited).
struct Budget
{
    std::size_t headLimit = 0u;
    std::size_t cohortLimit = 0u;
    std::size_t flashLimit = 0u;
};

/// Rendered output split into depth-sorted billboard sprites and 3D volume boxes.
struct PreparedFrame
{
    std::vector<Sprite> sprites{};
    std::vector<float> spriteDistSq{};
    std::size_t spriteCount = 0u;
    std::size_t volumeCount = 0u;
};

struct JetLook
{
    float length = 1.f;
    float opacity = 1.f;
    float formation = 0.f;
};

[[nodiscard]] inline JetLook jetLook(float speed, float age) noexcept
{
    const auto ease = [](float x) noexcept {
        if (!std::isfinite(x)) return 0.f;
        x = std::clamp(x, 0.f, 1.f);
        return x * x * (3.f - 2.f * x);
    };
    const float drive = ease((speed - 40.f) / 620.f);
    const float rise = ease(age / 0.48f);
    return {0.55f + 0.45f * drive * rise, 0.68f + 0.32f * rise, drive * rise};
}

namespace detail
{
[[nodiscard]] constexpr float dot3(Vec3 a, Vec3 b) noexcept { return a.x * b.x + a.y * b.y + a.z * b.z; }
[[nodiscard]] constexpr Vec3 cross3(Vec3 a, Vec3 b) noexcept
{
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
[[nodiscard]] constexpr float lengthSq3(Vec3 v) noexcept { return dot3(v, v); }
[[nodiscard]] inline float length3(Vec3 v) noexcept { return std::sqrt(lengthSq3(v)); }
[[nodiscard]] inline bool finite3(Vec3 v) noexcept
{
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}
[[nodiscard]] inline Vec3 normalize3(Vec3 v, Vec3 fallback = {0.f, 1.f, 0.f}) noexcept
{
    if (!finite3(v)) return fallback;
    const float len = length3(v);
    if (!std::isfinite(len) || len < 1.e-5f) return fallback;
    return v * (1.f / len);
}
[[nodiscard]] constexpr float hashUnit(uint32_t seed, uint32_t salt) noexcept
{
    uint32_t h = seed + salt;
    h ^= h >> 16;
    h *= 0x7feb352du;
    h ^= h >> 15;
    h *= 0x846ca68bu;
    h ^= h >> 16;
    return float(h & 65535u) / 65535.f;
}
} // namespace detail

class MissileTrailVfx
{
public:
    struct Puff
    {
        Vec3 origin{0.f, 0.f, 0.f};
        Vec3 drift{0.f, 0.f, 0.f};
        Vec3 axis{0.f, 0.f, 0.f};
        double birth = 0.0;
        float life = 1.f;
        float size = 1.f;
        float seed = 0.f;
        float density = 1.f;
        VfxType type = VfxType::Kinzhal;
    };

    struct Flash
    {
        Vec3 position{0.f, 0.f, 0.f};
        double birth = 0.0;
        VfxType type = VfxType::Kinzhal;
    };

    static constexpr std::size_t cohortCount = 9u;
    static constexpr std::size_t spatialHashSize = 2048u;

    MissileTrailVfx() = default;

    void setBudget(Budget b) noexcept { budget_ = b; }
    [[nodiscard]] Budget budget() const noexcept { return budget_; }

    /// Advance simulation clock once per frame (in seconds) and clear per-frame heads.
    void beginFrame(float dt)
    {
        if (std::isfinite(dt) && dt > 0.f) {
            clock_ += double(dt);
            reentryClock_ = std::fmod(reentryClock_ + double(dt), 1024.0);
            std::erase_if(flashes_, [&](const Flash &f) { return clock_ - f.birth >= 0.45; });
            if (clock_ - lastEmission_ >= 8.0) {
                for (auto &c : cohorts_) {
                    c.second = INT64_MIN;
                    c.puffs.clear();
                }
                spatialGrid_ = {};
                count_ = 0u;
                flashes_.clear();
            }
        }
        heads_.clear();
        secondaryCount_ = 0u;
        shockCount_ = 0u;
        divertCount_ = 0u;
    }

    void clear()
    {
        for (auto &c : cohorts_) {
            c.second = INT64_MIN;
            c.puffs.clear();
        }
        spatialGrid_ = {};
        count_ = 0u;
        heads_.clear();
        flashes_.clear();
        secondaryCount_ = 0u;
        shockCount_ = 0u;
        divertCount_ = 0u;
        clock_ = 0.0;
        lastEmission_ = -100.0;
    }

    [[nodiscard]] std::size_t storedCount() const noexcept { return count_; }
    [[nodiscard]] std::size_t activeHeadCount() const noexcept { return heads_.size(); }
    [[nodiscard]] std::size_t flashCount() const noexcept { return flashes_.size(); }
    [[nodiscard]] std::size_t shockCount() const noexcept { return shockCount_; }
    [[nodiscard]] std::size_t divertCount() const noexcept { return divertCount_; }
    [[nodiscard]] double clockSeconds() const noexcept { return clock_; }
    [[nodiscard]] bool hasVisible() const noexcept
    {
        return !heads_.empty() ||
               (count_ != 0u && (clock_ - lastEmission_) < 8.0) ||
               (!flashes_.empty() && (clock_ - lastEmission_) < 0.45);
    }

    void burstFlash(Vec3 position, VfxType type)
    {
        if (!detail::finite3(position)) return;
        if (budget_.flashLimit != 0u && flashes_.size() >= budget_.flashLimit) return;
        lastEmission_ = clock_;
        flashes_.push_back({position, clock_, type});
    }

    /// One-shot launch/ignition cloud in world space.
    void burst(Vec3 position, VfxType type)
    {
        if (!detail::finite3(position)) return;
        burstFlash(position, type);
        const int puffCount = type == VfxType::Interceptor ? 6 : (type == VfxType::Kalibr ? 8 : 12);
        for (int i = 0; i < puffCount; ++i) {
            const float a = random() * 6.2831853f;
            const float speed = 2.f + random() * 5.f;
            Puff p{};
            p.origin = position + Vec3{std::cos(a), random() * 0.5f, std::sin(a)} * (random() * 3.f);
            p.drift = {std::cos(a) * speed, 1.f + random() * 3.f, std::sin(a) * speed};
            p.birth = clock_;
            p.life = type == VfxType::Interceptor ? 1.4f : 2.8f;
            const float baseSize = type == VfxType::Interceptor ? 1.1f
                                 : (type == VfxType::Kinzhal ? 3.5f
                                 : (type == VfxType::Kalibr ? 1.25f : 2.2f));
            p.size = baseSize * (0.8f + random() * 0.4f);
            p.seed = random() * 6.2831853f;
            p.type = type;
            store(p);
        }
    }

    /// Water-entry splash crown + geyser column + sea-surface base surge ring.
    /// entryDirection.y > 0.25 emits an upward blowout plume; otherwise kinetic water entry.
    void waterSplash(Vec3 position, Vec3 entryDirection, float scale)
    {
        if (!detail::finite3(position) || !std::isfinite(scale) || scale <= 0.f) return;
        const float s = std::clamp(scale, 0.45f, 16.0f);
        lastEmission_ = clock_;

        Vec3 dir = detail::finite3(entryDirection)
            ? detail::normalize3(entryDirection, {0.f, 1.f, 0.f})
            : Vec3{0.f, 1.f, 0.f};
        const bool blastPlume = dir.y > 0.25f;
        Vec3 fwd = detail::normalize3({dir.x, 0.f, dir.z}, {1.f, 0.f, 0.f});
        const Vec3 side{-fwd.z, 0.f, fwd.x};
        const float sinTheta = blastPlume ? 1.f : std::clamp(-dir.y, 0.02f, 1.f);
        const float steep = blastPlume ? 1.f : std::clamp((sinTheta - 0.08f) / 0.64f, 0.f, 1.f);
        const float steepSmooth = steep * steep * (3.f - 2.f * steep);

        const float velScale = std::pow(s, 0.62f);
        const float lifeScale = std::clamp(std::pow(s, 0.35f), 0.85f, 2.3f);
        const float alphaScale = blastPlume ? 0.26f : 0.28f;

        if (blastPlume || steepSmooth > 0.18f) {
            const float colScale = blastPlume ? 1.f : (0.25f + 0.75f * steepSmooth);
            const Vec3 colAxis = blastPlume
                ? Vec3{0.f, 1.f, 0.f}
                : detail::normalize3(Vec3{0.f, 1.f, 0.f} + fwd * ((1.f - steepSmooth) * 0.55f), {0.f, 1.f, 0.f});
            const int columnCount = blastPlume
                ? std::clamp(int(6.f + s * 0.65f), 6, 12)
                : std::clamp(int(5.f + s * 0.5f), 5, 10);
            for (int i = 0; i < columnCount; ++i) {
                const float f = float(i) / float(std::max(1, columnCount - 1));
                const float a = random() * 6.2831853f;
                const float radial = (0.08f + 0.38f * (1.f - f)) * s;
                Puff p{};
                p.origin = position + Vec3{std::cos(a) * radial, 0.20f + f * 2.6f * s * colScale, std::sin(a) * radial};
                const float up = (9.5f + 13.5f * f + random() * 3.5f) * velScale * colScale;
                p.drift = colAxis * up + Vec3{std::cos(a) * 1.4f * velScale, 0.f, std::sin(a) * 1.4f * velScale};
                p.axis = colAxis * (1.6f + 0.45f * f);
                p.birth = clock_ + double(i) * 0.012;
                p.life = (1.30f + 0.75f * f + 0.25f * random()) * lifeScale * (0.55f + 0.45f * colScale);
                p.size = (1.85f + 1.35f * (1.f - f * 0.30f)) * s * (0.85f + 0.3f * random());
                p.seed = random() * 6.2831853f;
                p.density = blastPlume ? 1.12f : 1.25f;
                p.type = VfxType::WaterSplash;
                store(p);
            }
        }

        if (!blastPlume && steepSmooth < 0.85f) {
            const float shallow = 1.f - steepSmooth;
            const int wakeCount = std::clamp(int(6.f + s * 0.4f), 6, 10);
            for (int i = 0; i < wakeCount; ++i) {
                const float f = float(i) / float(std::max(1, wakeCount - 1));
                const float fan = ((random() - 0.5f) * 0.75f) * shallow;
                const Vec3 sprayDir = detail::normalize3(
                    fwd * (0.82f + 0.25f * shallow) + side * fan +
                    Vec3{0.f, 0.28f + 0.24f * steepSmooth + 0.15f * random(), 0.f},
                    {0.f, 1.f, 0.f});
                const float spd = (9.5f + 12.5f * f + random() * 4.f) * velScale * (0.75f + 0.45f * shallow);
                Puff p{};
                p.origin = position + fwd * (f * 4.5f * s * shallow) + side * (fan * 1.5f * s) + Vec3{0.f, 0.25f, 0.f};
                p.drift = sprayDir * spd;
                p.axis = sprayDir * (1.55f + 0.35f * f);
                p.birth = clock_ + double(i) * 0.012;
                p.life = (1.0f + 0.55f * random()) * lifeScale;
                p.size = (1.15f + 0.95f * f) * s;
                p.seed = random() * 6.2831853f;
                p.density = 1.02f;
                p.type = VfxType::WaterSplash;
                store(p);
            }
        }

        // Expanding crown / base surge ring.
        const int crownCount = blastPlume
            ? std::clamp(int(7.f + s * 0.7f), 7, 15)
            : std::clamp(int(5.f + 4.f * steepSmooth), 5, 10);
        for (int i = 0; i < crownCount; ++i) {
            const float a = (float(i) / float(crownCount)) * 6.2831853f + (random() - 0.5f) * 0.35f;
            const Vec3 outDir{std::cos(a), 0.f, std::sin(a)};
            const float fwdBias = blastPlume ? 0.f : (1.f - steepSmooth) * 4.5f;
            const float horizSpeed = (4.5f + 6.5f * random()) * velScale;
            const float vertSpeed = (4.2f + 4.8f * random()) * velScale * (0.45f + 0.55f * steepSmooth);
            Puff p{};
            p.origin = position + outDir * ((1.1f + 1.6f * random()) * s) + Vec3{0.f, 0.35f, 0.f};
            p.drift = outDir * horizSpeed + fwd * (fwdBias * velScale) + Vec3{0.f, vertSpeed, 0.f};
            p.axis = detail::normalize3(outDir * 0.75f + fwd * (fwdBias * 0.12f) + Vec3{0.f, 0.75f, 0.f}, {0.f, 1.f, 0.f}) * 1.35f;
            p.birth = clock_ + double(i % 3) * 0.016;
            p.life = (1.1f + 0.55f * random()) * lifeScale;
            p.size = (1.35f + 0.9f * random()) * s;
            p.seed = random() * 6.2831853f;
            p.density = alphaScale / 0.28f;
            p.type = VfxType::WaterSplash;
            store(p);
        }
    }

    /// Emit smoke/steam trail puffs along an observed travel segment (up to 24 samples).
    void emitSegment(Vec3 from, Vec3 to, float dt, VfxType type, float visualLag = 0.f)
    {
        if (type == VfxType::OreshnikReentry) return;
        if (!detail::finite3(from) || !detail::finite3(to) || !std::isfinite(dt) || dt <= 0.f ||
            !std::isfinite(visualLag) || visualLag < 0.f || visualLag >= 8.f) {
            return;
        }
        const double visualEnd = clock_ - double(visualLag);
        const float length = detail::length3(to - from);
        if (!std::isfinite(length)) return;
        const float speed = length / dt;
        if (!std::isfinite(speed) || speed < 2.f) return;

        const bool eject = type == VfxType::KalibrEject;
        if (speed < 60.f) {
            const float interval = eject ? std::clamp(1.2f / speed, 0.04f, 0.3f) : std::clamp(4.f / speed, 0.1f, 2.f);
            constexpr double boundaryEpsilon = 1.e-7;
            if (std::floor((visualEnd + boundaryEpsilon) / interval) <=
                std::floor((visualEnd - double(dt) + boundaryEpsilon) / interval)) {
                return;
            }
        }
        lastEmission_ = clock_;
        const float spacing = eject ? 1.5f
                            : (type == VfxType::Fragment ? 18.f
                            : (type == VfxType::Patriot ? 6.f
                            : (type == VfxType::Interceptor ? 7.f
                            : (type == VfxType::Kalibr ? 7.f : 10.f))));
        const int maxSamples = type == VfxType::Fragment ? 6 : 24;
        const int n = std::min(maxSamples, std::max(1, int(std::ceil(std::min(length, spacing * float(maxSamples)) / spacing))));
        const float covered = std::min(length, spacing * float(n));
        const Vec3 direction = length > 1.e-5f ? (to - from) * (1.f / length) : Vec3{0.f, 0.f, 0.f};

        for (int i = 0; i < n; ++i) {
            const float t = (float(i) + 0.35f + 0.30f * random()) / float(n);
            Puff p{};
            p.origin = to - direction * (covered * (1.f - t));
            p.birth = visualEnd - double(dt) * double(covered / std::max(length, covered + 1.e-5f)) * double(1.f - t);
            const float baseLife = eject ? 4.5f
                                 : (type == VfxType::Fragment ? 3.f
                                 : (type == VfxType::Interceptor ? 6.f : 8.f));
            p.life = baseLife * (0.85f + random() * 0.15f);
            p.seed = random() * 6.28318f;
            const float baseSize = eject ? 1.1f
                                 : (type == VfxType::Fragment ? 0.8f
                                 : (type == VfxType::Patriot ? 1.8f
                                 : (type == VfxType::Interceptor ? 1.3f
                                 : (type == VfxType::Kalibr ? 1.8f : 4.0f))));
            p.size = baseSize * (0.78f + random() * 0.44f);
            const float sampleSpacing = std::max(eject ? 1.f : 4.f, covered / float(n));
            p.axis = direction * std::clamp(sampleSpacing / (p.size * 0.65f), 1.f, 2.6f);

            const Vec3 ref = std::abs(direction.y) < 0.9f ? Vec3{0.f, 1.f, 0.f} : Vec3{1.f, 0.f, 0.f};
            Vec3 c = detail::cross3(direction, ref);
            const float cLen = detail::length3(c);
            if (cLen > 1.e-5f) {
                c = c * (1.f / cLen);
                const Vec3 second = detail::cross3(direction, c);
                p.origin = p.origin + (c * std::cos(p.seed) + second * std::sin(p.seed)) * (p.size * 0.12f * random());
            }
            p.drift = {(random() - 0.5f) * 2.2f, 0.5f + random() * 1.5f, (random() - 0.5f) * 2.2f};
            if (eject) p.drift = p.drift - direction * (1.f + random() * 2.f);
            p.type = type;
            store(p);
        }
    }

    /// Submit active motor plume, transonic ShockCone Mach ring, or OreshnikReentry plasma.
    /// direction points forwards along the missile axis; lengths are world metres.
    void motor(Vec3 tail,
               Vec3 direction,
               VfxType type,
               float phase,
               float heat = 1.f,
               unsigned style = 1u,
               uint32_t seed = 0u,
               Vec3 bend = {0.f, 0.f, 0.f},
               float jetSpeed = -1.f,
               float jetAge = 0.f,
               float bodyRadius = 0.6f,
               float altitude = 0.f)
    {
        if (!canAddHead() || !detail::finite3(tail) || !detail::finite3(direction) || !std::isfinite(phase)) return;
        if (type == VfxType::Fragment && phase >= 2.5f) return;
        const float dirLen = detail::length3(direction);
        if (dirLen < 1.e-4f || !std::isfinite(dirLen)) return;
        const Vec3 dir = direction * (1.f / dirLen);
        const float safeBodyRadius = (std::isfinite(bodyRadius) && bodyRadius > 0.f) ? bodyRadius : 0.6f;
        const float safeAlt = std::isfinite(altitude) ? altitude : tail.y;
        const float safeJetAge = (std::isfinite(jetAge) && jetAge >= 0.f) ? jetAge : 0.f;

        if (type == VfxType::ShockCone) {
            if (!canAddShock()) return;
            const float alt = safeAlt > 0.f ? safeAlt : tail.y;
            const float speedOfSound = std::max(295.f, 340.f - 4.1f * std::min(11.f, std::max(0.f, alt) / 1000.f));
            const float mach = std::clamp(phase, 0.f, 12000.f) / speedOfSound;
            const float airDensity = std::exp(-std::max(0.f, alt) / 8500.f);
            if (mach < 0.88f || mach > 1.38f || airDensity < 0.18f) return;

            float onset = std::clamp((mach - 0.88f) / 0.08f, 0.f, 1.f);
            onset = onset * onset * (3.f - 2.f * onset);
            float dissolve = std::clamp((1.38f - mach) / 0.14f, 0.f, 1.f);
            dissolve = dissolve * dissolve * (3.f - 2.f * dissolve);
            const float transonic = std::exp(-std::pow((mach - 1.02f) / 0.14f, 2.f));
            const float visibility = transonic * onset * dissolve * airDensity;
            if (visibility <= 0.03f) return;

            const float radiusScale = std::clamp(safeBodyRadius / 0.60f, 0.45f, 2.0f);
            const float phaseTime = float(reentryClock_) * (6.2831853f / 1024.f) * 310.f;
            const float pulse = 0.96f + 0.04f * std::sin(phaseTime + dir.x * 2.f + dir.z);
            const float length = (4.8f + 3.2f * transonic) * radiusScale * pulse;
            const float sweep = std::clamp((mach - 0.90f) / 0.38f, 0.f, 1.f);
            const float width = (2.2f - 0.50f * sweep) * radiusScale;
            const float hot = std::isfinite(heat) ? std::clamp(heat, 0.f, 1.f) : 0.f;
            const Vec3 col = Vec3{0.90f, 0.96f, 1.0f} * (1.f - hot * 0.22f) + Vec3{1.0f, 0.86f, 0.72f} * (hot * 0.22f);
            const float baseAlpha = 0.42f * visibility * (1.f - 0.30f * hot);
            const Vec3 center = tail - dir * (length * 0.52f);
            heads_.push_back({
                {center.x, center.y, center.z, width},
                {dir.x, dir.y, dir.z, length * 0.50f},
                {visibility, hot, 4.f, phaseTime},
                {col.x, col.y, col.z, baseAlpha},
                {0.f, 0.f, 0.f, mach}
            });
            ++secondaryCount_;
            ++shockCount_;
            return;
        }

        if (type == VfxType::OreshnikReentry) {
            if (!canAddSecondary()) return;
            if (!std::isfinite(heat)) return;
            const float h = std::clamp(heat, 0.f, 1.f);
            if (h <= 0.f) return;

            const float shape = detail::hashUnit(seed, 0x9e3779b9u);
            const float proportion = detail::hashUnit(seed, 0x85ebca6bu);
            const float tone = detail::hashUnit(seed, 0xc2b2ae35u);
            const float pulse = detail::hashUnit(seed, 0x27d4eb2fu);
            const float cycles = 1200.f + std::floor(pulse * 601.f);
            const float anim = float(reentryClock_) * (6.2831853f / 1024.f) * cycles + shape * 6.2831853f;
            const float flicker = 0.96f + 0.04f * std::sin(anim);

            const float scale = (0.35f + 0.65f * h) * std::clamp(safeBodyRadius / 0.60f, 0.55f, 2.4f);
            const float lenScale = std::clamp(safeJetAge > 0.f ? safeJetAge / 10.f : 1.f, 0.6f, 2.2f);
            const float length = (style == 0u ? (3.8f + 6.0f * h) : (5.2f + 12.0f * h)) * scale * lenScale * (0.84f + 0.32f * proportion);
            const float width = (0.95f + 1.65f * h) * scale * (0.88f + 0.24f * shape);
            const float opacity = std::clamp(h * 2.f, 0.f, 1.f) * flicker * h * (0.88f + 0.12f * pulse);
            float hot = std::clamp((h - 0.08f) / 0.78f, 0.f, 1.f);
            hot = hot * hot * (3.f - 2.f * hot);

            const Vec3 cold{0.72f, 0.05f, 0.01f};
            const Vec3 mid{1.0f, 0.38f, 0.05f};
            const Vec3 bright = style == 0u ? Vec3{1.0f, 0.84f, 0.68f} : Vec3{1.0f, 0.96f, 0.86f};
            Vec3 tint = hot < 0.5f
                ? cold + (mid - cold) * (hot * 2.f)
                : mid + (bright - mid) * ((hot - 0.5f) * 2.f);
            tint.y *= 0.94f + 0.06f * tone;
            tint.z *= 0.92f + 0.08f * tone;

            const Vec3 center = tail - dir * (length * 0.36f);
            heads_.push_back({
                {center.x, center.y, center.z, width},
                {dir.x, dir.y, dir.z, length * 0.5f},
                {shape, hot, 6.f, anim * 0.05f + proportion * 6.2831853f},
                {tint.x, tint.y, tint.z, 0.92f * opacity},
                {0.f, 0.f, 0.f, std::clamp(phase / 343.f, 1.f, 20.f)}
            });
            ++secondaryCount_;
            return;
        }

        float length = type == VfxType::KalibrEject ? 5.5f
                     : (type == VfxType::Fragment ? 1.6f
                     : (type == VfxType::OreshnikCarrier ? 36.f
                     : (type == VfxType::Patriot ? 16.f
                     : (type == VfxType::Kinzhal ? 28.f
                     : (type == VfxType::Kalibr ? 10.5f : 15.f)))));
        float width = type == VfxType::KalibrEject ? 0.95f
                    : (type == VfxType::Fragment ? 0.36f
                    : (type == VfxType::OreshnikCarrier ? 4.4f
                    : (type == VfxType::Patriot ? 1.35f
                    : (type == VfxType::Interceptor ? 0.85f
                    : (type == VfxType::Kinzhal ? 1.85f
                    : (type == VfxType::Kalibr ? 1.60f : 2.55f))))));
        Vec4 color = type == VfxType::Kalibr
            ? Vec4{0.40f, 0.68f, 1.0f, 0.85f}
            : (type == VfxType::Patriot
                ? Vec4{1.0f, 0.53f, 0.15f, 0.96f}
                : Vec4{1.0f, 0.30f, 0.035f, 0.90f});

        if (type != VfxType::Fragment && std::isfinite(heat) && heat < 1.f) {
            const float throttle = std::clamp(heat, 0.f, 1.f);
            if (throttle <= 0.f) return;
            length *= 0.25f + 0.75f * throttle;
            width *= 0.50f + 0.50f * throttle;
            color.w *= 0.30f + 0.70f * throttle;
        }
        if (type == VfxType::Fragment) {
            if (!canAddSecondary()) return;
            color.w *= std::clamp(1.f - phase / 2.5f, 0.f, 1.f);
            ++secondaryCount_;
        }

        float formation = 0.f;
        const float mach = (std::isfinite(jetSpeed) && jetSpeed >= 0.f)
            ? std::clamp(jetSpeed / 343.f, 0.5f, 6.f)
            : 1.5f;
        if (std::isfinite(jetSpeed) && jetSpeed >= 0.f) {
            const JetLook look = jetLook(jetSpeed, safeJetAge);
            length *= look.length;
            color.w *= look.opacity;
            formation = look.formation;
        }
        const Vec3 safeBend = detail::finite3(bend) ? bend : Vec3{0.f, 0.f, 0.f};
        // Atmospheric pressure ratio drives under-expanded rocket bell flare in upper atmosphere.
        // Encoded into params.y in [1.0, 1.45] (< 1.5) while PAC-3 divert jets stay at params.y == 2.0.
        const float plumeAlt = std::max(0.f, safeAlt > 0.f ? safeAlt : tail.y);
        const float altRatio = std::clamp(1.f - std::exp(-plumeAlt / 8500.f), 0.f, 1.f);
        const float boxWidth = type == VfxType::Fragment
            ? width * 1.05f
            : width * (1.15f + 1.35f * altRatio);
        const float underExpandParam = type == VfxType::Fragment
            ? 1.f
            : (1.f + 0.45f * altRatio);
        const Vec3 center = tail - dir * (length * 0.5f + 0.05f);
        heads_.push_back({
            {center.x, center.y, center.z, boxWidth},
            {dir.x, dir.y, dir.z, length * 0.5f},
            {formation, underExpandParam, 5.f, phase},
            color,
            {safeBend.x, safeBend.y, safeBend.z, mach}
        });
    }

    void reentry(Vec3 head, Vec3 direction, float speed, float heat, unsigned style, uint32_t seed, float bodyLength, float bodyRadius)
    {
        if (style > 1u) return;
        motor(head, direction, VfxType::OreshnikReentry, speed, heat, style, seed, {0.f, 0.f, 0.f}, -1.f, bodyLength, bodyRadius, head.y);
    }

    /// Instantaneous PAC-3 lateral attitude-control motor (ACM) divert burst.
    /// params.y == 2.0 marks divert jet styling inside the volumetric plume shader.
    void divert(Vec3 position, Vec3 exhaustDirection, float intensity, float phase)
    {
        if (!canAddSecondary() || !detail::finite3(position) || !detail::finite3(exhaustDirection) ||
            !std::isfinite(intensity) || !std::isfinite(phase) || intensity <= 0.f) {
            return;
        }
        const float length = detail::length3(exhaustDirection);
        if (!std::isfinite(length) || length < 1.e-4f) return;
        const Vec3 axis = exhaustDirection * (1.f / length);
        const float strength = std::clamp(intensity, 0.f, 1.f);
        const float jetLength = 2.1f + 2.2f * strength;
        const Vec3 center = position + axis * (jetLength * 0.5f);
        heads_.push_back({
            {center.x, center.y, center.z, 0.36f + 0.20f * strength},
            {-axis.x, -axis.y, -axis.z, jetLength * 0.5f},
            {0.92f, 2.f, 5.f, phase},
            {1.0f, 0.72f, 0.34f, 0.92f * strength},
            {0.f, 0.f, 0.f, 1.65f}
        });
        ++secondaryCount_;
        ++divertCount_;
    }

    void flash(Vec3 position, float age, VfxType type)
    {
        if (!canAddSecondary() || !detail::finite3(position) || !std::isfinite(age) || age < 0.f || age >= 0.45f) return;
        const float scale = type == VfxType::Kinzhal ? 11.f : (type == VfxType::Kalibr ? 7.f : 5.f);
        const float size = scale * (0.35f + age * 2.f);
        const float alpha = 0.9f * (1.f - age / 0.45f);
        heads_.push_back({
            {position.x, position.y, position.z, size},
            {0.f, 1.f, 0.f, size},
            {age, 0.45f, 2.f, 0.f},
            {1.f, 0.31f, 0.045f, alpha},
            {}
        });
        ++secondaryCount_;
    }

    /// Build a depth-sorted back-to-front sprite batch + trailing 3D volume boxes.
    [[nodiscard]] PreparedFrame buildFrameSprites(Vec3 eye, Vec3 worldOrigin = {0.f, 0.f, 0.f}, Vec3 forward = {0.f, 0.f, 0.f}) const
    {
        PreparedFrame out{};
        if (!detail::finite3(eye)) return out;
        const Vec3 safeOrigin = detail::finite3(worldOrigin) ? worldOrigin : Vec3{0.f, 0.f, 0.f};
        const bool cullBehind = detail::finite3(forward) && detail::lengthSq3(forward) > 0.5f;

        struct SortKey { float distSq; uint32_t index; };
        std::vector<Sprite> raw;
        std::vector<SortKey> keys;
        raw.reserve(count_ + heads_.size() + flashes_.size());
        keys.reserve(count_ + heads_.size() + flashes_.size());

        const auto pushSprite = [&](const Sprite &s, float distSq) {
            if (!std::isfinite(distSq)) return;
            const uint32_t idx = uint32_t(raw.size());
            raw.push_back(s);
            keys.push_back({distSq, idx});
        };

        const int64_t currentSecond = static_cast<int64_t>(std::floor(clock_));
        for (int64_t second = currentSecond - int64_t(cohortCount) + 1; second <= currentSecond; ++second) {
            const std::size_t bucket = std::size_t((second % int64_t(cohortCount) + int64_t(cohortCount)) % int64_t(cohortCount));
            const auto &cohort = cohorts_[bucket];
            if (cohort.second != second) continue;
            for (std::size_t j = 0; j < cohort.puffs.size(); ++j) {
                const Puff &p = cohort.puffs[j];
                const float age = float(clock_ - p.birth);
                if (age < 0.f || age >= p.life) continue;
                const bool isSplash = p.type == VfxType::WaterSplash;
                const float turb = std::sin(age * 1.4f + p.seed) * age * 0.22f;
                const Vec3 pos = p.origin + safeOrigin + p.drift * age +
                                 Vec3{turb, isSplash ? (-4.905f * age * age) : 0.f, std::cos(age * 1.1f + p.seed) * age * 0.18f};
                const float growth = p.type == VfxType::KalibrEject ? 0.12f : (isSplash ? 0.32f : 0.18f);
                const float size = p.size * (1.f + age * growth);
                const Vec3 delta = pos - eye;
                if (cullBehind && detail::dot3(delta, forward) + size * 1.42f <= 0.f) continue;
                const float distSq = detail::lengthSq3(delta);
                if (!std::isfinite(distSq) || distSq >= 10000.f * 10000.f) continue;

                const std::size_t slot = (bucket << 24) | j;
                const bool farSample = ((slot ^ (slot >> 5) ^ (slot >> 2)) & 3u) == 0u;
                if (distSq >= 4200.f * 4200.f && !farSample) continue;
                float visibility = 1.f;
                if (distSq > 3000.f * 3000.f && !farSample) {
                    const float t = std::clamp((std::sqrt(distSq) - 3000.f) / 1200.f, 0.f, 1.f);
                    visibility = 1.f - t * t * (3.f - 2.f * t);
                }

                const float baseAlpha = p.type == VfxType::KalibrEject ? 0.30f
                                      : (p.type == VfxType::Interceptor ? 0.12f
                                      : (isSplash ? 0.34f : 0.17f));
                const float opacity = std::min(0.86f, visibility * baseAlpha * std::clamp(p.density, 1.f, 2.3f));
                const Vec3 tint = isSplash ? Vec3{0.90f, 0.96f, 1.0f}
                                : (p.type == VfxType::KalibrEject ? Vec3{0.19f, 0.18f, 0.17f}
                                : (p.type == VfxType::Kalibr ? Vec3{0.56f, 0.59f, 0.60f}
                                : ((p.type == VfxType::Interceptor || p.type == VfxType::Patriot) ? Vec3{0.93f, 0.93f, 0.90f}
                                : (p.type == VfxType::Shtorm ? Vec3{0.72f, 0.74f, 0.76f}
                                : (p.type == VfxType::Fragment ? Vec3{0.16f, 0.15f, 0.14f}
                                : Vec3{0.91f, 0.88f, 0.82f})))));
                pushSprite({
                    {pos.x, pos.y, pos.z, size},
                    {p.axis.x, p.axis.y, p.axis.z, size},
                    {age, p.life, 0.f, p.seed},
                    {tint.x, tint.y, tint.z, opacity},
                    {}
                }, distSq);
            }
        }

        for (const auto &f : flashes_) {
            const float age = float(clock_ - f.birth);
            if (age < 0.f || age >= 0.45f) continue;
            const float scale = f.type == VfxType::Kinzhal ? 11.f : (f.type == VfxType::Kalibr ? 7.f : 5.f);
            const float size = scale * (0.35f + age * 2.f);
            const float alpha = 0.9f * (1.f - age / 0.45f);
            const Vec3 p = f.position + safeOrigin;
            pushSprite({
                {p.x, p.y, p.z, size},
                {0.f, 1.f, 0.f, size},
                {age, 0.45f, 2.f, 0.f},
                {1.f, 0.31f, 0.045f, alpha},
                {}
            }, detail::lengthSq3(p - eye));
        }

        for (const auto &head : heads_) {
            if (head.params.z <= 3.5f) {
                Sprite s = head;
                s.positionSize.x += safeOrigin.x;
                s.positionSize.y += safeOrigin.y;
                s.positionSize.z += safeOrigin.z;
                const Vec3 pos{s.positionSize.x, s.positionSize.y, s.positionSize.z};
                pushSprite(s, detail::lengthSq3(pos - eye));
            }
        }

        const std::size_t volumeStart = raw.size();
        std::sort(keys.begin(), keys.end(), [](const SortKey &a, const SortKey &b) {
            return a.distSq > b.distSq;
        });

        out.spriteDistSq.resize(volumeStart);
        out.sprites.reserve(volumeStart + heads_.size());
        for (std::size_t i = 0; i < volumeStart; ++i) {
            out.spriteDistSq[i] = keys[i].distSq;
            out.sprites.push_back(raw[keys[i].index]);
        }
        for (const auto &head : heads_) {
            if (head.params.z > 3.5f && head.params.z < 6.5f) {
                Sprite vol = head;
                vol.positionSize.x += safeOrigin.x;
                vol.positionSize.y += safeOrigin.y;
                vol.positionSize.z += safeOrigin.z;
                out.sprites.push_back(vol);
            }
        }
        out.spriteCount = volumeStart;
        out.volumeCount = out.sprites.size() - volumeStart;
        return out;
    }

private:
    struct SpatialEntry
    {
        uint64_t key = 0u;
        uint32_t slot = 0u;
        int64_t second = INT64_MIN;
    };
    struct Cohort
    {
        int64_t second = INT64_MIN;
        std::vector<Puff> puffs{};
    };

    Budget budget_{};
    std::array<Cohort, cohortCount> cohorts_{};
    std::array<SpatialEntry, spatialHashSize> spatialGrid_{};
    std::size_t count_ = 0u;
    std::vector<Sprite> heads_{};
    std::vector<Flash> flashes_{};
    std::size_t secondaryCount_ = 0u;
    std::size_t shockCount_ = 0u;
    std::size_t divertCount_ = 0u;
    double lastEmission_ = -100.0;
    double clock_ = 0.0;
    double reentryClock_ = 0.0;
    uint32_t serial_ = 1u;

    uint32_t randomBits() noexcept
    {
        serial_ ^= serial_ << 13;
        serial_ ^= serial_ >> 17;
        serial_ ^= serial_ << 5;
        return serial_;
    }
    float random() noexcept { return float(randomBits() & 65535u) / 65535.f; }

    bool canAddHead() const noexcept
    {
        return budget_.headLimit == 0u || heads_.size() < budget_.headLimit;
    }
    bool canAddSecondary() const noexcept
    {
        return budget_.headLimit == 0u || (heads_.size() < budget_.headLimit && secondaryCount_ < budget_.headLimit / 2u);
    }
    bool canAddShock() const noexcept
    {
        return budget_.headLimit == 0u || (canAddSecondary() && shockCount_ < 160u);
    }

    static float coalesceCellSize(VfxType type) noexcept
    {
        switch (type) {
            case VfxType::KalibrEject:
            case VfxType::Fragment:
            case VfxType::Interceptor: return 1.8f;
            case VfxType::WaterSplash: return 2.2f;
            case VfxType::Kalibr:
            case VfxType::Patriot: return 2.6f;
            default: return 3.8f;
        }
    }

    static uint64_t spatialKey(Vec3 pos, VfxType type) noexcept
    {
        const float invCell = 1.f / coalesceCellSize(type);
        const int64_t cx = static_cast<int64_t>(std::floor(pos.x * invCell));
        const int64_t cy = static_cast<int64_t>(std::floor(pos.y * invCell));
        const int64_t cz = static_cast<int64_t>(std::floor(pos.z * invCell));
        uint64_t h = uint64_t(cx) * 0x9e3779b97f4a7c15ull ^
                     uint64_t(cy) * 0xbf58476d1ce4e5b9ull ^
                     uint64_t(cz) * 0x94d049bb133111ebull ^
                     (uint64_t(type) << 56);
        h ^= h >> 30;
        h *= 0xbf58476d1ce4e5b9ull;
        h ^= h >> 27;
        h *= 0x94d049bb133111ebull;
        h ^= h >> 31;
        return h ? h : 1ull;
    }

    void store(const Puff &p)
    {
        if (clock_ - p.birth >= 8.0) return;
        const int64_t second = static_cast<int64_t>(std::floor(p.birth));
        const std::size_t bucket = std::size_t((second % int64_t(cohortCount) + int64_t(cohortCount)) % int64_t(cohortCount));
        auto &cohort = cohorts_[bucket];
        if (cohort.second != second) {
            if (cohort.second > second) return;
            count_ -= cohort.puffs.size();
            cohort.puffs.clear();
            cohort.second = second;
        }

        // O(1) spatial coalescence: merge overlapping puffs inside the same cell/cohort.
        const uint64_t key = spatialKey(p.origin, p.type);
        auto &cell = spatialGrid_[key & (spatialHashSize - 1u)];
        if (cell.second == second && cell.key == key) {
            const std::size_t existingBucket = std::size_t(cell.slot >> 24);
            const std::size_t existingIndex = std::size_t(cell.slot & 0xFFFFFFu);
            if (existingBucket == bucket && existingIndex < cohort.puffs.size()) {
                auto &existing = cohort.puffs[existingIndex];
                if (existing.type == p.type && std::abs(existing.birth - p.birth) < 0.85) {
                    const float mergeRadius = (existing.size + p.size) * 0.45f;
                    const Vec3 d = p.origin - existing.origin;
                    if (detail::dot3(d, d) <= mergeRadius * mergeRadius) {
                        const float maxSize = (p.type == VfxType::WaterSplash)
                            ? (p.size * 1.55f)
                            : std::min(p.size * 1.55f, 7.5f);
                        if (existing.size < maxSize) existing.size += (maxSize - existing.size) * 0.15f;
                        existing.density = std::min(1.85f, existing.density + (1.85f - existing.density) * 0.22f);
                        existing.origin = existing.origin * 0.86f + p.origin * 0.14f;
                        existing.drift = existing.drift * 0.86f + p.drift * 0.14f;
                        existing.life = std::min(7.9f, std::max(existing.life, p.life + float(std::max(0.0, p.birth - existing.birth)) * 0.35f));
                        return;
                    }
                }
            }
        }

        if (budget_.cohortLimit != 0u && cohort.puffs.size() >= budget_.cohortLimit) return;
        const std::size_t index = cohort.puffs.size();
        cohort.puffs.push_back(p);
        ++count_;
        const uint32_t slot = uint32_t((bucket << 24) | (index & 0xFFFFFFu));
        cell = {key, slot, second};
    }
};

} // namespace apogee::vfx
