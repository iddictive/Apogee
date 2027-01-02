<div align="center">
  <img src="docs/assets/app-icon.png" alt="Apogee icon" width="76">
  <br />
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/apogee-wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/apogee-wordmark-light.svg">
    <img alt="Apogee" src="docs/assets/apogee-wordmark-dark.svg">
  </picture>
  <p>Header-only C++20 missile flight curves, procedural 3D airframes, threat evasion, and SAM interception.</p>
  <p>
    <a href="https://iddictive.github.io/Apogee/"><strong>Live 3D Sandbox</strong></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://www.youtube.com/watch?v=E1qjK5J9izE">4K Film</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="#quick-start">Quick Start</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="#reference">Reference</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="#license">License</a>
  </p>
  <p><sub>License: <a href="LICENSE">PolyForm Noncommercial 1.0.0</a> + <a href="COMMERCIAL_LICENSE.md">Commercial</a></sub></p>
</div>

<p align="center">
  <a href="https://www.youtube.com/watch?v=E1qjK5J9izE"><img src="docs/assets/hero-loop.webp" alt="Animated showcase of Apogee Newtonian Kalibr VLS cold launch, sea-skim chase, and Patriot hit-to-kill interception" width="100%"></a>
  <br />
  <sub><i><a href="https://iddictive.github.io/Apogee/">Launch interactive 3D sandbox →</a> &nbsp;·&nbsp; Watch in 4K60 (<a href="https://www.youtube.com/watch?v=E1qjK5J9izE">EN</a> · <a href="https://www.youtube.com/watch?v=Rv-d4ZsxJPg">RU</a>) &nbsp;·&nbsp; Paired with <a href="https://github.com/iddictive/Shockwave">Shockwave</a></i></sub>
</p>

<br />

### Why Apogee

Drop `include/apogee/` into any C++20 engine for deterministic, zero-NaN multi-phase missile trajectories and SAM interception with zero external dependencies.

- **Seven flight identities & 6-MIRV bus split:** Newtonian `Kalibr` VLS cold launch, `Zircon` scramjets, Newtonian 2-stage ballistic `Oreshnik` dives with stage separation, post-apogee 6-MIRV reentry dispersal (`buildOreshnikMirvSalvo`), and reentry plasma, `Kinzhal` aeroballistic arcs, `Shtorm` barrages, and `Patriot`/`Pantsir` CLOS SAMs.
- **Curving SAM dogfights, 30mm CIWS & high-G evasion:** Fixed-step 130G Patriot PAC-3 APN/ZEM guidance with forebody ACM divert squibs (`≤ 4.5 m` hit-to-kill), exact quartic 30mm CIWS ballistic lead (`solveCiwsBallisticLead`), Mixed multi-threat raids, quadratic swept CPA batch resolution, and threat-reactive `22–29G` S-turn/corkscrew evasion with water-clearance guards and realistic breakthroughs.
- **Zero-NaN arrival & procedural 3D airframes:** Every `position()` curve is NaN/Inf-guarded and reaches its target across weave or salvo spread; `apogee::geometry()` emits 12-sided vertex-shaded meshes (`132–156` tris, `+Z` forward) with zero `.obj` or texture files.
- **Apple Metal GPU VFX & live test suite:** 80-byte GPU sprites with altitude-dependent plume expansion, Foundation + Metal renderer wrapper (`missile_vfx_render.hpp`, zero AppKit), and live offscreen GPU verification (`apogee_metal_tests`).
- **Optional Shockwave C++20 bridge:** Opt-in `-DAPOGEE_WITH_SHOCKWAVE=ON` (`<apogee/shockwave_bridge.hpp>`) hands terminal impacts and PAC-3 airbursts directly into Shockwave blast, 3D OBB diffraction, ocean wave, and crater solvers with zero circular dependency.

