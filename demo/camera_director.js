// Apogee Cinematic Auto-Camera Director (?v=28)
// Pure, 100% deterministic (zero Math.random()) military-telephoto & Top-Gun multi-beat director.
// Drives Follow, Launch, Intercept, and living Overview framing with critically-damped springs,
// predictive velocity lead, causal speed-of-sound shockwave recoil (dist / 343 m/s),
// strict terrain/water clearance, and zero-fight instant user handoff on mouse/wheel/WASD.

import * as THREE from 'three';
import {
  Type,
  WarheadKind,
  isAirDefense,
  noseTip,
  tailTip,
  clamp,
  hash01,
} from './missile_math.js?v=28';

const SPEED_OF_SOUND_MPS = 343.0;
const MIN_BEAT_HOLD_SEC = 1.5;
const PRE_IMPACT_ANTICIPATION_SEC = 0.75;
const DEG2RAD = Math.PI / 180;

function smoothstep(edge0, edge1, x) {
  const denom = Math.max(1e-6, edge1 - edge0);
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

function expAlpha(rate, dt) {
  if (dt <= 0) return 0;
  return 1 - Math.exp(-Math.max(0, rate) * dt);
}

function dampScalarCritical(cur, vel, goal, omega, dt) {
  if (dt <= 0) return [cur, vel];
  const x = cur - goal;
  const e = Math.exp(-omega * dt);
  const nextX = (x + (vel + omega * x) * dt) * e;
  const nextVel = (vel - (vel + omega * x) * omega * dt) * e;
  return [goal + nextX, nextVel];
}

function dampVec3Critical(cur, vel, goal, omega, dt) {
  if (dt <= 0) return;
  const e = Math.exp(-omega * dt);
  const xx = cur.x - goal.x;
  const xy = cur.y - goal.y;
  const xz = cur.z - goal.z;

  const vx = vel.x;
  const vy = vel.y;
  const vz = vel.z;

  cur.x = goal.x + (xx + (vx + omega * xx) * dt) * e;
  cur.y = goal.y + (xy + (vy + omega * xy) * dt) * e;
  cur.z = goal.z + (xz + (vz + omega * xz) * dt) * e;

  vel.x = (vx - (vx + omega * xx) * omega * dt) * e;
  vel.y = (vy - (vy + omega * xy) * omega * dt) * e;
  vel.z = (vz - (vz + omega * xz) * omega * dt) * e;
}

function getMissileLength(type) {
  const len = noseTip(type) - tailTip(type);
  return Number.isFinite(len) && len > 2 ? len : 10.0;
}

export function createCameraDirector(camera, controls, opts = {}) {
  const getFloorHeight = typeof opts.getFloorHeight === 'function'
    ? opts.getFloorHeight
    : () => 0;
  const isCaptureMode = typeof opts.isCaptureMode === 'function'
    ? opts.isCaptureMode
    : () => false;

  // Persistent spring & beat state (zero per-frame allocations)
  const basePos = camera.position.clone();
  const baseTarget = controls.target.clone();
  const posVel = new THREE.Vector3();
  const targetVel = new THREE.Vector3();

  // Chase-frame smoothed relative vectors so Mach 9 missiles never lag out of rule-of-thirds!
  const smoothOffset = new THREE.Vector3();
  const smoothOffsetVel = new THREE.Vector3();
  const smoothLead = new THREE.Vector3();
  const smoothLeadVel = new THREE.Vector3();
  const smoothAxisFwd = new THREE.Vector3(0, 0, 1);
  let chaseInit = false;

  // Overview anchor & transition targets
  const overviewAnchorPos = new THREE.Vector3();
  const overviewAnchorTarget = new THREE.Vector3();
  const overviewOrbitSide = new THREE.Vector3(1, 0, 0);
  const overviewOrbitFwd = new THREE.Vector3(0, 0, 1);
  let overviewAnchorReady = false;
  let overviewTransitioning = false;
  let overviewDwellSec = 0;
  let hasOverviewFramedOnce = false;

  // Locked strike/dogfight screen-direction basis (guarantees ZERO 180-degree flip!)
  const lockedFwd = new THREE.Vector3(0, 0, 1);
  const lockedSide = new THREE.Vector3(-1, 0, 0);
  const sideSign = 1; // +lockedSide => heroic left-to-right flight matching Overview

  // Beat machine state
  let mode = 'overview';
  let beat = 'overview_poised';
  let beatHoldTime = 0;
  let timeSinceLastCut = 99;
  let cutCount = 0;
  let userOverride = false;
  let needsSnap = true;
  let currentFov = camera.fov || 44;
  let fovVel = 0;
  let lastWallTime = 0;
  let lastFloorClearance = 100;
  let lastDualSep = 0;
  let breakthroughActive = false;

  // Beat 3 / Beat 4 impact continuity state
  const impactBaseDir = new THREE.Vector3();
  const impactAnchor = new THREE.Vector3();
  let impactContinuityReady = false;
  let impactHoldTime = 0;
  let preImpactCutDone = false;
  let lastInterceptWhipped = false;
  let activeInterceptIdx = 0;
  let h2kHoldElapsed = 0;

  // Deterministic causal speed-of-sound shockwave recoil queue (max 8 slots)
  const MAX_RECOILS = 8;
  const recoils = Array.from({ length: MAX_RECOILS }, () => ({
    used: false,
    triggerTime: 0,
    duration: 0.25,
    strength: 0,
    seed: 1,
    origin: new THREE.Vector3(),
    pushDir: new THREE.Vector3(0, 1, 0),
    kind: 'impact',
  }));
  let recoilSeq = 1;

  // Scratch vectors (pre-allocated)
  const _up = new THREE.Vector3(0, 1, 0);
  const _vA = new THREE.Vector3();
  const _vB = new THREE.Vector3();
  const _vC = new THREE.Vector3();
  const _vD = new THREE.Vector3();
  const _vE = new THREE.Vector3();
  const _goalPos = new THREE.Vector3();
  const _goalTarget = new THREE.Vector3();
  const _recoilPos = new THREE.Vector3();
  const _recoilTarget = new THREE.Vector3();
  const _camFwd = new THREE.Vector3();
  const _camRight = new THREE.Vector3();
  const _camUp = new THREE.Vector3();
  const _viewDir = new THREE.Vector3();
  const _rel = new THREE.Vector3();
  const _finalPos = new THREE.Vector3();
  const _finalTarget = new THREE.Vector3();

  function sampleNeighborhoodFloor(x, z) {
    const h0 = getFloorHeight(x, z);
    const h1 = getFloorHeight(x + 4.5, z);
    const h2 = getFloorHeight(x - 4.5, z);
    const h3 = getFloorHeight(x, z + 4.5);
    const h4 = getFloorHeight(x, z - 4.5);
    return Math.max(0, h0, h1, h2, h3, h4);
  }

  function enforceClearance(pos, minWaterY = 3.5) {
    const islandH = sampleNeighborhoodFloor(pos.x, pos.z);
    const minY = Math.max(minWaterY, islandH + 3.0);
    if (pos.y < minY) {
      pos.y = minY;
    }
    lastFloorClearance = pos.y - islandH;
    return pos;
  }

  function setCameraFovImmediate(fovVal) {
    const clamped = clamp(fovVal, 26, 62);
    currentFov = clamped;
    fovVel = 0;
    if (Math.abs(camera.fov - clamped) > 0.015) {
      camera.fov = clamped;
      camera.updateProjectionMatrix();
    }
  }

  function updateFovSmooth(targetFov, omega, dt, snap = false) {
    const clamped = clamp(targetFov, 26, 62);
    if (snap || dt <= 0) {
      setCameraFovImmediate(clamped);
      return;
    }
    const [nextF, nextV] = dampScalarCritical(currentFov, fovVel, clamped, omega, dt);
    currentFov = clamp(nextF, 26, 62);
    fovVel = nextV;
    if (Math.abs(camera.fov - currentFov) > 0.015) {
      camera.fov = currentFov;
      camera.updateProjectionMatrix();
    }
  }

  function updateLockedBasis(start, target) {
    const sx = start ? start.x : 0;
    const sz = start ? start.z : 0;
    const tx = target ? target.x : 0;
    const tz = target ? target.z : 3500;
    const dx = tx - sx;
    const dz = tz - sz;
    const h = Math.hypot(dx, dz);
    if (h > 1.0) {
      lockedFwd.set(dx / h, 0, dz / h);
    } else {
      lockedFwd.set(0, 0, 1);
    }
    // F x Up = (-fz, 0, fx): camera on +lockedSide sees launch->target cleanly LEFT-TO-RIGHT!
    lockedSide.set(-lockedFwd.z * sideSign, 0, lockedFwd.x * sideSign).normalize();
  }

  function clearRecoils() {
    for (let i = 0; i < MAX_RECOILS; ++i) {
      recoils[i].used = false;
    }
  }

  function resetBeatState(nextMode = mode) {
    mode = nextMode;
    beat = nextMode === 'overview'
      ? 'overview_poised'
      : nextMode === 'launch'
        ? 'launch_deck'
        : nextMode === 'intercept'
          ? 'intercept_dual'
          : nextMode === 'follow'
            ? 'launch_boost'
            : 'inspect';
    beatHoldTime = 0;
    timeSinceLastCut = 99;
    cutCount = 0;
    chaseInit = false;
    impactContinuityReady = false;
    impactHoldTime = 0;
    preImpactCutDone = false;
    lastInterceptWhipped = false;
    activeInterceptIdx = 0;
    h2kHoldElapsed = 0;
    breakthroughActive = false;
    lastDualSep = 0;
    overviewDwellSec = 0;
    posVel.set(0, 0, 0);
    targetVel.set(0, 0, 0);
    smoothOffsetVel.set(0, 0, 0);
    smoothLeadVel.set(0, 0, 0);
    fovVel = 0;
  }

  function setBeat(nextBeat, isHardCut = false) {
    if (beat === nextBeat && !isHardCut) return;
    beat = nextBeat;
    beatHoldTime = 0;
    if (isHardCut) {
      timeSinceLastCut = 0;
      cutCount++;
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      fovVel = 0;
    }
  }

  function flushControlsMomentum() {
    if (!controls || typeof controls.update !== 'function') return;
    if ('enableDamping' in controls && controls.enableDamping) {
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
    }
  }

  function snapTo(pos, target, fovVal) {
    flushControlsMomentum();
    enforceClearance(pos, 3.5);
    basePos.copy(pos);
    baseTarget.copy(target);
    posVel.set(0, 0, 0);
    targetVel.set(0, 0, 0);
    camera.position.copy(basePos);
    controls.target.copy(baseTarget);
    camera.lookAt(baseTarget);
    if (Number.isFinite(fovVal)) {
      setCameraFovImmediate(fovVal);
    }
    needsSnap = false;
  }

  function evaluateRecoils(wallTime) {
    _recoilPos.set(0, 0, 0);
    _recoilTarget.set(0, 0, 0);
    if (isCaptureMode()) return 0;

    let activeCount = 0;
    for (let i = 0; i < MAX_RECOILS; ++i) {
      const r = recoils[i];
      if (!r.used) continue;
      const age = wallTime - r.triggerTime;
      if (age < 0) continue;
      if (age >= r.duration) {
        r.used = false;
        continue;
      }
      activeCount++;
      const u = age / Math.max(0.05, r.duration);
      // Fast physical acoustic shock compression + critically-damped optical recovery (zero wobble)
      const kick = u * 6.0 * Math.exp(1.0 - u * 6.0);
      const decay = Math.exp(-u * 2.8);
      const env = kick * decay * r.strength;

      const jx = (hash01(r.seed, 11) - 0.5) * 2.0;
      const jy = 0.55 + hash01(r.seed, 23) * 0.45;
      const jz = (hash01(r.seed, 37) - 0.5) * 2.0;

      const posAmp = r.kind === 'launch' ? 0.42 : r.kind === 'nuclear' ? 2.6 : 1.35;
      const lookAmp = r.kind === 'launch' ? 0.28 : r.kind === 'nuclear' ? 1.85 : 0.95;

      _recoilPos.x += (r.pushDir.x * 0.65 + jx * 0.35) * env * posAmp;
      _recoilPos.y += (r.pushDir.y * 0.45 + jy * 0.55) * env * posAmp;
      _recoilPos.z += (r.pushDir.z * 0.65 + jz * 0.35) * env * posAmp;

      _recoilTarget.x += jx * env * lookAmp;
      _recoilTarget.y += jy * env * lookAmp * 0.85;
      _recoilTarget.z += jz * env * lookAmp;
    }
    return activeCount;
  }

  function applyFilteredPose(goalPos, goalTarget, posOmega, targetOmega, dt, snap = false) {
    enforceClearance(goalPos, 3.5);
    if (snap || needsSnap || dt <= 0) {
      basePos.copy(goalPos);
      baseTarget.copy(goalTarget);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      needsSnap = false;
    } else {
      dampVec3Critical(basePos, posVel, goalPos, posOmega, dt);
      dampVec3Critical(baseTarget, targetVel, goalTarget, targetOmega, dt);
      enforceClearance(basePos, 3.5);
    }

    evaluateRecoils(lastWallTime);
    _finalPos.copy(basePos).add(_recoilPos);
    enforceClearance(_finalPos, 3.5);
    _finalTarget.copy(baseTarget).add(_recoilTarget);

    camera.position.copy(_finalPos);
    controls.target.copy(_finalTarget);
  }

  // --------------------------------------------------------------------------
  // Overview Frustum Fit + Ultra-Subtle Living Framing (Zero Pendulum Drift)
  // --------------------------------------------------------------------------
  function computeOverviewFit(start, target, trajectoryLinesGroup) {
    updateLockedBasis(start, target);
    const dx = target.x - start.x;
    const dz = target.z - start.z;
    const horiz = Math.max(120, Math.hypot(dx, dz));
    const fx = dx / horiz;
    const fz = dz / horiz;
    const sx = -fz;
    const sz = fx;

    const framePts = [
      new THREE.Vector3(start.x - fx * 75, Math.max(0, start.y), start.z - fz * 75),
      new THREE.Vector3(start.x, start.y + 28, start.z),
      new THREE.Vector3(target.x + fx * 85, Math.max(0, target.y), target.z + fz * 85),
      new THREE.Vector3(target.x, Math.max(0, target.y) + 32, target.z),
    ];
    let maxArcY = Math.max(start.y + 24, target.y + 24);
    if (trajectoryLinesGroup && trajectoryLinesGroup.children) {
      for (let c = 0; c < trajectoryLinesGroup.children.length; ++c) {
        const child = trajectoryLinesGroup.children[c];
        if (child.isLine && child.geometry && child.geometry.attributes.position) {
          const attr = child.geometry.attributes.position;
          const step = Math.max(1, Math.floor(attr.count / 18));
          for (let k = 0; k < attr.count; k += step) {
            const py = attr.getY(k);
            if (py > maxArcY) maxArcY = py;
            framePts.push(new THREE.Vector3(attr.getX(k), py, attr.getZ(k)));
          }
        }
      }
    }

    const arcRatio = maxArcY / horiz;
    const isLowArc = arcRatio < 0.07;
    const isHighArc = arcRatio >= 0.36;

    const sideWeight = isLowArc ? 0.64 : (isHighArc ? 0.86 : 0.78);
    const rearWeight = isLowArc ? 0.77 : (isHighArc ? 0.51 : 0.62);
    const elevWeight = isLowArc ? 0.23 : (isHighArc ? 0.24 : 0.27);
    _viewDir.set(
      sx * sideWeight - fx * rearWeight,
      elevWeight,
      sz * sideWeight - fz * rearWeight
    ).normalize();

    const alongBias = isLowArc ? 0.36 : (isHighArc ? 0.46 : 0.40);
    overviewAnchorTarget.set(
      start.x + dx * alongBias,
      Math.max(24, maxArcY * (isHighArc ? 0.44 : 0.38) + 12),
      start.z + dz * alongBias
    );

    _camFwd.copy(_viewDir).negate();
    _camRight.crossVectors(_camFwd, _up).normalize();
    _camUp.crossVectors(_camRight, _camFwd).normalize();

    const overviewFov = 44;
    const fovRad = overviewFov * DEG2RAD;
    const aspect = Math.max(0.42, camera.aspect || 1.6);
    const tanV = Math.tan(fovRad * 0.5);
    const tanH = tanV * aspect;

    const leftLim = 0.76;
    const rightLim = 0.82;
    const bottomLim = 0.46;
    const topLim = 0.72;

    let fitDist = Math.max(320, horiz * (isLowArc ? 0.46 : 0.58));
    for (let i = 0; i < framePts.length; ++i) {
      _rel.subVectors(framePts[i], overviewAnchorTarget);
      const u = _rel.dot(_camRight);
      const v = _rel.dot(_camUp);
      const w = _rel.dot(_camFwd);

      let reqD = 180 - w;
      if (u > 0) reqD = Math.max(reqD, u / (rightLim * tanH) - w);
      else if (u < 0) reqD = Math.max(reqD, -u / (leftLim * tanH) - w);
      if (v > 0) reqD = Math.max(reqD, v / (topLim * tanV) - w);
      else if (v < 0) reqD = Math.max(reqD, -v / (bottomLim * tanV) - w);
      if (reqD > fitDist) fitDist = reqD;
    }

    overviewAnchorPos.copy(overviewAnchorTarget).addScaledVector(_viewDir, fitDist);
    overviewAnchorPos.y = Math.max(isLowArc ? 115 : 140, overviewAnchorPos.y);
    enforceClearance(overviewAnchorPos, isLowArc ? 95 : 115);

    overviewOrbitSide.copy(_camRight);
    overviewOrbitFwd.copy(_camFwd);
    overviewAnchorReady = true;
    overviewDwellSec = 0;
  }

  function updateOverview(ctx, dt) {
    if (!overviewAnchorReady) return;
    setBeat('overview_poised', false);

    // Subtle unidirectional cinema slider creep (asymptotic tanh, ZERO sinusoidal pendulum rocking!)
    const canBreathe = !isCaptureMode() && !ctx.paused && !ctx.cleared;
    if (canBreathe) {
      overviewDwellSec += dt;
    }
    const creepU = Math.tanh(overviewDwellSec * 0.065); // smooth 0 -> 1 over ~18s, never reverses!
    const dist = overviewAnchorPos.distanceTo(overviewAnchorTarget);
    const lateralShift = dist * 0.038 * creepU;
    const elevShift = dist * 0.010 * creepU;

    _goalPos.copy(overviewAnchorPos)
      .addScaledVector(overviewOrbitSide, lateralShift);
    _goalPos.y += elevShift;
    _goalTarget.copy(overviewAnchorTarget);

    // Subtle living bias toward lead missile action without pulling frame off the tactical whole
    if (canBreathe && ctx.leadPos) {
      _vA.set(ctx.leadPos.x, ctx.leadPos.y, ctx.leadPos.z);
      _goalTarget.lerp(_vA, 0.045 * clamp(ctx.progress || 0, 0, 1));
    }

    const desiredFov = 44.0 - 0.55 * creepU;
    const omega = overviewTransitioning ? 4.6 : 5.2;
    updateFovSmooth(desiredFov, 4.5, dt, needsSnap);
    applyFilteredPose(_goalPos, _goalTarget, omega, omega, dt, needsSnap);

    if (overviewTransitioning && basePos.distanceTo(_goalPos) < 4.0) {
      overviewTransitioning = false;
    }
  }

  // --------------------------------------------------------------------------
  // Impact & Shockwave Pullback (Shared Beat 4 for Follow / Launch / Strike-Intercept)
  // --------------------------------------------------------------------------
  function ensureImpactContinuity(impPt, lead) {
    if (impactContinuityReady) return;
    impactAnchor.set(impPt.x, Math.max(0, impPt.y), impPt.z);

    // Derive horizontal direction from impact -> current camera, locked onto +lockedSide (no flip!)
    _vA.set(basePos.x - impactAnchor.x, 0, basePos.z - impactAnchor.z);
    const hLen = _vA.length();
    if (hLen > 12.0 && _vA.dot(lockedSide) > 0.15 * hLen) {
      impactBaseDir.copy(_vA).divideScalar(hLen);
    } else {
      // Fallback: heroic 3/4 oblique on lockedSide looking across target
      impactBaseDir.copy(lockedSide).multiplyScalar(0.86)
        .addScaledVector(lockedFwd, -0.51)
        .normalize();
    }
    impactContinuityReady = true;
    impactHoldTime = 0;
  }

  function evaluateBeat4Pullback(ctx, impPt, postImpactSec, dt) {
    ensureImpactContinuity(impPt, ctx.lead);
    impactHoldTime = Math.max(0, postImpactSec);

    const warhead = ctx.warhead;
    const tier = Math.max(1, ctx.nuclearTier || 1);
    const isNuclear = warhead === WarheadKind.Nuclear;
    const isFocused = warhead === WarheadKind.Focused;
    const isCluster = warhead === WarheadKind.Cluster;
    const heavyScale = ctx.type === Type.Oreshnik ? 1.28 : (ctx.type === Type.Shtorm ? 1.12 : 1.0);
    const tierScale = Math.cbrt(tier) * heavyScale;

    // Smooth unidirectional cinema crane & slow orbit arc over 0..5.5 s post-impact
    const uPull = smoothstep(0.0, isNuclear ? 4.5 : 5.4, impactHoldTime);
    const uArc = smoothstep(0.12, 5.8, impactHoldTime);

    let distStart;
    let distEnd;
    let camYStart;
    let camYEnd;
    let lookYStart;
    let lookYEnd;
    let fovStart;
    let fovEnd;
    let arcRad;

    if (isNuclear) {
      distStart = 290 * tierScale;
      distEnd = 740 * tierScale;
      camYStart = Math.max(22, impPt.y + 22);
      camYEnd = Math.max(58, impPt.y + 205 * tierScale);
      lookYStart = impPt.y + 58 * tierScale;
      lookYEnd = impPt.y + 188 * tierScale;
      fovStart = 41;
      fovEnd = 51;
      arcRad = 24 * DEG2RAD;
    } else if (isFocused) {
      distStart = 142;
      distEnd = 205;
      camYStart = Math.max(15, impPt.y + 15);
      camYEnd = Math.max(38, impPt.y + 54);
      lookYStart = impPt.y + 14;
      lookYEnd = impPt.y + 26;
      fovStart = 35;
      fovEnd = 42;
      arcRad = 20 * DEG2RAD;
    } else if (isCluster) {
      distStart = 205;
      distEnd = 335;
      camYStart = Math.max(24, impPt.y + 28);
      camYEnd = Math.max(72, impPt.y + 115);
      lookYStart = impPt.y + 14;
      lookYEnd = impPt.y + 34;
      fovStart = 38;
      fovEnd = 46;
      arcRad = 22 * DEG2RAD;
    } else {
      distStart = 165;
      distEnd = 290;
      camYStart = Math.max(16, impPt.y + 16);
      camYEnd = Math.max(48, impPt.y + 82);
      lookYStart = impPt.y + 14;
      lookYEnd = impPt.y + 52;
      fovStart = 36;
      fovEnd = 45;
      arcRad = 21 * DEG2RAD;
    }

    const dist = distStart + (distEnd - distStart) * uPull;
    const camY = camYStart + (camYEnd - camYStart) * uPull;
    const lookY = lookYStart + (lookYEnd - lookYStart) * uPull;
    const desiredFov = fovStart + (fovEnd - fovStart) * uPull;

    // Rotate impactBaseDir monotonically around Y by +arcRad * uArc (unidirectional smooth crane!)
    const ang = arcRad * uArc;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const dirX = impactBaseDir.x * ca - impactBaseDir.z * sa;
    const dirZ = impactBaseDir.x * sa + impactBaseDir.z * ca;

    _goalPos.set(
      impactAnchor.x + dirX * dist,
      camY,
      impactAnchor.z + dirZ * dist
    );
    _goalTarget.set(impactAnchor.x, lookY, impactAnchor.z);

    updateFovSmooth(desiredFov, 2.8, dt, false);
    applyFilteredPose(_goalPos, _goalTarget, 2.6, 3.8, dt, false);
  }

  // --------------------------------------------------------------------------
  // Launch Mode: Low Deck/Revetment Telephoto (34->44 deg) -> Ascending Track
  // --------------------------------------------------------------------------
  function updateLaunch(ctx, dt) {
    const airDef = ctx.airDef !== undefined ? Boolean(ctx.airDef) : isAirDefense(ctx.type);
    const lead = ctx.lead;
    const leadPos = ctx.leadPos;
    const leadFwd = ctx.leadFwd;
    const elapsed = ctx.elapsed || 0;
    const leadDelay = lead ? (lead.launchDelay || 0) : 0;
    const postLaunch = Math.max(0, elapsed - leadDelay);
    const isKalibr = ctx.type === Type.Kalibr;
    const kalibrLaunchDur = ctx.kalibrLaunchDur || 1.38;

    // Launch deck/revetment basis oriented along threat/target azimuth
    const target = ctx.target || { x: 0, y: 0, z: 3500 };
    const az = Math.atan2(target.x, target.z);
    const sinA = Math.sin(az);
    const cosA = Math.cos(az);
    // Starboard-bow quarter (golden-hour ~80deg cross-lit on Gorshkov bow & M903 radar+canisters!)
    const rightX = cosA;
    const rightZ = -sinA;
    const fwdX = sinA;
    const fwdZ = cosA;

    const deckCamX = airDef ? (rightX * 30.0 + fwdX * 16.5) : (rightX * 28.5 + fwdX * 21.5);
    const deckCamY = airDef ? 11.8 : 12.6;
    const deckCamZ = airDef ? (rightZ * 30.0 + fwdZ * 16.5) : (rightZ * 28.5 + fwdZ * 21.5);

    const deckLookX = airDef ? (rightX * 2.5 - fwdX * 1.2) : 0.0;
    const deckLookY = airDef ? 10.6 : 12.4;
    const deckLookZ = airDef ? (rightZ * 2.5 - fwdZ * 1.2) : 1.5;

    // If strike already impacted, transition smoothly into Beat 4 explosion reveal!
    if (!airDef && lead && lead.exploded && lead.impactPoint) {
      const postImp = Math.max(0, postLaunch - (lead.effectiveDur || 1));
      setBeat('launch_impact', false);
      evaluateBeat4Pullback(ctx, lead.impactPoint, postImp, dt);
      return;
    }

    // Phase L1 -> L2 smooth ascent lift-off timing (wait until Kalibr clears pivot + ignition!)
    const climbStartSec = isKalibr ? (kalibrLaunchDur + 0.55) : (airDef ? 1.15 : 1.35);
    const climbFullSec = climbStartSec + 2.8;
    const liftU = leadPos ? smoothstep(climbStartSec, climbFullSec, postLaunch) : 0;

    if (liftU < 0.28) {
      setBeat('launch_deck', false);
    } else {
      setBeat('launch_climb_track', false);
    }

    // L1 Deck/Revetment anchor + upward pitch rack
    _vA.set(deckCamX, deckCamY, deckCamZ);
    if (leadPos) {
      const rackU = smoothstep(0.0, isKalibr ? kalibrLaunchDur + 0.45 : 1.45, postLaunch);
      const leadDist = Math.hypot(leadPos.x - deckLookX, leadPos.y - deckLookY, leadPos.z - deckLookZ);
      const predLen = Math.min(26, leadDist * 0.08 + 5.5) * rackU;
      const fx = leadFwd ? leadFwd.x : 0;
      const fy = leadFwd ? leadFwd.y : 1;
      const fz = leadFwd ? leadFwd.z : 0;
      _vB.set(
        deckLookX + (leadPos.x + fx * predLen - deckLookX) * rackU,
        deckLookY + (leadPos.y + fy * predLen - deckLookY) * rackU,
        deckLookZ + (leadPos.z + fz * predLen - deckLookZ) * rackU
      );
    } else {
      _vB.set(deckLookX, deckLookY, deckLookZ);
    }

    // L2 Ascending Downrange Telephoto Tracking Station (follows climbing salvo instead of freezing at deck!)
    if (leadPos && liftU > 0.001) {
      const mLen = getMissileLength(ctx.type);
      const fx = leadFwd ? leadFwd.x : fwdX;
      const fy = leadFwd ? leadFwd.y : 0.35;
      const fz = leadFwd ? leadFwd.z : fwdZ;

      const standoff = Math.max(46, mLen * 4.4);
      const sideOff = standoff * 0.88;
      const aftOff = standoff * 0.92;
      const altBias = isKalibr || ctx.type === Type.Zircon
        ? Math.max(12, leadPos.y * 0.45 + 14)
        : Math.max(16, leadPos.y * 0.84 - 14);

      _vC.set(
        leadPos.x + rightX * sideOff - fwdX * aftOff,
        altBias,
        leadPos.z + rightZ * sideOff - fwdZ * aftOff
      );
      enforceClearance(_vC, 5.0);

      // Blend deck telephoto smoothly into ascending downrange track
      _goalPos.copy(_vA).lerp(_vC, liftU);

      // Predictive velocity lead on target during climb tracking
      const trackLead = mLen * (1.2 + 0.5 * liftU);
      _vD.set(
        leadPos.x + fx * trackLead,
        leadPos.y + fy * trackLead,
        leadPos.z + fz * trackLead
      );
      _goalTarget.copy(_vB).lerp(_vD, liftU);
    } else {
      _goalPos.copy(_vA);
      _goalTarget.copy(_vB);
    }

    // Telephoto lens 34 deg tight at ignition -> opens smoothly toward 44 deg as salvo ascends downrange
    const rackFov = 34.0 + 4.5 * smoothstep(0.0, climbStartSec, postLaunch);
    const climbFov = 38.5 + 5.5 * liftU;
    const desiredFov = rackFov + (climbFov - rackFov) * liftU;

    updateFovSmooth(desiredFov, 4.2, dt, needsSnap);
    applyFilteredPose(_goalPos, _goalTarget, 5.5 + 3.0 * liftU, 9.0, dt, needsSnap);
  }

  // --------------------------------------------------------------------------
  // Follow Mode: Full 4-Beat Strike Director (and Air-Defense Chase Fallback)
  // --------------------------------------------------------------------------
  function pickPreImpactCameraPos(impPt, warhead, tier, missileType = Type.Kinzhal) {
    const isNuclear = warhead === WarheadKind.Nuclear;
    const isFocused = warhead === WarheadKind.Focused;
    const isCluster = warhead === WarheadKind.Cluster;
    const heavyScale = missileType === Type.Oreshnik ? 1.24 : (missileType === Type.Shtorm ? 1.10 : 1.0);
    const tierScale = Math.cbrt(Math.max(1, tier || 1)) * heavyScale;

    const standOff = isNuclear
      ? 295 * tierScale
      : isFocused
        ? 145
        : isCluster
          ? 205
          : 185 * heavyScale;

    // Strictly on +lockedSide (same side as Beat 1 & Beat 2 -> ZERO 180-deg flip!)
    // Try candidate oblique angles strictly on +lockedSide if an island cliff blocks the first spot
    const candidates = [
      [0.88, -0.47],
      [0.95, -0.31],
      [0.78, -0.62],
      [0.92, 0.25],
    ];
    let bestPos = _vE;
    let bestClearScore = -1e9;
    for (let i = 0; i < candidates.length; ++i) {
      const sw = candidates[i][0];
      const fw = candidates[i][1];
      const cx = impPt.x + (lockedSide.x * sw + lockedFwd.x * fw) * standOff;
      const cz = impPt.z + (lockedSide.z * sw + lockedFwd.z * fw) * standOff;
      const floorH = sampleNeighborhoodFloor(cx, cz);
      const cy = Math.max(13.5, impPt.y + 13.5, floorH + 4.5);
      // Prefer lower dramatic sea-level angle (not perched atop a high cliff)
      const score = -Math.max(0, floorH - impPt.y - 10) * 3.0 - i * 2.0;
      if (score > bestClearScore) {
        bestClearScore = score;
        bestPos.set(cx, cy, cz);
      }
    }
    return bestPos;
  }

  function updateFollow(ctx, dt) {
    const lead = ctx.lead;
    const leadPos = ctx.leadPos;
    const leadFwd = ctx.leadFwd;
    if (!lead || !leadPos || !leadFwd) return;

    // Special case: user chooses Follow mode on Patriot / Pantsir air-defense
    if (ctx.airDef) {
      updateFollowAirDefense(ctx, dt);
      return;
    }

    const mAge = Math.max(0, (ctx.elapsed || 0) - (lead.launchDelay || 0));
    const effDur = Math.max(0.2, lead.effectiveDur || lead.dur || 3.0);
    const fullDur = Math.max(0.2, lead.dur || effDur);
    const remaining = effDur - mAge;
    const progress = clamp(mAge / effDur, 0, 1);
    const mach = ctx.mach || 0;
    const mLen = getMissileLength(ctx.type);
    const isOreshnik = ctx.type === Type.Oreshnik;
    const isKalibr = ctx.type === Type.Kalibr;
    const isSteepType = isOreshnik || ctx.type === Type.Kinzhal || ctx.type === Type.Shtorm;

    // --- Beat 4: Post-Impact & Shockwave Crane Pullback (0..6 s) ---
    if (lead.exploded || remaining <= 0) {
      const postImpact = Math.max(0, mAge - effDur);
      setBeat('impact_pullback', false); // Continuous from Beat 3 or Beat 1 (no jump cut on blast!)
      const impPt = lead.impactPoint || ctx.target || leadPos;
      evaluateBeat4Pullback(ctx, impPt, postImpact, dt);
      return;
    }

    // --- Beat 3: Pre-Impact Anticipation Cut (0.75 s before impact on steep strikes / reentry / Nuclear / FocusedJet) ---
    const impPt = lead.impactPoint || ctx.target || leadPos;
    const altAboveTarget = leadPos.y - impPt.y;
    const horizFwd = Math.hypot(leadFwd.x, leadFwd.z);
    const divePitchDeg = Math.atan2(leadFwd.y, Math.max(1e-4, horizFwd)) * (180 / Math.PI);
    const qualifiesSteep = isSteepType
      || divePitchDeg <= -16
      || altAboveTarget > 110
      || ctx.warhead === WarheadKind.Nuclear
      || ctx.warhead === WarheadKind.Focused;

    if (
      beat === 'pre_impact' ||
      (
        !preImpactCutDone &&
        qualifiesSteep &&
        remaining <= PRE_IMPACT_ANTICIPATION_SEC &&
        remaining > 0.03 &&
        timeSinceLastCut >= MIN_BEAT_HOLD_SEC &&
        mAge >= MIN_BEAT_HOLD_SEC
      )
    ) {
      const enteringCut = beat !== 'pre_impact';
      const baseCutPos = pickPreImpactCameraPos(impPt, ctx.warhead, ctx.nuclearTier, ctx.type);

      // Compute exact vertical angular span between target barge (lower third) & plunging hypersonic warhead (upper third).
      // If warhead is still high above target, step standoff cleanly back along the same +lockedSide ray
      // so BOTH barge AND blazing meteor fit mathematically inside [-0.62, +0.62] NDC with zero edge clipping!
      const rx = baseCutPos.x - impPt.x;
      const rz = baseCutPos.z - impPt.z;
      const baseMissileEl = Math.atan2(leadPos.y - baseCutPos.y, Math.max(40, Math.hypot(leadPos.x - baseCutPos.x, leadPos.z - baseCutPos.z)));
      const maxDesiredEl = 25.0 * DEG2RAD;
      const pullbackMult = baseMissileEl > maxDesiredEl
        ? clamp(Math.tan(baseMissileEl) / Math.tan(maxDesiredEl), 1.0, 1.55)
        : 1.0;

      const cutX = impPt.x + rx * pullbackMult;
      const cutZ = impPt.z + rz * pullbackMult;
      const cutFloor = sampleNeighborhoodFloor(cutX, cutZ);
      const cutY = Math.max(13.5, impPt.y + 13.5, cutFloor + 4.5);
      _goalPos.set(cutX, cutY, cutZ);

      const horizToImp = Math.max(40, Math.hypot(impPt.x - cutX, impPt.z - cutZ));
      const horizToMis = Math.max(40, Math.hypot(leadPos.x - cutX, leadPos.z - cutZ));
      const elTarget = Math.atan2((impPt.y + 4) - cutY, horizToImp);
      const elMissile = Math.atan2(leadPos.y - cutY, horizToMis);
      const elSpan = Math.max(0, elMissile - elTarget);

      // Breathe telephoto FOV (36..48 deg) cleanly so barge anchors lower third & meteor sits below top HUD!
      const reqFovDeg = (elSpan / 0.62) / DEG2RAD;
      const desiredFov = clamp(Math.max(36.0, reqFovDeg), 36.0, 48.0);
      const midEl = elTarget + elSpan * 0.48;

      const tiltU = clamp(remaining / PRE_IMPACT_ANTICIPATION_SEC, 0, 1);
      const horizTrackW = 0.20 + 0.30 * smoothstep(0.0, 1.0, tiltU);
      const aimX = impPt.x + (leadPos.x - impPt.x) * horizTrackW;
      const aimZ = impPt.z + (leadPos.z - impPt.z) * horizTrackW;
      const aimDistH = Math.max(40, Math.hypot(aimX - cutX, aimZ - cutZ));
      const aimY = Math.max(impPt.y + 10, cutY + Math.tan(midEl) * aimDistH);

      _goalTarget.set(aimX, aimY, aimZ);

      if (enteringCut) {
        preImpactCutDone = true;
        impactContinuityReady = false;
        setBeat('pre_impact', true); // Motivated hard cut!
        snapTo(_goalPos, _goalTarget, desiredFov);
        ensureImpactContinuity(impPt, lead);
      } else {
        updateFovSmooth(desiredFov, 4.5, dt, false);
        applyFilteredPose(_goalPos, _goalTarget, 4.5, 11.5, dt, false);
      }
      return;
    }

    // --- Beat 1 (Launch & Boost) & Beat 2 (Staging / Ballistic Apogee) ---
    // Smoothly transition Beat 1 -> Beat 2 with zero jump cut!
    const stageState = ctx.oreshnikStageState || null;
    const isStagingWindow = Boolean(
      isOreshnik && stageState && mAge >= stageState.tSep - 0.18 && mAge <= stageState.tSep + 2.35
    );
    const isApogeeWindow = Boolean(
      (isOreshnik && stageState && mAge >= stageState.tBurnout - 0.12) ||
      (ctx.type === Type.Shtorm && progress >= 0.42 && progress <= 0.84)
    );
    const isClusterOpen = Boolean(
      ctx.warhead === WarheadKind.Cluster &&
      lead.clusterSplitSec > 0 &&
      mAge >= lead.clusterSplitSec - 0.15
    );

    if (isStagingWindow || isApogeeWindow || isClusterOpen) {
      setBeat('staging_apogee', false);
    } else {
      setBeat('launch_boost', false);
    }

    // Smooth flight forward direction so micro-vibrations never jitter camera basis
    _vA.set(leadFwd.x, leadFwd.y, leadFwd.z);
    if (_vA.lengthSq() < 1e-6) _vA.copy(lockedFwd);
    else _vA.normalize();

    if (!chaseInit || needsSnap) {
      smoothAxisFwd.copy(_vA);
    } else {
      smoothAxisFwd.lerp(_vA, expAlpha(7.5, dt)).normalize();
    }

    // Canonical horizontal side strictly locked to +lockedSide (ZERO 180-deg flip!)
    // Blend gently with local flight path lateral only when well-aligned with lockedSide
    const hF = Math.hypot(smoothAxisFwd.x, smoothAxisFwd.z);
    if (hF > 0.25) {
      _vB.set(-smoothAxisFwd.z / hF, 0, smoothAxisFwd.x / hF);
      if (_vB.dot(lockedSide) > 0.35) {
        _vB.lerp(lockedSide, 0.35).normalize();
      } else {
        _vB.copy(lockedSide);
      }
    } else {
      _vB.copy(lockedSide);
    }

    // Unidirectional orbital angle across flight (zero sinusoidal sway!):
    // Launches slightly aft-3/4 showcasing tail flame & VLS clear, glides gracefully toward abeam-3/4
    // showcasing Mach diamonds / Kalibr unfolding wings / Stage-1 sep!
    const kalibrLaunchDur = ctx.kalibrLaunchDur || 1.38;
    let backMult = 2.55;
    let sideMult = 1.48;
    let upMult = 0.56;
    let leadMult = 1.28 + 0.55 * clamp(mach / 5.5, 0, 1);
    let desiredFov = 40.0 - 3.5 * clamp((mach - 1.5) / 5.5, 0, 1);

    if (isKalibr) {
      const wingShowcaseU = smoothstep(kalibrLaunchDur - 0.15, kalibrLaunchDur + 0.55, mAge)
        * (1.0 - 0.45 * smoothstep(kalibrLaunchDur + 1.8, kalibrLaunchDur + 4.5, mAge));
      // During cold-eject/pivot, stay close and dramatic; then glide side-3/4 to spotlight unfolding wings!
      backMult = 2.50 - 0.65 * wingShowcaseU;
      sideMult = 1.40 + 0.85 * wingShowcaseU;
      upMult = 0.52 + 0.18 * wingShowcaseU;
      leadMult = 1.15 + 0.42 * smoothstep(kalibrLaunchDur, kalibrLaunchDur + 1.2, mAge);
      desiredFov = 39.5 - 2.5 * wingShowcaseU;
    } else if (isOreshnik) {
      const sepBlend = stageState
        ? smoothstep(stageState.tSep - 0.18, stageState.tSep + 0.32, mAge)
          * (1.0 - 0.35 * smoothstep(stageState.tSep + 1.6, stageState.tSep + 2.6, mAge))
        : 0;
      const apogeeBlend = stageState
        ? smoothstep(stageState.tBurnout - 0.15, stageState.tBurnout + 0.65, mAge)
        : 0;
      const wideFactor = Math.max(sepBlend, apogeeBlend);

      // Vertical boost climb (Beat 1): generous broadside-3/4 offset so ENTIRE 20m body + blazing Mach diamonds show!
      // Stage-1 sep & Apogee (Beat 2): heroic broadside 3/4 profile (NOT rear tail-on!) framing BOTH tumbling booster & RV!
      const steepClimbU = smoothstep(0.45, 0.92, smoothAxisFwd.y);
      backMult = (1.85 - 0.65 * steepClimbU) * (1.0 - wideFactor) + (0.85 + 0.25 * apogeeBlend) * wideFactor;
      sideMult = (2.15 + 0.65 * steepClimbU) * (1.0 - wideFactor) + (2.85 + 0.45 * sepBlend) * wideFactor;
      upMult = (0.35 + 0.15 * steepClimbU) * (1.0 - wideFactor) + (0.48 + 0.22 * apogeeBlend) * wideFactor;
      leadMult = (0.32 + 0.48 * (1.0 - steepClimbU)) * (1.0 - wideFactor) + (0.55 + 0.25 * apogeeBlend) * wideFactor;
      desiredFov = 41.0 + 6.5 * wideFactor;
    } else if (ctx.type === Type.Shtorm) {
      const arcU = smoothstep(0.35, 0.65, progress);
      backMult = 2.45 - 0.85 * arcU;
      sideMult = 1.65 + 1.25 * arcU;
      upMult = 0.55 + 0.25 * arcU;
      desiredFov = 40.5 + 5.0 * arcU;
    } else {
      // Kinzhal / Zircon: sleek unidirectional 3/4 orbit showcasing glowing scramjet / Mach diamonds
      const orbitU = smoothstep(0.05, 0.85, progress);
      backMult = 2.55 - 0.55 * orbitU;
      sideMult = 1.48 + 0.72 * orbitU;
      upMult = 0.55 - 0.08 * orbitU;
    }

    if (isClusterOpen) {
      backMult += 1.6;
      sideMult += 2.6;
      upMult += 1.4;
      desiredFov = Math.max(desiredFov, 46.5);
    }

    if (ctx.mirvActiveCount > 1) {
      const mirvSpreadU = clamp((ctx.mirvSpreadM || 180) / 260, 0.45, 1.35);
      backMult += 1.45 * mirvSpreadU;
      sideMult += 2.75 * mirvSpreadU;
      upMult += 1.25 * mirvSpreadU;
      desiredFov = Math.max(desiredFov, 46.5 + 3.0 * mirvSpreadU);
    }

    // Desired offset relative to missile position
    let sideOffM = mLen * sideMult;
    const backOffM = mLen * backMult;
    // Keep crisp lateral & deck clearance while clearing Gorshkov frigate superstructure on launch
    const nearDeckU = 1.0 - smoothstep(14.0, 52.0, Math.hypot(leadPos.x, leadPos.z));
    if (nearDeckU > 0.01) {
      sideOffM = Math.max(sideOffM, 26.0 * nearDeckU + sideOffM * (1.0 - nearDeckU));
    }
    // Avoid dipping far under the tail during steep vertical climb so blazing rocket plume stays centered in frame!
    const vertDipFactor = 0.42 * (1.0 - 0.72 * smoothstep(0.45, 0.92, smoothAxisFwd.y));
    _vC.set(
      -smoothAxisFwd.x * backOffM + _vB.x * sideOffM,
      -smoothAxisFwd.y * (backOffM * vertDipFactor) + mLen * upMult,
      -smoothAxisFwd.z * backOffM + _vB.z * sideOffM
    );

    // Predictive velocity lead ahead of nose (rule-of-thirds framing, never dead-center lock!)
    // Ease upward Y-lead during near-vertical boost so nozzle & Mach diamonds remain cleanly visible!
    const vertLeadScale = 1.0 - 0.65 * smoothstep(0.55, 0.95, smoothAxisFwd.y);
    _vD.set(
      smoothAxisFwd.x * (mLen * leadMult),
      smoothAxisFwd.y * (mLen * leadMult * vertLeadScale),
      smoothAxisFwd.z * (mLen * leadMult)
    );

    // During Oreshnik Stage-1 separation, center frame cleanly between tumbling spent booster
    // and climbing Stage-2 RV so BOTH vehicles + staging puff read unmistakably in broadside 3/4!
    if (isStagingWindow && lead.stage1Body && !lead.stage1Body.splashed) {
      const b1 = lead.stage1Body.pos;
      const dx1 = b1.x - leadPos.x;
      const dy1 = b1.y - leadPos.y;
      const dz1 = b1.z - leadPos.z;
      const d1 = Math.hypot(dx1, dy1, dz1);
      if (d1 > 1.0 && d1 < 420.0) {
        const pull = Math.min(58.0, d1 * 0.46);
        _vD.x = _vD.x * 0.30 + (dx1 / d1) * pull;
        _vD.y = _vD.y * 0.30 + (dy1 / d1) * pull;
        _vD.z = _vD.z * 0.30 + (dz1 / d1) * pull;
        // Pull camera slightly further laterally to guarantee both booster & Stage-2 fit with generous margin
        const extraSide = clamp(d1 * 0.45, 0, 72);
        _vC.addScaledVector(_vB, extraSide);
      }
    }

    // Critically-damped springs on RELATIVE chase offset & predictive lead (ZERO Mach-9 velocity lag!)
    // Because world position tracks leadPos directly while relative offset & look-lead glide through
    // critically-damped 2nd-order springs, high-G Mach 9 missiles NEVER drift out of rule-of-thirds!
    if (!chaseInit || needsSnap) {
      smoothOffset.copy(_vC);
      smoothLead.copy(_vD);
      smoothOffsetVel.set(0, 0, 0);
      smoothLeadVel.set(0, 0, 0);
      chaseInit = true;
    } else {
      dampVec3Critical(smoothOffset, smoothOffsetVel, _vC, 5.5, dt);
      dampVec3Critical(smoothLead, smoothLeadVel, _vD, 7.2, dt);
    }

    _goalPos.set(leadPos.x, leadPos.y, leadPos.z).add(smoothOffset);
    if (nearDeckU > 0.05) {
      const minDeckY = 11.5 * nearDeckU + 4.5 * (1.0 - nearDeckU);
      if (_goalPos.y < minDeckY) _goalPos.y = minDeckY;
    }
    _goalTarget.set(leadPos.x, leadPos.y, leadPos.z).add(smoothLead);

    updateFovSmooth(desiredFov, 4.2, dt, needsSnap);
    // Apply exact relative-damped pose directly (snap=true avoids world-space velocity lag while
    // keeping smoothOffset / smoothLead 100% C1 critically-damped + live causal acoustic recoil!)
    applyFilteredPose(_goalPos, _goalTarget, 14.0, 18.0, dt, true);
  }

  function updateFollowAirDefense(ctx, dt) {
    const lead = ctx.lead;
    const elapsed = ctx.elapsed || 0;
    const samAlive = Boolean(ctx.samAlive);
    const threatAlive = Boolean(ctx.threatAlive);
    const samPos = ctx.samPos;
    const samFwd = ctx.samFwd;
    const threatPos = ctx.threatPos;
    const threatFwd = ctx.threatFwd;

    // Breakthrough: Patriot exploded/missed, whip onto surviving Kinzhal!
    if (!lead.intercepted && lead.exploded && threatAlive && threatPos && threatFwd) {
      breakthroughActive = true;
      setBeat('follow_breakthrough', false);
      const mLen = getMissileLength(lead.threatType || Type.Kinzhal);
      _goalPos.set(
        threatPos.x - threatFwd.x * mLen * 3.1 + lockedSide.x * mLen * 1.9,
        Math.max(8.0, threatPos.y - threatFwd.y * mLen * 1.3 + mLen * 0.8),
        threatPos.z - threatFwd.z * mLen * 3.1 + lockedSide.z * mLen * 1.9
      );
      _goalTarget.set(
        threatPos.x + threatFwd.x * mLen * 1.4,
        threatPos.y + threatFwd.y * mLen * 1.4,
        threatPos.z + threatFwd.z * mLen * 1.4
      );
      updateFovSmooth(38.0, 5.0, dt, needsSnap);
      applyFilteredPose(_goalPos, _goalTarget, 9.0, 13.0, dt, needsSnap);
      return;
    }

    // Surviving Kinzhal impacted coast
    if (!lead.intercepted && lead.threatImpacted) {
      const postImp = Math.max(0, elapsed - (lead.threatDur || elapsed));
      setBeat('impact_pullback', false);
      const bImp = lead.breakthroughImpactPos || { x: 0, y: lead.padTopY || 6.2, z: 0 };
      evaluateBeat4Pullback(ctx, bImp, postImp, dt);
      return;
    }

    // H2K midair kill aerial pullback
    if (lead.intercepted && lead.exploded && lead.samEndPt) {
      const postKill = Math.max(0, elapsed - (lead.samEndTime || elapsed));
      setBeat('h2k_pullback', false);
      updateH2KPullback(lead, postKill, dt);
      return;
    }

    // Active Patriot chase with subtle look-bias toward incoming threat as distance shrinks
    if (samAlive && samPos && samFwd) {
      setBeat('launch_boost', false);
      const mLen = getMissileLength(ctx.type);
      _goalPos.set(
        samPos.x - samFwd.x * mLen * 3.0 + lockedSide.x * mLen * 1.75,
        Math.max(8.5, samPos.y - samFwd.y * mLen * 1.1 + mLen * 0.72),
        samPos.z - samFwd.z * mLen * 3.0 + lockedSide.z * mLen * 1.75
      );
      _goalTarget.set(
        samPos.x + samFwd.x * mLen * 1.45,
        samPos.y + samFwd.y * mLen * 1.45,
        samPos.z + samFwd.z * mLen * 1.45
      );
      if (threatAlive && threatPos) {
        const sep = Math.hypot(threatPos.x - samPos.x, threatPos.y - samPos.y, threatPos.z - samPos.z);
        const pull = smoothstep(1400, 120, sep) * 0.45;
        _goalTarget.lerp(_vE.set(threatPos.x, threatPos.y, threatPos.z), pull);
      }
      updateFovSmooth(38.0, 4.5, dt, needsSnap);
      applyFilteredPose(_goalPos, _goalTarget, 11.0, 15.0, dt, needsSnap);
      return;
    }

    // Pre-launch waiting on M903 battery
    setBeat('launch_deck', false);
    const padY = lead.padTopY || 6.2;
    _goalPos.set(lockedSide.x * 36 - lockedFwd.x * 18, padY + 8.5, lockedSide.z * 36 - lockedFwd.z * 18);
    _goalTarget.set(lockedFwd.x * 12, padY + 6.5, lockedFwd.z * 12);
    updateFovSmooth(36.0, 4.0, dt, needsSnap);
    applyFilteredPose(_goalPos, _goalTarget, 6.0, 8.0, dt, needsSnap);
  }

  // --------------------------------------------------------------------------
  // Intercept Mode: Live Dual-Subject Dogfight Director + H2K & Breakthrough
  // --------------------------------------------------------------------------
  function updateH2KPullback(lead, postKillSec, dt) {
    const hitPt = lead.samEndPt || { x: 0, y: 120, z: 1200 };
    const u = smoothstep(0.0, 4.2, postKillSec);
    const ang = 20 * DEG2RAD * u;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    // Base oblique direction on +lockedSide
    const bx = lockedSide.x * 0.85 - lockedFwd.x * 0.52;
    const bz = lockedSide.z * 0.85 - lockedFwd.z * 0.52;
    const rx = bx * ca - bz * sa;
    const rz = bx * sa + bz * ca;

    const dist = 115 + 95 * u;
    const debV = lead.debrisVelocity || { x: 0, y: 0, z: 0 };
    const debBias = Math.min(42, postKillSec * 14);
    const dMag = Math.hypot(debV.x, debV.y, debV.z);
    const dx = dMag > 1 ? (debV.x / dMag) * debBias : 0;
    const dy = dMag > 1 ? (debV.y / dMag) * debBias * 0.5 : 0;
    const dz = dMag > 1 ? (debV.z / dMag) * debBias : 0;

    _goalTarget.set(hitPt.x + dx, Math.max(16, hitPt.y + dy), hitPt.z + dz);
    _goalPos.set(
      _goalTarget.x + rx * dist,
      Math.max(24, hitPt.y + 24 + 34 * u),
      _goalTarget.z + rz * dist
    );

    const desiredFov = 35.0 + 7.5 * u;
    updateFovSmooth(desiredFov, 3.2, dt, needsSnap);
    applyFilteredPose(_goalPos, _goalTarget, 3.8, 5.2, dt, needsSnap);
  }

  function updateIntercept(ctx, dt) {
    const lead = ctx.lead;
    if (!lead) return;

    // Non-Air-Defense (Strike mode on Intercept button): Low-angle dramatic target-barge telephoto!
    if (!ctx.airDef) {
      const imp = lead.impactPoint || ctx.target || { x: 0, y: 0, z: 3500 };
      const mAge = Math.max(0, (ctx.elapsed || 0) - (lead.launchDelay || 0));
      const effDur = Math.max(0.2, lead.effectiveDur || lead.dur || 3.0);

      if (lead.exploded || mAge >= effDur) {
        setBeat('impact_pullback', false);
        evaluateBeat4Pullback(ctx, imp, Math.max(0, mAge - effDur), dt);
        return;
      }

      setBeat('target_telephoto', false);
      const cur = ctx.leadPos || imp;
      const distToImp = Math.hypot(cur.x - imp.x, cur.y - imp.y, cur.z - imp.z);
      const approachU = smoothstep(2600, 120, distToImp);

      const station = pickPreImpactCameraPos(imp, ctx.warhead, ctx.nuclearTier, ctx.type);
      _goalPos.copy(station);
      const trackWeight = 0.22 + 0.45 * approachU;
      _goalTarget.set(
        imp.x + (cur.x - imp.x) * trackWeight,
        Math.max(14, imp.y + 14) + (Math.min(cur.y, imp.y + 650) - Math.max(14, imp.y + 14)) * trackWeight,
        imp.z + (cur.z - imp.z) * trackWeight
      );

      const desiredFov = 42.0 - 6.5 * approachU;
      updateFovSmooth(desiredFov, 4.0, dt, needsSnap);
      applyFilteredPose(_goalPos, _goalTarget, 5.5, 9.5, dt, needsSnap);
      return;
    }

    // --- Air-Defense Live Dogfight Director (Patriot / Pantsir vs Evading Kinzhal) ---
    const elapsed = ctx.elapsed || 0;
    const subjects = Array.isArray(ctx.airDefSubjects) && ctx.airDefSubjects.length > 0
      ? ctx.airDefSubjects
      : [{
        missile: lead,
        samPos: ctx.samPos,
        threatPos: ctx.threatPos,
        threatFwd: ctx.threatFwd,
        samAlive: Boolean(ctx.samAlive),
        threatAlive: Boolean(ctx.threatAlive),
      }];

    if (activeInterceptIdx >= subjects.length) activeInterceptIdx = 0;
    let focus = subjects[activeInterceptIdx];
    let focusMissile = focus.missile || lead;

    // Smart salvo handoff: after savoring a lead H2K kill (>= 1.65s), if another Kinzhal broke through
    // Patriot's envelope and is racing toward the coast, whip smoothly to track the breakthrough!
    if (focusMissile.intercepted && focusMissile.exploded) {
      h2kHoldElapsed = Math.max(0, elapsed - (focusMissile.samEndTime || elapsed));
      if (h2kHoldElapsed >= 1.65 && subjects.length > 1) {
        for (let si = 0; si < subjects.length; ++si) {
          const cand = subjects[si];
          const cm = cand.missile;
          if (cm && !cm.intercepted && (cand.threatAlive || (cm.threatImpacted && elapsed - (cm.threatDur || elapsed) < 3.5))) {
            activeInterceptIdx = si;
            focus = cand;
            focusMissile = cm;
            lastInterceptWhipped = false;
            break;
          }
        }
      }
    }

    const samPos = focus.samPos;
    const threatPos = focus.threatPos;
    const threatFwd = focus.threatFwd;
    const samAlive = Boolean(focus.samAlive);
    const threatAlive = Boolean(focus.threatAlive);

    // Detect geometric envelope breakthrough: surviving Kinzhal slipped past Patriot toward coast OR Patriot self-destructed!
    let envelopeBreached = Boolean(!focusMissile.intercepted && focusMissile.exploded);
    if (!envelopeBreached && !focusMissile.intercepted && samAlive && threatAlive && samPos && threatPos) {
      const rSam = Math.hypot(samPos.x, samPos.z);
      const rThreat = Math.hypot(threatPos.x, threatPos.z);
      if (rThreat < rSam - 45.0) {
        envelopeBreached = true;
      }
    }

    // Phase I-Breakthrough: Patriot missed / overshot -> smoothly whip to track surviving Kinzhal!
    if (envelopeBreached || (!focusMissile.intercepted && focusMissile.threatImpacted)) {
      breakthroughActive = true;
      const coastTarget = focusMissile.breakthroughImpactPos || { x: 0, y: focusMissile.padTopY || 6.2, z: 0 };
      if (threatAlive && threatPos && threatFwd) {
        setBeat('intercept_breakthrough', false);
        const distToCoast = Math.hypot(threatPos.x - coastTarget.x, threatPos.y - coastTarget.y, threatPos.z - coastTarget.z);
        const remCoast = Math.max(0, (focusMissile.threatDur || elapsed) - elapsed);

        // If approaching final 0.9 s before coastal impact, frame coastal battery + plunging Kinzhal together!
        const finalU = smoothstep(0.95, 0.12, remCoast);
        const mLen = getMissileLength(focusMissile.threatType || Type.Kinzhal);

        // Chase-telephoto on +lockedSide whipping smoothly from the Patriot overshoot onto surviving Kinzhal
        const chaseX = threatPos.x - threatFwd.x * (mLen * 4.2) + lockedSide.x * (mLen * 3.4);
        const chaseY = Math.max(14, threatPos.y - threatFwd.y * (mLen * 1.4) + mLen * 1.1);
        const chaseZ = threatPos.z - threatFwd.z * (mLen * 4.2) + lockedSide.z * (mLen * 3.4);

        const coastCamX = coastTarget.x + lockedSide.x * 145 + lockedFwd.x * 85;
        const coastCamY = Math.max(22, coastTarget.y + 18);
        const coastCamZ = coastTarget.z + lockedSide.z * 145 + lockedFwd.z * 85;

        _goalPos.set(
          chaseX + (coastCamX - chaseX) * finalU,
          chaseY + (coastCamY - chaseY) * finalU,
          chaseZ + (coastCamZ - chaseZ) * finalU
        );

        const lookBias = 0.25 + 0.55 * (1.0 - finalU);
        _goalTarget.set(
          coastTarget.x + (threatPos.x + threatFwd.x * 18 - coastTarget.x) * lookBias,
          Math.max(12, coastTarget.y + 10) + (threatPos.y - (coastTarget.y + 10)) * lookBias,
          coastTarget.z + (threatPos.z + threatFwd.z * 18 - coastTarget.z) * lookBias
        );

        lastDualSep = distToCoast;
        const whipOmega = lastInterceptWhipped ? 7.0 : 9.2;
        lastInterceptWhipped = true;
        const desiredFov = 36.0 + 4.5 * finalU;
        updateFovSmooth(desiredFov, 4.8, dt, false);
        applyFilteredPose(_goalPos, _goalTarget, whipOmega, 11.5, dt, false);
        return;
      }

      // Surviving Kinzhal impacted coast -> Beat 4 coastal explosion pullback!
      const postCoast = Math.max(0, elapsed - (focusMissile.threatDur || elapsed));
      setBeat('impact_pullback', false);
      evaluateBeat4Pullback(ctx, coastTarget, postCoast, dt);
      return;
    }

    // Phase I-Kill: Dramatic H2K midair fireball & momentum debris cone!
    if (focusMissile.intercepted && focusMissile.exploded) {
      setBeat('intercept_h2k', false);
      lastDualSep = 0;
      const postKill = Math.max(0, elapsed - (focusMissile.samEndTime || elapsed));
      updateH2KPullback(focusMissile, postKill, dt);
      return;
    }

    // Phase I-Dual: Live Dual-Subject Telephoto Solver keeping BOTH evading Kinzhal & curving Patriot inside frame!
    setBeat('intercept_dual', false);
    const subjA = (samAlive && samPos)
      ? _vA.set(samPos.x, samPos.y, samPos.z)
      : _vA.set(
        focusMissile.canisterOrigin ? focusMissile.canisterOrigin.x : 0,
        focusMissile.canisterOrigin ? focusMissile.canisterOrigin.y : (focusMissile.padTopY || 6.2) + 4,
        focusMissile.canisterOrigin ? focusMissile.canisterOrigin.z : 0
      );
    const subjB = threatPos
      ? _vB.set(threatPos.x, threatPos.y, threatPos.z)
      : _vB.set(ctx.target.x, Math.max(40, ctx.target.y + 40), ctx.target.z);

    const sep = subjA.distanceTo(subjB);
    lastDualSep = sep;

    // Adaptive FOV 50 deg (3.5 km wide dual-track) -> 34 deg (tight H2K kill convergence!)
    const sepU = smoothstep(140, 3400, sep);
    const desiredFov = 34.0 + 16.0 * sepU;

    // Midpoint weighted slightly toward faster-moving combat center
    _goalTarget.copy(subjA).lerp(subjB, 0.50);
    _goalTarget.y = Math.max(18, _goalTarget.y);

    // 3/4 oblique broadside strictly on +lockedSide (never crosses dogfight axis!)
    const alongWeight = -0.34 - 0.14 * (1.0 - sepU);
    const elevWeight = 0.22 + 0.08 * sepU;
    _viewDir.copy(lockedSide).multiplyScalar(0.88)
      .addScaledVector(lockedFwd, alongWeight);
    _viewDir.y = elevWeight;
    _viewDir.normalize();

    _camFwd.copy(_viewDir).negate();
    _camRight.crossVectors(_camFwd, _up).normalize();
    _camUp.crossVectors(_camRight, _camFwd).normalize();

    const fovRad = desiredFov * DEG2RAD;
    const aspect = Math.max(0.45, camera.aspect || 1.6);
    const tanV = Math.tan(fovRad * 0.5);
    const tanH = tanV * aspect;

    // Exact perspective frustum fit for BOTH subjects + generous maneuver/contrail padding
    const padM = clamp(sep * 0.085 + 28, 30, 200);
    const hLim = 0.74;
    const vLim = 0.62;

    let fitDist = Math.max(105, sep * 0.42 + 85);
    for (let s = 0; s < 2; ++s) {
      const pt = s === 0 ? subjA : subjB;
      _rel.subVectors(pt, _goalTarget);
      const u = Math.abs(_rel.dot(_camRight)) + padM;
      const v = Math.abs(_rel.dot(_camUp)) + padM * 0.65;
      const w = _rel.dot(_camFwd);
      const reqH = u / (hLim * tanH) - w;
      const reqV = v / (vLim * tanV) - w;
      if (reqH > fitDist) fitDist = reqH;
      if (reqV > fitDist) fitDist = reqV;
    }
    fitDist = clamp(fitDist, 105, 3900);

    _goalPos.copy(_goalTarget).addScaledVector(_viewDir, fitDist);
    _goalPos.y = Math.max(24, _goalPos.y);

    updateFovSmooth(desiredFov, 4.2, dt, needsSnap);
    applyFilteredPose(_goalPos, _goalTarget, 5.2, 7.8, dt, needsSnap);
  }

  // --------------------------------------------------------------------------
  // Public Director API
  // --------------------------------------------------------------------------
  return {
    /**
     * Instantly yield 100% manual control to user (mouse drag, wheel zoom, WASD/Q/E).
     * Zero rubber-band snap-back until user switches mode, presses 0/Home, or launches fresh.
     */
    markUserOverride() {
      userOverride = true;
      overviewTransitioning = false;
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      fovVel = 0;
    },

    isUserOverride() {
      return userOverride;
    },

    /**
     * Re-engage auto-camera direction cleanly (0/Home, camera mode switch, fresh launch).
     */
    engage({ snap = true, resetBeats = true, nextMode = mode } = {}) {
      userOverride = false;
      if (resetBeats) {
        resetBeatState(nextMode);
      } else {
        mode = nextMode;
      }
      if (snap) {
        needsSnap = true;
      }
    },

    /**
     * Sync internal spring state after external imperative camera positioning (e.g. setCamera).
     */
    syncExternalPose() {
      basePos.copy(camera.position);
      baseTarget.copy(controls.target);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      currentFov = camera.fov;
      fovVel = 0;
      overviewTransitioning = false;
    },

    /**
     * Enforce strict water/island clearance after OrbitControls.update() during manual orbit
     * (allows wide maxPolarAngle for upward sky/missile viewing while never dipping underwater!).
     */
    enforceManualClearance(minWaterY = 3.5) {
      if (mode === 'inspect') return;
      const beforeY = camera.position.y;
      enforceClearance(camera.position, minWaterY);
      if (camera.position.y > beforeY + 1e-4) {
        camera.lookAt(controls.target);
      }
    },

    /**
     * Configure camera mode + initial framing when switching modes, types, or ranges.
     */
    configureMode(nextMode, {
      start,
      target,
      trajectoryLinesGroup,
      lead = null,
      airDef = false,
      forceSnap = false,
      preserveOverride = false,
    } = {}) {
      const prevMode = mode;
      mode = nextMode;
      updateLockedBasis(start, target);

      if (!preserveOverride) {
        userOverride = false;
      }
      resetBeatState(nextMode);
      clearRecoils();

      if (nextMode === 'inspect') {
        return;
      }

      if (nextMode === 'overview') {
        computeOverviewFit(start || { x: 0, y: 8.4, z: 0 }, target || { x: 0, y: 0, z: 3500 }, trajectoryLinesGroup);
        const shouldSnap = forceSnap || !hasOverviewFramedOnce || prevMode === 'inspect' || isCaptureMode();
        hasOverviewFramedOnce = true;
        if (!userOverride) {
          if (shouldSnap) {
            overviewTransitioning = false;
            snapTo(overviewAnchorPos, overviewAnchorTarget, 44);
          } else {
            // Smooth living framing transition on type switch!
            basePos.copy(camera.position);
            baseTarget.copy(controls.target);
            currentFov = camera.fov;
            overviewTransitioning = true;
            needsSnap = false;
          }
        }
        return;
      }

      if (nextMode === 'launch') {
        needsSnap = true;
        if (!userOverride) {
          const az = Math.atan2((target ? target.x : 0), (target ? target.z : 3500));
          const rightX = Math.cos(az);
          const rightZ = -Math.sin(az);
          const fwdX = Math.sin(az);
          const fwdZ = Math.cos(az);
          if (airDef) {
            _goalTarget.set(rightX * 2.5 - fwdX * 1.2, 10.6, rightZ * 2.5 - fwdZ * 1.2);
            _goalPos.set(rightX * 30.0 + fwdX * 16.5, 11.8, rightZ * 30.0 + fwdZ * 16.5);
          } else {
            _goalTarget.set(0, 12.4, 1.5);
            _goalPos.set(rightX * 28.5 + fwdX * 21.5, 12.6, rightZ * 28.5 + fwdZ * 21.5);
          }
          snapTo(_goalPos, _goalTarget, 34);
        }
        return;
      }

      if (nextMode === 'intercept') {
        needsSnap = true;
        if (!userOverride) {
          if (lead && lead.airDef && lead.threatStart) {
            const pad = lead.canisterOrigin || { x: 0, y: 10, z: 0 };
            const th = lead.threatStart;
            const sep = Math.hypot(th.x - pad.x, th.y - pad.y, th.z - pad.z);
            const midX = (pad.x + th.x) * 0.5;
            const midY = Math.max(24, (pad.y + th.y) * 0.5);
            const midZ = (pad.z + th.z) * 0.5;
            const dist = clamp(sep * 0.62, 240, 3400);
            _goalTarget.set(midX, midY, midZ);
            _goalPos.set(
              midX + lockedSide.x * dist * 0.88 - lockedFwd.x * dist * 0.34,
              Math.max(40, midY + dist * 0.24),
              midZ + lockedSide.z * dist * 0.88 - lockedFwd.z * dist * 0.34
            );
            snapTo(_goalPos, _goalTarget, 48);
          } else {
            const imp = (lead && lead.impactPoint) || target || { x: 0, y: 0, z: 3500 };
            const st = pickPreImpactCameraPos(imp, WarheadKind.Conventional, 1);
            _goalTarget.set(imp.x, Math.max(14, imp.y + 16), imp.z);
            snapTo(st, _goalTarget, 38);
          }
        }
        return;
      }

      if (nextMode === 'follow') {
        needsSnap = true;
        if (!userOverride) {
          setCameraFovImmediate(40);
        }
      }
    },

    /**
     * Reset beat tracking on seamless auto-loop restart (respects userOverride!).
     */
    onLoopRestart() {
      clearRecoils();
      if (userOverride) return;
      resetBeatState(mode);
      needsSnap = true;
    },

    /**
     * Queue causal speed-of-sound acoustic shockwave recoil (t_arrive = dist / 343 m/s).
     */
    notifyAcousticEvent({
      origin,
      strength = 0.8,
      durationSec = 0.28,
      kind = 'impact',
      wallTime = lastWallTime,
      immediate = false,
    } = {}) {
      if (isCaptureMode()) return;
      const s = clamp(strength, 0, 2.2);
      if (s <= 0.01) return;

      // Pick free slot or overwrite oldest
      let slot = recoils[0];
      let oldestT = Infinity;
      for (let i = 0; i < MAX_RECOILS; ++i) {
        if (!recoils[i].used) {
          slot = recoils[i];
          break;
        }
        if (recoils[i].triggerTime < oldestT) {
          oldestT = recoils[i].triggerTime;
          slot = recoils[i];
        }
      }

      const ox = origin ? origin.x : baseTarget.x;
      const oy = origin ? origin.y : baseTarget.y;
      const oz = origin ? origin.z : baseTarget.z;
      const dist = Math.hypot(camera.position.x - ox, camera.position.y - oy, camera.position.z - oz);

      // Exact physical speed-of-sound acoustic travel delay (dist / 343 m/s)
      const acousticDelay = immediate ? 0.0 : clamp(dist / SPEED_OF_SOUND_MPS, 0.02, 2.8);
      // Distance attenuation (closer camera feels sharper punch, distant camera feels softer low thump)
      const atten = kind === 'nuclear'
        ? clamp(420 / Math.max(120, dist), 0.35, 1.35)
        : clamp(180 / Math.max(35, dist), 0.22, 1.25);

      slot.used = true;
      slot.origin.set(ox, oy, oz);
      slot.pushDir.subVectors(camera.position, slot.origin);
      if (slot.pushDir.lengthSq() > 1e-4) slot.pushDir.normalize();
      else slot.pushDir.set(0.2, 0.9, -0.3).normalize();
      slot.triggerTime = wallTime + acousticDelay;
      slot.duration = clamp(durationSec, 0.12, 0.72);
      slot.strength = s * atten;
      slot.kind = kind;
      slot.seed = ((recoilSeq++) * 0x9e3779b9) >>> 0;
    },

    /**
     * Per-frame director update. Completely hands-off when userOverride === true or mode === 'inspect'.
     */
    update(ctx, rawDt) {
      const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0, 0.05);
      lastWallTime = Number.isFinite(ctx.wallTime) ? ctx.wallTime : (lastWallTime + dt);

      if (ctx.camMode && ctx.camMode !== mode) {
        mode = ctx.camMode;
      }
      if (mode === 'inspect' || userOverride) {
        return;
      }

      if (ctx.start && ctx.target) {
        updateLockedBasis(ctx.start, ctx.target);
      }

      const beatDt = ctx.paused ? 0 : (Number.isFinite(ctx.simDt) ? Math.max(0, ctx.simDt) : dt);
      beatHoldTime += beatDt;
      timeSinceLastCut += beatDt;

      if (mode === 'overview') {
        updateOverview(ctx, dt);
      } else if (mode === 'launch') {
        updateLaunch(ctx, dt);
      } else if (mode === 'follow') {
        updateFollow(ctx, dt);
      } else if (mode === 'intercept') {
        updateIntercept(ctx, dt);
      }
    },

    getDebugState() {
      let pending = 0;
      let active = 0;
      for (let i = 0; i < MAX_RECOILS; ++i) {
        const r = recoils[i];
        if (!r.used) continue;
        const age = lastWallTime - r.triggerTime;
        if (age < 0) pending++;
        else if (age < r.duration) active++;
      }
      return {
        mode,
        beat,
        beatHoldTime: Number(beatHoldTime.toFixed(3)),
        timeSinceLastCut: Number(timeSinceLastCut.toFixed(3)),
        cutCount,
        userOverride,
        fov: Number(camera.fov.toFixed(2)),
        camPos: {
          x: Number(camera.position.x.toFixed(2)),
          y: Number(camera.position.y.toFixed(2)),
          z: Number(camera.position.z.toFixed(2)),
        },
        target: {
          x: Number(controls.target.x.toFixed(2)),
          y: Number(controls.target.y.toFixed(2)),
          z: Number(controls.target.z.toFixed(2)),
        },
        floorClearance: Number(lastFloorClearance.toFixed(2)),
        pendingRecoils: pending,
        activeRecoils: active,
        dualSubjectSep: Number(lastDualSep.toFixed(2)),
        breakthroughActive,
        sideSign,
      };
    },
  };
}
