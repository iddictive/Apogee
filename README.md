<p align="center"><img src="docs/assets/app-icon.png" alt="Apogee icon" width="88"></p>
<h1 align="center">Apogee</h1>
<p align="center">Header-only C++20 library for multi-phase missile trajectories, procedural 3D airframes, threat evasion, and air-defense interception.</p>

<p align="center">
  <a href="https://iddictive.github.io/Apogee/">Live 3D Demo</a> ·
  <a href="#why-apogee">Why Apogee</a> ·
  <a href="#anatomy-and-flight-phases">Anatomy</a> ·
  <a href="#quick-start">Quick start</a> ·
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
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-trajectory.png" alt="Apogee interactive 3D trajectory sandbox showing an Oreshnik ballistic salvo arc from sea launch to target ring" width="100%"></a>
</p>

## Why Apogee

Standard projectile math (parabolic ballistic arcs or simple `lerp` missiles) quickly feels lifeless in combat games, while full 6-DoF rigid-body aerodynamics miss targets whenever range or frame pacing shifts. **Apogee** sits in the sweet spot for tactical games and simulators:

- **Distinct multi-phase flight identities:** Ship seven tuned flight archetypes out of the box—vertical VLS cold-launch with thruster pivot (`Kalibr`), low-altitude scramjet sea-skimming (`Zircon`), high ballistic loop with steep dive (`Oreshnik`), lofted aeroballistics (`Kinzhal`), heavy salvos (`Shtorm`), and SAM interceptors (`Patriot`, `Pantsir`).
- **Guaranteed target arrival under variation:** Every `position(type, start, target, t, totalDuration, var)` curve reaches `target` at normalized time, even while adding seeded S-curve weave (`approachSeed`), speed multipliers, or salvo dispersion.
- **Zero asset files required:** `apogee::geometry()` generates ready-to-upload 12-sided vertex-shaded airframes, control fins, and recessed exhaust cavities (`+Z` forward)—and lets you inspect or export `.obj` meshes directly from the web sandbox.
- **Reentry glow, evasion & interception included:** Aerodynamic thermal nose heating, bounded-G proportional turning, threat-evasion trigger helpers, and stateless sweep-and-prune contact checks for SAM splashes ship in the same `include/apogee/` directory.

## Live 3D Sandbox

Open the **[Interactive 3D Sandbox](https://iddictive.github.io/Apogee/)** to switch between strike missiles and SAM interception scenarios, hold `Shift + Click` anywhere on the sea or coastal cliffs to launch live salvos, inspect generated 3D meshes (`Model 3D`), export `.obj` geometry, and copy live C++20 configuration snippets via the `{} C++` modal.

<p align="center">
  <img src="docs/assets/preview-model.png" alt="Interactive Model 3D procedural airframe inspector in Apogee" width="72%">
</p>

To run the sandbox locally:

```sh
python3 -m http.server 8080 --directory demo
```

## Anatomy and Flight Phases

<p align="center">
  <img src="docs/assets/exploded-missile-anatomy.svg" alt="Exploded view of procedural missile anatomy and flight phase archetypes in Apogee" width="100%">
</p>

## Quick Start

Drop `include/` into your project or add Apogee as a CMake submodule. Only the C++20 standard library is required:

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

// 2. Emit procedural vertex-shaded triangles (+Z forward, zero .obj files needed)
apogee::geometry(apogee::Type::Kinzhal, [&](apogee::Vertex a, apogee::Vertex b, apogee::Vertex c) {
    // Upload a/b/c positions and ARGB vertex colors straight to your GPU buffer
});
```

Run the test suite and quickstart example:

```sh
clang++ -std=c++20 -O2 -Iinclude tests/test_missiles.cpp -o /tmp/apogee_tests && /tmp/apogee_tests
clang++ -std=c++20 -O2 -Iinclude examples/quickstart.cpp -o /tmp/apogee_quick && /tmp/apogee_quick
```

## Profiles

All speeds and altitudes are tuned for readable game-scale combat:

| Type | Cruise Speed | Max Altitude | Ramp Time | Trajectory Behavior |
| --- | ---: | ---: | ---: | --- |
| `Kinzhal` | 1800 u/s | 650 u | 2.70 s | Aeroballistic arc with selectable climb/dive shaping (`arcPattern` 0–2) |
| `Kalibr` | 1300 u/s | 42 u | 27.10 s | Vertical VLS ejection, unpowered coast, thruster pivot & sea-skim |
| `Oreshnik` | 3800 u/s | 9000 u | 11.50 s | High ballistic trajectory with short-range 3D loop and ≥ 33° dive |
| `Zircon` | 2300 u/s | 24 u | 2.15 s | Scramjet acceleration, ultra-low sea-skim & terminal pop-up dive |
| `Shtorm` | 640 u/s | 1600 u | 3.50 s | Heavy high-arc barrage salvo |
| `Patriot` | 1800 u/s | 350 u | 2.20 s | Two-pulse long-range SAM interceptor |
| `Pantsir` | 1450 u/s | 240 u | 0.75 s | Rapid-reaction point-defense SAM interceptor |

## Additional Modules

- **`include/apogee/patriot_guidance.hpp`** — Standalone fixed-step Patriot / PAC-3 interceptor guidance (`initializePatriot`, `advancePatriot`, `patriotLaunchFanDirection`, `patriotApproachOffset`, seeker observation noise, dual-pulse motor, 130G `turnToward`, and lateral divert telemetry).
- **`include/apogee/patriot_visual.hpp`** — Procedural 5.2 m PAC-3 MSE hit-to-kill airframe silhouette (`bodyRadius = 0.42`, `outerRadius = 0.91`, `tailZ = -5.2`, four clipped swept tail fins).
- **`include/apogee/missile_vfx.hpp`** — Portable zero-dependency CPU missile VFX engine outputting 80-byte GPU-ready sprites: spatially coalesced smoke cohorts, Prandtl-Glauert transonic `ShockCone`, volumetric exhaust/plasma metadata, PAC-3 lateral `divert()` bursts, `KalibrEject` launch steam, flashes, and `waterSplash` crown + base surge.
- **`include/apogee/metal/missile_vfx_shaders.hpp`** — Portable Metal Shading Language source for raymarched Fresnel Mach vapor rings, detached parabolic bow-shock plasma (zero fuselage striping), standing X-diamond oblique-shock exhaust plumes (no polka-dots), PAC-3 divert jets, and cross-faded 8×8 wispy smoke sprites.
- **`include/apogee/reentry.hpp`, `guidance.hpp`, `trail_timing.hpp`** — Aerodynamic thermal glow (`advanceHeat`, `heatedBodyColor`), bounded-G homing (`turnToward`), Patriot thrust schedule, and substep trail emission.
- **`include/apogee/warheads.hpp`** — Sublinear `1×–10×` nuclear yield scaling, cluster submunition atmospheric drag physics, and blast pressure fronts.
- **`include/apogee/evasion.hpp` & `intercept.hpp`** — Threat observation reaction delays, evasive vector selection, and stateless SAM interception checks.

## License and Attribution

Licensed under [PolyForm-Noncommercial-1.0.0 + Commercial](LICENSE) with [NOTICE](NOTICE). Extracted from ordnance physics developed for [Corsairs Remaster](https://github.com/iddictive/Corsairs-Remaster).

If you use this library or its procedural missile models in your project, include attribution in your credits or third-party notices:

```text
Missile flight & trajectory module by iddictive
https://github.com/iddictive/Apogee
```
