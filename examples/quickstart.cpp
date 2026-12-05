#include <apogee/missiles.hpp>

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
    for (int i = 0; i < 7; ++i) {
        const float dur = apogee::duration(types[i], start, target, variation);
        const apogee::Vec3 mid = apogee::position(types[i], start, target, 0.5f, dur, variation);
        std::size_t triCount = 0;
        apogee::geometry(types[i], [&](apogee::Vertex, apogee::Vertex, apogee::Vertex) { ++triCount; });
        std::printf("%-9s | duration = %6.2f s | mid = (%7.1f, %7.1f, %7.1f) | mesh = %zu tris\n",
                    names[i], dur, mid.x, mid.y, mid.z, triCount);
    }

    // Air-defense interception check
    apogee::intercept::Interceptor sam;
    sam.body = {1, /*owner=*/1, 0, /*radius=*/12.0, /*expires=*/10.0,
                {{0.0, 4.0, {100.0, 0.0, 1800.0}, {0.0, 300.0, 1800.0}}}};
    sam.splashRadius = 25.0;

    std::vector<apogee::intercept::Body> incoming = {
        {101, /*owner=*/2, 0, 1.5, 10.0, {{0.0, 4.0, {0.0, 290.0, 1600.0}, {0.0, 310.0, 2000.0}}}}
    };

    const auto hit = apogee::intercept::find({sam}, incoming, [](int64_t a, int64_t b) { return a != b; });
    if (hit.contact) {
        std::printf("\nIntercept confirmed at t = %.3f s (missile #%llu)\n",
                    hit.contact->time, static_cast<unsigned long long>(hit.contact->missile));
    }

    return 0;
}
