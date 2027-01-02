// Pure leaf cross-repo runtime bridge exporting Apogee's real 3D machined airframes,
// C++20-parity missile trajectory math, volumetric Mach-diamond exhaust + HDR rocket
// torches, detached bow-shock reentry plasma sheaths, and billowing Worley contrails.
//
// STRICT CYCLE INVARIANT: Imports ONLY 'three' and Apogee's own leaf modules
// (NEVER imports app.js or Shockwave). Zero unseeded Math.random(); zero runtime allocations.

import * as THREE from 'three';
import * as missileMath from './missile_math.js?v=26';
import { createHighCraftMissile } from './airframe_models.js?v=26';
import {
  createVolumetricPlumePool,
  createReentryPlasmaPool,
} from './plume_reentry_shaders.js?v=26';
import { createContrailSystem } from './contrail_smoke_system.js?v=26';

export const APOGEE_BRIDGE_VERSION = '26.1';
export const APOGEE_BRIDGE_REPO = 'iddictive/Apogee';

export const { Type, WarheadKind, TYPE_META } = missileMath;
export {
  missileMath,
  createHighCraftMissile,
  createHighCraftMissile as buildMissileAirframe,
  createVolumetricPlumePool,
  createVolumetricPlumePool as createPlumePool,
  createReentryPlasmaPool,
  createContrailSystem,
};

const CARRIER_TYPES = Object.freeze([
  Type.Oreshnik,
  Type.Kinzhal,
  Type.Kalibr,
  Type.Zircon,
]);

const CARRIER_NAMES = Object.freeze({
  [Type.Kinzhal]: 'Kinzhal',
  [Type.Kalibr]: 'Kalibr',
  [Type.Shtorm]: 'Shtorm',
  [Type.Oreshnik]: 'Oreshnik',
  [Type.Patriot]: 'Patriot',
  [Type.Pantsir]: 'Pantsir',
  [Type.Zircon]: 'Zircon',
});

/**
 * Returns the canonical display name for an Apogee carrier Type enum value.
 * @param {number} carrierType
 * @returns {string}
 */
export function carrierTypeName(carrierType) {
  return CARRIER_NAMES[carrierType] || 'Kalibr';
}

/**
 * Maps any Shockwave warhead name, code name, or wire ID to its Apogee carrier missile Type.
 *   Nuclear       -> Type.Oreshnik
 *   Thermobaric   -> Type.Kinzhal
 *   FocusedJet    -> Type.Kinzhal
 *   HighExplosive -> Type.Kalibr
 *   Cluster       -> Type.Kalibr
 *   Incendiary    -> Type.Zircon
 * @param {string|number} shockwaveWarheadName
 * @returns {number}
 */
