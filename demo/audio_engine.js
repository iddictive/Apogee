// Apogee Procedural Spatial Doppler & Speed-of-Sound Physics Audio Engine
// 100% deterministic Web Audio API synthesis: zero external MP3/WAV assets,
// zero unseeded PRNG calls, zero AudioContext creation before explicit user opt-in.
//
// Runtime & preference contract (web-ui-sound-design-p):
// - Default enabled = false for fresh/unknown users (localStorage 'apogee:audio:v1').
// - Lazy AudioContext creation + one quiet acoustic preview pulse (-18 dBFS) on opt-in.
// - Immediate mute cutoff: cancels all pending timers, ramps master gain to 0 within 15 ms,
//   and stops active voices & continuous beds cleanly.
// - Independent from prefers-reduced-motion; UI hover/scroll/sliders remain silent.
// - Hard polyphony cap (MAX_VOICES = 14) + DynamicsCompressorNode + soft-knee safety ceiling
//   guaranteeing output peak <= -0.5 dBFS and zero NaN samples.

export const AUDIO_STORAGE_KEY = 'apogee:audio:v1';
export const SPEED_OF_SOUND_MPS = 343.0;
export const MAX_VOICES = 14;
export const MAX_DELAY_SEC = 4.5;
export const ACM_COOLDOWN_MS = 45;
export const CIWS_COOLDOWN_MS = 180;
export const MIRV_COOLDOWN_MS = 120;
export const LAUNCH_COOLDOWN_MS = 35;
export const IMPACT_COOLDOWN_MS = 35;
export const STAGE_SEP_COOLDOWN_MS = 50;
export const MUTE_RAMP_SEC = 0.012; // Strictly <= 15 ms

// Typed cue registry & provenance (web-ui-sound-design-p)
export const AUDIO_CUE_MANIFEST = Object.freeze({
  provenance: 'procedural-web-audio-deterministic-v1',
  storageKey: AUDIO_STORAGE_KEY,
  silentByContract: Object.freeze([
    'hover',
    'focus',
    'scroll',
    'slider-drag',
    'typing',
    'routine-navigation',
  ]),
  cues: Object.freeze({
    optInPreview: Object.freeze({
      bus: 'uiPreview',
      targetPeakDbfs: -18,
      durationMs: 55,
      cooldownMs: 120,
      priority: 1,
    }),
    launch: Object.freeze({
      bus: 'sfx',
      cooldownMs: LAUNCH_COOLDOWN_MS,
      priority: 4,
      profiles: Object.freeze(['cold_vls', 'canister', 'solid_heavy']),
    }),
    flightBed: Object.freeze({
      bus: 'flight',
      continuous: true,
      features: Object.freeze(['3d-doppler', 'vacuum-attenuation', 'reentry-plasma']),
    }),
    stageSep: Object.freeze({
      bus: 'sfx',
      cooldownMs: STAGE_SEP_COOLDOWN_MS,
      priority: 3,
    }),
    acmSquib: Object.freeze({
      bus: 'sfx',
      cooldownMs: ACM_COOLDOWN_MS,
      priority: 2,
    }),
    ciwsBurst: Object.freeze({
      bus: 'sfx',
      cooldownMs: CIWS_COOLDOWN_MS,
      priority: 3,
    }),
    mirvDeploy: Object.freeze({
      bus: 'sfx',
      cooldownMs: MIRV_COOLDOWN_MS,
      priority: 3,
    }),
    impact: Object.freeze({
      bus: 'sfx',
      cooldownMs: IMPACT_COOLDOWN_MS,
      priority: 5,
      profiles: Object.freeze([
        'h2k',
        'nuclear',
        'focused',
        'thermobaric',
        'cluster',
        'barge',
        'conventional',
      ]),
    }),
    ambience: Object.freeze({
      bus: 'ambience',
      continuous: true,
      maxPeakDbfs: -28,
    }),
  }),
});

// ============================================================================
// 1. Deterministic Seeded PRNG, Math & Acoustic Physics Helpers
// ============================================================================

function createSeededPrng(seed = 1) {
  let s = ((Number.isFinite(seed) ? Math.trunc(seed) : 1) ^ 0x9e3779b9) >>> 0;
  if (s === 0) s = 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(seed, salt = 0) {
  let x = (((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b9)) + 0x7f4a7c15) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function hashString32(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function finite(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value, lo, hi) {
  const v = finite(value, lo);
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function safeFreq(hz, sampleRate = 48000) {
  const nyquistSafe = Math.max(4000, finite(sampleRate, 48000) * 0.46);
  return clamp(hz, 20, nyquistSafe);
}

function safeExpTarget(value, floor = 1e-4) {
  return Math.max(floor, finite(value, floor));
}

function readVec3(v, fallback = { x: 0, y: 0, z: 0 }) {
  if (!v) return { x: fallback.x, y: fallback.y, z: fallback.z };
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    return {
      x: finite(v[0], fallback.x),
      y: finite(v[1], fallback.y),
      z: finite(v[2], fallback.z),
    };
  }
  return {
    x: finite(v.x, fallback.x),
    y: finite(v.y, fallback.y),
    z: finite(v.z, fallback.z),
  };
}

function hasValidVec3(v) {
  if (!v) return false;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    return v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
  }
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function distanceVec3(a, b) {
  const va = readVec3(a);
  const vb = readVec3(b);
  return Math.hypot(va.x - vb.x, va.y - vb.y, va.z - vb.z);
}

export function computeAcousticDelaySec(sourcePos, listenerPos) {
  const dist = distanceVec3(sourcePos, listenerPos);
  return clamp(dist / SPEED_OF_SOUND_MPS, 0.0, MAX_DELAY_SEC);
}

export function computeAirAbsorptionCutoffHz(distM) {
  const d = Math.max(0, finite(distM, 0));
  return clamp(16000.0 * Math.exp(-d / 420.0), 220.0, 15000.0);
}

export function computeAtmosphericDensityFactor(altitudeM) {
  const alt = Math.max(0, finite(altitudeM, 0));
  return clamp(Math.exp(-alt / 4500.0), 0.0, 1.0);
}

export function computeDopplerFactor(sourcePos, sourceVel, listenerPos) {
  const sp = readVec3(sourcePos);
  const sv = readVec3(sourceVel);
  const lp = readVec3(listenerPos);
  const dx = lp.x - sp.x;
  const dy = lp.y - sp.y;
  const dz = lp.z - sp.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-4) return 1.0;
  // Positive vRadial when source moves toward listener -> higher observed pitch
  const invDist = 1.0 / dist;
  const vRadial = (sv.x * dx + sv.y * dy + sv.z * dz) * invDist;
  const denom = clamp(SPEED_OF_SOUND_MPS - vRadial, 120.0, 900.0);
  return SPEED_OF_SOUND_MPS / denom;
}

export function computeStereoPan(sourcePos, listenerPos, listenerRight) {
  const sp = readVec3(sourcePos);
  const lp = readVec3(listenerPos);
  const dx = sp.x - lp.x;
  const dy = sp.y - lp.y;
  const dz = sp.z - lp.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-3) return 0.0;
  const r = readVec3(listenerRight, { x: 1, y: 0, z: 0 });
  const rLen = Math.hypot(r.x, r.y, r.z);
  if (rLen < 1e-5) return 0.0;
  const dot = ((dx * r.x + dy * r.y + dz * r.z) / (dist * rLen));
  return clamp(dot, -0.92, 0.92);
}

function distanceAttenuation(distM, refDistM, rolloffExp = 0.9, floorGain = 0.0) {
  const d = Math.max(0, finite(distM, 0));
  const ref = Math.max(1.0, finite(refDistM, 120.0));
  const gain = 1.0 / Math.pow(1.0 + d / ref, rolloffExp);
  return clamp(Math.max(floorGain, gain), 0.0, 1.0);
}

// ============================================================================
// 2. Missile Type & Impact Kind Normalization (Enum + String Tolerant)
// ============================================================================

// Matches missile_math.js Type enum:
// 0=Kinzhal, 1=Kalibr, 2=Shtorm, 4=Oreshnik, 5=Patriot, 6=Pantsir, 7=Zircon
function normalizeMissileType(missileType) {
  if (typeof missileType === 'number') {
    switch (missileType) {
      case 0: return 'kinzhal';
      case 1: return 'kalibr';
      case 2: return 'shtorm';
      case 4: return 'oreshnik';
      case 5: return 'patriot';
      case 6: return 'pantsir';
      case 7: return 'zircon';
      default: return 'kinzhal';
    }
  }
  const s = String(missileType || 'kinzhal').trim().toLowerCase();
  if (s.includes('kalibr')) return 'kalibr';
  if (s.includes('patriot') || s.includes('pac')) return 'patriot';
  if (s.includes('pantsir')) return 'pantsir';
  if (s.includes('oreshnik')) return 'oreshnik';
  if (s.includes('zircon') || s.includes('tsirkon')) return 'zircon';
  if (s.includes('shtorm')) return 'shtorm';
  return 'kinzhal';
}

// Matches missile_math.js WarheadKind enum:
// 1=Conventional, 2=Nuclear, 4=Cluster, 6=Thermobaric, 7=Focused, 8=Kinetic
function normalizeImpactKind(kind, isH2K = false) {
  if (isH2K) return 'h2k';
  if (typeof kind === 'number') {
    switch (kind) {
      case 2: return 'nuclear';
      case 4: return 'cluster';
      case 6: return 'thermobaric';
      case 7: return 'focused';
      case 8: return 'h2k';
      case 1:
      default: return 'conventional';
    }
  }
  const s = String(kind || 'conventional').trim().toLowerCase();
  if (s.includes('h2k') || s.includes('airburst') || s.includes('intercept') || s.includes('kinetic')) {
    return 'h2k';
  }
  if (s.includes('nuke') || s.includes('nuclear')) return 'nuclear';
  if (s.includes('focus') || s.includes('plasma') || s.includes('jet')) return 'focused';
  if (s.includes('thermo') || s.includes('fuel')) return 'thermobaric';
  if (s.includes('cluster') || s.includes('dart')) return 'cluster';
  if (s.includes('barge') || s.includes('wreck') || s.includes('ship') || s.includes('hull')) {
    return 'barge';
  }
  if (s.includes('splash') || s.includes('water')) return 'splash';
  return 'conventional';
}

// ============================================================================
// 3. Deterministic Seeded Noise & Master Safety Limiter Buffers
// ============================================================================

function createSafetyClipperCurve(samples = 8192) {
  // Input is pre-scaled by 0.25 before WaveShaperNode, so table [-1, 1] covers [-4.0, +4.0].
  // Strictly linear below 0.70 (-3.1 dBFS), smooth tanh knee capped strictly at 0.922 (-0.70 dBFS)
  // so post-oversampling peak is guaranteed <= -0.5 dBFS under any worst-case voice sum.
  const curve = new Float32Array(samples);
  const inputRange = 4.0;
  const knee = 0.70;
  const ceiling = 0.922;
  const headroom = ceiling - knee;
  for (let i = 0; i < samples; i++) {
    const u = (i / (samples - 1)) * 2.0 - 1.0;
    const x = u * inputRange;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
      curve[i] = x < 0 ? -shaped : shaped;
    }
  }
  return curve;
}

function buildDeterministicNoiseBank(ctx, baseSeed = 0x51a7f321) {
  const sr = Math.max(8000, Math.round(finite(ctx.sampleRate, 48000)));
  const rng = createSeededPrng(baseSeed);

  // 1) White noise (3.5 s, zero-mean, normalized)
  const whiteLen = Math.round(sr * 3.5);
  const whiteBuf = ctx.createBuffer(1, whiteLen, sr);
  const white = whiteBuf.getChannelData(0);
  for (let i = 0; i < whiteLen; i++) {
    // Triangular-ish sum of 2 seeded uniforms for smoother crest factor
    white[i] = (rng() + rng() - 1.0) * 0.94;
  }

  // 2) Pink noise (4.0 s, Paul Kellet 7-pole approximation, DC-removed, normalized)
  const pinkLen = Math.round(sr * 4.0);
  const pinkBuf = ctx.createBuffer(1, pinkLen, sr);
  const pink = pinkBuf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let pinkMax = 1e-6;
  let pinkMean = 0;
  for (let i = 0; i < pinkLen; i++) {
    const w = rng() * 2.0 - 1.0;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const out = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    pink[i] = out;
    pinkMean += out;
    const a = Math.abs(out);
    if (a > pinkMax) pinkMax = a;
  }
  pinkMean /= pinkLen;
  const pinkScale = 0.90 / Math.max(1e-4, pinkMax);
  for (let i = 0; i < pinkLen; i++) {
    pink[i] = clamp((pink[i] - pinkMean) * pinkScale, -0.95, 0.95);
  }
  // Short loop crossfade (25 ms) so looping beds have zero seam clicks
  const xfPink = Math.min(Math.round(sr * 0.025), pinkLen >> 3);
  for (let i = 0; i < xfPink; i++) {
    const alpha = i / xfPink;
    const tailIdx = pinkLen - xfPink + i;
    const blended = pink[tailIdx] * (1.0 - alpha) + pink[i] * alpha;
    pink[tailIdx] = blended;
  }

  // 3) Brown/Red noise (4.0 s, leaky integrator with DC blocker, normalized)
  const brownLen = Math.round(sr * 4.0);
  const brownBuf = ctx.createBuffer(1, brownLen, sr);
  const brown = brownBuf.getChannelData(0);
  let acc = 0;
  let dcPrevIn = 0;
  let dcPrevOut = 0;
  let brownMax = 1e-6;
  const leak = Math.exp(-2.0 * Math.PI * 12.0 / sr);
  const dcR = Math.exp(-2.0 * Math.PI * 18.0 / sr);
  for (let i = 0; i < brownLen; i++) {
    const w = rng() * 2.0 - 1.0;
    acc = acc * leak + w * 0.08;
    const hp = acc - dcPrevIn + dcR * dcPrevOut;
    dcPrevIn = acc;
    dcPrevOut = hp;
    brown[i] = hp;
    const a = Math.abs(hp);
    if (a > brownMax) brownMax = a;
  }
  const brownScale = 0.90 / Math.max(1e-4, brownMax);
  for (let i = 0; i < brownLen; i++) {
    brown[i] = clamp(brown[i] * brownScale, -0.95, 0.95);
  }
  const xfBrown = Math.min(Math.round(sr * 0.03), brownLen >> 3);
  for (let i = 0; i < xfBrown; i++) {
    const alpha = i / xfBrown;
    const tailIdx = brownLen - xfBrown + i;
    brown[tailIdx] = brown[tailIdx] * (1.0 - alpha) + brown[i] * alpha;
  }

  // 4) Sizzle / Crackle / Shrapnel grain buffer (2.5 s)
  const crackleLen = Math.round(sr * 2.5);
  const crackleBuf = ctx.createBuffer(1, crackleLen, sr);
  const crackle = crackleBuf.getChannelData(0);
  let burstEnv = 0;
  const burstDecay = Math.exp(-1.0 / (sr * 0.0018));
  for (let i = 0; i < crackleLen; i++) {
    const u = rng();
    if (u > 0.992) {
      burstEnv = 0.45 + 0.55 * rng();
    } else {
      burstEnv *= burstDecay;
    }
    const fine = (rng() * 2.0 - 1.0) * (0.14 + burstEnv * 0.86);
    crackle[i] = clamp(fine, -0.95, 0.95);
  }

  // 5) Friedlander Shock N-Wave Transient Buffer (85 ms crisp supersonic shock front)
  const nWaveLen = Math.max(256, Math.round(sr * 0.085));
  const nWaveBuf = ctx.createBuffer(1, nWaveLen, sr);
  const nWave = nWaveBuf.getChannelData(0);
  for (let i = 0; i < nWaveLen; i++) {
    const t = i / sr;
    const rise = Math.min(1.0, t / 0.0007);
    const tau = t / 0.011;
    // Friedlander pressure waveform: (1 - tau) * exp(-tau) + micro-turbulence
    const friedlander = rise * (1.0 - 0.85 * tau) * Math.exp(-tau * 1.15);
    const grit = (rng() * 2.0 - 1.0) * 0.34 * Math.exp(-t / 0.016);
    nWave[i] = clamp((friedlander * 0.85 + grit) * 0.94, -0.95, 0.95);
  }

  return {
    sampleRate: sr,
    whiteBuf,
    pinkBuf,
    brownBuf,
    crackleBuf,
    nWaveBuf,
  };
}

