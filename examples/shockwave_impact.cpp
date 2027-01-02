#include <apogee/shockwave_bridge.hpp>

#include <array>
#include <cmath>
#include <cstdio>

int main()
{
    using apogee::FlightVariation;
    using apogee::Type;
    using apogee::Vec3;
    using apogee::warheads::WarheadKind;

    FlightVariation variation{};
    variation.approachSeed = 0x2468ace1u;

    std::printf("=== Apogee -> Shockwave C++20 Cross-Repo Bridge Demo ===\n");

    // 1. Oreshnik IRBM Nuclear Sea Strike -> Shockwave nuclear wave train + cliff diffraction
    {
        const Vec3 launch{0.f, 8.4f, 0.f};
        const Vec3 target{0.f, 0.f, 4500.f};
        const auto terminal = apogee::bridge::sampleTerminalState(
            Type::Oreshnik, WarheadKind::Nuclear, launch, target, shockwave::SurfaceKind::Sea, variation, 3u);
        const auto det = apogee::bridge::detonate(terminal, 1.25f);

        if (det.kind != shockwave::ExplosionKind::Nuclear) return 1;
        if (!(terminal.impactSpeedMps > 500.f) || !(det.blastRadiusM > 220.f)) return 2;

        shockwave::SeaImpactWaves impactWaves{};
        shockwave::SeaNuclearWave nucWave{};
        apogee::bridge::applySeaImpact(det, impactWaves, &nucWave);
        nucWave.Advance(1.8f);
        const auto crest = shockwave::EvaluateSeaNuclearWave(nucWave, det.origin.x + nucWave.Front(), det.origin.z);

        const shockwave::ObstacleObb basaltCliff{
            det.origin.x + 65.f, 10.f, det.origin.z, 0.f, 12.f, 18.f, 28.f, 1u, 0.42f};
        const auto windward = apogee::bridge::evaluateImpactProbe(
            det, {det.origin.x + 51.f, 2.f, det.origin.z}, 1.8f, &basaltCliff, 1u);
        const auto leeward = apogee::bridge::evaluateImpactProbe(
            det, {det.origin.x + 84.f, 2.f, det.origin.z}, 1.8f, &basaltCliff, 1u);

        if (!(windward.seaWaveDiffraction.amplitudeScale > 1.0f)) return 3;
        if (!(leeward.seaWaveDiffraction.amplitudeScale < 1.0f) || !(leeward.seaWaveDiffraction.lagMeters > 0.f)) return 4;

        std::printf(
            "1. Oreshnik Nuclear (Tier %u, Sea): t=%.2fs v=%.0fm/s heat=%.2f | R=%.1fm crest=%.2fm | cliffWind=%.2fx cliffLee=%.2fx lag=%.1fm\n",
            det.nuclearTier, double(terminal.flightDurationSec), double(terminal.impactSpeedMps),
            double(terminal.reentryHeat), double(det.blastRadiusM), double(crest.height),
            double(windward.seaWaveDiffraction.amplitudeScale),
            double(leeward.seaWaveDiffraction.amplitudeScale),
            double(leeward.seaWaveDiffraction.lagMeters));
    }

    // 2. Kinzhal Thermobaric Land Strike -> Shockwave cratering + 3D OBB Mach reflection / Huygens shadow
    {
        const Vec3 launch{0.f, 12.f, 0.f};
        const Vec3 target{0.f, 0.f, 3200.f};
        const auto terminal = apogee::bridge::sampleTerminalState(
            Type::Kinzhal, WarheadKind::Thermobaric, launch, target, shockwave::SurfaceKind::Land, variation);
        const auto det = apogee::bridge::detonate(terminal, 0.04f);

        if (det.kind != shockwave::ExplosionKind::Thermobaric) return 5;

        shockwave::land::LandCraterField craters{};
        const std::size_t slot = apogee::bridge::applyLandCrater(det, craters, 3.14f);
        if (slot >= shockwave::land::LandCraterField::capacity) return 6;
        craters.advance(0.45f);
        const auto ground = shockwave::land::evaluateTerrainWithCraters(det.origin.x, det.origin.z, craters);

        const shockwave::ObstacleObb concreteBaffle{
            det.origin.x + 24.f, 3.5f, det.origin.z, 0.f, 1.5f, 3.5f, 12.f, 0u, 0.55f};
        const auto windward = apogee::bridge::evaluateImpactProbe(
            det, {det.origin.x + 21.8f, 1.5f, det.origin.z}, 0.024f, &concreteBaffle, 1u);
        const auto leeward = apogee::bridge::evaluateImpactProbe(
            det, {det.origin.x + 29.0f, 1.5f, det.origin.z}, 0.032f, &concreteBaffle, 1u);

        if (!(windward.diffraction.reflectionBoost > 0.1f)) return 7;
        if (!(leeward.diffraction.lagMeters > 0.f) || !(leeward.diffraction.transmission < 0.95f)) return 8;
        if (!(ground.height < -0.5f)) return 9;

        std::printf(
            "2. Kinzhal Thermobaric (Land): t=%.2fs v=%.0fm/s | craterY=%.2fm | baffleRefl=%.2fx (%.1f kPa) leeTrans=%.2f lag=%.2fm\n",
            double(terminal.flightDurationSec), double(terminal.impactSpeedMps),
            double(ground.height), double(1.f + windward.diffraction.reflectionBoost),
            double(windward.diffractedOverpressureKpa), double(leeward.diffraction.transmission),
            double(leeward.diffraction.lagMeters));
    }

    // 3. Kalibr High-Explosive & Zircon FocusedJet Warhead Mapping Verification
    {
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::Nuclear) != Type::Oreshnik) return 10;
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::Thermobaric) != Type::Kinzhal) return 11;
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::FocusedJet) != Type::Kinzhal) return 12;
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::HighExplosive) != Type::Kalibr) return 13;
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::Cluster) != Type::Kalibr) return 14;
        if (apogee::bridge::carrierForExplosionKind(shockwave::ExplosionKind::Incendiary) != Type::Zircon) return 15;

        const auto kalibrTerm = apogee::bridge::sampleTerminalState(
            Type::Kalibr, WarheadKind::Conventional, {0.f, 8.4f, 0.f}, {0.f, 0.f, 2600.f},
            shockwave::SurfaceKind::Sea, variation);
        const auto kalibrDet = apogee::bridge::detonate(kalibrTerm, 0.25f);
        shockwave::SeaImpactWaves seaWaves{};
        apogee::bridge::applySeaImpact(kalibrDet, seaWaves, nullptr);
        seaWaves.Advance(1.2f);
        const auto ripple = seaWaves.Evaluate(kalibrDet.origin.x + 13.2f, kalibrDet.origin.z);

        const auto focusedTerm = apogee::bridge::sampleTerminalState(
            Type::Kinzhal, WarheadKind::Focused, {0.f, 12.f, 0.f}, {0.f, 0.f, 2200.f},
            shockwave::SurfaceKind::Land, variation);
        const auto focusedDet = apogee::bridge::detonate(focusedTerm, 0.24f);
        const auto pre = shockwave::tandemPrecursor(0.08f);
        const auto jet = shockwave::tandemMain(0.24f);
        if (focusedDet.kind != shockwave::ExplosionKind::FocusedJet || !pre.visible || !jet.visible) return 16;

        std::printf(
            "3. Kalibr HE (Sea) rippleH=%.2fm | Kinzhal FocusedJet (Land) tandemPre=%d tandemMain=%d\n",
            double(ripple.height), int(pre.visible), int(jet.visible));
    }

    // 4. Patriot PAC-3 APN/ZEM Hit-to-Kill Intercept -> Shockwave Airburst Detonation
    {
        const Vec3 defensePos{0.f, 12.f, 0.f};
        const Vec3 threatStart{0.f, 18.f, 3500.f};
        FlightVariation threatVar{};
        threatVar.approachSeed = 0x55aa0011u;
        const float threatDur = apogee::duration(Type::Kinzhal, threatStart, defensePos, threatVar);

        apogee::patriot::PatriotState sam{};
        sam.serial = 7u;
        sam.targetOwner = 2u;
        sam.targetShot = 11u;
        sam.launch = defensePos;
        const Vec3 initThreat = apogee::position(Type::Kinzhal, threatStart, defensePos, 0.f, threatDur, threatVar);
        sam.target = initThreat;
        apogee::patriot::initializePatriot(sam, initThreat);

        constexpr float dt = apogee::patriot::kFixedStepSeconds;
        Vec3 threatVel{0.f, 0.f, -1200.f};
        for (int step = 0; step < 300; ++step) {
            const float tSec = 0.25f + float(step + 1) * dt;
            if (tSec > threatDur) break;
            const Vec3 p0 = apogee::position(Type::Kinzhal, threatStart, defensePos, std::max(0.f, (tSec - dt) / threatDur), threatDur, threatVar);
            const Vec3 p1 = apogee::position(Type::Kinzhal, threatStart, defensePos, std::min(1.f, tSec / threatDur), threatDur, threatVar);
            threatVel = (p1 - p0) * (1.f / dt);
            apogee::patriot::advancePatriot(sam, dt, Type::Kinzhal, threatStart, defensePos, tSec, threatDur, threatVar, 0.f);
            if (sam.minTargetRange <= apogee::patriot::kHitToKillRadius) break;
        }

        const auto airburst = apogee::bridge::makePatriotInterceptAirburst(sam, threatVel, 0.15f);
        const auto airProbe = apogee::bridge::evaluateImpactProbe(
            airburst, airburst.origin + Vec3{30.f, 0.f, 0.f}, 0.15f, nullptr, 0u);
        if (airburst.surface != shockwave::SurfaceKind::Air || !(airProbe.incidentOverpressureKpa > 0.f)) return 17;

        std::printf(
            "4. Patriot PAC-3 H2K Airburst: CPA=%.2fm alt=%.1fm | TNT_eq=%.1fkg R=%.1fm | P(30m)=%.1fkPa thermal=%.2f\n",
            double(sam.minTargetRange), double(airburst.origin.y), double(airburst.tntEquivalentKg),
            double(airburst.blastRadiusM), double(airProbe.incidentOverpressureKpa),
            double(airProbe.thermal.thermalTemp));
    }

    std::printf("ALL APOGEE <-> SHOCKWAVE C++20 BRIDGE CHECKS PASSED.\n");
    return 0;
}
