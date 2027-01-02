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

const KINZHAL_PATTERNS = Object.freeze(['Standard', 'Lofted', 'Depressed']);
const KALIBR_PATTERNS = Object.freeze(['Dual pulse', 'Triple pulse', 'Extended']);

const ACRONYMS = new Set(['VLS', 'H2K', 'ACM', 'SAM', 'IRBM', 'PAC-3']);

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
    onParamChange,
    onSelectWarhead,
    onExportObj,
    onReset,
    getTelemetrySnapshot,
    getModelSpecs,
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
  const linksPortalMenu = $('links-portal-menu');

  const camButtons = [...document.querySelectorAll('.cam-seg-group .seg-btn')];
  const btnReplay = $('btn-replay');
  const btnPause = $('btn-pause');
  const btnClear = $('btn-clear');
  const btnMobileAim = $('btn-mobile-aim');
  const btnParams = $('btn-params');
  const btnObj = $('btn-obj');
  const btnMobileObj = $('btn-mobile-obj');
  const btnCpp = $('btn-cpp');
  const btnReset = $('btn-reset');
  const btnCollapse = $('btn-collapse');

  const inspectorEl = $('inspector');
  const flightControlsEl = $('flight-controls');
  const inspectControlsEl = $('inspect-controls');
  const warheadGroupEl = $('warhead-group');
  const nuclearTierRowEl = $('nuclear-tier-row');
  const rowArcEl = $('row-arc');
  const rowPatternEl = $('row-pattern');
  const whButtons = [...document.querySelectorAll('.wh-btn')];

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

  function showToast(msg) {
    if (!copyToast) return;
    copyToast.textContent = msg;
    copyToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      copyToast.hidden = true;
    }, 2000);
  }

  function getAnchorTop() {
    if (headerEl && isMobileViewport()) {
      return Math.round(headerEl.getBoundingClientRect().bottom + 8);
    }
    return null;
  }

  function positionTypeMenu() {
    if (!typePortalMenu || !pickerBtn) return;
    const pad = 10;
    const vh = window.innerHeight;
    if (isMobileViewport()) {
      const top = getAnchorTop() ?? Math.round(pickerBtn.getBoundingClientRect().bottom + 8);
      typePortalMenu.style.left = '';
      typePortalMenu.style.right = '';
      typePortalMenu.style.width = '';
      typePortalMenu.style.top = `${top}px`;
      typePortalMenu.style.maxHeight = `${Math.max(160, vh - top - pad)}px`;
      return;
    }
    const rect = pickerBtn.getBoundingClientRect();
    const vw = window.innerWidth;
    const menuW = Math.min(336, vw - 24);
    typePortalMenu.style.width = `${menuW}px`;
    const left = Math.max(12, Math.min(rect.left, vw - menuW - 12));
    const top = Math.round(rect.bottom + 8);
    typePortalMenu.style.left = `${Math.round(left)}px`;
    typePortalMenu.style.right = '';
    typePortalMenu.style.top = `${top}px`;
    typePortalMenu.style.maxHeight = `${Math.max(160, vh - top - 12)}px`;
  }

  function positionLinksMenu() {
    if (!linksPortalMenu || !linksMenuBtn) return;
    if (isMobileViewport()) {
      const top = getAnchorTop() ?? Math.round(linksMenuBtn.getBoundingClientRect().bottom + 8);
      linksPortalMenu.style.left = '';
      linksPortalMenu.style.right = '';
      linksPortalMenu.style.width = '';
      linksPortalMenu.style.top = `${top}px`;
      return;
    }
    const rect = linksMenuBtn.getBoundingClientRect();
    const vw = window.innerWidth;
    const menuW = Math.min(214, vw - 24);
    linksPortalMenu.style.width = `${menuW}px`;
    const left = Math.max(12, Math.min(rect.right - menuW, vw - menuW - 12));
    const top = Math.round(rect.bottom + 8);
    linksPortalMenu.style.left = `${Math.round(left)}px`;
    linksPortalMenu.style.right = '';
    linksPortalMenu.style.top = `${top}px`;
  }

  function closeTypeMenu(restoreFocus = false) {
    if (!typePortalMenu || typePortalMenu.hidden) return;
    typePortalMenu.hidden = true;
    pickerBtn?.setAttribute('aria-expanded', 'false');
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
    document.body.classList.toggle('mobile-sheet-open', open && isMobileViewport());
    btnParams?.classList.toggle('active', open);
    btnParams?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && wasOpen && restoreFocus) btnParams?.focus();
  }

  function openCppModal() {
    if (!cppBackdrop || !cppTitle || !cppCode) return;
    closeTypeMenu();
    closeLinksMenu();
    if (isMobileViewport()) setInspectorOpen(false);
    modalReturnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : btnCpp;

    const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
    if (state.type === Type.Patriot) {
      cppTitle.textContent = 'Patriot PAC-3 guidance';
    } else if (state.type === Type.Pantsir) {
      cppTitle.textContent = 'Pantsir point-defense guidance';
    } else {
      cppTitle.textContent = `${meta.name} trajectory`;
    }
    cppCode.textContent = buildApogeeCppSnippet(state, { Type, TYPE_META, WarheadKind, isAirDefense });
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

  function closeAllOverlays() {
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

    // Context-aware visibility: zero placebo controls!
    if (flightControlsEl) flightControlsEl.hidden = inspect;
    if (inspectControlsEl) inspectControlsEl.hidden = !inspect;
    if (telemetryCard) telemetryCard.hidden = inspect;
    if (fireBar) fireBar.hidden = inspect;
    if (btnMobileAim) btnMobileAim.hidden = inspect;
    if (mobileLiveHud) mobileLiveHud.hidden = inspect;

    if (rowArcEl) rowArcEl.hidden = airDef || state.type === Type.Zircon;
    if (rowPatternEl) rowPatternEl.hidden = !hasPattern;
    if (warheadGroupEl) warheadGroupEl.hidden = airDef;
    if (nuclearTierRowEl) nuclearTierRowEl.hidden = airDef || state.warhead !== WarheadKind.Nuclear;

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
    const speedStr = `${timeScale.toFixed(1)}×`;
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

    if (inspectorEl) {
      document.body.classList.toggle('mobile-sheet-open', !inspectorEl.hidden && isMobileViewport());
    }

    syncModelSpecs();
  }

  function drawSparkline(canvas, values, color, progress, eventMarkers) {
    if (!canvas) return;
    const cssW = 168;
    const cssH = 48;
    const ctx = sizeRetinaCanvas(canvas, cssW, cssH);
    if (!ctx) return;

    ctx.clearRect(0, 0, cssW, cssH);
    const padY = 6;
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
    if (hudTime) hudTime.textContent = `${elapsed.toFixed(2)}/${dur.toFixed(2)} s`;
    if (hudAlt) hudAlt.textContent = `${altM.toFixed(1)} m`;
    if (hudSpeed) {
      hudSpeed.textContent =
        speedMps >= 15 ? `${Math.round(speedMps)} m/s M${mach.toFixed(1)}` : `${Math.round(speedMps)} m/s`;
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

    if (chartAltMax) chartAltMax.textContent = `${Math.round(altPeak)} m`;
    if (chartSpdMax) chartSpdMax.textContent = `${Math.round(spdPeak)} m/s`;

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
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(curIdx + 1 + items.length) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(curIdx - 1 + items.length) % items.length].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (e.key === 'Tab') {
        closeFn(false);
      }
    });
  }
  bindPopoverMenuKeys(typePortalMenu, closeTypeMenu);
  bindPopoverMenuKeys(linksPortalMenu, closeLinksMenu);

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

  listen(btnPause, 'click', () => {
    onTogglePause?.();
    syncUI();
  });

  listen(btnClear, 'click', () => {
    onClear?.();
    syncUI();
  });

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
  listen(btnCppClose, 'click', () => closeCppModal(true));
  listen(cppBackdrop, 'click', (e) => {
    if (e.target === cppBackdrop) closeCppModal(true);
  });
  listen(btnCppCopy, 'click', async () => {
    const ok = await copyTextToClipboard(cppCode?.textContent || '');
    showToast(ok ? 'Copied C++20 snippet' : 'Select code to copy');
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

  // --- Single Unified Keyboard Shortcut Listener (§2.4) ---
  // Space, R, C, A, L, 1-7, V, P, K, Escape
  listen(window, 'keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // Escape always closes top-most overlay and restores focus
    if (e.key === 'Escape') {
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

    // Ignore typing in text/input controls or when modal is open
    const target = e.target;
    const isEditable =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);
    if (isEditable) return;
    if (cppBackdrop && !cppBackdrop.hidden) return;

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      onTogglePause?.();
      syncUI();
      return;
    }

    const lower = e.key.toLowerCase();
    if (lower === 'r') {
      e.preventDefault();
      onReplay?.();
      syncUI();
    } else if (lower === 'c') {
      e.preventDefault();
      onClear?.();
      syncUI();
    } else if (lower === 'a') {
      e.preventDefault();
      onToggleAim?.();
      syncUI();
    } else if (lower === 'l') {
      e.preventDefault();
      onToggleAutoLoop?.();
      syncUI();
    } else if (lower === 'v') {
      e.preventDefault();
      const idx = CAM_ORDER.indexOf(state.camMode || 'overview');
      const nextCam = CAM_ORDER[(idx + 1) % CAM_ORDER.length];
      onSelectCamera?.(nextCam);
      if (!isMobileViewport() && inspectorEl) {
        setInspectorOpen(nextCam === 'inspect');
      }
      syncUI();
    } else if (lower === 'p') {
      e.preventDefault();
      closeTypeMenu();
      closeLinksMenu();
      setInspectorOpen(inspectorEl.hidden);
    } else if (lower === 'k') {
      e.preventDefault();
      openCppModal();
    } else if (e.key >= '1' && e.key <= '7') {
      const idx = parseInt(e.key, 10) - 1;
      if (idx >= 0 && idx < typeOrder.length) {
        e.preventDefault();
        closeTypeMenu();
        onSelectType?.(typeOrder[idx]);
        renderTypeButtons();
        syncUI();
      }
    }
  });

  // --- Responsive Resize Handler ---
  listen(window, 'resize', () => {
    if (!isMobileViewport() && inspectorEl) {
      document.body.classList.remove('mobile-sheet-open');
    } else if (inspectorEl && !inspectorEl.hidden) {
      document.body.classList.add('mobile-sheet-open');
    }
    if (typePortalMenu && !typePortalMenu.hidden) positionTypeMenu();
    if (linksPortalMenu && !linksPortalMenu.hidden) positionLinksMenu();
    if (lastTelemetrySnap) updateTelemetry(lastTelemetrySnap);
  });

  // Initial render
  renderTypeButtons();
  syncUI();

  return {
    renderTypeButtons,
    syncUI,
    updateTelemetry,
    setAimHover,
    closeAllOverlays,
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
    },
  };
}