// ============================================================================
// 4. Storage & Environment Utilities
// ============================================================================

function readStoredEnabled(storageKey) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const raw = window.localStorage.getItem(storageKey);
    return raw === '1' || raw === 'true';
  } catch (_) {
    return false;
  }
}

function writeStoredEnabled(storageKey, enabled) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(storageKey, enabled ? '1' : '0');
  } catch (_) {
    // Private browsing / sandboxed storage: degrade cleanly without throwing
  }
}

function isOfflineAudioCtx(ctx) {
  if (!ctx) return false;
  if (typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext) {
    return true;
  }
  return typeof ctx.startRendering === 'function';
}

function createAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

// ============================================================================
// 5. Main Apogee Procedural Spatial Audio Engine Factory
// ============================================================================

export function createApogeeAudioEngine(opts = {}) {
  const storageKey = typeof opts.storageKey === 'string' && opts.storageKey.length > 0
    ? opts.storageKey
    : AUDIO_STORAGE_KEY;
  const sessionSeed = (finite(opts.seed, 0x2027a90e) >>> 0) || 1;
  const persist = opts.persist !== false;
  const maxVoices = Math.max(1, Math.min(32, Math.round(finite(opts.maxVoices, MAX_VOICES))));
  const injectedCtx = opts.audioContext || null;

  // Strict web-ui-sound-design-p contract: fresh/unknown users default to OFF.
  let enabled = typeof opts.initialEnabled === 'boolean'
    ? opts.initialEnabled
    : (persist ? readStoredEnabled(storageKey) : false);
  let paused = Boolean(opts.paused);
  let timeScale = clamp(finite(opts.timeScale, 1.0), 0.1, 4.0);
  let disposed = false;

  // Lazy Web Audio graph state (NEVER allocated before explicit opt-in unless injectedCtx provided)
  let ctx = null;
  let ownsCtx = false;
  let isOffline = false;
  let noiseBank = null;
  let masterPreGain = null;
  let pauseGain = null;
  let sfxBus = null;
  let flightBus = null;
  let ambienceBus = null;
  let uiPreviewBus = null;
  let dcBlocker = null;
  let compressor = null;
  let clipperPreGain = null;
  let safetyClipper = null;

  // Continuous bed state
  let flightBed = null;
  let ambienceBed = null;

  // Voice & timer management
  const activeVoices = [];
  let nextVoiceId = 1;
  let triggerCounter = 1;
  const pendingTimers = new Map(); // id -> { timerId, remainingMs, startedAtMs, fireFn }
  let nextPendingId = 1;
  const cooldownLastMs = Object.create(null);

  // Listeners & spatial caches
  const changeListeners = new Set();
  const lastCameraRight = { x: 1, y: 0, z: 0 };
  let lastDopplerFactor = 1.0;
  let lastAtmoDensity = 1.0;
  let lastFlightActive = false;
  let lastAmbienceWind = 8.0;
  let unlockArmed = false;

  function nowClockMs(atTimeSec) {
    if (isOffline && ctx) {
      const t = finite(atTimeSec, ctx.currentTime);
      return t * 1000.0;
    }
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function resolveCtxTime(atTimeSec) {
    if (!ctx) return 0;
    const base = finite(ctx.currentTime, 0);
    if (typeof atTimeSec === 'number' && Number.isFinite(atTimeSec)) {
      return Math.max(base, atTimeSec);
    }
    return base;
  }

  function nextVariation(cueId, explicitSeed) {
    const idx = triggerCounter++;
    const seedVal = explicitSeed !== undefined
      ? (finite(explicitSeed, idx) >>> 0)
      : ((sessionSeed ^ hashString32(cueId)) >>> 0);
    return {
      u1: hashSeed(seedVal, idx * 3 + 1),
      u2: hashSeed(seedVal, idx * 3 + 2),
      u3: hashSeed(seedVal, idx * 3 + 3),
    };
  }

  function cacheCameraRight(rightVec) {
    if (!hasValidVec3(rightVec)) return lastCameraRight;
    const r = readVec3(rightVec, lastCameraRight);
    const len = Math.hypot(r.x, r.y, r.z);
    if (len > 1e-5) {
      lastCameraRight.x = r.x / len;
      lastCameraRight.y = r.y / len;
      lastCameraRight.z = r.z / len;
    }
    return lastCameraRight;
  }

  function createPannerNode(panValue, t) {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(panValue, -0.92, 0.92), t);
      return panner;
    }
    const fallbackGain = ctx.createGain();
    fallbackGain.gain.setValueAtTime(1.0, t);
    return fallbackGain;
  }

  function notifyChange() {
    for (const cb of changeListeners) {
      try {
        cb(enabled);
      } catch (_) {
        // Isolate subscriber exceptions
      }
    }
  }

  // --------------------------------------------------------------------------
  // Context & Master Safety Bus Initialization (Strictly Lazy!)
  // --------------------------------------------------------------------------

  function buildMasterGraph(audioCtx, owned) {
    ctx = audioCtx;
    ownsCtx = owned;
    isOffline = isOfflineAudioCtx(ctx);
    noiseBank = buildDeterministicNoiseBank(ctx, sessionSeed);

    const t0 = resolveCtxTime();

    sfxBus = ctx.createGain();
    flightBus = ctx.createGain();
    ambienceBus = ctx.createGain();
    uiPreviewBus = ctx.createGain();
    pauseGain = ctx.createGain();
    masterPreGain = ctx.createGain();

    sfxBus.gain.setValueAtTime(1.0, t0);
    flightBus.gain.setValueAtTime(1.0, t0);
    ambienceBus.gain.setValueAtTime(1.0, t0);
    uiPreviewBus.gain.setValueAtTime(1.0, t0);
    pauseGain.gain.setValueAtTime(paused ? 0.0 : 1.0, t0);
    masterPreGain.gain.setValueAtTime(enabled ? 1.0 : 0.0, t0);

    // DC blocker removes sub-18 Hz offset from summed brown/sub-bass blasts
    dcBlocker = ctx.createBiquadFilter();
    dcBlocker.type = 'highpass';
    dcBlocker.frequency.setValueAtTime(18.0, t0);
    dcBlocker.Q.setValueAtTime(0.707, t0);

    // DynamicsCompressorNode safety glue limiter
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-6.0, t0);
    compressor.knee.setValueAtTime(6.0, t0);
    compressor.ratio.setValueAtTime(12.0, t0);
    compressor.attack.setValueAtTime(0.002, t0);
    compressor.release.setValueAtTime(0.12, t0);

    // Soft-knee ceiling guarantees peak <= -0.5 dBFS even on 1-sample attack transients
    clipperPreGain = ctx.createGain();
    clipperPreGain.gain.setValueAtTime(0.25, t0);
    safetyClipper = ctx.createWaveShaper();
    safetyClipper.curve = createSafetyClipperCurve(8192);
    safetyClipper.oversample = '2x';

    // Sim buses pass through pauseGain -> dcBlocker -> compressor -> safetyClipper -> masterPreGain.
    // Placing masterPreGain at the final output stage guarantees sample-exact 0.0 silence within 15 ms
    // on mute with zero HPF ringdown or compressor lookahead tail.
    // uiPreviewBus bypasses the compressor cold-boot detector so the single -18 dBFS opt-in preview
    // pulse plays with exact calibration on first click while remaining under the safety clipper & mute gate.
    sfxBus.connect(pauseGain);
    flightBus.connect(pauseGain);
    ambienceBus.connect(pauseGain);
    pauseGain.connect(dcBlocker);
    dcBlocker.connect(compressor);
    compressor.connect(clipperPreGain);
    uiPreviewBus.connect(clipperPreGain);

    clipperPreGain.connect(safetyClipper);
    safetyClipper.connect(masterPreGain);
    masterPreGain.connect(ctx.destination);

    if (!isOffline && typeof ctx.addEventListener === 'function') {
      ctx.addEventListener('statechange', handleContextStateChange);
    }
  }

  function ensureContext(fromUserGesture = false) {
    if (disposed) return null;
    if (ctx) {
      if (!isOffline && enabled && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
        if (fromUserGesture) {
          ctx.resume().catch(() => {});
        }
      }
      return ctx;
    }
    if (injectedCtx) {
      buildMasterGraph(injectedCtx, false);
      return ctx;
    }
    if (!enabled) return null;
    if (!fromUserGesture) return null;

    const AudioCtxCtor = createAudioContextCtor();
    if (!AudioCtxCtor) return null;
    try {
      const created = new AudioCtxCtor();
      buildMasterGraph(created, true);
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        ctx.resume().catch(() => {});
      }
      disarmGestureUnlock();
      return ctx;
    } catch (_) {
      return null;
    }
  }

  // If an injected OfflineAudioContext is provided with initialEnabled=true, initialize graph now
  if (injectedCtx && enabled) {
    buildMasterGraph(injectedCtx, false);
  }

  // --------------------------------------------------------------------------
  // Safari Interruption Recovery & Lazy Gesture Unlock for Returning Opted-In Users
  // --------------------------------------------------------------------------

  function handleContextStateChange() {
    if (disposed || !ctx || isOffline) return;
    if (enabled && (ctx.state === 'interrupted' || ctx.state === 'suspended')) {
      armGestureUnlock();
    }
  }

  function handleVisibilityChange() {
    if (disposed || !ctx || isOffline) return;
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'visible' && enabled) {
      if (ctx.state === 'interrupted' || ctx.state === 'suspended') {
        ctx.resume().catch(() => {
          armGestureUnlock();
        });
      }
    }
  }

  function handleUserGestureUnlock() {
    if (disposed || !enabled) {
      disarmGestureUnlock();
      return;
    }
    const c = ensureContext(true);
    if (c && (c.state === 'suspended' || c.state === 'interrupted')) {
      c.resume().catch(() => {});
    }
    if (c && c.state === 'running') {
      disarmGestureUnlock();
    }
  }

  function armGestureUnlock() {
    if (unlockArmed || disposed || isOffline || typeof window === 'undefined') return;
    unlockArmed = true;
    window.addEventListener('pointerdown', handleUserGestureUnlock, { passive: true });
    window.addEventListener('keydown', handleUserGestureUnlock, { passive: true });
    window.addEventListener('touchend', handleUserGestureUnlock, { passive: true });
  }

  function disarmGestureUnlock() {
    if (!unlockArmed || typeof window === 'undefined') return;
    unlockArmed = false;
    window.removeEventListener('pointerdown', handleUserGestureUnlock);
    window.removeEventListener('keydown', handleUserGestureUnlock);
    window.removeEventListener('touchend', handleUserGestureUnlock);
  }

  // Returning opted-in user on reload: DO NOT create AudioContext yet; arm gesture unlock only
  if (enabled && !injectedCtx && !ctx) {
    armGestureUnlock();
  }

  // Same-origin cross-tab preference synchronization
  function handleStorageEvent(e) {
    if (disposed || !persist || !e || e.key !== storageKey) return;
    const next = e.newValue === '1' || e.newValue === 'true';
    if (next === enabled) return;
    if (!next) {
      setEnabled(false, { persistWrite: false });
    } else {
      enabled = true;
      if (ctx && masterPreGain) {
        const t = resolveCtxTime();
        masterPreGain.gain.cancelScheduledValues(t);
        masterPreGain.gain.setValueAtTime(finite(masterPreGain.gain.value, 0), t);
        masterPreGain.gain.linearRampToValueAtTime(1.0, t + 0.015);
      } else {
        armGestureUnlock();
      }
      notifyChange();
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', handleStorageEvent);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  // --------------------------------------------------------------------------
  // Pending Delayed Timer Management (Real-Time Speed-of-Sound & Cold-VLS)
  // --------------------------------------------------------------------------

  function scheduleDelayedCallback(delaySec, fireFn) {
    const dSec = clamp(delaySec, 0.0, MAX_DELAY_SEC);
    if (dSec <= 0.001 || isOffline) {
      // OfflineAudioContext or immediate: schedule sample-accurately on Web Audio timeline
      fireFn(dSec);
      return null;
    }
    const id = nextPendingId++;
    const delayMs = Math.round(dSec * 1000.0);
    const entry = {
      id,
      timerId: null,
      remainingMs: delayMs,
      startedAtMs: nowClockMs(),
      fireFn,
    };
    if (!paused) {
      entry.timerId = setTimeout(() => {
        pendingTimers.delete(id);
        if (disposed || !enabled || paused) return;
        fireFn(0);
      }, delayMs);
    }
    pendingTimers.set(id, entry);
    return id;
  }

  function cancelAllPendingTimers() {
    for (const entry of pendingTimers.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
    }
    pendingTimers.clear();
  }

  function pausePendingTimers() {
    const now = nowClockMs();
    for (const entry of pendingTimers.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
        const elapsed = Math.max(0, now - entry.startedAtMs);
        entry.remainingMs = Math.max(0, entry.remainingMs - elapsed);
      }
    }
  }

  function resumePendingTimers() {
    if (!enabled || disposed) return;
    const now = nowClockMs();
    for (const entry of pendingTimers.values()) {
      if (entry.timerId === null) {
        entry.startedAtMs = now;
        const waitMs = Math.max(0, Math.round(entry.remainingMs));
        entry.timerId = setTimeout(() => {
          pendingTimers.delete(entry.id);
          if (disposed || !enabled || paused) return;
          entry.fireFn(0);
        }, waitMs);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Polyphony Pool & Anti-Click Voice Management (MAX_VOICES = 14)
  // --------------------------------------------------------------------------

  function pruneExpiredVoices(nowSec) {
    for (let i = activeVoices.length - 1; i >= 0; i--) {
      if (activeVoices[i].endTime <= nowSec) {
        activeVoices.splice(i, 1);
      }
    }
  }

  function enforcePolyphonyCap(nowSec, incomingPriority) {
    pruneExpiredVoices(nowSec);
    while (activeVoices.length >= maxVoices) {
      let victimIdx = -1;
      let lowestPri = Infinity;
      let oldestStart = Infinity;
      for (let i = 0; i < activeVoices.length; i++) {
        const v = activeVoices[i];
        if (
          v.priority < lowestPri ||
          (v.priority === lowestPri && v.startTime < oldestStart)
        ) {
          lowestPri = v.priority;
          oldestStart = v.startTime;
          victimIdx = i;
        }
      }
      if (victimIdx < 0) break;
      if (lowestPri > incomingPriority) {
        return false;
      }
      const victim = activeVoices.splice(victimIdx, 1)[0];
      victim.stop(nowSec, 0.01);
    }
    return true;
  }

  function registerVoice({ category, priority, startTime, endTime, outGain, sources, nodes }) {
    const id = nextVoiceId++;
    let stopped = false;

    const cleanup = () => {
      const idx = activeVoices.findIndex((v) => v.id === id);
      if (idx >= 0) activeVoices.splice(idx, 1);
      if (!isOffline) {
        for (let i = 0; i < nodes.length; i++) {
          try {
            nodes[i].disconnect();
          } catch (_) {
            // Already disconnected
          }
        }
      }
    };

    const stop = (atSec, fadeSec = MUTE_RAMP_SEC) => {
      if (stopped) return;
      stopped = true;
      const t = resolveCtxTime(atSec);
      const fade = clamp(fadeSec, 0.004, 0.015);
      if (outGain && outGain.gain) {
        try {
          outGain.gain.cancelScheduledValues(t);
          if (t < startTime) {
            outGain.gain.setValueAtTime(0.0, t);
          } else {
            const cur = isOffline ? 0.25 : finite(outGain.gain.value, 0.25);
            outGain.gain.setValueAtTime(cur, t);
            outGain.gain.linearRampToValueAtTime(0.0, t + fade);
          }
        } catch (_) {
          // Ignore parameter scheduling race on closed context
        }
      }
      const stopT = t < startTime ? Math.max(t, startTime) : t + fade + 0.004;
      for (let i = 0; i < sources.length; i++) {
        try {
          sources[i].stop(stopT);
        } catch (_) {
          // Source already stopped or unstarted
        }
      }
      if (isOffline) {
        const idx = activeVoices.findIndex((v) => v.id === id);
        if (idx >= 0) activeVoices.splice(idx, 1);
      } else {
        setTimeout(cleanup, Math.ceil((fade + 0.025) * 1000));
      }
    };

    if (!isOffline && sources.length > 0) {
      // Attach onended to the first primary source as a secondary GC sweep
      const primary = sources[0];
      primary.onended = () => {
        if (!stopped) {
          stopped = true;
          cleanup();
        }
      };
    }

    const voice = { id, category, priority, startTime, endTime, stop };
    activeVoices.push(voice);
    return voice;
  }

  function stopAllActiveVoices(atSec, fadeSec = MUTE_RAMP_SEC) {
    const copy = activeVoices.splice(0, activeVoices.length);
    for (let i = 0; i < copy.length; i++) {
      copy[i].stop(atSec, fadeSec);
    }
  }

  function checkCooldown(key, minMs, atTimeSec) {
    const now = nowClockMs(atTimeSec);
    const prev = cooldownLastMs[key];
    if (prev !== undefined && now - prev < minMs) {
      return false;
    }
    cooldownLastMs[key] = now;
    return true;
  }

  // --------------------------------------------------------------------------
  // Continuous Beds: 3D Doppler Rocket Flight + Reentry Plasma & Ocean Ambience
  // --------------------------------------------------------------------------

  function stopFlightBedNodes(atSec, fadeSec = MUTE_RAMP_SEC) {
    if (!flightBed) return;
    const bed = flightBed;
    flightBed = null;
    lastFlightActive = false;
    const t = resolveCtxTime(atSec);
    const fade = clamp(fadeSec, 0.004, 0.015);

    const gains = [
      bed.plumeGain,
      bed.plumeToneGain,
      bed.plumeSubGain,
      bed.reentryRumbleGain,
      bed.reentrySizzleGain,
    ];
    for (let i = 0; i < gains.length; i++) {
      try {
        gains[i].gain.cancelScheduledValues(t);
        gains[i].gain.setValueAtTime(finite(gains[i].gain.value, 0), t);
        gains[i].gain.linearRampToValueAtTime(0.0, t + fade);
      } catch (_) {
        // Ignore on closed ctx
      }
    }
    const stopAt = t + fade + 0.005;
    for (let i = 0; i < bed.sources.length; i++) {
      try {
        bed.sources[i].stop(stopAt);
      } catch (_) {
        // Ignore
      }
    }
    if (!isOffline) {
      setTimeout(() => {
        for (let i = 0; i < bed.nodes.length; i++) {
          try {
            bed.nodes[i].disconnect();
          } catch (_) {
            // Ignore
          }
        }
      }, Math.ceil((fade + 0.03) * 1000));
    }
  }

  function ensureFlightBedNodes(t, initParams) {
    if (flightBed || !ctx || !noiseBank || !flightBus) return flightBed;
    const sr = noiseBank.sampleRate;

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(initParams.airCutoff, sr), t);
    airLp.Q.setValueAtTime(0.707, t);

    const panner = createPannerNode(initParams.pan, t);
    airLp.connect(panner);
    panner.connect(flightBus);

    // 1) Rocket Plume Broadband Bandpass Roar
    const plumeSrc = ctx.createBufferSource();
    plumeSrc.buffer = noiseBank.pinkBuf;
    plumeSrc.loop = true;
    plumeSrc.playbackRate.setValueAtTime(initParams.plumeRate, t);
    const plumeBp = ctx.createBiquadFilter();
    plumeBp.type = 'bandpass';
    plumeBp.frequency.setValueAtTime(safeFreq(initParams.plumeBpFreq, sr), t);
    plumeBp.Q.setValueAtTime(1.35, t);
    const plumeGain = ctx.createGain();
    plumeGain.gain.setValueAtTime(0.0, t);
    plumeSrc.connect(plumeBp);
    plumeBp.connect(plumeGain);
    plumeGain.connect(airLp);

    // 2) Rocket Combustor / Exhaust Resonant Doppler Formant
    const plumeToneSrc = ctx.createBufferSource();
    plumeToneSrc.buffer = noiseBank.pinkBuf;
    plumeToneSrc.loop = true;
    plumeToneSrc.playbackRate.setValueAtTime(initParams.plumeRate, t);
    const plumeRes = ctx.createBiquadFilter();
    plumeRes.type = 'bandpass';
    plumeRes.frequency.setValueAtTime(safeFreq(initParams.plumeResFreq, sr), t);
    plumeRes.Q.setValueAtTime(4.4, t);
    const plumeToneGain = ctx.createGain();
    plumeToneGain.gain.setValueAtTime(0.0, t);
    plumeToneSrc.connect(plumeRes);
    plumeRes.connect(plumeToneGain);
    plumeToneGain.connect(airLp);

    // 3) Rocket Sub-Thrust Rumble Body
    const plumeSubSrc = ctx.createBufferSource();
    plumeSubSrc.buffer = noiseBank.brownBuf;
    plumeSubSrc.loop = true;
    plumeSubSrc.playbackRate.setValueAtTime(clamp(initParams.plumeRate * 0.85, 0.35, 2.5), t);
    const plumeSubLp = ctx.createBiquadFilter();
    plumeSubLp.type = 'lowpass';
    plumeSubLp.frequency.setValueAtTime(safeFreq(initParams.plumeSubFreq, sr), t);
    plumeSubLp.Q.setValueAtTime(0.85, t);
    const plumeSubGain = ctx.createGain();
    plumeSubGain.gain.setValueAtTime(0.0, t);
    plumeSubSrc.connect(plumeSubLp);
    plumeSubLp.connect(plumeSubGain);
    plumeSubGain.connect(airLp);

    // 4) Hypersonic Reentry Bow-Shock Plasma Rumble
    const reentryRumbleSrc = ctx.createBufferSource();
    reentryRumbleSrc.buffer = noiseBank.pinkBuf;
    reentryRumbleSrc.loop = true;
    reentryRumbleSrc.playbackRate.setValueAtTime(clamp(initParams.plumeRate * 0.85, 0.4, 2.6), t);
    const reentryRumbleBp = ctx.createBiquadFilter();
    reentryRumbleBp.type = 'lowpass';
    reentryRumbleBp.frequency.setValueAtTime(safeFreq(initParams.reentryRumbleFreq, sr), t);
    reentryRumbleBp.Q.setValueAtTime(0.95, t);
    const reentryRumbleGain = ctx.createGain();
    reentryRumbleGain.gain.setValueAtTime(0.0, t);
    reentryRumbleSrc.connect(reentryRumbleBp);
    reentryRumbleBp.connect(reentryRumbleGain);
    reentryRumbleGain.connect(airLp);

    // 5) Hypersonic Reentry Ionized Sizzle
    const reentrySizzleSrc = ctx.createBufferSource();
    reentrySizzleSrc.buffer = noiseBank.crackleBuf;
    reentrySizzleSrc.loop = true;
    reentrySizzleSrc.playbackRate.setValueAtTime(clamp(initParams.plumeRate, 0.45, 3.0), t);
    const reentrySizzleBp = ctx.createBiquadFilter();
    reentrySizzleBp.type = 'bandpass';
    reentrySizzleBp.frequency.setValueAtTime(safeFreq(initParams.reentrySizzleFreq, sr), t);
    reentrySizzleBp.Q.setValueAtTime(1.15, t);
    const reentrySizzleGain = ctx.createGain();
    reentrySizzleGain.gain.setValueAtTime(0.0, t);
    reentrySizzleSrc.connect(reentrySizzleBp);
    reentrySizzleBp.connect(reentrySizzleGain);
    reentrySizzleGain.connect(airLp);

    // Offset start phases deterministically so channels don't comb-filter
    plumeSrc.start(t, 0.13);
    plumeToneSrc.start(t, 1.37);
    plumeSubSrc.start(t, 0.61);
    reentryRumbleSrc.start(t, 2.09);
    reentrySizzleSrc.start(t, 0.43);

    flightBed = {
      airLp,
      panner,
      plumeSrc,
      plumeBp,
      plumeGain,
      plumeToneSrc,
      plumeRes,
      plumeToneGain,
      plumeSubSrc,
      plumeSubLp,
      plumeSubGain,
      reentryRumbleSrc,
      reentryRumbleBp,
      reentryRumbleGain,
      reentrySizzleSrc,
      reentrySizzleBp,
      reentrySizzleGain,
      sources: [plumeSrc, plumeToneSrc, plumeSubSrc, reentryRumbleSrc, reentrySizzleSrc],
      nodes: [
        airLp,
        panner,
        plumeSrc,
        plumeBp,
        plumeGain,
        plumeToneSrc,
        plumeRes,
        plumeToneGain,
        plumeSubSrc,
        plumeSubLp,
        plumeSubGain,
        reentryRumbleSrc,
        reentryRumbleBp,
        reentryRumbleGain,
        reentrySizzleSrc,
        reentrySizzleBp,
        reentrySizzleGain,
      ],
    };
    return flightBed;
  }

  function stopAmbienceBedNodes(atSec, fadeSec = MUTE_RAMP_SEC) {
    if (!ambienceBed) return;
    const bed = ambienceBed;
    ambienceBed = null;
    const t = resolveCtxTime(atSec);
    const fade = clamp(fadeSec, 0.004, 0.015);
    try {
      bed.outGain.gain.cancelScheduledValues(t);
      bed.outGain.gain.setValueAtTime(finite(bed.outGain.gain.value, 0), t);
      bed.outGain.gain.linearRampToValueAtTime(0.0, t + fade);
    } catch (_) {
      // Ignore
    }
    const stopAt = t + fade + 0.005;
    for (let i = 0; i < bed.sources.length; i++) {
      try {
        bed.sources[i].stop(stopAt);
      } catch (_) {
        // Ignore
      }
    }
    if (!isOffline) {
      setTimeout(() => {
        for (let i = 0; i < bed.nodes.length; i++) {
          try {
            bed.nodes[i].disconnect();
          } catch (_) {
            // Ignore
          }
        }
      }, Math.ceil((fade + 0.03) * 1000));
    }
  }

  function ensureAmbienceBedNodes(t, windSpeed) {
    if (ambienceBed || !ctx || !noiseBank || !ambienceBus) return ambienceBed;
    const sr = noiseBank.sampleRate;
    const windClamped = clamp(windSpeed, 0, 35);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(0.0, t);
    outGain.connect(ambienceBus);

    // Whisper-quiet North-Atlantic ocean swell (strictly <= -28 dBFS combined)
    const oceanSrc = ctx.createBufferSource();
    oceanSrc.buffer = noiseBank.brownBuf;
    oceanSrc.loop = true;
    const oceanLp = ctx.createBiquadFilter();
    oceanLp.type = 'lowpass';
    oceanLp.frequency.setValueAtTime(safeFreq(175.0 + windClamped * 2.5, sr), t);
    oceanLp.Q.setValueAtTime(0.7, t);
    const oceanGain = ctx.createGain();
    oceanGain.gain.setValueAtTime(0.022, t);

    // Subtle slow ocean wave swell modulation (0.11 Hz)
    const swellLfo = ctx.createOscillator();
    swellLfo.type = 'sine';
    swellLfo.frequency.setValueAtTime(0.11, t);
    const swellDepth = ctx.createGain();
    swellDepth.gain.setValueAtTime(0.005, t);
    swellLfo.connect(swellDepth);
    swellDepth.connect(oceanGain.gain);

    oceanSrc.connect(oceanLp);
    oceanLp.connect(oceanGain);
    oceanGain.connect(outGain);

    // Salt-air open-sea wind bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBank.pinkBuf;
    windSrc.loop = true;
    const windBp = ctx.createBiquadFilter();
    windBp.type = 'bandpass';
    windBp.frequency.setValueAtTime(safeFreq(280.0 + windClamped * 24.0, sr), t);
    windBp.Q.setValueAtTime(0.85, t);
    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.011 + clamp(windClamped / 30.0, 0, 1) * 0.014, t);

    windSrc.connect(windBp);
    windBp.connect(windGain);
    windGain.connect(outGain);

    oceanSrc.start(t, 0.25);
    windSrc.start(t, 1.85);
    swellLfo.start(t);

    ambienceBed = {
      outGain,
      oceanSrc,
      oceanLp,
      oceanGain,
      swellLfo,
      swellDepth,
      windSrc,
      windBp,
      windGain,
      sources: [oceanSrc, windSrc, swellLfo],
      nodes: [outGain, oceanSrc, oceanLp, oceanGain, swellLfo, swellDepth, windSrc, windBp, windGain],
    };
    return ambienceBed;
  }

  // --------------------------------------------------------------------------
  // Procedural One-Shot Synthesis Primitives
  // --------------------------------------------------------------------------

  // Quiet truthful opt-in acoustic preview pulse (-18 dBFS, ~55 ms)
  function playOptInPreviewPulse(atTimeSec) {
    if (!ctx || !noiseBank || !uiPreviewBus) return;
    const t = resolveCtxTime(atTimeSec);
    if (!enforcePolyphonyCap(t, 1)) return;

    const sr = noiseBank.sampleRate;
    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(1.0, t);
    outGain.connect(uiPreviewBus);

    // Clean warm damped tactile acoustic pulse calibrated at -18 dBFS (~0.125 linear peak)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(safeFreq(840.0, sr), t);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(580.0, sr), t + 0.048);

    const toneEnv = ctx.createGain();
    toneEnv.gain.setValueAtTime(1e-4, t);
    toneEnv.gain.linearRampToValueAtTime(0.122, t + 0.003);
    toneEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.055);
    toneEnv.gain.setValueAtTime(0.0, t + 0.058);

    // Micro transient air-click to give physical presence without harshness
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = noiseBank.pinkBuf;
    const clickBp = ctx.createBiquadFilter();
    clickBp.type = 'bandpass';
    clickBp.frequency.setValueAtTime(safeFreq(2200.0, sr), t);
    clickBp.Q.setValueAtTime(1.6, t);
    const clickEnv = ctx.createGain();
    clickEnv.gain.setValueAtTime(1e-4, t);
    clickEnv.gain.linearRampToValueAtTime(0.024, t + 0.002);
    clickEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.016);
    clickEnv.gain.setValueAtTime(0.0, t + 0.018);

    osc.connect(toneEnv);
    toneEnv.connect(outGain);
    clickSrc.connect(clickBp);
    clickBp.connect(clickEnv);
    clickEnv.connect(outGain);

    osc.start(t);
    osc.stop(t + 0.062);
    clickSrc.start(t, 0.11, 0.025);

    registerVoice({
      category: 'preview',
      priority: 1,
      startTime: t,
      endTime: t + 0.065,
      outGain,
      sources: [osc, clickSrc],
      nodes: [outGain, osc, toneEnv, clickSrc, clickBp, clickEnv],
    });
  }

  function pitchForTimeScale() {
    return clamp(Math.pow(timeScale, 0.35), 0.55, 1.30);
  }

  function durationScaleForTimeScale() {
    return clamp(1.0 / Math.pow(timeScale, 0.32), 0.72, 1.65);
  }

  // Synthesize Cold-VLS Stage 1: Compressed-gas pneumatic THUMP
  function synthKalibrColdThump(startSec, distM, pan, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 4)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale();
    const distGain = distanceAttenuation(distM, 170.0, 0.88, 0.04);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Pneumatic piston sub-thump
    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(safeFreq(138.0 * pMul, sr), startSec);
    thumpOsc.frequency.exponentialRampToValueAtTime(safeFreq(38.0 * pMul, sr), startSec + 0.16 * dMul);
    const thumpEnv = ctx.createGain();
    thumpEnv.gain.setValueAtTime(1e-4, startSec);
    thumpEnv.gain.linearRampToValueAtTime(0.68, startSec + 0.005);
    thumpEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.24 * dMul);
    thumpEnv.gain.setValueAtTime(0.0, startSec + 0.25 * dMul);

    // Pressurized cold-gas ejection whoosh
    const gasSrc = ctx.createBufferSource();
    gasSrc.buffer = noiseBank.pinkBuf;
    gasSrc.playbackRate.setValueAtTime(clamp(1.05 * pMul, 0.5, 2.0), startSec);
    const gasBp = ctx.createBiquadFilter();
    gasBp.type = 'bandpass';
    gasBp.frequency.setValueAtTime(safeFreq(420.0 * pMul, sr), startSec);
    gasBp.frequency.exponentialRampToValueAtTime(safeFreq(980.0 * pMul, sr), startSec + 0.09 * dMul);
    gasBp.frequency.exponentialRampToValueAtTime(safeFreq(320.0 * pMul, sr), startSec + 0.34 * dMul);
    gasBp.Q.setValueAtTime(1.3, startSec);
    const gasEnv = ctx.createGain();
    gasEnv.gain.setValueAtTime(1e-4, startSec);
    gasEnv.gain.linearRampToValueAtTime(0.42, startSec + 0.015);
    gasEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.36 * dMul);
    gasEnv.gain.setValueAtTime(0.0, startSec + 0.38 * dMul);

    // Metallic VLS cell hatch clank
    const hatchOsc = ctx.createOscillator();
    hatchOsc.type = 'sine';
    hatchOsc.frequency.setValueAtTime(safeFreq(740.0 * pMul, sr), startSec);
    hatchOsc.frequency.exponentialRampToValueAtTime(safeFreq(510.0 * pMul, sr), startSec + 0.055);
    const hatchEnv = ctx.createGain();
    hatchEnv.gain.setValueAtTime(1e-4, startSec);
    hatchEnv.gain.linearRampToValueAtTime(0.14, startSec + 0.002);
    hatchEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.06);

    thumpOsc.connect(thumpEnv);
    thumpEnv.connect(outGain);
    gasSrc.connect(gasBp);
    gasBp.connect(gasEnv);
    gasEnv.connect(outGain);
    hatchOsc.connect(hatchEnv);
    hatchEnv.connect(outGain);

    const endT = startSec + 0.40 * dMul;
    thumpOsc.start(startSec);
    thumpOsc.stop(startSec + 0.27 * dMul);
    gasSrc.start(startSec, v.u2 * 2.0, 0.40 * dMul);
    hatchOsc.start(startSec);
    hatchOsc.stop(startSec + 0.07);

    registerVoice({
      category: 'launch',
      priority: 4,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [gasSrc, thumpOsc, hatchOsc],
      nodes: [outGain, airLp, panner, thumpOsc, thumpEnv, gasSrc, gasBp, gasEnv, hatchOsc, hatchEnv],
    });
  }

  // Synthesize Cold-VLS Stage 2 (+0.45 s): Booster Ignition CRACK-WHOOSH
  function synthKalibrBoosterIgnition(startSec, distM, pan, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 4)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.97 + v.u3 * 0.06);
    const dMul = durationScaleForTimeScale();
    const distGain = distanceAttenuation(distM, 195.0, 0.86, 0.05);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Ignition shock crack
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = noiseBank.nWaveBuf;
    crackSrc.playbackRate.setValueAtTime(clamp(1.25 * pMul, 0.5, 2.2), startSec);
    const crackHp = ctx.createBiquadFilter();
    crackHp.type = 'highpass';
    crackHp.frequency.setValueAtTime(safeFreq(380.0, sr), startSec);
    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(0.62, startSec);
    crackEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.08 * dMul);

    // Fierce rocket booster whoosh-roar
    const whooshSrc = ctx.createBufferSource();
    whooshSrc.buffer = noiseBank.pinkBuf;
    whooshSrc.playbackRate.setValueAtTime(clamp(1.08 * pMul, 0.5, 2.2), startSec);
    const whooshBp = ctx.createBiquadFilter();
    whooshBp.type = 'bandpass';
    whooshBp.frequency.setValueAtTime(safeFreq(1350.0 * pMul, sr), startSec);
    whooshBp.frequency.exponentialRampToValueAtTime(safeFreq(440.0 * pMul, sr), startSec + 1.15 * dMul);
    whooshBp.Q.setValueAtTime(0.9, startSec);
    const whooshEnv = ctx.createGain();
    whooshEnv.gain.setValueAtTime(1e-4, startSec);
    whooshEnv.gain.linearRampToValueAtTime(0.56, startSec + 0.045);
    whooshEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.32 * dMul);
    whooshEnv.gain.setValueAtTime(0.0, startSec + 1.35 * dMul);

    // Low exhaust pressure body
    const lowSrc = ctx.createBufferSource();
    lowSrc.buffer = noiseBank.brownBuf;
    const lowLp = ctx.createBiquadFilter();
    lowLp.type = 'lowpass';
    lowLp.frequency.setValueAtTime(safeFreq(210.0 * pMul, sr), startSec);
    const lowEnv = ctx.createGain();
    lowEnv.gain.setValueAtTime(1e-4, startSec);
    lowEnv.gain.linearRampToValueAtTime(0.54, startSec + 0.06);
    lowEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.38 * dMul);
    lowEnv.gain.setValueAtTime(0.0, startSec + 1.40 * dMul);

    crackSrc.connect(crackHp);
    crackHp.connect(crackEnv);
    crackEnv.connect(outGain);
    whooshSrc.connect(whooshBp);
    whooshBp.connect(whooshEnv);
    whooshEnv.connect(outGain);
    lowSrc.connect(lowLp);
    lowLp.connect(lowEnv);
    lowEnv.connect(outGain);

    const endT = startSec + 1.42 * dMul;
    crackSrc.start(startSec, 0, 0.085);
    whooshSrc.start(startSec, v.u1 * 1.8, 1.38 * dMul);
    lowSrc.start(startSec, v.u2 * 1.8, 1.42 * dMul);

    registerVoice({
      category: 'launch',
      priority: 4,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [lowSrc, whooshSrc, crackSrc],
      nodes: [outGain, airLp, panner, crackSrc, crackHp, crackEnv, whooshSrc, whooshBp, whooshEnv, lowSrc, lowLp, lowEnv],
    });
  }

  // Synthesize Patriot / Pantsir M903 Canister Launch: crisp breech BANG + rapid high-thrust solid scream
  function synthCanisterLaunch(startSec, distM, pan, missileNorm, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 4)) return;

    const sr = noiseBank.sampleRate;
    const isPantsir = missileNorm === 'pantsir';
    const typePitch = isPantsir ? 1.18 : 1.0;
    const pMul = pitchForTimeScale() * typePitch * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale();
    const distGain = distanceAttenuation(distM, 195.0, 0.87, 0.05);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Sharp canister breech BANG
    const bangSrc = ctx.createBufferSource();
    bangSrc.buffer = noiseBank.nWaveBuf;
    bangSrc.playbackRate.setValueAtTime(clamp(1.35 * pMul, 0.5, 2.5), startSec);
    const bangEnv = ctx.createGain();
    bangEnv.gain.setValueAtTime(0.76, startSec);
    bangEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.075 * dMul);

    const breechOsc = ctx.createOscillator();
    breechOsc.type = 'triangle';
    breechOsc.frequency.setValueAtTime(safeFreq(260.0 * pMul, sr), startSec);
    breechOsc.frequency.exponentialRampToValueAtTime(safeFreq(62.0 * pMul, sr), startSec + 0.085 * dMul);
    const breechEnv = ctx.createGain();
    breechEnv.gain.setValueAtTime(1e-4, startSec);
    breechEnv.gain.linearRampToValueAtTime(0.55, startSec + 0.003);
    breechEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.11 * dMul);

    // Rapid high-thrust solid rocket scream (30-60G acceleration tear)
    const screamSrc = ctx.createBufferSource();
    screamSrc.buffer = noiseBank.whiteBuf;
    screamSrc.playbackRate.setValueAtTime(clamp(1.22 * pMul, 0.5, 2.5), startSec);
    const screamBp = ctx.createBiquadFilter();
    screamBp.type = 'bandpass';
    screamBp.frequency.setValueAtTime(safeFreq(1250.0 * pMul, sr), startSec);
    screamBp.frequency.exponentialRampToValueAtTime(safeFreq(2550.0 * pMul, sr), startSec + 0.18 * dMul);
    screamBp.frequency.exponentialRampToValueAtTime(safeFreq(880.0 * pMul, sr), startSec + 1.02 * dMul);
    screamBp.Q.setValueAtTime(1.25, startSec);
    const screamEnv = ctx.createGain();
    screamEnv.gain.setValueAtTime(1e-4, startSec);
    screamEnv.gain.linearRampToValueAtTime(0.52, startSec + 0.022);
    screamEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.06 * dMul);
    screamEnv.gain.setValueAtTime(0.0, startSec + 1.08 * dMul);

    // Solid motor thrust body
    const thrustSrc = ctx.createBufferSource();
    thrustSrc.buffer = noiseBank.brownBuf;
    const thrustLp = ctx.createBiquadFilter();
    thrustLp.type = 'lowpass';
    thrustLp.frequency.setValueAtTime(safeFreq(260.0 * pMul, sr), startSec);
    const thrustEnv = ctx.createGain();
    thrustEnv.gain.setValueAtTime(1e-4, startSec);
    thrustEnv.gain.linearRampToValueAtTime(0.42, startSec + 0.03);
    thrustEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.02 * dMul);
    thrustEnv.gain.setValueAtTime(0.0, startSec + 1.05 * dMul);

    bangSrc.connect(bangEnv);
    bangEnv.connect(outGain);
    breechOsc.connect(breechEnv);
    breechEnv.connect(outGain);
    screamSrc.connect(screamBp);
    screamBp.connect(screamEnv);
    screamEnv.connect(outGain);
    thrustSrc.connect(thrustLp);
    thrustLp.connect(thrustEnv);
    thrustEnv.connect(outGain);

    const endT = startSec + 1.12 * dMul;
    bangSrc.start(startSec, 0, 0.085);
    breechOsc.start(startSec);
    breechOsc.stop(startSec + 0.13 * dMul);
    screamSrc.start(startSec, v.u2 * 1.5, 1.10 * dMul);
    thrustSrc.start(startSec, v.u3 * 1.5, 1.08 * dMul);

    registerVoice({
      category: 'launch',
      priority: 4,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [screamSrc, thrustSrc, bangSrc, breechOsc],
      nodes: [
        outGain, airLp, panner,
        bangSrc, bangEnv,
        breechOsc, breechEnv,
        screamSrc, screamBp, screamEnv,
        thrustSrc, thrustLp, thrustEnv,
      ],
    });
  }

  // Synthesize Heavy Solid-Rocket Ignition: Kinzhal / Oreshnik / Zircon / Shtorm
  function synthHeavyRocketLaunch(startSec, distM, pan, missileNorm, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 4)) return;

    const sr = noiseBank.sampleRate;
    const isOreshnik = missileNorm === 'oreshnik';
    const isShtorm = missileNorm === 'shtorm';
    const isZircon = missileNorm === 'zircon';

    const weightScale = isOreshnik ? 1.25 : (isShtorm ? 1.15 : (isZircon ? 0.92 : 1.0));
    const pMul = pitchForTimeScale() * (isOreshnik ? 0.82 : (isZircon ? 1.12 : 0.96)) * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale() * (isOreshnik ? 1.22 : (isShtorm ? 1.12 : 1.0));
    const distGain = distanceAttenuation(distM, 230.0 * weightScale, 0.85, 0.06);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Ignition sub-thump
    const ignOsc = ctx.createOscillator();
    ignOsc.type = 'sine';
    ignOsc.frequency.setValueAtTime(safeFreq(105.0 * pMul, sr), startSec);
    ignOsc.frequency.exponentialRampToValueAtTime(safeFreq(31.0 * pMul, sr), startSec + 0.28 * dMul);
    const ignEnv = ctx.createGain();
    ignEnv.gain.setValueAtTime(1e-4, startSec);
    ignEnv.gain.linearRampToValueAtTime(0.62, startSec + 0.012);
    ignEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.42 * dMul);

    // Deep turbulent solid-rocket exhaust column
    const lowSrc = ctx.createBufferSource();
    lowSrc.buffer = noiseBank.brownBuf;
    const lowLp = ctx.createBiquadFilter();
    lowLp.type = 'lowpass';
    lowLp.frequency.setValueAtTime(safeFreq(195.0 * pMul, sr), startSec);
    lowLp.frequency.exponentialRampToValueAtTime(safeFreq(115.0 * pMul, sr), startSec + 1.65 * dMul);
    const lowEnv = ctx.createGain();
    lowEnv.gain.setValueAtTime(1e-4, startSec);
    lowEnv.gain.linearRampToValueAtTime(0.64, startSec + 0.075);
    lowEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.75 * dMul);
    lowEnv.gain.setValueAtTime(0.0, startSec + 1.80 * dMul);

    // Mid-band roaring thrust tear
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = noiseBank.pinkBuf;
    roarSrc.playbackRate.setValueAtTime(clamp(1.0 * pMul, 0.45, 2.2), startSec);
    const roarBp = ctx.createBiquadFilter();
    roarBp.type = 'bandpass';
    roarBp.frequency.setValueAtTime(safeFreq((isZircon ? 1050.0 : 540.0) * pMul, sr), startSec);
    roarBp.frequency.exponentialRampToValueAtTime(safeFreq(290.0 * pMul, sr), startSec + 1.55 * dMul);
    roarBp.Q.setValueAtTime(0.85, startSec);
    const roarEnv = ctx.createGain();
    roarEnv.gain.setValueAtTime(1e-4, startSec);
    roarEnv.gain.linearRampToValueAtTime(0.52, startSec + 0.06);
    roarEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.65 * dMul);
    roarEnv.gain.setValueAtTime(0.0, startSec + 1.70 * dMul);

    // Rocket motor supersonic acoustic crackle
    const crkSrc = ctx.createBufferSource();
    crkSrc.buffer = noiseBank.crackleBuf;
    const crkBp = ctx.createBiquadFilter();
    crkBp.type = 'bandpass';
    crkBp.frequency.setValueAtTime(safeFreq(1450.0 * pMul, sr), startSec);
    crkBp.Q.setValueAtTime(1.1, startSec);
    const crkEnv = ctx.createGain();
    crkEnv.gain.setValueAtTime(1e-4, startSec);
    crkEnv.gain.linearRampToValueAtTime(0.24, startSec + 0.05);
    crkEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.15 * dMul);

    ignOsc.connect(ignEnv);
    ignEnv.connect(outGain);
    lowSrc.connect(lowLp);
    lowLp.connect(lowEnv);
    lowEnv.connect(outGain);
    roarSrc.connect(roarBp);
    roarBp.connect(roarEnv);
    roarEnv.connect(outGain);
    crkSrc.connect(crkBp);
    crkBp.connect(crkEnv);
    crkEnv.connect(outGain);

    const endT = startSec + 1.82 * dMul;
    ignOsc.start(startSec);
    ignOsc.stop(startSec + 0.46 * dMul);
    lowSrc.start(startSec, v.u1 * 1.6, 1.82 * dMul);
    roarSrc.start(startSec, v.u2 * 1.6, 1.72 * dMul);
    crkSrc.start(startSec, v.u3 * 1.0, 1.20 * dMul);

    registerVoice({
      category: 'launch',
      priority: 4,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [lowSrc, roarSrc, crkSrc, ignOsc],
      nodes: [
        outGain, airLp, panner,
        ignOsc, ignEnv,
        lowSrc, lowLp, lowEnv,
        roarSrc, roarBp, roarEnv,
        crkSrc, crkBp, crkEnv,
      ],
    });
  }

  // Synthesize Stage Separation: crisp metallic pyrotechnic clamp CLUNK + subtle air hiss
  function synthStageSep(startSec, distM, altitudeM, pan, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 3)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale();
    // Preserve clear metallic detail in follow cam while respecting high-altitude thinness
    const atmoFloor = distM < 320 ? 0.38 : 0.14;
    const atmoScale = Math.max(atmoFloor, computeAtmosphericDensityFactor(altitudeM));
    const distGain = distanceAttenuation(distM, 160.0, 0.92, 0.04) * atmoScale;
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Metallic clamp release clunk (inharmonic ring pair)
    const metalA = ctx.createOscillator();
    metalA.type = 'triangle';
    metalA.frequency.setValueAtTime(safeFreq(315.0 * pMul, sr), startSec);
    metalA.frequency.exponentialRampToValueAtTime(safeFreq(275.0 * pMul, sr), startSec + 0.095 * dMul);
    const metalAEnv = ctx.createGain();
    metalAEnv.gain.setValueAtTime(1e-4, startSec);
    metalAEnv.gain.linearRampToValueAtTime(0.42, startSec + 0.002);
    metalAEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.11 * dMul);

    const metalB = ctx.createOscillator();
    metalB.type = 'sine';
    metalB.frequency.setValueAtTime(safeFreq(830.0 * pMul, sr), startSec);
    metalB.frequency.exponentialRampToValueAtTime(safeFreq(740.0 * pMul, sr), startSec + 0.08 * dMul);
    const metalBEnv = ctx.createGain();
    metalBEnv.gain.setValueAtTime(1e-4, startSec);
    metalBEnv.gain.linearRampToValueAtTime(0.24, startSec + 0.002);
    metalBEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.09 * dMul);

    // Pyrotechnic explosive bolt snap
    const boltSrc = ctx.createBufferSource();
    boltSrc.buffer = noiseBank.nWaveBuf;
    boltSrc.playbackRate.setValueAtTime(clamp(1.65 * pMul, 0.6, 2.8), startSec);
    const boltBp = ctx.createBiquadFilter();
    boltBp.type = 'bandpass';
    boltBp.frequency.setValueAtTime(safeFreq(1850.0 * pMul, sr), startSec);
    boltBp.Q.setValueAtTime(1.1, startSec);
    const boltEnv = ctx.createGain();
    boltEnv.gain.setValueAtTime(0.55, startSec);
    boltEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.045 * dMul);

    // Interstage pressurized gas/air hiss
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = noiseBank.pinkBuf;
    const hissHp = ctx.createBiquadFilter();
    hissHp.type = 'highpass';
    hissHp.frequency.setValueAtTime(safeFreq(1600.0, sr), startSec);
    const hissEnv = ctx.createGain();
    hissEnv.gain.setValueAtTime(1e-4, startSec);
    hissEnv.gain.linearRampToValueAtTime(0.20, startSec + 0.012);
    hissEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.36 * dMul);
    hissEnv.gain.setValueAtTime(0.0, startSec + 0.38 * dMul);

    metalA.connect(metalAEnv);
    metalAEnv.connect(outGain);
    metalB.connect(metalBEnv);
    metalBEnv.connect(outGain);
    boltSrc.connect(boltBp);
    boltBp.connect(boltEnv);
    boltEnv.connect(outGain);
    hissSrc.connect(hissHp);
    hissHp.connect(hissEnv);
    hissEnv.connect(outGain);

    const endT = startSec + 0.40 * dMul;
    metalA.start(startSec);
    metalA.stop(startSec + 0.13 * dMul);
    metalB.start(startSec);
    metalB.stop(startSec + 0.11 * dMul);
    boltSrc.start(startSec, 0, 0.055);
    hissSrc.start(startSec, v.u2 * 1.5, 0.40 * dMul);

    registerVoice({
      category: 'stageSep',
      priority: 3,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [hissSrc, metalA, metalB, boltSrc],
      nodes: [
        outGain, airLp, panner,
        metalA, metalAEnv,
        metalB, metalBEnv,
        boltSrc, boltBp, boltEnv,
        hissSrc, hissHp, hissEnv,
      ],
    });
  }

  // Synthesize Patriot PAC-3 ACM Divert Thruster Squib: crisp dry-gas staccato POP
  function synthAcmSquib(startSec, distM, pan, strength, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 2)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.93 + v.u1 * 0.14);
    const str = clamp(strength, 0.35, 1.35);
    const distGain = distanceAttenuation(distM, 110.0, 1.0, 0.02) * str;
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // Dry-gas impulse pop
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(safeFreq(430.0 * pMul, sr), startSec);
    popOsc.frequency.exponentialRampToValueAtTime(safeFreq(135.0 * pMul, sr), startSec + 0.026);
    const popEnv = ctx.createGain();
    popEnv.gain.setValueAtTime(1e-4, startSec);
    popEnv.gain.linearRampToValueAtTime(0.46, startSec + 0.0015);
    popEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.032);

    // Crisp micro-rocket nozzle spit
    const spitSrc = ctx.createBufferSource();
    spitSrc.buffer = noiseBank.whiteBuf;
    spitSrc.playbackRate.setValueAtTime(clamp(1.25 * pMul, 0.6, 2.5), startSec);
    const spitBp = ctx.createBiquadFilter();
    spitBp.type = 'bandpass';
    spitBp.frequency.setValueAtTime(safeFreq((2100.0 + v.u2 * 950.0) * pMul, sr), startSec);
    spitBp.Q.setValueAtTime(1.4, startSec);
    const spitEnv = ctx.createGain();
    spitEnv.gain.setValueAtTime(1e-4, startSec);
    spitEnv.gain.linearRampToValueAtTime(0.54, startSec + 0.002);
    spitEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.052);
    spitEnv.gain.setValueAtTime(0.0, startSec + 0.056);

    popOsc.connect(popEnv);
    popEnv.connect(outGain);
    spitSrc.connect(spitBp);
    spitBp.connect(spitEnv);
    spitEnv.connect(outGain);

    const endT = startSec + 0.062;
    popOsc.start(startSec);
    popOsc.stop(startSec + 0.038);
    spitSrc.start(startSec, v.u3 * 2.2, 0.060);

    registerVoice({
      category: 'acm',
      priority: 2,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [spitSrc, popOsc],
      nodes: [outGain, airLp, panner, popOsc, popEnv, spitSrc, spitBp, spitEnv],
    });
  }

  // Synthesize 30 mm Rotary CIWS Autocannon Burst: 50-75 Hz pulse-train BRRRT + distant sea echo
  function synthCiwsBurst(startSec, distM, pan, durationSec, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 3)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.96 + v.u1 * 0.08);
    const dMul = durationScaleForTimeScale();
    const burstDur = clamp(durationSec, 0.12, 1.5) * dMul;
    const echoTailDur = 0.44 * dMul;
    const totalDur = burstDur + echoTailDur;

    const distGain = distanceAttenuation(distM, 240.0, 0.88, 0.05);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    airLp.Q.setValueAtTime(0.707, startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // 50-75 Hz rotary barrel firing rate (3,000-4,500 rpm)
    const pulseRateHz = clamp((56.0 + v.u2 * 16.0) * pMul, 46.0, 82.0);

    // 1) Rotary pulse-train buzz core (sawtooth through resonant gun-breech formant)
    const buzzOsc = ctx.createOscillator();
    buzzOsc.type = 'sawtooth';
    buzzOsc.frequency.setValueAtTime(safeFreq(pulseRateHz, sr), startSec);
    const buzzBp = ctx.createBiquadFilter();
    buzzBp.type = 'bandpass';
    buzzBp.frequency.setValueAtTime(safeFreq(860.0 * pMul, sr), startSec);
    buzzBp.Q.setValueAtTime(1.5, startSec);
    const buzzEnv = ctx.createGain();
    buzzEnv.gain.setValueAtTime(1e-4, startSec);
    buzzEnv.gain.linearRampToValueAtTime(0.56, startSec + 0.012);
    buzzEnv.gain.setValueAtTime(0.52, startSec + Math.max(0.02, burstDur - 0.025));
    buzzEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + burstDur + 0.02);
    buzzEnv.gain.setValueAtTime(0.0, startSec + burstDur + 0.03);

    // 2) Low-end rotary breech thump (50-75 Hz body)
    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = 'square';
    thumpOsc.frequency.setValueAtTime(safeFreq(pulseRateHz, sr), startSec);
    const thumpLp = ctx.createBiquadFilter();
    thumpLp.type = 'lowpass';
    thumpLp.frequency.setValueAtTime(safeFreq(185.0 * pMul, sr), startSec);
    thumpLp.Q.setValueAtTime(0.9, startSec);
    const thumpEnv = ctx.createGain();
    thumpEnv.gain.setValueAtTime(1e-4, startSec);
    thumpEnv.gain.linearRampToValueAtTime(0.32, startSec + 0.012);
    thumpEnv.gain.setValueAtTime(0.30, startSec + Math.max(0.02, burstDur - 0.025));
    thumpEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + burstDur + 0.02);
    thumpEnv.gain.setValueAtTime(0.0, startSec + burstDur + 0.03);

    // 3) Gated broadband 30 mm muzzle-blast tear modulated at pulseRateHz
    const muzzleSrc = ctx.createBufferSource();
    muzzleSrc.buffer = noiseBank.whiteBuf;
    muzzleSrc.loop = true;
    const muzzleBp = ctx.createBiquadFilter();
    muzzleBp.type = 'bandpass';
    muzzleBp.frequency.setValueAtTime(safeFreq(1750.0 * pMul, sr), startSec);
    muzzleBp.Q.setValueAtTime(0.85, startSec);
    const muzzleGate = ctx.createGain();
    muzzleGate.gain.setValueAtTime(0.55, startSec);
    const gateLfo = ctx.createOscillator();
    gateLfo.type = 'sawtooth';
    gateLfo.frequency.setValueAtTime(safeFreq(pulseRateHz, sr), startSec);
    const gateDepth = ctx.createGain();
    gateDepth.gain.setValueAtTime(0.42, startSec);
    gateLfo.connect(gateDepth);
    gateDepth.connect(muzzleGate.gain);

    const muzzleEnv = ctx.createGain();
    muzzleEnv.gain.setValueAtTime(1e-4, startSec);
    muzzleEnv.gain.linearRampToValueAtTime(0.48, startSec + 0.01);
    muzzleEnv.gain.setValueAtTime(0.44, startSec + Math.max(0.02, burstDur - 0.02));
    muzzleEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + burstDur + 0.025);
    muzzleEnv.gain.setValueAtTime(0.0, startSec + burstDur + 0.035);

    // 4) Distant open-water / coastal ridge rolling echo tail
    const echoStart = startSec + Math.min(0.14, burstDur * 0.45);
    const echoSrc = ctx.createBufferSource();
    echoSrc.buffer = noiseBank.pinkBuf;
    echoSrc.loop = true;
    const echoLp = ctx.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.setValueAtTime(safeFreq(620.0 * pMul, sr), echoStart);
    echoLp.frequency.exponentialRampToValueAtTime(safeFreq(220.0 * pMul, sr), startSec + totalDur);
    const echoEnv = ctx.createGain();
    echoEnv.gain.setValueAtTime(1e-4, echoStart);
    echoEnv.gain.linearRampToValueAtTime(0.19, echoStart + 0.06);
    echoEnv.gain.setValueAtTime(0.16, startSec + burstDur);
    echoEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + totalDur);
    echoEnv.gain.setValueAtTime(0.0, startSec + totalDur + 0.015);

    buzzOsc.connect(buzzBp);
    buzzBp.connect(buzzEnv);
    buzzEnv.connect(outGain);
    thumpOsc.connect(thumpLp);
    thumpLp.connect(thumpEnv);
    thumpEnv.connect(outGain);
    muzzleSrc.connect(muzzleBp);
    muzzleBp.connect(muzzleGate);
    muzzleGate.connect(muzzleEnv);
    muzzleEnv.connect(outGain);
    echoSrc.connect(echoLp);
    echoLp.connect(echoEnv);
    echoEnv.connect(outGain);

    const stopBurstT = startSec + burstDur + 0.04;
    const endT = startSec + totalDur + 0.03;
    buzzOsc.start(startSec);
    buzzOsc.stop(stopBurstT);
    thumpOsc.start(startSec);
    thumpOsc.stop(stopBurstT);
    gateLfo.start(startSec);
    gateLfo.stop(stopBurstT);
    muzzleSrc.start(startSec, v.u3 * 1.4, burstDur + 0.045);
    echoSrc.start(echoStart, v.u1 * 1.8, Math.max(0.1, endT - echoStart));

    registerVoice({
      category: 'ciws',
      priority: 3,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [echoSrc, muzzleSrc, buzzOsc, thumpOsc, gateLfo],
      nodes: [
        outGain, airLp, panner,
        buzzOsc, buzzBp, buzzEnv,
        thumpOsc, thumpLp, thumpEnv,
        muzzleSrc, muzzleBp, muzzleGate, gateLfo, gateDepth, muzzleEnv,
        echoSrc, echoLp, echoEnv,
      ],
    });
  }

  // Synthesize Oreshnik MIRV Deploy: subtle pressurized bay pop + 6 staggered crisp pyrotechnic ticks
  function synthMirvDeploy(startSec, distM, altitudeM, pan, count, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    if (!enforcePolyphonyCap(startSec, 3)) return;

    const sr = noiseBank.sampleRate;
    const pMul = pitchForTimeScale() * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale();
    const tickCount = clamp(Math.round(finite(count, 6)), 1, 12);
    // Keep surgical clarity when camera follows near apogee while scaling down with thin air
    const atmoFloor = distM < 450 ? 0.36 : 0.14;
    const atmoScale = Math.max(atmoFloor, computeAtmosphericDensityFactor(altitudeM));
    const distGain = distanceAttenuation(distM, 180.0, 0.90, 0.04) * atmoScale;
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    // 1) Subtle pressurized payload bay fairing pop
    const bayOsc = ctx.createOscillator();
    bayOsc.type = 'triangle';
    bayOsc.frequency.setValueAtTime(safeFreq(195.0 * pMul, sr), startSec);
    bayOsc.frequency.exponentialRampToValueAtTime(safeFreq(58.0 * pMul, sr), startSec + 0.068 * dMul);
    const bayEnv = ctx.createGain();
    bayEnv.gain.setValueAtTime(1e-4, startSec);
    bayEnv.gain.linearRampToValueAtTime(0.36, startSec + 0.003);
    bayEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.085 * dMul);

    // Subtle cold-gas fairing vent hiss
    const ventSrc = ctx.createBufferSource();
    ventSrc.buffer = noiseBank.pinkBuf;
    const ventHp = ctx.createBiquadFilter();
    ventHp.type = 'highpass';
    ventHp.frequency.setValueAtTime(safeFreq(1850.0, sr), startSec);
    const ventEnv = ctx.createGain();
    ventEnv.gain.setValueAtTime(1e-4, startSec);
    ventEnv.gain.linearRampToValueAtTime(0.16, startSec + 0.012);
    ventEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.24 * dMul);
    ventEnv.gain.setValueAtTime(0.0, startSec + 0.26 * dMul);

    // 2) 6 staggered crisp pyrotechnic separation ticks (single economical source pair)
    const tickOsc = ctx.createOscillator();
    tickOsc.type = 'sine';
    const tickOscEnv = ctx.createGain();
    tickOscEnv.gain.setValueAtTime(0.0, startSec);

    const tickNoiseSrc = ctx.createBufferSource();
    tickNoiseSrc.buffer = noiseBank.whiteBuf;
    tickNoiseSrc.loop = true;
    const tickNoiseBp = ctx.createBiquadFilter();
    tickNoiseBp.type = 'bandpass';
    tickNoiseBp.frequency.setValueAtTime(safeFreq(2900.0 * pMul, sr), startSec);
    tickNoiseBp.Q.setValueAtTime(2.2, startSec);
    const tickNoiseEnv = ctx.createGain();
    tickNoiseEnv.gain.setValueAtTime(0.0, startSec);

    const stepSec = 0.084 * dMul;
    let lastTickEnd = startSec + 0.26 * dMul;
    const baseSalt = Math.round(v.u2 * 10000);
    for (let k = 0; k < tickCount; k++) {
      const jitter = (hashSeed(sessionSeed ^ baseSalt, k * 7 + 3) - 0.5) * 0.018 * dMul;
      const tk = startSec + (0.048 * dMul) + k * stepSec + jitter;
      const freqStep = (2150.0 + k * 145.0 + hashSeed(sessionSeed, k * 11 + 5) * 280.0) * pMul;
      tickOsc.frequency.setValueAtTime(safeFreq(freqStep, sr), tk);
      tickOsc.frequency.exponentialRampToValueAtTime(safeFreq(freqStep * 0.72, sr), tk + 0.022);

      tickOscEnv.gain.setValueAtTime(1e-4, tk);
      tickOscEnv.gain.linearRampToValueAtTime(0.24, tk + 0.0015);
      tickOscEnv.gain.exponentialRampToValueAtTime(1e-4, tk + 0.024);
      tickOscEnv.gain.setValueAtTime(0.0, tk + 0.026);

      tickNoiseEnv.gain.setValueAtTime(1e-4, tk);
      tickNoiseEnv.gain.linearRampToValueAtTime(0.36, tk + 0.0015);
      tickNoiseEnv.gain.exponentialRampToValueAtTime(1e-4, tk + 0.022);
      tickNoiseEnv.gain.setValueAtTime(0.0, tk + 0.025);

      lastTickEnd = Math.max(lastTickEnd, tk + 0.032);
    }

    bayOsc.connect(bayEnv);
    bayEnv.connect(outGain);
    ventSrc.connect(ventHp);
    ventHp.connect(ventEnv);
    ventEnv.connect(outGain);
    tickOsc.connect(tickOscEnv);
    tickOscEnv.connect(outGain);
    tickNoiseSrc.connect(tickNoiseBp);
    tickNoiseBp.connect(tickNoiseEnv);
    tickNoiseEnv.connect(outGain);

    const endT = lastTickEnd + 0.02;
    bayOsc.start(startSec);
    bayOsc.stop(startSec + 0.10 * dMul);
    ventSrc.start(startSec, v.u3 * 1.5, 0.28 * dMul);
    tickOsc.start(startSec);
    tickOsc.stop(endT);
    tickNoiseSrc.start(startSec, v.u1 * 1.2, Math.max(0.1, endT - startSec));

    registerVoice({
      category: 'mirv',
      priority: 3,
      startTime: startSec,
      endTime: endT,
      outGain,
      sources: [tickNoiseSrc, tickOsc, ventSrc, bayOsc],
      nodes: [
        outGain, airLp, panner,
        bayOsc, bayEnv,
        ventSrc, ventHp, ventEnv,
        tickOsc, tickOscEnv,
        tickNoiseSrc, tickNoiseBp, tickNoiseEnv,
      ],
    });
  }

  // Synthesize Impact Profiles (Speed-of-Sound arrival + Distance LPF + Stereo Pan)
  function synthImpact(startSec, kindNorm, distM, pan, scale, tier, v) {
    if (!ctx || !noiseBank || !sfxBus) return;
    const priority = (kindNorm === 'nuclear' || kindNorm === 'h2k') ? 5 : 4;
    if (!enforcePolyphonyCap(startSec, priority)) return;

    const sr = noiseBank.sampleRate;
    const scl = clamp(scale, 0.35, 3.0);
    const tierVal = clamp(tier, 1, 3);
    const pMul = pitchForTimeScale() * (0.97 + v.u1 * 0.06);
    const dMul = durationScaleForTimeScale();
    const airCut = computeAirAbsorptionCutoffHz(distM);

    const refDist = kindNorm === 'nuclear'
      ? (620.0 + tierVal * 120.0)
      : (kindNorm === 'cluster' ? 170.0 : 280.0 * Math.sqrt(scl));
    const rolloff = kindNorm === 'nuclear' ? 0.76 : 0.88;
    const floorG = kindNorm === 'nuclear' ? 0.14 : (kindNorm === 'cluster' ? 0.03 : 0.06);
    const distGain = distanceAttenuation(distM, refDist, rolloff, floorG) * clamp(0.75 + 0.25 * scl, 0.55, 1.3);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(distGain, startSec);
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(safeFreq(airCut, sr), startSec);
    airLp.Q.setValueAtTime(0.707, startSec);
    const panner = createPannerNode(pan, startSec);
    outGain.connect(airLp);
    airLp.connect(panner);
    panner.connect(sfxBus);

    const sources = [];
    const nodes = [outGain, airLp, panner];
    let totalDur = 1.2 * dMul;

    if (kindNorm === 'h2k') {
      // H2K Supersonic Midair SNAP + Metallic Shrapnel Whistle
      totalDur = 0.95 * dMul;

      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = noiseBank.nWaveBuf;
      snapSrc.playbackRate.setValueAtTime(clamp(1.45 * pMul, 0.5, 2.6), startSec);
      const snapEnv = ctx.createGain();
      snapEnv.gain.setValueAtTime(0.88, startSec);
      snapEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.08 * dMul);
      snapSrc.connect(snapEnv);
      snapEnv.connect(outGain);
      snapSrc.start(startSec, 0, 0.085);
      sources.push(snapSrc);
      nodes.push(snapSrc, snapEnv);

      const punchOsc = ctx.createOscillator();
      punchOsc.type = 'sine';
      punchOsc.frequency.setValueAtTime(safeFreq(235.0 * pMul, sr), startSec);
      punchOsc.frequency.exponentialRampToValueAtTime(safeFreq(48.0 * pMul, sr), startSec + 0.16 * dMul);
      const punchEnv = ctx.createGain();
      punchEnv.gain.setValueAtTime(1e-4, startSec);
      punchEnv.gain.linearRampToValueAtTime(0.66, startSec + 0.002);
      punchEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.22 * dMul);
      punchOsc.connect(punchEnv);
      punchEnv.connect(outGain);
      punchOsc.start(startSec);
      punchOsc.stop(startSec + 0.24 * dMul);
      sources.push(punchOsc);
      nodes.push(punchOsc, punchEnv);

      // Metallic shrapnel whistle (Doppler-falling twin partials)
      const wh1 = ctx.createOscillator();
      wh1.type = 'sine';
      wh1.frequency.setValueAtTime(safeFreq((2650.0 + v.u2 * 500.0) * pMul, sr), startSec + 0.015);
      wh1.frequency.exponentialRampToValueAtTime(safeFreq(1120.0 * pMul, sr), startSec + 0.42 * dMul);
      const wh1Env = ctx.createGain();
      wh1Env.gain.setValueAtTime(1e-4, startSec + 0.015);
      wh1Env.gain.linearRampToValueAtTime(0.14, startSec + 0.032);
      wh1Env.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.44 * dMul);
      wh1.connect(wh1Env);
      wh1Env.connect(outGain);
      wh1.start(startSec + 0.015);
      wh1.stop(startSec + 0.46 * dMul);
      sources.push(wh1);
      nodes.push(wh1, wh1Env);

      const wh2 = ctx.createOscillator();
      wh2.type = 'triangle';
      wh2.frequency.setValueAtTime(safeFreq((3750.0 + v.u3 * 650.0) * pMul, sr), startSec + 0.03);
      wh2.frequency.exponentialRampToValueAtTime(safeFreq(1650.0 * pMul, sr), startSec + 0.36 * dMul);
      const wh2Env = ctx.createGain();
      wh2Env.gain.setValueAtTime(1e-4, startSec + 0.03);
      wh2Env.gain.linearRampToValueAtTime(0.08, startSec + 0.048);
      wh2Env.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.38 * dMul);
      wh2.connect(wh2Env);
      wh2Env.connect(outGain);
      wh2.start(startSec + 0.03);
      wh2.stop(startSec + 0.40 * dMul);
      sources.push(wh2);
      nodes.push(wh2, wh2Env);

      // High-velocity fragmentation scatter
      const fragSrc = ctx.createBufferSource();
      fragSrc.buffer = noiseBank.crackleBuf;
      const fragBp = ctx.createBiquadFilter();
      fragBp.type = 'bandpass';
      fragBp.frequency.setValueAtTime(safeFreq(2400.0 * pMul, sr), startSec);
      fragBp.frequency.exponentialRampToValueAtTime(safeFreq(780.0 * pMul, sr), startSec + 0.72 * dMul);
      fragBp.Q.setValueAtTime(0.95, startSec);
      const fragEnv = ctx.createGain();
      fragEnv.gain.setValueAtTime(1e-4, startSec);
      fragEnv.gain.linearRampToValueAtTime(0.46, startSec + 0.008);
      fragEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.85 * dMul);
      fragEnv.gain.setValueAtTime(0.0, startSec + 0.88 * dMul);
      fragSrc.connect(fragBp);
      fragBp.connect(fragEnv);
      fragEnv.connect(outGain);
      fragSrc.start(startSec, v.u2 * 1.1, 0.90 * dMul);
      sources.push(fragSrc);
      nodes.push(fragSrc, fragBp, fragEnv);
    } else if (kindNorm === 'nuclear') {
      // Nuclear: Blistering N-Wave Crack + Chest-Thumping Sub-Bass + Rolling Atmospheric Thunder
      const nukeDur = (3.6 + tierVal * 0.45) * dMul;
      totalDur = nukeDur + 0.1;

      const nWaveSrc = ctx.createBufferSource();
      nWaveSrc.buffer = noiseBank.nWaveBuf;
      nWaveSrc.playbackRate.setValueAtTime(clamp(0.88 * pMul, 0.4, 1.8), startSec);
      const nWaveEnv = ctx.createGain();
      nWaveEnv.gain.setValueAtTime(0.92, startSec);
      nWaveEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.085);
      nWaveSrc.connect(nWaveEnv);
      nWaveEnv.connect(outGain);
      nWaveSrc.start(startSec, 0, 0.085);
      sources.push(nWaveSrc);
      nodes.push(nWaveSrc, nWaveEnv);

      // Chest-thumping sub-bass overpressure boom (28-58 Hz)
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(safeFreq(84.0 * pMul, sr), startSec);
      subOsc.frequency.exponentialRampToValueAtTime(safeFreq(28.0 * pMul, sr), startSec + 0.65 * dMul);
      const subEnv = ctx.createGain();
      subEnv.gain.setValueAtTime(1e-4, startSec);
      subEnv.gain.linearRampToValueAtTime(0.85, startSec + 0.008);
      subEnv.gain.exponentialRampToValueAtTime(0.24, startSec + 0.75 * dMul);
      subEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 2.2 * dMul);
      subEnv.gain.setValueAtTime(0.0, startSec + 2.25 * dMul);
      subOsc.connect(subEnv);
      subEnv.connect(outGain);
      subOsc.start(startSec);
      subOsc.stop(startSec + 2.3 * dMul);
      sources.push(subOsc);
      nodes.push(subOsc, subEnv);

      // Rolling sub-bass atmospheric thunder
      const thunderLow = ctx.createBufferSource();
      thunderLow.buffer = noiseBank.brownBuf;
      thunderLow.loop = true;
      const thLowLp = ctx.createBiquadFilter();
      thLowLp.type = 'lowpass';
      thLowLp.frequency.setValueAtTime(safeFreq(180.0, sr), startSec);
      thLowLp.frequency.exponentialRampToValueAtTime(safeFreq(52.0, sr), startSec + nukeDur);
      const thLowEnv = ctx.createGain();
      thLowEnv.gain.setValueAtTime(1e-4, startSec);
      thLowEnv.gain.linearRampToValueAtTime(0.76, startSec + 0.05);
      thLowEnv.gain.linearRampToValueAtTime(0.56, startSec + 0.55 * dMul);
      thLowEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + nukeDur);
      thLowEnv.gain.setValueAtTime(0.0, startSec + nukeDur + 0.02);
      thunderLow.connect(thLowLp);
      thLowLp.connect(thLowEnv);
      thLowEnv.connect(outGain);
      thunderLow.start(startSec, v.u1 * 1.5, nukeDur + 0.05);
      sources.push(thunderLow);
      nodes.push(thunderLow, thLowLp, thLowEnv);

      // Broadband shockwave rumble tail
      const roarSrc = ctx.createBufferSource();
      roarSrc.buffer = noiseBank.pinkBuf;
      roarSrc.loop = true;
      const roarBp = ctx.createBiquadFilter();
      roarBp.type = 'bandpass';
      roarBp.frequency.setValueAtTime(safeFreq(420.0 * pMul, sr), startSec);
      roarBp.frequency.exponentialRampToValueAtTime(safeFreq(95.0 * pMul, sr), startSec + nukeDur * 0.9);
      roarBp.Q.setValueAtTime(0.75, startSec);
      const roarEnv = ctx.createGain();
      roarEnv.gain.setValueAtTime(1e-4, startSec);
      roarEnv.gain.linearRampToValueAtTime(0.58, startSec + 0.025);
      roarEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + nukeDur * 0.92);
      roarEnv.gain.setValueAtTime(0.0, startSec + nukeDur * 0.94);
      roarSrc.connect(roarBp);
      roarBp.connect(roarEnv);
      roarEnv.connect(outGain);
      roarSrc.start(startSec, v.u2 * 1.8, nukeDur);
      sources.push(roarSrc);
      nodes.push(roarSrc, roarBp, roarEnv);
    } else if (kindNorm === 'focused') {
      // FocusedJet: Piercing Metallic Plasma SNAP + Supersonic Whip + Molten Hiss
      totalDur = 1.05 * dMul;

      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = noiseBank.nWaveBuf;
      snapSrc.playbackRate.setValueAtTime(clamp(1.75 * pMul, 0.6, 3.0), startSec);
      const snapHp = ctx.createBiquadFilter();
      snapHp.type = 'highpass';
      snapHp.frequency.setValueAtTime(safeFreq(650.0, sr), startSec);
      const snapEnv = ctx.createGain();
      snapEnv.gain.setValueAtTime(0.84, startSec);
      snapEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.07 * dMul);
      snapSrc.connect(snapHp);
      snapHp.connect(snapEnv);
      snapEnv.connect(outGain);
      snapSrc.start(startSec, 0, 0.08);
      sources.push(snapSrc);
      nodes.push(snapSrc, snapHp, snapEnv);

      // Supersonic plasma lance whip sweep
      const whipOsc = ctx.createOscillator();
      whipOsc.type = 'sawtooth';
      whipOsc.frequency.setValueAtTime(safeFreq(1850.0 * pMul, sr), startSec);
      whipOsc.frequency.exponentialRampToValueAtTime(safeFreq(220.0 * pMul, sr), startSec + 0.16 * dMul);
      const whipBp = ctx.createBiquadFilter();
      whipBp.type = 'bandpass';
      whipBp.frequency.setValueAtTime(safeFreq(2400.0 * pMul, sr), startSec);
      whipBp.frequency.exponentialRampToValueAtTime(safeFreq(520.0 * pMul, sr), startSec + 0.18 * dMul);
      whipBp.Q.setValueAtTime(3.2, startSec);
      const whipEnv = ctx.createGain();
      whipEnv.gain.setValueAtTime(1e-4, startSec);
      whipEnv.gain.linearRampToValueAtTime(0.42, startSec + 0.004);
      whipEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.21 * dMul);
      whipOsc.connect(whipBp);
      whipBp.connect(whipEnv);
      whipEnv.connect(outGain);
      whipOsc.start(startSec);
      whipOsc.stop(startSec + 0.23 * dMul);
      sources.push(whipOsc);
      nodes.push(whipOsc, whipBp, whipEnv);

      // Shaped-charge punch
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(safeFreq(200.0 * pMul, sr), startSec);
      subOsc.frequency.exponentialRampToValueAtTime(safeFreq(45.0 * pMul, sr), startSec + 0.14 * dMul);
      const subEnv = ctx.createGain();
      subEnv.gain.setValueAtTime(1e-4, startSec);
      subEnv.gain.linearRampToValueAtTime(0.58, startSec + 0.003);
      subEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.22 * dMul);
      subOsc.connect(subEnv);
      subEnv.connect(outGain);
      subOsc.start(startSec);
      subOsc.stop(startSec + 0.24 * dMul);
      sources.push(subOsc);
      nodes.push(subOsc, subEnv);

      // Molten plasma impact hiss
      const hissSrc = ctx.createBufferSource();
      hissSrc.buffer = noiseBank.crackleBuf;
      const hissBp = ctx.createBiquadFilter();
      hissBp.type = 'bandpass';
      hissBp.frequency.setValueAtTime(safeFreq(3100.0 * pMul, sr), startSec);
      hissBp.frequency.exponentialRampToValueAtTime(safeFreq(1150.0 * pMul, sr), startSec + 0.85 * dMul);
      hissBp.Q.setValueAtTime(1.0, startSec);
      const hissEnv = ctx.createGain();
      hissEnv.gain.setValueAtTime(1e-4, startSec);
      hissEnv.gain.linearRampToValueAtTime(0.36, startSec + 0.012);
      hissEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.92 * dMul);
      hissEnv.gain.setValueAtTime(0.0, startSec + 0.96 * dMul);
      hissSrc.connect(hissBp);
      hissBp.connect(hissEnv);
      hissEnv.connect(outGain);
      hissSrc.start(startSec, v.u3 * 1.2, 0.98 * dMul);
      sources.push(hissSrc);
      nodes.push(hissSrc, hissBp, hissEnv);
    } else if (kindNorm === 'thermobaric') {
      // Thermobaric: Double-pulse fuel-air blast + heavy vacuum overpressure thump
      totalDur = 2.15 * dMul;
      const t2 = startSec + 0.13 * dMul;

      // Pulse 1: dispersal charge pop
      const p1Src = ctx.createBufferSource();
      p1Src.buffer = noiseBank.nWaveBuf;
      const p1Env = ctx.createGain();
      p1Env.gain.setValueAtTime(0.55, startSec);
      p1Env.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.075);
      p1Src.connect(p1Env);
      p1Env.connect(outGain);
      p1Src.start(startSec, 0, 0.08);
      sources.push(p1Src);
      nodes.push(p1Src, p1Env);

      // Pulse 2: deep fuel-air vacuum thump
      const vacOsc = ctx.createOscillator();
      vacOsc.type = 'sine';
      vacOsc.frequency.setValueAtTime(safeFreq(82.0 * pMul, sr), t2);
      vacOsc.frequency.exponentialRampToValueAtTime(safeFreq(27.0 * pMul, sr), t2 + 0.45 * dMul);
      const vacEnv = ctx.createGain();
      vacEnv.gain.setValueAtTime(1e-4, t2);
      vacEnv.gain.linearRampToValueAtTime(0.84, t2 + 0.014);
      vacEnv.gain.exponentialRampToValueAtTime(1e-4, t2 + 0.95 * dMul);
      vacOsc.connect(vacEnv);
      vacEnv.connect(outGain);
      vacOsc.start(t2);
      vacOsc.stop(t2 + 1.0 * dMul);
      sources.push(vacOsc);
      nodes.push(vacOsc, vacEnv);

      const rushSrc = ctx.createBufferSource();
      rushSrc.buffer = noiseBank.brownBuf;
      const rushLp = ctx.createBiquadFilter();
      rushLp.type = 'lowpass';
      rushLp.frequency.setValueAtTime(safeFreq(260.0 * pMul, sr), t2);
      rushLp.frequency.exponentialRampToValueAtTime(safeFreq(70.0 * pMul, sr), t2 + 1.8 * dMul);
      const rushEnv = ctx.createGain();
      rushEnv.gain.setValueAtTime(1e-4, t2);
      rushEnv.gain.linearRampToValueAtTime(0.72, t2 + 0.04);
      rushEnv.gain.exponentialRampToValueAtTime(1e-4, t2 + 1.88 * dMul);
      rushEnv.gain.setValueAtTime(0.0, t2 + 1.92 * dMul);
      rushSrc.connect(rushLp);
      rushLp.connect(rushEnv);
      rushEnv.connect(outGain);
      rushSrc.start(t2, v.u2 * 1.4, 1.94 * dMul);
      sources.push(rushSrc);
      nodes.push(rushSrc, rushLp, rushEnv);
    } else if (kindNorm === 'cluster') {
      // Cluster submunition: crisp staccato micro-crack + debris/spray burst
      totalDur = 0.48 * dMul;

      const popSrc = ctx.createBufferSource();
      popSrc.buffer = noiseBank.nWaveBuf;
      popSrc.playbackRate.setValueAtTime(clamp((1.35 + v.u2 * 0.35) * pMul, 0.6, 2.8), startSec);
      const popEnv = ctx.createGain();
      popEnv.gain.setValueAtTime(0.58, startSec);
      popEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.065);
      popSrc.connect(popEnv);
      popEnv.connect(outGain);
      popSrc.start(startSec, 0, 0.07);
      sources.push(popSrc);
      nodes.push(popSrc, popEnv);

      const tailSrc = ctx.createBufferSource();
      tailSrc.buffer = noiseBank.pinkBuf;
      const tailBp = ctx.createBiquadFilter();
      tailBp.type = 'bandpass';
      tailBp.frequency.setValueAtTime(safeFreq((920.0 + v.u3 * 450.0) * pMul, sr), startSec);
      tailBp.Q.setValueAtTime(1.1, startSec);
      const tailEnv = ctx.createGain();
      tailEnv.gain.setValueAtTime(1e-4, startSec);
      tailEnv.gain.linearRampToValueAtTime(0.36, startSec + 0.008);
      tailEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.38 * dMul);
      tailEnv.gain.setValueAtTime(0.0, startSec + 0.40 * dMul);
      tailSrc.connect(tailBp);
      tailBp.connect(tailEnv);
      tailEnv.connect(outGain);
      tailSrc.start(startSec, v.u1 * 2.1, 0.42 * dMul);
      sources.push(tailSrc);
      nodes.push(tailSrc, tailBp, tailEnv);
    } else if (kindNorm === 'barge') {
      // Barge / Naval Wreck Crunch: heavy steel hull crunch + tearing metal groan + splash
      totalDur = 1.45 * dMul;

      const hullOsc = ctx.createOscillator();
      hullOsc.type = 'triangle';
      hullOsc.frequency.setValueAtTime(safeFreq(135.0 * pMul, sr), startSec);
      hullOsc.frequency.exponentialRampToValueAtTime(safeFreq(38.0 * pMul, sr), startSec + 0.32 * dMul);
      const hullEnv = ctx.createGain();
      hullEnv.gain.setValueAtTime(1e-4, startSec);
      hullEnv.gain.linearRampToValueAtTime(0.68, startSec + 0.006);
      hullEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.55 * dMul);
      hullOsc.connect(hullEnv);
      hullEnv.connect(outGain);
      hullOsc.start(startSec);
      hullOsc.stop(startSec + 0.58 * dMul);
      sources.push(hullOsc);
      nodes.push(hullOsc, hullEnv);

      // Resonant torn steel crunch
      const steelSrc = ctx.createBufferSource();
      steelSrc.buffer = noiseBank.crackleBuf;
      const steelBp = ctx.createBiquadFilter();
      steelBp.type = 'bandpass';
      steelBp.frequency.setValueAtTime(safeFreq(780.0 * pMul, sr), startSec);
      steelBp.frequency.exponentialRampToValueAtTime(safeFreq(310.0 * pMul, sr), startSec + 0.9 * dMul);
      steelBp.Q.setValueAtTime(4.8, startSec);
      const steelEnv = ctx.createGain();
      steelEnv.gain.setValueAtTime(1e-4, startSec);
      steelEnv.gain.linearRampToValueAtTime(0.56, startSec + 0.015);
      steelEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.05 * dMul);
      steelEnv.gain.setValueAtTime(0.0, startSec + 1.08 * dMul);
      steelSrc.connect(steelBp);
      steelBp.connect(steelEnv);
      steelEnv.connect(outGain);
      steelSrc.start(startSec, v.u2 * 1.1, 1.10 * dMul);
      sources.push(steelSrc);
      nodes.push(steelSrc, steelBp, steelEnv);

      // Hull water shudder & spray
      const spraySrc = ctx.createBufferSource();
      spraySrc.buffer = noiseBank.pinkBuf;
      const sprayLp = ctx.createBiquadFilter();
      sprayLp.type = 'lowpass';
      sprayLp.frequency.setValueAtTime(safeFreq(950.0, sr), startSec);
      const sprayEnv = ctx.createGain();
      sprayEnv.gain.setValueAtTime(1e-4, startSec);
      sprayEnv.gain.linearRampToValueAtTime(0.42, startSec + 0.04);
      sprayEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 1.35 * dMul);
      sprayEnv.gain.setValueAtTime(0.0, startSec + 1.38 * dMul);
      spraySrc.connect(sprayLp);
      sprayLp.connect(sprayEnv);
      sprayEnv.connect(outGain);
      spraySrc.start(startSec, v.u3 * 1.5, 1.40 * dMul);
      sources.push(spraySrc);
      nodes.push(spraySrc, sprayLp, sprayEnv);
    } else {
      // Conventional HE / Splash: crisp blast crack + rolling blast body + debris/water patter
      const isSplash = kindNorm === 'splash';
      totalDur = (isSplash ? 1.15 : 1.55) * dMul;

      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = noiseBank.nWaveBuf;
      crackSrc.playbackRate.setValueAtTime(clamp((isSplash ? 0.9 : 1.15) * pMul, 0.5, 2.2), startSec);
      const crackEnv = ctx.createGain();
      crackEnv.gain.setValueAtTime(isSplash ? 0.35 : 0.78, startSec);
      crackEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.08);
      crackSrc.connect(crackEnv);
      crackEnv.connect(outGain);
      crackSrc.start(startSec, 0, 0.085);
      sources.push(crackSrc);
      nodes.push(crackSrc, crackEnv);

      // Broadband supersonic shockwave tear (carries near-field high-frequency snap, absorbed cleanly over distance)
      const shockTearSrc = ctx.createBufferSource();
      shockTearSrc.buffer = noiseBank.whiteBuf;
      const shockTearHp = ctx.createBiquadFilter();
      shockTearHp.type = 'highpass';
      shockTearHp.frequency.setValueAtTime(safeFreq(isSplash ? 1100.0 : 950.0, sr), startSec);
      const shockTearEnv = ctx.createGain();
      shockTearEnv.gain.setValueAtTime(1e-4, startSec);
      shockTearEnv.gain.linearRampToValueAtTime(isSplash ? 0.42 : 0.74, startSec + 0.002);
      shockTearEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + (isSplash ? 0.24 : 0.16) * dMul);
      shockTearEnv.gain.setValueAtTime(0.0, startSec + (isSplash ? 0.26 : 0.18) * dMul);
      shockTearSrc.connect(shockTearHp);
      shockTearHp.connect(shockTearEnv);
      shockTearEnv.connect(outGain);
      shockTearSrc.start(startSec, v.u3 * 1.4, (isSplash ? 0.28 : 0.20) * dMul);
      sources.push(shockTearSrc);
      nodes.push(shockTearSrc, shockTearHp, shockTearEnv);

      const punchOsc = ctx.createOscillator();
      punchOsc.type = 'sine';
      punchOsc.frequency.setValueAtTime(safeFreq((isSplash ? 110.0 : 158.0) * pMul, sr), startSec);
      punchOsc.frequency.exponentialRampToValueAtTime(safeFreq(40.0 * pMul, sr), startSec + 0.24 * dMul);
      const punchEnv = ctx.createGain();
      punchEnv.gain.setValueAtTime(1e-4, startSec);
      punchEnv.gain.linearRampToValueAtTime(isSplash ? 0.38 : 0.68, startSec + 0.005);
      punchEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.38 * dMul);
      punchOsc.connect(punchEnv);
      punchEnv.connect(outGain);
      punchOsc.start(startSec);
      punchOsc.stop(startSec + 0.42 * dMul);
      sources.push(punchOsc);
      nodes.push(punchOsc, punchEnv);

      const bodySrc = ctx.createBufferSource();
      bodySrc.buffer = noiseBank.brownBuf;
      const bodyLp = ctx.createBiquadFilter();
      bodyLp.type = 'lowpass';
      bodyLp.frequency.setValueAtTime(safeFreq(240.0 * pMul, sr), startSec);
      bodyLp.frequency.exponentialRampToValueAtTime(safeFreq(78.0 * pMul, sr), startSec + totalDur * 0.9);
      const bodyEnv = ctx.createGain();
      bodyEnv.gain.setValueAtTime(1e-4, startSec);
      bodyEnv.gain.linearRampToValueAtTime(isSplash ? 0.42 : 0.62, startSec + 0.025);
      bodyEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + totalDur * 0.94);
      bodyEnv.gain.setValueAtTime(0.0, startSec + totalDur * 0.96);
      bodySrc.connect(bodyLp);
      bodyLp.connect(bodyEnv);
      bodyEnv.connect(outGain);
      bodySrc.start(startSec, v.u1 * 1.8, totalDur);
      sources.push(bodySrc);
      nodes.push(bodySrc, bodyLp, bodyEnv);

      const debrisSrc = ctx.createBufferSource();
      debrisSrc.buffer = noiseBank.crackleBuf;
      const debrisBp = ctx.createBiquadFilter();
      debrisBp.type = 'bandpass';
      debrisBp.frequency.setValueAtTime(safeFreq(1450.0 * pMul, sr), startSec);
      debrisBp.Q.setValueAtTime(0.9, startSec);
      const debrisEnv = ctx.createGain();
      debrisEnv.gain.setValueAtTime(1e-4, startSec);
      debrisEnv.gain.linearRampToValueAtTime(isSplash ? 0.34 : 0.28, startSec + 0.035);
      debrisEnv.gain.exponentialRampToValueAtTime(1e-4, startSec + 0.88 * dMul);
      debrisEnv.gain.setValueAtTime(0.0, startSec + 0.92 * dMul);
      debrisSrc.connect(debrisBp);
      debrisBp.connect(debrisEnv);
      debrisEnv.connect(outGain);
      debrisSrc.start(startSec, v.u2 * 1.2, 0.94 * dMul);
      sources.push(debrisSrc);
      nodes.push(debrisSrc, debrisBp, debrisEnv);
    }

    registerVoice({
      category: 'impact',
      priority,
      startTime: startSec,
      endTime: startSec + totalDur,
      outGain,
      sources,
      nodes,
    });
  }

  // --------------------------------------------------------------------------
  // Public API Methods
  // --------------------------------------------------------------------------

  function isEnabled() {
    return enabled && !disposed;
  }

  function setEnabled(nextBool, setOpts = {}) {
    if (disposed) return false;
    const target = Boolean(nextBool);
    const shouldPersist = setOpts.persistWrite !== false && persist;
    const silentPreview = Boolean(setOpts.silentPreview);
    const atTimeSec = setOpts.atTime;

    if (!target) {
      const wasEnabled = enabled;
      enabled = false;
      disarmGestureUnlock();
      if (shouldPersist) writeStoredEnabled(storageKey, false);

      // IMMEDIATE MUTE CUTOFF:
      // 1) Cancel every pending delayed launch/impact timer
      cancelAllPendingTimers();

      // 2) Ramp master gain to 0 within <= 15 ms, stop active voices & continuous beds
      if (ctx) {
        const t = resolveCtxTime(atTimeSec);
        if (masterPreGain && masterPreGain.gain) {
          try {
            masterPreGain.gain.cancelScheduledValues(t);
            const cur = isOffline ? 1.0 : finite(masterPreGain.gain.value, 1.0);
            masterPreGain.gain.setValueAtTime(cur, t);
            masterPreGain.gain.linearRampToValueAtTime(0.0, t + MUTE_RAMP_SEC);
          } catch (_) {
            // Ignore
          }
        }
        stopAllActiveVoices(t, MUTE_RAMP_SEC);
        stopFlightBedNodes(t, MUTE_RAMP_SEC);
        stopAmbienceBedNodes(t, MUTE_RAMP_SEC);
      }

      if (wasEnabled) notifyChange();
      return false;
    }

    // Opt-in / enable path (must be called from explicit user interaction click or KeyM)
    const wasEnabled = enabled;
    const hadCtx = ctx !== null;
    enabled = true;
    if (shouldPersist) writeStoredEnabled(storageKey, true);

    const activeCtx = ensureContext(true);
    if (activeCtx && masterPreGain) {
      const t = resolveCtxTime(atTimeSec);
      if (hadCtx) {
        try {
          masterPreGain.gain.cancelScheduledValues(t);
          const cur = isOffline ? 0.0 : finite(masterPreGain.gain.value, 0.0);
          masterPreGain.gain.setValueAtTime(cur, t);
          masterPreGain.gain.linearRampToValueAtTime(1.0, t + 0.010);
        } catch (_) {
          // Ignore
        }
      } else {
        try {
          masterPreGain.gain.cancelScheduledValues(t);
          masterPreGain.gain.setValueAtTime(1.0, t);
        } catch (_) {
          // Ignore
        }
      }
      if (!wasEnabled && !silentPreview) {
        playOptInPreviewPulse(hadCtx ? t + 0.011 : t + 0.002);
      }
    }

    if (!wasEnabled) notifyChange();
    return true;
  }

  function toggle(toggleOpts = {}) {
    return setEnabled(!enabled, toggleOpts);
  }

  function setPaused(nextPaused, atTimeSec) {
    if (disposed) return;
    const p = Boolean(nextPaused);
    if (p === paused) return;
    paused = p;
    if (paused) {
      pausePendingTimers();
    } else {
      resumePendingTimers();
    }
    if (ctx && pauseGain) {
      const t = resolveCtxTime(atTimeSec);
      try {
        pauseGain.gain.cancelScheduledValues(t);
        const cur = isOffline ? (paused ? 1.0 : 0.0) : finite(pauseGain.gain.value, paused ? 1.0 : 0.0);
        pauseGain.gain.setValueAtTime(cur, t);
        pauseGain.gain.linearRampToValueAtTime(paused ? 0.0 : 1.0, t + 0.025);
      } catch (_) {
        // Ignore
      }
    }
  }

  function setTimeScale(scale) {
    if (disposed) return;
    timeScale = clamp(finite(scale, 1.0), 0.1, 4.0);
  }

  function cancelPending() {
    cancelAllPendingTimers();
  }

  function triggerLaunch(params = {}) {
    if (disposed || !enabled || paused) return false;
    if (!ctx) return false;

    const atTimeSec = params.atTime;
    if (!checkCooldown('launch', LAUNCH_COOLDOWN_MS, atTimeSec)) return false;

    const missileNorm = normalizeMissileType(params.missileType);
    const isColdVls = Boolean(params.isColdVls) || missileNorm === 'kalibr';
    const isCanister = Boolean(params.isCanister) || missileNorm === 'patriot' || missileNorm === 'pantsir';

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const v = nextVariation(`launch:${missileNorm}`, params.seed);

    const baseT = resolveCtxTime(atTimeSec);

    if (isColdVls) {
      // Stage 1: Compressed-gas pneumatic THUMP
      scheduleDelayedCallback(delaySec, (offlineOffset) => {
        if (disposed || !enabled || paused || !ctx) return;
        const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
        synthKalibrColdThump(startT, distM, pan, v);
      });

      // Stage 2: +0.45 s booster ignition CRACK-WHOOSH (scaled gently by timeScale)
      const boosterLag = 0.45 / clamp(timeScale, 0.25, 2.5);
      scheduleDelayedCallback(delaySec + boosterLag, (offlineOffset) => {
        if (disposed || !enabled || paused || !ctx) return;
        const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
        synthKalibrBoosterIgnition(startT, distM, pan, v);
      });
      return true;
    }

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      if (isCanister) {
        synthCanisterLaunch(startT, distM, pan, missileNorm, v);
      } else {
        synthHeavyRocketLaunch(startT, distM, pan, missileNorm, v);
      }
    });
    return true;
  }

  function updateFlightBed(params = {}) {
    if (disposed || !enabled || !ctx || !noiseBank) return;

    const atTimeSec = params.atTime;
    const t = resolveCtxTime(atTimeSec);
    const isBedPaused = params.paused !== undefined ? Boolean(params.paused) : paused;
    const hasMissile = hasValidVec3(params.nearestPos);
    const throttle = clamp(finite(params.throttle, hasMissile ? 1.0 : 0.0), 0.0, 1.5);
    const isReentry = Boolean(params.isReentry);

    if (hasValidVec3(params.cameraRight)) {
      cacheCameraRight(params.cameraRight);
    }

    const pos = readVec3(params.nearestPos);
    const vel = readVec3(params.nearestVel);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);

    const speedMps = Math.hypot(vel.x, vel.y, vel.z);
    const altM = Math.max(0.0, finite(params.altitudeM, pos.y));
    const machVal = Math.max(0.0, finite(params.mach, speedMps / 340.3));
    const reentryActive = isReentry && machVal > 3.5;

    const active = !isBedPaused && hasMissile && (throttle > 0.005 || reentryActive);
    if (!active) {
      lastFlightActive = false;
      if (flightBed) {
        const tau = isOffline ? 0.015 : 0.035;
        flightBed.plumeGain.gain.setTargetAtTime(0.0, t, tau);
        flightBed.plumeToneGain.gain.setTargetAtTime(0.0, t, tau);
        flightBed.plumeSubGain.gain.setTargetAtTime(0.0, t, tau);
        flightBed.reentryRumbleGain.gain.setTargetAtTime(0.0, t, tau);
        flightBed.reentrySizzleGain.gain.setTargetAtTime(0.0, t, tau);
      }
      return;
    }

    const distM = distanceVec3(pos, camPos);
    const doppler = computeDopplerFactor(pos, vel, camPos);
    const atmo = computeAtmosphericDensityFactor(altM);
    const pan = computeStereoPan(pos, camPos, camRight);
    const airCut = computeAirAbsorptionCutoffHz(distM);

    lastDopplerFactor = doppler;
    lastAtmoDensity = atmo;
    lastFlightActive = true;

    const timePitch = pitchForTimeScale();
    const plumeRate = clamp(0.92 * doppler * timePitch, 0.30, 3.40);
    const plumeBpFreq = clamp((310.0 + clamp(machVal, 0, 8) * 52.0) * doppler * timePitch, 85.0, 6800.0);
    const plumeResFreq = clamp((540.0 + clamp(machVal, 0, 8) * 68.0) * doppler * timePitch, 140.0, 8600.0);
    const plumeSubFreq = clamp(150.0 * doppler * timePitch, 45.0, 620.0);

    const reentryRumbleFreq = clamp((240.0 + clamp(machVal, 0, 12) * 32.0) * doppler * timePitch, 90.0, 1200.0);
    const reentrySizzleFreq = clamp((2100.0 + clamp(machVal, 0, 12) * 180.0) * doppler * timePitch, 550.0, 9600.0);

    const bed = ensureFlightBedNodes(t, {
      airCutoff: airCut,
      pan,
      plumeRate,
      plumeBpFreq,
      plumeResFreq,
      plumeSubFreq,
      reentryRumbleFreq,
      reentrySizzleFreq,
    });
    if (!bed) return;

    const sr = noiseBank.sampleRate;
    const distGain = distanceAttenuation(distM, 165.0, 0.92, 0.0);
    // Atmospheric vacuum attenuation: exp(-altitudeM / 4500) silences MECO exoatmospheric coast
    const thrustAmt = clamp(throttle, 0, 1.35) * distGain * atmo;
    const plumeGainTarget = clamp(thrustAmt * 0.34, 0.0, 0.42);
    const plumeToneGainTarget = clamp(thrustAmt * 0.16, 0.0, 0.22);
    const plumeSubGainTarget = clamp(thrustAmt * 0.36, 0.0, 0.44);

    // Hypersonic reentry plasma rumble when isReentry && mach > 3.5
    const reentryDrive = reentryActive ? clamp((machVal - 3.5) / 4.2, 0.28, 1.0) : 0.0;
    const reentryAtmo = Math.pow(atmo, 0.50);
    const reentryDist = distanceAttenuation(distM, 280.0, 0.82, 0.0);
    const reentryAmt = reentryDrive * reentryAtmo * reentryDist;
    const reentryRumbleTarget = clamp(reentryAmt * 0.82, 0.0, 0.68);
    const reentrySizzleTarget = clamp(reentryAmt * 0.58, 0.0, 0.54);

    const tau = isOffline ? 0.015 : 0.035;
    bed.airLp.frequency.setTargetAtTime(safeFreq(airCut, sr), t, tau);
    if (bed.panner && bed.panner.pan) {
      bed.panner.pan.setTargetAtTime(clamp(pan, -0.92, 0.92), t, tau);
    }

    bed.plumeSrc.playbackRate.setTargetAtTime(plumeRate, t, tau);
    bed.plumeToneSrc.playbackRate.setTargetAtTime(plumeRate, t, tau);
    bed.plumeSubSrc.playbackRate.setTargetAtTime(clamp(plumeRate * 0.85, 0.35, 2.5), t, tau);
    bed.reentryRumbleSrc.playbackRate.setTargetAtTime(clamp(plumeRate * 0.9, 0.4, 2.6), t, tau);
    bed.reentrySizzleSrc.playbackRate.setTargetAtTime(clamp(plumeRate, 0.45, 3.0), t, tau);

    bed.plumeBp.frequency.setTargetAtTime(safeFreq(plumeBpFreq, sr), t, tau);
    bed.plumeRes.frequency.setTargetAtTime(safeFreq(plumeResFreq, sr), t, tau);
    bed.plumeSubLp.frequency.setTargetAtTime(safeFreq(plumeSubFreq, sr), t, tau);
    bed.reentryRumbleBp.frequency.setTargetAtTime(safeFreq(reentryRumbleFreq, sr), t, tau);
    bed.reentrySizzleBp.frequency.setTargetAtTime(safeFreq(reentrySizzleFreq, sr), t, tau);

    bed.plumeGain.gain.setTargetAtTime(plumeGainTarget, t, tau);
    bed.plumeToneGain.gain.setTargetAtTime(plumeToneGainTarget, t, tau);
    bed.plumeSubGain.gain.setTargetAtTime(plumeSubGainTarget, t, tau);
    bed.reentryRumbleGain.gain.setTargetAtTime(reentryRumbleTarget, t, tau);
    bed.reentrySizzleGain.gain.setTargetAtTime(reentrySizzleTarget, t, tau);
  }

  function triggerStageSep(params = {}) {
    if (disposed || !enabled || paused || !ctx) return false;
    const atTimeSec = params.atTime;
    if (!checkCooldown('stageSep', STAGE_SEP_COOLDOWN_MS, atTimeSec)) return false;

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const v = nextVariation('stageSep', params.seed);
    const baseT = resolveCtxTime(atTimeSec);

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      synthStageSep(startT, distM, Math.max(0, pos.y), pan, v);
    });
    return true;
  }

  function triggerAcmSquib(params = {}) {
    if (disposed || !enabled || paused || !ctx) return false;
    const atTimeSec = params.atTime;
    // Strict >= 45 ms cooldown for Patriot PAC-3 lateral divert thruster chatter
    if (!checkCooldown('acm', ACM_COOLDOWN_MS, atTimeSec)) return false;

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const strength = finite(params.strength, 1.0);
    const v = nextVariation('acm', params.seed);
    const baseT = resolveCtxTime(atTimeSec);

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      synthAcmSquib(startT, distM, pan, strength, v);
    });
    return true;
  }

  function triggerCiwsBurst(params = {}) {
    if (disposed || !enabled || paused || !ctx) return false;
    const atTimeSec = params.atTime;
    // Rate-limited rotary 30 mm autocannon burst cooldown
    if (!checkCooldown('ciws', CIWS_COOLDOWN_MS, atTimeSec)) return false;

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const durationSec = finite(params.durationSec, 0.45);
    const v = nextVariation('ciws', params.seed);
    const baseT = resolveCtxTime(atTimeSec);

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      synthCiwsBurst(startT, distM, pan, durationSec, v);
    });
    return true;
  }

  function triggerMirvDeploy(params = {}) {
    if (disposed || !enabled || paused || !ctx) return false;
    const atTimeSec = params.atTime;
    if (!checkCooldown('mirv', MIRV_COOLDOWN_MS, atTimeSec)) return false;

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const count = finite(params.count, 6);
    const v = nextVariation('mirv', params.seed);
    const baseT = resolveCtxTime(atTimeSec);

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      synthMirvDeploy(startT, distM, Math.max(0, pos.y), pan, count, v);
    });
    return true;
  }

  function triggerImpact(params = {}) {
    if (disposed || !enabled || paused || !ctx) return false;
    const atTimeSec = params.atTime;
    const kindNorm = normalizeImpactKind(params.kind, Boolean(params.isH2K));
    const cooldownKey = `impact:${kindNorm}`;
    if (!checkCooldown(cooldownKey, IMPACT_COOLDOWN_MS, atTimeSec)) return false;

    const pos = readVec3(params.pos);
    const camPos = readVec3(params.cameraPos);
    const camRight = cacheCameraRight(params.cameraRight);
    const distM = distanceVec3(pos, camPos);
    const delaySec = params.immediate ? 0.0 : computeAcousticDelaySec(pos, camPos);
    const pan = computeStereoPan(pos, camPos, camRight);
    const scale = finite(params.scale, 1.0);
    const tier = finite(params.tier, 1);
    const v = nextVariation(`impact:${kindNorm}`, params.seed);
    const baseT = resolveCtxTime(atTimeSec);

    scheduleDelayedCallback(delaySec, (offlineOffset) => {
      if (disposed || !enabled || paused || !ctx) return;
      const startT = isOffline ? baseT + offlineOffset : resolveCtxTime();
      synthImpact(startT, kindNorm, distM, pan, scale, tier, v);
    });
    return true;
  }

  function updateAmbience(params = {}) {
    if (disposed || !enabled || !ctx || !noiseBank) return;
    const atTimeSec = params.atTime;
    const t = resolveCtxTime(atTimeSec);
    const windSpeed = clamp(finite(params.windSpeed, 8.0), 0.0, 35.0);
    const ambPaused = params.paused !== undefined ? Boolean(params.paused) : paused;
    lastAmbienceWind = windSpeed;

    if (ambPaused) {
      if (ambienceBed) {
        ambienceBed.outGain.gain.setTargetAtTime(0.0, t, isOffline ? 0.015 : 0.035);
      }
      return;
    }

    const bed = ensureAmbienceBedNodes(t, windSpeed);
    if (!bed) return;

    const sr = noiseBank.sampleRate;
    const tau = isOffline ? 0.02 : 0.08;
    const windNorm = clamp(windSpeed / 30.0, 0.0, 1.0);
    bed.oceanLp.frequency.setTargetAtTime(safeFreq(175.0 + windSpeed * 2.5, sr), t, tau);
    bed.windBp.frequency.setTargetAtTime(safeFreq(280.0 + windSpeed * 24.0, sr), t, tau);
    bed.windGain.gain.setTargetAtTime(0.011 + windNorm * 0.014, t, tau);
    // Keep total North-Atlantic ambience strictly <= -28 dBFS
    bed.outGain.gain.setTargetAtTime(1.0, t, tau);
  }

  function onChange(cb) {
    if (typeof cb !== 'function') return () => {};
    changeListeners.add(cb);
    return () => {
      changeListeners.delete(cb);
    };
  }

  function getDiagnostics() {
    const t = ctx ? resolveCtxTime() : 0;
    pruneExpiredVoices(t);
    return {
      enabled,
      paused,
      disposed,
      timeScale,
      contextCreated: ctx !== null,
      contextState: ctx ? ctx.state : 'uncreated',
      activeVoices: activeVoices.length,
      pendingTimers: pendingTimers.size,
      maxVoices,
      dopplerFactor: lastDopplerFactor,
      atmoDensity: lastAtmoDensity,
      flightBedActive: lastFlightActive,
      ambienceWindSpeed: lastAmbienceWind,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    disarmGestureUnlock();
    cancelAllPendingTimers();

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', handleStorageEvent);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }

    if (ctx) {
      const t = resolveCtxTime();
      stopAllActiveVoices(t, 0.006);
      stopFlightBedNodes(t, 0.006);
      stopAmbienceBedNodes(t, 0.006);
      if (!isOffline && typeof ctx.removeEventListener === 'function') {
        ctx.removeEventListener('statechange', handleContextStateChange);
      }
      if (ownsCtx && typeof ctx.close === 'function') {
        ctx.close().catch(() => {});
      }
    }

    ctx = null;
    noiseBank = null;
    masterPreGain = null;
    pauseGain = null;
    sfxBus = null;
    flightBus = null;
    ambienceBus = null;
    uiPreviewBus = null;
    dcBlocker = null;
    compressor = null;
    clipperPreGain = null;
    safetyClipper = null;
    changeListeners.clear();
  }

  return {
    triggerLaunch,
    updateFlightBed,
    triggerStageSep,
    triggerAcmSquib,
    triggerCiwsBurst,
    triggerMirvDeploy,
    triggerImpact,
    updateAmbience,
    setTimeScale,
    setPaused,
    isEnabled,
    toggle,
    setEnabled,
    onChange,
    cancelPending,
    getDiagnostics,
    dispose,
  };
}
