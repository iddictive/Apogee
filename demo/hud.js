// Apogee Modular Darkroom HUD, Retina 2x Telemetry Sparklines, Unified Hotkeys & C++20 Modal
// Export contract locked per MASTER-ABSOLUTE-SPEC.md §2 & §5.3.

const CAM_ORDER = Object.freeze(['overview', 'follow', 'launch', 'intercept', 'inspect']);
const CAM_LABELS = Object.freeze({
  overview: 'Overview',
  follow: 'Follow',
  launch: 'Launch',
  intercept: 'Intercept',
  inspect: 'Model 3D',
});
const CAM_SHORT_LABELS = Object.freeze({
  overview: 'Overview',
  follow: 'Follow',
  launch: 'Launch',
  intercept: 'Intercept',
  inspect: '3D',
});
const CAM_ICON_SVGS = Object.freeze({
  overview:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M2.5 5.5V3.75C2.5 3.06 3.06 2.5 3.75 2.5H5.5M10.5 2.5H12.25C12.94 2.5 13.5 3.06 13.5 3.75V5.5M13.5 10.5V12.25C13.5 12.94 12.94 13.5 12.25 13.5H10.5M5.5 13.5H3.75C3.06 13.5 2.5 12.94 2.5 12.25V10.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" />' +
    '<circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.45" />' +
    '</svg>',
  follow:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M2.5 12.5C5.25 12.2 7.45 10.45 9.15 7.55L13 3.7" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />' +
    '<path d="M9.6 3.5H13.25V7.15" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" />' +
    '<circle cx="4.5" cy="11.75" r="1.35" fill="currentColor" />' +
    '</svg>',
  launch:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M8 2.25V10.75M5.25 5.25L8 2.25L10.75 5.25" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" />' +
    '<path d="M3 13.25H13" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />' +
    '</svg>',
  intercept:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M2.5 13L7.15 8.35M13.5 13L8.85 8.35" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />' +
    '<circle cx="8" cy="6.25" r="2.25" stroke="currentColor" stroke-width="1.4" />' +
    '<path d="M8 2V3.25" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />' +
    '</svg>',
  inspect:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M8 2L13 4.85V11.15L8 14L3 11.15V4.85L8 2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />' +
    '<path d="M3 4.85L8 7.75L13 4.85M8 7.75V14" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />' +
    '</svg>',
});

const TIME_SCALE_STEPS = Object.freeze([0.1, 0.25, 0.5, 1.0, 1.5, 2.0]);

const SHORTCUT_COLUMNS = Object.freeze([
  [
    {
      title: 'Free-flight camera',
      rows: [
        { desc: 'Fly forward, back, strafe', keys: ['WASD'] },
        { desc: 'Fly down or up', keys: ['Q', 'E'] },
        { desc: '3× cruise speed boost', keys: ['Shift'] },
        { desc: 'Cycle camera mode', keys: ['V'] },
        { desc: 'Reset camera to preset', keys: ['0', 'Home'] },
      ],
    },
    {
      title: 'Ordnance and panels',
      rows: [
        { desc: 'Select missile', keys: ['1–7'] },
        { desc: 'Toggle parameters', keys: ['P'] },
        { desc: 'Toggle C++20 snippet', keys: ['K'] },
        { desc: 'Toggle shortcuts guide', keys: ['?', 'F1'] },
      ],
    },
  ],
  [
    {
      title: 'Simulation and firing',
      rows: [
        { desc: 'Play or pause', keys: ['Space'] },
        { desc: 'Fire or replay salvo', keys: ['F', 'R'] },
        { desc: 'Clear scene', keys: ['C'] },
        { desc: 'Toggle target aiming', keys: ['T'] },
        { desc: 'Toggle auto-loop', keys: ['L'] },
        { desc: 'Slow down or speed up', keys: ['[', ']'] },
        { desc: 'Step +1 frame while paused', keys: ['.'] },
      ],
    },
    {
      title: 'Audio, optics and cinema',
      rows: [
        { desc: 'Toggle procedural sound', keys: ['M'] },
        { desc: 'Cycle optics (Optical/FLIR/Schlieren)', keys: ['I'] },
        { desc: 'Cycle lighting (Day/Dusk/Night)', keys: ['N'] },
        { desc: 'Toggle tactical PPI radar', keys: ['G'] },
        { desc: 'Hide or restore HUD', keys: ['H'] },
        { desc: 'Close overlay or restore HUD', keys: ['Esc'] },
      ],
    },
  ],
]);

const LIGHTING_ORDER = Object.freeze(['day', 'dusk', 'night']);
const LIGHTING_LABELS = Object.freeze({ day: 'Day', dusk: 'Dusk', night: 'Night' });
const OPTICS_ORDER = Object.freeze(['optical', 'flir', 'schlieren']);
const OPTICS_LABELS = Object.freeze({ optical: 'Optical', flir: 'FLIR Thermal', schlieren: 'Schlieren' });

function formatTimeScale(v) {
  const n = Number.isFinite(v) ? v : 1.0;
  const rounded10 = Math.round(n * 10) / 10;
  return Math.abs(n - rounded10) > 0.005 ? `${n.toFixed(2)}×` : `${n.toFixed(1)}×`;
}

function createSvgIcon(paths, strokeWidth = 1.45) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ui-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const el = document.createElementNS(ns, spec.tag || 'path');
    for (const [k, v] of Object.entries(spec)) {
      if (k === 'tag') continue;
      el.setAttribute(k, String(v));
    }
    if (!spec.stroke) el.setAttribute('stroke', 'currentColor');
    if (!spec['stroke-width']) el.setAttribute('stroke-width', String(strokeWidth));
    svg.appendChild(el);
  }
  return svg;
}

const KINZHAL_PATTERNS = Object.freeze(['Standard', 'Lofted', 'Depressed']);
const KALIBR_PATTERNS = Object.freeze(['Dual pulse', 'Triple pulse', 'Extended']);

const ACRONYMS = new Set(['VLS', 'H2K', 'ACM', 'SAM', 'IRBM', 'PAC-3', 'MIRV', 'CIWS', 'CLOS']);

export function sizeRetinaCanvas(canvas, cssW, cssH) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(cssW * dpr);
  const h = Math.round(cssH * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function formatPhaseLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Cruise';
  return s
    .split(/\s+/)
    .map((word) => {
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      return word
        .split('-')
        .map((part) => {
          const pUp = part.toUpperCase();
          if (ACRONYMS.has(pUp)) return pUp;
          return part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : '';
        })
        .join('-');
    })
    .join(' ');
}

function sanitizeRoleLabel(raw) {
  return String(raw || '')
    .replace(/\s*->\s*/g, ', ')
    .replace(/\s*\+\s*/g, ', ')
    .replace(/\s*\/\s*/g, ', ')
    .trim();
}

function formatPatternLabel(type, patternVal, Type) {
  const idx = ((Math.round(Number(patternVal) || 0) % 3) + 3) % 3;
  if (type === Type.Kalibr) return KALIBR_PATTERNS[idx];
  return KINZHAL_PATTERNS[idx];
}

function isaSpeedOfSound(altM) {
  const altKm = Math.min(11, Math.max(0, Number(altM) || 0) / 1000);
  return Math.max(295, 340.3 - 4.1 * altKm);
}

function formatFloatLit(v, digits = 2) {
  const n = Number.isFinite(v) ? v : 0;
  return `${n.toFixed(digits)}f`;
}

function warheadEnumName(wh, WarheadKind) {
  if (wh === WarheadKind.Nuclear) return 'Nuclear';
  if (wh === WarheadKind.Cluster) return 'Cluster';
  if (wh === WarheadKind.Thermobaric) return 'Thermobaric';
  if (wh === WarheadKind.Focused) return 'Focused';
  if (WarheadKind.Kinetic !== undefined && wh === WarheadKind.Kinetic) return 'Kinetic';
  return 'Conventional';
}

