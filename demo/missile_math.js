// Exact 1:1 JavaScript port of include/apogee/profiles.hpp
// Used by the interactive web demo to mirror the C++17 simulation & procedural geometry.

export const Type = Object.freeze({
  Kinzhal: 0,
  Kalibr: 1,
  Shtorm: 2,
  Oreshnik: 4,
  Patriot: 5,
  Pantsir: 6,
  Zircon: 7,
});

export const WarheadKind = Object.freeze({
  Conventional: 1,
  Nuclear: 2,
  Cluster: 4,
  Thermobaric: 6,
  Focused: 7,
});

export const clusterAirDrag = 0.72;
export const nuclearRadius = 220;
export const nuclearPressureLife = 8.0;

export function dragTravelTime(drag, elapsed) {
  return -Math.expm1(-drag * elapsed) / drag;
}

export function clusterFallSeconds(height, verticalSpeed) {
  let lo = 0, hi = 30;
  const altitude = (seconds) => {
    const travel = dragTravelTime(clusterAirDrag, seconds);
    return height + verticalSpeed * travel - 9.81 * (seconds - travel) / clusterAirDrag;
  };
  for (let step = 0; step < 12 && altitude(hi) > 0; ++step) hi *= 2;
  for (let step = 0; step < 20; ++step) {
    const mid = (lo + hi) * 0.5;
    if (altitude(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) * 0.5;
}

export function clusterFallTravel(height, verticalSpeed) {
  return dragTravelTime(clusterAirDrag, clusterFallSeconds(height, verticalSpeed));
}

export function nuclearYieldForTier(tier) {
  const t = clamp(Math.round(tier), 1, 10);
  const cubeScale = Math.cbrt(t);
  return {
    tier: t,
    radius: nuclearRadius * cubeScale,
    fireRadius: 200 * cubeScale,
    effectRadius: 600 * Math.pow(t, 0.45),
    visibleRadius: 2500 * Math.pow(t, 0.35),
  };
}

export function nuclearPressureFront(yieldObj, age) {
  return yieldObj.visibleRadius * clamp(age / nuclearPressureLife, 0, 1);
}

export const TYPE_META = [
  { id: Type.Kinzhal, name: 'Kinzhal', role: 'Ballistic / Aeroballistic', color: '#38bdf8' },
  { id: Type.Kalibr, name: 'Kalibr', role: 'VLS Cold Launch -> Pivot -> Sea-Skim', color: '#34d399' },
  { id: Type.Oreshnik, name: 'Oreshnik', role: 'Heavy Ballistic + Steep Loop Dive', color: '#f97316' },
  { id: Type.Zircon, name: 'Zircon', role: 'Hypersonic Sea-Skimmer', color: '#a78bfa' },
  { id: Type.Shtorm, name: 'Shtorm', role: 'Heavy High-Arc Salvo', color: '#f43f5e' },
  { id: Type.Patriot, name: 'Patriot', role: 'Long-range SAM interceptor', color: '#facc15' },
  { id: Type.Pantsir, name: 'Pantsir', role: 'Short-range point defense', color: '#22d3ee' },
];

export function isAirDefense(type) {
  return type === Type.Patriot || type === Type.Pantsir;
}

export function v3(x = 0, y = 0, z = 0) { return { x, y, z }; }
export function add(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
export function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
export function mul(a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; }
export function mag(v) { return Math.hypot(v.x, v.y, v.z); }
export function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

export function guide(desiredPoint, dt, speed, pos, vel, acceleration = 1800) {
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(speed) || speed <= 0) return { pos, vel };
  const correction = sub(desiredPoint, pos);
  const length = mag(correction);
  if (!Number.isFinite(length) || !Number.isFinite(acceleration) || acceleration <= 0) return { pos, vel };
  const desiredSpeed = Math.min(speed, Math.sqrt(2 * acceleration * length) * 0.8, length / 0.2);
  const desired = length > 0.00001 ? mul(correction, desiredSpeed / length) : v3(0, 0, 0);
  const change = sub(desired, vel);
  const changeLength = mag(change);
  let nextVel = vel;
  if (Number.isFinite(changeLength) && changeLength > 0.001) {
    nextVel = add(vel, mul(change, Math.min(changeLength, acceleration * dt) / changeLength));
  }
  const nextPos = add(pos, mul(nextVel, dt));
  return { pos: nextPos, vel: nextVel };
}

export function defaultVariation() {
  return {
    speedScale: 1,
    rampScale: 1,
    startScale: 1,
    configuredSpeed: 1,
    configuredAcceleration: 1,
    arcScale: 1,
    arcPattern: 0,
    approachSeed: 0,
    cluster: false,
  };
}

export function profile(type) {
  switch (type) {
    case Type.Oreshnik: return { speed: 3800, minDuration: 1.2, maxAltitude: 9000, altitudeFraction: 0.75 };
    case Type.Shtorm:   return { speed: 640,  minDuration: 0.5, maxAltitude: 1600, altitudeFraction: 0.25 };
    case Type.Kalibr:   return { speed: 1300, minDuration: 2.0, maxAltitude: 42,   altitudeFraction: 0.035 };
    case Type.Patriot:  return { speed: 1800, minDuration: 0.2, maxAltitude: 350,  altitudeFraction: 0.08 };
    case Type.Pantsir:  return { speed: 1450, minDuration: 0.15, maxAltitude: 240, altitudeFraction: 0.05 };
    case Type.Zircon:   return { speed: 2300, minDuration: 0.25, maxAltitude: 24,  altitudeFraction: 0.01 };
    default:            return { speed: 1800, minDuration: 0.35, maxAltitude: 650, altitudeFraction: 0.16 };
  }
}

export function travelTime(seconds, ramp, initial) {
  if (seconds >= ramp) return seconds - (1 - initial) * ramp * 0.5;
  const u = Math.max(0, seconds) / ramp;
  return ramp * (initial * u + (1 - initial) * (u * u * u - 0.5 * u * u * u * u));
}

export function rampTime(type) {
  switch (type) {
    case Type.Oreshnik: return 11.5;
    case Type.Shtorm:   return 3.5;
    case Type.Kalibr:   return 27.1;
    case Type.Patriot:  return 2.2;
    case Type.Pantsir:  return 0.75;
    case Type.Zircon:   return 3.35;
    default:            return 2.7;
  }
}

export function initialSpeed(type) {
  switch (type) {
    case Type.Oreshnik: return 0.02;
    case Type.Shtorm:   return 0.05;
    case Type.Kalibr:   return 0.0;
    case Type.Patriot:  return 0.05;
    case Type.Zircon:   return 0.015;
    default:            return 0.1;
  }
}

export function oreshnikPoweredTime(seconds) {
  seconds = Math.max(0, seconds);
  return seconds < 2 ? seconds * (0.2 + 0.2 * seconds) : seconds - 0.8;
}

export function flightScale(scale) { return Number.isFinite(scale) ? clamp(scale, 0.92, 1.08) : 1; }
export function settingScale(scale) { return Number.isFinite(scale) ? clamp(scale, 0.25, 4.0) : 1; }

export function trajectorySpeedLimit(type) {
  switch (type) {
    case Type.Shtorm:  return 1120;
    case Type.Kinzhal: return 5000;
    case Type.Zircon:  return 3600;
    case Type.Patriot: return 2200;
    case Type.Pantsir: return 1800;
    default:           return profile(type).speed;
  }
}

export function variedCruise(type, v) { return profile(type).speed * flightScale(v.speedScale) * settingScale(v.configuredSpeed); }
export function variedRamp(type, v) { return rampTime(type) * flightScale(v.rampScale) * settingScale(v.configuredSpeed) / settingScale(v.configuredAcceleration); }
export function variedInitial(type, v) { return initialSpeed(type) * flightScale(v.startScale) / (flightScale(v.speedScale) * settingScale(v.configuredSpeed)); }

const kalibrEjectTime = 0.14;
const kalibrTurnTime = 1.24;
const kalibrCoastTime = 0.34;
const kalibrEjectHeight = 20.0;
const kalibrPivotTime = kalibrTurnTime - kalibrCoastTime;
const kalibrGravity = 34.0;
const kalibrStarterAcceleration = 26.0;
const kalibrAcceleration = 48.0;

function kalibrSample(value, low, high) {
  return Number.isFinite(value) ? clamp((value - low) / (high - low), 0, 1) : 0.5;
}

export function kalibrEjectionDuration(v) { return kalibrEjectTime * (0.90 + 0.20 * kalibrSample(v.startScale, 0.96, 1.04)); }
export function kalibrCoastDuration(v) { return kalibrCoastTime * (0.88 + 0.24 * kalibrSample(v.speedScale, 0.97, 1.03)); }
export function kalibrPivotDuration(v) { return kalibrPivotTime * (0.80 + 0.40 * kalibrSample(v.rampScale, 0.98, 1.02)); }
export function kalibrPivotStart(v) { return kalibrEjectionDuration(v) + kalibrCoastDuration(v); }
export function kalibrLaunchDuration(v) { return kalibrPivotStart(v) + kalibrPivotDuration(v); }

function variedKalibrAcceleration(v) {
  return kalibrAcceleration * flightScale(v.speedScale) / flightScale(v.rampScale) * settingScale(v.configuredSpeed) * settingScale(v.configuredAcceleration);
}

function kalibrMotor(v) {
  const a = variedKalibrAcceleration(v);
  const c = variedCruise(Type.Kalibr, v);
  const dvBoost = 0.14 * c;
  const tau = 0.65 * flightScale(v.rampScale) / settingScale(v.configuredAcceleration);
  let tCap = (c - dvBoost) / a;
  for (let i = 0; i < 6; ++i) {
    const e = Math.exp(-tCap / tau);
    const f = dvBoost * (1 - e) + a * tCap - c;
    const df = (dvBoost / tau) * e + a;
    tCap = Math.max(0, tCap - f / df);
  }
  const dCap = dvBoost * (tCap + tau * Math.expm1(-tCap / tau)) + 0.5 * a * tCap * tCap;
  return { a, c, dvBoost, tau, tCap, dCap };
}

function kalibrPoweredDistance(seconds, v) {
  const time = Math.max(0, seconds);
  const m = kalibrMotor(v);
  if (time <= m.tCap) return m.dvBoost * (time + m.tau * Math.expm1(-time / m.tau)) + 0.5 * m.a * time * time;
  return m.dCap + m.c * (time - m.tCap);
}

export function variationBit(seed, salt, shift = 0) {
  let x = (seed ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return ((x >>> shift) & 65535) / 65535;
}

export function arcAltitude(type, distance, variation) {
  if (isAirDefense(type) || type === Type.Zircon) return 0;
  const p = profile(type);
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  let base = distance * p.altitudeFraction;
  if (type === Type.Oreshnik) base = Math.max(1250, distance * p.altitudeFraction);
  let factor = 0.9 + 0.2 * (scale - 0.3) / 1.35;
  if (type === Type.Kinzhal) {
    const shortU = clamp((distance - 200) / 700, 0, 1);
    const shortSmooth = shortU * shortU * (3 - 2 * shortU);
    const shortScale = 0.55 + 0.35 * (scale - 0.3) / 1.35;
    factor = shortScale + (scale - shortScale) * shortSmooth;
  } else if (type === Type.Kalibr) {
    factor = 0.55 + 0.55 * (scale - 0.3) / 1.35;
  }
  return Math.min(p.maxAltitude, base) * factor;
}

function oreshnikCurve(horizontal, vertical, altitude, variation) {
  const pi = Math.PI;
  const shortU = clamp((2600 - horizontal) / 2400, 0, 1);
  const loopFactor = shortU * shortU * (3 - 2 * shortU);
  const side = (!variation.approachSeed || variationBit(variation.approachSeed, 1) < 0.5) ? 1 : -1;
  const widthVar = variation.approachSeed ? (0.82 + 0.36 * variationBit(variation.approachSeed, 3)) : 1;
  const loopWidth = side * 960 * widthVar * loopFactor;
  const loopSweep = 340 * widthVar * loopFactor;
  const endDx = -pi * loopWidth;
  const endDz = horizontal - 2 * pi * loopSweep;
  const endHoriz = Math.hypot(endDx, endDz);
  const minAlt = (Math.max(0, vertical) + 0.65 * endHoriz) * 0.25;
  return { horizontal, vertical, altitude: Math.max(altitude, minAlt), loopWidth, loopSweep };
}

export function lateralOffset(type, horizontal, progress, variation) {
  if (isAirDefense(type)) return 0;
  if (!variation.approachSeed || !Number.isFinite(horizontal) || horizontal <= 10) return 0;
  const p = clamp(progress, 0, 1);
  if (p <= 0 || p >= 1) return 0;
  const mode = (variation.approachSeed >>> 28) & 3;
  const side = variationBit(variation.approachSeed, 1) < 0.5 ? -1 : 1;
  const frac = variationBit(variation.approachSeed, 2);
  const env = 16 * p * p * (1 - p) * (1 - p);
  if (type === Type.Zircon) return side * Math.min(32, horizontal * (0.018 + 0.022 * frac)) * env;
  const rangeStart = type === Type.Oreshnik ? 1600 : 300;
  const rangeSpan = type === Type.Oreshnik ? 1400 : 900;
  const rangeU = clamp((horizontal - rangeStart) / rangeSpan, 0, 1);
  const smoothRange = rangeU * rangeU * (3 - 2 * rangeU);
  const rangeScale = type === Type.Oreshnik ? smoothRange : (0.16 + 0.84 * smoothRange);
  if (rangeScale <= 0) return 0;
  const smoother = (x) => x * x * x * (10 - 15 * x + 6 * x * x);
  const hook = (peak) => {
    const u = clamp(p / peak, 0, 1);
    const w = clamp((p - peak) / Math.max(0.05, 1 - peak), 0, 1);
    return smoother(u) * (1 - smoother(w));
  };
  if (type === Type.Kalibr) {
    // Single-sided smooth flanking arcs (never S-snake sign reversals):
    if (mode === 0) return rangeScale * side * Math.min(90, horizontal * (0.03 + 0.03 * frac)) * env;
    if (mode === 1) return rangeScale * side * Math.min(220, horizontal * (0.07 + 0.06 * frac)) * hook(0.48 + 0.10 * frac);
    if (mode === 2) return rangeScale * side * Math.min(320, horizontal * (0.10 + 0.06 * frac)) * hook(0.40 + 0.12 * frac);
    return rangeScale * side * Math.min(160, horizontal * (0.05 + 0.04 * frac)) * hook(0.62 + 0.08 * frac);
  }
  if (type === Type.Kinzhal) {
    if (mode === 0) return rangeScale * side * Math.min(160, horizontal * 0.07) * env * (0.5 + 0.5 * frac);
    if (mode === 1) return -rangeScale * Math.min(440, horizontal * (0.16 + 0.08 * frac)) * hook(0.46 + 0.08 * frac);
    if (mode === 2) return rangeScale * Math.min(440, horizontal * (0.16 + 0.08 * frac)) * hook(0.46 + 0.08 * frac);
    return rangeScale * side * Math.min(340, horizontal * 0.15) * env * (1 - 2 * p);
  }
  if (type === Type.Shtorm) return rangeScale * side * Math.min(95, horizontal * (0.03 + 0.04 * frac)) * (env * 0.28);
  return rangeScale * side * Math.min(560, horizontal * (0.12 + 0.08 * frac)) * hook(0.52 + 0.14 * frac);
}

function kinzhalPatternBlend(distance) {
  const u = clamp((distance - 250) / 650, 0, 1);
  return u * u * (3 - 2 * u);
}

function arcProgress(type, travel, variation, distance = 10000) {
  if (type === Type.Kinzhal && (variation.arcPattern === 1 || variation.arcPattern === 2)) {
    const shaped = variation.arcPattern === 1 ? travel * travel * travel : 1 - (1 - travel) * (1 - travel);
    const blend = kinzhalPatternBlend(distance);
    return travel + (shaped - travel) * blend;
  }
  return travel;
}

function oreshnikCurveSpeed(c, u) {
  const dx = Math.PI * c.loopWidth * Math.cos(Math.PI * u);
  const dz = c.horizontal - 2 * Math.PI * c.loopSweep * Math.cos(2 * Math.PI * u);
  const dy = c.vertical + 4 * c.altitude * (1 - 2 * u);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function oreshnikLength(c, u) {
  const x = [0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363];
  const w = [0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
  let length = 0;
  for (let panel = 0; panel < 4; ++panel) {
    const midpoint = u * (panel + 0.5) * 0.25;
    const half = u * 0.125;
    for (let i = 0; i < 4; ++i) {
      length += half * w[i] * (oreshnikCurveSpeed(c, midpoint - half * x[i]) + oreshnikCurveSpeed(c, midpoint + half * x[i]));
    }
  }
  return length;
}

function oreshnikMinimumRadius(c) {
  const pi = Math.PI;
  let radius = Infinity;
  for (let i = 0; i <= 48; ++i) {
    const u = i / 48;
    const dx = pi * c.loopWidth * Math.cos(pi * u);
    const dz = c.horizontal - 2 * pi * c.loopSweep * Math.cos(2 * pi * u);
    const dy = c.vertical + 4 * c.altitude * (1 - 2 * u);
    const ddx = -pi * pi * c.loopWidth * Math.sin(pi * u);
    const ddz = 4 * pi * pi * c.loopSweep * Math.sin(2 * pi * u);
    const ddy = -8 * c.altitude;
    const speed = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const cx = dy * ddz - dz * ddy;
    const cy = dz * ddx - dx * ddz;
    const cz = dx * ddy - dy * ddx;
    const cross = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (cross > 1e-9) radius = Math.min(radius, (speed * speed * speed) / cross);
  }
  return radius;
}

function oreshnikParameter(c, fraction) {
  if (fraction <= 0 || fraction >= 1) return fraction;
  const length = oreshnikLength(c, 1);
  if (length <= 0.001) return fraction;
  const desired = length * fraction;
  let lo = 0, hi = 1, u = fraction;
  for (let i = 0; i < 8; ++i) {
    const error = oreshnikLength(c, u) - desired;
    if (Math.abs(error) <= length * 1e-7) break;
    if (error < 0) lo = u; else hi = u;
    const derivative = oreshnikCurveSpeed(c, u);
    const next = derivative > 0.001 ? u - error / derivative : (lo + hi) * 0.5;
    u = (next > lo && next < hi) ? next : (lo + hi) * 0.5;
  }
  return u;
}

function arcCurveSpeed(type, d, right, horizontal, altitude, u, variation) {
  const eps = 1e-3;
  const u0 = Math.max(0, u - eps), u1 = Math.min(1, u + eps);
  const span = Math.max(1e-5, u1 - u0);
  const a0 = arcProgress(type, u0, variation, horizontal);
  const a1 = arcProgress(type, u1, variation, horizontal);
  const p0 = add(add(mul(d, u0), v3(0, 4 * altitude * a0 * (1 - a0), 0)), mul(right, lateralOffset(type, horizontal, u0, variation)));
  const p1 = add(add(mul(d, u1), v3(0, 4 * altitude * a1 * (1 - a1), 0)), mul(right, lateralOffset(type, horizontal, u1, variation)));
  return mag(sub(p1, p0)) / span;
}

function arcCurveLength(type, d, right, horizontal, altitude, u, variation) {
  const x = [0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363];
  const w = [0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
  let length = 0;
  for (let panel = 0; panel < 4; ++panel) {
    const midpoint = u * (panel + 0.5) * 0.25, half = u * 0.125;
    for (let i = 0; i < 4; ++i)
      length += half * w[i] * (arcCurveSpeed(type, d, right, horizontal, altitude, midpoint - half * x[i], variation) +
                               arcCurveSpeed(type, d, right, horizontal, altitude, midpoint + half * x[i], variation));
  }
  return length;
}

function arcCurveParameter(type, d, right, horizontal, altitude, fraction, variation) {
  if (fraction <= 0 || fraction >= 1) return fraction;
  const length = arcCurveLength(type, d, right, horizontal, altitude, 1, variation);
  if (length <= 0.001) return fraction;
  const desired = length * fraction;
  let lo = 0, hi = 1, u = fraction;
  for (let i = 0; i < 8; ++i) {
    const error = arcCurveLength(type, d, right, horizontal, altitude, u, variation) - desired;
    if (Math.abs(error) <= length * 1e-6) break;
    if (error < 0) lo = u; else hi = u;
    const derivative = arcCurveSpeed(type, d, right, horizontal, altitude, u, variation);
    const next = derivative > 0.001 ? u - error / derivative : (lo + hi) * 0.5;
    u = (next > lo && next < hi) ? next : (lo + hi) * 0.5;
  }
  return u;
}

const oreshnikDrag = 0.08;
const oreshnikDescentBias = 0.08;

function oreshnikAir(startHeight, targetHeight, altitude) {
  const density = (h) => 1 / (1 + Math.max(0, h) / 8000);
  const first = density(startHeight), last = density(targetHeight);
  const middle = density((startHeight + targetHeight) * 0.5 + altitude);
  const control = clamp(2 * middle - 0.5 * (first + last), 0, 1);
  return { a: first, b: 2 * (control - first), c: first - 2 * control + last };
}

function oreshnikAirDistance(air, fraction) {
  return fraction * (1 + oreshnikDrag * (air.a + fraction * (0.5 * air.b + fraction * air.c / 3)));
}

function oreshnikAirProgress(air, fraction) {
  if (fraction <= 0 || fraction >= 1) return fraction;
  const desired = fraction * oreshnikAirDistance(air, 1);
  let u = fraction;
  for (let i = 0; i < 4; ++i) {
    const density = air.a + u * (air.b + u * air.c);
    u = clamp(u - (oreshnikAirDistance(air, u) - desired) / (1 + oreshnikDrag * density), 0, 1);
  }
  return u - oreshnikDescentBias * u * u * (1 - u);
}

function zirconTraveled(seconds, v) {
  const t = Math.max(0, seconds);
  const vBase = variedCruise(Type.Zircon, v);
  const ramp = variedRamp(Type.Zircon, v);
  const init = variedInitial(Type.Zircon, v);
  const gain = 220 * flightScale(v.speedScale) * settingScale(v.configuredSpeed);
  const k = 0.85;
  const tScram = Math.max(0, t - 0.45 * ramp);
  return vBase * travelTime(t, ramp, init) + gain * ((tScram + 1 / k) * Math.log1p(k * tScram) - tScram);
}

export function duration(type, start, target, variation = defaultVariation()) {
  const d = sub(target, start);
  const horizontal = Math.hypot(d.x, d.z);
  if (type === Type.Zircon) {
    const dist = horizontal > 0 ? horizontal : Math.abs(d.y);
    let lo = 0, hi = Math.max(2, dist / Math.max(200, variedCruise(Type.Zircon, variation) * 0.5) + variedRamp(Type.Zircon, variation) + 2);
    while (zirconTraveled(hi, variation) < dist && hi < 600) hi *= 2;
    for (let i = 0; i < 28; ++i) {
      const mid = 0.5 * (lo + hi);
      if (zirconTraveled(mid, variation) < dist) lo = mid; else hi = mid;
    }
    return Math.max(profile(type).minDuration, 0.5 * (lo + hi));
  }
  const right = horizontal > 0.001 ? v3(-d.z / horizontal, 0, d.x / horizontal) : v3(1, 0, 0);
  if (type === Type.Kalibr) {
    let distance = horizontal > 0 ? horizontal : Math.abs(d.y);
    if (horizontal > 10 && variation.approachSeed !== 0) {
      const hDelta = v3(d.x, 0, d.z);
      let curved = 0;
      let prev = v3(0, 0, 0);
      for (let i = 1; i <= 24; ++i) {
        const u = i / 24;
        const pt = add(mul(hDelta, u), mul(right, lateralOffset(type, horizontal, u, variation)));
        curved += mag(sub(pt, prev));
        prev = pt;
      }
      distance = Math.max(distance, curved);
    }
    const m = kalibrMotor(variation);
    let powered = 0;
    if (distance >= m.dCap) powered = m.tCap + (distance - m.dCap) / m.c;
    else if (distance > 0) {
      let lo = 0, hi = m.tCap;
      for (let i = 0; i < 28; ++i) {
        const mid = 0.5 * (lo + hi);
        if (kalibrPoweredDistance(mid, variation) < distance) lo = mid; else hi = mid;
      }
      powered = 0.5 * (lo + hi);
    }
    return kalibrLaunchDuration(variation) + Math.max(0.1, powered);
  }
  const p = profile(type);
  const altitude = arcAltitude(type, horizontal, variation);
  let distance = 0;
  let cruiseSpeed = variedCruise(type, variation);
  if (type === Type.Oreshnik) {
    const curve = oreshnikCurve(horizontal, d.y, altitude, variation);
    const baseLen = oreshnikLength(curve, 1);
    distance = baseLen * oreshnikAirDistance(oreshnikAir(start.y, target.y, curve.altitude), 1);
    cruiseSpeed /= 1 + oreshnikDescentBias;
  } else if (type === Type.Zircon) {
    let previous = v3(0, 0, 0);
    for (let i = 1; i <= 24; ++i) {
      const u = i / 24;
      const lat = lateralOffset(type, horizontal, u, variation);
      const point = add(mul(d, u), mul(right, lat));
      distance += mag(sub(point, previous));
      previous = point;
    }
  } else {
    distance = arcCurveLength(type, d, right, horizontal, altitude, 1, variation);
  }
  const ramp = variedRamp(type, variation);
  const initial = variedInitial(type, variation);
  const solveFlight = (dist, speed) => {
    const needed = dist / Math.max(0.001, speed);
    let flight = needed + (1 - initial) * ramp * 0.5;
    if (flight < ramp) {
      let lo = 0, hi = ramp;
      for (let n = 0; n < 20; ++n) {
        const mid = (lo + hi) * 0.5;
        if (travelTime(mid, ramp, initial) < needed) lo = mid; else hi = mid;
      }
      flight = hi;
    }
    return flight;
  };
  let flight = solveFlight(distance, cruiseSpeed);
  if (type === Type.Oreshnik) {
    flight = flight < 1.2 ? (Math.sqrt(1 + 20 * flight) - 1) * 0.5 : flight + 0.8;
  }
  return Math.max(p.minDuration, flight);
}

export function ignitionFraction(flightDuration, variation = defaultVariation()) {
  return Math.min(kalibrLaunchDuration(variation) / Math.max(0.1, flightDuration), 0.999999);
}

export function trajectoryProgress(type, t, flightDuration, variation = defaultVariation()) {
  t = clamp(t, 0, 1);
  if (flightDuration <= 0) return 0;
  const ejectEnd = type === Type.Kalibr ? ignitionFraction(flightDuration, variation) : 0;
  if (t <= ejectEnd) return 0;
  const poweredTime = flightDuration * (1 - ejectEnd);
  const elapsed = flightDuration * (t - ejectEnd);
  if (type === Type.Kalibr) return kalibrPoweredDistance(elapsed, variation) / kalibrPoweredDistance(poweredTime, variation);
  if (type === Type.Zircon) {
    const total = zirconTraveled(poweredTime, variation);
    return total > 0.001 ? zirconTraveled(elapsed, variation) / total : 0;
  }
  const flightTime = type === Type.Oreshnik ? oreshnikPoweredTime(elapsed) : elapsed;
  const totalTime = type === Type.Oreshnik ? oreshnikPoweredTime(poweredTime) : poweredTime;
  return travelTime(flightTime, variedRamp(type, variation), variedInitial(type, variation)) /
         travelTime(totalTime, variedRamp(type, variation), variedInitial(type, variation));
}

export function kalibrLaunchHeight(variation, distance = 10000) {
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  const u = clamp((distance - 100) / 350, 0, 1);
  const shortScale = 0.62 + 0.38 * (u * u * (3 - 2 * u));
  return kalibrEjectHeight * shortScale * (0.75 + 0.50 * (scale - 0.3) / 1.35);
}

export function kalibrEjectionVelocity(fx, fz, variation, distance = 10000) {
  const side = (kalibrSample(variation.rampScale, 0.98, 1.02) - 0.5) * 6;
  const forward = (kalibrSample(variation.speedScale, 0.97, 1.03) - 0.5) * 4;
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  const scaleFrac = (scale - 0.3) / 1.35;
  const u = clamp((distance - 100) / 350, 0, 1);
  const shortScale = 0.84 + 0.16 * (u * u * (3 - 2 * u));
  const vy0 = (30.4 + 3.2 * scaleFrac) * shortScale;
  return v3(fx * forward - fz * side, vy0, fz * forward + fx * side);
}

export function kalibrStarterThrottle(age, variation = defaultVariation()) {
  const start = kalibrPivotStart(variation);
  const u = clamp((age - start) / Math.max(0.01, kalibrPivotDuration(variation)), 0, 1);
  return u * u * (3 - 2 * u);
}

export function kalibrLaunchJetActive(age, variation = defaultVariation()) {
  const u = (age - kalibrPivotStart(variation)) / Math.max(0.01, kalibrPivotDuration(variation));
  if ((variation.arcPattern % 2) !== 0) {
    return (u > 0.02 && u < 0.24) || (u > 0.38 && u < 0.62) || (u > 0.76 && u < 0.98);
  }
  return u > 0.02 && u < 0.98 && (u < 0.40 || u > 0.60);
}

export function kalibrLaunchJetBraking(age, variation = defaultVariation()) {
  const u = (age - kalibrPivotStart(variation)) / Math.max(0.01, kalibrPivotDuration(variation));
  return u > ((variation.arcPattern % 2) !== 0 ? 0.70 : 0.50);
}

export function kalibrLaunchAxis(start, target, elapsed, variation = defaultVariation()) {
  const d = sub(target, start);
  const horizontal = Math.hypot(d.x, d.z);
  const fx = horizontal > 0.001 ? d.x / horizontal : 0;
  const fz = horizontal > 0.001 ? d.z / horizontal : 1;
  const u = clamp((elapsed - kalibrPivotStart(variation)) / kalibrPivotDuration(variation), 0, 1);
  const smooth = u * u * (3 - 2 * u);
  const angle = smooth * (Math.PI * 0.5);
  const launch = kalibrEjectionVelocity(fx, fz, variation, horizontal);
  const initial = mul(launch, 1 / mag(launch));
  const axis = add(mul(initial, Math.cos(angle)), mul(v3(fx, 0, fz), Math.sin(angle)));
  return mul(axis, 1 / mag(axis));
}

export function position(type, start, target, t, flightDuration = 0, variation = defaultVariation()) {
  t = clamp(t, 0, 1);
  const d = sub(target, start);
  const distance = Math.hypot(d.x, d.z);
  const right = distance > 0.001 ? v3(-d.z / distance, 0, d.x / distance) : v3(1, 0, 0);
  const altitude = arcAltitude(type, distance, variation);
  const total = flightDuration > 0 ? flightDuration : duration(type, start, target, variation);
  let travel = trajectoryProgress(type, t, total, variation);
  if (type === Type.Oreshnik) {
    const curve = oreshnikCurve(distance, d.y, altitude, variation);
    travel = oreshnikAirProgress(oreshnikAir(start.y, target.y, curve.altitude), travel);
    travel = oreshnikParameter(curve, travel);
    const fx = distance > 0.001 ? d.x / distance : 1;
    const fz = distance > 0.001 ? d.z / distance : 0;
    const sweep = -curve.loopSweep * Math.sin(2 * Math.PI * travel);
    const lat = curve.loopWidth * Math.sin(Math.PI * travel) + lateralOffset(type, distance, travel, variation);
    return add(add(add(start, mul(d, travel)), v3(fx * sweep, 4 * curve.altitude * travel * (1 - travel), fz * sweep)), mul(right, lat));
  }
  if (type === Type.Zircon) {
    const traveled = travel * distance;
    const result = add(add(start, mul(d, travel)), mul(right, lateralOffset(type, distance, travel, variation)));
    const arcFrac = Number.isFinite(variation.arcScale) ? clamp((variation.arcScale - 0.3) / 1.35, 0, 1) : 0.5;
    const cruiseSkim = 22 + 4 * arcFrac;
    const settleLen = Math.max(1, Math.min(distance * 0.42, Math.max(240, Math.abs(cruiseSkim - start.y) * 14)));
    const settle = clamp(traveled / settleLen, 0, 1);
    const sSmooth = settle * settle * settle * (10 - 15 * settle + 6 * settle * settle);
    const skimY = start.y + (cruiseSkim - start.y) * sSmooth;
    let diveLen = Math.min(distance * 0.52, 520);
    if (start.y > target.y + 15) {
      diveLen = Math.max(diveLen, Math.min(distance * 0.65, (start.y - target.y) * 12));
    }
    const rem = distance - traveled;
    let flatProfileY = skimY;
    if (rem < diveLen && diveLen > 1) {
      const w = 1 - rem / diveLen;
      const kPitch = 0.35;
      const denom = 1 - 0.5 * kPitch;
      const diveFrac = w < kPitch ? (0.5 * w * w / kPitch) / denom : (w - 0.5 * kPitch) / denom;
      flatProfileY = skimY + (target.y - skimY) * diveFrac;
    }
    const uphillArch = Math.min(38, Math.max(12, distance * 0.014)) + (arcFrac - 0.5) * 2;
    const uphillY = start.y + d.y * travel + 4 * uphillArch * travel * (1 - travel);
    const uphillU = clamp((target.y - (cruiseSkim - 4)) / 16, 0, 1);
    const uphillBlend = uphillU * uphillU * (3 - 2 * uphillU);
    const skimProfileY = flatProfileY + (uphillY - flatProfileY) * uphillBlend;
    const directArcBase = start.y > target.y + 15 ? Math.min(6, distance * 0.022) : clamp(distance * 0.045, 11, 16);
    const directArc = Math.max(3, directArcBase + (arcFrac - 0.5) * 1.5);
    const directY = start.y + d.y * travel + 4 * directArc * travel * (1 - travel);
    const skimBlendU = clamp((distance - 300) / 450, 0, 1);
    const skimBlend = skimBlendU * skimBlendU * (3 - 2 * skimBlendU);
    result.y = directY + (skimProfileY - directY) * skimBlend;
    return result;
  }
  if (type !== Type.Kalibr) {
    travel = arcCurveParameter(type, d, right, distance, altitude, travel, variation);
    const arc = arcProgress(type, travel, variation, distance);
    return add(add(add(start, mul(d, travel)), v3(0, 4 * altitude * arc * (1 - arc), 0)), mul(right, lateralOffset(type, distance, travel, variation)));
  }
  const elapsedFlight = t * total;
  const horizontal = Math.hypot(d.x, d.z);
  const fx = horizontal > 0.001 ? d.x / horizontal : 0;
  const fz = horizontal > 0.001 ? d.z / horizontal : 1;
  const ejectVelocity = kalibrEjectionVelocity(fx, fz, variation, horizontal);
  const ejectTime = kalibrEjectionDuration(variation);
  const coastTime = kalibrCoastDuration(variation);
  const pivotTime = kalibrPivotDuration(variation);
  const pivotStart = kalibrPivotStart(variation);
  const launchEnd = kalibrLaunchDuration(variation);
  const mortarHeight = 0.5 * ejectVelocity.y * ejectTime;
  if (elapsedFlight < ejectTime) {
    const u = elapsedFlight / ejectTime;
    const elapsed = u * ejectTime;
    return add(start, v3(ejectVelocity.x * elapsed, mortarHeight * u * u, ejectVelocity.z * elapsed));
  }
  const lift = clamp(travel / (0.16 + 0.03 * (variation.arcPattern % 3)), 0, 1);
  const diveSpan = variation.cluster
    ? Math.min(0.22, 480 / Math.max(1, distance))
    : (0.42 + 0.04 * (variation.arcPattern % 3));
  const dive = clamp((1 - travel) / diveSpan, 0, 1);
  const smoothLift = lift * lift * (3 - 2 * lift);
  const smoothDive = dive * dive * (3 - 2 * dive);
  const ejected = add(start, v3(ejectVelocity.x * ejectTime, mortarHeight, ejectVelocity.z * ejectTime));
  const coast = clamp(elapsedFlight - ejectTime, 0, coastTime + pivotTime);
  const pivot = clamp(elapsedFlight - pivotStart, 0, pivotTime);
  const forward = kalibrStarterAcceleration * pivot * pivot * pivot / (6 * pivotTime);
  const drift = v3(fx * forward, -0.5 * kalibrGravity * coast * coast, fz * forward);
  const raised = add(add(ejected, mul(ejectVelocity, coast)), drift);
  if (elapsedFlight < launchEnd) return raised;
  const exitVelocity = v3(
    ejectVelocity.x + fx * kalibrStarterAcceleration * pivotTime * 0.5,
    ejectVelocity.y - kalibrGravity * (coastTime + pivotTime),
    ejectVelocity.z + fz * kalibrStarterAcceleration * pivotTime * 0.5
  );
  const poweredAge = elapsedFlight - launchEnd;
  const remaining = 1 - travel;
  const rem2 = remaining * remaining;
  const carryH = poweredAge / (1 + poweredAge / 0.35) * rem2;
  const vyTau = 0.26;
  const vyCoeff = exitVelocity.y / vyTau - kalibrGravity;
  const vyExp = Math.exp(-poweredAge / vyTau);
  const carryY = (vyTau * (exitVelocity.y + vyCoeff * vyTau) * (1 - vyExp) -
                  vyCoeff * vyTau * poweredAge * vyExp) * rem2;
  const cruiseBias = Math.max(0, altitude - (raised.y - start.y) * 0.65);
  return add(
    add(add(raised, mul(sub(target, raised), travel)), v3(exitVelocity.x * carryH, carryY, exitVelocity.z * carryH)),
    add(v3(0, cruiseBias * smoothLift * smoothDive, 0), mul(right, lateralOffset(type, distance, travel, variation)))
  );
}

// Procedural 3D mesh generator (mirrors geometry() in profiles.hpp)
function materialShades(hex) {
  const light = [230, 248, 255, 247, 224, 195, 170, 155, 162, 181, 202, 220];
  const r0 = (hex >>> 16) & 255, g0 = (hex >>> 8) & 255, b0 = hex & 255;
  return light.map((l) => [
    ((r0 * l) / 255) / 255,
    ((g0 * l) / 255) / 255,
    ((b0 * l) / 255) / 255,
  ]);
}

function rgbTuple(hex) {
  return [((hex >>> 16) & 255) / 255, ((hex >>> 8) & 255) / 255, (hex & 255) / 255];
}

export function noseTip(type) {
  return type === Type.Oreshnik ? 15 : type === Type.Zircon ? 6.8 : type === Type.Shtorm ? 6 : type === Type.Kalibr ? 4.5 : type === Type.Patriot ? 4.6 : type === Type.Pantsir ? 3.6 : 5.3;
}
export function tailTip(type) {
  return type === Type.Shtorm ? -6 : type === Type.Zircon ? -4.6 : type === Type.Kalibr ? -4 : type === Type.Patriot ? -3.8 : type === Type.Pantsir ? -2.8 : -5;
}
export function bodyRadius(type) {
  return type === Type.Oreshnik ? 1.55 : type === Type.Shtorm ? 1.05 : type === Type.Zircon ? 0.44 : type === Type.Kalibr ? 0.6 : type === Type.Patriot ? 0.52 : type === Type.Pantsir ? 0.38 : 0.72;
}
export function outerRadius(type) {
  return type === Type.Oreshnik ? bodyRadius(type) : type === Type.Shtorm ? 1.85 : type === Type.Zircon ? 0.95 : type === Type.Kalibr ? 1.65 : type === Type.Patriot ? 0.85 : type === Type.Pantsir ? 0.65 : 1.25;
}

export function buildGeometryBuffers(type) {
  const sides = 12;
  const tau = Math.PI * 2;
  const cruise = type === Type.Kalibr;
  const heavy = type === Type.Shtorm;
  const ballistic = type === Type.Oreshnik;
  const waverider = type === Type.Zircon;
  const pantsir = type === Type.Pantsir;
  const patriot = type === Type.Patriot;
  const z = ballistic ? [tailTip(type), -4.5, 5, 9, 12.5, noseTip(type)]
          : waverider ? [tailTip(type), -3.7, -0.2, 2.9, 4.9, noseTip(type)]
          : heavy     ? [tailTip(type), -5.2, -0.5, 3, 5.2, noseTip(type)]
          : cruise    ? [tailTip(type), -3.4, -0.4, 2.2, 4, noseTip(type)]
          : pantsir   ? [tailTip(type), -1.0, -0.45, 1.8, 2.85, noseTip(type)]
          : patriot   ? [tailTip(type), -3.1, -0.2, 2.4, 3.8, noseTip(type)]
                      : [tailTip(type), -4.3, -0.4, 2.4, 4.5, noseTip(type)];
  const body = bodyRadius(type);
  const radius = ballistic ? [1.2, body, body, 1.48, 0.9, 0]
               : waverider ? [0.32, body, body, 0.42, 0.24, 0]
               : heavy     ? [0.7, body, body, body, 0.62, 0]
               : cruise    ? [0.42, body, body, body, 0.28, 0]
               : pantsir   ? [0.42, 0.45, 0.23, 0.23, 0.16, 0]
               : patriot   ? [0.40, body, body, body, 0.32, 0]
                           : [0.46, body, body, body, 0.38, 0];

  const tailSh = pantsir ? materialShades(0x47524a) : materialShades(0x667072);
  const bodySh = ballistic ? materialShades(0x777d6b) : waverider ? materialShades(0x5b6773) : heavy ? materialShades(0x485765) : cruise ? materialShades(0x747e6c) : pantsir ? materialShades(0x9ea8a4) : patriot ? materialShades(0x8c928a) : materialShades(0x737c78);
  const aftSh  = ballistic ? materialShades(0x5c6455) : waverider ? materialShades(0x3e4954) : heavy ? materialShades(0x354351) : cruise ? materialShades(0x626c5c) : pantsir ? materialShades(0x47524a) : patriot ? materialShades(0x5b615b) : materialShades(0x59645f);
  const noseSh = ballistic ? materialShades(0x60695d) : waverider ? materialShades(0x778490) : heavy ? materialShades(0x253543) : cruise ? materialShades(0x515d4d) : pantsir ? materialShades(0x38413e) : patriot ? materialShades(0x6b726b) : materialShades(0x4b5651);

  const positions = [];
  const colors = [];
  const emitTri = (pa, ca, pb, cb, pc, cc) => {
    positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
    colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };

  const point = (ring, side) => {
    const a = tau * (side % sides) / sides;
    const xScale = waverider ? 1.08 : 1;
    const yScale = waverider ? 0.76 : 1;
    return v3(radius[ring] * xScale * Math.cos(a), radius[ring] * yScale * Math.sin(a), z[ring]);
  };

  for (let ring = 0; ring + 1 < z.length; ++ring) {
    for (let side = 0; side < sides; ++side) {
      const shades = ring === 0 ? tailSh : ring >= 3 ? noseSh : ring === 1 ? aftSh : bodySh;
      const nearColor = shades[side];
      const nextColor = shades[(side + 1) % sides];
      const a = point(ring, side), b = point(ring, side + 1);
      const c = point(ring + 1, side + 1), d = point(ring + 1, side);
      emitTri(a, nearColor, b, nextColor, c, nextColor);
      if (ring + 2 < z.length) {
        emitTri(a, nearColor, c, nextColor, d, nearColor);
      } else {
        const inside = rgbTuple(0x091016);
        const rim = rgbTuple(0x465052);
        emitTri(v3(0, 0, z[0] + radius[0] * 0.48), inside, point(0, side + 1), rim, point(0, side), rim);
      }
    }
  }

  if (pantsir) {
    for (let fin = 0; fin < 4; ++fin) {
      const a = tau * fin / 4;
      const radial = v3(Math.cos(a), Math.sin(a), 0);
      const a0 = add(mul(radial, 0.41), v3(0, 0, -1.55));
      const b0 = add(mul(radial, 0.41), v3(0, 0, -2.72));
      const c0 = add(mul(radial, 0.72), v3(0, 0, -2.65));
      const ca = rgbTuple(0x5a665e), cb = rgbTuple(0x3b443e), cc = rgbTuple(0x7b8880);
      emitTri(a0, ca, b0, cb, c0, cc);
      emitTri(c0, cc, b0, cb, a0, ca);

      const fa = add(mul(radial, 0.21), v3(0, 0, 2.42));
      const fb = add(mul(radial, 0.21), v3(0, 0, 1.92));
      const fc = add(mul(radial, 0.38), v3(0, 0, 1.98));
      const fca = rgbTuple(0x9ea8a4), fcb = rgbTuple(0x6e7774), fcc = rgbTuple(0xc6cfcc);
      emitTri(fa, fca, fb, fcb, fc, fcc);
      emitTri(fc, fcc, fb, fcb, fa, fca);
    }
  } else if (waverider) {
    for (let fin = 0; fin < 4; ++fin) {
      const a = tau * fin / 4 + tau * 0.125;
      const radial = v3(Math.cos(a), Math.sin(a), 0);
      const root = body * 0.86;
      const span = outerRadius(type);
      const a0 = add(mul(radial, root), v3(0, 0, -2.5));
      const b0 = add(mul(radial, root), v3(0, 0, -4.3));
      const c0 = add(mul(radial, span), v3(0, 0, -4.1));
      const ca = rgbTuple(0x6e7b88), cb = rgbTuple(0x404b56), cc = rgbTuple(0x9aa8b6);
      emitTri(a0, ca, b0, cb, c0, cc);
      emitTri(c0, cc, b0, cb, a0, ca);
    }
  } else if (!ballistic) {
    for (let fin = 0; fin < 4; ++fin) {
      const a = tau * fin / 4;
      const radial = v3(Math.cos(a), Math.sin(a), 0);
      const root = heavy ? 0.96 : cruise ? 0.54 : patriot ? 0.48 : 0.65;
      const span = outerRadius(type);
      const forward = heavy ? -3.1 : cruise ? -0.2 : patriot ? -2.2 : -2.7;
      const aft = heavy ? -5.2 : patriot ? -3.6 : -3.9;
      const tip = heavy ? -4.9 : patriot ? -3.3 : -3.5;
      const a0 = add(mul(radial, root), v3(0, 0, forward));
      const b0 = add(mul(radial, root), v3(0, 0, aft));
      const c0 = add(mul(radial, span), v3(0, 0, tip));
      const ca = rgbTuple(heavy ? 0x697c89 : 0x8e9996);
      const cb = rgbTuple(heavy ? 0x465967 : 0x6c7674);
      const cc = rgbTuple(heavy ? 0x91a6b1 : 0xbec6bf);
      emitTri(a0, ca, b0, cb, c0, cc);
      emitTri(c0, cc, b0, cb, a0, ca);
    }
  }

  return { positions: new Float32Array(positions), colors: new Float32Array(colors) };
}

export function exportOBJ(type, name) {
  const { positions } = buildGeometryBuffers(type);
  let out = `# Apogee - Procedural 3D Model (${name})\n`;
  out += `# Generated from apogee::geometry()\n`;
  for (let i = 0; i < positions.length; i += 3) {
    out += `v ${positions[i].toFixed(4)} ${positions[i + 1].toFixed(4)} ${positions[i + 2].toFixed(4)}\n`;
  }
  const verts = positions.length / 3;
  for (let i = 1; i <= verts; i += 3) {
    out += `f ${i} ${i + 1} ${i + 2}\n`;
  }
  return out;
}
