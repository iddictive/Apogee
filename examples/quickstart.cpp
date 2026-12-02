#include <ballistic_missiles/missiles.hpp>

#include <cstdio>
#include <vector>

int main()
{
    namespace bm = ballistic_missiles;

    const bm::Vec3 start{0.f, 12.f, 0.f};
    const bm::Vec3 target{0.f, 0.f, 3500.f};
    bm::FlightVariation variation{};
    variation.approachSeed = 0x13572468u;

    const bm::Type types[] = {
        bm::Type::Kinzhal,
        bm::Type::Kalibr,
        bm::Type::Oreshnik,
        bm::Type::Zircon,
        bm::Type::Shtorm,
        bm::Type::Patriot,
        bm::Type::Pantsir,
    };
    const char *names[] = {"Kinzhal", "Kalibr", "Oreshnik", "Zircon", "Shtorm", "Patriot", "Pantsir"};

    std::printf("=== Ballistic Missiles Trajectory Summary (range = 3500 m) ===\n");
    for (int i = 0; i < 7; ++i) {
        const float dur = bm::duration(types[i], start, target, variation);
        const bm::Vec3 mid = bm::position(types[i], start, target, 0.5f, dur, variation);
        std::size_t triCount = 0;
        bm::geometry(types[i], [&](bm::Vertex, bm::Vertex, bm::Vertex) { ++triCount; });
        std::printf("%-9s | duration = %6.2f s | mid = (%7.1f, %7.1f, %7.1f) | mesh = %zu tris\n",
                    names[i], dur, mid.x, mid.y, mid.z, triCount);
    }

    // Air-defense interception check
    bm::intercept::Interceptor sam;
    sam.body = {1, /*owner=*/1, 0, /*radius=*/12.0, /*expires=*/10.0,
                {{0.0, 4.0, {100.0, 0.0, 1800.0}, {0.0, 300.0, 1800.0}}}};
    sam.splashRadius = 25.0;

    std::vector<bm::intercept::Body> incoming = {
        {101, /*owner=*/2, 0, 1.5, 10.0, {{0.0, 4.0, {0.0, 290.0, 1600.0}, {0.0, 310.0, 2000.0}}}}
    };

    const auto hit = bm::intercept::find({sam}, incoming, [](int64_t a, int64_t b) { return a != b; });
    if (hit.contact) {
        std::printf("\nIntercept confirmed at t = %.3f s (missile #%llu)\n",
                    hit.contact->time, static_cast<unsigned long long>(hit.contact->missile));
    }

    return 0;
}
