// Exact 1:1 JavaScript port of include/apogee/profiles.hpp, warheads.hpp,
// reentry.hpp, and trail_timing.hpp (C++20 parity + Oreshnik 2-stage staging,
// UKSK VLS ripple salvo offsets, Cluster 16-dart dispersal, and ISA aero state).
// Deterministic: zero unseeded RNG calls anywhere in this module.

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
  Kinetic: 8,
});

// Exact warheads.hpp constants (C++20 SSOT)
export const nuclearRange = 9000;
export const maximumMissileRange = 20000;
export const nuclearRadius = 220;
export const nuclearReload = 1.0;
export const nuclearChargeTime = 3.0;
export const nuclearBlastLife = 9.0;
export const nuclearPressureLife = 8.0;
export const clusterAirDrag = 0.16;
export const clusterMinOpenSpeed = 180;
export const clusterMinOpenHeight = 8;
export const clusterMinOpenFallSeconds = 0.06;
export const clusterMaxOpenFallSeconds = 0.70;
export const clusterMinOpenCarry = 45;
export const clusterMinArmRange = 180;
export const clusterMinArmTraveled = 90;
export const interceptionFragmentAirDrag = 0.08;
export const kalibrEvasionRamp = 0.7;
export const kalibrEvasionDuration = 1.7;
export const kalibrEvasionAcceleration = 30 * 9.81;
export const kalibrEvasionOffsetLimit =
  (kalibrEvasionAcceleration * kalibrEvasionRamp * kalibrEvasionRamp) / 6;

export const TYPE_META = [
  { id: Type.Kinzhal,  name: 'Kinzhal',  role: 'Aeroballistic strike',       color: '#38bdf8' },
  { id: Type.Kalibr,   name: 'Kalibr',   role: 'VLS cold launch, sea-skim',  color: '#34d399' },
  { id: Type.Oreshnik, name: 'Oreshnik', role: 'Two-stage IRBM, steep dive', color: '#f97316' },
  { id: Type.Zircon,   name: 'Zircon',   role: 'Hypersonic sea-skimmer',     color: '#a78bfa' },
  { id: Type.Shtorm,   name: 'Shtorm',   role: 'Heavy high-arc salvo',       color: '#f43f5e' },
  { id: Type.Patriot,  name: 'Patriot',  role: 'PAC-3 MSE interceptor',      color: '#facc15' },
  { id: Type.Pantsir,  name: 'Pantsir',  role: 'Point-defense interceptor',  color: '#22d3ee' },
];

export const TYPE_ORDER = Object.freeze(TYPE_META.map((m) => m.id));

