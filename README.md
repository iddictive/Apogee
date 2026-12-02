# Ballistic Missiles

Header-only C++20 library for arcade-scale missile flight profiles, multi-phase launch & terminal trajectories, procedural 3D missile geometry, threat evasion, and piecewise-linear air-defense interception.

Extracted from [Corsairs Remaster](https://github.com/iddictive/Corsairs-Remaster) into a standalone, engine-agnostic module with an interactive 3D web sandbox.

## Features

- **Zero engine dependencies** — pure C++20 (`<cmath>`, `<algorithm>`, `<vector>`, `<span>`), uses its own lightweight `Vec3`.
- **7 distinct flight profiles** — ballistic, aeroballistic, VLS cruise, hypersonic sea-skimmer, heavy salvo, and air-defense interceptors.
- **Procedural 3D mesh generator** — `ballistic_missiles::geometry(type, emit)` generates shaded 12-sided missile bodies, fins, and recessed exhaust cavities for every missile type (and can be exported to `.obj` from the web demo).
- **Salvo variation & lateral maneuvers** — deterministic per-shot `approachSeed` produces S-curves, hooks, and salvo dispersion without breaking arrival timing.
- **Air-defense interception & evasion** — stateless sweep-and-prune `intercept::find` / `intercept::resolve` and `evasion::select` for reactive threat dodging.

## Missile Profiles

Values below are arcade/gameplay parameters (not real-world specifications):

| Type | Cruise Speed | Max Altitude | Ramp Time | Flight Character |
| --- | ---: | ---: | ---: | --- |
| `Kinzhal` | 1800 u/s | 650 u | 2.70 s | Aeroballistic arc with optional shaped dive (`arcPattern` 0–2) |
| `Kalibr` | 1300 u/s | 42 u | 27.10 s | VLS vertical ejection → coast → thruster pivot → sea-skimming cruise |
| `Oreshnik` | 3800 u/s | 9000 u | 11.50 s | High ballistic arc with short-range 3D loop & steep terminal dive ($\ge 33^\circ$) |
| `Zircon` | 2300 u/s | 24 u | 2.15 s | Scramjet acceleration, low sea-skim, and terminal pop-up dive |
| `Shtorm` | 640 u/s | 1600 u | 3.50 s | Heavy high-arc salvo |
| `Patriot` | 1800 u/s | 350 u | 2.20 s | Long-range air-defense interceptor |
| `Pantsir` | 1450 u/s | 240 u | 0.75 s | Short-range point-defense interceptor |

## Interactive 3D Demo

Open the `demo/` directory over any local static server (or GitHub Pages) to inspect 3D missile models, tweak `FlightVariation` sliders in real time, view altitude/speed charts, and export `.obj` meshes:

```sh
python3 -m http.server 8080 --directory demo
# Open http://localhost:8080
```

## Quick Start (C++20)

### Header-only / Git Submodule

Add `include/` to your include path (or link `ballistic_missiles::missiles` in CMake):

```cmake
add_subdirectory(third_party/ballistic-missiles)
target_link_libraries(your_game PRIVATE ballistic_missiles::missiles)
```

```cpp
#include <ballistic_missiles/missiles.hpp>

namespace bm = ballistic_missiles;

const bm::Vec3 start{0.f, 12.f, 0.f};
const bm::Vec3 target{0.f, 0.f, 3500.f};

bm::FlightVariation var{};
var.configuredSpeed = 1.0f;
var.configuredAcceleration = 1.0f;
var.arcScale = 1.0f;
var.approachSeed = 0x13572468u;

const float totalTime = bm::duration(bm::Type::Kalibr, start, target, var);
const bm::Vec3 pos = bm::position(bm::Type::Kalibr, start, target, /*t=*/0.5f, totalTime, var);

// Generate procedural 3D triangles (+Z forward)
bm::geometry(bm::Type::Kalibr, [&](bm::Vertex a, bm::Vertex b, bm::Vertex c) {
    // Upload to your vertex buffer
});
```

### Build & Run Tests

```sh
clang++ -std=c++20 -O2 -Iinclude tests/test_missiles.cpp -o /tmp/test_missiles && /tmp/test_missiles
clang++ -std=c++20 -O2 -Iinclude examples/quickstart.cpp -o /tmp/quickstart && /tmp/quickstart
```

## Key Parameters (`FlightVariation`)

- `configuredSpeed` (`0.25` – `4.0`): global cruise-speed multiplier.
- `configuredAcceleration` (`0.25` – `4.0`): acceleration/ramp multiplier.
- `arcScale` (`0.30` – `1.65`): scales trajectory apex height (or sea-skim height for `Zircon`).
- `arcPattern` (`0`, `1`, `2`): shapes `Kinzhal` climb/dive profile and `Kalibr` launch jet pulse pattern.
- `approachSeed` (`uint32_t`): deterministic seed for lateral S-curves and salvo dispersion (`0` = straight).
- `speedScale`, `rampScale`, `startScale`: bounded per-shot micro-variation (`0.92` – `1.08`).

## License & Attribution

Licensed under the [PolyForm Noncommercial License 1.0.0 + Commercial License](LICENSE) with [NOTICE](NOTICE).

If you use this module or its 3D missile models in a game or simulator, please credit us in your in-game credits or third-party notices:

> Missile flight & trajectory module by **iddictive** ([Corsairs Remaster](https://github.com/iddictive/Corsairs-Remaster)) — `https://github.com/iddictive/ballistic-missiles`
