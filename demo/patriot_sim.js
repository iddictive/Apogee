// Standalone JavaScript port of include/apogee/patriot_guidance.hpp
// and include/apogee/patriot_visual.hpp for the interactive WebGL2 sandbox.

import { v3, add, sub, mul, mag, clamp, position } from './missile_math.js';

export const patriotVisualSpec = Object.freeze({
  tailZ: -5.2,
  noseZ: 0.0,
  bodyRadius: 0.42,
  outerRadius: 0.91,
});

export function buildPatriotVisualBuffers() {
  const sides = 12;
  const pi = Math.PI;
  const { tailZ, bodyRadius: bodyR, outerRadius: outerR } = patriotVisualSpec;
  const z = [0, -0.78, -1.35, -4.85, tailZ];
  const r = [0, 0.30, bodyR, bodyR, 0.34];
  const light = [222, 239, 250, 242, 216, 188, 164, 153, 164, 184, 201, 215];
  const shade = (hex, l) => [
    (((hex >>> 16) & 255) * l / 255) / 255,
    (((hex >>> 8) & 255) * l / 255) / 255,
    ((hex & 255) * l / 255) / 255,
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
      const a = 2 * pi * i / sides;
      const b = 2 * pi * (i + 1) / sides;
      const baseHex = j === 0 ? 0xdeddd4 : (j === 1 ? 0xd1d0c5 : 0xbbbdb6);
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

function dot3(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
function cross3(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function safeNorm3(v, fallback = { x: 0, y: 1, z: 0 }) {
  const lenSq = dot3(v, v);
  if (!Number.isFinite(lenSq) || lenSq < 1e-6) return { ...fallback };
  const inv = 1 / Math.sqrt(lenSq);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

export function shotVariation(serial, owner, salt) {
  let bits = (Math.imul(serial >>> 0, 0x9e3779b9) ^ (owner >>> 0) ^ (salt >>> 0)) >>> 0;
  bits ^= bits >>> 16; bits = Math.imul(bits, 0x7feb352d) >>> 0;
  bits ^= bits >>> 15;
  return (bits & 65535) / 65535;
}

export function interceptorProfile(patriot) {
  return patriot
    ? { planningSpeed: 1750, initialSpeed: 95, boostAcceleration: 1050, sustainAcceleration: 250, maxSpeed: 2050 }
    : { planningSpeed: 1250, initialSpeed: 0, boostAcceleration: 0, sustainAcceleration: 0, maxSpeed: 1250 };
}

export function patriotMotorActive(age) {
  return age < 2.5 || (age >= 4.0 && age < 5.0);
}

function turnToward(velocity, aim, maxAngle) {
  const speed = mag(velocity), aimLen = mag(aim);
  if (!Number.isFinite(speed) || !Number.isFinite(aimLen) || speed < 0.001 || aimLen < 0.001 ||
      !Number.isFinite(maxAngle) || maxAngle <= 0) return { ...velocity };
  const dir = mul(velocity, 1 / speed);
  const des = mul(aim, 1 / aimLen);
  const cosine = clamp(dot3(dir, des), -1, 1);
  const angle = Math.acos(cosine);
  if (angle <= maxAngle) return mul(des, speed);
  let tangent = sub(des, mul(dir, cosine));
  if (dot3(tangent, tangent) < 1e-8) {
    tangent = cross3(dir, v3(0, 1, 0));
    if (dot3(tangent, tangent) < 1e-8) tangent = cross3(dir, v3(1, 0, 0));
  }
  const tLen = mag(tangent);
  if (tLen > 1e-6) tangent = mul(tangent, 1 / tLen);
  return mul(add(mul(dir, Math.cos(maxAngle)), mul(tangent, Math.sin(maxAngle))), speed);
}

export function patriotLaunchFanDirection(serial, owner, heading) {
  const dir = safeNorm3(heading, v3(0, 1, 0));
  let side = cross3(dir, v3(0, 1, 0));
  if (dot3(side, side) < 0.001) side = cross3(dir, v3(1, 0, 0));
  if (dot3(side, side) < 0.001) return dir;
  side = safeNorm3(side, v3(1, 0, 0));
  const up = safeNorm3(cross3(dir, side), v3(0, 1, 0));
  const fanAng = Math.PI * 2 * shotVariation(serial, owner, 0x2c49e10b);
  const fanSpread = 0.035 + 0.060 * shotVariation(serial, owner, 0x9b51f327);
  const loftBias = 0.025 + 0.065 * shotVariation(serial, owner, 0x61d24c9a);
  return safeNorm3(add(add(dir, mul(side, fanSpread * Math.cos(fanAng))), mul(up, fanSpread * Math.sin(fanAng) + loftBias)), dir);
}

export function patriotApproachOffset(serial, owner, from, aim, seaFloorY = 0) {
  const toAim = sub(aim, from);
  const dist = mag(toAim);
  if (!Number.isFinite(dist) || dist < 140) return v3(0, 0, 0);
  const dir = mul(toAim, 1 / dist);
  let side = cross3(dir, v3(0, 1, 0));
  if (dot3(side, side) < 0.001) side = cross3(dir, v3(1, 0, 0));
  if (dot3(side, side) < 0.001) return v3(0, 0, 0);
  side = safeNorm3(side, v3(1, 0, 0));
  const up = safeNorm3(cross3(dir, side), v3(0, 1, 0));
  const u = clamp((dist - 140) / 1060, 0, 1);
  const env = u * u * (3 - 2 * u);
  const angle = Math.PI * 2 * shotVariation(serial, owner, 0x91e4a2b7);
  const magFrac = 0.045 + 0.065 * shotVariation(serial, owner, 0x3c7d8519);
  const radius = Math.min(190, dist * magFrac) * env;
  const offset = add(mul(side, radius * Math.cos(angle)), mul(up, radius * Math.sin(angle)));
  const minY = seaFloorY + 6;
  if (aim.y + offset.y < minY) offset.y = Math.max(0, minY - aim.y);
  return offset;
}

export function initializePatriot(state, observed) {
  const s = { ...state };
  s.patriot = true;
  s.position = { ...s.launch };
  s.previousPosition = { ...s.launch };
  s.visualPreviousPosition = { ...s.launch };
  let bits = (Math.imul(s.serial >>> 0, 0x9e3779b9) ^ (s.targetOwner >>> 0)) >>> 0;
  bits ^= bits >>> 16; bits = Math.imul(bits, 0x7feb352d) >>> 0;
  bits ^= bits >>> 15; bits = Math.imul(bits, 0x846ca68b) >>> 0;
  bits ^= bits >>> 16;
  const laneOwner = ((s.targetOwner >>> 0) ^ (s.targetShot >>> 0)) >>> 0;
  s.duration = 12 + 6 * ((bits >>> 16) & 65535) / 65535;
  s.missSelfDestructDelay = 0.50 + 2.00 * shotVariation(s.serial, laneOwner, 0x51a7c239);
  let latBits = (bits ^ 0xa3429bd1) >>> 0;
  latBits ^= latBits >>> 16; latBits = Math.imul(latBits, 0x7feb352d) >>> 0;
  latBits ^= latBits >>> 15;
  s.seekerInterval = 0.05 + 0.2 * (latBits & 65535) / 65535;
  s.seekerTimer = 0;
  s.seekerElapsed = 0;
  s.seekerHasObservation = false;
  s.seekerPosition = v3(0, 0, 0);
  s.seekerVelocity = v3(0, 0, 0);
  s.seekerAcceleration = v3(0, 0, 0);
  s.diverting = false;
  s.divertExhaust = v3(0, 0, 0);
  s.divertSteps = 0;
  s.speedScale = (0.90 + 0.20 * (bits & 65535) / 65535) * (s.configSpeed || 1);
  s.accelerationScale = (0.88 + 0.24 * (bits >>> 16) / 65535) * (s.configAccel || 1);
  s.minTargetRange = Infinity;
  s.lostTargetTime = 0;
  s.missCoastTime = 0;
  s.age = 0;
  s.simulationDebt = 0;
  const launchDir = patriotLaunchFanDirection(s.serial, laneOwner, sub(observed, s.launch));
  s.velocity = add(s.launchVelocity || v3(0, 0, 0), mul(launchDir, interceptorProfile(true).initialSpeed * s.speedScale));
  return s;
}

export function advancePatriot(i, elapsed, hasTarget, targetAge, targetPosFn, targetVelFn, seaFloorY = 0) {
  i.previousPosition = { ...i.position };
  i.simulationDebt += Math.max(0, elapsed);
  let tracking = hasTarget;
  const prof = interceptorProfile(true);
  for (let n = 0; n < 16 && i.simulationDebt > 1e-6 && i.age < i.duration; ++n) {
    const step = Math.min(0.025, i.simulationDebt);
    const remaining = Math.max(0, i.simulationDebt - step);
    let observed = i.target;
    let targetVelocity = v3(0, 0, 0);
    if (tracking) {
      const currentAge = Math.max(0, targetAge - remaining);
      i.seekerTimer -= step;
      if (!i.seekerHasObservation || i.seekerTimer <= 0) {
        const measurement = (age) => {
          const pos = targetPosFn(age);
          const sight = sub(pos, i.position);
          const distance = mag(sight);
          if (distance < 0.001 || !Number.isFinite(distance)) return pos;
          const direction = mul(sight, 1 / distance);
          let lateral = cross3(direction, v3(0, 1, 0));
          if (dot3(lateral, lateral) < 0.001) lateral = cross3(direction, v3(1, 0, 0));
          lateral = safeNorm3(lateral, v3(1, 0, 0));
          const up = safeNorm3(cross3(direction, lateral), v3(0, 1, 0));
          let bits = (Math.imul(i.serial >>> 0, 0x9e3779b9) ^ (i.targetOwner >>> 0)) >>> 0;
          bits ^= bits >>> 16; bits = Math.imul(bits, 0x7feb352d) >>> 0; bits ^= bits >>> 15;
          const phase = Math.PI * 2 * (bits & 65535) / 65535;
          const extraSec = Math.max(0, distance / prof.planningSpeed - 1);
          const targetSpd = mag(targetVelFn(age));
          const vNorm = targetSpd * 0.001;
          const speedBlur = 3.5 + targetSpd * 0.0025 + 2.2 * vNorm * vNorm;
          const radius = 0.003 * distance * (1 + 0.2 * extraSec) + speedBlur;
          return add(add(pos, mul(lateral, radius * Math.sin(age * 0.7 + phase))), mul(up, radius * 0.6 * Math.sin(age * 0.47 - phase)));
        };
        const hadPrev = i.seekerHasObservation;
        const priorVel = i.seekerVelocity;
        const prevInterval = i.seekerElapsed + step;
        i.seekerPosition = measurement(currentAge);
        const earlier = Math.max(0, currentAge - 0.12);
        const sample = currentAge - earlier;
        i.seekerVelocity = sample > 0.001 ? mul(sub(i.seekerPosition, measurement(earlier)), 1 / sample) : targetVelFn(currentAge);
        if (hadPrev && prevInterval > 0.001) {
          let acc = mul(sub(i.seekerVelocity, priorVel), 1 / prevInterval);
          const accSq = dot3(acc, acc);
          if (accSq > 250 * 250) acc = mul(acc, 250 / Math.sqrt(accSq));
          i.seekerAcceleration = acc;
        } else {
          i.seekerAcceleration = v3(0, 0, 0);
        }
        i.seekerTimer = i.seekerInterval;
        i.seekerElapsed = 0;
        i.seekerHasObservation = true;
      } else {
        i.seekerElapsed += step;
      }
      targetVelocity = i.seekerVelocity;
      observed = add(i.seekerPosition, mul(targetVelocity, i.seekerElapsed));
    }
    const speed = mag(i.velocity);
    const relPos = sub(observed, i.position);
    const distance = mag(relPos);
    const closing = distance > 0.001 ? -dot3(targetVelocity, relPos) / distance : 0;
    const lead = clamp(0.95 * distance / Math.max(400, speed + closing), 0, 2);
    let aim = tracking ? add(observed, mul(targetVelocity, lead)) : i.target;
    if (tracking && i.seekerHasObservation) {
      const disp = mag(targetVelocity) * i.seekerInterval / 100;
      const conf = 1 / (1 + disp * disp);
      const horizon = Math.min(0.6, lead + i.seekerElapsed);
      aim = add(aim, mul(i.seekerAcceleration, conf * 0.5 * horizon * horizon));
    }
    if (tracking) {
      aim = add(aim, patriotApproachOffset(i.serial, ((i.targetOwner >>> 0) ^ (i.targetShot >>> 0)) >>> 0, i.position, aim, seaFloorY));
      aim.y = Math.max(seaFloorY + 2, aim.y);
    }
    const oldVel = i.velocity;
    if (tracking || !i.targetOwner) {
      i.velocity = turnToward(i.velocity, sub(aim, i.position), Math.min(3, 130 * 9.81 / Math.max(speed, 0.001)) * step);
    }
    const corr = sub(i.velocity, oldVel);
    const visCorr = Math.max(8, speed * 0.02);
    i.diverting = dot3(corr, corr) > visCorr * visCorr;
    if (i.diverting) {
      i.divertExhaust = mul(corr, -1);
      i.divertSteps++;
    }
    if (!patriotMotorActive(i.age) && i.age >= 5) {
      const decay = Math.exp(-0.14 * step);
      i.velocity = add(mul(i.velocity, decay), v3(0, -9.81 * step, 0));
      const postSq = dot3(i.velocity, i.velocity);
      if (postSq > 0.001 && postSq < 120 * 120) i.velocity = mul(i.velocity, 120 / Math.sqrt(postSq));
    } else {
      const baseAcc = i.age < 2.5 ? prof.boostAcceleration : ((i.age >= 4 && i.age < 5) ? prof.sustainAcceleration : 0);
      const acc = baseAcc * i.accelerationScale;
      const maxSpd = prof.maxSpeed * i.speedScale;
      const nextSpd = speed > maxSpd ? Math.max(maxSpd, speed - 350 * step) : Math.min(maxSpd, speed + acc * step);
      if (dot3(i.velocity, i.velocity) > 0.001) i.velocity = mul(safeNorm3(i.velocity, v3(0, 1, 0)), nextSpd);
    }
    i.visualPreviousPosition = { ...i.position };
    i.position = add(i.position, mul(i.velocity, step));
    i.age = Math.min(i.duration, i.age + step);
    i.simulationDebt = remaining;
    if (tracking) {
      const currentAge = Math.max(0, targetAge - remaining);
      const actualPos = targetPosFn(currentAge);
      const actualVel = targetVelFn(currentAge);
      const relTrue = sub(actualPos, i.position);
      const trueDist = mag(relTrue);
      if (Number.isFinite(trueDist)) {
        i.minTargetRange = Math.min(i.minTargetRange, trueDist);
        const rr = dot3(sub(actualVel, i.velocity), relTrue);
        const passedCpa = i.age >= 0.45 && i.minTargetRange < 260 && trueDist > i.minTargetRange + 35 && rr > 0;
        const passedBehind = i.age >= 1.25 && rr > 0 && dot3(relTrue, i.velocity) < 0;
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
  }
}

export function simulatePatriotIntercept(defensePos, threatStart, threatType, threatDur, threatVar, samVar, forceMiss = false, serial = 7) {
  const launchDelay = 0.25;
  const missBias = forceMiss ? v3(210, 110, -120) : v3(0, 0, 0);
  const posFn = (age) => {
    const p = position(threatType, threatStart, defensePos, clamp(age / Math.max(0.01, threatDur), 0, 1), threatDur, threatVar);
    return add(p, missBias);
  };
  const velFn = (age) => {
    const h = 0.015;
    const a0 = Math.max(0, age - h);
    const a1 = Math.min(threatDur, age + h);
    return a1 - a0 > 1e-4 ? mul(sub(posFn(a1), posFn(a0)), 1 / (a1 - a0)) : v3(0, 0, 0);
  };
  const sam = initializePatriot({
    serial,
    targetOwner: 2,
    targetShot: 11,
    launch: defensePos,
    launchVelocity: v3(0, 0, 0),
    target: posFn(launchDelay),
    configSpeed: samVar.configuredSpeed || 1,
    configAccel: samVar.configuredAcceleration || 1,
  }, posFn(launchDelay));

  const dt = 0.025;
  const samPath = [{
    t: launchDelay,
    pos: { ...sam.position },
    vel: { ...sam.velocity },
    motorOn: true,
    diverting: false,
    divertExhaust: v3(0, 0, 0),
  }];
  let intercepted = false;
  let samEndTime = threatDur;
  let samEndPt = { ...defensePos };
  let lastDivertHold = 0;
  let lastDivertVec = v3(0, 0, 0);

  for (let step = 0; step < 360; ++step) {
    const tSec = launchDelay + (step + 1) * dt;
    if (tSec > threatDur) break;
    advancePatriot(sam, dt, true, tSec, posFn, velFn, 0);
    if (sam.diverting) {
      lastDivertHold = 0.14;
      lastDivertVec = safeNorm3(sam.divertExhaust, v3(1, 0, 0));
    } else if (lastDivertHold > 0) {
      lastDivertHold = Math.max(0, lastDivertHold - dt);
    }
    samPath.push({
      t: tSec,
      pos: { ...sam.position },
      vel: { ...sam.velocity },
      motorOn: patriotMotorActive(sam.age),
      diverting: sam.diverting || lastDivertHold > 0,
      divertExhaust: lastDivertHold > 0 ? { ...lastDivertVec } : v3(0, 0, 0),
    });
    const trueThreat = position(threatType, threatStart, defensePos, clamp(tSec / Math.max(0.01, threatDur), 0, 1), threatDur, threatVar);
    const hitDist = mag(sub(trueThreat, sam.position));
    if (!forceMiss && hitDist < 78) {
      intercepted = true;
      samEndTime = tSec;
      samEndPt = { ...sam.position };
      break;
    }
    if (sam.lostTargetTime > 0 && sam.missCoastTime > 0.35) {
      samEndTime = tSec;
      samEndPt = { ...sam.position };
      break;
    }
  }
  return {
    threatType,
    threatDur,
    intercepted,
    samEndPt,
    samEndTime,
    samDur: Math.max(0.1, samEndTime - launchDelay),
    launchDelay,
    samPath,
    divertSteps: sam.divertSteps,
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