// Deterministic Mulberry32 PRNG (fully seeded)
export function createSeededRng(seed = 1) {
  let s = ((Number.isFinite(seed) ? Math.trunc(seed) : 1) ^ 0x9e3779b9) >>> 0;
  if (s === 0) s = 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash01(seed, salt = 0) {
  let x = ((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

export function isAirDefense(type) {
  return type === Type.Patriot || type === Type.Pantsir;
}

export function v3(x = 0, y = 0, z = 0) { return { x, y, z }; }
export function isFiniteVec3(v) {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}
export function add(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
export function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
export function mul(a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; }
export function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
export function mag(v) { return Math.hypot(v.x, v.y, v.z); }
export function clamp(x, lo, hi) {
  if (!Number.isFinite(x)) return x === Infinity ? hi : lo;
  return Math.min(hi, Math.max(lo, x));
}
export function safeNormalize(v, fallback = v3(0, 0, 1)) {
  if (!isFiniteVec3(v)) return { ...fallback };
  const lenSq = v.x * v.x + v.y * v.y + v.z * v.z;
  if (!Number.isFinite(lenSq) || lenSq <= 1e-12) return { ...fallback };
  const inv = 1 / Math.sqrt(lenSq);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

// --- Warheads (warheads.hpp 1:1 C++20 parity with NaN/Inf/zero-div guards) ---

export function missileRange(value) {
  return Number.isFinite(value) ? clamp(value, 500, maximumMissileRange) : nuclearRange;
}

export function dragTravelTime(drag, elapsed) {
  if (!Number.isFinite(drag) || !Number.isFinite(elapsed) || elapsed <= 0) return 0;
  if (Math.abs(drag) < 1e-6) return elapsed;
  return -Math.expm1(-drag * elapsed) / drag;
}

export function clusterFallSeconds(height, verticalSpeed) {
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(verticalSpeed)) return 0;
  let lo = 0;
  let hi = 20;
  const altitude = (seconds) => {
    const travel = dragTravelTime(clusterAirDrag, seconds);
    return height + verticalSpeed * travel - (9.81 * (seconds - travel)) / clusterAirDrag;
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

export function canOpenManualCluster(speedSquared) {
  return Number.isFinite(speedSquared) && speedSquared >= clusterMinOpenSpeed * clusterMinOpenSpeed;
}

export function canOpenCluster(height, speedSquared, verticalSpeed) {
  return (
    canOpenManualCluster(speedSquared) &&
    Number.isFinite(height) &&
    height >= clusterMinOpenHeight &&
    Number.isFinite(verticalSpeed) &&
    clusterFallSeconds(height, verticalSpeed) >= clusterMinOpenFallSeconds
  );
}

export function evaluateAutoClusterRelease(
  px, py, pz,
  vx, vy, vz,
  ax, ay, az,
  floorY,
  flightDistance,
  traveledDistance,
  bypassArmRange = false,
  surface = null
) {
  // Support optional object-form invocation for convenience
  if (px && typeof px === 'object') {
    const o = px;
    return evaluateAutoClusterRelease(
      o.px ?? o.pos?.x ?? 0, o.py ?? o.pos?.y ?? 0, o.pz ?? o.pos?.z ?? 0,
      o.vx ?? o.vel?.x ?? 0, o.vy ?? o.vel?.y ?? 0, o.vz ?? o.vel?.z ?? 0,
      o.ax ?? o.aim?.x ?? 0, o.ay ?? o.aim?.y ?? 0, o.az ?? o.aim?.z ?? 0,
      o.floorY ?? 0,
      o.flightDistance ?? 0,
      o.traveledDistance ?? 0,
      Boolean(o.bypassArmRange),
      o.surface ?? null
    );
  }

  const out = {
    ready: false,
    surfaceProjected: false,
    fallSeconds: 0,
    fallTravel: 0,
    missDistance: 0,
    impactX: 0,
    impactY: 0,
    impactZ: 0,
  };

  if (
    !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) ||
    !Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
    !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
    !Number.isFinite(floorY) || !Number.isFinite(flightDistance) || !Number.isFinite(traveledDistance)
  ) {
    return out;
  }

  const speedSq = vx * vx + vy * vy + vz * vz;
  if (!canOpenManualCluster(speedSq)) return out;
  const speed = Math.sqrt(speedSq);
  const seaClearance = py - floorY;
  if (!Number.isFinite(seaClearance) || seaClearance < 4) return out;
  if (
    !bypassArmRange &&
    seaClearance < 120 &&
    (flightDistance < clusterMinArmRange || traveledDistance < clusterMinArmTraveled)
  ) {
    return out;
  }

  const dx = ax - px;
  const dy = ay - py;
  const dz = az - pz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (!Number.isFinite(distSq) || distSq <= 1) return out;
  const dist = Math.sqrt(distSq);

  let floorReady = false;
  let floorFallSec = 0;
  let floorTravel = 0;
  let floorMissDist = 0;
  let floorLandX = ax;
  let floorLandZ = az;
  const effectiveFloor = Math.max(floorY, ay);
  const h = py - effectiveFloor;
  const closingOnTarget = dx * vx + dy * vy + dz * vz > 0;
  if (
    closingOnTarget &&
    Number.isFinite(h) &&
    h >= clusterMinOpenHeight &&
    (h > 60 ? vy <= -speed * 0.12 : vy < -0.5)
  ) {
    const fallSec = clusterFallSeconds(h, vy);
    const maxFallSec = Math.min(clusterMaxOpenFallSeconds, (220 + 8 * h) / speed);
    const imminentFloor = fallSec > 0.005 && fallSec < clusterMinOpenFallSeconds && h >= 6;
    if (
      Number.isFinite(fallSec) &&
      (fallSec >= clusterMinOpenFallSeconds || imminentFloor) &&
      fallSec <= maxFallSec
    ) {
      const travel = dragTravelTime(clusterAirDrag, fallSec);
      if (Number.isFinite(travel) && travel > 0.005 && (speed * travel >= clusterMinOpenCarry || imminentFloor)) {
        const landX = px + vx * travel;
        const landZ = pz + vz * travel;
        const missDist = Math.hypot(ax - landX, az - landZ);
        const vCorr = missDist / travel;
        const timeFrac = clamp((fallSec - 0.12) / (clusterMaxOpenFallSeconds - 0.12), 0, 1);
        const maxMissRatio = 0.42 - 0.28 * timeFrac;
        const maxMissMeters = Math.min(160, Math.max(36, dist * maxMissRatio));
        const maxCorrSpeed = (45 - 15 * timeFrac) + (0.38 - 0.20 * timeFrac) * speed;
        if ((missDist <= maxMissMeters && vCorr <= maxCorrSpeed) || (imminentFloor && missDist <= 75)) {
          floorReady = true;
          floorFallSec = fallSec;
          floorTravel = travel;
          floorMissDist = missDist;
          floorLandX = landX;
          floorLandZ = landZ;
        }
      }
    }
  }

  let projReady = false;
  let projTravel = 0;
  let projMiss3D = 0;
  const surf = surface || {};
  if (
    surf.hasHit &&
    surf.isLand &&
    Number.isFinite(surf.hitSeconds) &&
    surf.hitSeconds >= clusterMinOpenFallSeconds &&
    Number.isFinite(surf.hitX) &&
    Number.isFinite(surf.hitY) &&
    Number.isFinite(surf.hitZ)
  ) {
    const sx = surf.hitX - px;
    const sy = surf.hitY - py;
    const sz = surf.hitZ - pz;
    const projDist = Math.hypot(sx, sy, sz);
    const effectiveClearance = Math.max(seaClearance, projDist * 0.35);
    const maxProjSec = Math.min(clusterMaxOpenFallSeconds, (220 + 8 * effectiveClearance) / speed);
    if (surf.hitSeconds <= maxProjSec && sx * vx + sy * vy + sz * vz > 0) {
      projTravel = dragTravelTime(clusterAirDrag, surf.hitSeconds);
      if (Number.isFinite(projTravel) && projTravel > 0.01 && speed * projTravel >= clusterMinOpenCarry) {
        projMiss3D = Math.hypot(surf.hitX - ax, surf.hitY - ay, surf.hitZ - az);
        const maxTerrainMiss = Math.max(140, dist * 0.45);
        const nearAim = projMiss3D <= maxTerrainMiss;
        const imminent = Boolean(surf.carrierImminent) && surf.hitSeconds <= Math.min(0.28, maxProjSec);
        if (nearAim || imminent) projReady = true;
      }
    }
  }

  if (projReady && (!floorReady || surf.hitSeconds <= floorFallSec + 0.02)) {
    out.ready = true;
    out.surfaceProjected = true;
    out.fallSeconds = surf.hitSeconds;
    out.fallTravel = projTravel;
    out.missDistance = projMiss3D;
    out.impactX = surf.hitX;
    out.impactY = surf.hitY;
    out.impactZ = surf.hitZ;
    return out;
  }
  if (floorReady) {
    out.ready = true;
    out.surfaceProjected = false;
    out.fallSeconds = floorFallSec;
    out.fallTravel = floorTravel;
    out.missDistance = floorMissDist;
    out.impactX = floorLandX;
    out.impactY = effectiveFloor;
    out.impactZ = floorLandZ;
    return out;
  }
  return out;
}

// Deterministic 16-dart finned cluster submunition ballistic dispersal
export function buildClusterDispersal(
  carrierPos,
  carrierVel,
  targetPos,
  floorY = 0,
  count = 16,
  seed = 1,
  spreadRadius = 85
) {
  const n = Math.max(1, Math.min(64, Math.trunc(Number.isFinite(count) ? count : 16)));
  const pSplit = isFiniteVec3(carrierPos) ? { ...carrierPos } : v3(0, 200, 0);
  const vCar = isFiniteVec3(carrierVel) ? { ...carrierVel } : v3(0, -120, 400);
  const tgt = isFiniteVec3(targetPos) ? { ...targetPos } : v3(pSplit.x, floorY, pSplit.z + 200);
  const baseFloor = Number.isFinite(floorY) ? Math.max(floorY, tgt.y) : tgt.y;
  const height = Math.max(5, pSplit.y - baseFloor);
  const baseFallSec = Math.max(0.08, clusterFallSeconds(height, vCar.y));
  const baseTravel = Math.max(0.05, dragTravelTime(clusterAirDrag, baseFallSec));
  const radius = Number.isFinite(spreadRadius) ? clamp(spreadRadius, 12, 240) : 85;
  const rng = createSeededRng(seed);
  const goldenAngle = 2.399963229728653;

  const darts = [];
  for (let k = 0; k < n; ++k) {
    // 2 concentric rings (inner 5 + outer 11 for count=16) with deterministic radial/angular scatter
    const u = (k + 0.5) / n;
    const ringR = radius * Math.sqrt(u) * (0.86 + 0.28 * rng());
    const ang = k * goldenAngle + (rng() - 0.5) * 0.24;
    const aimX = tgt.x + Math.cos(ang) * ringR;
    const aimZ = tgt.z + Math.sin(ang) * ringR;
    const aimPos = v3(aimX, baseFloor, aimZ);

    // Subtle vertical ejection kick produces realistic staggered impact ripple
    const vyKick = (rng() - 0.5) * 34;
    const dartVy = vCar.y + vyKick;
    const fallSeconds = Math.max(0.06, clusterFallSeconds(height, dartVy));
    const travel = Math.max(0.05, dragTravelTime(clusterAirDrag, fallSeconds));
    const vel = v3(
      (aimX - pSplit.x) / travel,
      dartVy,
      (aimZ - pSplit.z) / travel
    );
    darts.push({
      index: k,
      pSplit: { ...pSplit },
      vel,
      aimPos,
      fallSeconds,
      travel,
      baseTravel,
      releaseDelay: (k % 4) * 0.012 + rng() * 0.008,
      spinRate: (rng() < 0.5 ? -1 : 1) * (10 + rng() * 14),
      seed: ((seed ^ Math.imul((k + 1) >>> 0, 0x9e3779b9)) >>> 0),
      exploded: false,
    });
  }
  return darts;
}

export function sampleClusterDartState(dart, subAge, windXZ = null) {
  if (!dart || !Number.isFinite(subAge)) {
    return { pos: v3(0, 0, 0), vel: v3(0, 0, 0), speed: 0, landed: true };
  }
  const t = Math.max(0, subAge - (dart.releaseDelay || 0));
  const tr = dragTravelTime(clusterAirDrag, t);
  const decay = Math.exp(-clusterAirDrag * t);
  const wx = windXZ && Number.isFinite(windXZ.x) ? windXZ.x : 0;
  const wz = windXZ && Number.isFinite(windXZ.z) ? windXZ.z : 0;
  const windDrift = Math.max(0, t - tr);
  const pos = v3(
    dart.pSplit.x + dart.vel.x * tr + wx * windDrift,
    dart.pSplit.y + dart.vel.y * tr - (9.81 * (t - tr)) / clusterAirDrag,
    dart.pSplit.z + dart.vel.z * tr + wz * windDrift
  );
  const vel = v3(
    dart.vel.x * decay + wx * (1 - decay),
    dart.vel.y * decay - (9.81 / clusterAirDrag) * (1 - decay),
    dart.vel.z * decay + wz * (1 - decay)
  );
  const floorY = dart.aimPos ? dart.aimPos.y : 0;
  const landed = pos.y <= floorY;
  if (landed) pos.y = floorY;
  return { pos, vel, speed: mag(vel), landed };
}

export function nuclearYieldForTier(tier) {
  const safeTier = Number.isFinite(tier) ? tier : 1;
  const t = clamp(Math.round(safeTier), 1, 10);
  const cubeScale = Math.cbrt(t);
  return {
    tier: t,
    radius: nuclearRadius * cubeScale,
    fireRadius: 200 * cubeScale,
    effectRadius: 600 * Math.pow(t, 0.45),
    visibleRadius: 2500 * Math.pow(t, 0.35),
  };
}

export function nuclearYield(severity) {
  if (!Number.isFinite(severity) || severity < 0 || severity > 1) return nuclearYieldForTier(1);
  return nuclearYieldForTier(Math.min(10, 1 + Math.trunc(severity * 10)));
}

export function nuclearChargedYield(seconds) {
  if (!Number.isFinite(seconds)) return nuclearYieldForTier(1);
  return nuclearYieldForTier(1 + Math.trunc(9 * clamp(seconds / nuclearChargeTime, 0, 1) + 0.0001));
}

export function nuclearPressureFront(yieldObj, age) {
  if (!yieldObj || !Number.isFinite(yieldObj.visibleRadius) || !Number.isFinite(age)) return 0;
  return yieldObj.visibleRadius * clamp(age / nuclearPressureLife, 0, 1);
}

export function nuclearPressureStrength(yieldObj, distance) {
  if (!yieldObj || !Number.isFinite(distance)) return 0;
  const denom = Math.max(1e-4, yieldObj.effectRadius - yieldObj.radius);
  return clamp((yieldObj.effectRadius - distance) / denom, 0, 1);
}

export function nuclearPressureDamage(yieldObj, distance) {
  if (!yieldObj) return 0;
  return Math.min(1, 0.12 * yieldObj.tier) * nuclearPressureStrength(yieldObj, distance);
}

export function nuclearPressureImpulse(yieldObj, distance) {
  if (!yieldObj) return 0;
  return 18 * Math.sqrt(Math.max(1, yieldObj.tier)) * nuclearPressureStrength(yieldObj, distance);
}

export function nuclearFireStrength(yieldObj, distance) {
  if (!yieldObj || !Number.isFinite(distance) || !Number.isFinite(yieldObj.fireRadius)) return 0;
  const denom = Math.max(1e-4, yieldObj.fireRadius * 0.5);
  return clamp((yieldObj.fireRadius - distance) / denom, 0, 1);
}

export function warheadMassScale(warhead, balance) {
  const kinetic = warhead === WarheadKind.Kinetic;
  if (!Number.isFinite(balance) || balance < 0) return kinetic ? 0.85 : 1.0;
  const b = clamp(balance, 0, 1);
  return kinetic ? 0.40 + 1.40 * b : 1.0;
}

export function coastGravityFor(isBallisticSub, isFragment) {
  if (isBallisticSub) return 9.81;
  return isFragment ? 34.0 : 28.0;
}

export function evaluateWaterRicochet(
  vx, vy, vz,
  nx, ny, nz,
  warhead,
  ricochetCount = 0,
  dragVariation = 0.5,
  solidSurface = false
) {
  const out = {
    ricochet: false,
    shattered: false,
    damageHits: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    speedRetention: 1,
  };
  if (
    !Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
    ricochetCount >= 8 ||
    (!solidSurface && vy >= -0.5)
  ) {
    return out;
  }
  const speedSq = vx * vx + vy * vy + vz * vz;
  if (!Number.isFinite(speedSq) || speedSq < 260 * 260) return out;
  const speed = Math.sqrt(speedSq);
  const safeNx = Number.isFinite(nx) ? nx : 0;
  const safeNy = Number.isFinite(ny) ? ny : 1;
  const safeNz = Number.isFinite(nz) ? nz : 0;
  const nLen = Math.hypot(safeNx, safeNy, safeNz);
  const ux = nLen > 1e-4 ? safeNx / nLen : 0;
  const uy = nLen > 1e-4 ? safeNy / nLen : 1;
  const uz = nLen > 1e-4 ? safeNz / nLen : 0;
  const vn = vx * ux + vy * uy + vz * uz;
  if (vn >= 0) return out;
  const sinTheta = -vn / speed;
  const speedFactor = clamp((speed - 220) / 780, 0.35, 1.0);
  const hypersonicPlunge = clamp(1 - (speed - 1100) / 2000, 0.42, 1.0);
  const kinetic = warhead === WarheadKind.Kinetic;
  const tandem = warhead === WarheadKind.Focused;
  const baseSin = solidSurface
    ? (kinetic ? 0.26 : tandem ? 0.05 : 0.15)
    : (kinetic ? 0.195 : tandem ? 0.062 : 0.135);
  const critSin = baseSin * speedFactor * hypersonicPlunge;
  if (sinTheta <= 0 || sinTheta >= critSin) return out;
  const stress = sinTheta / critSin;
  const shatterStress = solidSurface ? 0.62 : 0.78;
  if (!kinetic && ((stress > shatterStress && speed > 650) || (ricochetCount >= 1 && stress > 0.55))) {
    out.shattered = true;
    out.damageHits = 2;
    return out;
  }
  const u = 1 - stress;
  const restitution = (solidSurface ? 0.48 : 0.42) + 0.26 * u;
  const baseRetain = (kinetic ? 0.86 : 0.78) - 0.90 * sinTheta;
  const safeDragVar = Number.isFinite(dragVariation) ? clamp(dragVariation, 0, 1) : 0.5;
  const dragJitter = 0.78 + 0.24 * safeDragVar;
  const tangentialRetain = clamp(baseRetain * dragJitter, 0.62, 0.86);
  const tx = vx - vn * ux;
  const ty = vy - vn * uy;
  const tz = vz - vn * uz;
  const outVn = Math.max(-vn * restitution, speed * (0.035 + 0.035 * u));
  out.vx = tx * tangentialRetain + ux * outVn;
  out.vy = ty * tangentialRetain + uy * outVn;
  out.vz = tz * tangentialRetain + uz * outVn;
  if (!solidSurface && out.vy < 6) out.vy = 6;
  out.ricochet = true;
  out.damageHits = (solidSurface || stress > 0.58 || speed > 1350 || ricochetCount > 0) ? 2 : 1;
  out.speedRetention = Math.hypot(out.vx, out.vy, out.vz) / speed;
  return out;
}

// --- Trail Timing (trail_timing.hpp 1:1 C++20 parity with guards) ---

export function observedTrailSpan(frameSeconds, steps, step, visibleFraction) {
  if (!Number.isFinite(frameSeconds) || frameSeconds <= 0 || !Number.isFinite(steps) || steps <= 0) {
    return { duration: 0, endLag: 0 };
  }
  const sTotal = Math.max(1, Math.trunc(steps));
  const sCur = clamp(Math.trunc(Number.isFinite(step) ? step : 0), 0, sTotal);
  const frac = clamp(visibleFraction, 0, 1);
  const stepDur = frameSeconds / sTotal;
  return {
    duration: stepDur * frac,
    endLag: Math.max(0, stepDur * (sTotal - sCur - frac)),
  };
}

// --- Reentry Aerothermal Integrator (reentry.hpp 1:1 C++20 parity with guards) ---

export function reentryAdvanceHeat(heat, vel, altitude, dt, carrier = true) {
  let h = Number.isFinite(heat) ? clamp(heat, 0, 1) : 0;
  if (!Number.isFinite(dt) || dt <= 0) return h;
  const vx = vel && Number.isFinite(vel.x) ? vel.x : 0;
  const vy = vel && Number.isFinite(vel.y) ? vel.y : 0;
  const vz = vel && Number.isFinite(vel.z) ? vel.z : 0;
  const speedSquared = vx * vx + vy * vy + vz * vz;
  let target = 0;
  if (Number.isFinite(speedSquared) && Number.isFinite(altitude)) {
    const density = Math.exp(-Math.max(altitude, 0) / 8500);
    const load = density * (Math.min(speedSquared, 12000 * 12000) / (2000 * 2000));
    target = load / (1 + load);
    if (carrier) {
      const onset = clamp((Math.sqrt(speedSquared) - 900) / 600, 0, 1);
      target *= onset * onset * (3 - 2 * onset);
    }
  }
  const timeConstant = target > h ? 1.8 : 12.0;
  return clamp(h + (target - h) * -Math.expm1(-dt / timeConstant), 0, 1);
}

export function reentryHeatTone(heat) {
  if (!Number.isFinite(heat)) return 0;
  const hot = clamp((heat - 0.12) / 0.45, 0, 1);
  return hot * hot * (3 - 2 * hot);
}

export function reentryHeatStrength(heat) {
  if (!Number.isFinite(heat)) return 0;
  const visible = clamp((heat - 0.08) / 0.37, 0, 1);
  return visible * visible * (3 - 2 * visible) * 0.9;
}

export function reentryHeatedBodyColor(color, z, strength, tone, start, span) {
  if (
    !Number.isFinite(z) || !Number.isFinite(strength) || !Number.isFinite(tone) ||
    !Number.isFinite(start) || !Number.isFinite(span) || Math.abs(span) < 1e-6
  ) {
    return color >>> 0;
  }
  const s = clamp(strength, 0, 1);
  const tn = clamp(tone, 0, 1);
  const nose = clamp((z - start) / span, 0, 1);
  const blend = s * nose * nose * (3 - 2 * nose);
  const channel = (shift, hot) => {
    const orig = (color >>> shift) & 255;
    return (Math.trunc(clamp(orig + (hot - orig) * blend, 0, 255)) << shift) >>> 0;
  };
  return (
    ((color & 0xff000000) >>> 0) |
    channel(16, 205 + 50 * tn) |
    channel(8, 48 + 163 * tn) |
    channel(0, 24 + 121 * tn)
  ) >>> 0;
}

// --- Profiles & Trajectory Core (profiles.hpp 1:1 C++20 parity with guards) ---

export function blastPower(distance, radius) {
  if (!Number.isFinite(distance) || !Number.isFinite(radius) || radius <= 0 || distance >= radius) return 0;
  const remaining = 1 - Math.max(0, distance) / radius;
  return remaining * remaining;
}

export function guide(desiredPoint, dt, speed, pos, vel, acceleration = 1800) {
  if (!isFiniteVec3(desiredPoint) || !isFiniteVec3(pos) || !isFiniteVec3(vel)) return { pos, vel };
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
  if (!Number.isFinite(seconds) || !Number.isFinite(ramp) || !Number.isFinite(initial)) return 0;
  const s = Math.max(0, seconds);
  if (ramp <= 1e-6) return s;
  if (s >= ramp) return s - (1 - initial) * ramp * 0.5;
  const u = s / ramp;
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
  if (!Number.isFinite(seconds)) return 0;
  const s = Math.max(0, seconds);
  return s < 2 ? s * (0.2 + 0.2 * s) : s - 0.8;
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

export function variedCruise(type, v = defaultVariation()) {
  return profile(type).speed * flightScale(v.speedScale) * settingScale(v.configuredSpeed);
}
export function variedRamp(type, v = defaultVariation()) {
  return (rampTime(type) * flightScale(v.rampScale) * settingScale(v.configuredSpeed)) / settingScale(v.configuredAcceleration);
}
export function variedInitial(type, v = defaultVariation()) {
  return (initialSpeed(type) * flightScale(v.startScale)) / (flightScale(v.speedScale) * settingScale(v.configuredSpeed));
}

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

export function kalibrEjectionDuration(v = defaultVariation()) {
  return kalibrEjectTime * (0.90 + 0.20 * kalibrSample(v.startScale, 0.96, 1.04));
}
export function kalibrCoastDuration(v = defaultVariation()) {
  return kalibrCoastTime * (0.88 + 0.24 * kalibrSample(v.speedScale, 0.97, 1.03));
}
export function kalibrPivotDuration(v = defaultVariation()) {
  return kalibrPivotTime * (0.80 + 0.40 * kalibrSample(v.rampScale, 0.98, 1.02));
}
export function kalibrPivotStart(v = defaultVariation()) {
  return kalibrEjectionDuration(v) + kalibrCoastDuration(v);
}
export function kalibrLaunchDuration(v = defaultVariation()) {
  return kalibrPivotStart(v) + kalibrPivotDuration(v);
}

function variedKalibrAcceleration(v) {
  return (
    (kalibrAcceleration * flightScale(v.speedScale)) /
    flightScale(v.rampScale) *
    settingScale(v.configuredSpeed) *
    settingScale(v.configuredAcceleration)
  );
}

export function kalibrBaseDistance(seconds, v = defaultVariation()) {
  const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const acceleration = variedKalibrAcceleration(v);
  const cap = variedCruise(Type.Kalibr, v);
  const ramp = cap / Math.max(1e-6, acceleration);
  return time < ramp ? 0.5 * acceleration * time * time : cap * (time - 0.5 * ramp);
}

function kalibrMotor(v) {
  const a = variedKalibrAcceleration(v);
  const c = variedCruise(Type.Kalibr, v);
  const dvBoost = 0.14 * c;
  const tau = (0.65 * flightScale(v.rampScale)) / settingScale(v.configuredAcceleration);
  let tCap = (c - dvBoost) / Math.max(1e-6, a);
  for (let i = 0; i < 6; ++i) {
    const e = Math.exp(-tCap / tau);
    const f = dvBoost * (1 - e) + a * tCap - c;
    const df = (dvBoost / tau) * e + a;
    tCap = Math.max(0, tCap - f / Math.max(1e-6, df));
  }
  const dCap = dvBoost * (tCap + tau * Math.expm1(-tCap / tau)) + 0.5 * a * tCap * tCap;
  return { a, c, dvBoost, tau, tCap, dCap };
}

function kalibrPoweredDistance(seconds, v) {
  const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const m = kalibrMotor(v);
  if (time <= m.tCap) return m.dvBoost * (time + m.tau * Math.expm1(-time / m.tau)) + 0.5 * m.a * time * time;
  return m.dCap + m.c * (time - m.tCap);
}

export function kalibrPoweredAcceleration(seconds, v = defaultVariation()) {
  const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const m = kalibrMotor(v);
  if (time >= m.tCap) return 0;
  return (m.dvBoost / m.tau) * Math.exp(-time / m.tau) + m.a;
}

export function variationBit(seed, salt, shift = 0) {
  let x = ((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return ((x >>> shift) & 65535) / 65535;
}

export function arcAltitude(type, distance, variation = defaultVariation()) {
  if (isAirDefense(type) || type === Type.Zircon) return 0;
  if (!Number.isFinite(distance) || distance < 0) return 0;
  const p = profile(type);
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  let base = distance * p.altitudeFraction;
  if (type === Type.Oreshnik) base = Math.max(1250, distance * p.altitudeFraction);
  let factor = 0.9 + (0.2 * (scale - 0.3)) / 1.35;
  if (type === Type.Kinzhal) {
    const shortU = clamp((distance - 200) / 700, 0, 1);
    const shortSmooth = shortU * shortU * (3 - 2 * shortU);
    const shortScale = 0.55 + (0.35 * (scale - 0.3)) / 1.35;
    factor = shortScale + (scale - shortScale) * shortSmooth;
  } else if (type === Type.Kalibr) {
    factor = 0.55 + (0.55 * (scale - 0.3)) / 1.35;
  }
  return Math.min(p.maxAltitude, base) * factor;
}

function oreshnikCurve(horizontal, vertical, altitude, variation = defaultVariation()) {
  const pi = Math.PI;
  const h = Number.isFinite(horizontal) ? Math.max(0, horizontal) : 0;
  const v = Number.isFinite(vertical) ? vertical : 0;
  const alt = Number.isFinite(altitude) ? Math.max(0, altitude) : 0;
  const shortU = clamp((2600 - h) / 2400, 0, 1);
  const loopFactor = shortU * shortU * (3 - 2 * shortU);
  const side = (!variation.approachSeed || variationBit(variation.approachSeed, 1) < 0.5) ? 1 : -1;
  const widthVar = variation.approachSeed ? (0.82 + 0.36 * variationBit(variation.approachSeed, 3)) : 1;
  const loopWidth = side * 960 * widthVar * loopFactor;
  const loopSweep = 340 * widthVar * loopFactor;
  const endDx = -pi * loopWidth;
  const endDz = h - 2 * pi * loopSweep;
  const endHoriz = Math.hypot(endDx, endDz);
  const minAlt = (Math.max(0, v) + 0.65 * endHoriz) * 0.25;
  return { horizontal: h, vertical: v, altitude: Math.max(alt, minAlt), loopWidth, loopSweep };
}

export function lateralOffset(type, horizontal, progress, variation = defaultVariation()) {
  if (isAirDefense(type)) return 0;
  if (!variation.approachSeed || !Number.isFinite(horizontal) || horizontal <= 10 || !Number.isFinite(progress)) return 0;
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

function oreshnikParameter(c, fraction) {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) return clamp(fraction, 0, 1);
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
    for (let i = 0; i < 4; ++i) {
      length += half * w[i] * (
        arcCurveSpeed(type, d, right, horizontal, altitude, midpoint - half * x[i], variation) +
        arcCurveSpeed(type, d, right, horizontal, altitude, midpoint + half * x[i], variation)
      );
    }
  }
  return length;
}

function arcCurveParameter(type, d, right, horizontal, altitude, fraction, variation) {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) return clamp(fraction, 0, 1);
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
  const density = (h) => 1 / (1 + Math.max(0, Number.isFinite(h) ? h : 0) / 8000);
  const first = density(startHeight), last = density(targetHeight);
  const middle = density((startHeight + targetHeight) * 0.5 + altitude);
  const control = clamp(2 * middle - 0.5 * (first + last), 0, 1);
  return { a: first, b: 2 * (control - first), c: first - 2 * control + last };
}

function oreshnikAirDistance(air, fraction) {
  return fraction * (1 + oreshnikDrag * (air.a + fraction * (0.5 * air.b + (fraction * air.c) / 3)));
}

function oreshnikAirProgress(air, fraction) {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) return clamp(fraction, 0, 1);
  const desired = fraction * oreshnikAirDistance(air, 1);
  let u = fraction;
  for (let i = 0; i < 4; ++i) {
    const density = air.a + u * (air.b + u * air.c);
    u = clamp(u - (oreshnikAirDistance(air, u) - desired) / Math.max(1e-4, 1 + oreshnikDrag * density), 0, 1);
  }
  return u - oreshnikDescentBias * u * u * (1 - u);
}

function zirconTraveled(seconds, v) {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const vBase = variedCruise(Type.Zircon, v);
  const ramp = variedRamp(Type.Zircon, v);
  const init = variedInitial(Type.Zircon, v);
  const gain = 220 * flightScale(v.speedScale) * settingScale(v.configuredSpeed);
  const k = 0.85;
  const tScram = Math.max(0, t - 0.45 * ramp);
  return vBase * travelTime(t, ramp, init) + gain * ((tScram + 1 / k) * Math.log1p(k * tScram) - tScram);
}

export function manualProfileSpeed(type, elapsed, v = defaultVariation()) {
  const t = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const cruise = variedCruise(type, v);
  const ramp = Math.max(0.05, variedRamp(type, v));
  const init = variedInitial(type, v);
  if (type === Type.Oreshnik) {
    const pt = oreshnikPoweredTime(t);
    const dpt = t < 2 ? 0.2 + 0.4 * t : 1;
    const frac = init + (1 - init) * clamp(pt / ramp, 0, 1);
    return cruise * frac * dpt;
  }
  if (type === Type.Zircon) {
    const h = 0.01;
    return Math.min(trajectorySpeedLimit(Type.Zircon), (zirconTraveled(t + h, v) - zirconTraveled(t, v)) / h);
  }
  return cruise * (init + (1 - init) * clamp(t / ramp, 0, 1));
}

function oreshnikHermiteDistance(vA, aA, vB, aB, durationSec, dt) {
  if (durationSec <= 1e-9 || dt <= 0) return 0;
  const u = clamp(dt / durationSec, 0, 1);
  const u2 = u * u, u3 = u2 * u, u4 = u3 * u;
  const i00 = u - u3 + 0.5 * u4;
  const i10 = 0.5 * u2 - (2 / 3) * u3 + 0.25 * u4;
  const i01 = u3 - 0.5 * u4;
  const i11 = -(1 / 3) * u3 + 0.25 * u4;
  return durationSec * (i00 * vA + i10 * (aA * durationSec) + i01 * vB + i11 * (aB * durationSec));
}

function oreshnikBallisticPlan(startY, targetY, horizontal, v = defaultVariation()) {
  const g0 = 9.81;
  const safeR = (Number.isFinite(horizontal) && horizontal > 0) ? horizontal : 0;
  const y0 = Number.isFinite(startY) ? startY : 0;
  const y1 = Number.isFinite(targetY) ? targetY : 0;
  const spdScale = flightScale(v.speedScale) * settingScale(v.configuredSpeed);
  const accScale = Math.max(0.25, settingScale(v.configuredAcceleration) / flightScale(v.rampScale));
  const startScl = flightScale(v.startScale);
  const sqrtA = Math.sqrt(accScale);
  const arcScl = Number.isFinite(v.arcScale) ? clamp(v.arcScale, 0.3, 1.65) : 1.0;
  const arcFrac = (arcScl - 0.3) / 1.35;

  // Lofted IRBM MECO flight-path angle (default arcScale=1.0 -> 60.0 deg -> towering ~0.64*R apogee while vh stays ~const).
  const gamDeg = 46.0 + 27.0 * arcFrac;
  const gam = gamDeg * (Math.PI / 180);
  const sinGam = Math.sin(gam);
  const tanGam = Math.tan(gam);

  // Range-invariant vertical VLS liftoff [0, t1]: identical early speed across R = 600..18000 m.
  const t1 = 0.85 / sqrtA;
  const v0 = 26 * startScl;
  const a0 = 44 * accScale;
  const j0 = 152 * accScale * sqrtA;
  const v1 = v0 + a0 * t1 + 0.5 * j0 * t1 * t1;
  const a1 = a0 + j0 * t1;
  const yT1 = y0 + v0 * t1 + 0.5 * a0 * t1 * t1 + (1 / 6) * j0 * t1 * t1 * t1;

  const cdH = 0.08;
  const cdY = 0.06;
  const tmFrac = 0.36;
  const effR = Math.max(80, safeR);
  const gTarget = ((44.0 * g0) / Math.max(0.1, sinGam)) * Math.pow(spdScale, 1.2);

  const buildForT = (T) => {
    const tm = tmFrac * T;
    const Tb = T - tm;
    const tSep = Math.max(t1 + 0.25 / sqrtA, Math.min(tm - 0.38 / sqrtA, 0.205 * T));
    const tCoast = clamp(0.018 * T, 0.05 / sqrtA, 0.14 / sqrtA);
    const tIgn2 = Math.min(tm - 0.28 / sqrtA, tSep + tCoast);
    const d12 = Math.max(0.12, tSep - t1);
    const d23 = Math.max(0.03, tIgn2 - tSep);
    const d34 = Math.max(0.20, tm - tIgn2);

    const burnFrac1 = d12 / Math.max(0.1, d12 + d34);
    const fSepZ = clamp(0.78 * burnFrac1, 0.14, 0.42);
    const fIgnZ = Math.min(0.46, fSepZ + 0.02);
    const azSepU = (fSepZ / d12) * 1.10;
    const zSepU = oreshnikHermiteDistance(0, 0, fSepZ, azSepU, d12, d12);
    const zIgnU = zSepU + oreshnikHermiteDistance(fSepZ, azSepU, fIgnZ, 0, d23, d23);
    const zMU = zIgnU + oreshnikHermiteDistance(fIgnZ, 0, 1, 0, d34, d34);

    const vzM = effR / (zMU + Tb * (1 - cdH * 0.25));
    let vyM = vzM * tanGam;

    const fSepY = clamp(1.55 * burnFrac1, 0.42, 0.86);
    let vySep = v1 + Math.max(0, vyM - v1) * fSepY;
    let aySep = clamp(((vySep - v1) / d12) * 1.02, 0, a1 * 1.25);
    let vyIgn = Math.min(vyM, vySep + 0.12 * aySep * d23);
    let ayIgn2 = clamp(((vyM - vyIgn) / d34) * 1.35, 0, 320 * accScale);

    let ySep = yT1 + oreshnikHermiteDistance(v1, a1, vySep, aySep, d12, d12);
    let yIgn = ySep + oreshnikHermiteDistance(vySep, aySep, vyIgn, 0, d23, d23);
    let yM = yIgn + oreshnikHermiteDistance(vyIgn, ayIgn2, vyM, 0, d34, d34);

    const minYM = y1 + Math.max(40, 0.12 * effR);
    if (yM < minYM) {
      vyM += (minYM - yM) / Math.max(0.25, 0.5 * (d12 + d34));
      vySep = v1 + Math.max(0, vyM - v1) * fSepY;
      aySep = clamp(((vySep - v1) / d12) * 1.02, 0, a1 * 1.25);
      vyIgn = Math.min(vyM, vySep + 0.12 * aySep * d23);
      ayIgn2 = clamp(((vyM - vyIgn) / d34) * 1.35, 0, 320 * accScale);
      ySep = yT1 + oreshnikHermiteDistance(v1, a1, vySep, aySep, d12, d12);
      yIgn = ySep + oreshnikHermiteDistance(vySep, aySep, vyIgn, 0, d23, d23);
      yM = yIgn + oreshnikHermiteDistance(vyIgn, ayIgn2, vyM, 0, d34, d34);
    }

    const gEff = Math.max(g0, (yM - y1 + vyM * Tb) / (Tb * Tb * (0.5 - cdY / 20)));
    return {
      safeR, effR, y0, y1,
      t1, tSep, tIgn2, tMeco: tm, tBall: Tb, totalDuration: T,
      d12, d23, d34,
      v0, a0, j0, v1, a1, yT1,
      fSepZ, fIgnZ, azSepU, zSepU, zIgnU, zMU,
      vzM, vyM, vySep, aySep, vyIgn, ayIgn2,
      ySep, yIgn, yM,
      gEff, cdH, cdY,
    };
  };

  let tLo = Math.max(2.4 / sqrtA, (t1 + 0.65 / sqrtA) / tmFrac);
  let tHi = Math.max(tLo + 4, 25);
  while (buildForT(tHi).gEff > gTarget && tHi < 140) tHi *= 1.6;
  for (let i = 0; i < 36; ++i) {
    const mid = 0.5 * (tLo + tHi);
    if (buildForT(mid).gEff > gTarget) tLo = mid; else tHi = mid;
  }
  return buildForT(0.5 * (tLo + tHi));
}

function oreshnikBallisticEval(pl, elapsedSec) {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return { z: 0, y: pl.y0 };
  if (elapsedSec >= pl.totalDuration) return { z: pl.safeR, y: pl.y1 };
  const zScale = pl.effR > 1e-6 ? pl.safeR / pl.effR : 0;
  if (elapsedSec <= pl.t1) {
    const y = pl.y0 + pl.v0 * elapsedSec + 0.5 * pl.a0 * elapsedSec * elapsedSec +
      (1 / 6) * pl.j0 * elapsedSec * elapsedSec * elapsedSec;
    return { z: 0, y };
  }
  if (elapsedSec <= pl.tSep) {
    const dt = elapsedSec - pl.t1;
    const z = pl.vzM * oreshnikHermiteDistance(0, 0, pl.fSepZ, pl.azSepU, pl.d12, dt);
    const y = pl.yT1 + oreshnikHermiteDistance(pl.v1, pl.a1, pl.vySep, pl.aySep, pl.d12, dt);
    return { z: z * zScale, y };
  }
  if (elapsedSec <= pl.tIgn2) {
    const dt = elapsedSec - pl.tSep;
    const z = pl.vzM * (pl.zSepU + oreshnikHermiteDistance(pl.fSepZ, pl.azSepU, pl.fIgnZ, 0, pl.d23, dt));
    const y = pl.ySep + oreshnikHermiteDistance(pl.vySep, pl.aySep, pl.vyIgn, 0, pl.d23, dt);
    return { z: z * zScale, y };
  }
  if (elapsedSec <= pl.tMeco) {
    const dt = elapsedSec - pl.tIgn2;
    const z = pl.vzM * (pl.zIgnU + oreshnikHermiteDistance(pl.fIgnZ, 0, 1, 0, pl.d34, dt));
    const y = pl.yIgn + oreshnikHermiteDistance(pl.vyIgn, pl.ayIgn2, pl.vyM, 0, pl.d34, dt);
    return { z: z * zScale, y };
  }
  const tau = elapsedSec - pl.tMeco;
  const u = clamp(tau / Math.max(1e-6, pl.tBall), 0, 1);
  const u3 = u * u * u;
  const u5 = u3 * u * u;
  const z = pl.vzM * pl.zMU + pl.vzM * tau * (1 - (pl.cdH * 0.25) * u3);
  const y = pl.yM + pl.vyM * tau - 0.5 * pl.gEff * tau * tau + pl.cdY * pl.gEff * pl.tBall * pl.tBall * (u5 / 20);
  return { z: z * zScale, y };
}

export function duration(type, start, target, variation = defaultVariation()) {
  const p = profile(type);
  if (!isFiniteVec3(start) || !isFiniteVec3(target)) return p.minDuration;
  const d = sub(target, start);
  const horizontal = Math.hypot(d.x, d.z);
  if (type === Type.Zircon) {
    const dist = horizontal > 0 ? horizontal : Math.abs(d.y);
    let lo = 0;
    let hi = Math.max(
      2,
      dist / Math.max(200, variedCruise(Type.Zircon, variation) * 0.5) + variedRamp(Type.Zircon, variation) + 2
    );
    while (zirconTraveled(hi, variation) < dist && hi < 600) hi *= 2;
    for (let i = 0; i < 28; ++i) {
      const mid = 0.5 * (lo + hi);
      if (zirconTraveled(mid, variation) < dist) lo = mid; else hi = mid;
    }
    return Math.max(p.minDuration, 0.5 * (lo + hi));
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
    if (distance >= m.dCap) powered = m.tCap + (distance - m.dCap) / Math.max(1e-6, m.c);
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
  if (type === Type.Oreshnik) {
    const plan = oreshnikBallisticPlan(start.y, target.y, horizontal, variation);
    return Math.max(p.minDuration, plan.totalDuration);
  }
  const altitude = arcAltitude(type, horizontal, variation);
  const cruiseSpeed = variedCruise(type, variation);
  const distance = arcCurveLength(type, d, right, horizontal, altitude, 1, variation);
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
  const flight = solveFlight(distance, cruiseSpeed);
  return Math.max(p.minDuration, flight);
}

export function ignitionFraction(flightDuration, variation = defaultVariation()) {
  const safeDur = Number.isFinite(flightDuration) ? Math.max(0.1, flightDuration) : 0.1;
  return Math.min(kalibrLaunchDuration(variation) / safeDur, 0.999999);
}

export function trajectoryProgress(type, t, flightDuration, variation = defaultVariation()) {
  if (!Number.isFinite(t) || !Number.isFinite(flightDuration) || flightDuration <= 0) return 0;
  const tc = clamp(t, 0, 1);
  const ejectEnd = type === Type.Kalibr ? ignitionFraction(flightDuration, variation) : 0;
  if (tc <= ejectEnd) return 0;
  const poweredTime = flightDuration * (1 - ejectEnd);
  const elapsed = flightDuration * (tc - ejectEnd);
  if (type === Type.Kalibr) {
    const denom = kalibrPoweredDistance(poweredTime, variation);
    return denom > 1e-6 ? kalibrPoweredDistance(elapsed, variation) / denom : 0;
  }
  if (type === Type.Zircon) {
    const total = zirconTraveled(poweredTime, variation);
    return total > 0.001 ? zirconTraveled(elapsed, variation) / total : 0;
  }
  if (type === Type.Oreshnik) {
    const nominalRange = clamp((poweredTime - 2.4) * 780, 600, 18000);
    const plan = oreshnikBallisticPlan(0, 0, nominalRange, variation);
    const pt = oreshnikBallisticEval(plan, tc * plan.totalDuration);
    return plan.effR > 1e-6 ? clamp(pt.z / plan.effR, 0, 1) : tc;
  }
  const ramp = variedRamp(type, variation);
  const init = variedInitial(type, variation);
  const denom = travelTime(poweredTime, ramp, init);
  return denom > 1e-6 ? travelTime(elapsed, ramp, init) / denom : 0;
}

export function kalibrLaunchHeight(variation = defaultVariation(), distance = 10000) {
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  const u = clamp((distance - 100) / 350, 0, 1);
  const shortScale = 0.62 + 0.38 * (u * u * (3 - 2 * u));
  return kalibrEjectHeight * shortScale * (0.75 + (0.50 * (scale - 0.3)) / 1.35);
}

export function kalibrEjectionVelocity(fx, fz, variation = defaultVariation(), distance = 10000) {
  const sfx = Number.isFinite(fx) ? fx : 0;
  const sfz = Number.isFinite(fz) ? fz : 1;
  const side = (kalibrSample(variation.rampScale, 0.98, 1.02) - 0.5) * 6;
  const forward = (kalibrSample(variation.speedScale, 0.97, 1.03) - 0.5) * 4;
  const scale = Number.isFinite(variation.arcScale) ? clamp(variation.arcScale, 0.3, 1.65) : 1;
  const scaleFrac = (scale - 0.3) / 1.35;
  const u = clamp((distance - 100) / 350, 0, 1);
  const shortScale = 0.84 + 0.16 * (u * u * (3 - 2 * u));
  const vy0 = (30.4 + 3.2 * scaleFrac) * shortScale;
  return v3(sfx * forward - sfz * side, vy0, sfz * forward + sfx * side);
}

export function kalibrStarterThrottle(age, variation = defaultVariation()) {
  if (!Number.isFinite(age)) return 0;
  const start = kalibrPivotStart(variation);
  const u = clamp((age - start) / Math.max(0.01, kalibrPivotDuration(variation)), 0, 1);
  return u * u * (3 - 2 * u);
}

export function kalibrLaunchJetActive(age, variation = defaultVariation()) {
  if (!Number.isFinite(age)) return false;
  const u = (age - kalibrPivotStart(variation)) / Math.max(0.01, kalibrPivotDuration(variation));
  if ((variation.arcPattern % 2) !== 0) {
    return (u > 0.02 && u < 0.24) || (u > 0.38 && u < 0.62) || (u > 0.76 && u < 0.98);
  }
  return u > 0.02 && u < 0.98 && (u < 0.40 || u > 0.60);
}

export function kalibrLaunchJetBraking(age, variation = defaultVariation()) {
  if (!Number.isFinite(age)) return false;
  const u = (age - kalibrPivotStart(variation)) / Math.max(0.01, kalibrPivotDuration(variation));
  return u > ((variation.arcPattern % 2) !== 0 ? 0.70 : 0.50);
}

export function kalibrLaunchAxis(start, target, elapsed, variation = defaultVariation()) {
  if (!isFiniteVec3(start) || !isFiniteVec3(target) || !Number.isFinite(elapsed)) return v3(0, 1, 0);
  const d = sub(target, start);
  const horizontal = Math.hypot(d.x, d.z);
  const fx = horizontal > 0.001 ? d.x / horizontal : 0;
  const fz = horizontal > 0.001 ? d.z / horizontal : 1;
  const pivDur = Math.max(1e-6, kalibrPivotDuration(variation));
  const u = clamp((elapsed - kalibrPivotStart(variation)) / pivDur, 0, 1);
  const smooth = u * u * (3 - 2 * u);
  const angle = smooth * (Math.PI * 0.5);
  const launch = kalibrEjectionVelocity(fx, fz, variation, horizontal);
  const launchLen = mag(launch);
  const initial = launchLen > 1e-6 ? mul(launch, 1 / launchLen) : v3(0, 1, 0);
  const axis = add(mul(initial, Math.cos(angle)), mul(v3(fx, 0, fz), Math.sin(angle)));
  const axisLen = mag(axis);
  return axisLen > 1e-6 ? mul(axis, 1 / axisLen) : v3(fx, 0, fz);
}

export function position(type, start, target, t, flightDuration = 0, variation = defaultVariation()) {
  if (!isFiniteVec3(start) || !isFiniteVec3(target)) return isFiniteVec3(start) ? { ...start } : v3(0, 0, 0);
  const tc = clamp(t, 0, 1);
  const d = sub(target, start);
  const distance = Math.hypot(d.x, d.z);
  const right = distance > 0.001 ? v3(-d.z / distance, 0, d.x / distance) : v3(1, 0, 0);
  const altitude = arcAltitude(type, distance, variation);
  const total = Number.isFinite(flightDuration) && flightDuration > 0 ? flightDuration : duration(type, start, target, variation);
  let travel = trajectoryProgress(type, tc, total, variation);
  if (type === Type.Oreshnik) {
    if (tc <= 0) return { ...start };
    if (tc >= 1) return { ...target };
    const plan = oreshnikBallisticPlan(start.y, target.y, distance, variation);
    const pt = oreshnikBallisticEval(plan, tc * plan.totalDuration);
    const fx = distance > 0.001 ? d.x / distance : 0;
    const fz = distance > 0.001 ? d.z / distance : 0;
    const uLat = distance > 0.001 ? clamp(pt.z / distance, 0, 1) : tc;
    const lat = lateralOffset(type, distance, uLat, variation);
    return v3(
      start.x + fx * pt.z + right.x * lat,
      pt.y,
      start.z + fz * pt.z + right.z * lat
    );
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
      const diveFrac = w < kPitch ? ((0.5 * w * w) / kPitch) / denom : (w - 0.5 * kPitch) / denom;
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
  const elapsedFlight = tc * total;
  const horizontal = Math.hypot(d.x, d.z);
  const fx = horizontal > 0.001 ? d.x / horizontal : 0;
  const fz = horizontal > 0.001 ? d.z / horizontal : 1;
  const ejectVelocity = kalibrEjectionVelocity(fx, fz, variation, horizontal);
  const ejectTime = Math.max(1e-6, kalibrEjectionDuration(variation));
  const coastTime = kalibrCoastDuration(variation);
  const pivotTime = Math.max(1e-6, kalibrPivotDuration(variation));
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
  const dive = clamp((1 - travel) / Math.max(1e-4, diveSpan), 0, 1);
  const smoothLift = lift * lift * (3 - 2 * lift);
  const smoothDive = dive * dive * (3 - 2 * dive);
  const ejected = add(start, v3(ejectVelocity.x * ejectTime, mortarHeight, ejectVelocity.z * ejectTime));
  const coast = clamp(elapsedFlight - ejectTime, 0, coastTime + pivotTime);
  const pivot = clamp(elapsedFlight - pivotStart, 0, pivotTime);
  const forward = (kalibrStarterAcceleration * pivot * pivot * pivot) / (6 * pivotTime);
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
  const carryH = (poweredAge / (1 + poweredAge / 0.35)) * rem2;
  const vyTau = 0.26;
  const vyCoeff = exitVelocity.y / vyTau - kalibrGravity;
  const vyExp = Math.exp(-poweredAge / vyTau);
  const carryY =
    (vyTau * (exitVelocity.y + vyCoeff * vyTau) * (1 - vyExp) -
      vyCoeff * vyTau * poweredAge * vyExp) * rem2;
  const cruiseBias = Math.max(0, altitude - (raised.y - start.y) * 0.65);
  return add(
    add(add(raised, mul(sub(target, raised), travel)), v3(exitVelocity.x * carryH, carryY, exitVelocity.z * carryH)),
    add(v3(0, cruiseBias * smoothLift * smoothDive, 0), mul(right, lateralOffset(type, distance, travel, variation)))
  );
}

// --- Mass & Oreshnik 2-Stage Separation Kinematics (profiles.hpp 1:1) ---

export function massSpec(type) {
  switch (type) {
    case Type.Oreshnik: return { shellKg: 5200, warheadKg: 1600, fuelKg: 8200, stage1ShellKg: 3700, stage1FuelKg: 6400 };
    case Type.Shtorm:   return { shellKg: 420,  warheadKg: 220,  fuelKg: 260,  stage1ShellKg: 0,    stage1FuelKg: 0 };
    case Type.Zircon:   return { shellKg: 1350, warheadKg: 400,  fuelKg: 1750, stage1ShellKg: 0,    stage1FuelKg: 0 };
    case Type.Kinzhal:  return { shellKg: 1400, warheadKg: 500,  fuelKg: 1900, stage1ShellKg: 0,    stage1FuelKg: 0 };
    case Type.Kalibr:
    default:            return { shellKg: 780,  warheadKg: 450,  fuelKg: 550,  stage1ShellKg: 0,    stage1FuelKg: 0 };
  }
}

export function oreshnikStageSeparationAge(flightDuration, variation = defaultVariation()) {
  const safeDur = Number.isFinite(flightDuration) ? Math.max(0.5, flightDuration) : 4.0;
  const sepVar = variation.approachSeed
    ? (0.90 + 0.20 * variationBit(variation.approachSeed, 7))
    : 1.0;
  const target = safeDur * 0.25 * sepVar;
  return clamp(target, 1.8, Math.max(1.8, safeDur * 0.56));
}

export function oreshnikStage2NozzleZ() { return 4.2; }
export function oreshnikStage2CoastDuration() { return 0.22; }
export function oreshnikStage2RampDuration() { return 0.28; }

export function oreshnikStage2Throttle(sinceSeparation) {
  if (!Number.isFinite(sinceSeparation) || sinceSeparation < oreshnikStage2CoastDuration()) return 0;
  const u = clamp(
    (sinceSeparation - oreshnikStage2CoastDuration()) / oreshnikStage2RampDuration(),
    0,
    1
  );
  return u * u * (3 - 2 * u);
}

export function computeOreshnikStageState(age, flightDuration, variation = defaultVariation()) {
  const safeAge = Number.isFinite(age) ? Math.max(0, age) : 0;
  const safeDur = Number.isFinite(flightDuration) ? Math.max(1.2, flightDuration) : 4.0;
  const tSep = oreshnikStageSeparationAge(safeDur, variation);
  const coastDur = oreshnikStage2CoastDuration();
  const rampDur = oreshnikStage2RampDuration();
  const tIgn2 = tSep + coastDur;
  // MECO ends cleanly around ~36..39% of flight time so ballistic apogee turnover is true motor-off Newtonian coast!
  const tBurnout = Math.min(safeDur * 0.42, Math.max(tIgn2 + rampDur + 0.16, safeDur * 0.365));
  const separated = safeAge >= tSep;
  const sinceSeparation = Math.max(0, safeAge - tSep);
  const stage1Throttle = separated ? 0 : 1;
  let stage2Throttle = 0;
  if (safeAge >= tIgn2 && safeAge < tBurnout) {
    const mecoFadeU = clamp((tBurnout - safeAge) / 0.22, 0, 1);
    const mecoFade = mecoFadeU * mecoFadeU * (3 - 2 * mecoFadeU);
    stage2Throttle = oreshnikStage2Throttle(sinceSeparation) * mecoFade;
  }
  return {
    separated,
    stageIndex: separated ? 2 : 1,
    tSep,
    tIgn2,
    tBurnout,
    sinceSeparation,
    stage1Throttle,
    stage2Throttle,
    coastPhase: separated && safeAge < tIgn2,
    stage2Burning: safeAge >= tIgn2 && safeAge < tBurnout,
    ballisticReentry: safeAge >= tBurnout,
  };
}

export function createOreshnikStage1Body(sepPos, sepVel, sepForward, sepAge = 0, seed = 1) {
  const fwd = safeNormalize(sepForward, v3(0, 1, 0));
  const pos = isFiniteVec3(sepPos) ? { ...sepPos } : v3(0, 500, 0);
  const baseVel = isFiniteVec3(sepVel) ? { ...sepVel } : v3(0, 200, 200);
  // Pyrotechnic interstage retro-separation kick (-14 m/s along -fwd)
  const vel = sub(baseVel, mul(fwd, 14.0));
  const rng = createSeededRng(seed ^ 0x51a9d317);
  const sx = rng() < 0.5 ? 1 : -1;
  const sy = rng() < 0.5 ? 1 : -1;
  const sz = rng() < 0.5 ? 1 : -1;
  return {
    pos,
    vel,
    forward: fwd,
    angVel: v3(
      0.9 * sx * (0.85 + 0.3 * rng()),
      0.4 * sy * (0.85 + 0.3 * rng()),
      -0.6 * sz * (0.85 + 0.3 * rng())
    ),
    euler: v3(0, 0, 0),
    sepAge: Number.isFinite(sepAge) ? sepAge : 0,
    age: 0,
    splashed: false,
    splashPos: null,
    dragFactor: 0.00022, // 0.5 * Cd * A / m (empty booster hull)
  };
}

export function advanceOreshnikStage1Body(body, dt, windXZ = null, floorY = 0) {
  if (!body || body.splashed || !Number.isFinite(dt) || dt <= 0) return body;
  const maxStep = 0.05;
  let rem = Math.min(dt, 4.0);
  const wx = windXZ && Number.isFinite(windXZ.x) ? windXZ.x : 0;
  const wz = windXZ && Number.isFinite(windXZ.z) ? windXZ.z : 0;
  const seaY = Number.isFinite(floorY) ? floorY : 0;

  while (rem > 1e-6 && !body.splashed) {
    const h = Math.min(maxStep, rem);
    rem -= h;
    const prevY = body.pos.y;
    const prevX = body.pos.x;
    const prevZ = body.pos.z;
    const rho = 1.225 * Math.exp(-Math.max(0, body.pos.y) / 8500);
    const rvx = body.vel.x - wx;
    const rvy = body.vel.y;
    const rvz = body.vel.z - wz;
    const rSpd = Math.hypot(rvx, rvy, rvz);
    const dragDecel = rho * (body.dragFactor || 0.00022) * rSpd;

    body.vel.x -= rvx * dragDecel * h;
    body.vel.y -= (9.81 + rvy * dragDecel) * h;
    body.vel.z -= rvz * dragDecel * h;

    body.pos.x += body.vel.x * h;
    body.pos.y += body.vel.y * h;
    body.pos.z += body.vel.z * h;

    const rotDamp = Math.exp(-0.04 * rho * h);
    body.angVel.x *= rotDamp;
    body.angVel.y *= rotDamp;
    body.angVel.z *= rotDamp;
    body.euler.x += body.angVel.x * h;
    body.euler.y += body.angVel.y * h;
    body.euler.z += body.angVel.z * h;
    body.age += h;

    if (body.pos.y <= seaY) {
      const denom = Math.max(1e-6, prevY - body.pos.y);
      const frac = clamp((prevY - seaY) / denom, 0, 1);
      body.splashPos = v3(
        prevX + (body.pos.x - prevX) * frac,
        seaY,
        prevZ + (body.pos.z - prevZ) * frac
      );
      body.pos.x = body.splashPos.x;
      body.pos.y = seaY;
      body.pos.z = body.splashPos.z;
      body.splashed = true;
    }
  }
  return body;
}

// --- Sequential UKSK VLS & Coastal M903 Canister Ripple Salvo Launch Offsets ---

// Diagonal-first order across the 2x4 UKSK deck matrix maximizes adjacent missile clearance (>= 3.42 m)
const UKSK_CELL_ORDER = Object.freeze([0, 3, 4, 7, 1, 2, 5, 6]);
const UKSK_COL_X = Object.freeze([-1.35, 1.35]);
const UKSK_ROW_Z = Object.freeze([-3.2, -1.1, 1.1, 3.2]);

export function salvoLaunchOffset(type, index = 0, salvoCount = 1, airDef = isAirDefense(type)) {
  const idx = Math.max(0, Math.trunc(Number.isFinite(index) ? index : 0));
  if (airDef) {
    const elevDeg = 38;
    const elevRad = (elevDeg * Math.PI) / 180;
    const cosE = Math.cos(elevRad);
    const sinE = Math.sin(elevRad);
    if (type === Type.Pantsir) {
      // Exact Pantsir-S1 twin 6-tube SAM pod coordinates matching airframe_models.js
      const cell = idx % 12;
      const side = cell < 6 ? -1 : 1;
      const localIdx = cell % 6;
      const row = Math.floor(localIdx / 3);
      const col = localIdx % 3;
      const cx = side * (1.88 + col * 0.38);
      const cy = (row - 0.5) * 0.42 + 0.32;
      const mz = 2.0;
      return {
        localOrigin: v3(cx, 3.55 + cy * cosE + mz * sinE, -1.0 - cy * sinE + mz * cosE),
        cellCol: col,
        cellRow: row,
        cellIndex: cell,
        delaySec: idx * 0.32,
        launchElevationDeg: elevDeg,
        deckY: 6.2,
      };
    }
    // Exact Patriot M903 4x4 tilted canister rack coordinates matching airframe_models.js (padY = 6.2 m)
    const cell = idx % 16;
    const col = cell % 4;
    const row = Math.floor(cell / 4) % 4;
    const cx = (col - 1.5) * 0.96;
    const cy = (row - 1.5) * 0.90 + 0.35;
    const mz = 3.45;
    return {
      localOrigin: v3(cx, 2.75 + cy * cosE + mz * sinE, 0.2 - cy * sinE + mz * cosE),
      cellCol: col,
      cellRow: row,
      cellIndex: cell,
      delaySec: idx * 0.38,
      launchElevationDeg: elevDeg,
      deckY: 6.2,
    };
  }

  // Admiral Gorshkov Project 22350 UKSK 2x4 Foredeck VLS Matrix (y = 8.4 m deck plane)
  const cellIndex = UKSK_CELL_ORDER[idx % UKSK_CELL_ORDER.length];
  const cellCol = cellIndex % 2;
  const cellRow = Math.floor(cellIndex / 2) % 4;
  // Exact 0.55 s stagger for Kalibr/Oreshnik (preventing VLS clipping hydra); 0.32 s for other strike ripples
  const stagger = (type === Type.Kalibr || type === Type.Oreshnik) ? 0.55 : 0.32;
  return {
    localOrigin: v3(UKSK_COL_X[cellCol], 8.4, UKSK_ROW_Z[cellRow]),
    cellCol,
    cellRow,
    cellIndex,
    delaySec: idx * stagger,
    launchElevationDeg: 90,
    deckY: 8.4,
    salvoCount: Math.max(1, Math.trunc(Number.isFinite(salvoCount) ? salvoCount : 1)),
  };
}

// --- Atmospheric & Aerodynamic Telemetry SSOT (ISA 1976) ---

export function sampleAeroState(
  type,
  pos,
  vel,
  age,
  flightDuration,
  variation = defaultVariation(),
  prevHeat = null,
  dt = 0.016
) {
  const safePos = isFiniteVec3(pos) ? pos : v3(0, 0, 0);
  const safeVel = isFiniteVec3(vel) ? vel : v3(0, 0, 0);
  const safeAge = Number.isFinite(age) ? Math.max(0, age) : 0;
  const safeDur = Number.isFinite(flightDuration) ? Math.max(0.1, flightDuration) : 1.0;

  const altitude = Math.max(0, safePos.y);
  const pressureRatio = Math.exp(-altitude / 8500);
  const airDensity = 1.225 * pressureRatio;
  const speedOfSound = Math.max(295.0, 340.3 - 4.1 * Math.min(11.0, altitude / 1000.0));
  const speed = mag(safeVel);
  const mach = speed / speedOfSound;
  const dynamicPressureKpa = 0.5 * airDensity * speed * speed * 0.001;

  // Aerothermal heating state (1:1 reentry.hpp integrator when prevHeat given, or equilibrium estimate)
  let reentryHeat = 0;
  const carrier = type === Type.Oreshnik || type === Type.Kinzhal || type === Type.Zircon;
  if (Number.isFinite(prevHeat)) {
    reentryHeat = reentryAdvanceHeat(prevHeat, safeVel, altitude, dt, carrier);
  } else {
    const load = pressureRatio * (Math.min(speed * speed, 12000 * 12000) / (2000 * 2000));
    let eq = load / (1 + load);
    if (carrier) {
      const onset = clamp((speed - 900) / 600, 0, 1);
      eq *= onset * onset * (3 - 2 * onset);
    }
    // Enhance Oreshnik hypersonic terminal dive shock-layer intensity (>= 0.85 during steep Mach 5+ descent)
    if (type === Type.Oreshnik && safeVel.y < -180 && mach >= 4.0) {
      const diveBoost = clamp((mach - 3.5) / 5.5, 0, 1) * clamp((-safeVel.y - 180) / 900, 0, 1);
      eq = Math.max(eq, clamp(0.72 + 0.26 * diveBoost * (0.65 + 0.35 * pressureRatio), 0, 1));
    }
    reentryHeat = clamp(eq, 0, 1);
  }

  // Oreshnik hypersonic reentry plasma drive: clean dark coast over apogee, blazing sheath on steep dive
  if (type === Type.Oreshnik) {
    if (safeVel.y >= -150 || safeAge < safeDur * 0.62) {
      reentryHeat = Math.min(reentryHeat, 0.04);
    } else if (mach >= 2.2) {
      const diveFrac = clamp((safeAge / safeDur - 0.64) / 0.22, 0, 1);
      const machFrac = clamp((mach - 2.1) / 2.2, 0, 1);
      const reentryFloor = clamp(0.42 + 0.54 * diveFrac * machFrac * (0.55 + 0.45 * pressureRatio), 0, 0.98);
      reentryHeat = Math.max(reentryHeat, reentryFloor);
    }
  }

  let motorThrottle = 1.0;
  let stageIndex = 1;
  let stageSeparated = false;
  let phase = 'Flight';

  if (type === Type.Kalibr) {
    const tEject = kalibrEjectionDuration(variation);
    const tPivot = kalibrPivotStart(variation);
    const tLaunch = kalibrLaunchDuration(variation);
    if (safeAge < tEject) {
      phase = 'Eject';
      motorThrottle = 0;
    } else if (safeAge < tPivot) {
      phase = 'Coast';
      motorThrottle = 0;
    } else if (safeAge < tLaunch) {
      phase = 'Pivot';
      motorThrottle = 0;
    } else if (safeAge < safeDur * 0.85) {
      phase = 'Sea-Skim';
      motorThrottle = 1.0;
    } else {
      phase = 'Terminal';
      motorThrottle = 1.0;
    }
  } else if (type === Type.Oreshnik) {
    const st = computeOreshnikStageState(safeAge, safeDur, variation);
    stageIndex = st.stageIndex;
    stageSeparated = st.separated;
    if (!st.separated) {
      phase = 'Stage 1';
      motorThrottle = st.stage1Throttle;
    } else if (st.coastPhase) {
      phase = 'Stage Sep';
      motorThrottle = 0;
    } else if (st.stage2Burning) {
      phase = 'Stage 2';
      motorThrottle = st.stage2Throttle;
    } else if (safeVel.y >= -160) {
      phase = 'Apogee';
      motorThrottle = 0;
    } else {
      phase = 'Reentry';
      motorThrottle = 0;
    }
  } else if (type === Type.Patriot) {
    const active = safeAge < 2.5 || (safeAge >= 4.0 && safeAge < 5.0);
    motorThrottle = active ? (safeAge < 2.5 ? 1.0 : 0.55) : 0;
    phase = safeAge < 2.5 ? 'Boost' : safeAge < 4.0 ? 'Coast' : safeAge < 5.0 ? 'Sustain' : 'Terminal';
  } else if (type === Type.Pantsir) {
    const active = safeAge >= 0 && safeAge < 2.2;
    motorThrottle = active ? 1.0 : 0;
    phase = active ? 'Boost' : 'CLOS Glide';
  } else if (type === Type.Zircon) {
    const ramp = variedRamp(Type.Zircon, variation);
    motorThrottle = 1.0;
    phase = safeAge < ramp * 0.45 ? 'Boost' : safeAge < safeDur * 0.86 ? 'Sea-Skim' : 'Terminal';
  } else {
    const ramp = variedRamp(type, variation);
    if (safeAge < ramp) {
      phase = 'Boost';
      motorThrottle = 1.0;
    } else if (safeVel.y >= 0) {
      phase = 'Climb';
      motorThrottle = 0.85;
    } else {
      phase = 'Dive';
      motorThrottle = type === Type.Kinzhal && safeAge > safeDur * 0.72 ? 0.35 : 0.75;
    }
  }

  return {
    altitude,
    airDensity,
    pressureRatio,
    speedOfSound,
    speed,
    mach,
    dynamicPressureKpa,
    reentryHeat,
    heatStrength: reentryHeatStrength(reentryHeat),
    heatTone: reentryHeatTone(reentryHeat),
    motorThrottle,
    stageIndex,
    stageSeparated,
    phase,
  };
}

// Camera-aware real-scale sizing (1.0x true physical scale in Inspect/Launch/Follow)
export function computeDisplayScale(camMode, distToCam = 200, range = 3500) {
  if (camMode === 'inspect' || camMode === 'launch' || camMode === 'follow') return 1.0;
  const d = Number.isFinite(distToCam) ? distToCam : (Number.isFinite(range) ? range * 0.5 : 500);
  return clamp(1.0 + (d - 450) / 1400, 1.0, 2.4);
}

// --- Procedural 3D Mesh Generator (1:1 C++20 profiles.hpp: 132 / 144 / 156 tris) ---

function materialShades(hex) {
  const light = [230, 248, 255, 247, 224, 195, 170, 155, 162, 181, 202, 220];
  const r0 = (hex >>> 16) & 255;
  const g0 = (hex >>> 8) & 255;
  const b0 = hex & 255;
  return light.map((l) => [
    Math.floor((r0 * l) / 255) / 255,
    Math.floor((g0 * l) / 255) / 255,
    Math.floor((b0 * l) / 255) / 255,
  ]);
}

function rgbTuple(hex) {
  return [((hex >>> 16) & 255) / 255, ((hex >>> 8) & 255) / 255, (hex & 255) / 255];
}

export function noseTip(type) {
  return type === Type.Oreshnik ? 15
       : type === Type.Zircon ? 6.8
       : type === Type.Shtorm ? 6
       : type === Type.Kalibr ? 4.5
       : type === Type.Patriot ? 4.6
       : type === Type.Pantsir ? 3.6
       : 5.3;
}
export function tailTip(type) {
  return type === Type.Shtorm ? -6
       : type === Type.Zircon ? -4.6
       : type === Type.Kalibr ? -4
       : type === Type.Patriot ? -3.8
       : type === Type.Pantsir ? -2.8
       : -5;
}
export function bodyRadius(type) {
  return type === Type.Oreshnik ? 1.55
       : type === Type.Shtorm ? 1.05
       : type === Type.Zircon ? 0.44
       : type === Type.Kalibr ? 0.6
       : type === Type.Patriot ? 0.52
       : type === Type.Pantsir ? 0.38
       : 0.72;
}
export function outerRadius(type) {
  return type === Type.Oreshnik ? bodyRadius(type)
       : type === Type.Shtorm ? 1.85
       : type === Type.Zircon ? 0.95
       : type === Type.Kalibr ? 1.65
       : type === Type.Patriot ? 0.85
       : type === Type.Pantsir ? 0.65
       : 1.25;
}

function createWedgeFinEmitter(emitTri) {
  return (angle, root, span, zFwd, zAft, zTip, halfThick, cFwdHex, cAftHex, cTipHex) => {
    const rad = v3(Math.cos(angle), Math.sin(angle), 0);
    const tan = v3(-Math.sin(angle), Math.cos(angle), 0);
    const pFwd = add(mul(rad, root), v3(0, 0, zFwd));
    const pAftL = add(add(mul(rad, root), mul(tan, halfThick)), v3(0, 0, zAft));
    const pAftR = add(sub(mul(rad, root), mul(tan, halfThick)), v3(0, 0, zAft));
    const pTip = add(mul(rad, span), v3(0, 0, zTip));
    const cFwd = rgbTuple(cFwdHex);
    const cAft = rgbTuple(cAftHex);
    const cTip = rgbTuple(cTipHex);
    emitTri(pFwd, cFwd, pAftL, cAft, pTip, cTip);
    emitTri(pFwd, cFwd, pTip, cTip, pAftR, cAft);
    emitTri(pAftR, cAft, pTip, cTip, pAftL, cAft);
  };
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
  const emitWedgeFin = createWedgeFinEmitter(emitTri);

  const point = (ring, side) => {
    const a = (tau * (side % sides)) / sides;
    const xScale = waverider ? 1.08 : 1;
    const yScale = waverider ? 0.76 : 1;
    return v3(radius[ring] * xScale * Math.cos(a), radius[ring] * yScale * Math.sin(a), z[ring]);
  };

  for (let ring = 0; ring + 1 < z.length; ++ring) {
    for (let side = 0; side < sides; ++side) {
      const shades = ring === 0 ? tailSh : ring >= 3 ? noseSh : ring === 1 ? aftSh : bodySh;
      const nearColor = shades[side];
      const nextColor = shades[(side + 1) % sides];
      const a = point(ring, side);
      const b = point(ring, side + 1);
      const c = point(ring + 1, side + 1);
      const d = point(ring + 1, side);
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

  // Exact C++20 profiles.hpp beveled 3D wedge fins & Oreshnik collar + aft stabilizer fins
  if (pantsir) {
    for (let fin = 0; fin < 4; ++fin) {
      const a = (tau * fin) / 4;
      emitWedgeFin(a, 0.41, 0.72, -1.55, -2.72, -2.65, 0.025, 0x5a665e, 0x3b443e, 0x6b7870);
      emitWedgeFin(a, 0.21, 0.38,  2.42,  1.92,  1.98, 0.018, 0x808a86, 0x5a6360, 0x949e9a);
    }
  } else if (waverider) {
    for (let fin = 0; fin < 4; ++fin) {
      const a = (tau * fin) / 4 + tau * 0.125;
      emitWedgeFin(a, body * 0.86, outerRadius(type), -2.5, -4.3, -4.1, 0.032, 0x586572, 0x36404a, 0x6e7c8a);
    }
  } else if (ballistic) {
    const collarDark = rgbTuple(0x222826);
    const collarEdge = rgbTuple(0x343c38);
    const rCollar = body * 1.02;
    for (let side = 0; side < sides; ++side) {
      const a0 = (tau * side) / sides;
      const a1 = (tau * ((side + 1) % sides)) / sides;
      const p0 = v3(rCollar * Math.cos(a0), rCollar * Math.sin(a0), 4.65);
      const p1 = v3(rCollar * Math.cos(a1), rCollar * Math.sin(a1), 4.65);
      const p2 = v3(rCollar * Math.cos(a1), rCollar * Math.sin(a1), 5.35);
      const p3 = v3(rCollar * Math.cos(a0), rCollar * Math.sin(a0), 5.35);
      emitTri(p0, collarDark, p1, collarDark, p2, collarEdge);
      emitTri(p0, collarDark, p2, collarEdge, p3, collarEdge);
    }
    for (let fin = 0; fin < 4; ++fin) {
      const a = (tau * fin) / 4 + tau * 0.125;
      emitWedgeFin(a, body * 0.96, body * 1.38, -2.4, -4.6, -4.4, 0.055, 0x464f42, 0x2f362d, 0x586254);
    }
  } else {
    for (let fin = 0; fin < 4; ++fin) {
      const a = (tau * fin) / 4;
      const root = heavy ? 0.96 : cruise ? 0.54 : patriot ? 0.48 : 0.65;
      const span = outerRadius(type);
      const forward = heavy ? -3.1 : cruise ? -0.2 : patriot ? -2.2 : -2.7;
      const aft = heavy ? -5.2 : patriot ? -3.6 : -3.9;
      const tip = heavy ? -4.9 : patriot ? -3.3 : -3.5;
      const thick = heavy ? 0.065 : 0.042;
      emitWedgeFin(
        a, root, span, forward, aft, tip, thick,
        heavy ? 0x4e5f6b : 0x6d7774,
        heavy ? 0x364550 : 0x525b59,
        heavy ? 0x627480 : 0x808a86
      );
    }
  }

  return { positions: new Float32Array(positions), colors: new Float32Array(colors) };
}

// Detached Oreshnik Stage 1 booster (z = -5.0 .. +5.15) — 1:1 oreshnikStage1Geometry()
export function buildOreshnikStage1Buffers() {
  const sides = 12;
  const tau = Math.PI * 2;
  const body = bodyRadius(Type.Oreshnik);
  const z = [-5.0, -4.5, 4.65, 5.15];
  const radius = [1.2, body, body, body * 0.98];
  const tailSh = materialShades(0x667072);
  const aftSh = materialShades(0x5c6455);
  const collarSh = materialShades(0x252b28);

  const positions = [];
  const colors = [];
  const emitTri = (pa, ca, pb, cb, pc, cc) => {
    positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
    colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };
  const emitWedgeFin = createWedgeFinEmitter(emitTri);
  const pt = (ring, side) => {
    const a = (tau * (side % sides)) / sides;
    return v3(radius[ring] * Math.cos(a), radius[ring] * Math.sin(a), z[ring]);
  };

  for (let ring = 0; ring + 1 < z.length; ++ring) {
    const sh = ring === 0 ? tailSh : ring === 2 ? collarSh : aftSh;
    for (let side = 0; side < sides; ++side) {
      const c0 = sh[side];
      const c1 = sh[(side + 1) % sides];
      const a = pt(ring, side);
      const b = pt(ring, side + 1);
      const c = pt(ring + 1, side + 1);
      const d = pt(ring + 1, side);
      emitTri(a, c0, b, c1, c, c1);
      emitTri(a, c0, c, c1, d, c0);
    }
  }
  const inside = rgbTuple(0x091016);
  const rim = rgbTuple(0x40484a);
  for (let side = 0; side < sides; ++side) {
    emitTri(v3(0, 0, -4.42), inside, pt(0, side + 1), rim, pt(0, side), rim);
    emitTri(v3(0, 0, 4.15), inside, pt(3, side), rim, pt(3, side + 1), rim);
  }
  for (let fin = 0; fin < 4; ++fin) {
    const a = (tau * fin) / 4 + tau * 0.125;
    emitWedgeFin(a, body * 0.96, body * 1.38, -2.4, -4.6, -4.4, 0.055, 0x464f42, 0x2f362d, 0x586254);
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    zMin: -5.0,
    zMax: 5.15,
    bodyRadius: body,
    outerRadius: body * 1.38,
  };
}

// Detached Oreshnik Stage 2 upper bus & warhead fairing (z = +4.2 .. +15.0) — 1:1 oreshnikStage2Geometry()
export function buildOreshnikStage2Buffers() {
  const sides = 12;
  const tau = Math.PI * 2;
  const z = [oreshnikStage2NozzleZ(), 5.0, 9.0, 12.5, noseTip(Type.Oreshnik)];
  const radius = [0.95, 1.50, 1.48, 0.90, 0.0];
  const nozzleSh = materialShades(0x5a6365);
  const bodySh = materialShades(0x777d6b);
  const noseSh = materialShades(0x60695d);

  const positions = [];
  const colors = [];
  const emitTri = (pa, ca, pb, cb, pc, cc) => {
    positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
    colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };
  const pt = (ring, side) => {
    const a = (tau * (side % sides)) / sides;
    return v3(radius[ring] * Math.cos(a), radius[ring] * Math.sin(a), z[ring]);
  };

  for (let ring = 0; ring + 1 < z.length; ++ring) {
    const sh = ring === 0 ? nozzleSh : ring >= 2 ? noseSh : bodySh;
    for (let side = 0; side < sides; ++side) {
      const c0 = sh[side];
      const c1 = sh[(side + 1) % sides];
      const a = pt(ring, side);
      const b = pt(ring, side + 1);
      const c = pt(ring + 1, side + 1);
      const d = pt(ring + 1, side);
      emitTri(a, c0, b, c1, c, c1);
      if (ring + 2 < z.length) {
        emitTri(a, c0, c, c1, d, c0);
      } else {
        const inside = rgbTuple(0x091016);
        const rim = rgbTuple(0x465052);
        emitTri(v3(0, 0, z[0] + radius[0] * 0.42), inside, pt(0, side + 1), rim, pt(0, side), rim);
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    zMin: oreshnikStage2NozzleZ(),
    zMax: noseTip(Type.Oreshnik),
    bodyRadius: 1.50,
    outerRadius: 1.50,
  };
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
