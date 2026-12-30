<p align="center"><img src="docs/assets/app-icon.png" alt="Apogee icon" width="88"></p>
<h1 align="center">Apogee</h1>
<p align="center">Header-only C++20 missile flight curves, procedural 3D airframes, threat evasion, and SAM interception—with guaranteed target arrival.</p>

<p align="center">
  <a href="https://iddictive.github.io/Apogee/">Live 3D Sandbox</a> ·
  <a href="https://www.youtube.com/watch?v=E1qjK5J9izE">4K Video</a> ·
  <a href="#why-apogee">Why Apogee</a> ·
  <a href="#anatomy-and-flight-phases">Anatomy</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#profiles">Profiles</a> ·
  <a href="#license-and-attribution">License</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/C%2B%2B-20-38bdf8?style=flat-square" alt="C++20">
  <img src="https://img.shields.io/badge/Zero_Dependencies-Header_Only-34d399?style=flat-square" alt="Header-only C++20">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0.0-34d399?style=flat-square" alt="PolyForm-Noncommercial-1.0.0 + Commercial"></a>
  <a href="https://iddictive.github.io/Apogee/"><img src="https://img.shields.io/badge/Demo-Interactive_3D-38bdf8?style=flat-square" alt="Interactive 3D Demo"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=E1qjK5J9izE"><img src="docs/assets/promo-video-4k.webp" alt="Watch Apogee and Shockwave 4K60 interactive WebGL2 showcase on YouTube" width="100%"></a>
</p>

<p align="center">
  Watch in 4K60: <a href="https://www.youtube.com/watch?v=E1qjK5J9izE">English</a> · <a href="https://www.youtube.com/watch?v=Rv-d4ZsxJPg">Русский</a> &nbsp;·&nbsp; <a href="https://iddictive.github.io/Apogee/"><strong>Launch Interactive 3D Sandbox →</strong></a> &nbsp;·&nbsp; Paired with <a href="https://github.com/iddictive/Shockwave">Shockwave</a>
</p>

## Why Apogee

Parabolic arcs and linear interpolation look stiff in combat games, while full 6-DoF rigid-body solvers miss targets whenever range or frame pacing shifts. **Apogee** ships deterministic, multi-phase ordnance motion in one zero-dependency C++20 header pack:

| Capability | What ships in `include/apogee/` |
| --- | --- |
| **Seven distinct flight identities** | Real-time `1.38 s` Newtonian VLS cold launch (`18–23 m` apex, gravity sag, divert pivot, `C²` cruise handoff for `Kalibr`), scramjet sea-skimming (`Zircon`), steep ballistic dives (`Oreshnik`), lofted aeroballistics (`Kinzhal`), heavy salvos (`Shtorm`), and SAM interceptors (`Patriot`, `Pantsir`). |
| **Guaranteed arrival under variation** | Every `position(type, start, target, t, totalDuration, var)` curve hits `target` on time even with seeded S-curve weave (`approachSeed`), speed multipliers, or salvo dispersion. |
| **Procedural 3D airframes (`+Z` forward)** | `apogee::geometry()` emits ready-to-upload 12-sided vertex-shaded airframes, swept fins, and recessed exhaust cavities with zero `.obj` or texture files required. |
| **Guidance, evasion & GPU VFX** | Aerodynamic nose heating, 130G Patriot pursuit, threat-evasion triggers, stateless SAM contact checks, 80-byte VFX sprite emitters, and portable Metal shaders. |