Pair with **[Shockwave](https://github.com/iddictive/Shockwave)** for volumetric explosions and blast-wave ocean physics.

<br />

### Live 3D Sandbox

Run an offline Three.js r188 5-pass Linear HDR, AgX Filmic, and Blue-Noise Bilateral WebGL2 sandbox at 60 FPS Retina 2× powered by the live cross-repo **[Shockwave](https://github.com/iddictive/Shockwave)** blast, 3D OBB diffraction, and volumetric plume engine. Launch VLS salvos from a Project 22350 Admiral Gorshkov frigate or coastal M903 Patriot & Pantsir battery across a Nyquist-bandlimited anti-moiré ocean and Faroese stratified basalt cliffs against a destructible sea target barge — featuring `Oreshnik` 6-MIRV reentry volleys, 30mm Phalanx/AK-630 CIWS tracers, Mixed multi-threat raids with a live PPI radar scope, sea-skimming Mach water wakes, physical far-field HDR exhaust flames, uncut 768-node contrails with organic smoke dissolution, Corsairs-style curving Patriot & Pantsir dogfights, spatial Doppler WebAudio acoustics, FLIR / Schlieren / iris optical sensor modes, Day / Dusk / Night presets, a cinematic auto-camera director or EN/RU physical-keycode WASD free-flight + hotkeys, an Apple-Camera mobile darkroom UI, 5 cameras (`Overview`, `Follow`, `Launch`, `Intercept`, `Model 3D`), and standalone or combined C++20 snippets in `{} C++`.

<p align="center">
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-trajectory.png" alt="Kalibr VLS cold launch salvo with physical HDR exhaust flames and uncut billowing contrails from an Admiral Gorshkov frigate over Nyquist ocean and Faroese basalt cliffs" width="49%"></a>
  <a href="https://iddictive.github.io/Apogee/"><img src="docs/assets/preview-model.png" alt="Interactive Model 3D procedural airframe inspector with Darkroom HUD and mesh parameter drawer in Apogee" width="49%"></a>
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

Add Apogee via CMake (`add_subdirectory` or `find_package(apogee CONFIG REQUIRED)`) or copy `include/` directly—zero dependencies beyond the C++20 standard library.

```cmake
add_subdirectory(third_party/apogee)
target_link_libraries(your_game PRIVATE apogee::apogee)
```

```cpp
#include <apogee/apogee.hpp>
#include <cmath>
#include <cstddef>

int main() {
    const apogee::Vec3 start{0.f, 12.f, 0.f};
    const apogee::Vec3 target{0.f, 0.f, 3500.f};

    apogee::FlightVariation var{};
    var.approachSeed = 0x13572468u; // deterministic salvo weave

    // 1. Sample guaranteed-arrival trajectory at normalized progress t in [0, 1]
    const float totalTime = apogee::duration(apogee::Type::Kalibr, start, target, var);
    const apogee::Vec3 pos = apogee::position(apogee::Type::Kalibr, start, target, 0.5f, totalTime, var);

    // 2. Emit procedural vertex-shaded triangles (+Z forward, zero asset files)
    std::size_t triCount = 0;
    apogee::geometry(apogee::Type::Kinzhal, [&](apogee::Vertex, apogee::Vertex, apogee::Vertex) {
        ++triCount; // upload vertex positions and ARGB colors to your GPU buffer
    });

    // 3. Step 3D APN/ZEM Patriot PAC-3 hit-to-kill interception (<= 4.5 m CPA)
    apogee::patriot::PatriotState sam{};
    sam.serial = 7u;
    sam.launch = start;
    sam.target = target;
    const float threatDur = apogee::duration(apogee::Type::Kinzhal, target, start, var);
    apogee::patriot::initializePatriot(sam, apogee::position(apogee::Type::Kinzhal, target, start, 0.f, threatDur, var));

    constexpr float dt = apogee::patriot::kFixedStepSeconds;
    for (float elapsed = 0.25f; elapsed <= threatDur && sam.minTargetRange > apogee::patriot::kHitToKillRadius; elapsed += dt) {
        apogee::patriot::advancePatriot(sam, dt, apogee::Type::Kinzhal, target, start, elapsed, threatDur, var, 0.f);
    }

    return (std::isfinite(pos.y) && triCount == 132u && sam.minTargetRange <= apogee::patriot::kHitToKillRadius) ? 0 : 1;
}
```

```sh
cmake -B build -DAPOGEE_BUILD_TESTS=ON -DAPOGEE_BUILD_EXAMPLES=ON
cmake --build build && ctest --test-dir build --output-on-failure && ./build/apogee_quickstart
# Optional cross-repo Shockwave detonation bridge (links sibling ../Shockwave, installed package, or FetchContent)
cmake -B build-bridge -DAPOGEE_WITH_SHOCKWAVE=ON && cmake --build build-bridge && ./build-bridge/apogee_shockwave_impact
```

```sh
clang++ -std=c++20 -O2 -Wall -Wextra -Wpedantic -Werror -Iinclude tests/test_missiles.cpp -o /tmp/apogee_tests && /tmp/apogee_tests
clang++ -std=c++20 -O2 -Wall -Wextra -Wpedantic -Werror -Iinclude examples/quickstart.cpp -o /tmp/apogee_quick && /tmp/apogee_quick
```

<br />

### Reference

<details>
<summary><strong>Flight Profiles (7 built-in archetypes)</strong></summary>

All speeds and altitudes are tuned for readable game-scale combat:

| Type | Cruise Speed | Max Altitude | Ramp Time | Mesh | Trajectory Behavior |
| --- | ---: | ---: | ---: | ---: | --- |
| `Kinzhal` | 1800 u/s | 650 u | 2.70 s | 132 tris | Aeroballistic arc with selectable climb/dive shaping (`arcPattern` 0–2) |
| `Kalibr` | 1300 u/s | 42 u | 27.10 s | 132 tris | `1.38 s` Newtonian VLS cold launch (`18–23 m` apex, gravity sag, divert pivot) & `C²` sea-skim |
| `Oreshnik` | 3800 u/s | 9000 u | 11.50 s | 156 tris | Newtonian 2-stage ballistic trajectory with stage separation, hypersonic reentry heating & ≥ 33° dive |
| `Zircon` | 2300 u/s | 24 u | 3.35 s | 132 tris | Scramjet acceleration, ultra-low sea-skim & terminal pop-up dive |
| `Shtorm` | 640 u/s | 1600 u | 3.50 s | 132 tris | Heavy high-arc barrage salvo |
| `Patriot` | 1800 u/s | 350 u | 2.20 s | 132 tris | Two-pulse 130G 3D APN/ZEM SAM interceptor with discrete forebody ACM pulses (`≤ 4.5 m` H2K) |
| `Pantsir` | 1450 u/s | 240 u | 0.75 s | 144 tris | Rapid-reaction point-defense SAM interceptor |

</details>

<details>
<summary><strong>Additional Modules & Headers (guidance, evasion, VFX, Metal renderer, warheads)</strong></summary>

| Header | Responsibility |
| --- | --- |
| `include/apogee/profiles.hpp` | Zero-NaN flight curves, `Kalibr` VLS cold launch, `Oreshnik` 2-stage separation timing, and procedural `132–156`-triangle 3D airframe emitter |
| `include/apogee/mirv.hpp` | Post-apogee `Oreshnik` 6-MIRV dispersal trajectories (`buildOreshnikMirvSalvo`) and exact 3D quartic 30mm CIWS ballistic lead solver (`solveCiwsBallisticLead`) |
| `include/apogee/patriot_guidance.hpp` | Fixed-step 3D APN/ZEM Patriot PAC-3 guidance (`N' = 4.0`, 130G `kMaxLateralG`, `kHitToKillRadius = 4.5 m`, discrete terminal ACM squibs, swept CPA, and `configuredSpeed`/`configuredAcceleration` parity) |
| `include/apogee/patriot_visual.hpp` | Procedural 5.2 m PAC-3 MSE hit-to-kill silhouette (`100` tris, `bodyRadius = 0.42`, `outerRadius = 0.91`, `tailZ = -5.2`, four clipped swept tail fins) |
| `include/apogee/evasion.hpp` | Deterministic 12-candidate threat-observation lateral evasion (`22G+` threat jinks, per-threat reaction delay, water-clearance guard) |
| `include/apogee/intercept.hpp` & `intercept_batch.hpp` | Continuous quadratic swept-segment interception checks and deterministic multi-interceptor batch event resolver (physical-hit preemption, proximity fuse, expiry) |
| `include/apogee/missile_vfx.hpp` | Zero-dependency CPU VFX emitter outputting 80-byte GPU-ready sprites with altitude-dependent plume under-expansion, Prandtl-Glauert `ShockCone`, PAC-3 `divert()` bursts, `KalibrEject` steam, and `waterSplash` crowns |
| `include/apogee/metal/missile_vfx_shaders.hpp` & `missile_vfx_render.hpp` | Zero-warning Metal Shading Language shaders (Mach vapor rings, detached parabolic bow-shock plasma, altitude-flared X-diamond plumes, PAC-3 divert jets, 8×8 smoke sprites) plus Foundation + Metal renderer wrapper with procedural 256×256 smoke atlas and `apogee_metal_tests` GPU suite |
| `include/apogee/reentry.hpp`, `guidance.hpp`, `trail_timing.hpp` | Aerodynamic thermal stagnation glow (`advanceHeat`, `heatedBodyColor`), bounded-G homing (`turnToward`), Patriot dual-pulse thrust schedule, and substep trail emission |
| `include/apogee/warheads.hpp` | Sublinear `1×–10×` nuclear yield scaling, cluster submunition atmospheric drag (`clusterAirDrag = 0.16`), water ricochet, and blast pressure fronts |
| `include/apogee/shockwave_bridge.hpp` | Opt-in C++20 bridge (`-DAPOGEE_WITH_SHOCKWAVE=ON`) coupling terminal missile impacts & PAC-3 H2K airbursts into Shockwave blast, 3D OBB diffraction, sea wave, and crater solvers |

</details>

<br />

### License

**License: [PolyForm Noncommercial 1.0.0](LICENSE) + [Commercial](COMMERCIAL_LICENSE.md)** (see [NOTICE](NOTICE)).

- **Non-Commercial Use (Free):** Personal projects, academic/scientific research, evaluation, and non-commercial open-source use under [PolyForm Noncommercial License 1.0.0](LICENSE).
- **Commercial Use (Paid License Required):** Commercial games, paid simulators, SaaS/web products, client work, studio tools, and enterprise deployments require a paid commercial license — see [COMMERCIAL_LICENSE.md](COMMERCIAL_LICENSE.md) or contact **Mikhail Drozdov (`iddictive`)** at [md@iddictive.us](mailto:md@iddictive.us) / [t.me/iddictive](https://t.me/iddictive).

Include attribution in your credits or third-party notices when shipping this library or its procedural models:

```text
Missile flight & trajectory module by iddictive
https://github.com/iddictive/Apogee
```

<details>
<summary><strong>Third-Party Demo Assets (CC BY 4.0)</strong></summary>

- Launch frigate model in `demo/assets/models/warship-cruiser.glb`: *"Admiral Gorshkov-class frigate"* by [42manako](https://sketchfab.com/42manako) ([Sketchfab](https://sketchfab.com/3d-models/admiral-gorshkov-class-frigate-ce703cd12a544ae581d53af40a61e433)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [NOTICE](NOTICE) for full third-party credits.

</details>