export function buildApogeeCppSnippet(state, { Type, TYPE_META, WarheadKind, isAirDefense }) {
  const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
  const spd = Number.isFinite(state.configuredSpeed) ? state.configuredSpeed : 1.0;
  const acc = Number.isFinite(state.configuredAcceleration) ? state.configuredAcceleration : 1.0;
  const arc = Number.isFinite(state.arcScale) ? state.arcScale : 1.0;
  const pat = Math.max(0, Math.round(Number(state.arcPattern) || 0));
  const rangeM = Number.isFinite(state.range) ? state.range : 3500;
  const targetX = Number.isFinite(state.targetX) ? state.targetX : 0;
  const targetY = Number.isFinite(state.targetY) ? state.targetY : 0;
  const targetZ = Number.isFinite(state.targetZ) ? state.targetZ : rangeM;

  if (state.type === Type.Patriot) {
    const threatY = Math.max(18, targetY);
    return `#include <apogee/apogee.hpp>
#include <cmath>

int main() {
    const apogee::Vec3 defensePos{0.f, 10.f, 0.f};
    const apogee::Vec3 threatStart{${formatFloatLit(targetX, 1)}, ${formatFloatLit(threatY, 1)}, ${formatFloatLit(targetZ, 1)}};

    apogee::FlightVariation threatVar{};
    const float threatDur = apogee::duration(
        apogee::Type::Kinzhal, threatStart, defensePos, threatVar);

    apogee::patriot::PatriotState sam{};
    sam.serial = 1u;
    sam.launch = defensePos;
    sam.target = threatStart;
    apogee::patriot::initializePatriot(sam, threatStart);
    sam.speedScale *= ${formatFloatLit(spd)};
    sam.accelerationScale *= ${formatFloatLit(acc)};

    // Fixed-step 3D APN/ZEM guidance with PAC-3 forebody ACM divert pulses
    constexpr float dt = apogee::patriot::kFixedStepSeconds;
    for (float t = 0.f; t < threatDur && apogee::patriot::interceptorStillChasing(sam); t += dt) {
        apogee::patriot::advancePatriot(
            sam, dt, apogee::Type::Kinzhal,
            threatStart, defensePos, t, threatDur, threatVar);
    }

    return std::isfinite(sam.position.y) ? 0 : 1;
}`;
  }

  if (state.type === Type.Pantsir || isAirDefense(state.type)) {
    const threatY = Math.max(18, targetY);
    return `#include <apogee/apogee.hpp>
#include <algorithm>
#include <cmath>

int main() {
    const apogee::Vec3 defensePos{0.f, 10.f, 0.f};
    const apogee::Vec3 threatStart{${formatFloatLit(targetX, 1)}, ${formatFloatLit(threatY, 1)}, ${formatFloatLit(targetZ, 1)}};

    apogee::FlightVariation threatVar{};
    const float threatDur = apogee::duration(
        apogee::Type::Kinzhal, threatStart, defensePos, threatVar);

    const auto prof = apogee::guidance::interceptorProfile(false);
    const float samSpeed = prof.maxSpeed * ${formatFloatLit(spd)};
    const float samAccel = 1800.f * ${formatFloatLit(acc)};
    apogee::Vec3 samPos = defensePos;
    apogee::Vec3 samVel{0.f, 80.f, 0.f};

    constexpr float dt = 0.025f;
    for (float t = 0.f; t < threatDur; t += dt) {
        const float uLead = std::clamp((t + 0.20f) / threatDur, 0.f, 1.f);
        const apogee::Vec3 aim = apogee::position(
            apogee::Type::Kinzhal, threatStart, defensePos, uLead, threatDur, threatVar);
        apogee::guide(aim, dt, samSpeed, samPos, samVel, samAccel);
    }

    return std::isfinite(samPos.y) ? 0 : 1;
}`;
  }

  const varLines = [
    `    apogee::FlightVariation var{};`,
    `    var.configuredSpeed = ${formatFloatLit(spd)};`,
    `    var.configuredAcceleration = ${formatFloatLit(acc)};`,
  ];
  if (state.type !== Type.Zircon) {
    varLines.push(`    var.arcScale = ${formatFloatLit(arc)};`);
  }
  if (state.type === Type.Kinzhal || state.type === Type.Kalibr) {
    varLines.push(`    var.arcPattern = ${pat}u;`);
  }
  if (state.warhead === WarheadKind.Cluster) {
    varLines.push(`    var.cluster = true;`);
  }

  const extraLines = [];
  const checkTerms = ['dur > 0.f', 'std::isfinite(pos.y)'];

  if (state.type === Type.Kalibr) {
    extraLines.push(`    const float ignitionSec = apogee::kalibrLaunchDuration(var);`);
    checkTerms.push('ignitionSec > 0.f');
  } else if (state.type === Type.Oreshnik) {
    extraLines.push(`    const float stageSepSec = apogee::oreshnikStageSeparationAge(dur, var);`);
    checkTerms.push('stageSepSec > 0.f');
  }

  if (state.warhead === WarheadKind.Nuclear) {
    const tier = Math.min(10, Math.max(1, Math.round(Number(state.nuclearTier) || 1)));
    extraLines.push(`    const auto yield = apogee::warheads::nuclearYieldForTier(${tier}u);`);
    extraLines.push(`    const float shockFrontM = apogee::warheads::nuclearPressureFront(yield, 1.5f);`);
    checkTerms.push('shockFrontM > 0.f');
  } else if (state.warhead === WarheadKind.Cluster) {
    extraLines.push(`    const float fallSec = apogee::warheads::clusterFallSeconds(pos.y, -45.f);`);
    checkTerms.push('fallSec >= 0.f');
  } else {
    const whName = warheadEnumName(state.warhead, WarheadKind);
    extraLines.push(`    constexpr auto warhead = apogee::warheads::WarheadKind::${whName};`);
    extraLines.push(
      `    const float massScale = apogee::warheads::warheadMassScale(static_cast<uint32_t>(warhead), 0.5f);`
    );
    checkTerms.push('massScale > 0.f');
  }

  return `#include <apogee/apogee.hpp>
#include <cmath>
#include <cstdint>

int main() {
    const apogee::Vec3 start{0.f, 8.4f, 0.f};
    const apogee::Vec3 target{${formatFloatLit(targetX, 1)}, ${formatFloatLit(targetY, 1)}, ${formatFloatLit(targetZ, 1)}};

${varLines.join('\n')}

    const float dur = apogee::duration(
        apogee::Type::${meta.name}, start, target, var);
    const apogee::Vec3 pos = apogee::position(
        apogee::Type::${meta.name}, start, target, /*t=*/0.5f, dur, var);
${extraLines.length ? '\n' + extraLines.join('\n') : ''}

    return (${checkTerms.join(' && ')}) ? 0 : 1;
}`;
}

