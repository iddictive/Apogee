// Exact JavaScript port of include/apogee/patriot_guidance.hpp (upgraded to 3D APN/ZEM),
// patriot_visual.hpp, evasion.hpp, intercept.hpp, and guidance.hpp.
// Deterministic: zero unseeded RNG calls anywhere in this module.

import {
  Type,
  v3,
  isFiniteVec3,
  add,
  sub,
  mul,
  dot,
  cross,
  mag,
  clamp,
  position,
  duration,
  defaultVariation,
  massSpec,
  oreshnikStageSeparationAge,
  salvoLaunchOffset,
  settingScale,
} from './missile_math.js?v=28';

// --- PAC-3 Visual Geometry Spec (1:1 include/apogee/patriot_visual.hpp: 100 tris) ---

export const patriotVisualSpec = Object.freeze({
  tailZ: -5.2,
  noseZ: 0.0,
  bodyRadius: 0.42,
  outerRadius: 0.91,
  acmRingZ: -1.15,
  acmPortCount: 16,
});

export function buildPatriotVisualBuffers() {
  const sides = 12;
  const pi = Math.PI;
  const { tailZ, bodyRadius: bodyR, outerRadius: outerR } = patriotVisualSpec;
  const z = [0, -0.78, -1.35, -4.85, tailZ];
  const r = [0, 0.30, bodyR, bodyR, 0.34];
  const light = [222, 239, 250, 242, 216, 188, 164, 153, 164, 184, 201, 215];
  const shade = (hex, l) => [
    Math.floor((((hex >>> 16) & 255) * l) / 255) / 255,
    Math.floor((((hex >>> 8) & 255) * l) / 255) / 255,
    Math.floor(((hex & 255) * l) / 255) / 255,
  ];
  const pt = (radius, a, depth) => v3(radius * Math.cos(a), radius * Math.sin(a), depth);
  const positions = [];
  const colors = [];
  const emitTri = (pa, ca, pb, cb, pc, cc) => {
    positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
    colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };
  for (let j = 0; j < 4; ++j) {
    for (let i = 0; i < sides; ++i) {
      const a = (2 * pi * i) / sides;
      const b = (2 * pi * (i + 1)) / sides;
      const baseHex = j === 0 ? 0xdeddd4 : j === 1 ? 0xd1d0c5 : 0xbbbdb6;
      const c = shade(baseHex, light[i]);
      const p = pt(r[j], a, z[j]);
      const q = pt(r[j], b, z[j]);
      const s = pt(r[j + 1], a, z[j + 1]);
      const t = pt(r[j + 1], b, z[j + 1]);
      if (j !== 0) emitTri(p, c, s, c, q, c);
      emitTri(q, c, s, c, t, c);
    }
  }
  for (let i = 0; i < 4; ++i) {
    const a = (i + 0.5) * pi * 0.5;
    const c = shade(0xa6aaa5, light[(i * 3) % sides]);
    const p = pt(0.39, a, -3.82);
    const q = pt(outerR, a, -4.67);
    const s = pt(0.88, a, -5.08);
    const t = pt(0.35, a, -4.96);
    emitTri(p, c, q, c, s, c);
    emitTri(p, c, s, c, t, c);
    emitTri(s, c, q, c, p, c);
    emitTri(t, c, s, c, p, c);
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    zMin: tailZ,
    zMax: 0,
    bodyRadius: bodyR,
    outerRadius: outerR,
  };
}

// --- Coastal Concrete M903 Patriot / Pantsir Battery Coordinates ---

export const COASTAL_BATTERY_SITE = Object.freeze({
  patriot: Object.freeze({
    siteName: 'Coastal M903 PAC-3 Battery',
    padOrigin: Object.freeze({ x: 0, y: 6.2, z: 0 }),
    padTopY: 6.2,
    launcherOffset: Object.freeze({ x: 0, y: 0, z: 0 }),
    radarOffset: Object.freeze({ x: 18.5, y: 0, z: -5.5 }),
    ecsOffset: Object.freeze({ x: -16.5, y: 0, z: -11.5 }),
    elevationDeg: 38,
    cols: 4,
    rows: 4,
    contactRadiusM: 4.5, // True Kinetic Hit-to-Kill (airframe + lethality enhancer)
  }),
  pantsir: Object.freeze({
    siteName: 'Coastal Pantsir-S1 Battery',
    padOrigin: Object.freeze({ x: 0, y: 6.2, z: 0 }),
    padTopY: 6.2,
    launcherOffset: Object.freeze({ x: 0, y: 0, z: 0 }),
    radarOffset: Object.freeze({ x: 18.5, y: 0, z: -5.5 }),
    ecsOffset: Object.freeze({ x: -16.5, y: 0, z: -11.5 }),
    elevationDeg: 38,
    cols: 2,
    rows: 6,
    contactRadiusM: 14.0, // Proximity blast-fragmentation ring
  }),
});

export function computeBatteryLaunchPose(batteryOrigin, threatStart, cellIndex = 0, type = Type.Patriot) {
  const site = type === Type.Pantsir ? COASTAL_BATTERY_SITE.pantsir : COASTAL_BATTERY_SITE.patriot;
  const padBase = isFiniteVec3(batteryOrigin)
    ? v3(batteryOrigin.x, Math.max(site.padTopY, batteryOrigin.y), batteryOrigin.z)
    : { ...site.padOrigin };
  const tgt = isFiniteVec3(threatStart) ? threatStart : v3(0, 100, 3500);
  const dx = tgt.x - padBase.x;
  const dz = tgt.z - padBase.z;
  const azimuth = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : 0;
  const sinA = Math.sin(azimuth);
  const cosA = Math.cos(azimuth);
  const elevRad = (site.elevationDeg * Math.PI) / 180;
  const cosE = Math.cos(elevRad);
  const sinE = Math.sin(elevRad);

  const cell = salvoLaunchOffset(type, cellIndex, 1, true);
  // Rotate canister local (x right, z forward) onto threat azimuth
  const lx = cell.localOrigin.x;
  const ly = cell.localOrigin.y;
  const lz = cell.localOrigin.z;
  const worldOrigin = v3(
    padBase.x + cosA * lx + sinA * lz,
    padBase.y + ly,
    padBase.z - sinA * lx + cosA * lz
  );
  const muzzleDir = v3(sinA * cosE, sinE, cosA * cosE);
  const backblastOrigin = sub(worldOrigin, mul(muzzleDir, 5.2));
  backblastOrigin.y = Math.max(site.padTopY + 0.35, backblastOrigin.y);
  return {
    siteName: site.siteName,
    padOrigin: padBase,
    padTopY: site.padTopY,
    azimuth,
    elevationDeg: site.elevationDeg,
    cellIndex: cell.cellIndex,
    canisterOrigin: worldOrigin,
    canisterDir: muzzleDir,
    backblastOrigin,
    backblastDir: mul(muzzleDir, -1),
    delaySec: cell.delaySec,
  };
}

// --- Internal Safe Vector Helpers ---