Pair Apogee with **[Shockwave](https://github.com/iddictive/Shockwave)** for a complete header-only C++20 ballistics, interception, volumetric detonation, and blast-wave ocean stack.

## Live 3D Sandbox

Open the **[Interactive 3D Sandbox](https://iddictive.github.io/Apogee/)** to fire live salvos and SAM interceptions from a Project 22350 Admiral Gorshkov frigate. Hold `Shift + Click` anywhere on the sea or coastal cliffs to launch, switch to `Model 3D` to inspect or export `.obj` airframes, and copy ready-to-compile C++20 snippets from the `{} C++` modal.

<p align="center">
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-trajectory.png" alt="Kalibr Newtonian VLS cold launch from a Project 22350 Admiral Gorshkov frigate transitioning into sea-skimming flight" width="49%"></a>
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-model.png" alt="Interactive Model 3D procedural Kalibr airframe inspector in Apogee" width="49%"></a>
</p>

Run the sandbox locally:

```sh
python3 -m http.server 8080 --directory demo
```

## Anatomy and Flight Phases

<p align="center">
  <img src="docs/assets/exploded-missile-anatomy.svg" alt="Exploded view of procedural missile anatomy and flight phase archetypes in Apogee" width="100%">
</p>

## Quick Start

Drop `include/` into your engine or add Apogee as a CMake subdirectory. Only the C++20 standard library is required:

```cmake
add_subdirectory(third_party/apogee)
target_link_libraries(your_game PRIVATE apogee::apogee)
```

```cpp
#include <apogee/apogee.hpp>

const apogee::Vec3 start{0.f, 12.f, 0.f};
const apogee::Vec3 target{0.f, 0.f, 3500.f};

apogee::FlightVariation var{};
var.configuredSpeed = 1.0f;
var.arcScale = 1.0f;
var.approachSeed = 0x13572468u; // deterministic salvo weave

// 1. Sample guaranteed-arrival trajectory at elapsed seconds
const float totalTime = apogee::duration(apogee::Type::Kalibr, start, target, var);
const apogee::Vec3 pos = apogee::position(apogee::Type::Kalibr, start, target, t, totalTime, var);

// 2. Emit procedural vertex-shaded triangles (+Z forward, zero asset files)
apogee::geometry(apogee::Type::Kinzhal, [&](apogee::Vertex a, apogee::Vertex b, apogee::Vertex c) {
    // Upload a/b/c positions and ARGB vertex colors straight to your GPU buffer
});
```

Run the bundled C++20 test suite and quickstart example:

```sh
clang++ -std=c++20 -O2 -Iinclude tests/test_missiles.cpp -o /tmp/apogee_tests && /tmp/apogee_tests
clang++ -std=c++20 -O2 -Iinclude examples/quickstart.cpp -o /tmp/apogee_quick && /tmp/apogee_quick
```

## Profiles

All speeds and altitudes are tuned for readable game-scale combat:

| Type | Cruise Speed | Max Altitude | Ramp Time | Trajectory Behavior |
| --- | ---: | ---: | ---: | --- |
| `Kinzhal` | 1800 u/s | 650 u | 2.70 s | Aeroballistic arc with selectable climb/dive shaping (`arcPattern` 0–2) |
| `Kalibr` | 1300 u/s | 42 u | 27.10 s | `1.38 s` Newtonian VLS cold launch (`18–23 m` apex, gravity sag, divert pivot) & `C²` sea-skim |
| `Oreshnik` | 3800 u/s | 9000 u | 11.50 s | High ballistic trajectory with short-range 3D loop and ≥ 33° dive |
| `Zircon` | 2300 u/s | 24 u | 3.35 s | Scramjet acceleration, ultra-low sea-skim & terminal pop-up dive |
| `Shtorm` | 640 u/s | 1600 u | 3.50 s | Heavy high-arc barrage salvo |
| `Patriot` | 1800 u/s | 350 u | 2.20 s | Two-pulse long-range SAM interceptor |
| `Pantsir` | 1450 u/s | 240 u | 0.75 s | Rapid-reaction point-defense SAM interceptor |

## Additional Modules

| Header | Responsibility |
| --- | --- |
| `include/apogee/patriot_guidance.hpp` | Fixed-step Patriot / PAC-3 interceptor guidance (`initializePatriot`, `advancePatriot`, launch fan, seeker noise, dual-pulse motor, 130G `turnToward`, and lateral divert telemetry) |
| `include/apogee/patriot_visual.hpp` | Procedural 5.2 m PAC-3 MSE hit-to-kill silhouette (`bodyRadius = 0.42`, `outerRadius = 0.91`, `tailZ = -5.2`, four clipped swept tail fins) |
| `include/apogee/missile_vfx.hpp` | Zero-dependency CPU VFX emitter outputting 80-byte GPU-ready sprites: coalesced smoke cohorts, Prandtl-Glauert `ShockCone`, PAC-3 `divert()` bursts, `KalibrEject` steam, and `waterSplash` crowns |
| `include/apogee/metal/missile_vfx_shaders.hpp` | Metal Shading Language source for Fresnel Mach vapor rings, detached parabolic bow-shock plasma, X-diamond exhaust plumes, PAC-3 divert jets, and cross-faded 8×8 smoke sprites |
| `include/apogee/reentry.hpp`, `guidance.hpp`, `trail_timing.hpp` | Aerodynamic thermal glow (`advanceHeat`, `heatedBodyColor`), bounded-G homing (`turnToward`), Patriot thrust schedule, and substep trail emission |
| `include/apogee/warheads.hpp` | Sublinear `1×–10×` nuclear yield scaling, cluster submunition atmospheric drag physics, and blast pressure fronts |
| `include/apogee/evasion.hpp` & `intercept.hpp` | Threat observation reaction delays, evasive vector selection, and stateless SAM interception checks |

## License and Attribution

Licensed under [PolyForm-Noncommercial-1.0.0 + Commercial](LICENSE) with [NOTICE](NOTICE).

If you use this library or its procedural missile models in your project, include attribution in your credits or third-party notices:

```text
Missile flight & trajectory module by iddictive
https://github.com/iddictive/Apogee
```

### Third-Party Demo Assets

- Launch frigate model in `demo/assets/models/warship-cruiser.glb`: *"Admiral Gorshkov-class frigate"* by [42manako](https://sketchfab.com/42manako) ([Sketchfab](https://sketchfab.com/3d-models/admiral-gorshkov-class-frigate-ce703cd12a544ae581d53af40a61e433)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [NOTICE](NOTICE) for full third-party credits.