export function buildCombinedCppSnippet(state, { Type, TYPE_META, WarheadKind, isAirDefense }) {
  const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
  const spd = Number.isFinite(state.configuredSpeed) ? state.configuredSpeed : 1.0;
  const acc = Number.isFinite(state.configuredAcceleration) ? state.configuredAcceleration : 1.0;
  const arc = Number.isFinite(state.arcScale) ? state.arcScale : 1.0;
  const pat = Math.max(0, Math.round(Number(state.arcPattern) || 0));
  const rangeM = Number.isFinite(state.range) ? state.range : 3500;
  const targetX = Number.isFinite(state.targetX) ? state.targetX : 0;
  const targetY = Number.isFinite(state.targetY) ? state.targetY : 0;
  const targetZ = Number.isFinite(state.targetZ) ? state.targetZ : rangeM;

  if (state.type === Type.Patriot || state.type === Type.Pantsir || isAirDefense(state.type)) {
    const threatY = Math.max(24, targetY);
    return `// Combined Apogee + Shockwave C++20 bridge (cmake -DAPOGEE_WITH_SHOCKWAVE=ON)
#include <apogee/shockwave_bridge.hpp>
#include <algorithm>
#include <cmath>

int main() {
    const apogee::Vec3 defensePos{0.f, 12.f, 0.f};
    const apogee::Vec3 threatStart{${formatFloatLit(targetX, 1)}, ${formatFloatLit(threatY, 1)}, ${formatFloatLit(targetZ, 1)}};

    apogee::FlightVariation threatVar{};
    const float threatDur = apogee::duration(
        apogee::Type::Kinzhal, threatStart, defensePos, threatVar);

    apogee::patriot::PatriotState sam{};
    sam.serial = 7u;
    sam.launch = defensePos;
    sam.target = threatStart;
    apogee::patriot::initializePatriot(sam, threatStart);
    sam.speedScale *= ${formatFloatLit(spd)};
    sam.accelerationScale *= ${formatFloatLit(acc)};

    constexpr float dt = apogee::patriot::kFixedStepSeconds;
    apogee::Vec3 threatVel{0.f, 0.f, -1200.f};
    for (float t = 0.25f; t < threatDur && sam.minTargetRange > apogee::patriot::kHitToKillRadius; t += dt) {
        const apogee::Vec3 p0 = apogee::position(
            apogee::Type::Kinzhal, threatStart, defensePos, std::max(0.f, (t - dt) / threatDur), threatDur, threatVar);
        const apogee::Vec3 p1 = apogee::position(
            apogee::Type::Kinzhal, threatStart, defensePos, std::min(1.f, t / threatDur), threatDur, threatVar);
        threatVel = (p1 - p0) * (1.f / dt);
        apogee::patriot::advancePatriot(
            sam, dt, apogee::Type::Kinzhal, threatStart, defensePos, t, threatDur, threatVar, 0.f);
    }

    // Hand off Patriot H2K intercept directly into Shockwave airburst & overpressure solver
    const auto airburst = apogee::bridge::makePatriotInterceptAirburst(sam, threatVel, 0.15f);
    const auto probe = apogee::bridge::evaluateImpactProbe(
        airburst, airburst.origin + apogee::Vec3{30.f, 0.f, 0.f}, 0.15f);

    return (airburst.surface == shockwave::SurfaceKind::Air && probe.incidentOverpressureKpa > 0.f) ? 0 : 1;
}`;
  }

  const whName = warheadEnumName(state.warhead, WarheadKind);
  const tier = Math.min(10, Math.max(1, Math.round(Number(state.nuclearTier) || 1)));
  const isLand = targetY > 2.5;
  const surfEnum = isLand ? 'shockwave::SurfaceKind::Land' : 'shockwave::SurfaceKind::Sea';

  const varLines = [
    `    apogee::FlightVariation var{};`,
    `    var.configuredSpeed = ${formatFloatLit(spd)};`,
    `    var.configuredAcceleration = ${formatFloatLit(acc)};`,
  ];
  if (state.type !== Type.Zircon) {
    varLines.push(`    var.arcScale = ${formatFloatLit(arc)};`);
  }
  if (state.type === Type.Kinzhal || state.type === Type.Kalibr) {
    varLines.push(`    var.arcPattern = ${pat}u;`);
  }
  if (state.warhead === WarheadKind.Cluster) {
    varLines.push(`    var.cluster = true;`);
  }

  const surfaceLines = isLand
    ? `    shockwave::land::LandCraterField craters{};
    const std::size_t craterSlot =
        apogee::bridge::applyLandCrater(det, craters, 3.14f);
    craters.advance(0.45f);
    const auto ground = shockwave::land::evaluateTerrainWithCraters(
        det.origin.x, det.origin.z, craters);`
    : state.warhead === WarheadKind.Nuclear
      ? `    shockwave::SeaImpactWaves seaWaves{};
    shockwave::SeaNuclearWave nucWave{};
    apogee::bridge::applySeaImpact(det, seaWaves, &nucWave);
    nucWave.Advance(1.8f);
    const auto crest = shockwave::EvaluateSeaNuclearWave(
        nucWave, det.origin.x + nucWave.Front(), det.origin.z);`
      : `    shockwave::SeaImpactWaves seaWaves{};
    apogee::bridge::applySeaImpact(det, seaWaves, nullptr);
    seaWaves.Advance(1.2f);
    const auto ripple =
        seaWaves.Evaluate(det.origin.x + 13.2f, det.origin.z);`;

  const checkExpr = isLand
    ? 'craterSlot < shockwave::land::LandCraterField::capacity &&\n        ground.height < 0.f && probe.diffractedOverpressureKpa > 0.f'
    : state.warhead === WarheadKind.Nuclear
      ? 'crest.height > 0.f && probe.seaWaveDiffraction.lagMeters > 0.f'
      : 'std::isfinite(ripple.height) &&\n        probe.diffractedOverpressureKpa > 0.f';

  return `// Combined Apogee + Shockwave C++20 (cmake -DAPOGEE_WITH_SHOCKWAVE=ON)
#include <apogee/shockwave_bridge.hpp>
#include <cmath>
#include <cstddef>

int main() {
    const apogee::Vec3 launch{0.f, 8.4f, 0.f};
    const apogee::Vec3 target{${formatFloatLit(targetX, 1)}, ${formatFloatLit(targetY, 1)}, ${formatFloatLit(targetZ, 1)}};

${varLines.join('\n')}

    // 1. Sample Apogee missile terminal kinematics & aerothermal state
    const auto terminal = apogee::bridge::sampleTerminalState(
        apogee::Type::${meta.name},
        apogee::warheads::WarheadKind::${whName},
        launch, target, ${surfEnum}, var, ${tier}u);

    // 2. Detonate inside Shockwave blast & 3D OBB diffraction solver
    const auto det = apogee::bridge::detonate(terminal, 1.25f);
${surfaceLines}

    const shockwave::ObstacleObb obstacle{
        det.origin.x + 65.f, 10.f, det.origin.z,
        0.f, 12.f, 18.f, 28.f, 1u, 0.42f};
    const auto probe = apogee::bridge::evaluateImpactProbe(
        det, {det.origin.x + 84.f, 2.f, det.origin.z}, 1.8f, &obstacle, 1u);

    return (${checkExpr}) ? 0 : 1;
}`;
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function createApogeeHud(api) {
  const {
    state,
    Type,
    TYPE_META,
    WarheadKind,
    isAirDefense,
    onSelectType,
    onSelectCamera,
    onReplay,
    onTogglePause,
    onClear,
    onToggleAim,
    onToggleAutoLoop,
    onSetTimeScale,
    onAdjustTimeScale,
    onResetCamera,
    onStepFrame,
    onToggleHudHide,
    onParamChange,
    onSelectWarhead,
    onSelectThreatMode,
    onToggleRadar,
    onSelectLightingMood,
    onSelectOpticsMode,
    onToggleAudio,
    getAudioEnabled,
    onExportObj,
    onReset,
    getTelemetrySnapshot,
    getModelSpecs,
    getCrossLinkStatus,
  } = api;

  const typeOrder =
    Array.isArray(api.TYPE_ORDER) && api.TYPE_ORDER.length
      ? api.TYPE_ORDER
      : TYPE_META.map((m) => m.id);

  // Cache DOM references
  const $ = (id) => document.getElementById(id);
  const viewportEl = $('viewport');
  const headerEl = document.querySelector('.floating-top-left');
  const pickerBtn = $('type-picker-btn');
  const pickerDot = $('type-picker-dot');
  const pickerName = $('type-picker-name');
  const typePortalMenu = $('type-portal-menu');
  const linksMenuBtn = $('links-menu-btn');
  const linksPortalMenu = $('links-portal-menu') || $('links-menu');
  const portalRoot = $('portal-root') || document.body;

  const camButtons = [...document.querySelectorAll('.cam-seg-group .seg-btn')];
  const btnReplay = $('btn-replay');
  const btnMobileCam = $('btn-mobile-cam');
  const mobileCamIcon = $('mobile-cam-icon');
  const mobileCamLabel = $('mobile-cam-label');
  const btnPause = $('btn-pause');
  const btnClear = $('btn-clear');
  const btnMobileAim = $('btn-mobile-aim');
  const btnMobileClear = $('btn-mobile-clear');
  const btnMobileCpp = $('btn-mobile-cpp');
  const mobileSheetBackdrop = $('mobile-sheet-backdrop');
  const btnParams = $('btn-params');
  const btnAudio = $('audio-toggle-btn');
  const btnObj = $('btn-obj');
  const btnMobileObj = $('btn-mobile-obj');
  const btnCpp = $('btn-cpp');
  const btnReset = $('btn-reset');
  const btnCollapse = $('btn-collapse');

  const inspectorEl = $('inspector');
  const flightControlsEl = $('flight-controls');
  const inspectControlsEl = $('inspect-controls');
  const airdefThreatGroupEl = $('airdef-threat-group');
  const warheadGroupEl = $('warhead-group');
  const nuclearTierRowEl = $('nuclear-tier-row');
  const rowArcEl = $('row-arc');
  const rowPatternEl = $('row-pattern');
  const whButtons = [...document.querySelectorAll('.wh-btn')];
  const threatButtons = [...document.querySelectorAll('.threat-btn')];
  const moodButtons = [...document.querySelectorAll('.mood-btn')];
  const opticsButtons = [...document.querySelectorAll('.optics-btn')];
  const ctrlRadar = $('ctrl-radar');
  const radarWidgetEl = $('tactical-radar-widget');
  const radarRangeEl = $('radar-range-readout');

  const ctrlRange = $('ctrl-range');
  const valRange = $('val-range');
  const ctrlTargetY = $('ctrl-targetY');
  const valTargetY = $('val-targetY');
  const ctrlArc = $('ctrl-arc');
  const valArc = $('val-arc');
  const ctrlPattern = $('ctrl-pattern');
  const valPattern = $('val-pattern');
  const ctrlSpeed = $('ctrl-speed');
  const valSpeed = $('val-speed');
  const ctrlAccel = $('ctrl-accel');
  const valAccel = $('val-accel');
  const ctrlSalvo = $('ctrl-salvo');
  const valSalvo = $('val-salvo');
  const ctrlDisp = $('ctrl-disp');
  const valDisp = $('val-disp');
  const ctrlMiss = $('ctrl-miss');
  const valMiss = $('val-miss');
  const ctrlTier = $('ctrl-tier');
  const valTier = $('val-tier');
  const ctrlQuickSpeed = $('ctrl-quick-speed');
  const valQuickSpeed = $('val-quick-speed');
  const ctrlMobileSpeed = $('ctrl-mobile-speed');
  const valMobileSpeed = $('val-mobile-speed');

  const ctrlIslands = $('ctrl-islands');
  const ctrlWireframe = $('ctrl-wireframe');
  const ctrlAutoRotate = $('ctrl-autorotate');
  const ctrlAutoLoop = $('ctrl-autoloop');

  const specTris = $('spec-tris');
  const specLen = $('spec-len');
  const specBody = $('spec-body');
  const specSpan = $('spec-span');

  const telemetryCard = $('telemetry-card');
  const hudPhaseDot = $('hud-phase-dot');
  const hudPhase = $('hud-phase');
  const hudTime = $('hud-time');
  const hudAlt = $('hud-alt');
  const hudSpeed = $('hud-speed');
  const chartAltCanvas = $('chart-alt');
  const chartSpdCanvas = $('chart-spd');
  const chartAltMax = $('chart-alt-max');
  const chartSpdMax = $('chart-spd-max');

  const mobileLiveHud = $('mobile-live-hud');
  const mobHudPhase = $('mob-hud-phase');
  const mobHudTime = $('mob-hud-time');
  const mobHudAlt = $('mob-hud-alt');
  const mobHudSpd = $('mob-hud-spd');

  const fireBar = $('fire-bar');
  const btnManual = $('btn-manual');
  const fireLabel = $('fire-label');
  const btnAutoLoop = $('btn-autoloop');
  const aimReadout = $('aim-readout');

  const cppBackdrop = $('cpp-modal-backdrop');
  const cppModalEl = cppBackdrop?.querySelector('.portal-modal') || null;
  const cppHeadCopyEl = cppBackdrop?.querySelector('.portal-head-copy') || null;
  const cppSubtitleEl = cppBackdrop?.querySelector('.modal-subtitle') || null;
  const cppPreEl = cppBackdrop?.querySelector('.portal-code') || null;
  const cppTitle = $('cpp-modal-title');
  const cppCode = $('cpp-modal-code');
  const btnCppCopy = $('btn-cpp-copy');
  const btnCppClose = $('btn-cpp-close');
  const copyToast = $('copy-toast');

  const isMobileViewport = () => window.matchMedia('(max-width: 900px)').matches;

  const cleanups = [];
  const listen = (el, evt, fn, opts) => {
    if (!el) return;
    el.addEventListener(evt, fn, opts);
    cleanups.push(() => el.removeEventListener(evt, fn, opts));
  };

  let toastTimer = null;
  let lastMobMetrics = { time: '0.0s', alt: '0 m', spd: '0 m/s' };
  let lastAimHover = null; // null | { rangeM, bearingDeg }
  let lastTelemetrySnap = null;
  let modalReturnFocusEl = null;
  let shortcutsReturnFocusEl = null;
  let activeCppTab = 'standalone';
  const createdNodes = [];

  // Inject zero-clutter Shockwave live bridge status badge + Combined C++20 tab strictly inside #cpp-modal-backdrop
  let cppBridgeStatusEl = $('cpp-bridge-status');
  if (cppHeadCopyEl && !cppBridgeStatusEl) {
    const metaRow = document.createElement('div');
    metaRow.className = 'modal-head-meta';
    if (cppSubtitleEl && cppSubtitleEl.parentElement === cppHeadCopyEl) {
      cppHeadCopyEl.insertBefore(metaRow, cppSubtitleEl);
      metaRow.appendChild(cppSubtitleEl);
    } else {
      cppHeadCopyEl.prepend(metaRow);
    }
    cppBridgeStatusEl = document.createElement('span');
    cppBridgeStatusEl.id = 'cpp-bridge-status';
    cppBridgeStatusEl.className = 'modal-bridge-badge';
    cppBridgeStatusEl.textContent = 'Offline fallback';
    metaRow.appendChild(cppBridgeStatusEl);
    createdNodes.push(cppBridgeStatusEl);
  }

  let cppTabsEl = $('cpp-modal-tabs');
  let tabCppStandalone = $('tab-cpp-standalone');
  let tabCppCombined = $('tab-cpp-combined');
  if (cppModalEl && cppPreEl && !cppTabsEl) {
    cppTabsEl = document.createElement('div');
    cppTabsEl.id = 'cpp-modal-tabs';
    cppTabsEl.className = 'cpp-modal-tabs seg-group';
    cppTabsEl.setAttribute('role', 'tablist');
    cppTabsEl.setAttribute('aria-label', 'C++20 snippet mode');

    tabCppStandalone = document.createElement('button');
    tabCppStandalone.id = 'tab-cpp-standalone';
    tabCppStandalone.type = 'button';
    tabCppStandalone.className = 'seg-btn active';
    tabCppStandalone.setAttribute('role', 'tab');
    tabCppStandalone.setAttribute('aria-selected', 'true');
    tabCppStandalone.dataset.cppTab = 'standalone';
    tabCppStandalone.textContent = 'Apogee C++20';

    tabCppCombined = document.createElement('button');
    tabCppCombined.id = 'tab-cpp-combined';
    tabCppCombined.type = 'button';
    tabCppCombined.className = 'seg-btn';
    tabCppCombined.setAttribute('role', 'tab');
    tabCppCombined.setAttribute('aria-selected', 'false');
    tabCppCombined.dataset.cppTab = 'combined';
    tabCppCombined.textContent = 'Combined C++20';

    cppTabsEl.appendChild(tabCppStandalone);
    cppTabsEl.appendChild(tabCppCombined);
    cppModalEl.insertBefore(cppTabsEl, cppPreEl);
    createdNodes.push(cppTabsEl);
  }

  // Sync control tooltips & slider granularity to zero-conflict keymap
  if (btnManual) btnManual.setAttribute('title', 'Toggle click targeting (T, or Shift+Click)');
  if (btnMobileAim) btnMobileAim.setAttribute('title', 'Aim strike (T)');
  if (btnReplay) btnReplay.setAttribute('title', 'Fire or replay salvo (F or R)');
  if (btnPause) btnPause.setAttribute('title', 'Pause or resume (Space)');
  if (btnClear) btnClear.setAttribute('title', 'Clear scene (C)');
  if (btnAutoLoop) btnAutoLoop.setAttribute('title', 'Toggle automatic salvo replay (L)');
  if (btnParams) btnParams.setAttribute('title', 'Parameters (P)');
  if (btnCpp) btnCpp.setAttribute('title', 'C++20 snippet (K)');
  if (linksMenuBtn) {
    linksMenuBtn.setAttribute('title', 'Links and shortcuts (?)');
    linksMenuBtn.setAttribute('aria-label', 'Links and keyboard shortcuts');
  }
  const speedPillEl = ctrlQuickSpeed?.closest('.speed-pill');
  if (speedPillEl) speedPillEl.setAttribute('title', 'Simulation time scale ([ or ])');
  if (ctrlQuickSpeed) ctrlQuickSpeed.step = '0.05';
  if (ctrlMobileSpeed) ctrlMobileSpeed.step = '0.05';

  // Inject subtle "Shortcuts (?)" item inside #links-portal-menu
  let btnShortcutsMenu = $('btn-shortcuts-menu');
  if (linksPortalMenu && !btnShortcutsMenu) {
    btnShortcutsMenu = document.createElement('button');
    btnShortcutsMenu.id = 'btn-shortcuts-menu';
    btnShortcutsMenu.type = 'button';
    btnShortcutsMenu.className = 'portal-menu-item portal-action-item';
    btnShortcutsMenu.setAttribute('role', 'menuitem');
    btnShortcutsMenu.setAttribute('aria-label', 'Keyboard shortcuts (?)');

    const mainSpan = document.createElement('span');
    mainSpan.className = 'portal-item-main';
    mainSpan.appendChild(
      createSvgIcon(
        [
          { tag: 'rect', x: 1.75, y: 3.5, width: 12.5, height: 9, rx: 1.75 },
          { d: 'M4.5 6.5H5.5M7.5 6.5H8.5M10.5 6.5H11.5M5.25 9.75H10.75', 'stroke-linecap': 'round' },
        ],
        1.35
      )
    );
    const labelSpan = document.createElement('span');
    labelSpan.textContent = 'Shortcuts';
    mainSpan.appendChild(labelSpan);

    const hintSpan = document.createElement('span');
    hintSpan.className = 'portal-item-role';
    hintSpan.textContent = '(?)';

    btnShortcutsMenu.appendChild(mainSpan);
    btnShortcutsMenu.appendChild(hintSpan);
    linksPortalMenu.appendChild(btnShortcutsMenu);
    createdNodes.push(btnShortcutsMenu);
  }

  // Build darkroom Keyboard Shortcuts Cheatsheet modal in #portal-root
  let shortcutsBackdrop = $('shortcuts-modal-backdrop');
  let shortcutsModalEl = shortcutsBackdrop?.querySelector('.shortcuts-modal') || null;
  let btnShortcutsClose = $('btn-shortcuts-close');
  if (portalRoot && !shortcutsBackdrop) {
    shortcutsBackdrop = document.createElement('div');
    shortcutsBackdrop.id = 'shortcuts-modal-backdrop';
    shortcutsBackdrop.className = 'portal-backdrop';
    shortcutsBackdrop.hidden = true;

    const modalEl = document.createElement('div');
    modalEl.className = 'portal-modal shortcuts-modal glass';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-labelledby', 'shortcuts-modal-title');
    modalEl.tabIndex = -1;
    shortcutsModalEl = modalEl;

    const headEl = document.createElement('div');
    headEl.className = 'portal-head';

    const copyEl = document.createElement('div');
    copyEl.className = 'portal-head-copy';
    const subEl = document.createElement('span');
    subEl.className = 'modal-subtitle';
    subEl.textContent = 'EN and RU layouts';
    const titleEl = document.createElement('h2');
    titleEl.id = 'shortcuts-modal-title';
    titleEl.textContent = 'Keyboard shortcuts';
    copyEl.appendChild(subEl);
    copyEl.appendChild(titleEl);

    const actionsEl = document.createElement('div');
    actionsEl.className = 'portal-actions';
    btnShortcutsClose = document.createElement('button');
    btnShortcutsClose.id = 'btn-shortcuts-close';
    btnShortcutsClose.className = 'icon-btn icon-only';
    btnShortcutsClose.type = 'button';
    btnShortcutsClose.setAttribute('aria-label', 'Close keyboard shortcuts');
    btnShortcutsClose.appendChild(
      createSvgIcon([{ d: 'M4.25 4.25L11.75 11.75M11.75 4.25L4.25 11.75', 'stroke-linecap': 'round' }], 1.5)
    );
    actionsEl.appendChild(btnShortcutsClose);

    headEl.appendChild(copyEl);
    headEl.appendChild(actionsEl);
    modalEl.appendChild(headEl);

    const gridEl = document.createElement('div');
    gridEl.className = 'shortcuts-grid';
    for (const colGroups of SHORTCUT_COLUMNS) {
      const colEl = document.createElement('div');
      colEl.className = 'shortcuts-col';
      for (const grp of colGroups) {
        const grpEl = document.createElement('section');
        grpEl.className = 'shortcuts-group';
        const grpLabel = document.createElement('div');
        grpLabel.className = 'group-label';
        grpLabel.textContent = grp.title;
        grpEl.appendChild(grpLabel);

        const listEl = document.createElement('ul');
        listEl.className = 'shortcuts-list';
        for (const row of grp.rows) {
          const li = document.createElement('li');
          li.className = 'shortcut-row';

          const descEl = document.createElement('span');
          descEl.className = 'shortcut-desc';
          descEl.textContent = row.desc;

          const keysWrap = document.createElement('span');
          keysWrap.className = 'shortcut-keys';
          for (const keyText of row.keys) {
            const kbd = document.createElement('kbd');
            kbd.className = 'kbd-key';
            kbd.textContent = keyText;
            keysWrap.appendChild(kbd);
          }

          li.appendChild(descEl);
          li.appendChild(keysWrap);
          listEl.appendChild(li);
        }
        grpEl.appendChild(listEl);
        colEl.appendChild(grpEl);
      }
      gridEl.appendChild(colEl);
    }

    modalEl.appendChild(gridEl);
    shortcutsBackdrop.appendChild(modalEl);
    portalRoot.appendChild(shortcutsBackdrop);
    createdNodes.push(shortcutsBackdrop);
  }

  function showToast(msg, durationMs = 2000) {
    if (!copyToast) return;
    copyToast.textContent = msg;
    copyToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      copyToast.hidden = true;
    }, durationMs);
  }

  function isHudHidden() {
    return document.body.classList.contains('hud-hidden');
  }

  function isModalOpen() {
    return Boolean(
      (cppBackdrop && !cppBackdrop.hidden) ||
        (shortcutsBackdrop && !shortcutsBackdrop.hidden)
    );
  }

  function syncCollapseLabel() {
    if (!btnCollapse) return;
    btnCollapse.textContent = isMobileViewport() ? 'Done' : 'Close';
  }

  function syncMobileBackdrop() {
    const mobile = isMobileViewport();
    const sheetOpen = mobile && Boolean(
      (inspectorEl && !inspectorEl.hidden) ||
      (typePortalMenu && !typePortalMenu.hidden)
    );
    if (mobileSheetBackdrop) mobileSheetBackdrop.hidden = !sheetOpen;
    document.body.classList.toggle('mobile-sheet-open', sheetOpen);
  }

  function bindSheetSwipeDismiss(sheetEl, onDismiss) {
    if (!sheetEl) return;
    let startY = 0;
    let tracking = false;
    listen(sheetEl, 'touchstart', (e) => {
      if (!isMobileViewport() || e.touches.length !== 1) return;
      if (sheetEl.scrollTop > 2) return;
      const target = e.target;
      if (target instanceof HTMLElement && target.tagName === 'INPUT') return;
      startY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });
    listen(sheetEl, 'touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      const touch = e.changedTouches[0];
      if (!touch) return;
      if (touch.clientY - startY > 56 && sheetEl.scrollTop <= 2) {
        onDismiss();
      }
    }, { passive: true });
  }

  function positionTypeMenu() {
    if (!typePortalMenu || !pickerBtn) return;
    const vh = window.innerHeight;
    if (isMobileViewport()) {
      // Mobile uses native iOS bottom sheet geometry owned cleanly by CSS
      typePortalMenu.style.insetInlineStart = '';
      typePortalMenu.style.insetInlineEnd = '';
      typePortalMenu.style.insetBlockStart = '';
      typePortalMenu.style.width = '';
      typePortalMenu.style.maxHeight = '';
      return;
    }
    const rect = pickerBtn.getBoundingClientRect();
    const vw = window.innerWidth;
    const menuW = Math.min(336, vw - 24);
    typePortalMenu.style.width = `${menuW}px`;
    const left = Math.max(12, Math.min(rect.left, vw - menuW - 12));
    const top = Math.round(rect.bottom + 8);
    typePortalMenu.style.insetInlineStart = `${Math.round(left)}px`;
    typePortalMenu.style.insetInlineEnd = '';
    typePortalMenu.style.insetBlockStart = `${top}px`;
    typePortalMenu.style.maxHeight = `${Math.max(160, vh - top - 12)}px`;
  }

  function positionLinksMenu() {
    if (!linksPortalMenu || !linksMenuBtn) return;
    if (isMobileViewport()) {
      linksPortalMenu.style.insetInlineStart = '';
      linksPortalMenu.style.insetInlineEnd = '';
      linksPortalMenu.style.insetBlockStart = '';
      linksPortalMenu.style.width = '';
      return;
    }
    const rect = linksMenuBtn.getBoundingClientRect();
    const vw = window.innerWidth;
    const menuW = Math.min(214, vw - 24);
    linksPortalMenu.style.width = `${menuW}px`;
    const left = Math.max(12, Math.min(rect.right - menuW, vw - menuW - 12));
    const top = Math.round(rect.bottom + 8);
    linksPortalMenu.style.insetInlineStart = `${Math.round(left)}px`;
    linksPortalMenu.style.insetInlineEnd = '';
    linksPortalMenu.style.insetBlockStart = `${top}px`;
  }

  function closeTypeMenu(restoreFocus = false) {
    if (!typePortalMenu || typePortalMenu.hidden) return;
    typePortalMenu.hidden = true;
    pickerBtn?.setAttribute('aria-expanded', 'false');
    syncMobileBackdrop();
    if (restoreFocus) pickerBtn?.focus();
  }

  function closeLinksMenu(restoreFocus = false) {
    if (!linksPortalMenu || linksPortalMenu.hidden) return;
    linksPortalMenu.hidden = true;
    linksMenuBtn?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) linksMenuBtn?.focus();
  }

  function setInspectorOpen(open, restoreFocus = false) {
    if (!inspectorEl) return;
    const wasOpen = !inspectorEl.hidden;
    inspectorEl.hidden = !open;
    syncMobileBackdrop();
    btnParams?.classList.toggle('active', open);
    btnParams?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && wasOpen && restoreFocus) btnParams?.focus();
  }

  function openShortcutsModal(returnFocusEl = null) {
    if (!shortcutsBackdrop) return;
    closeTypeMenu();
    closeLinksMenu();
    closeCppModal(false);
    if (isMobileViewport()) setInspectorOpen(false);
    shortcutsReturnFocusEl =
      returnFocusEl instanceof HTMLElement
        ? returnFocusEl
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : linksMenuBtn;
    shortcutsBackdrop.hidden = false;
    window.requestAnimationFrame(() => (shortcutsModalEl || btnShortcutsClose)?.focus());
  }

  function closeShortcutsModal(restoreFocus = true) {
    if (!shortcutsBackdrop || shortcutsBackdrop.hidden) return;
    shortcutsBackdrop.hidden = true;
    const target = restoreFocus ? shortcutsReturnFocusEl || linksMenuBtn : null;
    shortcutsReturnFocusEl = null;
    target?.focus();
  }

  function syncCrossLinkBadge() {
    if (!cppBridgeStatusEl) return;
    const status = typeof getCrossLinkStatus === 'function' ? getCrossLinkStatus() : null;
    if (status && status.linked) {
      const ver = status.bridgeVersion ? `v${status.bridgeVersion}` : 'v23.0';
      cppBridgeStatusEl.textContent = `Live bridge: Shockwave ${ver}`;
      cppBridgeStatusEl.classList.add('live');
    } else {
      cppBridgeStatusEl.textContent = 'Offline fallback';
      cppBridgeStatusEl.classList.remove('live');
    }
  }

  function renderCppModalContent() {
    if (!cppTitle || !cppCode) return;
    syncCrossLinkBadge();
    const isCombined = activeCppTab === 'combined';
    if (tabCppStandalone) {
      tabCppStandalone.classList.toggle('active', !isCombined);
      tabCppStandalone.setAttribute('aria-selected', !isCombined ? 'true' : 'false');
    }
    if (tabCppCombined) {
      tabCppCombined.classList.toggle('active', isCombined);
      tabCppCombined.setAttribute('aria-selected', isCombined ? 'true' : 'false');
    }
    const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
    if (isCombined) {
      cppTitle.textContent = `${meta.name} + Shockwave bridge`;
      cppCode.textContent = buildCombinedCppSnippet(state, { Type, TYPE_META, WarheadKind, isAirDefense });
    } else {
      if (state.type === Type.Patriot) {
        cppTitle.textContent = 'Patriot PAC-3 guidance';
      } else if (state.type === Type.Pantsir) {
        cppTitle.textContent = 'Pantsir point-defense guidance';
      } else {
        cppTitle.textContent = `${meta.name} trajectory`;
      }
      cppCode.textContent = buildApogeeCppSnippet(state, { Type, TYPE_META, WarheadKind, isAirDefense });
    }
  }

  function setCppTab(tabId) {
    activeCppTab = tabId === 'combined' ? 'combined' : 'standalone';
    renderCppModalContent();
  }

  function openCppModal(initialTab = null) {
    if (!cppBackdrop || !cppTitle || !cppCode) return;
    closeTypeMenu();
    closeLinksMenu();
    closeShortcutsModal(false);
    if (isMobileViewport()) setInspectorOpen(false);
    modalReturnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : btnCpp;

    if (initialTab === 'standalone' || initialTab === 'combined') {
      activeCppTab = initialTab;
    }
    renderCppModalContent();
    cppBackdrop.hidden = false;
    window.requestAnimationFrame(() => btnCppCopy?.focus());
  }

  function closeCppModal(restoreFocus = true) {
    if (!cppBackdrop || cppBackdrop.hidden) return;
    cppBackdrop.hidden = true;
    const target = restoreFocus ? modalReturnFocusEl || btnCpp : null;
    modalReturnFocusEl = null;
    target?.focus();
  }

  function toggleHudHidden(force) {
    const wasHidden = isHudHidden();
    const wantHidden = typeof force === 'boolean' ? force : !wasHidden;
    if (wantHidden === wasHidden) return;
    if (wantHidden) {
      closeShortcutsModal(false);
      closeCppModal(false);
      closeTypeMenu(false);
      closeLinksMenu(false);
    }
    if (typeof onToggleHudHide === 'function') {
      onToggleHudHide(wantHidden);
      if (isHudHidden() !== wantHidden) {
        document.body.classList.toggle('hud-hidden', wantHidden);
      }
    } else {
      document.body.classList.toggle('hud-hidden', wantHidden);
    }
    if (wantHidden) {
      showToast('HUD hidden — press H or Esc to restore', 2400);
    } else {
      showToast('HUD restored', 1500);
    }
  }

  function stepTimeScale(deltaDir) {
    if (typeof onAdjustTimeScale === 'function') {
      onAdjustTimeScale(deltaDir);
    } else {
      const cur = Number.isFinite(state.timeScale) ? state.timeScale : 1.0;
      let nearestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < TIME_SCALE_STEPS.length; i++) {
        const d = Math.abs(TIME_SCALE_STEPS[i] - cur);
        if (d < bestDist) {
          bestDist = d;
          nearestIdx = i;
        }
      }
      const nextIdx = Math.min(TIME_SCALE_STEPS.length - 1, Math.max(0, nearestIdx + deltaDir));
      onSetTimeScale?.(TIME_SCALE_STEPS[nextIdx]);
    }
    syncUI();
    showToast(`Time scale ${formatTimeScale(state.timeScale)}`, 1400);
  }

  function closeAllOverlays() {
    closeShortcutsModal(false);
    closeCppModal(false);
    closeTypeMenu(false);
    closeLinksMenu(false);
    setInspectorOpen(false, false);
  }

  function renderMobileMetrics() {
    if (!mobHudTime || !mobHudAlt || !mobHudSpd) return;
    if (state.manualAim) {
      mobHudTime.textContent = 'Tap target';
      mobHudAlt.textContent = '';
      mobHudSpd.textContent = '';
    } else {
      mobHudTime.textContent = lastMobMetrics.time;
      mobHudAlt.textContent = lastMobMetrics.alt;
      mobHudSpd.textContent = lastMobMetrics.spd;
    }
  }

  function renderAimReadout() {
    if (!aimReadout) return;
    if (lastAimHover) {
      const rangeStr = `${Math.round(lastAimHover.rangeM)} m`;
      const bearingVal = ((Math.round(lastAimHover.bearingDeg) % 360) + 360) % 360;
      const bearingStr = `${String(bearingVal).padStart(3, '0')}°`;
      aimReadout.innerHTML = `<span id="aim-range">${rangeStr}</span> <span id="aim-bearing">${bearingStr}</span>`;
      return;
    }
    aimReadout.textContent = state.manualAim ? 'Click target' : 'Shift+Click';
  }

  function setAimHover(rangeM, bearingDeg) {
    if (
      rangeM == null ||
      bearingDeg == null ||
      !Number.isFinite(rangeM) ||
      !Number.isFinite(bearingDeg)
    ) {
      lastAimHover = null;
    } else {
      lastAimHover = { rangeM, bearingDeg };
    }
    renderAimReadout();
  }

  function renderTypeButtons() {
    const current = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
    if (pickerDot && current) pickerDot.style.backgroundColor = current.color;
    if (pickerName && current) pickerName.textContent = current.name;

    if (!typePortalMenu) return;
    typePortalMenu.innerHTML = '';

    const grabHandle = document.createElement('div');
    grabHandle.className = 'sheet-grab-handle mobile-only';
    grabHandle.setAttribute('aria-hidden', 'true');
    grabHandle.innerHTML = '<span></span>';
    typePortalMenu.appendChild(grabHandle);

    const sheetHead = document.createElement('div');
    sheetHead.className = 'sheet-head mobile-only';
    const sheetTitle = document.createElement('span');
    sheetTitle.className = 'sheet-title';
    sheetTitle.textContent = 'Missile system';
    const sheetDone = document.createElement('button');
    sheetDone.type = 'button';
    sheetDone.className = 'text-btn muted-btn';
    sheetDone.textContent = 'Done';
    sheetDone.addEventListener('click', () => closeTypeMenu(true));
    sheetHead.appendChild(sheetTitle);
    sheetHead.appendChild(sheetDone);
    typePortalMenu.appendChild(sheetHead);

    const groups = [
      { label: 'Strike Missiles', items: TYPE_META.filter((m) => !isAirDefense(m.id)) },
      { label: 'Air Defense', items: TYPE_META.filter((m) => isAirDefense(m.id)) },
    ];
    for (const group of groups) {
      const grpEl = document.createElement('div');
      grpEl.className = 'portal-menu-group';
      const lblEl = document.createElement('div');
      lblEl.className = 'portal-menu-label';
      lblEl.textContent = group.label;
      grpEl.appendChild(lblEl);

      for (const m of group.items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.dataset.type = String(m.id);
        const active = m.id === state.type;
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.className = active ? 'portal-menu-item active' : 'portal-menu-item';

        const mainSpan = document.createElement('span');
        mainSpan.className = 'portal-item-main';
        const dotSpan = document.createElement('span');
        dotSpan.className = 'dot';
        dotSpan.setAttribute('aria-hidden', 'true');
        dotSpan.style.backgroundColor = m.color;
        mainSpan.appendChild(dotSpan);
        mainSpan.appendChild(document.createTextNode(m.name));

        const roleSpan = document.createElement('span');
        roleSpan.className = 'portal-item-role';
        roleSpan.textContent = sanitizeRoleLabel(m.role);

        btn.appendChild(mainSpan);
        btn.appendChild(roleSpan);
        btn.addEventListener('click', () => {
          closeTypeMenu(true);
          onSelectType?.(m.id);
          renderTypeButtons();
          syncUI();
        });
        grpEl.appendChild(btn);
      }
      typePortalMenu.appendChild(grpEl);
    }
  }

  function syncCameraButtons() {
    const camMode = state.camMode || 'overview';
    for (const btn of camButtons) {
      const cam = btn.dataset.cam;
      const isActive = cam === camMode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (isActive) {
        // Active button displays its visible text label: omit redundant title tooltip
        btn.removeAttribute('title');
      } else {
        const label = CAM_LABELS[cam] || cam;
        btn.setAttribute('title', `${label} camera (V)`);
      }
    }
    if (btnMobileCam) {
      const activeCam = CAM_ORDER.includes(camMode) ? camMode : 'overview';
      const shortLabel = CAM_SHORT_LABELS[activeCam] || 'Overview';
      if (mobileCamIcon) mobileCamIcon.innerHTML = CAM_ICON_SVGS[activeCam] || CAM_ICON_SVGS.overview;
      if (mobileCamLabel) mobileCamLabel.textContent = shortLabel;
      btnMobileCam.setAttribute('aria-label', `Camera view: ${shortLabel}. Tap to switch`);
    }
  }

  function syncModelSpecs() {
    const specs = getModelSpecs?.();
    if (!specs) return;
    const tris = specs.tris ?? specs.triCount;
    const len = specs.length ?? specs.lengthU;
    const body = specs.bodyRadius ?? specs.bodyRadiusU;
    const span = specs.outerRadius ?? specs.finSpan ?? specs.finSpanU;
    if (specTris && tris != null) specTris.textContent = `${Math.round(tris)}`;
    if (specLen && len != null) specLen.textContent = `${Number(len).toFixed(1)} u`;
    if (specBody && body != null) specBody.textContent = `${Number(body).toFixed(2)} u`;
    if (specSpan && span != null) specSpan.textContent = `${Number(span).toFixed(2)} u`;
  }

  function syncAudioButton() {
    if (!btnAudio) return;
    const on = Boolean(typeof getAudioEnabled === 'function' ? getAudioEnabled() : state.audioEnabled);
    btnAudio.dataset.soundOn = on ? 'true' : 'false';
    btnAudio.setAttribute('aria-pressed', on ? 'true' : 'false');
    btnAudio.setAttribute('aria-label', on ? 'Mute sound' : 'Enable sound');
    btnAudio.setAttribute('title', on ? 'Mute sound (M)' : 'Enable sound (M)');
    btnAudio.classList.toggle('active', on);
  }

  function syncUI() {
    const camMode = state.camMode || 'overview';
    const inspect = camMode === 'inspect';
    const airDef = Boolean(isAirDefense(state.type));
    const hasPattern = state.type === Type.Kinzhal || state.type === Type.Kalibr;
    const autoLoop = state.autoLoop !== false;

    const current = TYPE_META.find((m) => m.id === state.type);
    if (current) {
      if (pickerDot) pickerDot.style.backgroundColor = current.color;
      if (pickerName) pickerName.textContent = current.name;
    }

    syncCameraButtons();
    syncAudioButton();

    // Context-aware visibility: zero placebo controls!
    if (flightControlsEl) flightControlsEl.hidden = inspect;
    if (inspectControlsEl) inspectControlsEl.hidden = !inspect;
    if (telemetryCard) telemetryCard.hidden = inspect;
    if (fireBar) fireBar.hidden = inspect;
    if (btnMobileAim) btnMobileAim.hidden = inspect;
    if (btnMobileClear) btnMobileClear.hidden = inspect;
    if (mobileLiveHud) mobileLiveHud.hidden = inspect;

    if (rowArcEl) rowArcEl.hidden = airDef || state.type === Type.Zircon;
    if (rowPatternEl) rowPatternEl.hidden = !hasPattern;
    if (airdefThreatGroupEl) airdefThreatGroupEl.hidden = !airDef;
    if (warheadGroupEl) warheadGroupEl.hidden = airDef;
    if (nuclearTierRowEl) nuclearTierRowEl.hidden = airDef || state.warhead !== WarheadKind.Nuclear;

    const radarAllowed = window.innerWidth >= 900;
    const radarShown = !inspect && airDef && radarAllowed && state.radarVisible !== false;
    if (radarWidgetEl) radarWidgetEl.hidden = !radarShown;
    if (ctrlRadar) ctrlRadar.checked = radarAllowed && state.radarVisible !== false;
    if (radarRangeEl) {
      const maxKm = (Math.max(4500, (Number(state.range) || 3500) + 900) / 1000).toFixed(1);
      radarRangeEl.textContent = `${maxKm} km`;
    }

    const activeThreat = state.threatMode || 'kinzhal';
    for (const btn of threatButtons) {
      const active = btn.dataset.threat === activeThreat;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const activeMood = state.lightingMood || 'day';
    for (const btn of moodButtons) {
      const active = btn.dataset.mood === activeMood;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const activeOptics = state.opticsMode || 'optical';
    for (const btn of opticsButtons) {
      const active = btn.dataset.optics === activeOptics;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    // Sliders
    if (ctrlRange && Number.isFinite(state.range)) ctrlRange.value = String(Math.round(state.range));
    if (valRange && Number.isFinite(state.range)) valRange.textContent = `${Math.round(state.range)} m`;

    if (ctrlTargetY && Number.isFinite(state.targetY)) ctrlTargetY.value = String(Math.round(state.targetY));
    if (valTargetY && Number.isFinite(state.targetY)) valTargetY.textContent = `${Math.round(state.targetY)} m`;

    if (ctrlArc && Number.isFinite(state.arcScale)) ctrlArc.value = String(state.arcScale);
    if (valArc && Number.isFinite(state.arcScale)) valArc.textContent = `${state.arcScale.toFixed(2)}×`;

    if (ctrlPattern && Number.isFinite(state.arcPattern)) ctrlPattern.value = String(Math.round(state.arcPattern));
    if (valPattern) valPattern.textContent = formatPatternLabel(state.type, state.arcPattern, Type);

    if (ctrlSpeed && Number.isFinite(state.configuredSpeed)) ctrlSpeed.value = String(state.configuredSpeed);
    if (valSpeed && Number.isFinite(state.configuredSpeed)) valSpeed.textContent = `${state.configuredSpeed.toFixed(2)}×`;

    if (ctrlAccel && Number.isFinite(state.configuredAcceleration)) ctrlAccel.value = String(state.configuredAcceleration);
    if (valAccel && Number.isFinite(state.configuredAcceleration)) valAccel.textContent = `${state.configuredAcceleration.toFixed(2)}×`;

    if (ctrlSalvo && Number.isFinite(state.salvoCount)) ctrlSalvo.value = String(Math.round(state.salvoCount));
    if (valSalvo && Number.isFinite(state.salvoCount)) valSalvo.textContent = `${Math.round(state.salvoCount)}`;

    if (ctrlDisp && Number.isFinite(state.dispersion)) ctrlDisp.value = String(Math.round(state.dispersion));
    if (valDisp && Number.isFinite(state.dispersion)) valDisp.textContent = `${Math.round(state.dispersion)} m`;

    if (ctrlMiss && Number.isFinite(state.missChance)) ctrlMiss.value = String(Math.round(state.missChance));
    if (valMiss && Number.isFinite(state.missChance)) valMiss.textContent = `${Math.round(state.missChance)}%`;

    if (ctrlTier && Number.isFinite(state.nuclearTier)) ctrlTier.value = String(Math.round(state.nuclearTier));
    if (valTier && Number.isFinite(state.nuclearTier)) valTier.textContent = `${Math.round(state.nuclearTier)}×`;

    const timeScale = Number.isFinite(state.timeScale) ? state.timeScale : 1.0;
    const speedStr = formatTimeScale(timeScale);
    if (ctrlQuickSpeed) ctrlQuickSpeed.value = String(timeScale);
    if (valQuickSpeed) valQuickSpeed.textContent = speedStr;
    if (ctrlMobileSpeed) ctrlMobileSpeed.value = String(timeScale);
    if (valMobileSpeed) valMobileSpeed.textContent = speedStr;

    // Toggles & pills
    if (ctrlIslands) ctrlIslands.checked = state.showIslands !== false;
    if (ctrlWireframe) ctrlWireframe.checked = Boolean(state.wireframe);
    if (ctrlAutoRotate) ctrlAutoRotate.checked = state.autoRotate !== false;
    if (ctrlAutoLoop) ctrlAutoLoop.checked = autoLoop;

    for (const btn of whButtons) {
      const active = parseInt(btn.dataset.wh, 10) === state.warhead;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (btnPause) {
      const paused = Boolean(state.paused);
      btnPause.dataset.paused = paused ? 'true' : 'false';
      btnPause.setAttribute('aria-pressed', paused ? 'true' : 'false');
      btnPause.setAttribute('aria-label', paused ? 'Resume simulation' : 'Pause simulation');
    }

    if (btnAutoLoop) {
      btnAutoLoop.classList.toggle('active', autoLoop);
      btnAutoLoop.setAttribute('aria-pressed', autoLoop ? 'true' : 'false');
    }

    const aiming = Boolean(state.manualAim);
    if (btnManual) {
      btnManual.classList.toggle('active', aiming);
      btnManual.setAttribute('aria-pressed', aiming ? 'true' : 'false');
    }
    if (btnMobileAim) {
      btnMobileAim.classList.toggle('active', aiming);
      btnMobileAim.setAttribute('aria-pressed', aiming ? 'true' : 'false');
    }
    if (fireLabel) fireLabel.textContent = aiming ? 'Aiming' : 'Aim';
    viewportEl?.classList.toggle('aiming', aiming);
    if (!aiming) lastAimHover = null;
    renderAimReadout();
    renderMobileMetrics();

    syncMobileBackdrop();

    syncModelSpecs();
  }

  function drawSparkline(canvas, values, color, progress, eventMarkers) {
    if (!canvas) return;
    const cssW = Math.max(120, Math.round(canvas.clientWidth || 184));
    const cssH = 44;
    const ctx = sizeRetinaCanvas(canvas, cssW, cssH);
    if (!ctx) return;

    ctx.clearRect(0, 0, cssW, cssH);
    const padY = 5;
    const plotH = cssH - padY * 2;
    const baseY = cssH - padY;

    // Subtle zero datum baseline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, baseY + 0.5);
    ctx.lineTo(cssW, baseY + 0.5);
    ctx.stroke();

    if (!Array.isArray(values) || values.length < 2) return;

    let maxV = 1e-3;
    for (let i = 0; i < values.length; ++i) {
      const v = values[i];
      if (Number.isFinite(v) && v > maxV) maxV = v;
    }

    // Subtle vertical event ticks (Kalibr ignition, Oreshnik Stage-1 sep, Patriot intercept)
    if (Array.isArray(eventMarkers) && eventMarkers.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      for (const mk of eventMarkers) {
        const p = typeof mk === 'number' ? mk : mk?.progress;
        if (!Number.isFinite(p) || p <= 0.02 || p >= 0.98) continue;
        const mx = Math.round(p * cssW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(mx, padY);
        ctx.lineTo(mx, baseY);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Curve path
    const n = values.length - 1;
    ctx.beginPath();
    for (let i = 0; i <= n; ++i) {
      const v = Number.isFinite(values[i]) ? Math.max(0, values[i]) : 0;
      const x = (i / n) * cssW;
      const y = baseY - (v / maxV) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    // Soft area gradient under curve
    ctx.save();
    ctx.lineTo(cssW, baseY);
    ctx.lineTo(0, baseY);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padY, 0, baseY);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // Linearly interpolated playhead dot (zero stair-stepping in 0.1x slow-mo)
    const clampedP = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
    const fIdx = clampedP * n;
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(n, i0 + 1);
    const frac = fIdx - i0;
    const v0 = Number.isFinite(values[i0]) ? Math.max(0, values[i0]) : 0;
    const v1 = Number.isFinite(values[i1]) ? Math.max(0, values[i1]) : 0;
    const interpV = v0 + (v1 - v0) * frac;
    const px = clampedP * cssW;
    const py = baseY - (interpV / maxV) * plotH;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.beginPath();
    ctx.arc(px, py, 4.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  function updateTelemetry(inputSnap) {
    const snap = inputSnap || getTelemetrySnapshot?.();
    if (!snap) return;
    lastTelemetrySnap = snap;

    const cleared = Boolean(snap.cleared);
    const phase = formatPhaseLabel(cleared ? 'Standby' : snap.phase || 'Cruise');
    const dur = Math.max(0, Number(snap.duration) || 0);
    const elapsed = cleared ? 0 : Math.min(dur || Infinity, Math.max(0, Number(snap.elapsed) || 0));
    const altM = cleared ? 0 : Math.max(0, Number(snap.altitudeM) || 0);
    const speedMps = cleared ? 0 : Math.max(0, Number(snap.speedMps) || 0);
    const mach = Number.isFinite(snap.mach) ? snap.mach : speedMps / isaSpeedOfSound(altM);

    if (hudPhase) hudPhase.textContent = phase;
    if (hudPhaseDot) {
      const meta = TYPE_META.find((m) => m.id === state.type);
      const lowerPhase = phase.toLowerCase();
      let dotColor = meta ? meta.color : '#38bdf8';
      if (cleared || lowerPhase === 'standby') dotColor = '#666666';
      else if (lowerPhase.includes('impact') || lowerPhase.includes('reentry') || lowerPhase.includes('mirv')) dotColor = '#f97316';
      else if (lowerPhase.includes('h2k') || lowerPhase.includes('intercept') || lowerPhase.includes('ciws')) dotColor = '#22d3ee';
      hudPhaseDot.style.backgroundColor = dotColor;
    }
    if (hudTime) {
      hudTime.innerHTML = `${elapsed.toFixed(2)} <span class="telem-time-total">/ ${dur.toFixed(2)} s</span>`;
    }
    if (hudAlt) {
      hudAlt.textContent = altM >= 100
        ? `${Math.round(altM).toLocaleString('en-US')} m`
        : `${altM.toFixed(1)} m`;
    }
    if (hudSpeed) {
      const spdStr = Math.round(speedMps).toLocaleString('en-US');
      if (speedMps >= 15) {
        hudSpeed.innerHTML = `${spdStr} m/s <span class="telem-mach">M ${mach.toFixed(1)}</span>`;
      } else {
        hudSpeed.textContent = `${spdStr} m/s`;
      }
    }

    if (mobHudPhase) mobHudPhase.textContent = phase;
    lastMobMetrics = {
      time: `${elapsed.toFixed(1)}s`,
      alt: `${Math.round(altM)} m`,
      spd: `${Math.round(speedMps)} m/s`,
    };
    renderMobileMetrics();

    const altSeries = snap.altSeries || state.chartAltData || [];
    const spdSeries = snap.spdSeries || state.chartSpdData || [];
    const altPeak = Number.isFinite(snap.altMax)
      ? snap.altMax
      : altSeries.length
        ? Math.max(0, ...altSeries)
        : 0;
    const spdPeak = Number.isFinite(snap.spdMax)
      ? snap.spdMax
      : spdSeries.length
        ? Math.max(0, ...spdSeries)
        : 0;

    if (chartAltMax) chartAltMax.textContent = `↑ ${Math.round(altPeak).toLocaleString('en-US')} m`;
    if (chartSpdMax) chartSpdMax.textContent = `↑ ${Math.round(spdPeak).toLocaleString('en-US')}`;

    const progress = Number.isFinite(snap.progress)
      ? snap.progress
      : dur > 1e-4
        ? elapsed / dur
        : 0;
    const markers = snap.eventMarkers || [];
    drawSparkline(chartAltCanvas, altSeries, '#f2f2f2', cleared ? 0 : progress, markers);
    drawSparkline(chartSpdCanvas, spdSeries, '#a3a3a3', cleared ? 0 : progress, markers);
  }

  // --- Popover & Modal Triggers ---
  listen(pickerBtn, 'click', (e) => {
    e.stopPropagation();
    const willOpen = typePortalMenu.hidden;
    if (willOpen) {
      closeLinksMenu();
      if (isMobileViewport()) setInspectorOpen(false);
      positionTypeMenu();
      typePortalMenu.hidden = false;
      pickerBtn.setAttribute('aria-expanded', 'true');
      syncMobileBackdrop();
      const activeItem = typePortalMenu.querySelector('.portal-menu-item.active') || typePortalMenu.querySelector('.portal-menu-item');
      activeItem?.focus();
    } else {
      closeTypeMenu(true);
    }
  });

  listen(linksMenuBtn, 'click', (e) => {
    e.stopPropagation();
    const willOpen = linksPortalMenu.hidden;
    if (willOpen) {
      closeTypeMenu();
      if (isMobileViewport()) setInspectorOpen(false);
      positionLinksMenu();
      linksPortalMenu.hidden = false;
      linksMenuBtn.setAttribute('aria-expanded', 'true');
      linksPortalMenu.querySelector('.portal-menu-item')?.focus();
    } else {
      closeLinksMenu(true);
    }
  });

  if (linksPortalMenu) {
    linksPortalMenu.querySelectorAll('a').forEach((link) => {
      listen(link, 'click', () => {
        window.setTimeout(() => closeLinksMenu(false), 0);
      });
    });
  }

  // Arrow-key / Home / End navigation inside popovers
  function bindPopoverMenuKeys(menuEl, closeFn) {
    listen(menuEl, 'keydown', (e) => {
      if (menuEl.hidden) return;
      const items = [...menuEl.querySelectorAll('button.portal-menu-item, a.portal-menu-item')];
      if (!items.length) return;
      const curIdx = items.indexOf(document.activeElement);
      if (e.code === 'ArrowDown' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        items[(curIdx + 1 + items.length) % items.length].focus();
      } else if (e.code === 'ArrowUp' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        items[(curIdx - 1 + items.length) % items.length].focus();
      } else if (e.code === 'Home' || e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        items[0].focus();
      } else if (e.code === 'End' || e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        items[items.length - 1].focus();
      } else if (e.code === 'Tab' || e.key === 'Tab') {
        closeFn(false);
      }
    });
  }
  bindPopoverMenuKeys(typePortalMenu, closeTypeMenu);
  bindPopoverMenuKeys(linksPortalMenu, closeLinksMenu);

  listen(btnShortcutsMenu, 'click', () => {
    closeLinksMenu(false);
    openShortcutsModal(linksMenuBtn);
  });

  listen(btnShortcutsClose, 'click', () => closeShortcutsModal(true));
  listen(shortcutsBackdrop, 'click', (e) => {
    if (e.target === shortcutsBackdrop) closeShortcutsModal(true);
  });

  // Focus trap inside open Keyboard Shortcuts modal
  listen(shortcutsBackdrop, 'keydown', (e) => {
    if (!shortcutsBackdrop || shortcutsBackdrop.hidden || e.key !== 'Tab') return;
    const focusables = [...shortcutsBackdrop.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')].filter(
      (el) => !el.hidden && !el.disabled
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  listen(document, 'pointerdown', (e) => {
    if (typePortalMenu && !typePortalMenu.hidden && !typePortalMenu.contains(e.target) && !pickerBtn?.contains(e.target)) {
      closeTypeMenu(false);
    }
    if (linksPortalMenu && !linksPortalMenu.hidden && !linksPortalMenu.contains(e.target) && !linksMenuBtn?.contains(e.target)) {
      closeLinksMenu(false);
    }
  });

  // --- Camera & Action Buttons ---
  for (const btn of camButtons) {
    listen(btn, 'click', () => {
      const mode = btn.dataset.cam;
      if (!mode) return;
      onSelectCamera?.(mode);
      if (!isMobileViewport() && inspectorEl) {
        setInspectorOpen(mode === 'inspect');
      }
      syncUI();
    });
  }

  listen(btnReplay, 'click', () => {
    onReplay?.();
    syncUI();
  });

  listen(btnMobileCam, 'click', () => {
    const idx = CAM_ORDER.indexOf(state.camMode || 'overview');
    const nextCam = CAM_ORDER[(idx + 1) % CAM_ORDER.length];
    onSelectCamera?.(nextCam);
    syncUI();
  });

  listen(btnPause, 'click', () => {
    onTogglePause?.();
    syncUI();
  });

  listen(btnClear, 'click', () => {
    onClear?.();
    syncUI();
  });

  listen(btnMobileClear, 'click', () => {
    setInspectorOpen(false);
    onClear?.();
    syncUI();
  });

  listen(btnMobileCpp, 'click', () => {
    setInspectorOpen(false);
    openCppModal();
  });

  listen(mobileSheetBackdrop, 'click', () => {
    closeTypeMenu(false);
    setInspectorOpen(false, false);
  });

  bindSheetSwipeDismiss(inspectorEl, () => setInspectorOpen(false, false));
  bindSheetSwipeDismiss(typePortalMenu, () => closeTypeMenu(false));

  listen(btnManual, 'click', () => {
    onToggleAim?.();
    syncUI();
  });

  listen(btnMobileAim, 'click', () => {
    setInspectorOpen(false);
    onToggleAim?.();
    syncUI();
  });

  listen(btnAutoLoop, 'click', () => {
    onToggleAutoLoop?.();
    syncUI();
  });

  listen(ctrlAutoLoop, 'change', (e) => {
    onToggleAutoLoop?.(Boolean(e.target.checked));
    syncUI();
  });

  listen(btnAudio, 'click', () => {
    onToggleAudio?.();
    syncAudioButton();
  });

  listen(btnParams, 'click', (e) => {
    e.stopPropagation();
    closeTypeMenu();
    closeLinksMenu();
    setInspectorOpen(inspectorEl.hidden);
  });

  listen(btnCollapse, 'click', () => {
    setInspectorOpen(false, true);
  });

  listen(btnReset, 'click', () => {
    onReset?.();
    renderTypeButtons();
    syncUI();
  });

  listen(btnObj, 'click', () => onExportObj?.());
  listen(btnMobileObj, 'click', () => onExportObj?.());

  listen(btnCpp, 'click', () => openCppModal());
  listen(tabCppStandalone, 'click', () => setCppTab('standalone'));
  listen(tabCppCombined, 'click', () => setCppTab('combined'));
  listen(cppTabsEl, 'keydown', (e) => {
    if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
      e.preventDefault();
      const next = activeCppTab === 'standalone' ? 'combined' : 'standalone';
      setCppTab(next);
      (next === 'combined' ? tabCppCombined : tabCppStandalone)?.focus();
    }
  });
  listen(btnCppClose, 'click', () => closeCppModal(true));
  listen(cppBackdrop, 'click', (e) => {
    if (e.target === cppBackdrop) closeCppModal(true);
  });
  listen(btnCppCopy, 'click', async () => {
    const ok = await copyTextToClipboard(cppCode?.textContent || '');
    const msg = activeCppTab === 'combined' ? 'Copied Combined C++20 snippet' : 'Copied C++20 snippet';
    showToast(ok ? msg : 'Select code to copy');
  });

  // Focus trap inside open C++20 modal
  listen(cppBackdrop, 'keydown', (e) => {
    if (cppBackdrop.hidden || e.key !== 'Tab') return;
    const focusables = [...cppBackdrop.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')].filter(
      (el) => !el.hidden && !el.disabled
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // --- Parameter Sliders & Toggles ---
  const bindNumericSlider = (inputEl, key, parseFn = parseFloat) => {
    listen(inputEl, 'input', (e) => {
      const val = parseFn(e.target.value);
      if (!Number.isFinite(val)) return;
      onParamChange?.(key, val);
      syncUI();
    });
  };

  bindNumericSlider(ctrlRange, 'range', parseFloat);
  bindNumericSlider(ctrlTargetY, 'targetY', parseFloat);
  bindNumericSlider(ctrlArc, 'arcScale', parseFloat);
  bindNumericSlider(ctrlPattern, 'arcPattern', (v) => Math.round(parseFloat(v)));
  bindNumericSlider(ctrlSpeed, 'configuredSpeed', parseFloat);
  bindNumericSlider(ctrlAccel, 'configuredAcceleration', parseFloat);
  bindNumericSlider(ctrlSalvo, 'salvoCount', (v) => Math.round(parseFloat(v)));
  bindNumericSlider(ctrlDisp, 'dispersion', parseFloat);
  bindNumericSlider(ctrlMiss, 'missChance', parseFloat);
  bindNumericSlider(ctrlTier, 'nuclearTier', (v) => Math.round(parseFloat(v)));

  const handleSpeedInput = (e) => {
    const val = parseFloat(e.target.value);
    if (!Number.isFinite(val)) return;
    onSetTimeScale?.(val);
    syncUI();
  };
  listen(ctrlQuickSpeed, 'input', handleSpeedInput);
  listen(ctrlMobileSpeed, 'input', handleSpeedInput);

  listen(ctrlIslands, 'change', (e) => {
    onParamChange?.('showIslands', Boolean(e.target.checked));
    syncUI();
  });
  listen(ctrlWireframe, 'change', (e) => {
    onParamChange?.('wireframe', Boolean(e.target.checked));
    syncUI();
  });
  listen(ctrlAutoRotate, 'change', (e) => {
    onParamChange?.('autoRotate', Boolean(e.target.checked));
    syncUI();
  });

  for (const btn of whButtons) {
    listen(btn, 'click', () => {
      const wh = parseInt(btn.dataset.wh, 10);
      if (!Number.isFinite(wh)) return;
      onSelectWarhead?.(wh);
      syncUI();
    });
  }

  for (const btn of threatButtons) {
    listen(btn, 'click', () => {
      const threat = btn.dataset.threat;
      if (!threat) return;
      onSelectThreatMode?.(threat);
      syncUI();
    });
  }

  listen(ctrlRadar, 'change', (e) => {
    onToggleRadar?.(Boolean(e.target.checked));
    syncUI();
  });

  for (const btn of moodButtons) {
    listen(btn, 'click', () => {
      const mood = btn.dataset.mood;
      if (!mood) return;
      onSelectLightingMood?.(mood);
      syncUI();
    });
  }

  for (const btn of opticsButtons) {
    listen(btn, 'click', () => {
      const optics = btn.dataset.optics;
      if (!optics) return;
      onSelectOpticsMode?.(optics);
      syncUI();
    });
  }

  // --- Single Unified Layout-Independent (e.code) Keyboard Shortcut Listener ---
  // Free-flight keys (KeyW/A/S/D, KeyQ/E, Arrow*, Shift*) belong exclusively to app.js!
  // Active HUD hotkeys: Space, F/R, C, T, L, V, 0/Home, [/], ., H, P, K, 1-7, ?/Slash/F1, Escape
  listen(window, 'keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const code = e.code || '';

    // Escape always closes top-most overlay, restores hidden HUD, or cancels Aim
    if (code === 'Escape' || e.key === 'Escape') {
      if (shortcutsBackdrop && !shortcutsBackdrop.hidden) {
        e.preventDefault();
        closeShortcutsModal(true);
        return;
      }
      if (cppBackdrop && !cppBackdrop.hidden) {
        e.preventDefault();
        closeCppModal(true);
        return;
      }
      if (typePortalMenu && !typePortalMenu.hidden) {
        e.preventDefault();
        closeTypeMenu(true);
        return;
      }
      if (linksPortalMenu && !linksPortalMenu.hidden) {
        e.preventDefault();
        closeLinksMenu(true);
        return;
      }
      if (isHudHidden()) {
        e.preventDefault();
        toggleHudHidden(false);
        return;
      }
      if (inspectorEl && !inspectorEl.hidden) {
        e.preventDefault();
        setInspectorOpen(false, true);
        return;
      }
      if (state.manualAim) {
        e.preventDefault();
        onToggleAim?.(false);
        syncUI();
      }
      return;
    }

    // Ignore typing inside editable form controls
    const target = e.target;
    const isEditable =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);
    if (isEditable) return;

    // Shortcuts cheatsheet toggle (? / Slash / F1) works both to open and to close
    if (code === 'Slash' || code === 'F1' || e.key === '?') {
      e.preventDefault();
      if (e.repeat) return;
      if (shortcutsBackdrop && !shortcutsBackdrop.hidden) {
        closeShortcutsModal(true);
      } else {
        openShortcutsModal();
      }
      return;
    }

    // C++20 modal toggle (KeyK) works both to open and to close
    if (code === 'KeyK') {
      e.preventDefault();
      if (e.repeat) return;
      if (cppBackdrop && !cppBackdrop.hidden) {
        closeCppModal(true);
      } else {
        openCppModal();
      }
      return;
    }

    // Suppress sandbox hotkeys while any modal dialog is open
    if (isModalOpen()) return;

    if (code === 'Space') {
      e.preventDefault();
      if (e.repeat) return;
      onTogglePause?.();
      syncUI();
      return;
    }

    if (code === 'KeyF' || code === 'KeyR') {
      e.preventDefault();
      if (e.repeat) return;
      onReplay?.();
      syncUI();
    } else if (code === 'KeyC') {
      e.preventDefault();
      if (e.repeat) return;
      onClear?.();
      syncUI();
    } else if (code === 'KeyT') {
      e.preventDefault();
      if (e.repeat) return;
      onToggleAim?.();
      syncUI();
    } else if (code === 'KeyL') {
      e.preventDefault();
      if (e.repeat) return;
      onToggleAutoLoop?.();
      syncUI();
    } else if (code === 'KeyV') {
      e.preventDefault();
      if (e.repeat) return;
      const idx = CAM_ORDER.indexOf(state.camMode || 'overview');
      const nextCam = CAM_ORDER[(idx + 1) % CAM_ORDER.length];
      onSelectCamera?.(nextCam);
      if (!isMobileViewport() && inspectorEl) {
        setInspectorOpen(nextCam === 'inspect');
      }
      syncUI();
    } else if ((code === 'Digit0' && !e.shiftKey) || code === 'Home') {
      e.preventDefault();
      if (e.repeat) return;
      if (typeof onResetCamera === 'function') {
        onResetCamera();
      } else {
        onSelectCamera?.(state.camMode || 'overview');
      }
      syncUI();
      showToast('Camera reset', 1400);
    } else if ((code === 'BracketLeft' || code === 'BracketRight') && !e.shiftKey) {
      e.preventDefault();
      stepTimeScale(code === 'BracketRight' ? 1 : -1);
    } else if (code === 'Period' && !e.shiftKey) {
      e.preventDefault();
      onStepFrame?.();
      syncUI();
      updateTelemetry();
    } else if (code === 'KeyM') {
      e.preventDefault();
      if (e.repeat) return;
      onToggleAudio?.();
      syncAudioButton();
      const on = Boolean(typeof getAudioEnabled === 'function' ? getAudioEnabled() : state.audioEnabled);
      showToast(on ? 'Sound on' : 'Sound muted', 1400);
    } else if (code === 'KeyI') {
      e.preventDefault();
      if (e.repeat) return;
      const curIdx = OPTICS_ORDER.indexOf(state.opticsMode || 'optical');
      const nextOpt = OPTICS_ORDER[(curIdx + 1) % OPTICS_ORDER.length];
      onSelectOpticsMode?.(nextOpt);
      syncUI();
      showToast(`Optics: ${OPTICS_LABELS[nextOpt] || nextOpt}`, 1500);
    } else if (code === 'KeyN') {
      e.preventDefault();
      if (e.repeat) return;
      const curIdx = LIGHTING_ORDER.indexOf(state.lightingMood || 'day');
      const nextMood = LIGHTING_ORDER[(curIdx + 1) % LIGHTING_ORDER.length];
      onSelectLightingMood?.(nextMood);
      syncUI();
      showToast(`Lighting: ${LIGHTING_LABELS[nextMood] || nextMood}`, 1500);
    } else if (code === 'KeyG') {
      if (!isAirDefense(state.type) || window.innerWidth < 900) return;
      e.preventDefault();
      if (e.repeat) return;
      const nextVis = state.radarVisible === false;
      onToggleRadar?.(nextVis);
      syncUI();
      showToast(nextVis ? 'AN/MPQ-65 radar on' : 'AN/MPQ-65 radar hidden', 1400);
    } else if (code === 'KeyH') {
      e.preventDefault();
      if (e.repeat) return;
      toggleHudHidden();
    } else if (code === 'KeyP') {
      e.preventDefault();
      if (e.repeat) return;
      if (isHudHidden()) toggleHudHidden(false);
      closeTypeMenu();
      closeLinksMenu();
      setInspectorOpen(inspectorEl.hidden);
    } else if (!e.shiftKey && code.length === 6 && code.startsWith('Digit')) {
      const idx = parseInt(code.charAt(5), 10) - 1;
      if (idx >= 0 && idx < 7 && idx < typeOrder.length) {
        e.preventDefault();
        if (e.repeat) return;
        closeTypeMenu();
        onSelectType?.(typeOrder[idx]);
        renderTypeButtons();
        syncUI();
      }
    }
  });

  // --- Responsive Resize Handler ---
  listen(window, 'resize', () => {
    syncCollapseLabel();
    syncMobileBackdrop();
    syncUI();
    if (typePortalMenu && !typePortalMenu.hidden) positionTypeMenu();
    if (linksPortalMenu && !linksPortalMenu.hidden) positionLinksMenu();
    if (lastTelemetrySnap) updateTelemetry(lastTelemetrySnap);
  });

  // Initial render
  syncCollapseLabel();
  renderTypeButtons();
  syncCrossLinkBadge();
  syncUI();

  return {
    renderTypeButtons,
    syncUI,
    syncAudioButton,
    syncCrossLinkBadge,
    openCppModal,
    setCppTab,
    updateTelemetry,
    setAimHover,
    closeAllOverlays,
    isModalOpen,
    isHudHidden,
    dispose() {
      clearTimeout(toastTimer);
      while (cleanups.length) {
        const fn = cleanups.pop();
        try {
          fn();
        } catch {
          // ignore cleanup errors
        }
      }
      while (createdNodes.length) {
        const node = createdNodes.pop();
        try {
          node.remove();
        } catch {
          // ignore cleanup errors
        }
      }
    },
  };
}