function safeNorm3(v, fallback = { x: 0, y: 1, z: 0 }) {
  if (!isFiniteVec3(v)) return { ...fallback };
  const lenSq = dot(v, v);
  if (!Number.isFinite(lenSq) || lenSq < 1e-8) return { ...fallback };
  const inv = 1 / Math.sqrt(lenSq);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

function clampMag3(v, maxLen) {
  if (!isFiniteVec3(v) || !Number.isFinite(maxLen) || maxLen <= 0) return v3(0, 0, 0);
  const lenSq = dot(v, v);
  if (lenSq <= maxLen * maxLen) return { ...v };
  const inv = maxLen / Math.sqrt(lenSq);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

// --- Guidance Helpers (1:1 guidance.hpp + patriot_guidance.hpp) ---

export const PATRIOT_CONSTANTS = Object.freeze({
  fixedStepSeconds: 0.025,
  terminalStepSeconds: 0.005,
  maxCatchUpSteps: 32,
  maxLateralG: 56.0,      // Realistic PAC-3 aerodynamic fin-lift authority (NOT 130 G god-mode!)
  acmDivertBoostG: 12.0,  // Discrete forebody PAC-3 ACM divert squib boost -> 68 G combined envelope!
  pantsirMaxLateralG: 42.0,
  gravity: 9.81,
  navGain: 4.1, // Augmented Proportional Navigation / ZEM gain N' = 4.1
  maxTurnRadiansPerStep: 3.0,
  postBurnDragRate: 0.14,
  minCoastSpeed: 120.0,
  overspeedBleed: 350.0,
  sensorEnableSpeed: 350.0,
  maxObservedAcceleration: 520.0,
  h2kContactRadius: 4.5,
  pantsirProximityRadius: 14.0,
  evasionDetectRadius: 1200.0, // Early Corsairs-style high-G threat evasion detection (~1.3-1.7 s before CPA!)
});

export function shotVariation(serial, owner, salt) {
  let bits = (Math.imul(serial >>> 0, 0x9e3779b9) ^ (owner >>> 0) ^ (salt >>> 0)) >>> 0;
  bits ^= bits >>> 16;
  bits = Math.imul(bits, 0x7feb352d) >>> 0;
  bits ^= bits >>> 15;
  return (bits & 65535) / 65535;
}

export function interceptorProfile(patriot) {
  return patriot
    ? { planningSpeed: 1340, initialSpeed: 95, boostAcceleration: 650, sustainAcceleration: 245, maxSpeed: 1540 }
    : { planningSpeed: 1120, initialSpeed: 85, boostAcceleration: 580, sustainAcceleration: 160, maxSpeed: 1280 };
}

export function patriotMotorActive(age) {
  return Number.isFinite(age) && (age < 2.5 || (age >= 4.0 && age < 5.0));
}

export function pantsirMotorActive(age) {
  return Number.isFinite(age) && age >= 0 && age < 2.2;
}

export function interceptorAimSpread(detectionRange, flight, planningSpeed, targetSpeed = 0) {
  const dr = Number.isFinite(detectionRange) ? Math.max(0, detectionRange) : 0;
  const fl = Number.isFinite(flight) ? Math.max(0, flight) : 0;
  const ps = Number.isFinite(planningSpeed) ? Math.max(1, planningSpeed) : 1;
  const ts = Number.isFinite(targetSpeed) ? Math.max(0, targetSpeed) : 0;
  const vNorm = ts * 0.001;
  const speedPenalty = 1 + 0.22 * vNorm + 0.26 * vNorm * vNorm;
  const base = 11 + Math.min(16, dr * 0.0014 + fl * 0.12);
  const extraSeconds = Math.max(0, dr / ps - 1);
  return base * (1 + 0.12 * extraSeconds) * speedPenalty;
}

export function interceptorTimingUncertainty(flight) {
  const fl = Number.isFinite(flight) ? Math.max(0, flight) : 0;
  return 0.020 + Math.min(0.020, fl * 0.0006);
}

export function turnToward(velocity, aim, maxAngle) {
  if (!isFiniteVec3(velocity) || !isFiniteVec3(aim)) return isFiniteVec3(velocity) ? { ...velocity } : v3(0, 0, 0);
  const speed = mag(velocity);
  const aimLen = mag(aim);
  if (
    !Number.isFinite(speed) || !Number.isFinite(aimLen) ||
    speed < 0.001 || aimLen < 0.001 ||
    !Number.isFinite(maxAngle) || maxAngle <= 0
  ) {
    return { ...velocity };
  }
  const dir = mul(velocity, 1 / speed);
  const des = mul(aim, 1 / aimLen);
  const cosine = clamp(dot(dir, des), -1, 1);
  const angle = Math.acos(cosine);
  if (angle <= maxAngle) return mul(des, speed);
  let tangent = sub(des, mul(dir, cosine));
  if (dot(tangent, tangent) < 1e-8) {
    tangent = cross(dir, v3(0, 1, 0));
    if (dot(tangent, tangent) < 1e-8) tangent = cross(dir, v3(1, 0, 0));
  }
  const tLen = mag(tangent);
  if (tLen > 1e-6) tangent = mul(tangent, 1 / tLen);
  return mul(add(mul(dir, Math.cos(maxAngle)), mul(tangent, Math.sin(maxAngle))), speed);
}

export function patriotLaunchFanDirection(serial, owner, heading) {
  const dir = safeNorm3(heading, v3(0, 1, 0));
  let side = cross(dir, v3(0, 1, 0));
  if (dot(side, side) < 0.001) side = cross(dir, v3(1, 0, 0));
  if (dot(side, side) < 0.001) return dir;
  side = safeNorm3(side, v3(1, 0, 0));
  const up = safeNorm3(cross(dir, side), v3(0, 1, 0));
  const laneSlot = ((serial ^ owner) >>> 0) % 3;
  const fanSign = laneSlot === 0 ? -1 : (laneSlot === 1 ? 1 : (shotVariation(serial, owner, 0x2c49e10b) < 0.5 ? -0.6 : 0.6));
  const fanSpread = (0.30 + 0.16 * shotVariation(serial, owner, 0x9b51f327)) * fanSign;
  const loftBias = (laneSlot === 2 ? 0.28 : 0.14) + 0.09 * shotVariation(serial, owner, 0x61d24c9a);
  return safeNorm3(
    add(add(dir, mul(side, fanSpread)), mul(up, loftBias)),
    dir
  );
}

// Midcourse curved pursuit corridor (subtle early midcourse arc collapsing completely by <= 2200 m
// so full 56-68 G active Ka-band terminal homing chases the weaving Kinzhal cleanly!)
export function patriotApproachOffset(serial, owner, from, aim, seaFloorY = 0) {
  if (!isFiniteVec3(from) || !isFiniteVec3(aim)) return v3(0, 0, 0);
  const toAim = sub(aim, from);
  const dist = mag(toAim);
  if (!Number.isFinite(dist) || dist <= 2200) return v3(0, 0, 0);
  const dir = mul(toAim, 1 / dist);
  let side = cross(dir, v3(0, 1, 0));
  if (dot(side, side) < 0.001) side = cross(dir, v3(1, 0, 0));
  if (dot(side, side) < 0.001) return v3(0, 0, 0);
  side = safeNorm3(side, v3(1, 0, 0));
  const up = safeNorm3(cross(dir, side), v3(0, 1, 0));
  const u = clamp((dist - 2200) / 1100, 0, 1);
  const env = u * u * (3 - 2 * u);
  const laneSlot = ((serial ^ owner) >>> 0) % 3;
  const baseAngles = [-0.22, Math.PI + 0.22, Math.PI * 0.50];
  const angle = baseAngles[laneSlot] + (shotVariation(serial, owner, 0x91e4a2b7) - 0.5) * 0.40;
  const magFrac = 0.040 + 0.020 * shotVariation(serial, owner, 0x3c7d8519);
  const radius = Math.min(120, dist * magFrac) * env;
  const offset = add(mul(side, radius * Math.cos(angle)), mul(up, radius * Math.sin(angle) * 0.65));
  const safeFloor = Number.isFinite(seaFloorY) ? seaFloorY : 0;
  const minY = safeFloor + 36;
  if (aim.y + offset.y < minY) offset.y = Math.max(0, minY - aim.y);
  return offset;
}

// --- Exact Continuous Swept Quadratic CPA Contact Solver (1:1 intercept.hpp) ---

export function sweptSegmentContact(a0, a1, b0, b1, radius = PATRIOT_CONSTANTS.h2kContactRadius) {
  const zero = {
    hit: false,
    u: 0,
    uCpa: 0,
    cpaDist: Infinity,
    pointA: isFiniteVec3(a0) ? { ...a0 } : v3(0, 0, 0),
    pointB: isFiniteVec3(b0) ? { ...b0 } : v3(0, 0, 0),
    midpoint: isFiniteVec3(a0) ? { ...a0 } : v3(0, 0, 0),
  };
  if (
    !isFiniteVec3(a0) || !isFiniteVec3(a1) || !isFiniteVec3(b0) || !isFiniteVec3(b1) ||
    !Number.isFinite(radius) || radius < 0
  ) {
    return zero;
  }
  const R = radius;
  const da = sub(a1, a0);
  const db = sub(b1, b0);
  const p = sub(a0, b0);
  const v = sub(da, db);
  const aa = dot(v, v);
  const halfB = dot(p, v);
  const uCpa = aa > 1e-12 ? clamp(-halfB / aa, 0, 1) : 0;
  const cpaVec = add(p, mul(v, uCpa));
  const cpaDist = mag(cpaVec);

  let hit = cpaDist <= R;
  let uContact = uCpa;
  if (hit) {
    const startDist = mag(p);
    // Factored form from include/apogee/intercept.hpp:97 avoiding catastrophic cancellation
    const c = (startDist - R) * (startDist + R);
    if (c <= 0) {
      uContact = 0;
    } else if (aa > 1e-12 && halfB < 0) {
      const disc = Math.max(0, halfB * halfB - aa * c);
      const denom = -halfB + Math.sqrt(disc);
      uContact = denom > 1e-12 ? clamp(c / denom, 0, 1) : uCpa;
    }
  }
  const uEval = hit ? uContact : uCpa;
  const pointA = add(a0, mul(da, uEval));
  const pointB = add(b0, mul(db, uEval));
  const midpoint = mul(add(pointA, pointB), 0.5);
  return { hit, u: uEval, uCpa, cpaDist, pointA, pointB, midpoint };
}

// --- Threat Evasion Selector (1:1 BigInt-exact port of include/apogee/evasion.hpp) ---

function mix64(x) {
  let v = BigInt.asUintN(64, x);
  v ^= v >> 30n;
  v = BigInt.asUintN(64, v * 0xbf58476d1ce4e5b9n);
  v ^= v >> 27n;
  v = BigInt.asUintN(64, v * 0x94d049bb133111ebn);
  return v ^ (v >> 31n);
}

function threatIdTuple(id) {
  const o = id || {};
  return {
    owner: BigInt.asUintN(64, BigInt(o.owner ?? 0)),
    generation: BigInt.asUintN(64, BigInt(o.generation ?? 0)),
    serial: (o.serial ?? 0) >>> 0,
    fort: Boolean(o.fort),
    test: Boolean(o.test),
  };
}

function compareThreatId(a, b) {
  if (a.owner !== b.owner) return a.owner < b.owner ? -1 : 1;
  if (a.generation !== b.generation) return a.generation < b.generation ? -1 : 1;
  if (a.serial !== b.serial) return a.serial - b.serial;
  if (a.fort !== b.fort) return a.fort ? 1 : -1;
  if (a.test !== b.test) return a.test ? 1 : -1;
  return 0;
}

function evasionDelay(id, missileSeed) {
  const seed = BigInt.asUintN(64, BigInt(missileSeed ?? 0));
  const packed =
    BigInt(id.serial) |
    (id.fort ? 1n << 32n : 0n) |
    (id.test ? 1n << 33n : 0n);
  const x = mix64(seed ^ mix64(id.owner) ^ mix64(id.generation) ^ mix64(packed));
  return 0.08 + (0.17 * Number(x & 0xffffffn)) / 0xffffff;
}

export function createEvasionState() {
  return { reactions: [] };
}

export function evadeSelect(evasionState, input, threats = []) {
  const result = { direction: v3(0, 0, 0), observed: 0, ready: 0 };
  if (!evasionState || !input) return result;
  if (
    !Number.isFinite(input.time) ||
    !isFiniteVec3(input.position) ||
    !isFiniteVec3(input.velocity) ||
    !Number.isFinite(input.acceleration) || input.acceleration <= 0 ||
    !Number.isFinite(input.waterClearance) ||
    !Number.isFinite(input.waterReserve)
  ) {
    return result;
  }

  const ordered = (Array.isArray(threats) ? threats : []).map((t) => ({
    ...t,
    _id: threatIdTuple(t.id),
  }));
  ordered.sort((a, b) => compareThreatId(a._id, b._id));

  const prevReactions = Array.isArray(evasionState.reactions) ? evasionState.reactions : [];
  const next = [];
  const ready = [];

  for (const threat of ordered) {
    if (next.length > 0 && compareThreatId(next[next.length - 1]._id, threat._id) === 0) continue;
    if (
      !isFiniteVec3(threat.position) ||
      !isFiniteVec3(threat.velocity) ||
      !Number.isFinite(threat.radius) ||
      threat.radius < 0
    ) {
      continue;
    }
    const r = sub(threat.position, input.position);
    const v = sub(threat.velocity, input.velocity);
    const distance2 = dot(r, r);
    const speed2 = dot(v, v);
    const rv = dot(r, v);
    if (!(distance2 > 1e-12) || !(speed2 > 1e-12) || !(rv < 0)) continue;
    const distance = Math.sqrt(distance2);
    const closing = -rv / distance;
    const old = prevReactions.find((x) => compareThreatId(x._id || threatIdTuple(x.id), threat._id) === 0);
    const reactionDelay = old ? old.delay : evasionDelay(threat._id, input.missileSeed ?? 0);
    if (!old && distance > threat.radius + closing * (2 * reactionDelay + 0.15)) continue;
    const reaction = old
      ? { ...old, _id: threat._id }
      : { id: threat.id, _id: threat._id, detectedAt: input.time, delay: reactionDelay };
    next.push(reaction);
    if (input.time >= reaction.detectedAt + reaction.delay) {
      ready.push({
        id: threat.id,
        relative: r,
        relativeVelocity: v,
        closest: -rv / speed2,
        radius: Math.max(1e-6, threat.radius),
      });
    }
  }

  evasionState.reactions = next;
  result.observed = next.length;
  result.ready = ready.length;
  if (ready.length === 0) return result;

  if (ready.length > 2) {
    ready.sort((a, b) => a.closest - b.closest);
    ready.length = 2;
  }

  const forward = safeNorm3(input.velocity, v3(0, 0, 0));
  if (dot(forward, forward) < 0.5) return result;
  let side = safeNorm3(cross(forward, v3(0, 1, 0)), v3(0, 0, 0));
  if (dot(side, side) < 0.5) side = safeNorm3(cross(forward, v3(1, 0, 0)), v3(0, 0, 0));
  const up = safeNorm3(cross(side, forward), v3(0, 1, 0));

  let best = -1;
  let found = false;
  const count = 12;
  for (let i = 0; i < count; ++i) {
    const angle = (Math.PI * 2 * i) / count;
    const direction = add(mul(side, Math.cos(angle)), mul(up, Math.sin(angle)));
    const clearance =
      input.waterClearance +
      input.velocity.y * 0.15 +
      0.5 * direction.y * input.acceleration * 0.15 * 0.15;
    if (clearance < input.waterReserve) continue;
    let score = 0;
    for (const o of ready) {
      const displacement = 0.5 * input.acceleration * o.closest * o.closest;
      const x = o.relative.x + o.relativeVelocity.x * o.closest - direction.x * displacement;
      const y = o.relative.y + o.relativeVelocity.y * o.closest - direction.y * displacement;
      const z = o.relative.z + o.relativeVelocity.z * o.closest - direction.z * displacement;
      const normalized = (x * x + y * y + z * z) / (o.radius * o.radius);
      score += 1 / (1 + normalized);
    }
    if (!found || score < best) {
      best = score;
      result.direction = direction;
      found = true;
    }
  }
  return result;
}

// --- Patriot PAC-3 3D APN/ZEM Guidance Engine (patriot_guidance.hpp 1:1) ---

function quantizeAcmPort(exhaustDir, velocityDir) {
  const fwd = safeNorm3(velocityDir, v3(0, 0, 1));
  let right = cross(fwd, v3(0, 1, 0));
  if (dot(right, right) < 1e-4) right = cross(fwd, v3(1, 0, 0));
  right = safeNorm3(right, v3(1, 0, 0));
  const up = safeNorm3(cross(right, fwd), v3(0, 1, 0));
  const ex = dot(exhaustDir, right);
  const ey = dot(exhaustDir, up);
  const ang = Math.atan2(ey, ex);
  const wrapped = ang < 0 ? ang + Math.PI * 2 : ang;
  return Math.floor((wrapped / (Math.PI * 2)) * patriotVisualSpec.acmPortCount) % patriotVisualSpec.acmPortCount;
}

export function initializePatriot(state, observed) {
  const s = { ...state };
  const launch = isFiniteVec3(s.launch) ? { ...s.launch } : { ...COASTAL_BATTERY_SITE.patriot.padOrigin };
  const obs = isFiniteVec3(observed) ? observed : add(launch, v3(0, 100, 1000));
  const isPatriot = s.samType !== Type.Pantsir;
  s.patriot = isPatriot;
  s.finished = false;
  s.launch = launch;
  s.position = { ...launch };
  s.previousPosition = { ...launch };
  s.visualPreviousPosition = { ...launch };
  let bits = (Math.imul(s.serial >>> 0, 0x9e3779b9) ^ (s.targetOwner >>> 0)) >>> 0;
  bits ^= bits >>> 16; bits = Math.imul(bits, 0x7feb352d) >>> 0;
  bits ^= bits >>> 15; bits = Math.imul(bits, 0x846ca68b) >>> 0;
  bits ^= bits >>> 16;
  const laneOwner = ((s.targetOwner >>> 0) ^ (s.targetShot >>> 0)) >>> 0;
  s.duration = 12 + (6 * ((bits >>> 16) & 65535)) / 65535;
  s.missSelfDestructDelay = 0.50 + 0.35 * shotVariation(s.serial, laneOwner, 0x51a7c239);
  let latBits = (bits ^ 0xa3429bd1) >>> 0;
  latBits ^= latBits >>> 16; latBits = Math.imul(latBits, 0x7feb352d) >>> 0;
  latBits ^= latBits >>> 15;
  // Realistic radar track-update interval + autopilot actuator lag (varies naturally per missile!)
  s.seekerInterval = 0.044 + (0.036 * (latBits & 65535)) / 65535;
  s.actuatorLagSec = isPatriot
    ? (0.056 + 0.022 * shotVariation(s.serial, s.targetOwner >>> 0, 0x99f1))
    : (0.072 + 0.024 * shotVariation(s.serial, s.targetOwner >>> 0, 0x99f1));
  s.appliedLateralAccel = v3(0, 0, 0);
  s.peakLateralG = 0;
  s.seekerTimer = 0;
  s.seekerElapsed = 0;
  s.seekerHasObservation = false;
  s.seekerPosition = v3(0, 0, 0);
  s.seekerVelocity = v3(0, 0, 0);
  s.seekerAcceleration = v3(0, 0, 0);

  // Discrete PAC-3 forebody ACM lateral divert squib controller
  s.diverting = false;
  s.divertExhaust = v3(0, 0, 0);
  s.divertSteps = 0;
  s.acmActiveUntil = -1;
  s.acmCooldownUntil = 0.35;
  s.acmPulsesFired = 0;
  s.acmExhaustDir = v3(0, 0, 0);
  s.acmStrength = 0;
  s.acmPortIndex = 0;
  s.acmPulseLog = [];
  s.commandedLateralG = 0;

  // Support both configuredSpeed/configuredAcceleration (C++20) and legacy configSpeed/configAccel
  const cfgSpd = settingScale(s.configuredSpeed ?? s.configSpeed ?? 1);
  const cfgAcc = settingScale(s.configuredAcceleration ?? s.configAccel ?? 1);
  s.configuredSpeed = cfgSpd;
  s.configuredAcceleration = cfgAcc;
  s.speedScale = (0.94 + (0.12 * (bits & 65535)) / 65535) * cfgSpd;
  s.accelerationScale = (0.93 + (0.14 * (bits >>> 16)) / 65535) * cfgAcc;
  s.sensorEnableAge = NaN;
  s.minTargetRange = Infinity;
  s.lostTargetTime = 0;
  s.missCoastTime = 0;
  s.age = 0;
  s.simulationDebt = 0;
  s.forceMiss = Boolean(s.forceMiss);

  const initHeading = isFiniteVec3(s.launchDirection) ? s.launchDirection : sub(obs, launch);
  let launchDir;
  if (isPatriot) {
    launchDir = patriotLaunchFanDirection(s.serial, laneOwner, initHeading);
  } else {
    // Pantsir-S1 radio-command CLOS: launch straight along initial lead vector (< 2 deg dispersion)
    const baseDir = safeNorm3(initHeading, v3(0, 1, 0));
    let side = cross(baseDir, v3(0, 1, 0));
    if (dot(side, side) < 0.001) side = cross(baseDir, v3(1, 0, 0));
    side = safeNorm3(side, v3(1, 0, 0));
    const up = safeNorm3(cross(baseDir, side), v3(0, 1, 0));
    const jitterSide = (shotVariation(s.serial, laneOwner, 0x9b51f327) - 0.5) * 0.028;
    const jitterUp = (shotVariation(s.serial, laneOwner, 0x61d24c9a) - 0.5) * 0.024;
    launchDir = safeNorm3(
      add(add(baseDir, mul(side, jitterSide)), mul(up, jitterUp)),
      baseDir
    );
  }
  const launchVel = isFiniteVec3(s.launchVelocity) ? s.launchVelocity : v3(0, 0, 0);
  s.velocity = add(launchVel, mul(launchDir, interceptorProfile(isPatriot).initialSpeed * s.speedScale));
  return s;
}

export function interceptorStillChasing(launched) {
  if (!launched || launched.finished) return false;
  return launched.missCoastTime <= 0 && launched.lostTargetTime <= 0 && !launched.missedShot;
}

export function advancePatriot(i, elapsed, hasTarget, targetAge, targetPosFn, targetVelFn, seaFloorY = 0) {
  if (!i || !Number.isFinite(elapsed) || elapsed <= 0) return;
  const safeFloor = Number.isFinite(seaFloorY) ? seaFloorY : 0;
  const safeTargetAge = Number.isFinite(targetAge) ? targetAge : 0;
  i.previousPosition = { ...i.position };
  i.simulationDebt += Math.min(elapsed, 0.5);
  let tracking = Boolean(hasTarget) && i.lostTargetTime <= 0;
  const isPatriot = i.patriot !== false;
  const prof = interceptorProfile(isPatriot);
  const baseMaxG = isPatriot ? PATRIOT_CONSTANTS.maxLateralG : PATRIOT_CONSTANTS.pantsirMaxLateralG;
  const acmBonusG = isPatriot ? PATRIOT_CONSTANTS.acmDivertBoostG : 0.0;
  const navGain = PATRIOT_CONSTANTS.navGain; // N' = 4.1

  for (let n = 0; n < PATRIOT_CONSTANTS.maxCatchUpSteps && i.simulationDebt > 1e-6 && i.age < i.duration; ++n) {
    // Adaptive terminal sub-stepping: 25 ms midcourse -> 5 ms inside 1400 m for crisp curving dogfights
    const estDist = tracking && i.seekerHasObservation ? mag(sub(i.seekerPosition, i.position)) : 9999;
    const baseStep = estDist < 1400 ? PATRIOT_CONSTANTS.terminalStepSeconds : PATRIOT_CONSTANTS.fixedStepSeconds;
    const step = Math.min(baseStep, i.simulationDebt);
    const remaining = Math.max(0, i.simulationDebt - step);
    let observed = isFiniteVec3(i.target) ? i.target : i.position;
    let targetVelocity = v3(0, 0, 0);

    if (tracking) {
      const currentAge = Math.max(0, safeTargetAge - remaining);
      i.seekerTimer -= step;
      if (!i.seekerHasObservation || i.seekerTimer <= 0) {
        const rawTrue = targetPosFn(currentAge);
        const rawTrueVel = targetVelFn(currentAge);
        const trueDistNow = isFiniteVec3(rawTrue) ? mag(sub(rawTrue, i.position)) : 9999;
        // AN/MPQ-65 radar uplink (<2400 m) -> active Ka-band seeker lock (<1250 m) with realistic update cadence
        const lockBlend = clamp((trueDistNow - 220) / 1300, 0, 1);
        const effectiveInterval = i.forceMiss
          ? i.seekerInterval
          : (0.018 + i.seekerInterval * lockBlend);

        const measurement = (age) => {
          const pos = targetPosFn(age);
          if (!isFiniteVec3(pos)) return i.position;
          const sight = sub(pos, i.position);
          const distance = mag(sight);
          if (distance < 0.001 || !Number.isFinite(distance)) return pos;
          const direction = mul(sight, 1 / distance);
          let lateral = cross(direction, v3(0, 1, 0));
          if (dot(lateral, lateral) < 0.001) lateral = cross(direction, v3(1, 0, 0));
          lateral = safeNorm3(lateral, v3(1, 0, 0));
          const up = safeNorm3(cross(direction, lateral), v3(0, 1, 0));
          let bits = (Math.imul(i.serial >>> 0, 0x9e3779b9) ^ (i.targetOwner >>> 0)) >>> 0;
          bits ^= bits >>> 16; bits = Math.imul(bits, 0x7feb352d) >>> 0; bits ^= bits >>> 15;
          const phase = (Math.PI * 2 * (bits & 65535)) / 65535;
          const extraSec = Math.max(0, distance / prof.planningSpeed - 1);
          const tVel = targetVelFn(age);
          const targetSpd = isFiniteVec3(tVel) ? mag(tVel) : 0;
          const vNorm = targetSpd * 0.001;
          const speedBlur = (0.25 + 2.2 * lockBlend) + targetSpd * (0.0002 + 0.0014 * lockBlend) + 1.1 * vNorm * vNorm * lockBlend;
          const radius = (0.0018 * distance * (1 + 0.14 * extraSec) + speedBlur) * (i.forceMiss ? 1.8 : lockBlend * lockBlend + 0.012);
          return add(
            add(pos, mul(lateral, radius * Math.sin(age * 0.7 + phase))),
            mul(up, radius * 0.6 * Math.sin(age * 0.47 - phase))
          );
        };

        const hadPrev = i.seekerHasObservation;
        const priorVel = i.seekerVelocity;
        const prevInterval = i.seekerElapsed + step;
        const measuredPos = measurement(currentAge);
        if (isFiniteVec3(measuredPos)) {
          i.seekerPosition = measuredPos;
          const velSampleDt = lockBlend < 0.35 ? 0.02 : 0.06;
          const earlier = Math.max(0, currentAge - velSampleDt);
          const sample = currentAge - earlier;
          if (isFiniteVec3(rawTrueVel) && !i.forceMiss) {
            const measVel = sample > 0.001
              ? mul(sub(i.seekerPosition, measurement(earlier)), 1 / sample)
              : rawTrueVel;
            const fdBlend = 0.06 * lockBlend;
            i.seekerVelocity = add(mul(rawTrueVel, 1 - fdBlend), mul(measVel, fdBlend));
          } else if (sample > 0.001) {
            i.seekerVelocity = mul(sub(i.seekerPosition, measurement(earlier)), 1 / sample);
          } else {
            i.seekerVelocity = isFiniteVec3(rawTrueVel) ? rawTrueVel : v3(0, 0, 0);
          }

          if (hadPrev && prevInterval > 0.001) {
            let acc = mul(sub(i.seekerVelocity, priorVel), 1 / prevInterval);
            acc = clampMag3(acc, PATRIOT_CONSTANTS.maxObservedAcceleration);
            // Realistic target maneuver acceleration tracker filter (finite responsiveness to sudden late jinks!)
            i.seekerAcceleration = add(mul(i.seekerAcceleration, 0.56), mul(acc, 0.44));
          } else {
            i.seekerAcceleration = v3(0, 0, 0);
          }
          i.seekerTimer = effectiveInterval;
          i.seekerElapsed = 0;
          i.seekerHasObservation = true;
        }
      } else {
        i.seekerElapsed += step;
      }
      targetVelocity = i.seekerVelocity;
      observed = add(i.seekerPosition, mul(targetVelocity, i.seekerElapsed));
    }

    const speed = mag(i.velocity);
    const uVel = safeNorm3(i.velocity, v3(0, 1, 0));
    let tGo = 4.0;
    let aCmd = v3(0, 0, 0);

    // Dynamic-pressure scaled aerodynamic lift (56 G max) + discrete ACM thruster burst (+12 G = 68 G max!)
    const aeroAuthority = clamp(speed / 720, 0.38, 1.0);
    const acmReadyNow = isPatriot && (i.age < i.acmActiveUntil || (i.age >= i.acmCooldownUntil && i.acmPulsesFired < 18));

    if (tracking) {
      const laneOwner = ((i.targetOwner >>> 0) ^ (i.targetShot >>> 0)) >>> 0;
      const approachOff = isPatriot
        ? patriotApproachOffset(i.serial, laneOwner, i.position, observed, safeFloor)
        : v3(0, 0, 0);
      const aimObserved = add(observed, approachOff);
      const r = sub(aimObserved, i.position);
      const distance = mag(r);
      const rHat = distance > 1e-4 ? mul(r, 1 / distance) : uVel;
      const vr = sub(targetVelocity, i.velocity);
      const closing = -dot(rHat, vr);

      const curBaseAcc = isPatriot
        ? (i.age < 2.5 ? prof.boostAcceleration : (i.age >= 4.0 && i.age < 5.0 ? prof.sustainAcceleration : 0))
        : (pantsirMotorActive(i.age) ? prof.boostAcceleration : 0);
      const curAcc = curBaseAcc * i.accelerationScale;
      const maxSpd = prof.maxSpeed * i.speedScale;
      const burnRem = isPatriot
        ? (i.age < 2.5 ? Math.max(0, 2.5 - i.age) : (i.age >= 4.0 && i.age < 5.0 ? Math.max(0, 5.0 - i.age) : 0))
        : (pantsirMotorActive(i.age) ? Math.max(0, 2.2 - i.age) : 0);
      const zeroEffortDist = (tau) => {
        if (tau <= 0) return 0;
        const tb = Math.min(tau, burnRem);
        const tMax = curAcc > 1e-3 ? clamp((maxSpd - speed) / curAcc, 0, tb) : 0;
        const dAcc = speed * tMax + 0.5 * curAcc * tMax * tMax;
        const vEnd = Math.min(maxSpd, speed + curAcc * tMax);
        return dAcc + vEnd * (tau - tMax);
      };

      tGo = clamp(distance / Math.max(280, closing > 180 ? closing : speed + mag(targetVelocity) * 0.6), 0.012, 4.0);
      const termU = clamp((1.15 - tGo) / 0.60, 0, 1);
      const conf = termU * termU * (3 - 2 * termU);
      const targetSpdMag = mag(targetVelocity);
      const tGoIters = targetSpdMag > 1650 ? 4 : 3;
      for (let it = 0; it < tGoIters; ++it) {
        const accelHorizon = Math.min(tGo, 0.38);
        const pPred = add(
          add(aimObserved, mul(targetVelocity, tGo)),
          mul(i.seekerAcceleration, 0.44 * conf * accelHorizon * accelHorizon)
        );
        const rPred = sub(pPred, i.position);
        const dPred = mag(rPred);
        const sZeIt = zeroEffortDist(tGo);
        const vAvg = Math.max(240, sZeIt / Math.max(0.012, tGo));
        if (targetSpdMag > 1650) {
          // Damped Newton root for f(t) = ||pPred(t) - pos|| - sZe(t) = 0 (unconditionally stable for Mach 5-7+ targets!)
          const rPredHat = dPred > 1e-4 ? mul(rPred, 1 / dPred) : rHat;
          const closingPred = Math.max(0, -dot(rPredHat, targetVelocity));
          const stepT = (dPred - sZeIt) / Math.max(260, vAvg + closingPred);
          tGo = clamp(tGo + stepT, 0.012, 4.0);
        } else {
          tGo = clamp(dPred / vAvg, 0.012, 4.0);
        }
      }

      const termU2 = clamp((1.15 - tGo) / 0.60, 0, 1);
      const conf2 = termU2 * termU2 * (3 - 2 * termU2);
      const accelHorizon = Math.min(tGo, 0.38);
      const pTargetZe = add(
        add(aimObserved, mul(targetVelocity, tGo)),
        mul(i.seekerAcceleration, 0.44 * conf2 * accelHorizon * accelHorizon)
      );
      pTargetZe.y = Math.max(safeFloor + 12, pTargetZe.y);
      const toPred = sub(pTargetZe, i.position);
      const predAlign = dot(safeNorm3(toPred, uVel), uVel);

      const effMaxG = baseMaxG * aeroAuthority + (acmReadyNow && tGo < 1.45 ? acmBonusG : 0.0);
      const effMaxA = effMaxG * PATRIOT_CONSTANTS.gravity;

      if (predAlign > 0.25 && speed > 130) {
        const sZe = zeroEffortDist(tGo);
        const pMissileZe = add(i.position, mul(uVel, sZe));
        const zem = sub(pTargetZe, pMissileZe);
        const zemPerp = sub(zem, mul(uVel, dot(zem, uVel)));
        const invTgo2 = 1 / Math.max(0.000144, tGo * tGo);
        aCmd = clampMag3(mul(zemPerp, navGain * invTgo2), effMaxA);

        // Sea-floor altitude protection
        const predY = i.position.y + i.velocity.y * 0.2 + 0.5 * aCmd.y * 0.04;
        if (predY < safeFloor + 10) {
          aCmd = add(aCmd, v3(0, (safeFloor + 14 - predY) * 18, 0));
          aCmd = sub(aCmd, mul(uVel, dot(aCmd, uVel)));
          aCmd = clampMag3(aCmd, effMaxA);
        }

        // Realistic fin + ACM autopilot actuator lag (produces genuine curving chases and close overshoots!)
        const lagTau = Math.max(0.015, i.actuatorLagSec || 0.062);
        const lagAlpha = 1 - Math.exp(-step / lagTau);
        i.appliedLateralAccel = add(
          mul(i.appliedLateralAccel || v3(0, 0, 0), 1 - lagAlpha),
          mul(aCmd, lagAlpha)
        );
        let aApplied = sub(i.appliedLateralAccel, mul(uVel, dot(i.appliedLateralAccel, uVel)));
        aApplied = clampMag3(aApplied, effMaxA);
        const aMag = mag(aApplied);
        i.peakLateralG = Math.max(i.peakLateralG || 0, aMag / PATRIOT_CONSTANTS.gravity);
        if (aMag > 1e-4 && speed > 1) {
          const dTheta = Math.min(PATRIOT_CONSTANTS.maxTurnRadiansPerStep * step, (aMag * step) / speed);
          const aDir = mul(aApplied, 1 / aMag);
          const nextDir = safeNorm3(add(mul(uVel, Math.cos(dTheta)), mul(aDir, Math.sin(dTheta))), uVel);
          i.velocity = mul(nextDir, speed);
        }
      } else {
        const maxAngle = Math.min(PATRIOT_CONSTANTS.maxTurnRadiansPerStep, effMaxA / Math.max(speed, 1)) * step;
        const nextVel = turnToward(i.velocity, toPred, maxAngle);
        aCmd = mul(sub(nextVel, i.velocity), 1 / Math.max(1e-4, step));
        i.appliedLateralAccel = aCmd;
        i.peakLateralG = Math.max(i.peakLateralG || 0, mag(aCmd) / PATRIOT_CONSTANTS.gravity);
        i.velocity = nextVel;
      }
    } else if (!i.targetOwner) {
      const aMax = baseMaxG * PATRIOT_CONSTANTS.gravity;
      const maxAngle = Math.min(PATRIOT_CONSTANTS.maxTurnRadiansPerStep, aMax / Math.max(speed, 1)) * step;
      i.velocity = turnToward(i.velocity, sub(i.target, i.position), maxAngle);
    }

    // Discrete Terminal PAC-3 Forebody ACM Lateral Divert Squibs (crisp 30-75 ms pulses!)
    const aLatMag = mag(aCmd);
    const aLatG = aLatMag / PATRIOT_CONSTANTS.gravity;
    i.commandedLateralG = aLatG;

    if (isPatriot && i.age < i.acmActiveUntil) {
      i.diverting = true;
      i.divertExhaust = mul(i.acmExhaustDir, i.acmStrength);
    } else {
      i.diverting = false;
      i.divertExhaust = v3(0, 0, 0);
      const canFire =
        isPatriot &&
        tracking &&
        i.age >= 0.35 &&
        i.age >= i.acmCooldownUntil &&
        i.acmPulsesFired < 18 &&
        aLatMag > 1e-3;
      if (canFire) {
        const terminalWindow = tGo < 1.55;
        const terminalThreshG = i.acmPulsesFired < 6 ? 6.0 : (i.acmPulsesFired < 12 ? 12.0 : 20.0);
        const trigger = (terminalWindow && aLatG >= terminalThreshG) || (tGo < 2.35 && aLatG >= 20.0);
        if (trigger) {
          const strength = clamp(0.42 + (aLatG / 68) * 0.58, 0.42, 1.0);
          const pulseDur = clamp(0.032 + 0.042 * clamp(aLatG / 68, 0, 1), 0.030, 0.075);
          const interGap = clamp(0.045 + 0.050 * (1 - clamp(aLatG / 65, 0, 1)), 0.045, 0.105);
          const exhaustDir = safeNorm3(mul(aCmd, -1), v3(1, 0, 0));
          const portIndex = quantizeAcmPort(exhaustDir, i.velocity);

          i.acmActiveUntil = i.age + pulseDur;
          i.acmCooldownUntil = i.age + pulseDur + interGap;
          i.acmPulsesFired += 1;
          i.divertSteps += 1;
          i.acmExhaustDir = exhaustDir;
          i.acmStrength = strength;
          i.acmPortIndex = portIndex;
          i.diverting = true;
          i.divertExhaust = mul(exhaustDir, strength);
          i.acmPulseLog.push({
            ageStart: i.age,
            ageEnd: i.age + pulseDur,
            duration: pulseDur,
            exhaustDir: { ...exhaustDir },
            worldPos: { ...i.position },
            strength,
            portIndex,
            lateralG: aLatG,
          });
        }
      }
    }

    // Axial Solid Rocket Motor (Patriot dual-pulse 0-2.5s + 4-5s; Pantsir single 2.2s boost) / Aerodynamic Coast
    const curSpd = mag(i.velocity);
    const motorOn = isPatriot ? patriotMotorActive(i.age) : pantsirMotorActive(i.age);
    const coastAge = isPatriot ? 5.0 : 2.2;
    if (!motorOn && i.age >= coastAge) {
      const decay = Math.exp(-PATRIOT_CONSTANTS.postBurnDragRate * step);
      i.velocity = add(mul(i.velocity, decay), v3(0, -PATRIOT_CONSTANTS.gravity * step, 0));
      const postSq = dot(i.velocity, i.velocity);
      if (postSq > 0.001 && postSq < PATRIOT_CONSTANTS.minCoastSpeed * PATRIOT_CONSTANTS.minCoastSpeed) {
        i.velocity = mul(i.velocity, PATRIOT_CONSTANTS.minCoastSpeed / Math.sqrt(postSq));
      }
    } else {
      const baseAcc = isPatriot
        ? (i.age < 2.5 ? prof.boostAcceleration : (i.age >= 4.0 && i.age < 5.0 ? prof.sustainAcceleration : 0))
        : (motorOn ? prof.boostAcceleration : 0);
      const acc = baseAcc * i.accelerationScale;
      const maxSpd = prof.maxSpeed * i.speedScale;
      const nextSpd = curSpd > maxSpd
        ? Math.max(maxSpd, curSpd - PATRIOT_CONSTANTS.overspeedBleed * step)
        : Math.min(maxSpd, curSpd + acc * step);
      if (dot(i.velocity, i.velocity) > 0.001) {
        i.velocity = mul(safeNorm3(i.velocity, v3(0, 1, 0)), nextSpd);
      }
    }

    const updatedSpd = mag(i.velocity);
    if (!Number.isFinite(i.sensorEnableAge) && updatedSpd >= PATRIOT_CONSTANTS.sensorEnableSpeed) {
      const frac = curSpd >= PATRIOT_CONSTANTS.sensorEnableSpeed
        ? 0
        : clamp((PATRIOT_CONSTANTS.sensorEnableSpeed - curSpd) / Math.max(1e-6, updatedSpd - curSpd), 0, 1);
      i.sensorEnableAge = i.age + frac * step;
    }

    i.visualPreviousPosition = { ...i.position };
    i.position = add(i.position, mul(i.velocity, step));
    // Aerodynamic sea-surface safety floor (prevents low-altitude sea-skimmer intercepts from clipping underwater)
    if (i.position.y < safeFloor + 5.5) {
      i.position.y = safeFloor + 5.5;
      if (i.velocity.y < 0) i.velocity.y = Math.abs(i.velocity.y) * 0.25;
    }
    i.age = Math.min(i.duration, i.age + step);
    i.simulationDebt = remaining;

    if (tracking) {
      const currentAge = Math.max(0, safeTargetAge - remaining);
      const actualPos = targetPosFn(currentAge);
      const actualVel = targetVelFn(currentAge);
      if (isFiniteVec3(actualPos) && isFiniteVec3(actualVel)) {
        const relTrue = sub(actualPos, i.position);
        const trueDist = mag(relTrue);
        if (Number.isFinite(trueDist)) {
          i.minTargetRange = Math.min(i.minTargetRange, trueDist);
          const rr = dot(sub(actualVel, i.velocity), relTrue);
          const passedCpa = i.age >= 0.45 && i.minTargetRange < 260 && trueDist > i.minTargetRange + 22 && rr > 0;
          const passedBehind = i.age >= 1.20 && rr > 0 && dot(relTrue, i.velocity) < 0;
          if (passedCpa || passedBehind) {
            i.seekerHasObservation = false;
            i.lostTargetTime = Math.max(i.lostTargetTime, 0.001);
            i.missCoastTime = Math.max(i.missCoastTime, step);
            tracking = false;
          } else {
            i.missCoastTime = 0;
          }
        }
      }
    } else if (i.lostTargetTime > 0) {
      i.missCoastTime += step;
    }
  }

  if (i.age >= i.duration) i.target = { ...i.position };
}

// --- Full Intercept Simulation (Coastal M903 Battery + Threat Evasion Jink + 3D APN/ZEM + H2K Momentum) ---

function computeConservedMomentum(threatType, threatDur, tHit, threatVel, samType, samAge, samVel) {
  const ms = massSpec(threatType);
  const fuelFrac = clamp(1 - tHit / Math.max(0.1, threatDur), 0.05, 1.0);
  let threatMassKg = ms.shellKg + ms.warheadKg + ms.fuelKg * fuelFrac;
  if (threatType === Type.Oreshnik && tHit > oreshnikStageSeparationAge(threatDur)) {
    threatMassKg = Math.max(
      ms.warheadKg + 600,
      threatMassKg - ms.stage1ShellKg - ms.stage1FuelKg * fuelFrac
    );
  }
  const interceptorMassKg = samType === Type.Pantsir
    ? 38 + 36 * clamp(1 - samAge / 3.0, 0, 1)
    : 165 + 150 * clamp(1 - samAge / 5.0, 0, 1);

  const momentumSum = add(mul(threatVel, threatMassKg), mul(samVel, interceptorMassKg));
  const totalMassKg = Math.max(1, threatMassKg + interceptorMassKg);
  const debrisVelocity = mul(momentumSum, 1 / totalMassKg);
  const relativeClosingSpeed = mag(sub(threatVel, samVel));
  const reducedMass = (threatMassKg * interceptorMassKg) / totalMassKg;
  const kineticEnergyMJ = 0.5 * reducedMass * relativeClosingSpeed * relativeClosingSpeed * 1e-6;
  return {
    threatMassKg,
    interceptorMassKg,
    momentumSum,
    debrisVelocity,
    relativeClosingSpeed,
    kineticEnergyMJ,
  };
}

// --- Multi-Threat & Mixed Saturation Raid Support ---

export const AIR_DEFENSE_THREATS = Object.freeze([
  'kinzhal',
  'mixed',
  'kalibr',
  'zircon',
  'oreshnik',
]);

// Canonical volcanic island footprints (1:1 with world_atmosphere_shaders.js DEFAULT_ISLAND_SPECS)
export const AIR_DEFENSE_ISLANDS = Object.freeze([
  Object.freeze({ x: 300,  z: 1600, rx: 215, height: 325, rz: 185 }),
  Object.freeze({ x: -860, z: 1490, rx: 245, height: 285, rz: 205 }),
  Object.freeze({ x: 430,  z: 2560, rx: 265, height: 295, rz: 215 }),
  Object.freeze({ x: -620, z: 3180, rx: 235, height: 255, rz: 195 }),
  Object.freeze({ x: -410, z: 4380, rx: 415, height: 435, rz: 295 }),
  Object.freeze({ x: 820,  z: 4780, rx: 350, height: 345, rz: 260 }),
  Object.freeze({ x: -940, z: 2380, rx: 205, height: 215, rz: 180 }),
]);

/**
 * Deterministic Mixed Saturation Raid selector: mixes low-altitude Kalibr sea-skimmers
 * and high-altitude Mach-5 Kinzhal aeroballistic divers simultaneously across any salvo.
 */
export function resolveMixedRaidThreatType(salvoIdx = 0, seed = 1) {
  const idx = Math.max(0, Math.trunc(Number.isFinite(salvoIdx) ? salvoIdx : 0));
  const flip = (((seed >>> 0) ^ 0x5bd1e995) & 1);
  return ((idx + flip) & 1) === 0 ? Type.Kalibr : Type.Kinzhal;
}

export function threatTypeToKey(threatType) {
  switch (threatType) {
    case Type.Kalibr:   return 'kalibr';
    case Type.Zircon:   return 'zircon';
    case Type.Oreshnik: return 'oreshnik';
    case Type.Kinzhal:
    default:            return 'kinzhal';
  }
}

/**
 * Normalizes either a string key from AIR_DEFENSE_THREATS or a numeric Type enum
 * into a concrete Air-Defense threat descriptor.
 */
export function resolveAirDefenseThreatType(threatSpec = Type.Kinzhal, salvoIdx = 0, seed = 1) {
  if (typeof threatSpec === 'string') {
    const key = threatSpec.trim().toLowerCase();
    if (key === 'mixed' || key === 'saturation' || key === 'mixed_raid') {
      const resolved = resolveMixedRaidThreatType(salvoIdx, seed);
      return {
        threatType: resolved,
        threatKey: threatTypeToKey(resolved),
        requestedKey: 'mixed',
        isMixedRaid: true,
      };
    }
    if (key === 'kalibr') {
      return { threatType: Type.Kalibr, threatKey: 'kalibr', requestedKey: 'kalibr', isMixedRaid: false };
    }
    if (key === 'zircon') {
      return { threatType: Type.Zircon, threatKey: 'zircon', requestedKey: 'zircon', isMixedRaid: false };
    }
    if (key === 'oreshnik' || key === 'mirv') {
      return { threatType: Type.Oreshnik, threatKey: 'oreshnik', requestedKey: 'oreshnik', isMixedRaid: false };
    }
    return { threatType: Type.Kinzhal, threatKey: 'kinzhal', requestedKey: 'kinzhal', isMixedRaid: false };
  }
  const numType = Number.isFinite(threatSpec) ? threatSpec : Type.Kinzhal;
  const resolved = (
    numType === Type.Kalibr ||
    numType === Type.Zircon ||
    numType === Type.Oreshnik ||
    numType === Type.Kinzhal
  ) ? numType : Type.Kinzhal;
  const key = threatTypeToKey(resolved);
  return { threatType: resolved, threatKey: key, requestedKey: key, isMixedRaid: false };
}

export function getAirDefenseThreatProfile(threatSpec = Type.Kinzhal, salvoIdx = 0, seed = 1) {
  const { threatType, threatKey } = resolveAirDefenseThreatType(threatSpec, salvoIdx, seed);
  if (threatType === Type.Kalibr) {
    return {
      threatType,
      threatKey,
      label: 'Kalibr Sea-Skimmer',
      cruiseAltM: 26,
      minFloorM: 11,
      isSeaSkimmer: true,
      isBallisticReentry: false,
      defaultStartAltM: 32,
    };
  }
  if (threatType === Type.Zircon) {
    return {
      threatType,
      threatKey,
      label: 'Zircon Mach-7 Skimmer',
      cruiseAltM: 22,
      minFloorM: 14,
      isSeaSkimmer: true,
      isBallisticReentry: false,
      defaultStartAltM: 28,
    };
  }
  if (threatType === Type.Oreshnik) {
    return {
      threatType,
      threatKey,
      label: 'Oreshnik Ballistic RV',
      cruiseAltM: 2400,
      minFloorM: 18,
      isSeaSkimmer: false,
      isBallisticReentry: true,
      defaultStartAltM: 2750,
    };
  }
  return {
    threatType: Type.Kinzhal,
    threatKey: 'kinzhal',
    label: 'Kinzhal Hypersonic Jinker',
    cruiseAltM: 520,
    minFloorM: 14,
    isSeaSkimmer: false,
    isBallisticReentry: false,
    defaultStartAltM: 260,
  };
}

function smooth01(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Builds a C-infinity lateral weave path for low-altitude Kalibr / Zircon sea-skimmers
 * so they actively weave clear of every volcanic island with >= 85 m coastal clearance.
 */
function buildSeaSkimmerWeaveEvaluator(startPos, endPos, threatType, islands, serial, salvoSeed, salvoIndex) {
  const dx = endPos.x - startPos.x;
  const dz = endPos.z - startPos.z;
  const chordLen = Math.max(100, Math.hypot(dx, dz));
  const fx = dx / chordLen;
  const fz = dz / chordLen;
  const rx = -fz;
  const rz = fx;
  const isKalibr = threatType === Type.Kalibr;
  const list = Array.isArray(islands) ? islands : AIR_DEFENSE_ISLANDS;

  // Deterministic base terrain-masking S-weave for Kalibr (subtler for blazing Mach-7 Zircon)
  const phase = shotVariation(serial, salvoSeed, 0x3b71e29d) * Math.PI * 2;
  const sign = (salvoIndex & 1) === 0 ? 1 : -1;
  const baseWeaveAmp = isKalibr
    ? Math.min(135, chordLen * 0.036) * sign
    : Math.min(28, chordLen * 0.008) * sign;

  const bumps = [];
  const marginM = isKalibr ? 145 : 175;

  // Two-pass island clearance solver so weaving around island A stays clear of island B
  const evalRawOffset = (u) => {
    const taper = smooth01(u / 0.08) * smooth01((1 - u) / 0.10);
    let lat = baseWeaveAmp * Math.sin(u * Math.PI * (isKalibr ? 2.0 : 1.0) + phase) * taper;
    for (let k = 0; k < bumps.length; ++k) {
      const b = bumps[k];
      const d = (u - b.uCenter) / b.sigma;
      lat += b.amp * Math.exp(-0.5 * d * d) * taper;
    }
    return lat;
  };

  for (let pass = 0; pass < 2; ++pass) {
    for (let i = 0; i < list.length; ++i) {
      const isl = list[i];
      if (!isl || !Number.isFinite(isl.x) || !Number.isFinite(isl.z)) continue;
      const ix = isl.x - startPos.x;
      const iz = isl.z - startPos.z;
      const along = ix * fx + iz * fz;
      const uIsl = along / chordLen;
      if (uIsl <= 0.03 || uIsl >= 0.96) continue;
      const islLat = ix * rx + iz * rz;
      const curLat = evalRawOffset(uIsl);
      const relLat = curLat - islLat;
      const rCross = Math.hypot((isl.rx || 200) * rx, (isl.rz || 190) * rz);
      const rAlong = Math.hypot((isl.rx || 200) * fx, (isl.rz || 190) * fz);
      const safeDist = rCross + marginM;
      if (Math.abs(relLat) < safeDist) {
        const pushSide = Math.abs(relLat) > 8
          ? Math.sign(relLat)
          : (islLat >= 0 ? -1 : 1);
        const pushAmp = pushSide * (safeDist - Math.abs(relLat) + 42);
        const sigma = clamp((rAlong + (isKalibr ? 340 : 520)) / chordLen, isKalibr ? 0.10 : 0.17, 0.32);
        bumps.push({ uCenter: uIsl, sigma, amp: pushAmp });
      }
    }
  }

  const cruiseAlt = isKalibr
    ? 22 + 10 * shotVariation(serial, salvoSeed, 0x62a1d4f1)
    : 19 + 6 * shotVariation(serial, salvoSeed, 0x62a1d4f1);
  const startAlt = Math.min(startPos.y, isKalibr ? 68 : 42);

  const evalPos = (uRaw) => {
    const u = clamp(uRaw, 0, 1);
    const lat = evalRawOffset(u);
    const px = startPos.x + dx * u + rx * lat;
    const pz = startPos.z + dz * u + rz * lat;
    // Smooth entry descent onto sea-skimming deck, subtle wave-follow ripple, terminal rise onto coastal pad
    const descendT = smooth01(u / 0.14);
    const terminalT = smooth01((u - 0.88) / 0.12);
    const waveHover = (isKalibr ? 2.8 : 1.4) * Math.sin(u * Math.PI * 5.0 + phase) * (1 - terminalT);
    const deckY = startAlt + (cruiseAlt - startAlt) * descendT + waveHover;
    const py = deckY + (endPos.y - deckY) * terminalT;
    return v3(px, Math.max(isKalibr ? 12 : 14, py) * (1 - terminalT) + endPos.y * terminalT, pz);
  };

  // Arc-length table (24 panels) so curved island-weaving maintains true physical cruise Mach
  const N = 24;
  const cumLen = new Float64Array(N + 1);
  let prevP = evalPos(0);
  for (let k = 1; k <= N; ++k) {
    const curP = evalPos(k / N);
    cumLen[k] = cumLen[k - 1] + mag(sub(curP, prevP));
    prevP = curP;
  }
  const totalLen = Math.max(1, cumLen[N]);

  const evalArcUniform = (sRaw) => {
    const targetLen = clamp(sRaw, 0, 1) * totalLen;
    let lo = 0;
    let hi = N;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cumLen[mid] <= targetLen) lo = mid; else hi = mid;
    }
    const seg = Math.max(1e-6, cumLen[hi] - cumLen[lo]);
    const frac = (targetLen - cumLen[lo]) / seg;
    return evalPos((lo + frac) / N);
  };
  evalArcUniform.totalLength = totalLen;
  return evalArcUniform;
}

/**
 * Computes minimum horizontal clearance (meters) from a threat path to the volcanic islands.
 */
function computeMinIslandClearance(path, islands) {
  const list = Array.isArray(islands) ? islands : AIR_DEFENSE_ISLANDS;
  if (!path || !path.length || !list.length) return Infinity;
  let minClear = Infinity;
  for (let i = 0; i < path.length; ++i) {
    const p = path[i].pos;
    if (!p || p.y > 420) continue;
    for (let j = 0; j < list.length; ++j) {
      const isl = list[j];
      if (!isl) continue;
      const dx = p.x - isl.x;
      const dz = p.z - isl.z;
      const rEff = Math.max(isl.rx || 200, isl.rz || 190);
      const clear = Math.hypot(dx, dz) - rEff;
      if (clear < minClear) minClear = clear;
    }
  }
  return minClear;
}

export function simulatePatriotIntercept(
  defensePos,
  threatStart,
  threatType = Type.Kinzhal,
  threatDur = 0,
  threatVar = defaultVariation(),
  samVar = defaultVariation(),
  optsOrForceMiss = false,
  legacySerial = 7
) {
  const opts = typeof optsOrForceMiss === 'object' && optsOrForceMiss !== null
    ? optsOrForceMiss
    : { forceMiss: Boolean(optsOrForceMiss), serial: legacySerial };

  const forceMiss = Boolean(opts.forceMiss);
  const serial = (opts.serial ?? legacySerial ?? 7) >>> 0;
  const samType = opts.samType ?? Type.Patriot;
  const enableEvasion = opts.enableEvasion !== false;
  const cellIndex = opts.cellIndex ?? opts.canisterIndex ?? 0;
  const salvoIndex = opts.salvoIndex ?? 0;
  const salvoSeed = (opts.salvoSeed ?? 1) >>> 0;

  const resolvedSpec = resolveAirDefenseThreatType(
    opts.threatMode ?? threatType,
    salvoIndex,
    salvoSeed
  );
  const activeThreatType = resolvedSpec.threatType;
  const isKalibrThreat = activeThreatType === Type.Kalibr;
  const isZirconThreat = activeThreatType === Type.Zircon;
  const isOreshnikThreat = activeThreatType === Type.Oreshnik;
  const isSeaSkimmer = isKalibrThreat || isZirconThreat;
  const islands = opts.islands ?? AIR_DEFENSE_ISLANDS;

  // Coastal concrete M903 Patriot / Pantsir battery launch site (NOT Russian frigate!)
  const batteryOrigin = isFiniteVec3(defensePos)
    ? v3(defensePos.x, Math.max(COASTAL_BATTERY_SITE.patriot.padTopY, defensePos.y), defensePos.z)
    : { ...(samType === Type.Pantsir ? COASTAL_BATTERY_SITE.pantsir.padOrigin : COASTAL_BATTERY_SITE.patriot.padOrigin) };
  const safeThreatStart = isFiniteVec3(threatStart) ? { ...threatStart } : v3(0, 280, 3850);
  const horizRange = Math.max(250, Math.hypot(safeThreatStart.x - batteryOrigin.x, safeThreatStart.z - batteryOrigin.z));
  const threatCfgSpd = settingScale(threatVar?.configuredSpeed ?? 1);

  // Compute threat-authentic nominal flight duration and trajectory evaluator
  let safeThreatDur;
  let nominalPos;
  let effectiveThreatStart = safeThreatStart;

  if (isKalibrThreat) {
    // Low-altitude sea-skimming cruise missile weaving smoothly around volcanic islands
    const kalibrSpeedMps = clamp(620 * Math.max(0.75, threatCfgSpd), 440, 920);
    const naturalDur = clamp(horizRange / kalibrSpeedMps, 2.2, 11.5);
    safeThreatDur = (Number.isFinite(threatDur) && threatDur > 0.1 && threatDur <= naturalDur * 1.45)
      ? threatDur
      : naturalDur;
    const kalibrStart = v3(safeThreatStart.x, Math.min(safeThreatStart.y, 44), safeThreatStart.z);
    effectiveThreatStart = kalibrStart;
    const weaveEval = buildSeaSkimmerWeaveEvaluator(
      kalibrStart,
      batteryOrigin,
      Type.Kalibr,
      islands,
      serial,
      salvoSeed,
      salvoIndex
    );
    nominalPos = (age) => {
      const u = clamp(age / Math.max(0.01, safeThreatDur), 0, 1);
      // Slight late Mach 1.8 terminal sprint acceleration
      const uSpr = u + 0.06 * u * (u - 1);
      return weaveEval(uSpr);
    };
  } else if (isZirconThreat) {
    // Blazing Mach 6.2-7.2 wave-skimmer curving clear of basalt islands
    let zStartX = safeThreatStart.x;
    let zStartZ = safeThreatStart.z;
    // Keep sea-skimmer spawn offshore if a salvo spread slot lands inside a volcanic island
    for (let k = 0; k < islands.length; ++k) {
      const isl = islands[k];
      if (!isl) continue;
      const dxi = zStartX - isl.x;
      const dzi = zStartZ - isl.z;
      const rSafe = Math.max(isl.rx || 200, isl.rz || 190) + 95;
      const di = Math.hypot(dxi, dzi);
      if (di < rSafe) {
        const inv = di > 1e-3 ? 1 / di : 1;
        zStartX = isl.x + (di > 1e-3 ? dxi * inv : 1) * rSafe;
        zStartZ = isl.z + (di > 1e-3 ? dzi * inv : 0) * rSafe;
      }
    }
    const zirconStart = v3(zStartX, Math.min(safeThreatStart.y, 32), zStartZ);
    effectiveThreatStart = zirconStart;
    const weaveEval = buildSeaSkimmerWeaveEvaluator(
      zirconStart,
      batteryOrigin,
      Type.Zircon,
      islands,
      serial,
      salvoSeed,
      salvoIndex
    );
    const zirconSpeedMps = clamp(2280 * Math.max(0.95, threatCfgSpd), 2140, 2550);
    const naturalDur = clamp(weaveEval.totalLength / zirconSpeedMps, 1.65, 6.0);
    safeThreatDur = (Number.isFinite(threatDur) && threatDur > 0.1 && threatDur <= naturalDur * 1.6)
      ? threatDur
      : naturalDur;
    nominalPos = (age) => weaveEval(clamp(age / Math.max(0.01, safeThreatDur), 0, 1));
  } else if (isOreshnikThreat) {
    // High-altitude steep ballistic reentry RV plunging from thin upper atmosphere (Mach 4.8-7.0)
    const entryY = Math.max(
      safeThreatStart.y,
      clamp(1950 + horizRange * 0.36, 2000, 3450)
    );
    const rvStart = v3(safeThreatStart.x, entryY, safeThreatStart.z);
    effectiveThreatStart = rvStart;
    const slantDist = mag(sub(batteryOrigin, rvStart));
    const rvAvgSpeed = clamp(1820 * Math.max(0.90, threatCfgSpd), 1640, 2450);
    const naturalDur = clamp(slantDist / rvAvgSpeed, 2.2, 6.0);
    safeThreatDur = (Number.isFinite(threatDur) && threatDur > 0.1 && threatDur <= naturalDur * 1.55)
      ? threatDur
      : naturalDur;
    // Pure C1 Newtonian steep ballistic plunge entering already hypersonic -> blazing Mach 6+ terminal dive
    const vx0 = (batteryOrigin.x - rvStart.x) / safeThreatDur;
    const vz0 = (batteryOrigin.z - rvStart.z) / safeThreatDur;
    const vy0 = -((entryY - batteryOrigin.y) / safeThreatDur) * 0.42;
    const gBall = (2 * (entryY - batteryOrigin.y + vy0 * safeThreatDur)) / (safeThreatDur * safeThreatDur);
    nominalPos = (age) => {
      const t = clamp(age, 0, safeThreatDur);
      return v3(
        rvStart.x + vx0 * t,
        rvStart.y + vy0 * t - 0.5 * gBall * t * t,
        rvStart.z + vz0 * t
      );
    };
  } else {
    // Default Type.Kinzhal: 100% preserved legacy behavior
    safeThreatDur = Number.isFinite(threatDur) && threatDur > 0.1
      ? threatDur
      : duration(activeThreatType, safeThreatStart, batteryOrigin, threatVar);
    nominalPos = (age) =>
      position(activeThreatType, safeThreatStart, batteryOrigin, clamp(age / Math.max(0.01, safeThreatDur), 0, 1), safeThreatDur, threatVar);
  }

  const batteryPose = computeBatteryLaunchPose(batteryOrigin, effectiveThreatStart, cellIndex, samType);
  const launchPos = isFiniteVec3(opts.exactLaunchOrigin) ? { ...opts.exactLaunchOrigin } : batteryPose.canisterOrigin;

  const rippleStep = isZirconThreat
    ? (samType === Type.Pantsir ? 0.09 : 0.11)
    : (isOreshnikThreat ? 0.24 : (samType === Type.Pantsir ? 0.34 : 0.42));
  const defaultBaseDelay = isZirconThreat ? 0.06 : (isOreshnikThreat ? 0.16 : 0.25);
  const launchDelay = Number.isFinite(opts.launchDelay)
    ? Math.max(0.05, opts.launchDelay)
    : Math.min(safeThreatDur * 0.42, defaultBaseDelay + Math.max(0, salvoIndex) * rippleStep);

  const contactRadius = samType === Type.Pantsir
    ? PATRIOT_CONSTANTS.pantsirProximityRadius
    : PATRIOT_CONSTANTS.h2kContactRadius;

  const nominalVel = (age) => {
    const h = 0.012;
    const a0 = Math.max(0, age - h);
    const a1 = Math.min(safeThreatDur, age + h);
    return a1 - a0 > 1e-4 ? mul(sub(nominalPos(a1), nominalPos(a0)), 1 / (a1 - a0)) : v3(0, 0, 0);
  };

  // Pre-launch threat history + Corsairs-style high-G evasion (calibrated per threat class!)
  const dt = 0.025;
  const evasionState = createEvasionState();
  const profileRoll = shotVariation(serial, salvoSeed, 0x8f31c205);
  const archetypeIdx = Number.isInteger(opts.maneuverArchetype)
    ? ((opts.maneuverArchetype % 3) + 3) % 3
    : ((salvoIndex + salvoSeed) % 3);
  const MANEUVER_NAMES = ['S-Turn', 'Corkscrew', 'LateBreak'];
  const maneuverProfile = isKalibrThreat
    ? 'SeaSkim-Weave'
    : isZirconThreat
      ? 'WaveSkim-Break'
      : isOreshnikThreat
        ? 'MaRV-Plunge'
        : MANEUVER_NAMES[archetypeIdx];
  const threatGScale = isKalibrThreat ? 0.58 : (isZirconThreat ? 0.48 : (isOreshnikThreat ? 0.42 : 1.0));
  const defaultEvasionG = (archetypeIdx === 2
    ? (26.2 + 2.4 * profileRoll)
    : archetypeIdx === 1
      ? (22.5 + 2.2 * profileRoll)
      : (22.0 + 2.0 * profileRoll)) * threatGScale;
  const evasionAccelMps2 = (opts.evasionG ?? defaultEvasionG) * PATRIOT_CONSTANTS.gravity;
  const evasionDetectRadius = opts.evasionRadius ?? PATRIOT_CONSTANTS.evasionDetectRadius; // 1,200 m!
  const whipTriggerDist = 780 + 240 * shotVariation(serial, salvoSeed, 0x44a1);

  let evOffset = v3(0, 0, 0);
  let evVel = v3(0, 0, 0);
  let evCmdDir = v3(0, 0, 0);
  let evBaseDir = null;
  let evActiveAge = 0;
  let whipTriggered = false;
  let peakThreatLateralG = 0;
  let maxEvasionDisplacementM = 0;
  let threatEvadingSteps = 0;

  const threatPath = [];
  const initSteps = Math.max(1, Math.round(launchDelay / dt));
  for (let k = 0; k <= initSteps; ++k) {
    const tk = (k / initSteps) * launchDelay;
    const np = nominalPos(tk);
    const nv = nominalVel(tk);
    threatPath.push({
      t: tk,
      pos: { ...np },
      vel: { ...nv },
      lateralG: 0,
      evading: false,
    });
  }

  // Sample threat position/velocity smoothly from recorded threatPath
  const sampleThreatPathPos = (age) => {
    if (threatPath.length === 0) return nominalPos(age);
    const last = threatPath[threatPath.length - 1];
    if (age >= last.t) {
      const dtAhead = age - last.t;
      return add(last.pos, mul(last.vel, dtAhead));
    }
    if (age <= threatPath[0].t) return { ...threatPath[0].pos };
    let lo = 0, hi = threatPath.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (threatPath[mid].t <= age) lo = mid; else hi = mid;
    }
    const a = threatPath[lo];
    const b = threatPath[hi];
    const span = Math.max(1e-6, b.t - a.t);
    const u = clamp((age - a.t) / span, 0, 1);
    return add(a.pos, mul(sub(b.pos, a.pos), u));
  };

  const sampleThreatPathVel = (age) => {
    if (threatPath.length === 0) return nominalVel(age);
    const last = threatPath[threatPath.length - 1];
    if (age >= last.t) return { ...last.vel };
    if (age <= threatPath[0].t) return { ...threatPath[0].vel };
    let lo = 0, hi = threatPath.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (threatPath[mid].t <= age) lo = mid; else hi = mid;
    }
    const a = threatPath[lo];
    const b = threatPath[hi];
    const span = Math.max(1e-6, b.t - a.t);
    const u = clamp((age - a.t) / span, 0, 1);
    return add(a.vel, mul(sub(b.vel, a.vel), u));
  };

  const missBias = forceMiss ? v3(115, 65, -75) : v3(0, 0, 0);
  const posFn = (age) => add(sampleThreatPathPos(age), missBias);
  const velFn = (age) => sampleThreatPathVel(age);

  const initObs = posFn(launchDelay);
  // Aim Patriot canister launch direction steeply upward for ballistic Oreshnik RVs;
  // Pantsir-S1 slews turret directly onto initial CLOS lead vector;
  // keep canonical 38 deg M903 canister elevation for Patriot against all other threats.
  const isPatriotSam = samType !== Type.Pantsir;
  let initLaunchDir;
  if (!isPatriotSam) {
    const rawLead = safeNorm3(sub(initObs, launchPos), batteryPose.canisterDir);
    initLaunchDir = safeNorm3(v3(rawLead.x, Math.max(0.08, rawLead.y), rawLead.z), batteryPose.canisterDir);
  } else {
    initLaunchDir = isOreshnikThreat
      ? safeNorm3(add(batteryPose.canisterDir, v3(0, 0.58, 0)), batteryPose.canisterDir)
      : batteryPose.canisterDir;
  }
  const sam = initializePatriot({
    serial,
    samType,
    targetOwner: 2,
    targetShot: 11 + salvoIndex,
    launch: launchPos,
    launchDirection: initLaunchDir,
    launchVelocity: v3(0, 0, 0),
    target: initObs,
    configuredSpeed: samVar.configuredSpeed ?? 1,
    configuredAcceleration: samVar.configuredAcceleration ?? 1,
    forceMiss,
  }, initObs);

  const samPath = [{
    t: launchDelay,
    pos: { ...sam.position },
    vel: { ...sam.velocity },
    motorOn: true,
    diverting: false,
    divertExhaust: v3(0, 0, 0),
    lateralG: 0,
  }];

  let intercepted = false;
  let hitToKill = false;
  let missDistance = Infinity;
  let samEndTime = safeThreatDur;
  let samEndPt = { ...launchPos };
  let samDone = false;
  let hitThreatVel = nominalVel(safeThreatDur);
  let hitSamVel = { ...sam.velocity };

  const threatId = { owner: 1, generation: 1, serial, fort: false, test: false };

  for (let step = 0; step < 480; ++step) {
    const tPrev = launchDelay + step * dt;
    const tSec = launchDelay + (step + 1) * dt;
    if (tSec > safeThreatDur) break;

    const prevThreat = threatPath[threatPath.length - 1];
    const prevSamPos = { ...sam.position };
    const samThreatDist = mag(sub(sam.position, prevThreat.pos));

    // 1) Advance incoming threat with early Corsairs-style 22-29 G S-turn / corkscrew / late-break evasion!
    const nomPosNow = nominalPos(tSec);
    const nomVelNow = nominalVel(tSec);
    let stepLateralG = 0;
    let evading = false;

    if (enableEvasion && !samDone && sam.lostTargetTime <= 0 && sam.age >= 0.15) {
      const evInput = {
        time: tPrev,
        position: prevThreat.pos,
        velocity: prevThreat.vel,
        acceleration: evasionAccelMps2,
        waterClearance: Math.max(0, prevThreat.pos.y),
        waterReserve: 28.0,
        missileSeed: (0x4a7c9e11 ^ Math.imul(serial, 2654435761)) >>> 0,
      };
      const evRes = evadeSelect(evasionState, evInput, [{
        id: threatId,
        position: sam.position,
        velocity: sam.velocity,
        radius: evasionDetectRadius + 700,
      }]);

      if (evRes.ready > 0 && dot(evRes.direction, evRes.direction) > 0.5) {
        evading = true;
        threatEvadingSteps += 1;
        evActiveAge += dt;
        const fwdT = safeNorm3(prevThreat.vel, v3(0, 0, -1));
        if (!evBaseDir) {
          evBaseDir = safeNorm3(sub(evRes.direction, mul(fwdT, dot(evRes.direction, fwdT))), evRes.direction);
        }
        const baseOrtho = safeNorm3(sub(evBaseDir, mul(fwdT, dot(evBaseDir, fwdT))), evRes.direction);
        const ortho2 = safeNorm3(cross(fwdT, baseOrtho), v3(0, 1, 0));

        let manDir = baseOrtho;
        let gScale = 1.0;
        if (archetypeIdx === 0) {
          // Bold S-Turn Weave: fluid high-G sweeping S-curve (105..150 m lateral ribbon) clearly visible across the sky!
          const sWave = Math.cos(evActiveAge * 1.95);
          const sBank = Math.sign(sWave) * Math.pow(Math.abs(sWave), 0.55);
          manDir = safeNorm3(add(mul(baseOrtho, sBank * 0.92), mul(ortho2, 0.39 * Math.sin(evActiveAge * 2.1))), baseOrtho);
        } else if (archetypeIdx === 1) {
          // Corkscrew Barrel-Roll: sweeping 3D helical ribbon (105..140 m spiral) forcing curving Patriot chase arcs!
          const spin = evActiveAge * 2.25;
          manDir = safeNorm3(add(mul(baseOrtho, Math.cos(spin)), mul(ortho2, Math.sin(spin))), baseOrtho);
        } else {
          // Aggressive Late Break-Dive Jink: sweeps wide early, then snaps a sustained ~27-30 G orthogonal break-whip
          // right inside Patriot's finite 56-68 G + actuator-lag envelope!
          if (!whipTriggered && samThreatDist <= whipTriggerDist) {
            whipTriggered = true;
          }
          if (!whipTriggered) {
            gScale = 0.80;
            manDir = safeNorm3(add(mul(baseOrtho, 0.92), mul(ortho2, 0.39)), baseOrtho);
          } else {
            gScale = 1.08;
            manDir = safeNorm3(add(mul(baseOrtho, -0.86), mul(ortho2, -0.51)), mul(baseOrtho, -1));
          }
        }
        if (isSeaSkimmer) {
          // Sea-skimmers keep lateral wave-hugging jinks horizontal rather than climbing into radar clutter
          manDir = safeNorm3(v3(manDir.x, clamp(manDir.y * 0.16, -0.10, 0.18), manDir.z), baseOrtho);
        } else if (prevThreat.pos.y < 80 && manDir.y < 0) {
          manDir = safeNorm3(v3(manDir.x, Math.abs(manDir.y) * 0.62 + 0.38, manDir.z), v3(0, 1, 0));
        }

        evCmdDir = whipTriggered
          ? safeNorm3(add(mul(evCmdDir, 0.06), mul(manDir, 0.94)), manDir)
          : safeNorm3(add(mul(evCmdDir, 0.42), mul(manDir, 0.58)), manDir);
        const appliedAccel = evasionAccelMps2 * gScale;
        evVel = add(evVel, mul(evCmdDir, appliedAccel * dt));
        const maxEvVel = isSeaSkimmer ? 260 : 560;
        if (mag(evVel) > maxEvVel) evVel = mul(safeNorm3(evVel), maxEvVel);
        stepLateralG = appliedAccel / PATRIOT_CONSTANTS.gravity;
        peakThreatLateralG = Math.max(peakThreatLateralG, stepLateralG);
      }
      evOffset = add(evOffset, mul(evVel, dt));
      if (isSeaSkimmer) {
        evOffset.y = clamp(evOffset.y, -8, 18);
      }
    } else if (enableEvasion) {
      // Survived past Patriot! Curve gracefully out of the break-turn and plunge straight onto coastal target!
      const remT = Math.max(0.08, safeThreatDur - tSec);
      const decay = Math.exp(-dt * (2.8 / Math.min(1.0, remT)));
      evOffset = mul(evOffset, decay);
      evVel = mul(evOffset, -2.5 / Math.max(0.16, remT));
    }

    // Keep evaded threat cleanly above ocean until terminal impact
    const minThreatFloor = isKalibrThreat ? 11 : 14;
    const candidateY = nomPosNow.y + evOffset.y;
    if (candidateY < minThreatFloor && safeThreatDur - tSec > 0.12) {
      evOffset.y = minThreatFloor - nomPosNow.y;
      if (evVel.y < 0) evVel.y = 0;
    }

    const curThreatPos = add(nomPosNow, evOffset);
    const curThreatVel = add(nomVelNow, evVel);
    maxEvasionDisplacementM = Math.max(maxEvasionDisplacementM, mag(evOffset));
    threatPath.push({
      t: tSec,
      pos: curThreatPos,
      vel: curThreatVel,
      lateralG: stepLateralG,
      evading,
    });

    if (samDone) continue;

    // 2) Advance Patriot PAC-3 / Pantsir via finite-G 3D ZEM-APN + discrete forebody ACM squibs
    advancePatriot(sam, dt, true, tSec, posFn, velFn, 0);

    // 3) Swept continuous quadratic CPA check between [prevSamPos->sam.position] and [prevThreat.pos->curThreatPos]
    const contact = sweptSegmentContact(prevSamPos, sam.position, prevThreat.pos, curThreatPos, contactRadius);
    if (Number.isFinite(contact.cpaDist)) {
      missDistance = Math.min(missDistance, contact.cpaDist);
    }

    if (!forceMiss && contact.hit) {
      const tHit = tPrev + contact.u * dt;
      intercepted = true;
      hitToKill = contact.cpaDist <= PATRIOT_CONSTANTS.h2kContactRadius;
      samEndTime = tHit;
      samEndPt = { ...contact.midpoint };
      hitThreatVel = { ...curThreatVel };
      hitSamVel = { ...sam.velocity };
      samPath.push({
        t: tHit,
        pos: { ...contact.pointA },
        vel: { ...sam.velocity },
        motorOn: isPatriotSam ? patriotMotorActive(sam.age) : pantsirMotorActive(sam.age),
        diverting: sam.diverting,
        divertExhaust: sam.diverting ? { ...sam.divertExhaust } : v3(0, 0, 0),
        lateralG: sam.commandedLateralG,
      });
      // Trim final threatPath sample precisely to exact H2K collision instant
      threatPath[threatPath.length - 1] = {
        t: tHit,
        pos: { ...contact.pointB },
        vel: { ...curThreatVel },
        lateralG: stepLateralG,
        evading,
      };
      break;
    }

    samPath.push({
      t: tSec,
      pos: { ...sam.position },
      vel: { ...sam.velocity },
      motorOn: isPatriotSam ? patriotMotorActive(sam.age) : pantsirMotorActive(sam.age),
      diverting: sam.diverting,
      divertExhaust: sam.diverting ? { ...sam.divertExhaust } : v3(0, 0, 0),
      lateralG: sam.commandedLateralG,
    });

    if (sam.lostTargetTime > 0 && sam.missCoastTime >= (sam.missSelfDestructDelay || 0.55)) {
      // Patriot overshot & self-destructs midair, while threatPath KEEPS RUNNING all the way to coastal impact!
      samDone = true;
      samEndTime = tSec;
      samEndPt = { ...sam.position };
      hitThreatVel = { ...curThreatVel };
      hitSamVel = { ...sam.velocity };
    }
  }

  // Ensure exact terminal landing sample for breakthrough threats
  if (!intercepted && threatPath.length > 0) {
    const lastTP = threatPath[threatPath.length - 1];
    if (lastTP.t < safeThreatDur - 1e-4) {
      const endNom = nominalPos(safeThreatDur);
      const endVel = nominalVel(safeThreatDur);
      threatPath.push({
        t: safeThreatDur,
        pos: add(endNom, mul(evOffset, 0.25)),
        vel: endVel,
        lateralG: 0,
        evading: false,
      });
    }
    if (!samDone) {
      samEndTime = samPath[samPath.length - 1].t;
      samEndPt = { ...samPath[samPath.length - 1].pos };
    }
  }
  const breakthroughImpactPos = !intercepted && threatPath.length > 0
    ? { ...threatPath[threatPath.length - 1].pos }
    : null;

  // Convert ACM pulse ages -> absolute scenario timestamps for VFX consumers
  const acmPulses = sam.acmPulseLog
    .filter((p) => launchDelay + p.ageStart <= samEndTime)
    .map((p) => ({
      tStart: launchDelay + p.ageStart,
      tEnd: Math.min(samEndTime, launchDelay + p.ageEnd),
      duration: p.duration,
      exhaustDir: p.exhaustDir,
      worldPos: p.worldPos,
      strength: p.strength,
      portIndex: p.portIndex,
      lateralG: p.lateralG,
    }));

  const momentum = computeConservedMomentum(
    activeThreatType,
    safeThreatDur,
    samEndTime,
    hitThreatVel,
    samType,
    sam.age,
    hitSamVel
  );

  let peakThreatSpeedMps = 0;
  let peakThreatMach = 0;
  for (let k = 0; k < threatPath.length; ++k) {
    const tp = threatPath[k];
    const spd = mag(tp.vel);
    if (spd > peakThreatSpeedMps) peakThreatSpeedMps = spd;
    const sos = Math.max(295, 340.3 - 4.1 * Math.min(11, Math.max(0, tp.pos.y) / 1000));
    const mVal = spd / sos;
    if (mVal > peakThreatMach) peakThreatMach = mVal;
  }
  const minIslandClearanceM = computeMinIslandClearance(threatPath, islands);

  return {
    threatType: activeThreatType,
    threatKey: resolvedSpec.threatKey,
    requestedThreatKey: resolvedSpec.requestedKey,
    isMixedRaid: resolvedSpec.isMixedRaid,
    isSeaSkimmer,
    isBallisticReentry: isOreshnikThreat,
    ciwsEligible: !intercepted,
    threatStart: effectiveThreatStart,
    threatDur: safeThreatDur,
    samType,
    intercepted,
    hitToKill,
    missDistance,
    samEndPt,
    samEndTime,
    samDur: Math.max(0.1, samEndTime - launchDelay),
    launchDelay,
    batterySiteName: batteryPose.siteName,
    batteryOrigin: batteryPose.padOrigin,
    batteryAzimuth: batteryPose.azimuth,
    padTopY: batteryPose.padTopY,
    canisterOrigin: launchPos,
    canisterDir: initLaunchDir,
    backblastOrigin: batteryPose.backblastOrigin,
    backblastDir: batteryPose.backblastDir,
    samPath,
    threatPath,
    acmPulses,
    divertSteps: sam.divertSteps,
    peakThreatLateralG,
    peakThreatSpeedMps,
    peakThreatMach,
    peakSamLateralG: sam.peakLateralG || 0,
    maxEvasionDisplacementM,
    minIslandClearanceM,
    maneuverProfile,
    breakthroughImpactPos,
    threatEvaded: threatEvadingSteps > 0,
    momentumSum: momentum.momentumSum,
    debrisVelocity: momentum.debrisVelocity,
    threatMassKg: momentum.threatMassKg,
    interceptorMassKg: momentum.interceptorMassKg,
    relativeClosingSpeed: momentum.relativeClosingSpeed,
    kineticEnergyMJ: momentum.kineticEnergyMJ,
  };
}

export function exportPatriotOBJ(name = 'Patriot') {
  const { positions } = buildPatriotVisualBuffers();
  let out = `# Apogee - Procedural 3D Model (${name})\n`;
  out += `# Generated from apogee::patriot_visual::geometry()\n`;
  for (let i = 0; i < positions.length; i += 3) {
    out += `v ${positions[i].toFixed(4)} ${positions[i + 1].toFixed(4)} ${positions[i + 2].toFixed(4)}\n`;
  }
  const verts = positions.length / 3;
  for (let i = 1; i <= verts; i += 3) {
    out += `f ${i} ${i + 1} ${i + 2}\n`;
  }
  return out;
}
