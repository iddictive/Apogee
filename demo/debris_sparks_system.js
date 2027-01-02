// Apogee Wave-A GPU-Instanced Supersonic Sparks, Ablative Embers & Tumbling 3D Debris Chunks
// - Draw Call 1: MAX_SPARKS = 2048 ring-buffer GPU-instanced velocity-stretched HDR SDF capsules
//   (H2K kinetic intercept momentum shower aligned cos >= 0.90 to m_T*v_T + m_M*v_M,
//    reentry ablative sparks peeling off heatshield, and blast shrapnel — ZERO THREE.LineSegments!)
// - Draw Call 2: MAX_CHUNKS = 128 tumbling lit metallic fuselage/fin debris chunks triggering
//   secondary water splashes on ocean entry (y <= 0)
// - 100% deterministic seeded PRNG (zero Math.random()), zero runtime shader stalls

import * as THREE from 'three';
import { WarheadKind } from './missile_math.js?v=28';

export const MAX_SPARKS = 2048;
export const MAX_CHUNKS = 128;

// ============================================================================
// Deterministic Seeded PRNG (zero Math.random)
// ============================================================================
function hashU32(x) {
  let h = (x >>> 0) || 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function createMulberry32(seed) {
  let a = hashU32(Math.floor((Number.isFinite(seed) ? seed : 1) * 1664525) ^ 0x6d2b79f5);
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function readVec3(v, fx = 0, fy = 0, fz = 0) {
  if (!v) return { x: fx, y: fy, z: fz };
  if (Array.isArray(v)) {
    return {
      x: Number.isFinite(v[0]) ? v[0] : fx,
      y: Number.isFinite(v[1]) ? v[1] : fy,
      z: Number.isFinite(v[2]) ? v[2] : fz,
    };
  }
  return {
    x: Number.isFinite(v.x) ? v.x : fx,
    y: Number.isFinite(v.y) ? v.y : fy,
    z: Number.isFinite(v.z) ? v.z : fz,
  };
}

function sampleWind(windFn, alt = 0) {
  if (typeof windFn === 'function') {
    const w = windFn(alt);
    if (Array.isArray(w)) return [Number.isFinite(w[0]) ? w[0] : 0, Number.isFinite(w[1]) ? w[1] : 0];
    if (w) return [Number.isFinite(w.x) ? w.x : 0, Number.isFinite(w.z) ? w.z : (Number.isFinite(w.y) ? w.y : 0)];
  } else if (Array.isArray(windFn)) {
    return [Number.isFinite(windFn[0]) ? windFn[0] : 0, Number.isFinite(windFn[1]) ? windFn[1] : 0];
  } else if (windFn && typeof windFn === 'object') {
    return [
      Number.isFinite(windFn.x) ? windFn.x : 0,
      Number.isFinite(windFn.z) ? windFn.z : (Number.isFinite(windFn.y) ? windFn.y : 0),
    ];
  }
  return [4.5, 2.6];
}

function buildOrthonormalBasis(dir) {
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const zx = dir.x / len;
  const zy = dir.y / len;
  const zz = dir.z / len;
  const rx = Math.abs(zy) < 0.9 ? 0 : 1;
  const ry = Math.abs(zy) < 0.9 ? 1 : 0;
  const rz = 0;
  let ux = zy * rz - zz * ry;
  let uy = zz * rx - zx * rz;
  let uz = zx * ry - zy * rx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;
  const vx = zy * uz - zz * uy;
  const vy = zz * ux - zx * uz;
  const vz = zx * uy - zy * ux;
  return { ux, uy, uz, vx, vy, vz, zx, zy, zz };
}

function travelDistJS(t, d) {
  const dt = d * t;
  if (dt < 0.02) return t * (1 - 0.5 * dt + dt * dt / 6);
  return (1 - Math.exp(-dt)) / d;
}

function gravDispJS(t, d) {
  const dt = d * t;
  if (dt < 0.02) return 0.5 * t * t * (1 - dt / 3);
  return (t - travelDistJS(t, d)) / d;
}

// ============================================================================
// GLSL 300 es GPU-Instanced Velocity-Stretched HDR SDF Capsule Sparks
// ============================================================================
export const SPARKS_INSTANCED_VS = /* glsl */ `
precision highp float;

in vec3 aOrigin;
in vec3 aVel;
in vec3 aBouncePos;
in vec3 aBounceVel;
in vec4 aTiming;   // (spawnTime, life, tBounceRel, reserved)
in vec4 aPhysics;  // (drag, gravEff, windScale, swirlAmp)
in vec4 aStyle;    // (size, heat, modeKind, seed)

uniform float uTime;
uniform vec2 uWindXZ;
uniform vec2 uViewport;
uniform float uDpr;

out vec2 vLocalCoord;
out vec2 vLocalQuad;
out vec4 vCapsule;   // (segLenPx, coreRadiusPx, padPx, ageNorm)
out vec4 vColorMeta; // (temp, intensity, modeKind, seed)
out float vBounceFlash;
out float vAlpha;

float sparkTravel(float t, float d) {
  float dt = d * t;
  if (dt < 0.02) return t * (1.0 - 0.5 * dt + dt * dt * 0.1666667);
  return (1.0 - exp(-dt)) / d;
}

float sparkGravDisp(float t, float d) {
  float dt = d * t;
  if (dt < 0.02) return 0.5 * t * t * (1.0 - dt * 0.3333333);
  return (t - sparkTravel(t, d)) / d;
}

vec3 evalDragPos(vec3 p0, vec3 v0, float lt, float drag, float gravEff, vec2 windXZ, float windScale) {
  float d = max(drag, 0.001);
  float tr = sparkTravel(lt, d);
  float gd = sparkGravDisp(lt, d);
  float wl = max(0.0, lt - tr);
  return p0 + v0 * tr + vec3(windXZ.x * windScale * wl, gravEff * gd, windXZ.y * windScale * wl);
}

vec3 evalDragVel(vec3 v0, float lt, float drag, float gravEff, vec2 windXZ, float windScale) {
  float d = max(drag, 0.001);
  float e = exp(-d * lt);
  float tr = sparkTravel(lt, d);
  return v0 * e + vec3(windXZ.x * windScale * (1.0 - e), gravEff * tr, windXZ.y * windScale * (1.0 - e));
}

vec3 evalSparkPos(float t, float tBounce, float drag, float gravEff, float windScale, float swirlAmp, float seed) {
  vec3 basePos = (t < tBounce)
    ? evalDragPos(aOrigin, aVel, t, drag, gravEff, uWindXZ, windScale)
    : evalDragPos(aBouncePos, aBounceVel, t - tBounce, drag, gravEff, uWindXZ, windScale);
  if (swirlAmp > 0.0001) {
    float ramp = smoothstep(0.0, 0.30, t);
    float ph = seed * 6.2831853;
    float fq = mix(1.15, 2.45, fract(seed * 7.31));
    basePos += vec3(sin(t * fq + ph), 0.25 * sin(t * fq * 1.4 + ph * 1.7), cos(t * fq * 0.9 + ph * 1.3)) * (swirlAmp * ramp);
  }
  return basePos;
}

void main() {
  float spawnT = aTiming.x;
  float life = max(aTiming.y, 0.001);
  float tBounce = aTiming.z;
  float t = uTime - spawnT;

  if (t <= 0.0 || t >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocalCoord = vec2(0.0);
    vLocalQuad = vec2(0.0);
    vCapsule = vec4(0.0);
    vColorMeta = vec4(0.0);
    vBounceFlash = 0.0;
    vAlpha = 0.0;
    return;
  }

  float drag = max(aPhysics.x, 0.001);
  float gravEff = aPhysics.y;
  float windScale = aPhysics.z;
  float swirlAmp = aPhysics.w;

  float baseSize = max(aStyle.x, 0.02);
  float birthHeat = aStyle.y;
  float kind = aStyle.z;
  float seed = aStyle.w;
  float ageNorm = clamp(t / life, 0.0, 1.0);
  float segStart = (t >= tBounce) ? tBounce : 0.0;

  // Exposure window tuned per physical spark mode
  float exposureDt;
  if (kind < 0.5) {
    exposureDt = mix(0.022, 0.052, fract(seed * 13.7)); // Mode 0: H2K hypervelocity kinetic fragments
  } else if (kind < 1.5) {
    exposureDt = mix(0.018, 0.044, fract(seed * 11.3)); // Mode 1: Reentry ablative sparks
  } else if (kind < 2.75) {
    exposureDt = mix(0.028, 0.068, fract(seed * 17.9)); // Mode 2: HE / Focused blast shrapnel
  } else {
    exposureDt = mix(0.016, 0.036, fract(seed * 23.1)); // Mode 3: Thermobaric / Nuclear embers
  }

  float tTail = max(segStart, t - exposureDt);
  vec3 posHead = evalSparkPos(t, tBounce, drag, gravEff, windScale, swirlAmp, seed);
  vec3 posTail = evalSparkPos(tTail, tBounce, drag, gravEff, windScale, swirlAmp, seed);

  if (t - tTail < 0.0008) {
    vec3 vNow = (t < tBounce)
      ? evalDragVel(aVel, t, drag, gravEff, uWindXZ, windScale)
      : evalDragVel(aBounceVel, t - tBounce, drag, gravEff, uWindXZ, windScale);
    posTail = posHead - vNow * min(exposureDt, 0.016);
  }

  // View-space near-plane clip prevents fly-by inverted stretches
  vec4 vH = viewMatrix * vec4(posHead, 1.0);
  vec4 vT = viewMatrix * vec4(posTail, 1.0);
  const float NEAR_Z = -0.35;
  if (vH.z > NEAR_Z && vT.z > NEAR_Z) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    vLocalCoord = vec2(0.0);
    vLocalQuad = vec2(0.0);
    vCapsule = vec4(0.0);
    vColorMeta = vec4(0.0);
    vBounceFlash = 0.0;
    return;
  }
  if (vT.z > NEAR_Z && vH.z <= NEAR_Z) {
    float frac = clamp((NEAR_Z - vH.z) / max(vT.z - vH.z, 1e-5), 0.0, 1.0);
    vT = mix(vH, vT, frac);
  } else if (vH.z > NEAR_Z && vT.z <= NEAR_Z) {
    float frac = clamp((NEAR_Z - vT.z) / max(vH.z - vT.z, 1e-5), 0.0, 1.0);
    vH = mix(vT, vH, frac);
  }

  vec4 clipH = projectionMatrix * vH;
  vec4 clipT = projectionMatrix * vT;
  if (min(clipH.w, clipT.w) < 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    vLocalCoord = vec2(0.0);
    vLocalQuad = vec2(0.0);
    vCapsule = vec4(0.0);
    vColorMeta = vec4(0.0);
    vBounceFlash = 0.0;
    return;
  }

  vec2 vp = max(uViewport, vec2(1.0));
  vec2 ndcH = clipH.xy / clipH.w;
  vec2 ndcT = clipT.xy / clipT.w;
  vec2 segPx = (ndcH - ndcT) * vp * 0.5;
  float rawLenPx = length(segPx);
  vec2 axis = rawLenPx > 0.001 ? (segPx / rawLenPx) : vec2(0.0, 1.0);
  vec2 side = vec2(-axis.y, axis.x);

  float maxStreakPx = vp.y * 0.26;
  float segLenPx = min(rawLenPx, maxStreakPx);
  float tClipFrac = rawLenPx > 0.001 ? (segLenPx / rawLenPx) : 0.0;

  float bounceFlash = (t >= tBounce && tBounce < life) ? exp(-(t - tBounce) / 0.055) : 0.0;
  float coolExp = (kind < 0.5) ? 1.55 : (kind < 1.5) ? 1.25 : (kind < 2.75) ? 1.95 : 0.90;
  float temp = clamp(pow(max(1.0 - ageNorm, 0.0), coolExp) + bounceFlash * 0.28, 0.0, 1.15);

  float birthFade = smoothstep(0.0, 0.012, t);
  float endFade = smoothstep(0.0, 0.26, clamp((life - t) / life, 0.0, 1.0));

  float dprScale = clamp(uDpr, 1.0, 2.5);
  float worldRadiusPx = baseSize * abs(projectionMatrix[1][1]) * vp.y * 0.5 / max(clipH.w, 0.25);
  float minRadiusPx = mix(0.68, 0.92, clamp(temp, 0.0, 1.0)) * mix(1.0, 1.22, dprScale - 1.0);
  float maxRadiusPx = (kind < 0.5 ? 2.45 : 2.10) * dprScale;
  float coreRadiusPx = max(minRadiusPx, min(worldRadiusPx, maxRadiusPx));
  coreRadiusPx *= (1.0 + bounceFlash * 0.30) * mix(0.55, 1.0, endFade);

  float haloR = coreRadiusPx * 0.60;
  float padPx = max(haloR * 6.4, coreRadiusPx * 5.0) + 4.0 * dprScale;

  float uAlong = mix(-padPx, segLenPx + padPx, position.y * 0.5 + 0.5);
  float uAcross = position.x * padPx;

  float depthLerp = segLenPx > 0.001 ? clamp(uAlong / segLenPx, 0.0, 1.0) : 1.0;
  float clipZ = mix(mix(clipH.z, clipT.z, tClipFrac), clipH.z, depthLerp);
  float clipW = mix(mix(clipH.w, clipT.w, tClipFrac), clipH.w, depthLerp);

  vec2 headPx = ndcH * vp * 0.5;
  vec2 ptPx = headPx - axis * (segLenPx - uAlong) + side * uAcross;
  gl_Position = vec4((ptPx / (vp * 0.5)) * clipW, clipZ, clipW);

  float intensity = birthHeat * mix(0.28, 1.0, clamp(temp, 0.0, 1.0)) * (0.35 + 0.65 * endFade) * (1.0 + bounceFlash * 0.45);

  vLocalCoord = vec2(uAlong, uAcross);
  vLocalQuad = position.xy;
  vCapsule = vec4(segLenPx, coreRadiusPx, padPx, ageNorm);
  vColorMeta = vec4(clamp(temp, 0.0, 1.0), intensity, kind, seed);
  vBounceFlash = bounceFlash;
  vAlpha = birthFade * endFade;
}
`;

export const SPARKS_INSTANCED_FS = /* glsl */ `
precision highp float;

in vec2 vLocalCoord;
in vec2 vLocalQuad;
in vec4 vCapsule;
in vec4 vColorMeta;
in float vBounceFlash;
in float vAlpha;

out vec4 fragColor;

uniform float uTime;

// Blackbody cooling 6500 K -> 1200 K calibrated for selective HDR bloom (threshold 1.25)
vec3 sparkBlackbody(float temp, float kind, float seed) {
  float t = clamp(temp, 0.0, 1.0);
  if (kind < 0.5) {
    // Mode 0: H2K Kinetic Intercept Shower (blue-white hypervelocity plasma -> white-gold -> molten orange)
    float isBlueHot = step(0.58, fract(seed * 17.3));
    vec3 cCold = vec3(1.10, 0.16, 0.02);
    vec3 cMid  = vec3(2.80, 1.15, 0.18);
    vec3 cWarm = mix(vec3(3.80, 2.75, 1.45), vec3(2.40, 3.30, 4.60), isBlueHot);
    vec3 cHot  = mix(vec3(4.80, 3.80, 2.30), vec3(3.60, 4.40, 5.80), isBlueHot);
    vec3 col = mix(cCold, cMid, smoothstep(0.0, 0.36, t));
    col = mix(col, cWarm, smoothstep(0.32, 0.72, t));
    col = mix(col, cHot, smoothstep(0.68, 1.0, t));
    return col;
  }
  if (kind < 1.5) {
    // Mode 1: Reentry Ablative Sparks (blinding white-gold heatshield -> orange-crimson slipstream)
    vec3 cCold = vec3(1.25, 0.18, 0.02);
    vec3 cMid  = vec3(2.65, 0.88, 0.10);
    vec3 cWarm = vec3(3.90, 2.40, 0.85);
    vec3 cHot  = vec3(4.80, 3.65, 2.15);
    vec3 col = mix(cCold, cMid, smoothstep(0.0, 0.38, t));
    col = mix(col, cWarm, smoothstep(0.34, 0.72, t));
    col = mix(col, cHot, smoothstep(0.68, 1.0, t));
    return col;
  }
  if (kind > 2.25 && kind < 2.75) {
    // Mode 2.5: Focused Jet cyan-white plasma + molten copper slag
    float isCyan = step(0.45, fract(seed * 19.1));
    vec3 cCold = vec3(1.20, 0.16, 0.02);
    vec3 cWarm = mix(vec3(3.80, 2.15, 0.65), vec3(1.40, 3.60, 5.20), isCyan);
    vec3 cHot  = mix(vec3(4.60, 3.80, 2.20), vec3(2.80, 4.50, 5.80), isCyan);
    vec3 col = mix(cCold, cWarm, smoothstep(0.0, 0.58, t));
    return mix(col, cHot, smoothstep(0.55, 1.0, t));
  }
  // Mode 2 & 3: HE / Cluster / Thermo / Nuclear fragmentation & convective embers
  vec3 cCold = vec3(1.15, 0.14, 0.018);
  vec3 cMid  = vec3(2.55, 0.82, 0.09);
  vec3 cWarm = vec3(3.85, 2.45, 0.88);
  vec3 cHot  = vec3(4.80, 3.60, 2.00);
  vec3 col = mix(cCold, cMid, smoothstep(0.0, 0.36, t));
  col = mix(col, cWarm, smoothstep(0.32, 0.70, t));
  col = mix(col, cHot, smoothstep(0.68, 1.0, t));
  return col;
}

void main() {
  if (vAlpha <= 0.0001) discard;

  float segLen = vCapsule.x;
  float coreR = max(vCapsule.y, 0.38);
  float padPx = max(vCapsule.z, 1.0);
  float temp = vColorMeta.x;
  float intensity = vColorMeta.y;
  float kind = vColorMeta.z;
  float seed = vColorMeta.w;

  // Asymptotic quad border taper guarantees 0.000 strictly before edge (zero hard box rim!)
  float sideFade = 1.0 - smoothstep(0.64, 0.94, abs(vLocalQuad.x));
  float endDistPx = min(vLocalCoord.x + padPx, (segLen + padPx) - vLocalCoord.x);
  float endFade = smoothstep(padPx * 0.04, padPx * 0.34, endDistPx);
  float edgeFade = sideFade * endFade;
  if (edgeFade <= 0.00005) discard;

  float s = segLen > 0.01 ? clamp(vLocalCoord.x / segLen, 0.0, 1.0) : 1.0;
  float taper = (segLen > 1.5) ? mix(0.20, 1.0, pow(s, 0.72)) : 1.0;
  float localR = coreR * taper;

  float qx = clamp(vLocalCoord.x, 0.0, segLen);
  float d = length(vec2(vLocalCoord.x - qx, vLocalCoord.y));
  float dHead = length(vec2(vLocalCoord.x - segLen, vLocalCoord.y));
  float aa = max(fwidth(d), 0.35);

  // Anti-aliased SDF needle core + delicate tight halo
  float coreMask = 1.0 - smoothstep(max(0.0, localR * 0.32 - aa), localR * 0.82 + aa, d);
  float innerGlow = exp(-(d * d) / max(localR * localR * 0.92, 0.25)) * 0.44;
  float outerHalo = exp(-d / max(coreR * 0.60, 0.48)) * 0.16;
  float headTip = exp(-(dHead * dHead) / max(coreR * coreR * 0.72, 0.24)) * (0.44 + 0.46 * vBounceFlash);

  float tailEnv = (segLen > 1.5) ? (pow(s, 1.75) * smoothstep(0.0, 0.12, s)) : 1.0;
  float flickerFreq = (kind < 0.5) ? 38.0 : (kind < 1.5) ? 28.0 : 22.0;
  float flicker = 0.80 + 0.20 * sin(uTime * flickerFreq + seed * 47.3 - vLocalCoord.x * 0.34);
  float streakDim = mix(1.0, 0.70, smoothstep(16.0, 140.0, segLen));

  float localTemp = clamp(temp * mix(0.45, 1.0, pow(s, 0.58)) + headTip * 0.22, 0.0, 1.0);
  vec3 col = sparkBlackbody(localTemp, kind, seed);

  float shape = (coreMask * 1.08 + innerGlow + outerHalo * (0.45 + 0.55 * temp)) * tailEnv * streakDim + headTip * 0.65;
  float alpha = clamp(shape * vAlpha * flicker * edgeFade, 0.0, 1.0);
  if (alpha <= 0.00005) discard;

  vec3 hdr = col * intensity * (0.45 + 0.65 * coreMask + headTip * 0.40) * edgeFade;
  fragColor = vec4(hdr, alpha);
}
`;

// ============================================================================
// Procedural Jagged Metallic Aerospace Fuselage Shard Geometry + PBR Maps
// (Beveled irregular bent plate/fin fragment — zero raw BoxGeometry!)
// ============================================================================
function buildJaggedFuselageChunkGeometry() {
  // 10-vertex beveled jagged titanium skin plate / torn fin shard
  const positions = new Float32Array([
    // Outer titanium skin face (z = +0.16, slightly cambered)
    -0.85, -0.34,  0.14,  // 0
     0.78, -0.46,  0.18,  // 1
     0.96,  0.12,  0.15,  // 2
     0.22,  0.54,  0.19,  // 3
    -0.68,  0.38,  0.13,  // 4
    // Inner charred backing face (z = -0.14, inset slightly for machined bevel)
    -0.78, -0.28, -0.12,  // 5
     0.70, -0.38, -0.14,  // 6
     0.86,  0.08, -0.11,  // 7
     0.18,  0.46, -0.15,  // 8
    -0.60,  0.32, -0.11,  // 9
  ]);

  const uvs = new Float32Array([
    0.05, 0.15,  0.88, 0.08,  0.96, 0.56,  0.56, 0.94,  0.12, 0.82,
    0.10, 0.20,  0.84, 0.14,  0.92, 0.54,  0.54, 0.88,  0.16, 0.78,
  ]);

  const indices = new Uint16Array([
    // Front face (CCW)
    0, 1, 2,  0, 2, 3,  0, 3, 4,
    // Back face (CCW)
    5, 7, 6,  5, 8, 7,  5, 9, 8,
    // Beveled torn perimeter walls
    0, 5, 6,  0, 6, 1,
    1, 6, 7,  1, 7, 2,
    2, 7, 8,  2, 8, 3,
    3, 8, 9,  3, 9, 4,
    4, 9, 5,  4, 5, 0,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildScorchedMetalMaps() {
  const size = 128;
  const roughData = new Uint8Array(size * size * 4);
  const bumpData = new Uint8Array(size * size * 4);
  const rng = createMulberry32(0x7f4a7c15);

  for (let y = 0; y < size; y++) {
    const streakBase = rng() * 0.18;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const micro = rng();
      // Directional brushed titanium grain + scorched carbon soot patches
      const seam = (y % 32 === 0 || x % 48 === 0) ? 0.22 : 0.0;
      const rough = clamp(0.32 + streakBase + micro * 0.26 + seam, 0.18, 0.92);
      const bump = clamp(0.50 + (micro - 0.5) * 0.34 - seam * 0.9, 0.05, 0.98);
      const rv = Math.round(rough * 255);
      const bv = Math.round(bump * 255);
      roughData[idx] = rv;
      roughData[idx + 1] = rv;
      roughData[idx + 2] = rv;
      roughData[idx + 3] = 255;
      bumpData[idx] = bv;
      bumpData[idx + 1] = bv;
      bumpData[idx + 2] = bv;
      bumpData[idx + 3] = 255;
    }
  }

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.needsUpdate = true;

  const bumpMap = new THREE.DataTexture(bumpData, size, size, THREE.RGBAFormat);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.needsUpdate = true;

  return { roughnessMap, bumpMap };
}

// ============================================================================
// Main Factory Export: createDebrisSparksSystem()
// ============================================================================
export function createDebrisSparksSystem() {
  const group = new THREE.Group();
  group.name = 'ApogeeDebrisSparksGroup';

  // --------------------------------------------------------------------------
  // Draw Call 1: MAX_SPARKS = 2048 Ring-Buffer GPU-Instanced HDR SDF Capsules
  // --------------------------------------------------------------------------
  const sparkGeo = new THREE.InstancedBufferGeometry();
  sparkGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)
  );
  sparkGeo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1));

  const aOriginArr = new Float32Array(MAX_SPARKS * 3);
  const aVelArr = new Float32Array(MAX_SPARKS * 3);
  const aBouncePosArr = new Float32Array(MAX_SPARKS * 3);
  const aBounceVelArr = new Float32Array(MAX_SPARKS * 3);
  const aTimingArr = new Float32Array(MAX_SPARKS * 4);
  const aPhysicsArr = new Float32Array(MAX_SPARKS * 4);
  const aStyleArr = new Float32Array(MAX_SPARKS * 4);

  for (let i = 0; i < MAX_SPARKS; i++) {
    aTimingArr[i * 4] = -1000.0;
    aTimingArr[i * 4 + 1] = 0.01;
    aTimingArr[i * 4 + 2] = 999.0;
  }

  const aOriginAttr = new THREE.InstancedBufferAttribute(aOriginArr, 3);
  const aVelAttr = new THREE.InstancedBufferAttribute(aVelArr, 3);
  const aBouncePosAttr = new THREE.InstancedBufferAttribute(aBouncePosArr, 3);
  const aBounceVelAttr = new THREE.InstancedBufferAttribute(aBounceVelArr, 3);
  const aTimingAttr = new THREE.InstancedBufferAttribute(aTimingArr, 4);
  const aPhysicsAttr = new THREE.InstancedBufferAttribute(aPhysicsArr, 4);
  const aStyleAttr = new THREE.InstancedBufferAttribute(aStyleArr, 4);

  aOriginAttr.setUsage(THREE.DynamicDrawUsage);
  aVelAttr.setUsage(THREE.DynamicDrawUsage);
  aBouncePosAttr.setUsage(THREE.DynamicDrawUsage);
  aBounceVelAttr.setUsage(THREE.DynamicDrawUsage);
  aTimingAttr.setUsage(THREE.DynamicDrawUsage);
  aPhysicsAttr.setUsage(THREE.DynamicDrawUsage);
  aStyleAttr.setUsage(THREE.DynamicDrawUsage);

  sparkGeo.setAttribute('aOrigin', aOriginAttr);
  sparkGeo.setAttribute('aVel', aVelAttr);
  sparkGeo.setAttribute('aBouncePos', aBouncePosAttr);
  sparkGeo.setAttribute('aBounceVel', aBounceVelAttr);
  sparkGeo.setAttribute('aTiming', aTimingAttr);
  sparkGeo.setAttribute('aPhysics', aPhysicsAttr);
  sparkGeo.setAttribute('aStyle', aStyleAttr);
  sparkGeo.instanceCount = MAX_SPARKS;

  const sparkMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SPARKS_INSTANCED_VS,
    fragmentShader: SPARKS_INSTANCED_FS,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uWindXZ: { value: new THREE.Vector2(4.5, 2.6) },
      uViewport: { value: new THREE.Vector2(1440, 900) },
      uDpr: { value: 2.0 },
    },
  });

  const sparkMesh = new THREE.Mesh(sparkGeo, sparkMat);
  sparkMesh.name = 'ApogeeInstancedHdrSparks';
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 22;

  const _vpSize = new THREE.Vector2();
  sparkMesh.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(_vpSize);
    sparkMat.uniforms.uViewport.value.set(Math.max(1, _vpSize.x), Math.max(1, _vpSize.y));
    sparkMat.uniforms.uDpr.value = clamp(renderer.getPixelRatio ? renderer.getPixelRatio() : 1.0, 1.0, 2.5);
  };
  group.add(sparkMesh);

  // --------------------------------------------------------------------------
  // Draw Call 2: MAX_CHUNKS = 128 Tumbling Lit Metallic Fuselage Debris Chunks
  // --------------------------------------------------------------------------
  const chunkGeo = buildJaggedFuselageChunkGeometry();
  const { roughnessMap: chunkRoughMap, bumpMap: chunkBumpMap } = buildScorchedMetalMaps();
  const chunkMat = new THREE.MeshStandardMaterial({
    color: 0xbec6cf,
    metalness: 0.78,
    roughness: 0.44,
    roughnessMap: chunkRoughMap,
    bumpMap: chunkBumpMap,
    bumpScale: 0.06,
  });

  const chunkMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, MAX_CHUNKS);
  chunkMesh.name = 'ApogeeTumblingFuselageChunks';
  chunkMesh.frustumCulled = false;
  chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chunkMesh.castShadow = false;
  chunkMesh.receiveShadow = false;

  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const _chunkMat4 = new THREE.Matrix4();
  const _chunkQuat = new THREE.Quaternion();
  const _chunkEuler = new THREE.Euler();
  const _chunkPos = new THREE.Vector3();
  const _chunkScale = new THREE.Vector3();
  const _chunkColor = new THREE.Color();

  const chunks = Array.from({ length: MAX_CHUNKS }, (_, i) => {
    chunkMesh.setMatrixAt(i, _zeroMat);
    chunkMesh.setColorAt(i, _chunkColor.setRGB(0.28, 0.30, 0.34));
    return {
      active: false,
      px: 0, py: 0, pz: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      wx: 0, wy: 0, wz: 0,
      sx: 1, sy: 1, sz: 1,
      drag: 0.14,
      age: 0,
      life: 6.0,
      scaleMag: 1.0,
    };
  });
  chunkMesh.instanceMatrix.needsUpdate = true;
  if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
  group.add(chunkMesh);

  let simTime = 0.0;
  let sparkCursor = 0;
  let sparkDirty = false;
  let chunkCursor = 0;
  let eventSeq = 1;
  let warmedUp = false;
  const _hitPosBuf = new THREE.Vector3();
  const _hitVelBuf = new THREE.Vector3();

  function writeSpark(
    ox, oy, oz, vx, vy, vz,
    spawnTime, life, drag, gravEff, windScale, swirlAmp,
    size, heat, modeKind, sparkSeed, allowWaterSkip = false, rng = null
  ) {
    let tBounce = life + 10.0;
    let bx = ox, by = oy, bz = oz;
    let bvx = vx, bvy = vy, bvz = vz;
    let effLife = life;

    // Analytical water-surface intersection (y <= 0): shallow skimmers skip once, steep ones quench!
    if (oy > 0.1 && (vy < 0 || gravEff < -0.5)) {
      const steps = 16;
      const dtS = life / steps;
      let prevY = oy;
      let prevT = 0;
      for (let s = 1; s <= steps; s++) {
        const ts = s * dtS;
        const tr = travelDistJS(ts, drag);
        const gd = gravDispJS(ts, drag);
        const curY = oy + vy * tr + gravEff * gd;
        if (curY <= 0.0 && prevY > 0.0) {
          const frac = prevY / Math.max(prevY - curY, 1e-5);
          const hitT = prevT + (ts - prevT) * frac;
          const hTr = travelDistJS(hitT, drag);
          const hGd = gravDispJS(hitT, drag);
          const e = Math.exp(-drag * hitT);
          const hVx = vx * e;
          const hVy = vy * e + gravEff * hTr;
          const hVz = vz * e;
          const hSpd = Math.hypot(hVx, hVy, hVz) || 1;
          const grazing = Math.abs(hVy) / hSpd;
          if (allowWaterSkip && grazing < 0.42 && hSpd > 18.0) {
            tBounce = hitT;
            bx = ox + vx * hTr;
            by = 0.25;
            bz = oz + vz * hTr;
            const sc = rng ? (rng() - 0.5) * 0.18 : 0;
            bvx = hVx * 0.68 + sc * hSpd;
            bvy = Math.abs(hVy) * 0.52 + 4.5;
            bvz = hVz * 0.68 - sc * hSpd;
          } else {
            effLife = Math.max(0.06, hitT);
          }
          break;
        }
        prevY = curY;
        prevT = ts;
      }
    }

    const idx = sparkCursor;
    sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
    const i3 = idx * 3;
    const i4 = idx * 4;

    aOriginArr[i3] = ox;
    aOriginArr[i3 + 1] = oy;
    aOriginArr[i3 + 2] = oz;

    aVelArr[i3] = vx;
    aVelArr[i3 + 1] = vy;
    aVelArr[i3 + 2] = vz;

    aBouncePosArr[i3] = bx;
    aBouncePosArr[i3 + 1] = by;
    aBouncePosArr[i3 + 2] = bz;

    aBounceVelArr[i3] = bvx;
    aBounceVelArr[i3 + 1] = bvy;
    aBounceVelArr[i3 + 2] = bvz;

    aTimingArr[i4] = spawnTime;
    aTimingArr[i4 + 1] = effLife;
    aTimingArr[i4 + 2] = tBounce;
    aTimingArr[i4 + 3] = 0.0;

    aPhysicsArr[i4] = drag;
    aPhysicsArr[i4 + 1] = gravEff;
    aPhysicsArr[i4 + 2] = windScale;
    aPhysicsArr[i4 + 3] = swirlAmp;

    aStyleArr[i4] = size;
    aStyleArr[i4 + 1] = heat;
    aStyleArr[i4 + 2] = modeKind;
    aStyleArr[i4 + 3] = sparkSeed;

    sparkDirty = true;
  }

  // --------------------------------------------------------------------------
  // Mode 0: Hit-to-Kill Kinetic Intercept Momentum Shower (cos >= 0.90 to m_T*v_T + m_M*v_M)
  // --------------------------------------------------------------------------
  function spawnH2KShower(pos, momentumVel, seed = undefined) {
    const p = readVec3(pos, 0, 120, 0);
    const m = readVec3(momentumVel, 0, -250, 600);
    const mLen = Math.hypot(m.x, m.y, m.z);
    const momDir = mLen > 1e-4
      ? { x: m.x / mLen, y: m.y / mLen, z: m.z / mLen }
      : { x: 0, y: -0.35, z: 0.936 };

    // Handle both conserved momentum vector (kg*m/s) and normalized center-of-mass velocity (m/s)
    const baseSpeed = mLen > 3200
      ? clamp(mLen / 900.0, 460.0, 1350.0)
      : clamp(mLen, 280.0, 1350.0);

    const resolvedSeed = Number.isFinite(seed)
      ? seed
      : ((eventSeq++ * 0x9e3779b9) ^ (Math.round(p.x * 10) * 73856093)) >>> 0;
    const rng = createMulberry32(resolvedSeed);
    const basis = buildOrthonormalBasis(momDir);

    const count = 260;
    for (let i = 0; i < count; i++) {
      const az = rng() * Math.PI * 2.0;
      const cosA = Math.cos(az);
      const sinA = Math.sin(az);
      const isCone = i < Math.floor(count * 0.80);

      let vx, vy, vz, life, drag, size, heat;
      if (isCone) {
        // Primary hypervelocity conserved-momentum cone: tightly aligned around momDir (cos >= 0.96)
        const coneAng = 0.04 + Math.pow(rng(), 1.35) * 0.36;
        const sc = Math.sin(coneAng);
        const cc = Math.cos(coneAng);
        const dx = basis.zx * cc + (basis.ux * cosA + basis.vx * sinA) * sc;
        const dy = basis.zy * cc + (basis.uy * cosA + basis.vy * sinA) * sc;
        const dz = basis.zz * cc + (basis.uz * cosA + basis.vz * sinA) * sc;
        const spd = baseSpeed * (0.72 + rng() * 0.68);
        vx = dx * spd;
        vy = dy * spd;
        vz = dz * spd;
        life = 0.72 + rng() * 1.35;
        drag = 0.48 + rng() * 0.55;
        size = 0.24 + rng() * 0.34;
        heat = 1.15 + rng() * 0.65;
      } else {
        // Hypervelocity radial spall halo still carrying strong forward center-of-mass velocity
        const u = rng() * 2.0 - 1.0;
        const h = Math.sqrt(Math.max(0, 1.0 - u * u));
        const rx = cosA * h;
        const ry = u;
        const rz = sinA * h;
        const radSpd = baseSpeed * (0.28 + rng() * 0.36);
        const fwdCarry = baseSpeed * (0.55 + rng() * 0.35);
        vx = rx * radSpd + momDir.x * fwdCarry;
        vy = ry * radSpd + momDir.y * fwdCarry;
        vz = rz * radSpd + momDir.z * fwdCarry;
        life = 0.48 + rng() * 0.85;
        drag = 0.72 + rng() * 0.68;
        size = 0.18 + rng() * 0.26;
        heat = 1.25 + rng() * 0.70;
      }

      const jitterR = rng() * 2.8;
      const ox = p.x + (basis.ux * cosA + basis.vx * sinA) * jitterR;
      const oy = p.y + (basis.uy * cosA + basis.vy * sinA) * jitterR;
      const oz = p.z + (basis.uz * cosA + basis.vz * sinA) * jitterR;

      writeSpark(
        ox, oy, oz, vx, vy, vz,
        simTime + rng() * 0.025, life, drag, -14.5, 0.25, 0.0,
        size, heat, 0.0, rng() * 100.0 + i * 0.017, true, rng
      );
    }
  }

  // --------------------------------------------------------------------------
  // Mode 1: Reentry Ablative Boundary-Layer Sparks (Oreshnik / Kinzhal / Zircon)
  // --------------------------------------------------------------------------
  function emitAblativeSpark(pos, vel, heat = 1.0, seed = undefined) {
    const h = clamp(Number.isFinite(heat) ? heat : 0.8, 0.0, 1.5);
    if (h < 0.18) return;

    const p = readVec3(pos, 0, 1000, 0);
    const v = readVec3(vel, 0, -400, 1200);
    const vLen = Math.hypot(v.x, v.y, v.z) || 1;
    const fwd = { x: v.x / vLen, y: v.y / vLen, z: v.z / vLen };
    const basis = buildOrthonormalBasis(fwd);

    const resolvedSeed = Number.isFinite(seed)
      ? seed
      : ((eventSeq++ * 0x9e3779b9) ^ (Math.round(simTime * 1000) * 2654435761)) >>> 0;
    const rng = createMulberry32(resolvedSeed);

    const count = h > 0.72 ? 3 : (h > 0.42 ? 2 : 1);
    for (let i = 0; i < count; i++) {
      const az = rng() * Math.PI * 2.0;
      const cosA = Math.cos(az);
      const sinA = Math.sin(az);
      const radX = basis.ux * cosA + basis.vx * sinA;
      const radY = basis.uy * cosA + basis.vy * sinA;
      const radZ = basis.uz * cosA + basis.vz * sinA;

      // Spawn at nosecone shoulder & peel backward along slipstream with radial boundary-layer turbulence
      const noseR = 0.45 + rng() * 0.55;
      const ox = p.x + radX * noseR - fwd.x * (0.4 + rng() * 0.9);
      const oy = p.y + radY * noseR - fwd.y * (0.4 + rng() * 0.9);
      const oz = p.z + radZ * noseR - fwd.z * (0.4 + rng() * 0.9);

      const slipFrac = 0.42 + rng() * 0.34;
      const radKick = (18.0 + rng() * 44.0) * (0.6 + 0.5 * h);
      const vx = v.x * slipFrac + radX * radKick;
      const vy = v.y * slipFrac + radY * radKick;
      const vz = v.z * slipFrac + radZ * radKick;

      writeSpark(
        ox, oy, oz, vx, vy, vz,
        simTime, 0.24 + rng() * 0.36, 1.45 + rng() * 0.95, -9.81, 0.15, 0.8 + rng() * 1.4,
        0.16 + rng() * 0.18, 0.95 + h * 0.65, 1.0, rng() * 100.0 + i * 0.13, false, rng
      );
    }
  }

  // --------------------------------------------------------------------------
  // Mode 2 & 3: Surface / Air Blast Shrapnel, Focused Slag & Convective Embers
  // --------------------------------------------------------------------------
  function spawnBlastSparks(pos, normal, kind = WarheadKind.Conventional, scale = 1.0, seed = undefined) {
    const p = readVec3(pos, 0, 0, 0);
    const nRaw = readVec3(normal, 0, 1, 0);
    const nLen = Math.hypot(nRaw.x, nRaw.y, nRaw.z) || 1;
    const n = { x: nRaw.x / nLen, y: nRaw.y / nLen, z: nRaw.z / nLen };
    const s = clamp(Number.isFinite(scale) ? scale : 1.0, 0.25, 4.5);

    const kStr = typeof kind === 'string' ? kind.toLowerCase() : '';
    const isNuc = kind === WarheadKind.Nuclear || kStr.includes('nuc');
    const isThermo = kind === WarheadKind.Thermobaric || kStr.includes('therm');
    const isFocused = kind === WarheadKind.Focused || kStr.includes('focus');
    const isCluster = kind === WarheadKind.Cluster || kStr.includes('clust');
    const isAir = p.y > 16.0 || kStr.includes('air') || kStr.includes('h2k');

    const resolvedSeed = Number.isFinite(seed)
      ? seed
      : ((eventSeq++ * 0x9e3779b9) ^ (Math.round(p.x * 10) * 73856093) ^ (Math.round(p.z * 10) * 19349663)) >>> 0;
    const rng = createMulberry32(resolvedSeed);
    const basis = buildOrthonormalBasis(n);

    const count = isNuc ? 200 : isThermo ? 150 : isFocused ? 130 : isCluster ? 90 : 120;
    const modeKind = isFocused ? 2.5 : (isNuc || isThermo) ? 3.0 : 2.0;

    for (let i = 0; i < count; i++) {
      const az = rng() * Math.PI * 2.0;
      const cosA = Math.cos(az);
      const sinA = Math.sin(az);

      let dx, dy, dz;
      if (isAir) {
        const u = rng() * 2.0 - 1.0;
        const h = Math.sqrt(Math.max(0, 1.0 - u * u));
        dx = cosA * h; dy = u; dz = sinA * h;
      } else {
        const elev = isNuc ? (0.45 + rng() * 0.95) : (0.08 + Math.pow(rng(), 0.85) * 1.08);
        const ce = Math.cos(elev);
        const se = Math.sin(elev);
        dx = basis.zx * se + (basis.ux * cosA + basis.vx * sinA) * ce;
        dy = basis.zy * se + (basis.uy * cosA + basis.vy * sinA) * ce;
        dz = basis.zz * se + (basis.uz * cosA + basis.vz * sinA) * ce;
      }

      const spdBase = isNuc ? (45 + rng() * 110) : isFocused ? (95 + rng() * 165) : (65 + rng() * 135);
      const spd = spdBase * Math.pow(s, 0.42);
      const spreadR = (isNuc ? 18.0 : 3.2) * s * Math.sqrt(rng());

      const ox = p.x + (basis.ux * cosA + basis.vx * sinA) * spreadR;
      const oy = Math.max(isAir ? -1000 : 0.4, p.y + (isNuc ? rng() * 10.0 : 0.6));
      const oz = p.z + (basis.uz * cosA + basis.vz * sinA) * spreadR;

      const drag = isNuc || isThermo ? (0.42 + rng() * 0.48) : (0.58 + rng() * 0.65);
      const gravEff = isNuc ? (8.5 + rng() * 14.0) : isThermo ? (2.0 + rng() * 9.0) : -(18.0 + rng() * 14.0);
      const life = isNuc ? (2.4 + rng() * 3.8) : isThermo ? (1.8 + rng() * 2.4) : (0.75 + rng() * 1.45);
      const swirl = (isNuc || isThermo) ? (4.5 + rng() * 8.5) * s : 0.0;
      const size = (isNuc ? 0.42 : 0.22) * Math.pow(s, 0.35) * (0.75 + rng() * 0.65);
      const heat = 1.05 + rng() * 0.70;

      writeSpark(
        ox, oy, oz, dx * spd, dy * spd, dz * spd,
        simTime + rng() * (isNuc ? 0.45 : 0.06), life, drag, gravEff, 0.35, swirl,
        size, heat, modeKind, rng() * 100.0 + i * 0.023, !isNuc && !isThermo, rng
      );
    }
  }

  // --------------------------------------------------------------------------
  // Draw Call 2: Spawn Tumbling Lit 3D Metallic Fuselage Debris Chunks
  // --------------------------------------------------------------------------
  function spawnTumblingChunks(pos, vel, count = 24, seed = undefined) {
    const p = readVec3(pos, 0, 120, 0);
    const v = readVec3(vel, 0, 0, 0);
    const vLen = Math.hypot(v.x, v.y, v.z);
    // Normalize momentum-like large magnitudes gently while preserving direction
    const carryScale = vLen > 1800 ? (1000.0 / vLen) : 1.0;
    const baseVx = v.x * carryScale;
    const baseVy = v.y * carryScale;
    const baseVz = v.z * carryScale;

    const n = Math.round(clamp(Number.isFinite(count) ? count : 24, 1, 64));
    const resolvedSeed = Number.isFinite(seed)
      ? seed
      : ((eventSeq++ * 0x9e3779b9) ^ (Math.round(p.x * 10) * 19349663)) >>> 0;
    const rng = createMulberry32(resolvedSeed);

    for (let i = 0; i < n; i++) {
      const idx = chunkCursor;
      chunkCursor = (chunkCursor + 1) % MAX_CHUNKS;
      const c = chunks[idx];

      const az = rng() * Math.PI * 2.0;
      const u = rng() * 2.0 - 1.0;
      const h = Math.sqrt(Math.max(0, 1.0 - u * u));
      const rx = Math.cos(az) * h;
      const ry = u;
      const rz = Math.sin(az) * h;
      const ejectSpd = 28.0 + rng() * 92.0;

      c.active = true;
      c.px = p.x + rx * (0.8 + rng() * 2.4);
      c.py = p.y + ry * (0.8 + rng() * 2.4);
      c.pz = p.z + rz * (0.8 + rng() * 2.4);

      c.vx = baseVx * (0.65 + rng() * 0.45) + rx * ejectSpd;
      c.vy = baseVy * (0.65 + rng() * 0.45) + ry * ejectSpd + (p.y < 15 ? 24.0 + rng() * 28.0 : 0.0);
      c.vz = baseVz * (0.65 + rng() * 0.45) + rz * ejectSpd;

      c.rx = rng() * Math.PI * 2.0;
      c.ry = rng() * Math.PI * 2.0;
      c.rz = rng() * Math.PI * 2.0;
      c.wx = (rng() - 0.5) * 16.0;
      c.wy = (rng() - 0.5) * 16.0;
      c.wz = (rng() - 0.5) * 16.0;

      const baseSc = 0.48 + rng() * 1.15;
      c.sx = baseSc * (0.75 + rng() * 0.70);
      c.sy = baseSc * (0.45 + rng() * 0.75);
      c.sz = baseSc * (0.35 + rng() * 0.55);
      c.scaleMag = baseSc;
      c.drag = 0.12 + rng() * 0.18;
      c.age = 0.0;
      c.life = 5.5 + rng() * 4.5;

      // Per-shard charred soot vs satin titanium albedo variation
      const charred = rng();
      const tone = 0.16 + charred * 0.30;
      _chunkColor.setRGB(tone * 1.04, tone * 0.98, tone * 0.95);
      chunkMesh.setColorAt(idx, _chunkColor);
    }

    if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // Frame Update (Advances Sparks Timebase & Tumbling 3D Chunks + Water Hits)
  // --------------------------------------------------------------------------
  function update(dt, t, windFn, onWaterHit) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    if (Number.isFinite(t)) {
      if (t + 0.05 < simTime) {
        clear();
      }
      simTime = t;
    } else {
      simTime += safeDt;
    }

    const [wx, wz] = sampleWind(windFn, 150.0);
    sparkMat.uniforms.uTime.value = simTime;
    sparkMat.uniforms.uWindXZ.value.set(wx, wz);

    if (sparkDirty) {
      aOriginAttr.needsUpdate = true;
      aVelAttr.needsUpdate = true;
      aBouncePosAttr.needsUpdate = true;
      aBounceVelAttr.needsUpdate = true;
      aTimingAttr.needsUpdate = true;
      aPhysicsAttr.needsUpdate = true;
      aStyleAttr.needsUpdate = true;
      sparkDirty = false;
    }

    let chunksChanged = false;
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const c = chunks[i];
      if (!c.active) continue;

      c.age += safeDt;
      if (c.age >= c.life) {
        c.active = false;
        chunkMesh.setMatrixAt(i, _zeroMat);
        chunksChanged = true;
        continue;
      }

      const prevY = c.py;
      const damp = Math.exp(-c.drag * safeDt);
      c.vx = c.vx * damp + wx * (1.0 - damp) * 0.55;
      c.vy = c.vy * damp - 9.81 * safeDt;
      c.vz = c.vz * damp + wz * (1.0 - damp) * 0.55;

      c.px += c.vx * safeDt;
      c.py += c.vy * safeDt;
      c.pz += c.vz * safeDt;

      // Trigger secondary ocean water splash on sea entry (y <= 0)!
      if (prevY > 0.0 && c.py <= 0.0) {
        if (typeof onWaterHit === 'function') {
          _hitPosBuf.set(c.px, 0.0, c.pz);
          _hitVelBuf.set(c.vx, c.vy, c.vz);
          onWaterHit(_hitPosBuf, _hitVelBuf, clamp(0.28 + c.scaleMag * 0.22, 0.25, 0.72));
        }
        c.active = false;
        chunkMesh.setMatrixAt(i, _zeroMat);
        chunksChanged = true;
        continue;
      }

      c.rx += c.wx * safeDt;
      c.ry += c.wy * safeDt;
      c.rz += c.wz * safeDt;

      const fadeOut = c.age > c.life * 0.85 ? clamp(1.0 - (c.age - c.life * 0.85) / (c.life * 0.15), 0, 1) : 1.0;
      _chunkPos.set(c.px, c.py, c.pz);
      _chunkEuler.set(c.rx, c.ry, c.rz);
      _chunkQuat.setFromEuler(_chunkEuler);
      _chunkScale.set(c.sx * fadeOut, c.sy * fadeOut, c.sz * fadeOut);
      _chunkMat4.compose(_chunkPos, _chunkQuat, _chunkScale);
      chunkMesh.setMatrixAt(i, _chunkMat4);
      chunksChanged = true;
    }

    if (chunksChanged) {
      chunkMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function clear() {
    for (let i = 0; i < MAX_SPARKS; i++) {
      aTimingArr[i * 4] = -1000.0;
      aTimingArr[i * 4 + 1] = 0.01;
    }
    aTimingAttr.needsUpdate = true;
    sparkDirty = false;

    for (let i = 0; i < MAX_CHUNKS; i++) {
      chunks[i].active = false;
      chunkMesh.setMatrixAt(i, _zeroMat);
    }
    chunkMesh.instanceMatrix.needsUpdate = true;
  }

  function warmUp(renderer, camera, targetScene = null) {
    if (warmedUp || !renderer || !camera) return;
    if (typeof renderer.compile === 'function') {
      renderer.compile(group, camera, targetScene || group);
    }
    if (typeof renderer.render === 'function') {
      // Actual tiny 8x8 HalfFloatType + Depth draw forces ANGLE/Metal PSO compilation at boot
      const dummyRT = new THREE.WebGLRenderTarget(8, 8, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        depthTexture: new THREE.DepthTexture(8, 8, THREE.UnsignedIntType),
      });
      const prevRT = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(dummyRT);
      renderer.render(group, camera);
      renderer.setRenderTarget(prevRT);
      renderer.autoClear = prevAutoClear;
      dummyRT.dispose();
    }
    warmedUp = true;
  }

  function dispose() {
    clear();
    sparkGeo.dispose();
    sparkMat.dispose();
    chunkGeo.dispose();
    chunkMat.dispose();
    chunkRoughMap.dispose();
    chunkBumpMap.dispose();
  }

  return {
    spawnH2KShower,
    spawnBlastSparks,
    emitAblativeSpark,
    spawnTumblingChunks,
    update,
    clear,
    group,
    warmUp,
    dispose,
  };
}