export function warheadToApogeeCarrier(shockwaveWarheadName) {
  if (typeof shockwaveWarheadName === 'number') {
    if (shockwaveWarheadName === 100) return Type.Oreshnik;
    if (shockwaveWarheadName === 6 || shockwaveWarheadName === 7 || shockwaveWarheadName === 11) {
      return Type.Kinzhal;
    }
    if (shockwaveWarheadName === 4) return Type.Zircon;
    return Type.Kalibr;
  }
  const key = String(shockwaveWarheadName || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (key === 'nuclear' || key === 'nuc' || key === 'oreshnik') return Type.Oreshnik;
  if (
    key === 'thermobaric' ||
    key === 'thermo' ||
    key === 'focusedjet' ||
    key === 'focused' ||
    key === 'focusedcontact' ||
    key === 'tandem' ||
    key === 'tandemjet' ||
    key === 'kinzhal'
  ) {
    return Type.Kinzhal;
  }
  if (key === 'incendiary' || key === 'wp' || key === 'thermal' || key === 'zircon') {
    return Type.Zircon;
  }
  return Type.Kalibr;
}

function isFocusedWarhead(name) {
  if (name === 7 || name === 11) return true;
  const key = String(name || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  return key === 'focusedjet' || key === 'focused' || key === 'focusedcontact' || key === 'tandem' || key === 'tandemjet';
}

function readVec3Into(src, out, fx = 0, fy = 0, fz = 0) {
  if (!src) {
    out.set(fx, fy, fz);
    return out;
  }
  if (Array.isArray(src)) {
    out.set(
      Number.isFinite(src[0]) ? src[0] : fx,
      Number.isFinite(src[1]) ? src[1] : fy,
      Number.isFinite(src[2]) ? src[2] : fz
    );
    return out;
  }
  out.set(
    Number.isFinite(src.x) ? src.x : fx,
    Number.isFinite(src.y) ? src.y : fy,
    Number.isFinite(src.z) ? src.z : fz
  );
  return out;
}

function resolveCarrierType(carrierType, warheadType) {
  if (
    carrierType === Type.Oreshnik ||
    carrierType === Type.Kinzhal ||
    carrierType === Type.Kalibr ||
    carrierType === Type.Zircon
  ) {
    return carrierType;
  }
  return warheadToApogeeCarrier(warheadType);
}

/**
 * Computes C1 cubic Hermite entry/exit tangent vectors (scaled by chord length)
 * that deliver smooth carrier-authentic Apogee terminal kinematics right into targetPos:
 *  - Oreshnik: steepening hypersonic reentry plunge (Stage-2 ablative RV + bow-shock plasma)
 *  - Kinzhal: aeroballistic pull-down curve (or dead-straight terminal alignment for FocusedJet)
 *  - Kalibr: flat cruise approach curving smoothly into terminal dive with wings unfolding
 *  - Zircon: taut hypersonic sea-skim/terminal glide with minimal vertical bow
 */
function configureHermiteKinematics(slot, startPos, endPos, carrierType, warheadType, seed, scratch) {
  const { chord, chordDir, upAxis, perpUp, sideAxis } = scratch;
  chord.copy(endPos).sub(startPos);
  const chordLen = chord.length();
  slot.chordLen = Math.max(1.0, chordLen);
  if (chordLen > 1e-4) {
    chordDir.copy(chord).multiplyScalar(1.0 / chordLen);
  } else {
    chordDir.set(0, -1, 0);
  }

  // Build orthonormal frame perpendicular to chord: perpUp lifts the curve convexly above chord
  // so every inbound missile arcs gracefully above the sightline and never dips underground early.
  upAxis.set(0, 1, 0);
  if (Math.abs(chordDir.y) > 0.96) upAxis.set(1, 0, 0);
  sideAxis.crossVectors(chordDir, upAxis).normalize();
  perpUp.crossVectors(sideAxis, chordDir).normalize();
  if (perpUp.y < 0) perpUp.negate();

  // Carrier-calibrated tangent tilt strengths (m0 > 0, m1 < 0 guarantees convex-up C1 dive!)
  let lift0 = 0.14;
  let steep1 = 0.14;
  let latBias = 0.0;
  const focused = isFocusedWarhead(warheadType);

  if (carrierType === Type.Oreshnik) {
    // High-energy ballistic reentry plunge: steepens sharply into ground zero
    lift0 = 0.14;
    steep1 = 0.22;
    latBias = (missileMath.hash01(seed, 19) - 0.5) * 0.04;
  } else if (carrierType === Type.Kinzhal) {
    if (focused) {
      // Dead-straight final standoff axis alignment so Shockwave's 20 m Mach lance matches seamlessly
      lift0 = 0.07;
      steep1 = 0.0;
      latBias = 0.0;
    } else {
      // Aeroballistic pull-down dive
      lift0 = 0.22;
      steep1 = 0.20;
      latBias = (missileMath.hash01(seed, 31) - 0.5) * 0.06;
    }
  } else if (carrierType === Type.Kalibr) {
    // Cruise missile approach: enters flatter while wings unfold, pitches smoothly into terminal dive
    lift0 = 0.28;
    steep1 = 0.16;
    latBias = (missileMath.hash01(seed, 47) - 0.5) * 0.08;
  } else {
    // Zircon hypersonic waverider: razor-flat sprint with crisp terminal pitch-over
    lift0 = 0.09;
    steep1 = 0.08;
    latBias = (missileMath.hash01(seed, 61) - 0.5) * 0.03;
  }

  slot.p0.copy(startPos);
  slot.p1.copy(endPos);

  slot.m0
    .copy(chordDir)
    .addScaledVector(perpUp, lift0)
    .addScaledVector(sideAxis, latBias)
    .normalize()
    .multiplyScalar(slot.chordLen);

  slot.m1
    .copy(chordDir)
    .addScaledVector(perpUp, -steep1)
    .addScaledVector(sideAxis, -latBias * 0.5)
    .normalize()
    .multiplyScalar(slot.chordLen);
}

function evaluateHermitePosVel(slot, uRaw, posOut, velOut, dirOut) {
  const u = missileMath.clamp(uRaw, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;

  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  posOut.set(
    h00 * slot.p0.x + h10 * slot.m0.x + h01 * slot.p1.x + h11 * slot.m1.x,
    h00 * slot.p0.y + h10 * slot.m0.y + h01 * slot.p1.y + h11 * slot.m1.y,
    h00 * slot.p0.z + h10 * slot.m0.z + h01 * slot.p1.z + h11 * slot.m1.z
  );

  // Exact analytical C1 derivative dP/du divided by durationSec
  const dh00 = 6 * u2 - 6 * u;
  const dh10 = 3 * u2 - 4 * u + 1;
  const dh01 = -6 * u2 + 6 * u;
  const dh11 = 3 * u2 - 2 * u;
  const invDur = 1.0 / Math.max(0.05, slot.durationSec);

  velOut.set(
    (dh00 * slot.p0.x + dh10 * slot.m0.x + dh01 * slot.p1.x + dh11 * slot.m1.x) * invDur,
    (dh00 * slot.p0.y + dh10 * slot.m0.y + dh01 * slot.p1.y + dh11 * slot.m1.y) * invDur,
    (dh00 * slot.p0.z + dh10 * slot.m0.z + dh01 * slot.p1.z + dh11 * slot.m1.z) * invDur
  );

  const speed = velOut.length();
  if (speed > 1e-4) {
    dirOut.copy(velOut).multiplyScalar(1.0 / speed);
  } else {
    dirOut.copy(slot.m1).normalize();
  }
  return speed;
}

/**
 * Creates a pooled, zero-runtime-allocation Apogee inbound strike pool for Shockwave's
 * 5-pass HDR/AgX pipeline.
 *
 * Pre-allocates:
 *  - Real 32-segment machined Apogee PBR airframes (Oreshnik Stage-2 RV, Kinzhal, Kalibr w/ folding wings, Zircon)
 *  - Real Apogee volumetric Mach-diamond exhaust + full-res HDR rocket torch (`createVolumetricPlumePool`)
 *  - Real Apogee detached bow-shock reentry plasma sheath (`createReentryPlasmaPool`)
 *  - Real Apogee Worley+FBM billowing cylindrical contrails (`createContrailSystem`)
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Data3DTexture|null} noise3D
 * @param {object} [opts]
 */
export function createApogeeInboundStrikePool(renderer, noise3D, opts = {}) {
  const maxSlots = Math.max(1, Math.min(8, Math.floor(Number.isFinite(opts.maxSlots) ? opts.maxSlots : 4)));
  const blueNoiseTex = opts.blueNoiseTex || null;
  const airframeScale = Number.isFinite(opts.airframeScale) && opts.airframeScale > 0 ? opts.airframeScale : 1.0;

  const group = new THREE.Group();
  group.name = 'ApogeeInboundStrikeAirframes';

  const plumePool = createVolumetricPlumePool(noise3D, blueNoiseTex, maxSlots * 2);
  const plasmaPool = createReentryPlasmaPool(noise3D, blueNoiseTex, maxSlots);
  const contrailSystem = createContrailSystem(noise3D, maxSlots * 2);
  const smokeGroup = contrailSystem.group;
  smokeGroup.name = 'ApogeeInboundStrikeContrails';

  // Moving warm-white inbound rocket motor point light illuminating water/terrain beneath diving missile
  const engineLight = new THREE.PointLight('#ffbb66', 0, 280, 1.35);
  engineLight.visible = false;
  group.add(engineLight);

  const defaultSunDir = new THREE.Vector3(0.68, 0.38, -0.62).normalize();
  if (opts.sunDir) readVec3Into(opts.sunDir, defaultSunDir, 0.68, 0.38, -0.62).normalize();

  // Pre-allocate all 4 real Apogee carrier airframes per slot (zero runtime allocations!)
  const slots = [];
  for (let i = 0; i < maxSlots; i++) {
    const root = new THREE.Group();
    root.name = `apogee_inbound_slot_${i}`;
    root.visible = false;
    group.add(root);

    const carriers = {};
    for (let c = 0; c < CARRIER_TYPES.length; c++) {
      const cType = CARRIER_TYPES[c];
      const holder = new THREE.Group();
      holder.visible = false;
      const model = createHighCraftMissile(cType, {
        initialHeat: 0.0,
        scale: 1.0,
        stowedWings: cType === Type.Kalibr,
      });

      // Center each carrier cleanly around its visual mid-body so nose arrives flush on targetPos
      // and Oreshnik Stage-2 RV (z = 4.2..15.0) aligns directly on the dive centerline!
      let centerOffsetZ = -model.sockets.midZ;
      let nozzleZ = model.sockets.nozzleZ;
      let noseZ = model.sockets.noseZ;
      let bodyR = model.sockets.bodyR;
      let localScale = airframeScale;

      if (cType === Type.Oreshnik) {
        model.setStageSeparated(true);
        const s2Mid = (model.sockets.stage2NozzleZ + model.sockets.noseZ) * 0.5;
        centerOffsetZ = -s2Mid;
        nozzleZ = model.sockets.stage2NozzleZ + centerOffsetZ;
        noseZ = model.sockets.noseZ + centerOffsetZ;
        bodyR = 1.50;
        localScale = airframeScale * 0.92;
      } else {
        nozzleZ = model.sockets.nozzleZ + centerOffsetZ;
        noseZ = model.sockets.noseZ + centerOffsetZ;
        localScale = airframeScale * (cType === Type.Zircon ? 0.86 : 0.90);
      }

      model.group.position.set(0, 0, centerOffsetZ);
      holder.scale.setScalar(localScale);
      holder.add(model.group);
      root.add(holder);

      carriers[cType] = {
        holder,
        model,
        nozzleZ: nozzleZ * localScale,
        noseZ: noseZ * localScale,
        bodyR: bodyR * localScale,
        scale: localScale,
      };
    }

    // Pre-allocated delivery snapshot object returned by update() & getActiveDeliveries()
    const snapshot = {
      id: 0,
      slotIndex: i,
      warheadType: 'HighExplosive',
      carrierType: Type.Kalibr,
      carrierName: 'Kalibr',
      surfaceKind: 0,
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      dir: { x: 0, y: -1, z: 0 },
      targetPos: { x: 0, y: 0, z: 0 },
      visualEnd: { x: 0, y: 0, z: 0 },
      speed: 0,
      mach: 0,
      altitude: 0,
      reentryHeat: 0,
      progress: 0,
      elapsed: 0,
      durationSec: 0.4,
      hitNow: false,
      active: false,
      payload: null,
    };

    slots.push({
      index: i,
      id: 0,
      trailId: `apogee_inbound_${i}`,
      state: 'idle', // 'idle' | 'flying' | 'lingering'
      warheadType: 'HighExplosive',
      carrierType: Type.Kalibr,
      carrierName: 'Kalibr',
      surfaceKind: 0,
      seed: 1,
      elapsed: 0,
      durationSec: 0.4,
      lingerAge: 0,
      lingerMax: 3.4,
      chordLen: 200,
      reentryHeat: 0,
      wingDeploy: 1,
      rollAngle: 0,
      hitNow: false,
      payload: null,
      p0: new THREE.Vector3(),
      p1: new THREE.Vector3(),
      targetVec: new THREE.Vector3(),
      m0: new THREE.Vector3(),
      m1: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      prevVel: new THREE.Vector3(),
      dir: new THREE.Vector3(0, -1, 0),
      root,
      carriers,
      activeCarrier: carriers[Type.Kalibr],
      snapshot,
    });
  }

  let nextDeliveryId = 1;
  let lastWallTime = 0;

  // Pre-allocated scratch vectors & arrays (zero GC pressure inside update / render passes)
  const _scratch = {
    start: new THREE.Vector3(),
    target: new THREE.Vector3(),
    visualEnd: new THREE.Vector3(),
    chord: new THREE.Vector3(),
    chordDir: new THREE.Vector3(),
    upAxis: new THREE.Vector3(),
    perpUp: new THREE.Vector3(),
    sideAxis: new THREE.Vector3(),
    nozzlePos: new THREE.Vector3(),
    nosePos: new THREE.Vector3(),
    bendVec: new THREE.Vector3(),
    subPos: new THREE.Vector3(),
    subVel: new THREE.Vector3(),
    subDir: new THREE.Vector3(),
    upRef: new THREE.Vector3(0, 1, 0),
    altUp: new THREE.Vector3(1, 0, 0),
    rotMat: new THREE.Matrix4(),
    lookPt: new THREE.Vector3(),
    quatSpin: new THREE.Quaternion(),
    zAxis: new THREE.Vector3(0, 0, 1),
    sunVec: new THREE.Vector3().copy(defaultSunDir),
    resVec: new THREE.Vector2(1, 1),
  };

  const _windPair = [0, 0];
  let _activeWindSource = null;
  const _windSampler = (alt) => {
    if (typeof _activeWindSource === 'function') {
      return _activeWindSource(alt);
    }
    return _windPair;
  };

  const _activeSnapshots = [];
  const _updateEvents = [];

  function syncSnapshot(slot) {
    const sn = slot.snapshot;
    sn.id = slot.id;
    sn.warheadType = slot.warheadType;
    sn.carrierType = slot.carrierType;
    sn.carrierName = slot.carrierName;
    sn.surfaceKind = slot.surfaceKind;
    sn.pos.x = slot.pos.x;
    sn.pos.y = slot.pos.y;
    sn.pos.z = slot.pos.z;
    sn.vel.x = slot.vel.x;
    sn.vel.y = slot.vel.y;
    sn.vel.z = slot.vel.z;
    sn.dir.x = slot.dir.x;
    sn.dir.y = slot.dir.y;
    sn.dir.z = slot.dir.z;
    sn.targetPos.x = slot.targetVec.x;
    sn.targetPos.y = slot.targetVec.y;
    sn.targetPos.z = slot.targetVec.z;
    sn.visualEnd.x = slot.p1.x;
    sn.visualEnd.y = slot.p1.y;
    sn.visualEnd.z = slot.p1.z;
    sn.speed = slot.vel.length();
    sn.altitude = Math.max(0, slot.pos.y);
    const sos = Math.max(295, 340.3 - 4.1 * Math.min(11, sn.altitude / 1000));
    const profCruise = missileMath.profile(slot.carrierType).speed;
    sn.mach = Math.max(sn.speed, profCruise * 0.62) / sos;
    sn.reentryHeat = slot.reentryHeat;
    sn.progress = missileMath.clamp(slot.elapsed / Math.max(0.05, slot.durationSec), 0, 1);
    sn.elapsed = slot.elapsed;
    sn.durationSec = slot.durationSec;
    sn.hitNow = slot.hitNow;
    sn.active = slot.state === 'flying';
    sn.payload = slot.payload;
    return sn;
  }

  function pickSlot() {
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].state === 'idle') return slots[i];
    }
    let bestLinger = null;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].state === 'lingering' && (!bestLinger || slots[i].lingerAge > bestLinger.lingerAge)) {
        bestLinger = slots[i];
      }
    }
    if (bestLinger) return bestLinger;
    let oldest = slots[0];
    for (let i = 1; i < slots.length; i++) {
      if (slots[i].elapsed > oldest.elapsed) oldest = slots[i];
    }
    return oldest;
  }

  function orientSlotRoot(slot) {
    const upRef = Math.abs(slot.dir.y) > 0.96 ? _scratch.altUp : _scratch.upRef;
    _scratch.lookPt.copy(slot.pos).add(slot.dir);
    _scratch.rotMat.lookAt(_scratch.lookPt, slot.pos, upRef);
    slot.root.position.copy(slot.pos);
    slot.root.quaternion.setFromRotationMatrix(_scratch.rotMat);
    if (slot.rollAngle !== 0) {
      _scratch.quatSpin.setFromAxisAngle(_scratch.zAxis, slot.rollAngle);
      slot.root.quaternion.multiply(_scratch.quatSpin);
    }
  }

  /**
   * Spawns a live Apogee missile delivery straight into Shockwave's detonation point.
   * Accepts an options object:
   *   `{ warheadType, carrierType, startPos, targetPos, visualEnd, durationSec, surfaceKind, seed, payload }`
   */
  function spawn(params = {}) {
    const slot = pickSlot();
    const warheadType = params.warheadType ?? params.typeId ?? 'HighExplosive';
    const carrierType = resolveCarrierType(params.carrierType, warheadType);
    const seed = Number.isFinite(params.seed) ? (params.seed >>> 0) : ((nextDeliveryId * 2654435761) >>> 0);

    readVec3Into(params.startPos ?? params.start, _scratch.start, 0, 220, -240);
    readVec3Into(params.targetPos ?? params.target ?? params.end, _scratch.target, 0, 0, 0);
    if (params.visualEnd) {
      readVec3Into(params.visualEnd, _scratch.visualEnd, _scratch.target.x, _scratch.target.y, _scratch.target.z);
    } else {
      _scratch.visualEnd.copy(_scratch.target);
    }

    const defaultDur = carrierType === Type.Oreshnik ? 0.42 : 0.36;
    const durationSec = Math.max(
      0.08,
      Number.isFinite(params.durationSec ?? params.duration) ? (params.durationSec ?? params.duration) : defaultDur
    );

    slot.id = nextDeliveryId++;
    slot.state = 'flying';
    slot.warheadType = warheadType;
    slot.carrierType = carrierType;
    slot.carrierName = carrierTypeName(carrierType);
    slot.surfaceKind = Number.isFinite(params.surfaceKind ?? params.surface) ? (params.surfaceKind ?? params.surface) : 0;
    slot.seed = seed;
    slot.elapsed = 0.0;
    slot.durationSec = durationSec;
    slot.lingerAge = 0.0;
    slot.rollAngle = 0.0;
    slot.hitNow = false;
    slot.payload = params.payload ?? null;
    slot.targetVec.copy(_scratch.target);

    configureHermiteKinematics(slot, _scratch.start, _scratch.visualEnd, carrierType, warheadType, seed, _scratch);
    evaluateHermitePosVel(slot, 0.0, slot.pos, slot.vel, slot.dir);
    slot.prevPos.copy(slot.pos);
    slot.prevVel.copy(slot.vel);

    // Activate only the chosen machined Apogee carrier inside this slot
    for (let c = 0; c < CARRIER_TYPES.length; c++) {
      const ct = CARRIER_TYPES[c];
      slot.carriers[ct].holder.visible = ct === carrierType;
    }
    slot.activeCarrier = slot.carriers[carrierType];

    // Carrier-authentic initial aerothermal & wing state
    if (carrierType === Type.Oreshnik) {
      slot.reentryHeat = 0.62;
      slot.activeCarrier.model.setStageSeparated(true);
      slot.activeCarrier.model.setHeat(slot.reentryHeat);
    } else if (carrierType === Type.Kalibr) {
      slot.reentryHeat = 0.0;
      slot.wingDeploy = 0.28;
      slot.activeCarrier.model.setWingDeploy(slot.wingDeploy);
      slot.activeCarrier.model.setHeat(0.0);
    } else if (carrierType === Type.Zircon) {
      slot.reentryHeat = 0.30;
      slot.activeCarrier.model.setHeat(slot.reentryHeat);
    } else {
      slot.reentryHeat = 0.24;
      slot.activeCarrier.model.setHeat(slot.reentryHeat);
    }

    orientSlotRoot(slot);
    slot.root.visible = true;

    // Reset this slot's contrail ring buffer cleanly and seed initial nozzle point
    contrailSystem.clear(slot.trailId);
    _scratch.nozzlePos.copy(slot.pos).addScaledVector(slot.dir, slot.activeCarrier.nozzleZ);
    const trailStyle = carrierType === Type.Kalibr || carrierType === Type.Zircon ? 'scramjet' : 'solid';
    contrailSystem.pushNode(slot.trailId, _scratch.nozzlePos, slot.dir, Math.max(0, slot.pos.y), trailStyle, lastWallTime, 0.35);

    return syncSnapshot(slot);
  }

  /**
   * Advances all active Apogee missile deliveries, volumetric plumes, reentry plasma sheaths,
   * and billowing Worley contrails. Returns the list of active/just-impacted delivery records.
   */
  function update(dt, wallTime, camera, windXZ, extraOpts = null) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0.0;
    const safeWallTime = Number.isFinite(wallTime) ? wallTime : lastWallTime;
    lastWallTime = safeWallTime;

    if (typeof windXZ === 'function') {
      _activeWindSource = windXZ;
    } else {
      _activeWindSource = null;
      if (Array.isArray(windXZ)) {
        _windPair[0] = Number.isFinite(windXZ[0]) ? windXZ[0] : 0;
        _windPair[1] = Number.isFinite(windXZ[1]) ? windXZ[1] : 0;
      } else if (windXZ && typeof windXZ === 'object') {
        _windPair[0] = Number.isFinite(windXZ.x) ? windXZ.x : 0;
        _windPair[1] = Number.isFinite(windXZ.z) ? windXZ.z : (Number.isFinite(windXZ.y) ? windXZ.y : 0);
      } else {
        _windPair[0] = 0;
        _windPair[1] = 0;
      }
    }

    if (extraOpts && extraOpts.sunDir) {
      readVec3Into(extraOpts.sunDir, _scratch.sunVec, defaultSunDir.x, defaultSunDir.y, defaultSunDir.z).normalize();
    } else {
      _scratch.sunVec.copy(defaultSunDir);
    }

    const onImpact = extraOpts && typeof extraOpts.onImpact === 'function' ? extraOpts.onImpact : null;
    const sceneDepthTex = extraOpts ? extraOpts.sceneDepthTex : undefined;
    const viewport = extraOpts ? extraOpts.viewport : undefined;

    _updateEvents.length = 0;
    let leadLightSlot = null;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      slot.hitNow = false;

      if (slot.state === 'idle') {
        plumePool.updateSlot(i, null);
        plasmaPool.updateSlot(i, null);
        continue;
      }

      if (slot.state === 'lingering') {
        plumePool.updateSlot(i, null);
        plasmaPool.updateSlot(i, null);
        if (safeDt > 0) {
          slot.lingerAge += safeDt;
          if (slot.lingerAge >= slot.lingerMax) {
            slot.state = 'idle';
            contrailSystem.clear(slot.trailId);
          }
        }
        continue;
      }

      // Active flying missile slot
      const prevElapsed = slot.elapsed;
      slot.prevPos.copy(slot.pos);
      slot.prevVel.copy(slot.vel);
      slot.elapsed += safeDt;
      const u = missileMath.clamp(slot.elapsed / Math.max(0.05, slot.durationSec), 0, 1);

      const speed = evaluateHermitePosVel(slot, u, slot.pos, slot.vel, slot.dir);
      const altitude = Math.max(0, slot.pos.y);
      const sos = Math.max(295, 340.3 - 4.1 * Math.min(11, altitude / 1000));
      const prof = missileMath.profile(slot.carrierType);
      const aeroMach = Math.max(speed, prof.speed * (slot.carrierType === Type.Oreshnik ? 0.80 : 0.72)) / sos;

      // Subtle aerodynamic roll on Kinzhal/Zircon (Kalibr wings stay level, Oreshnik RV stays crisp)
      if (safeDt > 0 && slot.carrierType === Type.Kinzhal && !isFocusedWarhead(slot.warheadType)) {
        slot.rollAngle += safeDt * 1.4;
      }

      // Kalibr wings smoothly unfold into full cruise span during inbound approach
      if (slot.carrierType === Type.Kalibr) {
        const wingU = missileMath.clamp(0.28 + u * 1.65, 0, 1);
        slot.wingDeploy = wingU;
        slot.activeCarrier.model.setWingDeploy(wingU);
      }

      // Advance C++20-parity aerothermal reentry heating (reentry.hpp)
      const aeroVel = {
        x: slot.dir.x * Math.max(speed, prof.speed * 0.78),
        y: slot.dir.y * Math.max(speed, prof.speed * 0.78),
        z: slot.dir.z * Math.max(speed, prof.speed * 0.78),
      };
      if (slot.carrierType === Type.Oreshnik) {
        const targetHeat = missileMath.clamp(0.68 + 0.28 * u, 0, 0.96);
        slot.reentryHeat = Math.max(
          targetHeat,
          missileMath.reentryAdvanceHeat(slot.reentryHeat, aeroVel, altitude, Math.max(safeDt, 0.016), true)
        );
      } else if (slot.carrierType === Type.Kinzhal || slot.carrierType === Type.Zircon) {
        const baseFloor = slot.carrierType === Type.Zircon ? 0.34 + 0.22 * u : 0.24 + 0.26 * u;
        slot.reentryHeat = Math.max(
          baseFloor,
          missileMath.reentryAdvanceHeat(slot.reentryHeat, aeroVel, altitude, Math.max(safeDt, 0.016), true)
        );
      } else {
        slot.reentryHeat = 0.0;
      }
      slot.activeCarrier.model.setHeat(slot.reentryHeat);

      orientSlotRoot(slot);
      slot.root.visible = true;

      // World nozzle & nose positions
      const ac = slot.activeCarrier;
      _scratch.nozzlePos.copy(slot.pos).addScaledVector(slot.dir, ac.nozzleZ);
      _scratch.nosePos.copy(slot.pos).addScaledVector(slot.dir, ac.noseZ);

      // Centrifugal bend for volumetric exhaust during curving pull-down dive
      _scratch.bendVec.set(0, 0, 0);
      if (safeDt > 1e-4) {
        const ax = (slot.vel.x - slot.prevVel.x) / safeDt;
        const ay = (slot.vel.y - slot.prevVel.y) / safeDt;
        const az = (slot.vel.z - slot.prevVel.z) / safeDt;
        const along = ax * slot.dir.x + ay * slot.dir.y + az * slot.dir.z;
        _scratch.bendVec.set(
          -(ax - along * slot.dir.x) * 0.00018,
          -(ay - along * slot.dir.y) * 0.00018,
          -(az - along * slot.dir.z) * 0.00018
        );
      }

      // 1. Update real Apogee volumetric Mach-diamond exhaust + HDR torch slot
      const focused = isFocusedWarhead(slot.warheadType);
      const palette =
        slot.carrierType === Type.Zircon || focused
          ? 'scramjet'
          : slot.carrierType === Type.Kalibr
            ? 'kalibr_cruise'
            : 'solid';
      const nozRadius = ac.bodyR * (slot.carrierType === Type.Oreshnik ? 0.68 : 0.92);
      const plumeLength = Math.max(
        7.5,
        nozRadius * (slot.carrierType === Type.Oreshnik ? 17.5 : slot.carrierType === Type.Kalibr ? 14.5 : 18.0)
      );
      plumePool.updateSlot(i, {
        origin: _scratch.nozzlePos,
        forward: slot.dir,
        radius: nozRadius,
        length: plumeLength,
        scale: 1.0,
        altitude,
        mach: aeroMach,
        throttle: slot.carrierType === Type.Oreshnik ? 0.92 : 1.05,
        palette,
        bend: _scratch.bendVec,
        time: safeWallTime + i * 1.13,
        seed: (slot.seed % 1000) * 0.017 + i * 2.3,
      });

      // 2. Update real Apogee detached bow-shock reentry plasma sheath (Oreshnik + hypersonic Kinzhal/Zircon)
      if (slot.carrierType === Type.Oreshnik && slot.reentryHeat > 0.12) {
        plasmaPool.updateSlot(i, {
          nosePos: _scratch.nosePos,
          forward: slot.dir,
          bodyRadius: ac.bodyR * 0.92,
          length: Math.max(16.0, ac.bodyR * 18.0),
          scale: 1.0,
          heat: slot.reentryHeat,
          mach: Math.max(aeroMach, 6.8),
          time: safeWallTime + i * 0.71,
          seed: (slot.seed % 997) * 0.019 + i * 1.7,
        });
      } else if ((slot.carrierType === Type.Zircon || slot.carrierType === Type.Kinzhal) && aeroMach >= 3.2 && slot.reentryHeat > 0.18) {
        plasmaPool.updateSlot(i, {
          nosePos: _scratch.nosePos,
          forward: slot.dir,
          bodyRadius: ac.bodyR * 0.95,
          length: Math.max(10.0, ac.bodyR * 14.0),
          scale: 1.0,
          heat: slot.reentryHeat * 0.65,
          mach: Math.max(aeroMach, 4.2),
          time: safeWallTime + i * 0.71,
          seed: (slot.seed % 997) * 0.019 + i * 1.7,
        });
      } else {
        plasmaPool.updateSlot(i, null);
      }

      // 3. Push sub-stepped nodes to real Apogee Worley contrail so high-speed 0.35s dives leave lush smoke
      if (safeDt > 0) {
        const moveDist = slot.pos.distanceTo(slot.prevPos);
        const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / 6.5)));
        const trailStyle =
          slot.carrierType === Type.Oreshnik
            ? 'reentry'
            : slot.carrierType === Type.Kalibr || slot.carrierType === Type.Zircon
              ? 'scramjet'
              : 'solid';
        const uPrev = missileMath.clamp(prevElapsed / Math.max(0.05, slot.durationSec), 0, 1);
        for (let k = 1; k <= subSteps; k++) {
          const f = k / subSteps;
          const uSub = uPrev + (u - uPrev) * f;
          evaluateHermitePosVel(slot, uSub, _scratch.subPos, _scratch.subVel, _scratch.subDir);
          _scratch.nozzlePos.copy(_scratch.subPos).addScaledVector(_scratch.subDir, ac.nozzleZ);
          contrailSystem.pushNode(
            slot.trailId,
            _scratch.nozzlePos,
            _scratch.subDir,
            Math.max(0, _scratch.nozzlePos.y),
            trailStyle,
            safeWallTime - safeDt * (1.0 - f),
            0.35
          );
        }
      }

      if (!leadLightSlot) leadLightSlot = slot;

      if (u >= 1.0) {
        slot.hitNow = true;
        slot.state = 'lingering';
        slot.lingerAge = 0.0;
        slot.root.visible = false;
        plumePool.updateSlot(i, null);
        plasmaPool.updateSlot(i, null);
        const sn = syncSnapshot(slot);
        _updateEvents.push(sn);
        if (onImpact) onImpact(sn);
      } else {
        _updateEvents.push(syncSnapshot(slot));
      }
    }

    // Update dynamic engine PointLight on lead inbound missile
    if (leadLightSlot) {
      _scratch.nozzlePos.copy(leadLightSlot.pos).addScaledVector(leadLightSlot.dir, leadLightSlot.activeCarrier.nozzleZ * 1.1);
      engineLight.position.copy(_scratch.nozzlePos);
      const isBluePlume = leadLightSlot.carrierType === Type.Zircon || isFocusedWarhead(leadLightSlot.warheadType);
      const isOreshnik = leadLightSlot.carrierType === Type.Oreshnik;
      engineLight.color.setRGB(isBluePlume ? 0.45 : 1.0, isBluePlume ? 0.85 : 0.72, isBluePlume ? 1.0 : 0.36);
      engineLight.intensity = isOreshnik ? 2600 : isBluePlume ? 1500 : 1800;
      engineLight.visible = true;
    } else {
      engineLight.intensity = 0;
      engineLight.visible = false;
    }

    // Advance billowing Worley contrails + refresh camera-facing orientation (even when paused!)
    const activeLights = plumePool.getActivePlumeLights();
    contrailSystem.update(
      safeDt,
      safeWallTime,
      camera,
      _scratch.sunVec,
      _windSampler,
      activeLights,
      sceneDepthTex,
      viewport
    );

    return _updateEvents;
  }

  /**
   * Renders Apogee's half-resolution scissored volumetric Mach-diamond exhaust plumes
   * and Oreshnik detached bow-shock reentry plasma sheaths into `volRT`.
   * Accepts either a `THREE.WebGLRenderTarget` or a `{ width, height }` / `Vector2`
   * for `volSize` (resolving the currently bound render target when a size is passed).
   */
  function renderVolPass(rendererArg, camera, halfDepthTex, volSize, _blueNoiseTex) {
    const r = rendererArg || renderer;
    if (!r || !camera || !hasActiveVols()) return;
    const targetRT =
      volSize && volSize.isWebGLRenderTarget
        ? volSize
        : r.getRenderTarget();
    if (!targetRT) return;
    plumePool.renderVolPass(r, camera, halfDepthTex, targetRT);
    plasmaPool.renderVolPass(r, camera, halfDepthTex, targetRT);
  }

  /**
   * Renders Apogee's full-resolution HDR rocket motor torch + nozzle flare and far-field
   * hypersonic reentry meteor glow onto the currently bound HDR render target (`hdrRT`).
   */
  function renderTorchPass(rendererArg, camera, depthTex, res, wallTime) {
    const r = rendererArg || renderer;
    if (!r || !camera || !hasActiveVols()) return;
    const t = Number.isFinite(wallTime) ? wallTime : lastWallTime;
    let vp = res;
    if (Array.isArray(res)) {
      _scratch.resVec.set(Math.max(1, res[0] || 1), Math.max(1, res[1] || 1));
      vp = _scratch.resVec;
    } else if (!res) {
      r.getDrawingBufferSize(_scratch.resVec);
      vp = _scratch.resVec;
    }
    plumePool.renderTorchPass(r, camera, depthTex, vp, t);
    plasmaPool.renderGlowPass(r, camera, depthTex, vp, t);
  }

  function hasActiveVols() {
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].state === 'flying') return true;
    }
    return false;
  }

  function activeCount() {
    let n = 0;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].state === 'flying') n++;
    }
    return n;
  }

  function getActiveDeliveries() {
    _activeSnapshots.length = 0;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].state === 'flying' || slots[i].hitNow) {
        _activeSnapshots.push(syncSnapshot(slots[i]));
      }
    }
    return _activeSnapshots;
  }

  function getEngineLight() {
    return engineLight;
  }

  function clear() {
    for (let i = 0; i < slots.length; i++) {
      slots[i].state = 'idle';
      slots[i].hitNow = false;
      slots[i].root.visible = false;
    }
    plumePool.clear();
    plasmaPool.clear();
    contrailSystem.clear();
    engineLight.intensity = 0;
    engineLight.visible = false;
  }

  function warmUp(rendererArg, camera, envMap = null) {
    const r = rendererArg || renderer;
    if (!r || !camera) return;

    // Pre-compile all 4 machined PBR carrier airframes at boot (zero first-spawn stall!)
    const warmScene = new THREE.Scene();
    warmScene.environment = envMap;
    const s0 = slots[0];
    const prevRootVis = s0.root.visible;
    const prevCarrierVis = [];
    for (let c = 0; c < CARRIER_TYPES.length; c++) {
      const holder = s0.carriers[CARRIER_TYPES[c]].holder;
      prevCarrierVis.push(holder.visible);
      holder.visible = true;
    }
    s0.root.visible = true;
    group.remove(s0.root);
    warmScene.add(s0.root);
    r.compile(warmScene, camera);
    warmScene.remove(s0.root);
    group.add(s0.root);
    s0.root.visible = prevRootVis;
    for (let c = 0; c < CARRIER_TYPES.length; c++) {
      s0.carriers[CARRIER_TYPES[c]].holder.visible = prevCarrierVis[c];
    }

    plumePool.warmUp(r, camera);
    plasmaPool.warmUp(r, camera);
    contrailSystem.warmUp(r, camera);
  }

  function dispose() {
    clear();
    for (let i = 0; i < slots.length; i++) {
      for (let c = 0; c < CARRIER_TYPES.length; c++) {
        slots[i].carriers[CARRIER_TYPES[c]].model.dispose();
      }
    }
    plumePool.dispose();
    plasmaPool.dispose();
    contrailSystem.dispose();
  }

  return {
    group,
    smokeGroup,
    warmUp,
    spawn,
    update,
    renderVolPass,
    renderTorchPass,
    clear,
    getActiveDeliveries,
    activeCount,
    hasActiveVols,
    getEngineLight,
    dispose,
  };
}
