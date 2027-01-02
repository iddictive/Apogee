#include <apogee/apogee.hpp>

#include <algorithm>
#include <cstdio>
#include <vector>

int main()
{
    const apogee::Vec3 start{0.f, 12.f, 0.f};
    const apogee::Vec3 target{0.f, 0.f, 3500.f};
    apogee::FlightVariation variation{};
    variation.approachSeed = 0x13572468u;

    const apogee::Type types[] = {
        apogee::Type::Kinzhal,
        apogee::Type::Kalibr,
        apogee::Type::Oreshnik,
        apogee::Type::Zircon,
        apogee::Type::Shtorm,
        apogee::Type::Patriot,
        apogee::Type::Pantsir,
    };
    const char *names[] = {"Kinzhal", "Kalibr", "Oreshnik", "Zircon", "Shtorm", "Patriot", "Pantsir"};

    std::printf("=== Apogee Trajectory Summary (range = 3500 m) ===\n");
    for (std::size_t i = 0; i < 7u; ++i) {
        const float dur = apogee::duration(types[i], start, target, variation);
        const apogee::Vec3 mid = apogee::position(types[i], start, target, 0.5f, dur, variation);
        std::size_t triCount = 0;
        apogee::geometry(types[i], [&](apogee::Vertex, apogee::Vertex, apogee::Vertex) { ++triCount; });
        std::printf("%-9s | duration = %6.2f s | mid = (%7.1f, %7.1f, %7.1f) | mesh = %zu tris\n",
                    names[i], double(dur), double(mid.x), double(mid.y), double(mid.z), triCount);
    }

    // Patriot PAC-3 3D APN/ZEM kinetic hit-to-kill interception check
    {
        const apogee::Vec3 defensePos{0.f, 12.f, 0.f};
        const apogee::Vec3 threatStart{0.f, 18.f, 3500.f};
        apogee::FlightVariation threatVar{};
        threatVar.approachSeed = 0x55aa0011u;
        const float threatDur = apogee::duration(apogee::Type::Kinzhal, threatStart, defensePos, threatVar);

        apogee::patriot::PatriotState sam{};
        sam.serial = 7u;
        sam.targetOwner = 2u;
        sam.targetShot = 11u;
        sam.launch = defensePos;
        const apogee::Vec3 initThreat = apogee::position(apogee::Type::Kinzhal, threatStart, defensePos, 0.f, threatDur, threatVar);
        sam.target = initThreat;
        apogee::patriot::initializePatriot(sam, initThreat);

        constexpr float dt = apogee::patriot::kFixedStepSeconds;
        for (int step = 0; step < 300; ++step) {
            const float tSec = 0.25f + float(step + 1) * dt;
            if (tSec > threatDur) break;
            apogee::patriot::advancePatriot(sam, dt, apogee::Type::Kinzhal, threatStart, defensePos, tSec, threatDur, threatVar, 0.f);
            if (sam.minTargetRange <= apogee::patriot::kHitToKillRadius) break;
        }
        std::printf("\nPatriot PAC-3 APN/ZEM vs Kinzhal: CPA = %.2f m | ACM pulses = %u | age = %.2f s\n",
                    double(sam.minTargetRange), sam.acmPulseCount, double(sam.age));
    }

    // Air-defense piecewise-linear interception & batch resolver check
    apogee::intercept::Interceptor sam;
    sam.body = {1, /*owner=*/1, 0, /*radius=*/12.0, /*expires=*/10.0,
                {{0.0, 4.0, {100.0, 100.0, 1800.0}, {-100.0, 500.0, 1800.0}}}};
    sam.splashRadius = 25.0;

    std::vector<apogee::intercept::Body> incoming = {
        {101, /*owner=*/2, 0, 1.5, 10.0, {{0.0, 4.0, {0.0, 290.0, 1600.0}, {0.0, 310.0, 2000.0}}}}
    };

    const auto hit = apogee::intercept::find({sam}, incoming, [](int64_t a, int64_t b) { return a != b; });
    if (hit.contact) {
        std::printf("Intercept confirmed at t = %.3f s (missile #%llu)\n",
                    hit.contact->time, static_cast<unsigned long long>(hit.contact->missile));
    }

    const auto events = apogee::intercept::resolve({sam}, incoming, [](int64_t a, int64_t b) { return a != b; });
    const auto y5 = apogee::warheads::nuclearYieldForTier(5u);
    std::printf("Batch events = %zu | clusterAirDrag = %.2f | Nuclear 5x radius = %.1f m\n",
                events.size(), double(apogee::warheads::clusterAirDrag), double(y5.radius));

    return 0;
}
