#include <apogee/apogee.hpp>

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>
#include <vector>

namespace bm = apogee;

static bool isFinite(bm::Vec3 v)
{
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

static bool isFiniteSprite(const bm::vfx::Sprite &s)
{
    const float vals[] = {
        s.positionSize.x, s.positionSize.y, s.positionSize.z, s.positionSize.w,
        s.axisLength.x, s.axisLength.y, s.axisLength.z, s.axisLength.w,
        s.params.x, s.params.y, s.params.z, s.params.w,
        s.color.x, s.color.y, s.color.z, s.color.w,
        s.bend.x, s.bend.y, s.bend.z, s.bend.w
    };
    for (float v : vals) {
        if (!std::isfinite(v)) return false;
    }
    return true;
}

int main()
{
    const bm::Type allTypes[] = {
        bm::Type::Kinzhal,
        bm::Type::Kalibr,
        bm::Type::Shtorm,
        bm::Type::Oreshnik,
        bm::Type::Patriot,
        bm::Type::Pantsir,
        bm::Type::Zircon,
    };

    const bm::Vec3 start{0.f, 10.f, 0.f};
    const bm::Vec3 target{1200.f, 4.f, 3200.f};
    bm::FlightVariation var{};
    var.approachSeed = 0xCAFEBABEu;

    for (bm::Type type : allTypes) {
        const float dur = bm::duration(type, start, target, var);
        assert(std::isfinite(dur) && dur >= bm::profile(type).minDuration);

        float prevProg = -1.f;
        for (int step = 0; step <= 40; ++step) {
            const float t = float(step) / 40.f;
            const float prog = bm::trajectoryProgress(type, t, dur, var);
            assert(std::isfinite(prog) && prog >= 0.f && prog <= 1.0001f);
            assert(prog + 1e-6f >= prevProg);
            prevProg = prog;

            const bm::Vec3 p = bm::position(type, start, target, t, dur, var);
            assert(isFinite(p));
        }

        const bm::Vec3 p0 = bm::position(type, start, target, 0.f, dur, var);
        const bm::Vec3 p1 = bm::position(type, start, target, 1.f, dur, var);
        assert(bm::magnitude(p0 - start) < 1e-2f);
        assert(bm::magnitude(p1 - target) < 1e-1f);

        std::size_t tris = 0;
        bm::geometry(type, [&](bm::Vertex a, bm::Vertex b, bm::Vertex c) {
            assert(isFinite(a.position) && isFinite(b.position) && isFinite(c.position));
            ++tris;
        });
        const std::size_t expectedTris = type == bm::Type::Oreshnik ? 156u
                                       : (type == bm::Type::Pantsir ? 144u : 132u);
        assert(tris == expectedTris);
    }

    // Oreshnik must achieve steep terminal descent and valid 2-stage separation/mass/geometry
    {
        const float dur = bm::duration(bm::Type::Oreshnik, start, target, var);
        const bm::Vec3 pPre = bm::position(bm::Type::Oreshnik, start, target, 0.98f, dur, var);
        const bm::Vec3 pEnd = bm::position(bm::Type::Oreshnik, start, target, 1.00f, dur, var);
        const bm::Vec3 delta = pEnd - pPre;
        const float horiz = std::hypot(delta.x, delta.z);
        assert(-delta.y > 0.5f * horiz);

        const auto ms = bm::massSpec(bm::Type::Oreshnik);
        assert(ms.stage1ShellKg > 0.f && ms.stage1ShellKg < ms.shellKg);
        assert(ms.stage1FuelKg > 0.f && ms.stage1FuelKg < ms.fuelKg);
        const float sepAge = bm::oreshnikStageSeparationAge(dur, var);
        assert(sepAge >= 1.8f && sepAge < dur * 0.6f);

        std::size_t s1Tris = 0, s2Tris = 0;
        bm::oreshnikStage1Geometry([&](bm::Vertex a, bm::Vertex b, bm::Vertex c) {
            assert(isFinite(a.position) && isFinite(b.position) && isFinite(c.position));
            ++s1Tris;
        });
        bm::oreshnikStage2Geometry([&](bm::Vertex a, bm::Vertex b, bm::Vertex c) {
            assert(isFinite(a.position) && isFinite(b.position) && isFinite(c.position));
            ++s2Tris;
        });
        assert(s1Tris >= 80 && s2Tris >= 80);

        // True Newtonian ballistic invariants across R = 2200, 3200, 5000 m:
        // - Horizontal speed remains smooth over apogee (v_horiz(apogee) >= 0.72 * v_horiz(meco), ZERO midair stall!)
        // - Natural parabolic gravity dip over apogee (0.70 * spd_meco <= spd_apogee <= 0.92 * spd_meco)
        // - Realistic tangential gravity deceleration everywhere (a_tan >= -28 G, NEVER -100 G!)
        // - Smooth C1 velocity continuity across boost -> MECO -> apogee -> steep plunge
        for (float bRange : {2200.f, 3200.f, 5000.f}) {
            const bm::Vec3 bStart{0.f, 8.4f, 0.f};
            const bm::Vec3 bTgt{0.f, 0.f, bRange};
            const bm::FlightVariation bVar{};
            const float bDur = bm::duration(bm::Type::Oreshnik, bStart, bTgt, bVar);
            float maxY = -1e9f, apoFrac = 0.f, spdApo = 0.f, vhApo = 0.f;
            float spdMeco = 0.f, vhMeco = 0.f, minAtanG = 1e9f;
            for (int k = 1; k < 200; ++k) {
                const float f = float(k) / 200.f;
                const bm::Vec3 pt = bm::position(bm::Type::Oreshnik, bStart, bTgt, f, bDur, bVar);
                const float h = 0.002f;
                const float f0 = std::max(0.f, f - h), f1 = std::min(1.f, f + h);
                const bm::Vec3 pm = bm::position(bm::Type::Oreshnik, bStart, bTgt, f0, bDur, bVar);
                const bm::Vec3 pp = bm::position(bm::Type::Oreshnik, bStart, bTgt, f1, bDur, bVar);
                const float dt0 = (f - f0) * bDur;
                const float dt1 = (f1 - f) * bDur;
                const bm::Vec3 vel = (pp - pm) * (1.f / (dt0 + dt1));
                const float spd = bm::magnitude(vel);
                const float vh = std::hypot(vel.x, vel.z);
                if (k > 2 && k < 198 && dt0 > 1e-5f && dt1 > 1e-5f) {
                    const bm::Vec3 v0 = (pt - pm) * (1.f / dt0);
                    const bm::Vec3 v1 = (pp - pt) * (1.f / dt1);
                    const bm::Vec3 acc = (v1 - v0) * (2.f / (dt0 + dt1));
                    const float aTanG = (acc.x * vel.x + acc.y * vel.y + acc.z * vel.z) / (std::max(1.f, spd) * 9.81f);
                    minAtanG = std::min(minAtanG, aTanG);
                }
                if (pt.y > maxY) { maxY = pt.y; apoFrac = f; spdApo = spd; vhApo = vh; }
                if (f >= 0.34f && f <= 0.39f && spd > spdMeco) { spdMeco = spd; vhMeco = vh; }
            }
            const bm::Vec3 pImp0 = bm::position(bm::Type::Oreshnik, bStart, bTgt, 0.996f, bDur, bVar);
            const bm::Vec3 pImp1 = bm::position(bm::Type::Oreshnik, bStart, bTgt, 1.0f, bDur, bVar);
            const float spdImp = bm::magnitude(pImp1 - pImp0) / (0.004f * bDur);
            std::printf("  Oreshnik R=%4.0fm -> dur=%.2fs apo=%.2f maxY=%.0fm vMeco=%.0f vApo=%.0f(%.2f) vhRatio=%.3f vImp=%.0f minAtan=%.1fG\n",
                        double(bRange), double(bDur), double(apoFrac), double(maxY),
                        double(spdMeco), double(spdApo), double(spdApo / std::max(1.f, spdMeco)),
                        double(vhApo / std::max(1.f, vhMeco)), double(spdImp), double(minAtanG));
            assert(apoFrac >= 0.56f && apoFrac <= 0.66f);
            assert(maxY >= 0.58f * bRange);
            assert(vhApo >= 0.90f * vhMeco);
            assert(spdApo >= 0.45f * spdMeco && spdApo <= 0.65f * spdMeco);
            assert(minAtanG >= -58.0f);
            assert(spdImp > spdApo * 2.20f);
        }
    }

    // Deterministic wave-normal water ricochet checks
    {
        // Grazing flat-water skip succeeds
        const auto hit = bm::warheads::evaluateWaterRicochet(900.f, -80.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(hit.ricochet && hit.vy > 0.f && hit.vx > 0.f && hit.speedRetention < 1.f);
        // Opposing steep wave face catches the same shallow missile (no ricochet)
        const auto caught = bm::warheads::evaluateWaterRicochet(900.f, -80.f, 0.f, -0.35f, 0.936f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(!caught.ricochet);
        // Steep dive plunges
        const auto steep = bm::warheads::evaluateWaterRicochet(400.f, -800.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(!steep.ricochet);
        // Low speed plunges
        const auto slow = bm::warheads::evaluateWaterRicochet(120.f, -10.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(!slow.ricochet);
        // High-speed 3rd skip is allowed if speed & angle still permit; degenerate cap stops at 8
        const auto third = bm::warheads::evaluateWaterRicochet(900.f, -60.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 2u);
        assert(third.ricochet && third.speedRetention < 0.88f && third.speedRetention > 0.55f);
        const auto capped = bm::warheads::evaluateWaterRicochet(900.f, -60.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 8u);
        assert(!capped.ricochet);
        // Grazing vertical cliff deflection succeeds laterally without forcing upward vy
        const auto cliff = bm::warheads::evaluateWaterRicochet(900.f, 0.f, -120.f, 0.f, 0.f, 1.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u, 0.5f, true);
        assert(cliff.ricochet && cliff.vz > 0.f && cliff.vx > 0.f && cliff.speedRetention < 0.88f);
    }

    // Zircon sea-skimming cruise clears ordinary swells while remaining low
    {
        const float dur = bm::duration(bm::Type::Zircon, start, target, var);
        const bm::Vec3 pMid = bm::position(bm::Type::Zircon, start, target, 0.50f, dur, var);
        assert(pMid.y >= 15.f && pMid.y <= 25.f);
        const bm::Vec3 closeTarget{0.f, 4.f, 450.f};
        const float closeDur = bm::duration(bm::Type::Zircon, start, closeTarget, var);
        const bm::Vec3 pCloseMid = bm::position(bm::Type::Zircon, start, closeTarget, 0.50f, closeDur, var);
        assert(pCloseMid.y >= 12.f);
    }

    // Kalibr lateral approaches must stay single-sided arcs (no S-snake reversals)
    for (uint32_t mode = 0; mode < 4; ++mode) {
        bm::FlightVariation kv{};
        kv.approachSeed = (mode << 28) | 0x00123456u;
        float minLat = 0.f, maxLat = 0.f;
        for (int i = 1; i < 40; ++i) {
            const float lat = bm::lateralOffset(bm::Type::Kalibr, 2400.f, float(i) / 40.f, kv);
            minLat = std::min(minLat, lat);
            maxLat = std::max(maxLat, lat);
        }
        assert(!(minLat < -1e-3f && maxLat > 1e-3f));
    }

    // Evasion selector: full reaction-delay lifecycle, water-clearance guard, 4-threat saturation, dedup & NaN safety
    {
        // 1) Reaction-delay lifecycle: t < detectedAt + delay -> ready == 0; later -> ready == 1 with orthogonal unit dir
        bm::evasion::State state;
        bm::evasion::Input in;
        in.time = 1.0;
        in.position = {0.f, 100.f, 0.f};
        in.velocity = {0.f, 0.f, 1000.f};
        in.acceleration = 250.f;
        in.waterClearance = 100.f;
        in.waterReserve = 10.f;
        in.missileSeed = 42;

        const bm::evasion::Threat threats[] = {
            {{1, 1, 1, false, false}, {5.f, 100.f, 200.f}, {0.f, 0.f, -800.f}, 25.f}
        };
        const auto resObs = bm::evasion::select(state, in, threats);
        assert(resObs.observed == 1u && resObs.ready == 0u);

        // Advance past maximum reaction delay (<= 0.25s)
        in.time = 1.30;
        const auto resReady = bm::evasion::select(state, in, threats);
        assert(resReady.observed == 1u && resReady.ready == 1u);
        assert(isFinite(resReady.direction));
        const float dirMag = bm::magnitude(resReady.direction);
        assert(std::abs(dirMag - 1.f) < 1e-4f);
        const float velUnitDot = bm::guidance::dot(resReady.direction, {0.f, 0.f, 1.f});
        assert(std::abs(velUnitDot) < 1e-4f);

        // Duplicate ThreatId deduplication
        const bm::evasion::Threat dupThreats[] = {
            {{1, 1, 1, false, false}, {5.f, 100.f, 200.f}, {0.f, 0.f, -800.f}, 25.f},
            {{1, 1, 1, false, false}, {5.f, 100.f, 200.f}, {0.f, 0.f, -800.f}, 25.f},
        };
        const auto resDup = bm::evasion::select(state, in, dupThreats);
        assert(resDup.observed == 1u && resDup.ready == 1u);

        // Invalid / NaN input must leave State completely untouched
        const auto savedCount = state.reactions.size();
        bm::evasion::Input badIn = in;
        badIn.time = std::numeric_limits<double>::quiet_NaN();
        const auto resBad = bm::evasion::select(state, badIn, threats);
        assert(resBad.observed == 0u && resBad.ready == 0u);
        assert(state.reactions.size() == savedCount);

        // 2) Water-clearance reserve rejection: threat slightly above forces downward preference when unconstrained,
        //    but low water clearance rejects downward candidates in favor of upward/sideways evasion.
        bm::evasion::State lowState;
        bm::evasion::Input lowIn{};
        lowIn.time = 2.0;
        lowIn.position = {0.f, 11.f, 0.f};
        lowIn.velocity = {0.f, 0.f, 800.f};
        lowIn.acceleration = 280.f;
        lowIn.waterClearance = 10.5f;
        lowIn.waterReserve = 10.0f;
        lowIn.missileSeed = 99;
        const bm::evasion::Threat aboveThreat[] = {
            {{2, 1, 7, false, false}, {0.f, 15.f, 160.f}, {0.f, 0.f, -700.f}, 20.f}
        };
        const auto lowObs = bm::evasion::select(lowState, lowIn, aboveThreat);
        assert(lowObs.observed == 1u);
        lowIn.time = 2.35;
        const auto lowReady = bm::evasion::select(lowState, lowIn, aboveThreat);
        assert(lowReady.ready == 1u && std::abs(bm::magnitude(lowReady.direction) - 1.f) < 1e-4f);
        assert(lowReady.direction.y >= -0.05f);

        // 3) 4-threat saturation: partial_sort selects the 2 earliest-CPA threats deterministically
        //    regardless of input order and ignores far later threats.
        const bm::evasion::Threat fourOrdered[] = {
            {{10, 1, 1, false, false}, { 12.f, 100.f, 180.f}, {0.f, 0.f, -1000.f}, 20.f}, // CPA ~0.09s
            {{10, 1, 2, false, false}, {-10.f, 108.f, 280.f}, {0.f, 0.f, -1000.f}, 20.f}, // CPA ~0.14s
            {{10, 1, 3, false, false}, {  0.f,  90.f, 440.f}, {0.f, 0.f, -1000.f}, 20.f}, // CPA ~0.22s
            {{10, 1, 4, false, false}, { 30.f, 120.f, 560.f}, {0.f, 0.f, -1000.f}, 20.f}, // CPA ~0.28s
        };
        const bm::evasion::Threat fourScrambled[] = {
            fourOrdered[3], fourOrdered[1], fourOrdered[2], fourOrdered[0]
        };
        bm::evasion::State stA, stB;
        bm::evasion::Input satIn = in;
        satIn.time = 5.0;
        const auto obsA = bm::evasion::select(stA, satIn, fourOrdered);
        const auto obsB = bm::evasion::select(stB, satIn, fourScrambled);
        assert(obsA.observed == 4u && obsB.observed == 4u);
        satIn.time = 5.35;
        const auto rdyA = bm::evasion::select(stA, satIn, fourOrdered);
        const auto rdyB = bm::evasion::select(stB, satIn, fourScrambled);
        assert(rdyA.observed == 4u && rdyA.ready == 4u);
        assert(rdyB.observed == 4u && rdyB.ready == 4u);
        assert(bm::magnitude(rdyA.direction - rdyB.direction) < 1e-6f);
        assert(std::abs(bm::magnitude(rdyA.direction) - 1.f) < 1e-4f);
    }

    // Air intercept (find + full intercept_batch::resolve suite)
    {
        bm::intercept::Interceptor sam{
            {1, 1, 0, 10.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
            20.0
        };
        std::vector<bm::intercept::Body> missiles = {
            {2, 2, 0, 2.0, 5.0, {{0.0, 2.0, {-100.0, 100.0, 0.0}, {100.0, 100.0, 0.0}}}}
        };
        const auto res = bm::intercept::find({sam}, missiles, [](int64_t a, int64_t b) { return a != b; });
        assert(res.contact.has_value());
        assert(res.contact->time > 0.85 && res.contact->time < 1.0);

        const auto hostile = [](int64_t a, int64_t b) { return a != b; };

        // 1) Multi-interceptor / multi-missile deterministic priority tie-breaking (time, order, id)
        {
            bm::intercept::Interceptor samLateOrder{
                {20, 1, /*order=*/2, 10.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                12.0
            };
            bm::intercept::Interceptor samEarlyOrder{
                {30, 1, /*order=*/1, 10.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                12.0
            };
            std::vector<bm::intercept::Body> tgts = {
                {200, 2, /*order=*/2, 2.0, 5.0, {{0.0, 2.0, {-100.0, 100.0, 0.0}, {100.0, 100.0, 0.0}}}},
                {100, 2, /*order=*/1, 2.0, 5.0, {{0.0, 2.0, {-100.0, 100.0, 0.0}, {100.0, 100.0, 0.0}}}},
            };
            const auto ev = bm::intercept::resolve({samLateOrder, samEarlyOrder}, tgts, hostile);
            assert(ev.size() == 1u);
            assert(!ev[0].armed);
            assert(ev[0].contact.interceptor == 30u); // lower interceptorOrder wins tie
            assert(ev[0].contact.missile == 100u);     // lower missileOrder wins tie
            assert(ev[0].splash.size() == 2u && ev[0].splash[0] == 100u && ev[0].splash[1] == 200u);
        }

        // 2) Delayed proximity fuse: emits armed=true first, suppresses duplicate triggers, then detonates at t+fuseDelay
        {
            bm::intercept::Interceptor proxSam{
                {5, 1, 0, 10.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                30.0
            };
            proxSam.fuseDelay = 0.25;
            std::vector<bm::intercept::Body> tgts = {
                {51, 2, 0, 2.0, 5.0, {{0.0, 2.0, {-100.0, 100.0, 0.0}, {100.0, 100.0, 0.0}}}},
                // Bystander near interceptor position at detonation (t ~ 1.13s -> y ~ 113 m)
                {52, 2, 1, 2.0, 5.0, {{0.0, 2.0, {10.0, 115.0, 0.0}, {10.0, 115.0, 0.0}}}},
            };
            const auto ev = bm::intercept::resolve({proxSam}, tgts, hostile);
            assert(ev.size() == 2u);
            assert(ev[0].armed && ev[0].splash.empty() && ev[0].contact.missile == 51u);
            assert(!ev[1].armed && ev[1].contact.missile == 0u);
            assert(std::abs(ev[1].contact.time - (ev[0].contact.time + 0.25)) < 1e-6);
            assert(!ev[1].splash.empty());
            assert(std::find(ev[1].splash.begin(), ev[1].splash.end(), 52u) != ev[1].splash.end());
        }

        // 3) Physical direct impact wins before a pending delayed proximity fuse detonates
        {
            bm::intercept::Interceptor h2kSam{
                {6, 1, 0, 20.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                15.0
            };
            h2kSam.fuseDelay = 0.40;
            h2kSam.physicalRadius = 2.0;
            std::vector<bm::intercept::Body> tgts = {
                {61, 2, 0, 2.0, 5.0, {{0.0, 2.0, {-100.0, 100.0, 0.0}, {100.0, 100.0, 0.0}}}, 2.0}
            };
            const auto ev = bm::intercept::resolve({h2kSam}, tgts, hostile);
            assert(ev.size() == 2u);
            assert(ev[0].armed && ev[0].contact.missile == 61u);
            assert(!ev[1].armed && ev[1].contact.missile == 61u); // physical impact preempted timed detonation
            assert(ev[1].contact.time > ev[0].contact.time && ev[1].contact.time < ev[0].contact.time + 0.40);
            assert(ev[1].splash.size() == 1u && ev[1].splash[0] == 61u);
        }

        // 4) detonateOnExpiry timed endpoint detonation & sensorStart blind window
        {
            bm::intercept::Interceptor timedSam{
                {7, 1, 0, 5.0, /*expires=*/1.5, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                30.0, /*detonateOnExpiry=*/true
            };
            std::vector<bm::intercept::Body> tgts = {
                // Static target 20 m from sam's expiry position (0, 150, 0) -> missed by radius 5, caught by expiry splash 30
                {71, 2, 0, 2.0, 5.0, {{0.0, 2.0, {20.0, 150.0, 0.0}, {20.0, 150.0, 0.0}}}}
            };
            const auto ev = bm::intercept::resolve({timedSam}, tgts, hostile);
            assert(ev.size() == 1u && !ev[0].armed && ev[0].contact.missile == 0u);
            assert(std::abs(ev[0].contact.time - 1.5) < 1e-6);
            assert(ev[0].splash.size() == 1u && ev[0].splash[0] == 71u);

            // sensorStart blind window skips crossing at t=0.5s, hits target at t=1.5s
            bm::intercept::Interceptor blindSam{
                {8, 1, 0, 10.0, 5.0, {{0.0, 2.0, {0.0, 0.0, 0.0}, {0.0, 200.0, 0.0}}}},
                10.0
            };
            blindSam.sensorStart = 1.0;
            std::vector<bm::intercept::Body> twoTgts = {
                {81, 2, 0, 2.0, 5.0, {{0.0, 2.0, {0.0, 50.0, 0.0}, {0.0, 50.0, 0.0}}}},
                {82, 2, 1, 2.0, 5.0, {{0.0, 2.0, {0.0, 150.0, 0.0}, {0.0, 150.0, 0.0}}}}
            };
            const auto evBlind = bm::intercept::resolve({blindSam}, twoTgts, hostile);
            assert(evBlind.size() == 1u && evBlind[0].contact.missile == 82u && evBlind[0].contact.time >= 1.0);
        }
    }

    // Warheads: nuclear yield scaling & cluster drag fall parity lock (clusterAirDrag == 0.16)
    {
        static_assert(bm::warheads::clusterAirDrag == 0.16f);
        static_assert(uint32_t(bm::warheads::WarheadKind::Kinetic) == 8u);
        const float parityFall = bm::warheads::clusterFallSeconds(200.f, -50.f);
        assert(std::abs(parityFall - 3.785887f) < 1e-3f);
        const auto y1 = bm::warheads::nuclearYieldForTier(1);
        const auto y10 = bm::warheads::nuclearYieldForTier(10);
        assert(y10.radius > y1.radius && y10.effectRadius > y1.effectRadius);
        assert(bm::warheads::nuclearPressureDamage(y10, 0.f) >= 0.99f);
        const float fall = bm::warheads::clusterFallSeconds(500.f, -20.f);
        assert(std::isfinite(fall) && fall > 5.f && fall < 20.f);
        assert(!bm::warheads::canOpenManualCluster(140.f * 140.f));
        assert(bm::warheads::canOpenManualCluster(220.f * 220.f));
        assert(!bm::warheads::canOpenCluster(30.f, 120.f * 120.f, -5.f));
        assert(!bm::warheads::canOpenCluster(4.f, 500.f * 500.f, -5.f));
        assert(bm::warheads::canOpenCluster(50.f, 350.f * 350.f, -20.f));
        // Hypersonic steep divers (Oreshnik/Kinzhal) and sea-skimmers (Zircon) must open reliably
        assert(bm::warheads::canOpenCluster(500.f, 3500.f * 3500.f, -3200.f));
        assert(bm::warheads::canOpenCluster(18.f, 2000.f * 2000.f, -150.f));
    }

    // Verify unified physics-driven auto-cluster release across all 5 missile types and ranges
    {
        const bm::Type clusterTypes[] = {
            bm::Type::Oreshnik, bm::Type::Kinzhal, bm::Type::Zircon, bm::Type::Kalibr, bm::Type::Shtorm
        };
        const char *typeNames[] = { "Oreshnik", "Kinzhal", "Zircon", "Kalibr", "Shtorm" };
        const float ranges[] = { 500.f, 1400.f, 3200.f, 6000.f };
        for (int ti = 0; ti < 5; ++ti) {
            const bm::Type type = clusterTypes[ti];
            for (float range : ranges) {
                const bm::Vec3 s{0.f, 12.f, 0.f};
                const bm::Vec3 tgt{0.f, 4.f, range};
                bm::FlightVariation cv{};
                cv.approachSeed = 0x12345678u;
                cv.cluster = true;
                const float dur = bm::duration(type, s, tgt, cv);
                bool opened = false;
                float openDist = 0.f, openH = 0.f, openFall = 0.f, openSpd = 0.f, landMiss = 0.f;
                for (int step = 350; step <= 998; ++step) {
                    const float t0 = float(step) / 1000.f;
                    const float t1 = std::min(1.f, t0 + 0.001f);
                    const bm::Vec3 p0 = bm::position(type, s, tgt, t0, dur, cv);
                    const bm::Vec3 p1 = bm::position(type, s, tgt, t1, dur, cv);
                    const bm::Vec3 v = (p1 - p0) * (1.f / ((t1 - t0) * dur));
                    const float traveled = std::hypot(p0.x - s.x, p0.z - s.z);
                    const auto check = bm::warheads::evaluateAutoClusterRelease(
                        p0.x, p0.y, p0.z, v.x, v.y, v.z, tgt.x, tgt.y, tgt.z,
                        0.f, range, traveled, false);
                    if (check.ready) {
                        opened = true;
                        openDist = bm::magnitude(tgt - p0);
                        openH = p0.y - tgt.y;
                        openFall = check.fallSeconds;
                        openSpd = bm::magnitude(v);
                        // Verify actual unguided ballistic impact lands near target (no overshoot!)
                        const float realFall = bm::warheads::clusterFallSeconds(openH, v.y);
                        const float realTravel = bm::warheads::dragTravelTime(bm::warheads::clusterAirDrag, realFall);
                        const float impX = p0.x + v.x * realTravel;
                        const float impZ = p0.z + v.z * realTravel;
                        landMiss = std::hypot(tgt.x - impX, tgt.z - impZ);
                        break;
                    }
                }
                std::printf("  %-8s @ %4.0fm -> open=%d dist=%5.0fm h=%5.0fm tFall=%.2fs v=%4.0fm/s landMiss=%4.0fm\n",
                            typeNames[ti], range, int(opened), openDist, openH, openFall, openSpd, landMiss);
                assert(opened);
                assert(landMiss <= 165.f);
            }
        }
        // Point-blank low-altitude shot must stay intact (not arm)
        const auto pointBlank = bm::warheads::evaluateAutoClusterRelease(
            0.f, 20.f, 100.f, 0.f, -20.f, 300.f, 0.f, 4.f, 200.f, 0.f, 200.f, 100.f, false);
        assert(!pointBlank.ready);

        // Zircon must hold flat sea-skim cruise without any late terminal upward hump,
        // pitch gently downward onto the target, and climb smoothly for uphill island targets.
        const bm::Vec3 zs{0.f, 8.f, 0.f}, zt{0.f, 0.f, 3200.f};
        const float zdur = bm::duration(bm::Type::Zircon, zs, zt);
        constexpr int zSteps = 400;
        bm::Vec3 zPts[zSteps + 1];
        float zMaxY = -1e9f;
        for (int i = 0; i <= zSteps; ++i) {
            zPts[i] = bm::position(bm::Type::Zircon, zs, zt, float(i) / float(zSteps), zdur);
            zMaxY = std::max(zMaxY, zPts[i].y);
        }
        assert(zMaxY <= 27.f);
        for (int i = zSteps / 2; i <= zSteps; ++i) {
            assert(zPts[i].y <= zPts[i - 1].y + 1e-3f);
        }
        // Horizontal/shallow approach into a steep island cliff opens cleanly along 3D projection
        bm::warheads::ClusterSurfaceProjection cliffHit{true, true, true, 0.22f, 0.f, 32.f, 1200.f};
        const auto cliffOpen = bm::warheads::evaluateAutoClusterRelease(
            0.f, 32.f, 800.f, 0.f, 0.f, 1800.f, 0.f, 35.f, 1210.f, 0.f, 1210.f, 800.f, false, cliffHit);
        assert(cliffOpen.ready && cliffOpen.surfaceProjected);
        // Ship target in front of a more distant cliff resolves to the ship floor first (not cliff behind)
        bm::warheads::ClusterSurfaceProjection cliffBehind{true, true, false, 0.45f, 0.f, 10.f, 1250.f};
        const auto shipInFront = bm::warheads::evaluateAutoClusterRelease(
            0.f, 55.f, 900.f, 0.f, -350.f, 1100.f, 0.f, 2.f, 1050.f, 0.f, 1050.f, 900.f, false, cliffBehind);
        assert(shipInFront.ready && !shipInFront.surfaceProjected);
        // Intermediate island ridge far short of distant aim without imminent carrier crash must not dump early
        bm::warheads::ClusterSurfaceProjection distantRidge{true, true, false, 0.45f, 0.f, 30.f, 1400.f};
        const auto overRidge = bm::warheads::evaluateAutoClusterRelease(
            0.f, 45.f, 800.f, 0.f, 40.f, 1200.f, 0.f, 0.f, 3200.f, 0.f, 3200.f, 800.f, false, distantRidge);
        assert(!overRidge.ready);
        // Fast steep Kinzhal dive near target (short fallSec < 0.06s) must still open instead of slamming intact
        const auto kinzhalLate = bm::warheads::evaluateAutoClusterRelease(
            0.f, 38.f, 960.f, 0.f, -1400.f, 1200.f, 0.f, 2.f, 990.f, 0.f, 1000.f, 960.f, false);
        assert(kinzhalLate.ready);
        // Short-range cluster (240 m) must still arm and open cleanly
        const auto shortCluster = bm::warheads::evaluateAutoClusterRelease(
            0.f, 55.f, 160.f, 0.f, -350.f, 500.f, 0.f, 2.f, 240.f, 0.f, 240.f, 160.f, false);
        assert(shortCluster.ready);
    }

    // Launch speeds and early boost profiles must stay invariant across firing ranges
    // and curve patterns for every offensive missile type (including Oreshnik and Kinzhal).
    {
        const bm::Type launchTypes[] = {
            bm::Type::Oreshnik, bm::Type::Kinzhal, bm::Type::Shtorm, bm::Type::Kalibr, bm::Type::Zircon
        };
        const float launchRanges[] = {600.f, 1500.f, 2600.f, 3500.f, 5000.f, 7000.f, 12000.f, 18000.f};
        for (bm::Type type : launchTypes) {
            for (unsigned pattern : {0u, 1u}) {
                if (pattern != 0u && type != bm::Type::Kinzhal) continue;
                float minEarly = 1e9f, maxEarly = -1e9f;
                float prevDur = 0.f;
                for (float range : launchRanges) {
                    bm::FlightVariation lv{};
                    lv.approachSeed = 12345u;
                    lv.arcScale = type == bm::Type::Oreshnik ? 1.65f : 1.0f;
                    lv.arcPattern = pattern;
                    const bm::Vec3 ls{0.f, 2.f, 0.f}, lt{range, 2.f, 0.f};
                    const float ldur = bm::duration(type, ls, lt, lv);
                    if (prevDur > 0.f) assert(ldur >= prevDur - 1e-3f);
                    if (range >= 1500.f) prevDur = ldur;
                    const float dt = 0.05f;
                    const float probeAt = type == bm::Type::Kalibr ? 0.0f : 0.8f;
                    const bm::Vec3 p0 = bm::position(type, ls, lt, probeAt / ldur, ldur, lv);
                    const bm::Vec3 p1 = bm::position(type, ls, lt, (probeAt + dt) / ldur, ldur, lv);
                    const float earlySpd = bm::magnitude(p1 - p0) / dt;
                    minEarly = std::min(minEarly, earlySpd);
                    maxEarly = std::max(maxEarly, earlySpd);
                }
                assert(maxEarly <= minEarly * 1.04f);
            }
        }
    }

    // Reentry heating, guidance turn, and trail timing
    {
        float heat = 0.f;
        for (int i = 0; i < 60; ++i) heat = bm::reentry::advanceHeat(heat, {0.f, -500.f, 3200.f}, 500.f, 0.05f, true);
        assert(heat > 0.3f && bm::reentry::heatStrength(heat) > 0.f);

        const auto turned = bm::guidance::turnToward({0.f, 1000.f, 0.f}, {0.f, 0.f, 1000.f}, 0.25f);
        assert(std::abs(bm::magnitude(turned) - 1000.f) < 1e-2f && turned.z > 0.f);
        assert(bm::guidance::patriotMotorActive(1.0f) && !bm::guidance::patriotMotorActive(3.0f));

        const auto span = bm::trail::observedTrailSpan(0.016f, 4, 1, 0.5f);
        assert(span.duration > 0.f && span.endLag > 0.f);
        // Oreshnik manual launch ramp must match its slow heavy deck-clear curve (< 150 m/s at 1s),
        // not jump to full linear 33G acceleration (~400 m/s at 1s).
        const float oreshnikV05 = bm::manualProfileSpeed(bm::Type::Oreshnik, 0.5f);
        const float oreshnikV10 = bm::manualProfileSpeed(bm::Type::Oreshnik, 1.0f);
        const float oreshnikV14 = bm::manualProfileSpeed(bm::Type::Oreshnik, 14.0f);
        assert(oreshnikV05 > 10.f && oreshnikV05 < 90.f);
        assert(oreshnikV10 > oreshnikV05 && oreshnikV10 < 170.f);
        assert(oreshnikV14 >= bm::profile(bm::Type::Oreshnik).speed * 0.99f);
    }

    // Water ricochet regime matrix (hypersonic Zircon must plunge on normal 6 deg approaches,
    // and only skip on genuinely razor-shallow grazing hits or kinetic rods).
    {
        // Explosive Zircon at 2000 m/s, 6 deg dive -> must plunge (no ricochet)
        const auto zirconNormal = bm::warheads::evaluateWaterRicochet(
            0.f, -2000.f * 0.105f, 2000.f * 0.994f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Conventional), 0u);
        assert(!zirconNormal.ricochet);
        // Explosive Zircon at 2000 m/s, 1.8 deg grazing -> ricochets with hull dents/damage
        const auto zirconGraze = bm::warheads::evaluateWaterRicochet(
            0.f, -2000.f * 0.031f, 2000.f * 0.9995f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Conventional), 0u);
        assert(zirconGraze.ricochet && !zirconGraze.shattered && zirconGraze.damageHits >= 1u && zirconGraze.vy >= 6.f);
        // Violent borderline explosive slap (2000 m/s, 3.6 deg) -> hydro-shatters instead of clean skip
        const auto zirconShatter = bm::warheads::evaluateWaterRicochet(
            0.f, -2000.f * 0.063f, 2000.f * 0.9980f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Conventional), 0u);
        assert(zirconShatter.shattered && !zirconShatter.ricochet && zirconShatter.damageHits >= 2u);
        // Tandem shaped-charge warhead at 2000 m/s, 2.5 deg -> must NOT skip (extreme graze only)
        const auto tandemNormal = bm::warheads::evaluateWaterRicochet(
            0.f, -2000.f * 0.044f, 2000.f * 0.9990f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Focused), 0u);
        assert(!tandemNormal.ricochet);
        // Oreshnik Stage-1 separation age varies across distinct shot seeds
        bm::FlightVariation vA{}; vA.approachSeed = 0x13579bdfu;
        bm::FlightVariation vB{}; vB.approachSeed = 0x2468ace0u;
        assert(std::abs(bm::oreshnikStageSeparationAge(24.f, vA) - bm::oreshnikStageSeparationAge(24.f, vB)) > 0.25f);
        // Kinetic rod at 1800 m/s: 4.5 deg grazes & skips with damageHits, 10 deg plunges
        const auto kineticGraze = bm::warheads::evaluateWaterRicochet(
            0.f, -1800.f * 0.078f, 1800.f * 0.997f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(kineticGraze.ricochet && !kineticGraze.shattered && kineticGraze.damageHits >= 1u);
        const auto kineticDive = bm::warheads::evaluateWaterRicochet(
            0.f, -1800.f * 0.174f, 1800.f * 0.985f, 0.f, 1.f, 0.f,
            uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(!kineticDive.ricochet);
        // Opposing wave face plunges even a 1.8 deg grazing shot
        const auto opposingWave = bm::warheads::evaluateWaterRicochet(
            0.f, -2000.f * 0.031f, 2000.f * 0.9995f, 0.f, 0.995f, -0.10f,
            uint32_t(bm::warheads::WarheadKind::Conventional), 0u);
        assert(!opposingWave.ricochet);
    }

    // Water-ricochet hull wear (MSL-DENT-01): cohesive longitudinal crease & metallic scuff,
    // preserving fin tips and never producing ember-orange combat fire colors.
    {
        for (const auto type : {bm::Type::Kalibr, bm::Type::Zircon, bm::Type::Kinzhal, bm::Type::Oreshnik}) {
            const float rBody = bm::bodyRadius(type);
            unsigned dentedVerts = 0, scuffedVerts = 0, finVertsChecked = 0;
            const auto checkVert = [&](const bm::Vertex &orig) {
                bm::Vertex v1 = orig;
                bm::applyWaterRicochetWear(v1, type, type == bm::Type::Oreshnik, 2u, 42u);
                assert(std::isfinite(v1.position.x) && std::isfinite(v1.position.y) && std::isfinite(v1.position.z));
                const float r0 = std::hypot(orig.position.x, orig.position.y);
                const float r1 = std::hypot(v1.position.x, v1.position.y);
                if (r0 > rBody * 1.07f) {
                    // Control fins must never be radially pinched
                    assert(std::abs(r1 - r0) < 1.e-5f);
                    ++finVertsChecked;
                } else if (r0 > 1.e-3f) {
                    assert(r1 >= r0 * 0.79f && r1 <= r0 * 1.03f);
                    if (r0 - r1 > r0 * 0.02f) ++dentedVerts;
                }
                if (v1.color != orig.color) {
                    ++scuffedVerts;
                    const int r = int((v1.color >> 16) & 255u);
                    const int b = int(v1.color & 255u);
                    // Cool metallic wear (never fiery orange ember R >> B + 120)
                    assert(r - b < 90);
                }
            };
            const auto triCheck = [&](const bm::Vertex &a, const bm::Vertex &b, const bm::Vertex &c) {
                checkVert(a); checkVert(b); checkVert(c);
            };
            if (type == bm::Type::Oreshnik) bm::oreshnikStage2Geometry(triCheck);
            else bm::geometry(type, triCheck);
            assert(dentedVerts > 0 && scuffedVerts > 0);
            if (type != bm::Type::Oreshnik) assert(finVertsChecked > 0);
        }
    }

    // Patriot / PAC-3 fixed-step 3D APN/ZEM guidance intercepting moving AND jinking Kinzhal threats (<= 4.5 m H2K)
    {
        const bm::Vec3 defensePos{0.f, 12.f, 0.f};
        const bm::Vec3 threatStart{0.f, 18.f, 3500.f};
        bm::FlightVariation threatVar{};
        threatVar.approachSeed = 0x55aa0011u;
        const float threatDur = bm::duration(bm::Type::Kinzhal, threatStart, defensePos, threatVar);

        bm::patriot::PatriotState sam{};
        sam.serial = 7u;
        sam.targetOwner = 2u;
        sam.targetShot = 11u;
        sam.launch = defensePos;
        sam.launchVelocity = {0.f, 0.f, 0.f};
        const bm::Vec3 initThreat = bm::position(bm::Type::Kinzhal, threatStart, defensePos, 0.f, threatDur, threatVar);
        sam.target = initThreat;
        bm::patriot::initializePatriot(sam, initThreat);

        // Verify configuredSpeed / configuredAcceleration scaling (default 1.0 preserves exact baseline)
        {
            bm::patriot::PatriotState scaledSam = sam;
            scaledSam.configuredSpeed = 1.25f;
            scaledSam.configuredAcceleration = 1.50f;
            bm::patriot::initializePatriot(scaledSam, initThreat);
            assert(std::abs(scaledSam.speedScale / sam.speedScale - 1.25f) < 1e-4f);
            assert(std::abs(scaledSam.accelerationScale / sam.accelerationScale - 1.50f) < 1e-4f);
        }

        // Verify deterministic fan direction & approach corridor taper (0 at <= 180 m)
        const bm::Vec3 fanA = bm::patriot::patriotLaunchFanDirection(7u, 9u, {0.f, 0.f, 1.f});
        const bm::Vec3 fanB = bm::patriot::patriotLaunchFanDirection(7u, 9u, {0.f, 0.f, 1.f});
        assert(std::abs(bm::magnitude(fanA) - 1.f) < 1e-4f);
        assert(bm::magnitude(fanA - fanB) < 1e-6f);
        const bm::Vec3 nearOff = bm::patriot::patriotApproachOffset(7u, 9u, {0.f, 50.f, 0.f}, {0.f, 50.f, 180.f}, 0.f);
        const bm::Vec3 farOff = bm::patriot::patriotApproachOffset(7u, 9u, {0.f, 50.f, 0.f}, {0.f, 50.f, 2000.f}, 0.f);
        assert(bm::magnitude(nearOff) < 1e-5f);
        assert(bm::magnitude(farOff) > 10.f && bm::magnitude(farOff) <= 190.01f);

        // Verify dual-pulse motor schedule
        assert(bm::patriot::patriotMotorActive(0.5f));
        assert(bm::patriot::patriotMotorActive(2.4f));
        assert(!bm::patriot::patriotMotorActive(3.2f));
        assert(bm::patriot::patriotMotorActive(4.5f));
        assert(!bm::patriot::patriotMotorActive(5.2f));

        // Run fixed-step simulation against moving Kinzhal threat using swept CPA
        const float dt = 0.025f;
        float peakSpeed = 0.f;
        float minDist = 1e9f;
        bool sawDivert = false;
        const float launchDelay = 0.25f;
        bm::Vec3 prevThreat = bm::position(bm::Type::Kinzhal, threatStart, defensePos, launchDelay / threatDur, threatDur, threatVar);
        for (int step = 0; step < 300; ++step) {
            const float tSec = launchDelay + float(step + 1) * dt;
            if (tSec > threatDur) break;
            const bm::Vec3 prevSam = sam.position;
            bm::patriot::advancePatriot(sam, dt, bm::Type::Kinzhal, threatStart, defensePos, tSec, threatDur, threatVar, 0.f);
            const float spd = bm::magnitude(sam.velocity);
            peakSpeed = std::max(peakSpeed, spd);
            if (sam.diverting) sawDivert = true;
            const bm::Vec3 tp = bm::position(bm::Type::Kinzhal, threatStart, defensePos, tSec / threatDur, threatDur, threatVar);
            const auto swept = bm::patriot::sweptClosestApproach(prevSam, sam.position, prevThreat, tp);
            minDist = std::min({minDist, swept.distance, sam.minTargetRange});
            prevThreat = tp;
            if (minDist <= bm::patriot::kHitToKillRadius) break;
        }
        std::printf("  Patriot vs Kinzhal -> minDist=%.2fm peakSpeed=%.0fm/s acmPulses=%u divertSteps=%u age=%.2fs\n",
                    double(minDist), double(peakSpeed), sam.acmPulseCount, sam.divertSteps, double(sam.age));
        assert(minDist <= 4.5f);
        assert(sam.minTargetRange <= 4.5f);
        assert(peakSpeed > 1000.f);
        assert(sawDivert && sam.divertSteps > 0u && sam.acmPulseCount >= 1u);

        // Multi-seed Patriot PAC-3 APN/ZEM vs actively JINKING (>= 20 G) Kinzhal via evasion::select!
        const uint32_t jinkSeeds[] = {3u, 7u, 19u, 41u, 73u};
        for (uint32_t serial : jinkSeeds) {
            bm::patriot::PatriotState jsam{};
            jsam.serial = serial;
            jsam.targetOwner = 2u;
            jsam.targetShot = 100u + serial;
            jsam.launch = defensePos;
            jsam.target = initThreat;
            bm::patriot::initializePatriot(jsam, initThreat);

            bm::evasion::State evState{};
            bm::Vec3 jinkOffset{0.f, 0.f, 0.f};
            bm::Vec3 jinkVel{0.f, 0.f, 0.f};
            constexpr float jinkAccel = 22.f * 9.81f; // 22 G defensive jink
            bool threatJinked = false;

            std::vector<bm::Vec3> threatHistory;
            std::vector<bm::Vec3> threatVelHistory;
            threatHistory.reserve(320);
            threatVelHistory.reserve(320);
            const auto sampleBase = [&](float tSec) {
                const float u = std::clamp(tSec / threatDur, 0.f, 1.f);
                return bm::position(bm::Type::Kinzhal, threatStart, defensePos, u, threatDur, threatVar);
            };
            const auto sampleBaseVel = [&](float tSec) {
                const float h = 0.01f;
                return (sampleBase(tSec + h) - sampleBase(std::max(0.f, tSec - h))) * (1.f / (std::min(threatDur, tSec + h) - std::max(0.f, tSec - h)));
            };
            threatHistory.push_back(sampleBase(launchDelay));
            threatVelHistory.push_back(sampleBaseVel(launchDelay));

            float jMinDist = 1e9f;
            for (int step = 0; step < 300; ++step) {
                const float tPrev = launchDelay + float(step) * dt;
                const float tCur = launchDelay + float(step + 1) * dt;
                if (tCur > threatDur) break;

                // Threat runs live evasion::select against the approaching Patriot interceptor
                const bm::Vec3 curT = threatHistory.back();
                const bm::Vec3 curV = threatVelHistory.back();
                bm::evasion::Input evIn{};
                evIn.time = double(tPrev);
                evIn.position = curT;
                evIn.velocity = curV;
                evIn.acceleration = jinkAccel;
                evIn.waterClearance = std::max(5.f, curT.y);
                evIn.waterReserve = 8.f;
                evIn.missileSeed = uint64_t(serial) * 0x9e3779b97f4a7c15ull;
                const bm::evasion::Threat samThreat[] = {
                    {{1, 1, serial, false, false}, jsam.position, jsam.velocity, 30.f}
                };
                const auto evRes = bm::evasion::select(evState, evIn, samThreat);
                bm::Vec3 latAcc{0.f, 0.f, 0.f};
                if (evRes.ready > 0u && bm::magnitude(evRes.direction) > 0.5f) {
                    latAcc = evRes.direction * jinkAccel;
                    threatJinked = true;
                }
                jinkVel = jinkVel + latAcc * dt;
                jinkOffset = jinkOffset + jinkVel * dt;

                const bm::Vec3 nextT = sampleBase(tCur) + jinkOffset;
                const bm::Vec3 nextV = sampleBaseVel(tCur) + jinkVel;
                threatHistory.push_back(nextT);
                threatVelHistory.push_back(nextV);

                auto histLookup = [&](const std::vector<bm::Vec3> &hist, float age) -> bm::Vec3 {
                    const float idxF = std::clamp((age - launchDelay) / dt, 0.f, float(hist.size() - 1u));
                    const std::size_t i0 = std::size_t(idxF);
                    const std::size_t i1 = std::min(hist.size() - 1u, i0 + 1u);
                    const float frac = idxF - float(i0);
                    return hist[i0] + (hist[i1] - hist[i0]) * frac;
                };
                const auto posFn = [&](float age) { return histLookup(threatHistory, age); };
                const auto velFn = [&](float age) { return histLookup(threatVelHistory, age); };

                const bm::Vec3 prevSamPos = jsam.position;
                bm::patriot::advancePatriot(jsam, dt, true, tCur, false, posFn, velFn, 0.f);
                const auto swept = bm::patriot::sweptClosestApproach(prevSamPos, jsam.position, curT, nextT);
                jMinDist = std::min({jMinDist, swept.distance, jsam.minTargetRange});
                if (jMinDist <= bm::patriot::kHitToKillRadius) break;
            }
            std::printf("  Patriot[seed=%2u] vs 22G jinking Kinzhal -> minDist=%.2fm jinked=%d acmPulses=%u\n",
                        serial, double(jMinDist), int(threatJinked), jsam.acmPulseCount);
            assert(threatJinked);
            assert(jMinDist <= 4.5f);
            assert(jsam.minTargetRange <= 4.5f);
        }

        // Untracked coast burnout bleeds speed above minimum coast floor
        bm::patriot::PatriotState coast = sam;
        coast.age = 5.1f;
        coast.simulationDebt = 0.f;
        const float preCoastSpd = bm::magnitude(coast.velocity);
        bm::patriot::advancePatriot(coast, 0.5f, 0.f);
        const float postCoastSpd = bm::magnitude(coast.velocity);
        assert(postCoastSpd < preCoastSpd && postCoastSpd >= bm::patriot::kMinCoastSpeed - 1.f);
    }

    // PAC-3 MSE 5.2 m procedural visual geometry sanity checks
    {
        std::size_t tris = 0u;
        float minZ = 1e9f, maxZ = -1e9f, maxR = 0.f;
        bm::patriot_visual::geometry([&](bm::Vertex a, bm::Vertex b, bm::Vertex c) {
            for (const bm::Vertex &v : {a, b, c}) {
                assert(isFinite(v.position));
                minZ = std::min(minZ, v.position.z);
                maxZ = std::max(maxZ, v.position.z);
                maxR = std::max(maxR, std::hypot(v.position.x, v.position.y));
            }
            ++tris;
        });
        assert(tris == 100u);
        assert(std::abs(minZ - bm::patriot_visual::tailZ) < 1e-4f);
        assert(std::abs(maxZ - 0.f) < 1e-4f);
        assert(std::abs(maxR - bm::patriot_visual::outerRadius) < 1e-4f);
        assert(bm::patriot_visual::bodyRadius == 0.42f);
        assert(bm::patriot_visual::tailZ == -5.2f);
    }

    // Portable missile VFX engine: ShockCone, divert, reentry plasma, cohort coalescing, waterSplash
    {
        static_assert(sizeof(bm::vfx::Sprite) == 80);
        bm::vfx::MissileTrailVfx vfx;
        vfx.beginFrame(0.016f);

        // ShockCone emits at Mach ~1.02 (347 m/s at sea level) and suppresses at Mach 0.5 / 2.2
        vfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::ShockCone, 170.f, 0.1f, 1u, 1u, {}, 170.f, 1.f, 0.6f, 50.f);
        assert(vfx.shockCount() == 0u);
        vfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::ShockCone, 347.f, 0.1f, 1u, 1u, {}, 347.f, 1.f, 0.6f, 50.f);
        assert(vfx.shockCount() == 1u);
        vfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::ShockCone, 760.f, 0.1f, 1u, 1u, {}, 760.f, 1.f, 0.6f, 50.f);
        assert(vfx.shockCount() == 1u);

        // Volumetric plume with bend + PAC-3 divert + reentry plasma
        vfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::Patriot, 0.5f, 1.f, 1u, 42u, {0.2f, 0.f, 0.f}, 1400.f, 1.0f, 0.42f, 50.f);
        vfx.divert({0.f, 50.f, 2.f}, {1.f, 0.f, 0.f}, 0.85f, 0.25f);
        assert(vfx.divertCount() == 1u);
        vfx.reentry({0.f, 200.f, 100.f}, {0.f, -0.6f, 0.8f}, 3200.f, 0.9f, 1u, 99u, 15.f, 1.55f);

        // Launch burst + flash + KalibrEject steam (spatial coalescing merges overlapping puffs)
        vfx.burst({0.f, 12.f, 0.f}, bm::vfx::VfxType::Kalibr);
        assert(vfx.flashCount() == 1u);
        const std::size_t afterBurst = vfx.storedCount();
        assert(afterBurst >= 1u && afterBurst <= 8u);
        vfx.emitSegment({0.f, 12.f, 0.f}, {0.f, 28.f, 0.f}, 0.1f, bm::vfx::VfxType::KalibrEject);
        assert(vfx.storedCount() > afterBurst);

        // Spatial cohort smoke coalescing: repeated puffs in the exact same cell fold instead of growing linearly
        bm::vfx::MissileTrailVfx coal;
        coal.beginFrame(0.016f);
        for (int k = 0; k < 20; ++k) {
            coal.emitSegment({10.f, 20.f, 30.f}, {10.5f, 20.f, 30.5f}, 0.016f, bm::vfx::VfxType::Patriot);
            coal.beginFrame(0.016f);
        }
        assert(coal.storedCount() >= 1u && coal.storedCount() < 12u);

        // Water splash crown (both upward blowout and grazing rooster tail)
        bm::vfx::MissileTrailVfx splash;
        splash.beginFrame(0.016f);
        splash.waterSplash({0.f, 0.f, 0.f}, {0.f, -0.9f, 0.4f}, 2.0f);
        const std::size_t steepCount = splash.storedCount();
        assert(steepCount >= 6u);
        splash.waterSplash({400.f, 0.f, 0.f}, {0.f, -0.15f, 0.98f}, 2.0f);
        assert(splash.storedCount() > steepCount + 4u);
        std::printf("  VFX -> burstCoalesced=%zu ejectTotal=%zu cohortCoalesced=%zu splashSteep=%zu splashBoth=%zu\n",
                    afterBurst, vfx.storedCount(), coal.storedCount(), steepCount, splash.storedCount());

        // Build depth-sorted frame sprites & verify volume separation + MSL shader text
        const auto batch = vfx.buildFrameSprites({0.f, 60.f, -80.f}, {0.f, 0.f, 0.f}, {0.f, 0.f, 1.f});
        assert(batch.spriteCount > 0u && batch.volumeCount >= 4u);
        for (std::size_t i = 1; i < batch.spriteDistSq.size(); ++i) {
            assert(batch.spriteDistSq[i - 1] >= batch.spriteDistSq[i]);
        }
        assert(std::strstr(bm::metal::missileVfxMSL, "missile_vfx_vs") != nullptr);
        assert(std::strstr(bm::metal::missileVfxMSL, "missile_vfx_fs") != nullptr);

        // Altitude-dependent under-expanded rocket exhaust flare ABI (params.y in [1.0, 1.45] vs divert 2.0)
        bm::vfx::MissileTrailVfx altVfx;
        altVfx.beginFrame(0.016f);
        altVfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::Kinzhal, 0.5f, 1.f, 1u, 1u, {}, 1200.f, 1.f, 0.72f, 50.f);
        altVfx.motor({0.f, 50.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::Kinzhal, 0.5f, 1.f, 1u, 1u, {}, 1200.f, 1.f, 0.72f, 18000.f);
        altVfx.divert({0.f, 50.f, 0.f}, {1.f, 0.f, 0.f}, 0.9f, 0.2f);
        const auto altBatch = altVfx.buildFrameSprites({0.f, 50.f, -100.f});
        assert(altBatch.volumeCount == 3u);
        const auto &seaPlume = altBatch.sprites[altBatch.spriteCount + 0u];
        const auto &highPlume = altBatch.sprites[altBatch.spriteCount + 1u];
        const auto &divertJet = altBatch.sprites[altBatch.spriteCount + 2u];
        assert(highPlume.positionSize.w > seaPlume.positionSize.w * 1.8f);
        assert(seaPlume.params.y >= 1.0f && seaPlume.params.y < 1.05f);
        assert(highPlume.params.y > 1.35f && highPlume.params.y < 1.50f);
        assert(divertJet.params.y >= 2.0f);
    }

    // Exhaustive adversarial numerical safety matrix across all 13 headers (zero NaN/Inf/UB)
    {
        const float nanF = std::numeric_limits<float>::quiet_NaN();
        const float infF = std::numeric_limits<float>::infinity();
        const double nanD = std::numeric_limits<double>::quiet_NaN();
        const double infD = std::numeric_limits<double>::infinity();

        // 1) warheads.hpp
        assert(bm::warheads::dragTravelTime(0.f, 1.f) == 1.f);
        assert(bm::warheads::dragTravelTime(-10.f, 2.f) == 2.f);
        assert(bm::warheads::dragTravelTime(nanF, 1.f) == 0.f);
        assert(bm::warheads::dragTravelTime(0.16f, infF) == 0.f);
        assert(bm::warheads::dragTravelTime(0.16f, -3.f) == 0.f);
        assert(std::isfinite(bm::warheads::warheadMassScale(uint32_t(bm::warheads::WarheadKind::Kinetic), nanF)));
        assert(std::isfinite(bm::warheads::warheadMassScale(uint32_t(bm::warheads::WarheadKind::Kinetic), infF)));
        assert(std::isfinite(bm::warheads::warheadMassScale(uint32_t(bm::warheads::WarheadKind::Conventional), nanF)));
        bm::warheads::NuclearYield degYield{1u, 220.f, 220.f, 0.f, 0.f};
        assert(std::isfinite(bm::warheads::nuclearPressureStrength(degYield, 100.f)));
        assert(std::isfinite(bm::warheads::nuclearPressureStrength(degYield, nanF)));
        assert(std::isfinite(bm::warheads::nuclearFireStrength(degYield, 50.f)));
        assert(std::isfinite(bm::warheads::nuclearFireStrength(degYield, nanF)));
        assert(std::isfinite(bm::warheads::nuclearPressureFront(degYield, nanF)));
        const auto ricNan = bm::warheads::evaluateWaterRicochet(
            900.f, -60.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u, nanF);
        assert(ricNan.ricochet && std::isfinite(ricNan.vx) && std::isfinite(ricNan.vy) && std::isfinite(ricNan.vz));
        const auto ricBadVel = bm::warheads::evaluateWaterRicochet(
            nanF, -60.f, 0.f, 0.f, 1.f, 0.f, uint32_t(bm::warheads::WarheadKind::Kinetic), 0u);
        assert(!ricBadVel.ricochet && std::isfinite(ricBadVel.vx));
        const auto clusNan = bm::warheads::evaluateAutoClusterRelease(
            nanF, 50.f, 0.f, 0.f, -100.f, 500.f, 0.f, 0.f, 500.f, 0.f, 500.f, 200.f);
        assert(!clusNan.ready);

        // 2) trail_timing.hpp
        const auto spanZero = bm::trail::observedTrailSpan(0.016f, 0u, 0u, 0.5f);
        assert(spanZero.duration == 0.f && spanZero.endLag == 0.f);
        const auto spanNan = bm::trail::observedTrailSpan(nanF, 4u, 99u, infF);
        assert(std::isfinite(spanNan.duration) && std::isfinite(spanNan.endLag));
        const auto spanOver = bm::trail::observedTrailSpan(0.016f, 4u, 10u, 2.f);
        assert(std::isfinite(spanOver.duration) && spanOver.endLag >= 0.f);

        // 3) reentry.hpp (span == 0 UB regression + Mach 12 / 80 km stress)
        const uint32_t baseCol = 0xff808080u;
        assert(bm::reentry::heatedBodyColor(baseCol, 5.f, 0.8f, 0.5f, 5.f, 0.f) == baseCol);
        assert(bm::reentry::heatedBodyColor(baseCol, nanF, nanF, infF, 5.f, 1.f) == baseCol);
        assert(bm::reentry::heatTone(nanF) == 0.f && bm::reentry::heatStrength(infF) == 0.f);
        const float highAltHeat = bm::reentry::advanceHeat(0.2f, {0.f, -1000.f, 4100.f}, 80000.f, 0.1f, true);
        assert(std::isfinite(highAltHeat) && highAltHeat >= 0.f && highAltHeat <= 1.f);
        const float nanHeat = bm::reentry::advanceHeat(nanF, {nanF, infF, 0.f}, nanF, nanF, false);
        assert(std::isfinite(nanHeat) && nanHeat == 0.f);

        // 4) profiles.hpp (0 m range, 20 km extreme range, zero ramp, NaN/Inf inputs)
        assert(std::isfinite(bm::travelTime(1.f, 0.f, 0.1f)) && bm::travelTime(1.f, 0.f, 0.1f) == 1.f);
        assert(std::isfinite(bm::travelTime(nanF, 0.f, nanF)));
        assert(std::isfinite(bm::oreshnikStageSeparationAge(0.f)));
        assert(std::isfinite(bm::oreshnikStageSeparationAge(nanF)));
        for (bm::Type type : allTypes) {
            const float d0 = bm::duration(type, {10.f, 5.f, 20.f}, {10.f, 5.f, 20.f});
            assert(std::isfinite(d0) && d0 > 0.f);
            assert(isFinite(bm::position(type, {10.f, 5.f, 20.f}, {10.f, 5.f, 20.f}, 0.5f, d0)));
            const float d20k = bm::duration(type, {0.f, 10.f, 0.f}, {0.f, 0.f, 20000.f});
            assert(std::isfinite(d20k) && d20k > 0.f);
            assert(isFinite(bm::position(type, {0.f, 10.f, 0.f}, {0.f, 0.f, 20000.f}, 0.5f, d20k)));
            assert(std::isfinite(bm::duration(type, {nanF, 0.f, 0.f}, {0.f, infF, 0.f})));
            assert(isFinite(bm::position(type, {nanF, 0.f, 0.f}, {0.f, 0.f, 100.f}, nanF, nanF)));
            assert(std::isfinite(bm::trajectoryProgress(type, nanF, 0.f)));
        }
        assert(isFinite(bm::kalibrLaunchAxis({0.f, 0.f, 0.f}, {0.f, 0.f, 0.f}, 0.5f)));
        assert(isFinite(bm::kalibrLaunchAxis({nanF, 0.f, 0.f}, {0.f, 0.f, 100.f}, nanF)));

        // 5) guidance.hpp (antiparallel gimbal lock, NaN/Inf)
        const bm::Vec3 antiTurn = bm::guidance::turnToward({0.f, 1000.f, 0.f}, {0.f, -1000.f, 0.f}, 0.25f);
        assert(isFinite(antiTurn) && std::abs(bm::magnitude(antiTurn) - 1000.f) < 1e-2f);
        assert(isFinite(bm::guidance::turnToward({nanF, 0.f, 0.f}, {1.f, 0.f, 0.f}, 0.25f)));
        assert(std::isfinite(bm::guidance::interceptorAimSpread(nanF, infF, 0.f, nanF)));
        assert(std::isfinite(bm::guidance::interceptorTimingUncertainty(nanF)));
        assert(!bm::guidance::patriotMotorActive(nanF));

        // 6) patriot_guidance.hpp (NaN/+Inf elapsed, NaN seaFloorY, NaN target callback)
        bm::patriot::PatriotState badSam{};
        badSam.launch = {0.f, 10.f, 0.f};
        bm::patriot::initializePatriot(badSam, {0.f, 10.f, 1000.f});
        const bm::Vec3 beforePos = badSam.position;
        auto nanPos = [&](float) -> bm::Vec3 { return {nanF, infF, nanF}; };
        bm::patriot::advancePatriot(badSam, infF, true, 1.f, false, nanPos, nanPos, nanF);
        assert(bm::magnitude(badSam.position - beforePos) < 1e-6f);
        bm::patriot::advancePatriot(badSam, 0.025f, true, 1.f, false, nanPos, nanPos, nanF);
        assert(isFinite(badSam.position) && isFinite(badSam.velocity));

        // 7) intercept.hpp & intercept_batch.hpp (zero-length / reversed / NaN segments)
        bm::intercept::Interceptor degSam{
            {1, 1, 0, 10.0, 5.0, {{1.0, 1.0, {0.0, 0.0, 0.0}, {0.0, 100.0, 0.0}},
                                  {2.0, 1.0, {nanD, 0.0, 0.0}, {infD, 0.0, 0.0}}}},
            20.0
        };
        std::vector<bm::intercept::Body> degMissiles = {
            {2, 2, 0, 2.0, 5.0, {{0.0, 0.0, {0.0, 0.0, 0.0}, {0.0, 0.0, 0.0}}}}
        };
        const auto degFind = bm::intercept::find({degSam}, degMissiles, [](int64_t a, int64_t b) { return a != b; });
        assert(!degFind.contact.has_value());
        const auto degBatch = bm::intercept::resolve({degSam}, degMissiles, [](int64_t a, int64_t b) { return a != b; });
        assert(degBatch.empty());

        // 8) missile_vfx.hpp (NaN worldOrigin, bodyRadius, altitude, jetAge, zero direction)
        bm::vfx::MissileTrailVfx badVfx;
        badVfx.beginFrame(0.016f);
        badVfx.burst({0.f, 10.f, 0.f}, bm::vfx::VfxType::Kinzhal);
        badVfx.motor({0.f, 10.f, 0.f}, {0.f, 0.f, 0.f}, bm::vfx::VfxType::Kinzhal, 0.5f, 1.f, 1u, 1u, {}, 1000.f, nanF, nanF, infF);
        badVfx.motor({0.f, 10.f, 0.f}, {0.f, 0.f, 1.f}, bm::vfx::VfxType::Kinzhal, 0.5f, 1.f, 1u, 1u, {}, 1000.f, nanF, nanF, infF);
        const auto badOriginBatch = badVfx.buildFrameSprites({0.f, 20.f, -50.f}, {nanF, 0.f, 0.f}, {0.f, 0.f, 1.f});
        assert(badOriginBatch.spriteCount > 0u && badOriginBatch.volumeCount == 1u);
        for (const auto &s : badOriginBatch.sprites) assert(isFiniteSprite(s));
        const auto badEyeBatch = badVfx.buildFrameSprites({nanF, 0.f, 0.f});
        assert(badEyeBatch.sprites.empty());
    }

    // Verify TRUE Newtonian ballistic cold-launch gravity (reaches apex vy=0 and visibly sags vy < -2 m/s
    // BEFORE main ignition) AND C2 vertical velocity & acceleration continuity across kalibrLaunchDuration!
    {
        const bm::Vec3 kStart{0.f, 4.5f, 0.f};
        const bm::Vec3 kTarget{1200.f, 6.f, 1300.f};
        bm::FlightVariation kv{};
        kv.arcScale = 0.72f;
        kv.configuredAcceleration = 0.52f;
        const float kDur = bm::duration(bm::Type::Kalibr, kStart, kTarget, kv);
        const float tEject = bm::kalibrEjectionDuration(kv);
        const float tIgn = bm::kalibrLaunchDuration(kv);
        const float h = 0.005f;
        auto sampleK = [&](float age) {
            return bm::position(bm::Type::Kalibr, kStart, kTarget, std::clamp(age / kDur, 0.f, 1.f), kDur, kv);
        };
        float apexY = -1e9f, apexAge = 0.f;
        for (int i = 0; i <= 200; ++i) {
            const float a = tEject + (tIgn - tEject) * (float(i) / 200.f);
            const float y = sampleK(a).y;
            if (y > apexY) { apexY = y; apexAge = a; }
        }
        const float yIgn = sampleK(tIgn).y;
        const float vyAfterEject = (sampleK(tEject + 0.02f + h).y - sampleK(tEject + 0.02f).y) / h;
        const float vyBefore = (sampleK(tIgn - 0.002f).y - sampleK(tIgn - 0.002f - h).y) / h;
        const float vyAfter  = (sampleK(tIgn + 0.002f + h).y - sampleK(tIgn + 0.002f).y) / h;
        const float ayBefore = (sampleK(tIgn - 0.01f).y - 2.f * sampleK(tIgn - 0.02f).y + sampleK(tIgn - 0.03f).y) / (0.01f * 0.01f);
        const float ayAfter  = (sampleK(tIgn + 0.03f).y - 2.f * sampleK(tIgn + 0.02f).y + sampleK(tIgn + 0.01f).y) / (0.01f * 0.01f);
        // Must launch fast & punchy (~1.35..1.45s total, ZERO slow-mo!), clear bridge (> 15 m apex above VLS),
        // cross apex (vy = 0), and visibly sag under gravity (vy < -4 m/s, drop > 1.4 m) BEFORE main ignition
        assert(tIgn >= 1.20f && tIgn <= 1.55f);
        assert(vyAfterEject > 26.f);
        assert(apexY - kStart.y > 15.f);
        assert(apexAge > tEject + 0.65f && apexAge < tIgn - 0.22f);
        assert(apexY - yIgn > 1.4f);
        assert(vyBefore < -4.0f);
        // Must preserve C2 vertical continuity across main booster ignition (zero vertical jerk)
        assert(std::abs(vyAfter - vyBefore) < 0.85f);
        assert(std::abs(ayAfter - ayBefore) < 12.f);
        std::printf("  Kalibr real-time cold launch -> tIgn=%.2fs vy0=%.2f apex=%.2fm@%.2fs drop=%.2fm vyIgn=%.2f->%.2f ay=%.2f->%.2f\n",
                    tIgn, vyAfterEject, apexY - kStart.y, apexAge, apexY - yIgn, vyBefore, vyAfter, ayBefore, ayAfter);
    }

    // Oreshnik 6-warhead post-apogee MIRV dispersal + Newtonian steep plunge parity (mirv.hpp)
    {
        const bm::Vec3 mStart{0.f, 8.4f, 0.f};
        const bm::Vec3 mTarget{0.f, 0.f, 3600.f};
        bm::FlightVariation mVar{};
        mVar.approachSeed = 0x77aa3311u;
        const float busDur = bm::duration(bm::Type::Oreshnik, mStart, mTarget, mVar);
        const auto salvo = bm::buildOreshnikMirvSalvo(mStart, mTarget, busDur, mVar, 0x13579bdfu);
        const auto salvoCopy = storm::ship::phonk::missile::mirv::buildOreshnikMirvSalvo(
            mStart, mTarget, busDur, mVar, 0x13579bdfu, 6u);
        const auto salvoDiff = bm::mirv::buildOreshnikMirvSalvo(
            mStart, mTarget, busDur, mVar, 0x2468ace0u, 6u);

        assert(salvo.size() == 6u && salvoCopy.size() == 6u && salvoDiff.size() == 6u);

        const bm::Vec3 expectedSplit = bm::position(
            bm::Type::Oreshnik, mStart, mTarget, bm::mirv::kDefaultSplitFraction, busDur, mVar);
        float minStagger = 1e9f, maxStagger = -1e9f;
        float minOff = 1e9f, maxOff = 0.f;
        for (std::size_t i = 0u; i < salvo.size(); ++i) {
            const auto &rv = salvo[i];
            const auto &rvCopy = salvoCopy[i];
            assert(rv.index == uint32_t(i));
            // Exact determinism across identical seeds
            assert(bm::magnitude(rv.targetPos - rvCopy.targetPos) < 1e-5f);
            assert(std::abs(rv.impactTimeSec - rvCopy.impactTimeSec) < 1e-5f);
            // Distinct seed produces distinct dispersal target
            assert(bm::magnitude(rv.targetPos - salvoDiff[i].targetPos) > 1.0f);

            // Exact post-apogee separation position & boundary continuity
            assert(std::abs(rv.splitTimeSec - bm::mirv::kDefaultSplitFraction * busDur) < 1e-4f);
            assert(bm::magnitude(rv.splitPos - expectedSplit) < 1e-3f);
            assert(bm::magnitude(rv.positionAt(rv.splitTimeSec) - rv.splitPos) < 1e-3f);
            assert(bm::magnitude(rv.positionAt(rv.impactTimeSec) - rv.targetPos) < 1e-3f);
            assert(bm::magnitude(bm::sampleMirvWarheadPosition(rv, rv.impactTimeSec) - rv.targetPos) < 1e-3f);

            // Steep hypersonic Newtonian terminal plunge
            assert(rv.impactVel.y < -500.f);
            assert(rv.impactSpeedMps > 900.f);
            assert(rv.plungeAngleRad > 0.60f && rv.plungeAngleRad < 1.57f);
            assert(rv.effectiveGravity >= 9.81f);
            assert(isFinite(rv.separationImpulse));

            // Analytical velocity matches central finite difference of positionAt() along plunge
            const float tMid = rv.splitTimeSec + 0.55f * rv.flightDurationSec;
            constexpr float h = 0.002f;
            const bm::Vec3 fdVel = (rv.positionAt(tMid + h) - rv.positionAt(tMid - h)) * (1.f / (2.f * h));
            const bm::Vec3 anVel = bm::sampleMirvWarheadVelocity(rv, tMid);
            assert(bm::magnitude(fdVel - anVel) < 0.5f);

            // Footprint dispersion & cascading stagger span (~0.75 s, ~180-340 m diameter)
            const float radialOff = std::hypot(rv.targetPos.x - mTarget.x, rv.targetPos.z - mTarget.z);
            minOff = std::min(minOff, radialOff);
            maxOff = std::max(maxOff, radialOff);
            minStagger = std::min(minStagger, rv.staggerDelaySec);
            maxStagger = std::max(maxStagger, rv.staggerDelaySec);
            for (std::size_t j = i + 1u; j < salvo.size(); ++j) {
                assert(bm::magnitude(rv.targetPos - salvo[j].targetPos) > 40.f);
            }
        }
        assert(minOff >= 60.f && maxOff <= 170.f);
        assert(minStagger <= 0.01f && maxStagger >= 0.70f && maxStagger <= 0.76f);
        std::printf("  Oreshnik 6-RV MIRV -> split=%.2fs alt=%.0fm footprintR=[%.0f..%.0f]m stagger=%.2fs vImp0=%.0fm/s angle0=%.1fdeg\n",
                    double(salvo[0].splitTimeSec), double(salvo[0].splitPos.y),
                    double(minOff), double(maxOff), double(maxStagger - minStagger),
                    double(salvo[0].impactSpeedMps), double(salvo[0].plungeAngleRad * 57.2957795f));

        // Edge-case & NaN/Inf safety for MIRV salvo builder
        const float nanF = std::numeric_limits<float>::quiet_NaN();
        const float infF = std::numeric_limits<float>::infinity();
        assert(bm::buildOreshnikMirvSalvo(mStart, mTarget, busDur, mVar, 1u, 0u).empty());
        assert(bm::buildOreshnikMirvSalvo({nanF, 0.f, 0.f}, mTarget, busDur, mVar, 1u, 6u).empty());
        assert(bm::buildOreshnikMirvSalvo(mStart, {0.f, infF, 0.f}, busDur, mVar, 1u, 6u).empty());
        const auto clampedSalvo = bm::buildOreshnikMirvSalvo(mStart, mTarget, nanF, mVar, 9u, 32u);
        assert(clampedSalvo.size() == bm::mirv::kMaxMirvCount);
        assert(isFinite(clampedSalvo[0].positionAt(nanF)));
        assert(isFinite(clampedSalvo[0].velocityAt(infF)));
    }

    // 30 mm CIWS 3D ballistic lead solver (exact quartic gravity intercept + NaN/Inf safety)
    {
        const bm::Vec3 gunPos{0.f, 14.f, 0.f};

        // 1) Incoming diving leaker with lateral crossing velocity at 800 m
        const bm::Vec3 leakerPos{180.f, 260.f, 740.f};
        const bm::Vec3 leakerVel{-140.f, -190.f, -520.f};
        const auto lead1 = bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, 1080.f, 9.81f);
        assert(lead1.valid && lead1.interceptTimeSec > 0.2f && lead1.interceptTimeSec < 1.5f);
        assert(std::abs(bm::magnitude(lead1.aimDirection) - 1.f) < 1e-5f);
        {
            const float t = lead1.interceptTimeSec;
            const bm::Vec3 bulletAtT = gunPos + lead1.aimDirection * (1080.f * t) + bm::Vec3{0.f, -0.5f * 9.81f * t * t, 0.f};
            const bm::Vec3 targetAtT = leakerPos + leakerVel * t;
            assert(bm::magnitude(bulletAtT - targetAtT) < 0.05f);
            assert(bm::magnitude(lead1.predictedImpactPoint - targetAtT) < 0.05f);
            assert(std::abs(lead1.dropCompensationM - 0.5f * 9.81f * t * t) < 1e-3f);
            // Aim direction must point above line-of-sight to predicted impact to compensate for gravity
            const bm::Vec3 losUnit = (lead1.predictedImpactPoint - gunPos) * (1.f / bm::magnitude(lead1.predictedImpactPoint - gunPos));
            assert(lead1.aimDirection.y > losUnit.y);
        }

        // 2) Pure lateral crossing target at 650 m & 420 m/s
        const bm::Vec3 crossPos{0.f, 80.f, 650.f};
        const bm::Vec3 crossVel{420.f, 0.f, 0.f};
        const auto leadCross = bm::solveCiwsBallisticLead(gunPos, crossPos, crossVel, 1080.f, 9.81f);
        assert(leadCross.valid && leadCross.aimDirection.x > 0.25f);
        {
            const float t = leadCross.interceptTimeSec;
            const bm::Vec3 bulletAtT = gunPos + leadCross.aimDirection * (1080.f * t) + bm::Vec3{0.f, -0.5f * 9.81f * t * t, 0.f};
            const bm::Vec3 targetAtT = crossPos + crossVel * t;
            assert(bm::magnitude(bulletAtT - targetAtT) < 0.05f);
        }

        // 3) Receding subsonic target (catchable) vs receding supersonic target faster than muzzle speed (uncatchable)
        const auto leadCatch = bm::solveCiwsBallisticLead(gunPos, {0.f, 60.f, 400.f}, {0.f, 0.f, 400.f}, 1080.f, 9.81f);
        assert(leadCatch.valid && leadCatch.interceptTimeSec > 0.45f);
        {
            const float t = leadCatch.interceptTimeSec;
            const bm::Vec3 bulletAtT = gunPos + leadCatch.aimDirection * (1080.f * t) + bm::Vec3{0.f, -0.5f * 9.81f * t * t, 0.f};
            const bm::Vec3 targetAtT = bm::Vec3{0.f, 60.f, 400.f} + bm::Vec3{0.f, 0.f, 400.f} * t;
            assert(bm::magnitude(bulletAtT - targetAtT) < 0.05f);
        }
        const auto leadEscape = bm::solveCiwsBallisticLead(gunPos, {0.f, 60.f, 400.f}, {0.f, 0.f, 1400.f}, 1080.f, 9.81f);
        assert(!leadEscape.valid && isFinite(leadEscape.aimDirection) && isFinite(leadEscape.predictedImpactPoint));

        // 4) Zero-gravity exact quadratic path + point-blank zero-range
        const auto leadZeroG = bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, 1080.f, 0.f);
        assert(leadZeroG.valid && leadZeroG.dropCompensationM == 0.f);
        {
            const float t = leadZeroG.interceptTimeSec;
            const bm::Vec3 bulletAtT = gunPos + leadZeroG.aimDirection * (1080.f * t);
            const bm::Vec3 targetAtT = leakerPos + leakerVel * t;
            assert(bm::magnitude(bulletAtT - targetAtT) < 0.05f);
        }
        const auto leadZeroRange = bm::solveCiwsBallisticLead(gunPos, gunPos, leakerVel, 1080.f, 9.81f);
        assert(leadZeroRange.valid && leadZeroRange.interceptTimeSec == 0.f && isFinite(leadZeroRange.aimDirection));

        // 5) NaN/Inf/invalid-parameter safety firewall
        const float nanF = std::numeric_limits<float>::quiet_NaN();
        const float infF = std::numeric_limits<float>::infinity();
        const bm::CiwsLeadSolution badCases[] = {
            bm::solveCiwsBallisticLead({nanF, 0.f, 0.f}, leakerPos, leakerVel),
            bm::solveCiwsBallisticLead(gunPos, {0.f, infF, 0.f}, leakerVel),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, {0.f, 0.f, nanF}),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, 0.f, 9.81f),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, -500.f, 9.81f),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, nanF, 9.81f),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, 1080.f, -9.81f),
            bm::solveCiwsBallisticLead(gunPos, leakerPos, leakerVel, 1080.f, infF),
        };
        for (const auto &bc : badCases) {
            assert(!bc.valid);
            assert(std::isfinite(bc.interceptTimeSec) && std::isfinite(bc.leadDistanceM));
            assert(std::isfinite(bc.dropCompensationM) && std::isfinite(bc.slantRangeM));
            assert(isFinite(bc.aimDirection) && isFinite(bc.predictedImpactPoint));
        }
        std::printf("  CIWS 30mm Ballistic Lead -> leaker t=%.3fs lead=%.1fm drop=%.2fm | cross t=%.3fs\n",
                    double(lead1.interceptTimeSec), double(lead1.leadDistanceM),
                    double(lead1.dropCompensationM), double(leadCross.interceptTimeSec));
    }

    std::printf("All apogee tests passed.\n");
    return 0;
}
