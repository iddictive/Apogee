#pragma once

// PAC-3 MSE 5.2 m hit-to-kill procedural airframe silhouette.
// Local frame: +Z is forward, nose tip sits at z = 0.0, tail sits at z = -5.2.
// Callers transform emitted apogee::Vertex triangles and own flight/hit-to-kill.

#include "profiles.hpp"

#include <cmath>
#include <cstdint>

namespace apogee::patriot_visual
{

inline constexpr unsigned type = 7u;
inline constexpr float tailZ = -5.2f;
inline constexpr float bodyRadius = 0.42f;
inline constexpr float outerRadius = 0.91f;

template <class Emit>
inline void geometry(Emit emit)
{
    constexpr unsigned sides = 12u;
    constexpr float pi = 3.14159265359f;
    constexpr float z[] = {0.f, -0.78f, -1.35f, -4.85f, tailZ};
    constexpr float r[] = {0.f, 0.30f, bodyRadius, bodyRadius, 0.34f};
    constexpr unsigned light[] = {222u, 239u, 250u, 242u, 216u, 188u, 164u, 153u, 164u, 184u, 201u, 215u};

    const auto shade = [](uint32_t c, unsigned l) -> uint32_t {
        return 0xff000000u |
               ((((c >> 16) & 255u) * l / 255u) << 16) |
               ((((c >> 8) & 255u) * l / 255u) << 8) |
               ((c & 255u) * l / 255u);
    };
    const auto point = [](float radius, float a, float depth) -> Vec3 {
        return {radius * std::cos(a), radius * std::sin(a), depth};
    };

    for (unsigned j = 0u; j < 4u; ++j) {
        for (unsigned i = 0u; i < sides; ++i) {
            const float a = 2.f * pi * float(i) / float(sides);
            const float b = 2.f * pi * float(i + 1u) / float(sides);
            const uint32_t baseColor = j == 0u ? 0xffdeddd4u : (j == 1u ? 0xffd1d0c5u : 0xffbbbdb6u);
            const uint32_t c = shade(baseColor, light[i]);
            const Vertex p{point(r[j], a, z[j]), c};
            const Vertex q{point(r[j], b, z[j]), c};
            const Vertex s{point(r[j + 1u], a, z[j + 1u]), c};
            const Vertex t{point(r[j + 1u], b, z[j + 1u]), c};
            if (j != 0u) emit(p, s, q);
            emit(q, s, t);
        }
    }

    // Four clipped swept tail fins (two-sided), no decorative oversized wings.
    for (unsigned i = 0u; i < 4u; ++i) {
        const float a = (float(i) + 0.5f) * pi * 0.5f;
        const uint32_t c = shade(0xffa6aaa5u, light[(i * 3u) % sides]);
        const Vertex p{point(0.39f, a, -3.82f), c};
        const Vertex q{point(outerRadius, a, -4.67f), c};
        const Vertex s{point(0.88f, a, -5.08f), c};
        const Vertex t{point(0.35f, a, -4.96f), c};
        emit(p, q, s);
        emit(p, s, t);
        emit(s, q, p);
        emit(t, s, p);
    }
}

} // namespace apogee::patriot_visual
