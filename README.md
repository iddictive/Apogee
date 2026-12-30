<div align="center">
  <img src="docs/assets/app-icon.png" alt="Apogee icon" width="76">
  <br />
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/apogee-wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/apogee-wordmark-light.svg">
    <img alt="Apogee" src="docs/assets/apogee-wordmark-dark.svg">
  </picture>
  <p>Header-only C++20 missile flight curves, procedural 3D airframes, and SAM interception.</p>
  <p>
    <a href="https://iddictive.github.io/Apogee/"><strong>Live 3D Sandbox</strong></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://www.youtube.com/watch?v=E1qjK5J9izE">4K Film</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="#quick-start">Quick Start</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="#reference">Reference</a>
  </p>
</div>

<p align="center">
  <a href="https://www.youtube.com/watch?v=E1qjK5J9izE"><img src="docs/assets/hero-loop.webp" alt="Animated showcase of Apogee Newtonian Kalibr VLS cold launch, sea-skim chase, and Patriot hit-to-kill interception" width="100%"></a>
  <br />
  <sub><i><a href="https://iddictive.github.io/Apogee/">Launch interactive 3D sandbox →</a> &nbsp;·&nbsp; Watch in 4K60 (<a href="https://www.youtube.com/watch?v=E1qjK5J9izE">EN</a> · <a href="https://www.youtube.com/watch?v=Rv-d4ZsxJPg">RU</a>) &nbsp;·&nbsp; Paired with <a href="https://github.com/iddictive/Shockwave">Shockwave</a></i></sub>
</p>

<br />

### Why Apogee

Drop `include/apogee/` into any C++20 engine for multi-phase missile trajectories that always hit their target.

- **Seven flight identities:** Newtonian `Kalibr` VLS cold launch, `Zircon` scramjets, `Oreshnik` dives, `Kinzhal` arcs, and SAMs.
- **Guaranteed arrival:** Every `position()` curve reaches its target even under weave, speed scaling, or salvo spread.
- **Procedural 3D airframes:** `apogee::geometry()` emits 12-sided vertex-shaded meshes (`+Z` forward) with zero `.obj` or texture files.
- **Interception & GPU VFX:** 130G Patriot guidance, reentry nose heating, threat evasion, 80-byte sprites, and Metal shaders.

Pair with **[Shockwave](https://github.com/iddictive/Shockwave)** for volumetric explosions and blast-wave ocean physics.

<br />

### Live 3D Sandbox

Launch live salvos from a Gorshkov frigate in your browser, inspect procedural `Model 3D` airframes, and copy C++20 from `{} C++`.

<p align="center">
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-trajectory.png" alt="Kalibr Newtonian VLS cold launch from a Project 22350 Admiral Gorshkov frigate transitioning into sea-skimming flight" width="49%"></a>
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-model.png" alt="Interactive Model 3D procedural Kalibr airframe inspector in Apogee" width="49%"></a>
</p>

```sh
python3 -m http.server 8080 --directory demo
```

<br />

### Anatomy

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/exploded-missile-anatomy-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/exploded-missile-anatomy-light.svg">
    <img src="docs/assets/exploded-missile-anatomy-dark.svg" alt="Orthographic exploded view of procedural missile anatomy and unified flight archetype profiles in Apogee" width="100%">
  </picture>
</p>

<br />

### Quick Start

Add Apogee via CMake or copy `include/` directly—zero dependencies beyond the C++20 standard library.

```cmake
add_subdirectory(third_party/apogee)
target_link_libraries(your_game PRIVATE apogee::apogee)
```

```cpp
#include <apogee/apogee.hpp>

const apogee::Vec3 start{0.f, 12.f, 0.f};
const apogee::Vec3 target{0.f, 0.f, 3500.f};

apogee::FlightVariation var{};
var.approachSeed = 0x13572468u; // deterministic salvo weave

// 1. Sample guaranteed-arrival trajectory at elapsed seconds
const float totalTime = apogee::duration(apogee::Type::Kalibr, start, target, var);
const apogee::Vec3 pos = apogee::position(apogee::Type::Kalibr, start, target, t, totalTime, var);

// 2. Emit procedural vertex-shaded triangles (+Z forward, zero asset files)
apogee::geometry(apogee::Type::Kinzhal, [&](apogee::Vertex a, apogee::Vertex b, apogee::Vertex c) {
    // Upload a/b/c positions and ARGB vertex colors straight to your GPU buffer
});
```

```sh
clang++ -std=c++20 -O2 -Iinclude tests/test_missiles.cpp -o /tmp/apogee_tests && /tmp/apogee_tests
clang++ -std=c++20 -O2 -Iinclude examples/quickstart.cpp -o /tmp/apogee_quick && /tmp/apogee_quick
```

<br />

### Reference

<details>
<summary><strong>Flight Profiles (7 built-in archetypes)</strong></summary>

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

</details>

<details>
<summary><strong>Additional Modules & Headers (guidance, VFX, Metal shaders, warheads)</strong></summary>

| Header | Responsibility |
| --- | --- |
| `include/apogee/patriot_guidance.hpp` | Fixed-step Patriot / PAC-3 interceptor guidance (`initializePatriot`, `advancePatriot`, launch fan, seeker noise, dual-pulse motor, 130G `turnToward`, and lateral divert telemetry) |
| `include/apogee/patriot_visual.hpp` | Procedural 5.2 m PAC-3 MSE hit-to-kill silhouette (`bodyRadius = 0.42`, `outerRadius = 0.91`, `tailZ = -5.2`, four clipped swept tail fins) |
| `include/apogee/missile_vfx.hpp` | Zero-dependency CPU VFX emitter outputting 80-byte GPU-ready sprites: coalesced smoke cohorts, Prandtl-Glauert `ShockCone`, PAC-3 `divert()` bursts, `KalibrEject` steam, and `waterSplash` crowns |
| `include/apogee/metal/missile_vfx_shaders.hpp` | Metal Shading Language source for Fresnel Mach vapor rings, detached parabolic bow-shock plasma, X-diamond exhaust plumes, PAC-3 divert jets, and cross-faded 8×8 smoke sprites |
| `include/apogee/reentry.hpp`, `guidance.hpp`, `trail_timing.hpp` | Aerodynamic thermal glow (`advanceHeat`, `heatedBodyColor`), bounded-G homing (`turnToward`), Patriot thrust schedule, and substep trail emission |
| `include/apogee/warheads.hpp` | Sublinear `1×–10×` nuclear yield scaling, cluster submunition atmospheric drag physics, and blast pressure fronts |
| `include/apogee/evasion.hpp` & `intercept.hpp` | Threat observation reaction delays, evasive vector selection, and stateless SAM interception checks |

</details>

<br />

### License

Licensed under [PolyForm-Noncommercial-1.0.0 + Commercial](LICENSE) with [NOTICE](NOTICE). Include attribution in your credits or third-party notices when shipping this library or its procedural models:

```text
Missile flight & trajectory module by iddictive
https://github.com/iddictive/Apogee
```

<details>
<summary><strong>Third-Party Demo Assets (CC BY 4.0)</strong></summary>

- Launch frigate model in `demo/assets/models/warship-cruiser.glb`: *"Admiral Gorshkov-class frigate"* by [42manako](https://sketchfab.com/42manako) ([Sketchfab](https://sketchfab.com/3d-models/admiral-gorshkov-class-frigate-ce703cd12a544ae581d53af40a61e433)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [NOTICE](NOTICE) for full third-party credits.

</details>
