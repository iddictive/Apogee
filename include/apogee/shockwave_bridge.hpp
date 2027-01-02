#pragma once

// Optional header-only C++20 cross-repo bridge: Apogee -> Shockwave
// Maps Apogee warheads, terminal missile kinematics, and Patriot PAC-3 H2K
// intercepts directly into Shockwave blast specs, Friedlander/Hopkinson-Cranz
// overpressure, 3D OBB spatial diffraction, land cratering, and sea wave diffraction.
//
// Zero circular dependency: Apogee standalone builds do NOT include this header
// unless the consumer opts in (e.g. -DAPOGEE_WITH_SHOCKWAVE=ON).

#include <apogee/apogee.hpp>
#include <shockwave/shockwave.hpp>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>

namespace apogee::bridge
{

/// Maps an Apogee warhead kind directly into its canonical Shockwave ExplosionKind.
[[nodiscard]] constexpr shockwave::ExplosionKind toShockwaveExplosionKind(
    apogee::warheads::WarheadKind warhead) noexcept
{
    switch (warhead) {
    case apogee::warheads::WarheadKind::Conventional: return shockwave::ExplosionKind::HighExplosive;
    case apogee::warheads::WarheadKind::Nuclear:      return shockwave::ExplosionKind::Nuclear;
    case apogee::warheads::WarheadKind::Cluster:      return shockwave::ExplosionKind::Cluster;
    case apogee::warheads::WarheadKind::Thermobaric:  return shockwave::ExplosionKind::Thermobaric;
    case apogee::warheads::WarheadKind::Focused:      return shockwave::ExplosionKind::FocusedJet;
    case apogee::warheads::WarheadKind::Kinetic:      return shockwave::ExplosionKind::HighExplosive;
    }
    return shockwave::ExplosionKind::HighExplosive;
}

/// Maps a Shockwave ExplosionKind back to its canonical Apogee delivery carrier missile.
[[nodiscard]] constexpr apogee::Type carrierForExplosionKind(
    shockwave::ExplosionKind kind) noexcept
{
    switch (kind) {
    case shockwave::ExplosionKind::Nuclear:        return apogee::Type::Oreshnik;
    case shockwave::ExplosionKind::Thermobaric:    return apogee::Type::Kinzhal;
    case shockwave::ExplosionKind::FocusedJet:     return apogee::Type::Kinzhal;
    case shockwave::ExplosionKind::FocusedContact: return apogee::Type::Kinzhal;
    case shockwave::ExplosionKind::Incendiary:     return apogee::Type::Zircon;
    case shockwave::ExplosionKind::Cluster:        return apogee::Type::Kalibr;
    case shockwave::ExplosionKind::HighExplosive:  return apogee::Type::Kalibr;
    }
    return apogee::Type::Kalibr;
}

/// Terminal flight state of an Apogee missile arriving at impact or H2K intercept.
struct TerminalState
{
    apogee::Type carrier = apogee::Type::Kinzhal;
    apogee::warheads::WarheadKind warhead = apogee::warheads::WarheadKind::Conventional;
    apogee::Vec3 pos{0.f, 0.f, 0.f};
    apogee::Vec3 vel{0.f, 0.f, 0.f};
    shockwave::SurfaceKind surface = shockwave::SurfaceKind::Sea;
    uint32_t nuclearTier = 1u;
    float flightDurationSec = 0.f;
    float impactSpeedMps = 0.f;
    float reentryHeat = 0.f;
};

/// Evaluates an Apogee missile trajectory at arrival (t = 1) to produce its terminal state.
[[nodiscard]] inline TerminalState sampleTerminalState(
    apogee::Type carrier,
    apogee::warheads::WarheadKind warhead,
    apogee::Vec3 start,
    apogee::Vec3 target,
    shockwave::SurfaceKind surface,
    apogee::FlightVariation variation = {},
    uint32_t nuclearTier = 1u) noexcept
{
    TerminalState out{};
    out.carrier = carrier;
    out.warhead = warhead;
    out.surface = surface;
    out.nuclearTier = std::clamp(nuclearTier, 1u, 10u);

    const float dur = apogee::duration(carrier, start, target, variation);
    out.flightDurationSec = dur;

    constexpr float tPre = 0.992f;
    const apogee::Vec3 pPre = apogee::position(carrier, start, target, tPre, dur, variation);
    const apogee::Vec3 pEnd = apogee::position(carrier, start, target, 1.0f, dur, variation);
    const float dtTail = std::max(1.0e-4f, (1.0f - tPre) * dur);
    out.pos = pEnd;
    out.vel = (pEnd - pPre) * (1.0f / dtTail);
    out.impactSpeedMps = apogee::magnitude(out.vel);

    // Integrate aerothermal heat cleanly along 16 trajectory samples via apogee::reentry::advanceHeat.
    float heat = 0.f;
    const bool isCarrier =
        carrier == apogee::Type::Oreshnik || carrier == apogee::Type::Kinzhal || carrier == apogee::Type::Zircon;
    constexpr int kSteps = 16;
    const float stepDt = dur / float(kSteps);
    apogee::Vec3 prev = start;
    for (int i = 1; i <= kSteps; ++i) {
        const float u = float(i) / float(kSteps);
        const apogee::Vec3 cur = apogee::position(carrier, start, target, u, dur, variation);
        const apogee::Vec3 v = (cur - prev) * (1.0f / std::max(stepDt, 1.0e-4f));
        heat = apogee::reentry::advanceHeat(heat, v, std::max(0.f, cur.y), stepDt, isCarrier);
        prev = cur;
    }
    out.reentryHeat = heat;
    return out;
}

/// Shockwave detonation descriptor derived from an Apogee terminal missile or intercept state.
struct ImpactDetonation
{
    shockwave::ExplosionKind kind = shockwave::ExplosionKind::HighExplosive;
    shockwave::SurfaceKind surface = shockwave::SurfaceKind::Sea;
    shockwave::ExplosionSpec spec{};
    apogee::Vec3 origin{0.f, 0.f, 0.f};
    apogee::Vec3 impactVelocity{0.f, 0.f, 0.f};
    float blastRadiusM = 18.f;
    float tntEquivalentKg = 450.f;
    uint32_t nuclearTier = 1u;
    shockwave::NuclearExplosionState nuclearState{};
    shockwave::land::PlumeSurfacePalette surfacePalette{};
};

/// Builds a Shockwave detonation directly from an Apogee missile terminal state.
[[nodiscard]] inline ImpactDetonation detonate(
    const TerminalState &state,
    float ageSeconds = 0.f) noexcept
{
    ImpactDetonation det{};
    det.kind = toShockwaveExplosionKind(state.warhead);
    det.surface = state.surface;
    det.spec = shockwave::explosionSpec(det.kind);
    det.origin = state.pos;
    det.impactVelocity = state.vel;
    det.nuclearTier = std::clamp(state.nuclearTier, 1u, 10u);
    det.surfacePalette = shockwave::land::surfacePlumePalette(det.kind, det.surface);

    const float safeAge = std::max(0.f, std::isfinite(ageSeconds) ? ageSeconds : 0.f);
    if (det.kind == shockwave::ExplosionKind::Nuclear) {
        det.nuclearState = shockwave::evaluateNuclearState(det.nuclearTier, safeAge, det.surface);
        det.blastRadiusM = det.nuclearState.radiusM;
        det.tntEquivalentKg = det.spec.tntEquivalentKg * float(det.nuclearTier);
    } else if (state.warhead == apogee::warheads::WarheadKind::Kinetic) {
        // Kinetic Hit-to-Kill / high-speed rod: derive TNT equivalent from kinetic energy (4.184 MJ / kg TNT).
        const float v = std::max(state.impactSpeedMps, apogee::magnitude(state.vel));
        const float massKg = 85.f * apogee::warheads::warheadMassScale(uint32_t(state.warhead), 0.5f);
        const float kineticJ = 0.5f * massKg * v * v;
        det.tntEquivalentKg = std::clamp(kineticJ / 4.184e6f, 25.f, 650.f);
        det.blastRadiusM = shockwave::cubeRootBlastRadius(
            det.spec.defaultRadiusM, det.tntEquivalentKg, 450.f, 1.0f);
    } else {
        det.tntEquivalentKg = det.spec.tntEquivalentKg;
        det.blastRadiusM = shockwave::cubeRootBlastRadius(
            det.spec.defaultRadiusM, det.tntEquivalentKg, 450.f, det.spec.overpressureFactor);
    }
    return det;
}

/// Convenience bridge turning a Patriot PAC-3 Hit-to-Kill intercept into a Shockwave midair burst.
[[nodiscard]] inline ImpactDetonation makePatriotInterceptAirburst(
    const apogee::patriot::PatriotState &sam,
    apogee::Vec3 threatVelocity,
    float ageSeconds = 0.f) noexcept
{
    TerminalState st{};
    st.carrier = apogee::Type::Patriot;
    st.warhead = apogee::warheads::WarheadKind::Kinetic;
    st.pos = sam.position;
    st.vel = sam.velocity - threatVelocity;
    st.surface = shockwave::SurfaceKind::Air;
    st.flightDurationSec = sam.age;
    st.impactSpeedMps = apogee::magnitude(st.vel);
    return detonate(st, ageSeconds);
}

/// Spatial blast overpressure, 3D OBB diffraction, sea wave diffraction, and thermal probe result.
struct ImpactProbe
{
    float distanceM = 0.f;
    float shockFrontRadiusM = 0.f;
    float shockWidthM = 0.f;
    float incidentOverpressureKpa = 0.f;
    float diffractedOverpressureKpa = 0.f;
    shockwave::DiffractionSample diffraction{};
    shockwave::sea::SeaWaveDiffractionSample seaWaveDiffraction{};
    shockwave::smoke::BlackbodySootSample thermal{};
};

/// Evaluates Hopkinson-Cranz/Friedlander overpressure, Shockwave 3D OBB blast diffraction,
/// optional sea-wave diffraction around cliffs/hulls, and thermal plume dissipation at `probePos`.
[[nodiscard]] inline ImpactProbe evaluateImpactProbe(
    const ImpactDetonation &det,
    apogee::Vec3 probePos,
    float ageSeconds,
    const shockwave::ObstacleObb *obstacles = nullptr,
    std::size_t obstacleCount = 0u) noexcept
{
    ImpactProbe out{};
    const float age = std::max(0.f, std::isfinite(ageSeconds) ? ageSeconds : 0.f);
    const apogee::Vec3 delta = probePos - det.origin;
    out.distanceM = apogee::magnitude(delta);

    float frontR = 0.f;
    float frontW = 6.f;
    if (det.kind == shockwave::ExplosionKind::Nuclear) {
        const auto ns = shockwave::evaluateNuclearState(det.nuclearTier, age, det.surface);
        frontR = ns.pressureFrontM;
        frontW = ns.bandWidthM;
    } else {
        constexpr float kSoundSpeedMps = 340.3f;
        frontR = kSoundSpeedMps * det.spec.shockSpeedRatio * age;
        frontW = std::max(4.f, det.blastRadiusM * 0.35f);
    }
    out.shockFrontRadiusM = frontR;
    out.shockWidthM = frontW;

    // Hopkinson-Cranz scaled distance Z = R / W^(1/3) -> Kinney-Graham peak overpressure (kPa)
    const float wCube = std::cbrtf(std::max(1.f, det.tntEquivalentKg));
    const float zScaled = std::max(0.25f, out.distanceM / wCube);
    const float z2 = zScaled * zScaled;
    const float ratioNum = 808.f * (1.f + z2 / (4.5f * 4.5f));
    const float ratioDen =
        std::sqrt(1.f + z2 / (0.048f * 0.048f)) *
        std::sqrt(1.f + z2 / (0.32f * 0.32f)) *
        std::sqrt(1.f + z2 / (1.35f * 1.35f));
    const float peakKpa = 101.325f * (ratioNum / std::max(1.0e-4f, ratioDen)) * det.spec.overpressureFactor;
    out.incidentOverpressureKpa = peakKpa;

    // Exact Shockwave 3D OBB acoustic shadow, Huygens detour lag, and windward Mach reflection
    out.diffraction = shockwave::evaluateObstacleDiffraction(
        probePos.x, probePos.y, probePos.z,
        det.origin.x, det.origin.y, det.origin.z,
        frontR, frontW,
        obstacles, obstacleCount);

    out.diffractedOverpressureKpa =
        peakKpa * out.diffraction.transmission * (1.f + out.diffraction.reflectionBoost);

    // Couple sea-surface wave diffraction around cliffs & ships for maritime impacts
    if (det.surface == shockwave::SurfaceKind::Sea) {
        const float seaSpeed = det.kind == shockwave::ExplosionKind::Nuclear
            ? shockwave::SeaNuclearWave::speed
            : shockwave::SeaImpactWaves::speed;
        const float seaWidth = det.kind == shockwave::ExplosionKind::Nuclear
            ? shockwave::SeaNuclearWave::width
            : shockwave::SeaImpactWaves::width;
        out.seaWaveDiffraction = shockwave::sea::evaluateSeaWaveDiffraction(
            probePos.x, probePos.z,
            det.origin.x, det.origin.z,
            seaSpeed * age, seaWidth,
            obstacles, obstacleCount);
    }

    out.thermal = shockwave::smoke::evaluateThermalDissipation(
        age, det.spec.flameEndSec, det.spec.smokeFadeStartSec, det.spec.smokeEndSec);
    return out;
}

/// Triggers Shockwave's maritime surface wave generators directly from an Apogee impact.
inline void applySeaImpact(
    const ImpactDetonation &det,
    shockwave::SeaImpactWaves &impactWaves,
    shockwave::SeaNuclearWave *nuclearWaveOut = nullptr) noexcept
{
    if (det.surface != shockwave::SurfaceKind::Sea) return;
    if (det.kind == shockwave::ExplosionKind::Nuclear) {
        if (nuclearWaveOut != nullptr) {
            shockwave::SeaNuclearWave w{};
            w.x = det.origin.x;
            w.z = det.origin.z;
            w.active = true;
            w.lengthScale = std::cbrtf(float(det.nuclearTier));
            *nuclearWaveOut = w;
        }
        return;
    }
    impactWaves.Start(det.origin.x, det.origin.z, det.blastRadiusM, det.spec.overpressureFactor);
}

/// Stamps a persistent Shockwave ground crater directly from an Apogee land impact.
[[nodiscard]] inline std::size_t applyLandCrater(
    const ImpactDetonation &det,
    shockwave::land::LandCraterField &craterField,
    float seed = 1.f) noexcept
{
    if (det.surface != shockwave::SurfaceKind::Land) return shockwave::land::LandCraterField::capacity;
    return craterField.add(det.origin.x, det.origin.y, det.origin.z, det.kind, det.blastRadiusM, seed, 1.f);
}

} // namespace apogee::bridge
