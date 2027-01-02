// Apogee Wave-A Impact VFX System (GLSL 300 es / Linear HDR WebGL2)
// - Zero soap-bubble additive spheres; zero runtime shader compilation stalls
// - Pooled half-res hardware-scissored 3D raymarched volumetric fireballs & toroidal smoke/mushroom clouds
//   (airburst_h2k, Conventional, Thermobaric, Focused, Cluster, Nuclear Tiers 1x-10x with stratified climb,
//    boiling toroidal cap, rising stem, luminous silver-white Wilson dome/collars & 3D OBB smoke deflection)
// - sceneCopyRT Friedlander N-wave refractive optical shockwaves with physical Cauchy B>G>R (+/-7.2%)
//   crest-only dispersion, linearized view-space depth foreground guards, 3D OBB windward Mach reflection
//   (1.8x-2.6x) & leeward Huygens creeping-wave wrap-around, plus hypersonic reentry wake heat shimmer
// - Single-draw-call GPU-instanced ballistic gravity water splash columns (120-240 parabolic arcs/splash,
//   forward-fanned for shallow sea-skim impacts) + live ocean ring-wave & flash-light impulses

import * as THREE from 'three';
import { WarheadKind, nuclearYieldForTier } from './missile_math.js?v=28';

const MAX_ACTIVE_BLASTS = 8;
const MAX_ACTIVE_SHOCKS = 8;
const MAX_ACTIVE_SPLASHES = 10;
const MAX_SPLASH_ARCS = 2400; // 10 pooled splashes x up to 240 GPU-instanced parabolic arcs
const MAX_OBBS = 8;
const MAX_OCEAN_WAVES = 4;
const MAX_FLASH_LIGHTS = 6;
const MAX_SHIMMER_PROXIES = 4;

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

function smoothstepJS(e0, e1, x) {
  const t = clamp((x - e0) / Math.max(e1 - e0, 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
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

// ============================================================================
// Fallback Deterministic Textures (only if caller omits noise3D / blueNoiseTex)
// ============================================================================
function createFallbackNoise3D(size = 16) {
  const data = new Uint8Array(size * size * size * 4);
  const rng = createMulberry32(0x517cc1b7);
  for (let i = 0; i < data.length; i += 4) {
    const v = rng();
    const g = 0.25 + 0.75 * rng();
    const b = rng();
    const a = 0.3 + 0.7 * rng();
    data[i] = Math.round(v * 255);
    data[i + 1] = Math.round(g * 255);
    data[i + 2] = Math.round(b * 255);
    data[i + 3] = Math.round(a * 255);
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackBlueNoise64() {
  const size = 64;
  const data = new Uint8Array(size * size);
  // Deterministic golden-ratio R2 low-discrepancy rank pattern (tileable 64x64)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const v = (x * 0.7548776662466927 + y * 0.5698402909980532 + ((x ^ y) * 0.03125)) % 1.0;
      data[idx] = Math.floor(clamp(v < 0 ? v + 1 : v, 0, 0.9999) * 256);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackDepthTex() {
  const data = new Float32Array([1e6, 1e6, 0, 0]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackSceneTex() {
  const data = new Uint8Array([8, 12, 20, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Shared GLSL 300 es Shaders
// ============================================================================
export const VOLUME_PROXY_VS = /* glsl */ `
precision highp float;
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const IMPACT_COMMON_GLSL = /* glsl */ `
#define saturate(x) clamp(x, 0.0, 1.0)

float sq(float x) {
  return x * x;
}

vec3 safeNormalize(vec3 v, vec3 fallback) {
  float lenSq = dot(v, v);
  if (lenSq < 1e-10) return fallback;
  return v * inversesqrt(lenSq);
}

void basisFromAxis(vec3 axis, out vec3 b1, out vec3 b2) {
  vec3 refVec = abs(axis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  b1 = safeNormalize(cross(axis, refVec), vec3(1.0, 0.0, 0.0));
  b2 = cross(axis, b1);
}

float softUnion(float a, float b, float k) {
  float invK = 1.0 / max(k, 1e-4);
  float h = saturate(0.5 + 0.5 * (b - a) * invK);
  return mix(b, a, h) - k * h * (1.0 - h);
}

vec2 intersectBox(vec3 origin, vec3 rayDir, vec3 lo, vec3 hi, float maxDist) {
  vec3 safeRay = mix(rayDir, vec3(1e-6), lessThan(abs(rayDir), vec3(1e-6)));
  vec3 inv = 1.0 / safeRay;
  vec3 a = (lo - origin) * inv;
  vec3 b = (hi - origin) * inv;
  vec3 tmin = min(a, b);
  vec3 tmax = max(a, b);
  float n = max(0.0, max(tmin.x, max(tmin.y, tmin.z)));
  float f = min(maxDist, min(tmax.x, min(tmax.y, tmax.z)));
  return vec2(n, f);
}

vec2 intersectSphere(vec3 origin, vec3 rayDir, vec3 center, float radius, float tMin, float tMax) {
  if (tMax <= tMin) return vec2(1.0, -1.0);
  vec3 oc = origin - center;
  float b = dot(oc, rayDir);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc <= 0.0) return vec2(1.0, -1.0);
  float root = sqrt(disc);
  float t0 = max(tMin, -b - root);
  float t1 = min(tMax, -b + root);
  return t1 > t0 ? vec2(t0, t1) : vec2(1.0, -1.0);
}

vec2 intersectAxisCyl(vec3 origin, vec3 ray, vec3 axis, float cylR, float tMin, float tMax) {
  if (tMax <= tMin) return vec2(1.0, -1.0);
  vec3 oP = origin - axis * dot(origin, axis);
  vec3 dP = ray - axis * dot(ray, axis);
  float a = dot(dP, dP);
  float b = dot(oP, dP);
  float c = dot(oP, oP) - cylR * cylR;
  if (a <= 1e-8) return c <= 0.0 ? vec2(tMin, tMax) : vec2(1.0, -1.0);
  float disc = b * b - a * c;
  if (disc <= 0.0) return vec2(1.0, -1.0);
  float root = sqrt(disc);
  float t0 = max(tMin, (-b - root) / a);
  float t1 = min(tMax, (-b + root) / a);
  return t1 > t0 ? vec2(t0, t1) : vec2(1.0, -1.0);
}

float linearizeRawDepth(float d, float nearZ, float farZ) {
  float zNdc = d * 2.0 - 1.0;
  return (2.0 * nearZ * farZ) / max(farZ + nearZ - zNdc * (farZ - nearZ), 1e-4);
}

vec3 unprojectWorld(vec2 uv, float depthVal, mat4 invVP) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depthVal * 2.0 - 1.0, 1.0);
  vec4 wp = invVP * ndc;
  float signW = wp.w >= 0.0 ? 1.0 : -1.0;
  return wp.xyz / (max(abs(wp.w), 1e-6) * signW);
}

void buildVolRayAndStop(
  vec2 fragXY, vec2 viewport, vec3 eye, vec3 camFwd, mat4 invVP,
  sampler2D depthTex, float depthIsLinear, float camFar,
  out vec3 ray, out float stopWorld, out vec2 uv
) {
  vec2 safeVP = max(viewport, vec2(1.0));
  uv = fragXY / safeVP;
  vec3 farPt = unprojectWorld(uv, 1.0, invVP);
  ray = safeNormalize(farPt - eye, camFwd);
  if (depthIsLinear > 0.5) {
    vec2 linMinMax = texture(depthTex, uv).rg;
    float linZ = max(linMinMax.r, linMinMax.g);
    float skyCutoff = min(camFar * 0.992, 59500.0);
    if (linZ > 0.0 && linZ < skyCutoff) {
      stopWorld = linZ / max(dot(ray, camFwd), 1e-4);
    } else {
      stopWorld = 1.0e7;
    }
  } else {
    float sceneD = texture(depthTex, uv).r;
    if (sceneD < 0.99999) {
      vec3 hitPt = unprojectWorld(uv, sceneD, invVP);
      stopWorld = max(0.0, dot(hitPt - eye, ray));
    } else {
      stopWorld = 1.0e7;
    }
  }
}

vec3 toObbLocal(vec3 w, vec3 c, float cy, float sy) {
  vec3 r = w - c;
  return vec3(r.x * cy - r.z * sy, r.y, r.x * sy + r.z * cy);
}

vec3 toObbWorldDir(vec3 l, float cy, float sy) {
  return vec3(l.x * cy + l.z * sy, l.y, -l.x * sy + l.z * cy);
}

float sdBox3(vec3 q, vec3 h) {
  vec3 d = abs(q) - h;
  return length(max(d, vec3(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0);
}

vec3 boxNormalLocal(vec3 q, vec3 h) {
  vec3 d = abs(q) - h;
  if (d.x > 0.0 || d.y > 0.0 || d.z > 0.0) {
    return safeNormalize(sign(q) * max(d, vec3(0.0)), vec3(0.0, 1.0, 0.0));
  }
  if (d.x >= d.y && d.x >= d.z) return vec3(q.x >= 0.0 ? 1.0 : -1.0, 0.0, 0.0);
  if (d.y >= d.z) return vec3(0.0, q.y >= 0.0 ? 1.0 : -1.0, 0.0);
  return vec3(0.0, 0.0, q.z >= 0.0 ? 1.0 : -1.0);
}

vec2 slabHitSegment(vec3 oL, vec3 pL, vec3 h) {
  vec3 seg = pL - oL;
  vec3 safeSeg = mix(seg, vec3(1e-6), lessThan(abs(seg), vec3(1e-6)));
  vec3 inv = 1.0 / safeSeg;
  vec3 t0 = (-h - oL) * inv;
  vec3 t1 = ( h - oL) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tEnter = max(tmin.x, max(tmin.y, tmin.z));
  float tExit  = min(tmax.x, min(tmax.y, tmax.z));
  return vec2(tEnter, tExit);
}

// Per-ray OBB bounding-sphere bitmask pre-cull (computed ONCE per pixel before march loop)
int computeRayObbMask(
  vec3 eyeWorld, vec3 rayDir, float tMinW, float tMaxW,
  vec4 obsCenterYaw[8], vec4 obsHalfExt[8], int obsCount
) {
  int mask = 0;
  for (int k = 0; k < 8; ++k) {
    if (k >= obsCount) break;
    vec3 h = obsHalfExt[k].xyz;
    if (h.x <= 0.05 || h.y <= 0.05 || h.z <= 0.05) continue;
    vec3 c = obsCenterYaw[k].xyz;
    float boundR = length(h) + 14.0;
    vec3 oc = eyeWorld - c;
    float b = dot(oc, rayDir);
    float disc = b * b - (dot(oc, oc) - boundR * boundR);
    if (disc > 0.0) {
      float root = sqrt(disc);
      float t0 = -b - root;
      float t1 = -b + root;
      if (t1 >= tMinW && t0 <= tMaxW) {
        mask |= (1 << k);
      }
    }
  }
  return mask;
}

// Layer 2: 3D OBB solid exclusion, windward curl-up & lateral wrap, and leeward eddy pocket
struct SmokeObbMod {
  float exclusion;     // 0 inside solid -> 1 outside solid
  float leeAtten;      // [0.28..1.0] leeward calm pocket attenuation
  vec3 deflectWorld;   // displacement (m) to apply to flow/lookup coordinate
  float curlLift;      // [0..1] windward pileup & roof shear eddy
};

SmokeObbMod evalSmokeObbMod(
  vec3 pWorld, vec3 blastOrigin,
  vec4 obsCenterYaw[8], vec4 obsHalfExt[8], int obsCount, int rayMask
) {
  SmokeObbMod res;
  res.exclusion = 1.0;
  res.leeAtten = 1.0;
  res.deflectWorld = vec3(0.0);
  res.curlLift = 0.0;
  if (obsCount <= 0 || rayMask == 0) return res;

  vec3 fromBlast = pWorld - blastOrigin;
  float blastDist = length(fromBlast);
  vec3 radialOut = blastDist > 1e-3 ? (fromBlast / blastDist) : vec3(1.0, 0.0, 0.0);

  for (int k = 0; k < 8; ++k) {
    if (k >= obsCount) break;
    if ((rayMask & (1 << k)) == 0) continue;
    vec3 h = obsHalfExt[k].xyz;
    vec3 c = obsCenterYaw[k].xyz;
    float obsTop = c.y + h.y;
    if (pWorld.y > obsTop + 18.0) continue;
    vec3 dp = pWorld - c;
    float maxR = length(h) + 14.0;
    if (dot(dp, dp) > maxR * maxR) continue;

    float yaw = obsCenterYaw[k].w;
    float cy = cos(yaw), sy = sin(yaw);
    vec3 pL = toObbLocal(pWorld, c, cy, sy);
    float sdM = sdBox3(pL, h);

    // Hard SDF solid exclusion: zero smoke clipping through cliffs, frigate hull, or target barge
    res.exclusion *= smoothstep(-0.15, 0.42, sdM);
    if (res.exclusion <= 0.001) return res;

    // Windward curl-up & lateral wrap within 12 m of an obstacle face
    if (sdM < 12.0) {
      vec3 nL = boxNormalLocal(pL, h);
      vec3 nW = toObbWorldDir(nL, cy, sy);
      float facing = dot(radialOut, nW);
      float prox = 1.0 - smoothstep(0.0, 12.0, max(sdM, 0.0));
      if (facing < -0.10) {
        float faceW = smoothstep(-0.10, -0.65, facing);
        vec3 tang = safeNormalize(radialOut - nW * facing, vec3(0.0, 1.0, 0.0));
        float liftM = prox * faceW * min(h.y * 0.65, 6.5);
        float wrapM = prox * faceW * min(max(h.x, h.z) * 0.25, 4.0);
        res.deflectWorld += vec3(0.0, -liftM, 0.0) - tang * wrapM;
        res.curlLift = max(res.curlLift, prox * faceW);
      }
    }

    // Leeward turbulent eddy pocket behind OBB
    vec3 oL = toObbLocal(blastOrigin, c, cy, sy);
    vec2 slab = slabHitSegment(oL, pL, h);
    if (slab.x < slab.y && slab.x > 0.0 && slab.y < 1.0) {
      float directD = length(pL - oL);
      float distBehind = max(0.0, (1.0 - slab.y) * directD);
      float obsH = max(2.0 * h.y, 2.0);
      float eddyRecover = smoothstep(0.0, 2.2 * obsH, distBehind);
      res.leeAtten = min(res.leeAtten, mix(0.28, 0.92, eddyRecover));
      float roofNear = exp(-sq((pL.y - h.y) / max(h.y * 0.55, 2.5)));
      res.deflectWorld.y += roofNear * (1.0 - eddyRecover) * 2.2;
      res.curlLift = max(res.curlLift, roofNear * (1.0 - eddyRecover) * 0.65);
    }
  }
  return res;
}

// Smooth interior-of-box envelope guarantees 0.000 density strictly before any AABB face
float evalBoxEdgeFade(vec3 p, vec3 boxLo, vec3 boxHi, float margin) {
  vec3 dLo = p - boxLo;
  vec3 dHi = boxHi - p;
  float m = max(margin, 0.04);
  vec3 fLo = smoothstep(vec3(0.0), vec3(m), dLo);
  vec3 fHi = smoothstep(vec3(0.0), vec3(m), dHi);
  return fLo.x * fLo.y * fLo.z * fHi.x * fHi.y * fHi.z;
}

float billowFbm3(vec3 p, sampler3D noiseTex) {
  vec4 s0 = texture(noiseTex, p * 0.38);
  vec4 s1 = texture(noiseTex, p * 0.82 + vec3(0.37, 0.19, 0.53));
  vec4 s2 = texture(noiseTex, p * 1.75 + vec3(0.11, 0.71, 0.29));
  return s0.g * 0.52 + s1.g * 0.30 + s2.b * 0.18;
}

float billowFbm2Fast(vec3 p, sampler3D noiseTex) {
  vec4 s0 = texture(noiseTex, p * 0.38);
  vec4 s1 = texture(noiseTex, p * 0.86 + vec3(0.37, 0.19, 0.53));
  return s0.g * 0.64 + s1.g * 0.36;
}

vec3 curlWarpFast(vec3 p, sampler3D noiseTex, float amt) {
  vec3 a = texture(noiseTex, p * 0.34 + vec3(0.13, 0.41, 0.27)).rgb - 0.5;
  return p + a * amt;
}

float fbm2Smooth(vec3 p, sampler3D noiseTex) {
  float a = texture(noiseTex, p * 0.38).r;
  float b = texture(noiseTex, p * 0.88 + vec3(0.31, 0.67, 0.19)).r;
  return a * 0.65 + b * 0.35;
}

// Dual-lobe Henyey-Greenstein phase for smoke forward silver-lining + back scatter
float dualLobeHG(float cosTheta) {
  float g1 = 0.62;
  float g2 = -0.22;
  float p1 = (1.0 - g1 * g1) / pow(max(1.0 + g1 * g1 - 2.0 * g1 * cosTheta, 0.05), 1.5);
  float p2 = (1.0 - g2 * g2) / pow(max(1.0 + g2 * g2 - 2.0 * g2 * cosTheta, 0.05), 1.5);
  return clamp((p1 * 0.62 + p2 * 0.38) * 0.28 + 0.52, 0.55, 1.85);
}

// 3-octave Oz/Nubis multi-scattering Beer-Powder lighting with crisp crevice contrast
float ozMultiScatter(float dSun1, float dSun2, float localDens, float hgPhase) {
  float tau = dSun1 * 2.55 + dSun2 * 1.35;
  float oct0 = exp(-tau);
  float oct1 = exp(-tau * 0.44) * 0.36;
  float oct2 = exp(-tau * 0.18) * 0.12;
  float powder = 1.0 - exp(-max(localDens, dSun1) * 2.45);
  float scatter = (oct0 * hgPhase + oct1 * (0.65 + 0.35 * hgPhase) + oct2) * 0.68;
  return clamp(mix(scatter, scatter * (0.38 + 1.15 * powder), 0.60), 0.02, 1.35);
}

// 4-stop physical blackbody ramp (dark crimson -> fiery orange -> molten amber -> blazing white-gold)
vec3 blackbodyRamp(float temp) {
  float t = clamp(temp, 0.0, 2.4);
  vec3 darkCrimson = vec3(1.15, 0.055, 0.004);
  vec3 fieryOrange = vec3(3.45, 0.68, 0.024);
  vec3 moltenAmber = vec3(4.95, 1.95, 0.24);
  vec3 whiteGold   = vec3(7.40, 5.45, 2.85);
  vec3 col = mix(darkCrimson, fieryOrange, smoothstep(0.08, 0.46, t));
  col = mix(col, moltenAmber, smoothstep(0.42, 0.92, t));
  col = mix(col, whiteGold, smoothstep(0.88, 1.65, t));
  return col;
}
`;

// ============================================================================
// 1. NUCLEAR_VOLUME_FS — Stratified Mushroom Cloud + Wilson Dome/Collars + 3D OBB Deflection
// ============================================================================
export const NUCLEAR_VOLUME_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

out vec4 fragColor;

uniform mat4 uInvVP;
uniform vec3 uEye;
uniform vec3 uCamFwd;
uniform float uCamFar;
uniform vec2 uViewport;
uniform sampler2D uHalfDepthTex;
uniform float uDepthIsLinear;
uniform sampler2D uBlueNoiseTex;
uniform sampler3D uNoiseTex;

uniform vec3 uCenter;
uniform float uRadius;
uniform float uAge;
uniform float uLife;
uniform float uSeed;
uniform float uSurface;      // 0=Sea, 1=Land, 2=Air
uniform vec2 uWindXZ;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform float uHumidity;
uniform float uStepScale;
uniform vec4 uObsCenterYaw[8];
uniform vec4 uObsHalfExt[8];
uniform int uObsCount;

${IMPACT_COMMON_GLSL}

// Locked stratified climb (MASTER-ABSOLUTE-SPEC C5): keeps anvil framed at late age
float nuclearStemHeight(float safeAge, float zVar) {
  return 0.24 + (0.92 + zVar * 0.10) * pow(max(safeAge, 0.001), 0.62) / (1.0 + 0.12 * max(safeAge, 0.0));
}

vec2 nuclearWindOffset(float y, float safeAge, vec2 windNorm, bool isAir) {
  float hEff = isAir ? max(y + 1.2, 0.0) : max(y, 0.0);
  float shelter = isAir ? 1.0 : smoothstep(-0.18, 0.14, y);
  float shear = isAir
    ? (0.32 + 0.40 * pow(max(hEff + 0.08, 1e-4), 0.65))
    : ((0.12 + 0.52 * pow(max(hEff + 0.03, 1e-4), 0.72)) * shelter);
  return windNorm * (0.22 * pow(max(safeAge, 1e-4), 1.05) * shear);
}

// Fast coarse envelope distance for empty-space skipping in Nuclear AABB
float nuclearCoarseDist(vec3 p, float safeAge, float growth, float height, float spread, vec2 windNorm, float surface) {
  bool isAir = surface > 1.5;
  vec2 wShift = nuclearWindOffset(p.y, safeAge, windNorm, isAir);
  vec2 qxz = p.xz - wShift;
  float r = length(qxz);
  float capR = spread * 1.30 + 0.52;
  float capH = (0.36 + growth * 0.66 + 0.06 * pow(safeAge, 0.68)) + 0.56;
  float dCap = (length(vec2(r / capR, (p.y - height) / capH)) - 1.0) * min(capR, capH);
  float dBall = length(vec3(qxz.x, p.y - (isAir ? 0.18 * growth : 0.36 * growth), qxz.y)) - (0.55 + growth * 0.92);
  float d = min(dCap, dBall);
  if (!isAir) {
    float dStem = max(r - (0.85 + growth * 0.30), max(-0.24 - p.y, p.y - (height + 0.45)));
    float surgeR = (surface > 0.5 ? 1.15 : 0.92) + growth * (surface > 0.5 ? 1.35 : 0.88) + 0.32 * pow(safeAge, 0.80);
    float dSkirt = max(r - surgeR, max(-0.22 - p.y, p.y - 0.68));
    d = min(d, min(dStem, dSkirt));
  }
  return d;
}

// Returns vec3(density, thermalTemp, wilsonCondMask)
vec3 nuclearField(
  vec3 q, float age, float life, vec4 variant, float surface, vec2 windNorm, float stepHint,
  vec3 deflectNorm, float obsExcl, float leeAtten, vec3 boxLo, vec3 boxHi
) {
  if (obsExcl <= 0.001) return vec3(0.0);
  vec3 contactPt = q;
  float safeAge = max(age, 0.001);
  float safeLife = life > 0.1 ? life : 16.5;
  bool isAir = surface > 1.5;
  bool isWater = surface < 0.5;
  bool isLand = !isAir && !isWater;

  float growth = 1.0 - exp(-safeAge * (1.35 + variant.y * 0.28));
  float height = nuclearStemHeight(safeAge, variant.z - 0.5);
  float spread = 0.20 + growth * (0.94 + variant.w * 0.12) + 0.19 * pow(safeAge, 0.86) / (1.0 + 0.042 * safeAge);

  vec2 windShift = nuclearWindOffset(q.y, safeAge, windNorm, isAir);
  vec3 qs = vec3(q.x - windShift.x, q.y, q.z - windShift.y) + deflectNorm;
  qs.xz *= vec2(0.95 + variant.x * 0.10, 1.05 - variant.x * 0.10);

  float radial = length(qs.xz);
  float capY = qs.y - height;
  float rollRadius = spread * 0.65;
  vec2 roll = vec2(radial - rollRadius, capY);

  vec2 axis = qs.xz / max(radial, 0.001);
  vec2 axis2 = vec2(axis.x * axis.x - axis.y * axis.y, 2.0 * axis.x * axis.y);
  vec2 axis3 = vec2(axis.x * (axis2.x - 2.0 * axis.y * axis.y), axis.y * (2.0 * axis2.x + axis.x * axis.x));
  float lobes = dot(axis2, vec2(variant.x - 0.5, variant.y - 0.5) * 0.24)
              + dot(axis3, vec2(variant.z - 0.5, variant.w - 0.5) * 0.18);

  // Full rounded convective mushroom dome + boiling lower toroidal roll collar
  float anvilFlat = 1.0 - 0.14 * smoothstep(2.8, safeLife * 0.72, safeAge);
  float torusR = (0.12 + growth * 0.36 + 0.038 * pow(safeAge, 0.74) / (1.0 + 0.035 * safeAge)) * (1.0 + lobes);
  float vortexTorus = length(vec2(radial - rollRadius, capY + 0.08 * growth)) - torusR;
  float crownH = (0.22 + growth * 0.58 + 0.048 * pow(safeAge, 0.68) / (1.0 + 0.035 * safeAge)) * anvilFlat;
  float head = (length(vec3(qs.x / max(spread, 0.05), capY / max(crownH, 0.05), qs.z / max(spread, 0.05))) - 1.0 - lobes * 0.24) * spread;
  float airCloud = softUnion(head, vortexTorus, 0.22);

  float ballCenterY = isAir ? (0.18 * growth) : (0.36 * growth);
  float ball = length(qs - vec3(0.0, ballCenterY, 0.0)) - (0.14 + growth * 0.80);
  float cloud = mix(ball, airCloud, smoothstep(0.26, 1.25, safeAge));

  float localFloorY = isAir ? -10.0 : (isLand ? -0.10 : -0.05);
  float crownY = height;
  float pinch = 0.0;
  float wakeBottom = 0.0;
  float wakeT = 0.0;
  float surgeDist = 10.0;
  float surgeFade = 0.0;
  float floorMask = 1.0;

  // Curved vaulted silver-white Wilson condensation dome hugging the rounded cap (NEVER a flat bar!)
  float rNormW = radial / max(spread * 1.12, 0.16);
  float domeArchY = crownH * 0.86 * sqrt(max(0.0, 1.0 - min(0.95, rNormW * rNormW * 0.84))) + 0.045;
  float wY = capY - domeArchY;
  float wDomeFade = max(1.0 - smoothstep(safeLife * 0.30, safeLife * 0.68, safeAge), 0.0);
  float wDomeBand = exp(-sq(wY / 0.058)) * (1.0 - smoothstep(0.62, 1.04, rNormW))
                  * smoothstep(0.28, 1.05, safeAge) * (wDomeFade > 1e-5 ? pow(wDomeFade, 1.55) : 0.0);

  // Curved lenticular twin stem condensation collars
  float collarRem = max(1.0 - smoothstep(safeLife * 0.24, safeLife * 0.60, safeAge), 0.0);
  float collarFade = smoothstep(0.35, 1.20, safeAge) * (collarRem > 1e-5 ? pow(collarRem, 1.55) : 0.0);
  float collarArch = -0.065 * sq(radial / max(spread * 0.72, 0.16));
  float collarBand1 = exp(-sq((qs.y - (height * 0.36 + 0.10 + collarArch)) / 0.082))
                    * smoothstep(0.14, 0.34, radial) * (1.0 - smoothstep(0.36, 0.76, radial)) * collarFade;
  float collarBand2 = exp(-sq((qs.y - (height * 0.65 + 0.04 + collarArch * 1.2)) / 0.092))
                    * smoothstep(0.16, 0.40, radial) * (1.0 - smoothstep(0.42, 0.84, radial)) * collarFade;

  if (!isAir) {
    float together = smoothstep(0.10, 1.05, safeAge);
    crownY = mix(0.28 + 0.16 * growth, height, together);
    pinch = smoothstep(safeLife * 0.16, safeLife * 0.56, safeAge);
    float throatFloor = isLand ? -0.18 : -0.05;
    wakeBottom = mix(throatFloor, max(0.05, height * 0.28), pinch);
    wakeT = saturate((qs.y - wakeBottom) / max(crownY - wakeBottom, 0.14));

    float baseFlare = (1.0 - smoothstep(0.0, isWater ? 0.28 : 0.34, max(qs.y, 0.0)))
                    * (isWater ? 0.24 : 0.36) * growth * (1.0 - pinch * 0.68);
    float stemProfile = mix(1.0 - 0.14 * sin(wakeT * 3.14159), 0.38 + 0.62 * pow(max(wakeT, 1e-4), 0.85), pinch);
    float stemR = (0.14 + 0.085 * wakeT) * stemProfile * (0.72 + 0.32 * growth) + baseFlare;
    vec2 sway = vec2(
      sin(qs.y * 2.5 - safeAge * 0.42 + variant.y * 6.28318),
      cos(qs.y * 3.1 - safeAge * 0.35 + variant.z * 6.28318)
    ) * (0.045 + 0.04 * pinch) * smoothstep(throatFloor, throatFloor + 0.35, qs.y);
    float stem = max(length(qs.xz - sway) - stemR, max(wakeBottom - qs.y, qs.y - crownY));
    cloud = mix(ball, softUnion(airCloud, stem, 0.18), smoothstep(0.14, 0.82, safeAge));

    // Rolling 3D cauliflower base-surge torus (undulating crest height, NOT a flat pale disc!)
    float surgeSpread = isWater
      ? (0.30 + growth * 0.68 + 0.18 * pow(safeAge, 0.80) / (1.0 + 0.04 * safeAge))
      : (0.38 + growth * 0.90 + 0.28 * pow(safeAge, 0.82) / (1.0 + 0.04 * safeAge));
    float surgeH = isWater
      ? min(0.18, (0.11 + 0.07 * growth) * (1.0 - 0.34 * smoothstep(safeLife * 0.22, safeLife * 0.68, safeAge)))
      : min(0.26, (0.15 + 0.11 * growth) * (1.0 - 0.26 * smoothstep(safeLife * 0.26, safeLife * 0.74, safeAge)));
    float surgeRem = isWater
      ? max(1.0 - smoothstep(safeLife * 0.24, safeLife * 0.72, safeAge), 0.0)
      : max(1.0 - smoothstep(safeLife * 0.30, safeLife * 0.78, safeAge), 0.0);
    surgeFade = surgeRem > 1e-5 ? pow(surgeRem, 1.45) : 0.0;
    float surgeCenterY = isWater ? (0.075 * (0.65 + 0.35 * growth)) : 0.10;
    floorMask = smoothstep(localFloorY - 0.04, localFloorY + 0.05, contactPt.y);

    // Toroidal ring cross-section peaking at outer rolling lip (radial ~ 0.62 * surgeSpread)
    surgeDist = length(vec2(
      (radial - surgeSpread * 0.60) / max(surgeSpread * 0.38, 0.10),
      (qs.y - surgeCenterY) / max(surgeH, 0.04)
    )) - 1.0;
  }

  float maxMargin = 0.56 + stepHint * 1.65;
  if (cloud > maxMargin && surgeDist > 0.66 && wDomeBand < 0.02 && max(collarBand1, collarBand2) < 0.02) {
    return vec3(0.0);
  }

  // Semi-Lagrangian toroidal rolling curl + high-contrast 3-octave cauliflower Worley billow
  float capMask = smoothstep(-0.18, 0.36, capY + spread * 0.38);
  float rollWeight = capMask * exp(-dot(roll, roll) / max(spread * spread * 0.34, 0.07));
  float riseDrift = height * 0.48 + safeAge * 0.30;
  vec3 flow = vec3(qs.x - windNorm.x * safeAge * 0.05, qs.y - riseDrift, qs.z - windNorm.y * safeAge * 0.05);
  float turn = safeAge * 0.52 + 0.42 * (1.0 - exp(-safeAge * 0.90));
  float cT = cos(turn), sT = sin(turn);
  vec2 rolled = vec2(cT * roll.x - sT * roll.y, sT * roll.x + cT * roll.y);
  vec2 safeXZ = radial > 1e-4 ? (qs.xz / radial) : vec2(1.0, 0.0);
  flow.y += rollWeight * (rolled.y - roll.y) * 0.40;
  flow.xz += safeXZ * (rollWeight * ((rolled.x - roll.x) * 0.40 - growth * 0.22));

  vec3 identity = (variant.xyz - 0.5) * 4.5;
  vec3 warped = curlWarpFast(flow * 1.18 + identity, uNoiseTex, 0.38 + 0.16 * growth);
  vec4 n0 = texture(uNoiseTex, warped * 0.48);
  vec4 n1 = texture(uNoiseTex, warped * 1.02 + vec3(0.37, 0.19 - safeAge * 0.12, 0.53));
  vec4 n2 = texture(uNoiseTex, warped * 1.78 + vec3(0.11, 0.71 - safeAge * 0.18, 0.29));
  float rawBillow = n0.g * 0.64 + n1.g * 0.30 + n2.b * 0.06;
  // Contrast-reshape Worley billow into dramatic velvety cauliflower knobs & deep crevices (Nyquist-clean!)
  float billow = smoothstep(0.20, 0.86, rawBillow);
  float ridge = smoothstep(0.18, 0.84, n0.a * 0.62 + n1.a * 0.38);
  float fineTear = n2.b;
  float churn = (billow - 0.46) * 0.80 + (ridge - 0.48) * 0.28;

  float stemMask = 0.0;
  float skirtMask = 0.0;
  float stemErode = 1.0;

  if (!isAir) {
    float lowerStemBand = smoothstep(wakeBottom - 0.10, wakeBottom + 0.16, qs.y)
                        * (1.0 - smoothstep(crownY - 0.55, crownY - 0.10, qs.y));
    stemErode = 1.0 - pinch * lowerStemBand * (1.0 - smoothstep(0.0, 0.65, wakeT))
              * (isWater ? (0.42 + 0.46 * (1.0 - billow)) : (0.28 + 0.36 * (1.0 - billow)));
    // Deeply sculpted rolling cauliflower base surge torus (Nyquist-soft edge, zero grain)
    skirtMask = (1.0 - smoothstep(-0.24, 0.28, surgeDist - churn * 0.62))
              * smoothstep(0.06, 0.44, safeAge) * floorMask * surgeFade * leeAtten;
    stemMask = smoothstep(wakeBottom + 0.04, wakeBottom + 0.42, qs.y)
             * (1.0 - smoothstep(height - 0.18, height + 0.18, qs.y));
  }

  // Genuine edge-inward 3D Worley/FBM volumetric erosion scaled cleanly to uLife (ZERO hardcoded 9.8s cutoff or 0.28 floor!):
  // Outer shell & bottom stem shred first; upper wind-drifted cumulus crown wisps linger longest and reach 0.0 before uLife.
  float breakup = smoothstep(safeLife * 0.36, safeLife * 0.985, safeAge);
  float breakupPow = breakup > 1e-5 ? pow(breakup, 1.28) : 0.0;
  float breakupSpatial = breakup > 1e-5 ? pow(breakup, 1.12) : 0.0;
  float radialNorm = clamp(radial / max(spread * 1.05, 0.15), 0.0, 1.35);
  float vertKeep = isAir
    ? smoothstep(-spread * 0.85, spread * 0.65, capY)
    : smoothstep(localFloorY + 0.08, height + crownH * 0.35, qs.y);
  float windAlign = length(windNorm) > 1e-4 ? dot(safeXZ, normalize(windNorm)) : 0.0;
  float spatialBias = radialNorm * 0.22 + (1.0 - vertKeep) * 0.24 - windAlign * 0.08 * breakup;

  // Low-frequency velvety billow field mapped cleanly across [0..1] (ZERO high-frequency stipple grain!)
  float smoothBillow = smoothstep(0.18, 0.74, n0.g * 0.76 + n1.g * 0.24);
  float wispField = smoothstep(0.12, 0.78, smoothBillow * 0.78 + ridge * 0.22);
  float erodeThresh = mix(0.06, 0.96, breakupPow) + spatialBias * breakupSpatial;
  float erodeBand = mix(0.38, 0.22, breakup);
  float filamentMask = smoothstep(erodeThresh, erodeThresh + erodeBand, wispField + (1.0 - breakup) * 0.14);

  // Nyquist-safe volumetric cauliflower surface (>= 1.55 * stepHint -> ZERO blue-noise stipple grain!)
  float sdf = cloud - churn * (0.38 + 0.18 * growth + 0.16 * breakup) + breakup * 0.08;
  float edgeWidth = max(mix(0.078, 0.155, saturate(safeAge / max(safeLife * 0.70, 1.0))), stepHint * 1.65);
  float density = (1.0 - smoothstep(-edgeWidth, edgeWidth * 1.25, sdf))
                * filamentMask * 2.55 * clamp(stemErode, 0.0, 1.0);

  // Curved silver-white Wilson condensation dome + twin stem collars (soft feathered wisps, zero blunt cut!)
  float humidGain = clamp(0.65 + uHumidity * 0.60, 0.45, 1.35);
  float condErode = mix(0.16, 0.84, smoothstep(safeLife * 0.24, safeLife * 0.68, safeAge));
  float wilsonWisp = smoothstep(condErode, condErode + 0.34, n0.r * 0.56 + n1.g * 0.32 + n2.b * 0.12);
  float wilsonDome = wDomeBand * wilsonWisp * humidGain;
  float wilsonCollar = max(collarBand1, collarBand2 * 0.88) * wilsonWisp * humidGain;
  float condDens = max(wilsonDome * 1.08, wilsonCollar * 1.25);

  if (!isAir) {
    float skirtGain = isLand ? 1.85 : 1.55;
    float skirtErode = smoothstep(erodeThresh + 0.10 * breakup, erodeThresh + erodeBand + 0.10 * breakup, wispField);
    density = max(density, skirtMask * skirtGain * (0.55 + 0.65 * billow) * skirtErode);
    float groundClip = smoothstep(localFloorY - 0.04, localFloorY + 0.06, contactPt.y + (billow - 0.5) * 0.05);
    density *= groundClip;
  }

  // Smooth interior-of-box envelope on side & top walls -> mathematically 0 hard box clipping!
  vec3 boxFadeLo = smoothstep(vec3(0.0), vec3(0.24), q - boxLo);
  vec3 boxFadeHi = smoothstep(vec3(0.0), vec3(0.24), boxHi - q);
  float wallFade = boxFadeLo.x * boxFadeLo.z * boxFadeHi.x * boxFadeHi.y * boxFadeHi.z * (isAir ? boxFadeLo.y : 1.0);

  float totalDens = max(density, condDens) * wallFade;
  float condMask = clamp(condDens / max(max(density, condDens), 1e-4), 0.0, 1.0);
  float tailRem = max(1.0 - smoothstep(safeLife * 0.74, safeLife * 0.985, safeAge), 0.0);
  float tailEnv = tailRem > 1e-5 ? pow(tailRem, 1.20) : 0.0;
  float volThin = 1.0 / (1.0 + 1.25 * (breakup > 1e-5 ? pow(breakup, 1.15) : 0.0));
  totalDens *= smoothstep(0.0, 0.04, safeAge) * tailEnv * volThin * obsExcl;

  // Stark incandescent blackbody fire strictly inside deep folded crevices, anvil underside & throat
  float depthInside = clamp(-sdf * 3.8, 0.0, 1.0);
  float innerCrevice = pow(max(0.0, 1.0 - smoothstep(0.12, 0.50, billow)), 1.65);
  float outerRimCool = smoothstep(0.42, 0.92, radial / max(spread, 0.12)) * (1.0 - smoothstep(0.0, 0.25, -capY));
  float capCore = exp(-dot(
    vec2(radial / max(spread * 0.58, 0.12), (capY + 0.08) / max(0.28 + growth * 0.20, 0.10)),
    vec2(radial / max(spread * 0.58, 0.12), (capY + 0.08) / max(0.28 + growth * 0.20, 0.10))
  ));
  float underBell = smoothstep(-0.30, 0.14, -capY) * (1.0 - smoothstep(0.02, max(0.05, spread * 0.76), radial));
  float throatCore = exp(-sq(radial / max(0.15 + growth * 0.08, 0.06))) * stemMask * (1.0 - condMask * 0.85)
                   * (0.45 + 0.65 * innerCrevice) * clamp(stemErode, 0.0, 1.0);
  float earlyFlash = exp(-safeAge * 1.45) * depthInside;

  float heatGeom = max(max(capCore * 1.15, underBell * 1.25), max(throatCore * 1.10, earlyFlash * 1.65));
  float notSkirt = isAir ? 1.0 : (1.0 - (1.0 - smoothstep(0.04, 0.34, qs.y)) * smoothstep(0.22, 0.48, radial));
  // Confine fire to deep crevices & hot inner cores so exterior ash reads dramatic charcoal-ivory, never pink!
  float fireMask = heatGeom * notSkirt * (1.0 - condMask * 0.95) * (1.0 - outerRimCool * 0.88)
                 * (0.08 + 1.48 * innerCrevice + 0.34 * depthInside * innerCrevice);
  float temp = fireMask * (3.25 * exp(-safeAge * 0.26) + 0.65 * exp(-safeAge * 0.09)) * (1.0 - breakup * 0.82) * wallFade;
  return vec3(totalDens, temp, condMask);
}

// Fast single-fetch density tap for directional Beer-Powder self-shadowing
float nuclearDensityFast(vec3 q, float age, float life, vec4 variant, float surface, vec2 windNorm) {
  float safeAge = max(age, 0.001);
  float safeLife = life > 0.1 ? life : 16.5;
  bool isAir = surface > 1.5;
  float growth = 1.0 - exp(-safeAge * (1.35 + variant.y * 0.28));
  float height = nuclearStemHeight(safeAge, variant.z - 0.5);
  float spread = 0.20 + growth * (0.94 + variant.w * 0.12) + 0.19 * pow(safeAge, 0.86) / (1.0 + 0.042 * safeAge);
  vec2 wShift = nuclearWindOffset(q.y, safeAge, windNorm, isAir);
  vec3 qs = vec3(q.x - wShift.x, q.y, q.z - wShift.y);
  float radial = length(qs.xz);
  float capY = qs.y - height;
  float crownH = (0.22 + growth * 0.58 + 0.048 * pow(safeAge, 0.68) / (1.0 + 0.035 * safeAge)) * (1.0 - 0.14 * smoothstep(2.8, safeLife * 0.72, safeAge));
  float head = (length(vec3(qs.x / max(spread, 0.05), capY / max(crownH, 0.05), qs.z / max(spread, 0.05))) - 1.0) * spread;
  float d = head;
  if (!isAir) {
    float stem = max(radial - (0.18 + 0.12 * growth), max(-0.08 - qs.y, qs.y - height));
    d = min(d, stem);
  }
  if (d > 0.46) return 0.0;
  vec3 identity = (variant.xyz - 0.5) * 4.5;
  float rawB = texture(uNoiseTex, (vec3(qs.x, qs.y - (height * 0.48 + safeAge * 0.30), qs.z) * 1.24 + identity) * 0.52).g;
  float billow = smoothstep(0.22, 0.84, rawB);
  float sdf = d - (billow - 0.46) * 0.42;
  float thin = max(1.0 - smoothstep(safeLife * 0.42, safeLife * 0.98, safeAge), 0.0);
  return (1.0 - smoothstep(-0.08, 0.12, sdf)) * 2.4 * smoothstep(0.16, 0.66, billow) * thin;
}

void main() {
  float safeLife = uLife > 0.1 ? uLife : 16.5;
  if (uAge <= 0.0005 || uAge >= safeLife) discard;

  vec3 ray;
  float stopWorld;
  vec2 uv;
  buildVolRayAndStop(gl_FragCoord.xy, uViewport, uEye, uCamFwd, uInvVP, uHalfDepthTex, uDepthIsLinear, uCamFar, ray, stopWorld, uv);

  float radius = max(uRadius, 1.0);
  vec3 origin = (uEye - uCenter) / radius;
  float stopNorm = stopWorld / radius;
  float jitter = texelFetch(uBlueNoiseTex, ivec2(gl_FragCoord.xy) & 63, 0).r;

  float safeSeed = mod(uSeed, 997.0) + 1.0;
  float hVal = fract(sin(safeSeed * 12.9898 + 78.233) * 43758.5453);
  vec4 variant = fract(sin(vec4(hVal, hVal + 1.3, hVal + 2.7, hVal + 4.1)) * 43758.5453);

  float safeAge = max(uAge, 0.001);
  float dynGrowth = 1.0 - exp(-safeAge * 1.48);
  float dynHeight = nuclearStemHeight(safeAge, 0.5);
  float dynSpread = 0.20 + dynGrowth * 1.08 + 0.20 * pow(safeAge, 0.86) / (1.0 + 0.042 * safeAge);

  bool isLand = (uSurface > 0.5 && uSurface < 1.5);
  bool isAir = (uSurface > 1.5);

  vec2 rawWind = uWindXZ / radius;
  float wMag = length(rawWind);
  vec2 windNorm = wMag > 1.25 ? rawWind * (1.25 / wMag) : rawWind;

  // Generous vertical & horizontal AABB bounds — ZERO top or side clipping through full uLife!
  float minY = isAir ? -(1.25 + 0.20 * dynGrowth) : (isLand ? -0.26 : -0.10);
  float crownHMax = 0.28 + dynGrowth * 0.66 + 0.06 * pow(safeAge, 0.68) / (1.0 + 0.035 * safeAge);
  float maxY = max(dynHeight + crownHMax + 1.08, dynHeight + dynSpread * 1.02) + 0.92;

  vec2 wAtLo = nuclearWindOffset(minY, safeAge, windNorm, isAir);
  vec2 wAtHi = nuclearWindOffset(maxY, safeAge, windNorm, isAir);
  vec2 windMin = min(vec2(0.0), min(wAtLo, wAtHi));
  vec2 windMax = max(vec2(0.0), max(wAtLo, wAtHi));

  float surgePad = isLand ? (1.25 + dynGrowth * 1.48 + 0.44 * pow(safeAge, 0.82) / (1.0 + 0.04 * safeAge)) : (0.98 + dynGrowth * 0.92 + 0.28 * pow(safeAge, 0.80) / (1.0 + 0.04 * safeAge));
  float padR = max(dynSpread * 1.52 + 0.92, surgePad + 0.64);
  vec3 boxLo = vec3(windMin.x - padR, minY, windMin.y - padR);
  vec3 boxHi = vec3(windMax.x + padR, maxY, windMax.y + padR);

  vec2 span = intersectBox(origin, ray, boxLo, boxHi, stopNorm);
  if (span.y <= span.x) discard;

  // Per-ray OBB bitmask pre-cull computed ONCE before march loop
  int rayObbMask = uObsCount > 0
    ? computeRayObbMask(uEye, ray, span.x * radius, span.y * radius, uObsCenterYaw, uObsHalfExt, uObsCount)
    : 0;

  vec3 sunDir = safeNormalize(uSunDir, normalize(vec3(0.68, 0.38, -0.62)));
  float hgPhase = dualLobeHG(dot(ray, sunDir));
  vec2 windDriftCore = nuclearWindOffset(dynHeight * 0.86, safeAge, windNorm, isAir);
  vec3 coreCenter = vec3(windDriftCore.x, dynHeight * 0.86, windDriftCore.y);

  float stepScale = clamp(uStepScale, 0.85, 1.85);
  float fineStep = max(0.050 * stepScale, (span.y - span.x) / (44.0 / stepScale));
  float dist = span.x + jitter * fineStep;
  float trans = 1.0;
  vec3 col = vec3(0.0);

  for (int i = 0; i < 48; ++i) {
    if (dist >= span.y || trans < 0.030) break;
    vec3 p = origin + ray * dist;

    float coarseD = nuclearCoarseDist(p, safeAge, dynGrowth, dynHeight, dynSpread, windNorm, uSurface);
    if (coarseD > 0.16) {
      // Advance in integer multiples of fineStep so blue-noise phase stays coherent across coarse skips!
      float leaps = max(1.0, floor((coarseD * 0.72) / fineStep));
      dist += leaps * fineStep;
      continue;
    }

    float stepLen = min(fineStep, span.y - dist);
    vec3 deflectNorm = vec3(0.0);
    float obsExcl = 1.0;
    float leeAtten = 1.0;
    if (rayObbMask != 0) {
      SmokeObbMod obb = evalSmokeObbMod(uCenter + p * radius, uCenter, uObsCenterYaw, uObsHalfExt, uObsCount, rayObbMask);
      deflectNorm = obb.deflectWorld / radius;
      obsExcl = obb.exclusion;
      leeAtten = obb.leeAtten;
    }

    vec3 field = nuclearField(
      p, uAge, safeLife, variant, uSurface, windNorm, fineStep,
      deflectNorm, obsExcl, leeAtten, boxLo, boxHi
    );

    if (field.x > 0.004) {
      float depthFade = smoothstep(0.0, max(stepLen * 1.8, 0.032), stopNorm - dist);
      float opacity = (1.0 - exp(-field.x * stepLen * 3.85)) * depthFade;
      if (opacity > 0.001) {
        // Skip shadow taps on wispy edges or blinding self-emissive cores; adaptive 1-to-2 tap Oz/Nubis
        float sunVis = 0.58;
        if (field.x >= 0.04 && field.y < 1.35) {
          float dSun1 = nuclearDensityFast(p + sunDir * 0.14, uAge, safeLife, variant, uSurface, windNorm);
          float dSun2 = (field.x > 0.28 && trans > 0.22)
            ? nuclearDensityFast(p + sunDir * 0.34, uAge, safeLife, variant, uSurface, windNorm)
            : dSun1 * 0.65;
          sunVis = ozMultiScatter(dSun1, dSun2, field.x, hgPhase);
        }

        float coreDist = length(p - coreCenter);
        float coreBounce = exp(-field.x * 0.72) * exp(-coreDist * 2.15) * exp(-uAge * 0.28);

        vec2 windAtP = nuclearWindOffset(p.y, safeAge, windNorm, isAir);
        float radialXZ = length(p.xz - windAtP);
        vec3 ambFill = max(uAmbientSky, vec3(0.018, 0.022, 0.030));
        vec3 sunTint = max(uSunColor, vec3(0.95, 0.88, 0.78));
        float litW = clamp(sunVis, 0.0, 1.0);

        vec3 sootCol;
        vec3 internalFireLight;
        if (isAir) {
          vec3 airShadow = vec3(0.016, 0.019, 0.026);
          vec3 airLit = vec3(0.42, 0.43, 0.46) * sunTint;
          sootCol = mix(airShadow, airLit, litW);
          internalFireLight = vec3(2.85, 0.62, 0.048) * coreBounce * (0.35 + 0.65 * (1.0 - saturate(p.y * 0.38)));
        } else if (isLand) {
          float isDustSkirt = (1.0 - smoothstep(0.08, 0.56, p.y)) * smoothstep(0.18, 0.54, radialXZ);
          vec3 baseShadow = vec3(0.014, 0.013, 0.014);
          vec3 baseLit = vec3(0.32, 0.29, 0.26) * sunTint;
          vec3 dustShadow = vec3(0.036, 0.028, 0.020);
          vec3 dustLit = vec3(0.44, 0.34, 0.24) * sunTint;
          sootCol = mix(mix(baseShadow, dustShadow, isDustSkirt), mix(baseLit, dustLit, isDustSkirt), litW);
          internalFireLight = vec3(2.95, 0.56, 0.028) * coreBounce * (1.0 - isDustSkirt * 0.88);
        } else {
          // Maritime nuclear mushroom: dramatic dark slate-charcoal shadows + bright sunlit warm-ash cauliflower cap
          // + rolling sunlit whitewater base-surge torus with cool deep-slate shadowed undersides
          float isMist = (1.0 - smoothstep(0.06, 0.28, p.y)) * smoothstep(0.22, 0.54, radialXZ);
          float topSheen = smoothstep(dynHeight * 0.85, dynHeight + crownHMax * 0.65, p.y);
          vec3 sootShadow = mix(vec3(0.012, 0.015, 0.022), vec3(0.055, 0.080, 0.112), isMist);
          vec3 capLit = mix(vec3(0.28, 0.29, 0.31), vec3(0.44, 0.43, 0.42), topSheen) * sunTint;
          vec3 mistLit = vec3(0.56, 0.64, 0.74) * sunTint;
          sootCol = mix(sootShadow, mix(capLit, mistLit, isMist), litW) + ambFill * 0.16;
          internalFireLight = vec3(2.95, 0.58, 0.028) * coreBounce * (1.0 - isMist * 0.94) * (1.0 - topSheen * 0.68);
        }

        // Curved luminous silver-white Wilson condensation dome & stem collars
        if (field.z > 0.02) {
          vec3 wilsonCol = mix(vec3(0.22, 0.26, 0.33), vec3(0.86, 0.91, 0.98) * sunTint, clamp(litW * 0.86 + 0.18, 0.0, 1.0));
          sootCol = mix(sootCol, wilsonCol, field.z * 0.92);
          internalFireLight *= (1.0 - field.z * 0.85);
        }

        vec3 emission = field.y > 0.16 ? blackbodyRamp(field.y) * smoothstep(0.16, 1.05, field.y) * 1.15 : vec3(0.0);
        col += trans * opacity * (sootCol + internalFireLight + emission);
        trans *= 1.0 - opacity;
      }
    }
    dist += fineStep;
  }

  float outAlpha = clamp(1.0 - trans, 0.0, 1.0);
  if (outAlpha <= 0.0001) discard;
  fragColor = vec4(col, outAlpha);
}
`;

// ============================================================================
// 2. BLAST_VOLUME_FS — airburst_h2k, Conventional, Thermobaric, Focused, Cluster
// ============================================================================
export const BLAST_VOLUME_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

out vec4 fragColor;

uniform mat4 uInvVP;
uniform vec3 uEye;
uniform vec3 uCamFwd;
uniform float uCamFar;
uniform vec2 uViewport;
uniform sampler2D uHalfDepthTex;
uniform float uDepthIsLinear;
uniform sampler2D uBlueNoiseTex;
uniform sampler3D uNoiseTex;

uniform vec3 uCenter;
uniform float uRadius;
uniform float uAge;
uniform float uSeed;
uniform float uLife;
uniform float uKind;         // 0=airburst_h2k, 1=Conventional, 4=Cluster, 6=Thermobaric, 7=Focused
uniform float uSurface;      // 0=Sea, 1=Land, 2=Air
uniform vec3 uIncoming;
uniform vec2 uWindXZ;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform float uStepScale;
uniform vec4 uObsCenterYaw[8];
uniform vec4 uObsHalfExt[8];
uniform int uObsCount;

${IMPACT_COMMON_GLSL}

vec2 impactWindOffset(float y, float safeAge, vec2 wVel, bool air) {
  float hFactor = air
    ? (0.55 + 0.45 * max(0.0, y + 0.8))
    : ((0.35 + 0.65 * max(0.0, y)) * smoothstep(-0.22, 0.08, y));
  return wVel * (0.14 * pow(max(safeAge, 1e-4), 1.05) * hFactor);
}

// Focused tandem shaped-charge forward plasma lance + breach plume
vec4 evalFocusedBlast(
  vec3 origin, vec3 ray, float stopNorm, float age, float life,
  bool water, bool land, bool air, float jitter, vec2 wVel, float radius
) {
  vec3 inc = safeNormalize(uIncoming, vec3(0.45, -0.78, 0.42));
  vec3 b1, b2;
  basisFromAxis(inc, b1, b2);
  float safeSeed = mod(uSeed, 997.0) + 1.0;
  float ang = mod(safeSeed * 2.39996, 6.2831853);
  float ca = cos(ang), sa = sin(ang);
  vec3 uAxis = b1 * ca + b2 * sa;
  vec3 vAxis = b2 * ca - b1 * sa;

  float safeAge = max(age, 0.001);
  float jetLife = 1.0 - smoothstep(0.24, 0.90, safeAge);
  float jetPunch = smoothstep(0.002, 0.040, safeAge);
  float flash = 1.0 - smoothstep(0.005, 0.22, safeAge);
  float safeLife = life > 0.1 ? life : 10.2;
  float plumeRem = max(1.0 - smoothstep(safeLife * 0.34, safeLife * 0.985, safeAge), 0.0);
  float plumeLife = smoothstep(0.015, 0.12, safeAge) * (plumeRem > 1e-5 ? pow(plumeRem, 1.45) : 0.0);
  float plumeBreakup = smoothstep(safeLife * 0.26, safeLife * 0.975, safeAge);

  float standoff = air ? 0.0 : 1.50;
  float fwdLen = mix(0.40, air ? 2.35 : (standoff + 0.38), jetPunch);
  float backLen = mix(0.08, 0.20, jetPunch);
  float plumeTop = air ? (0.16 + 0.38 * pow(safeAge, 0.68) / (1.0 + 0.045 * safeAge)) : (0.72 + 0.85 * pow(safeAge, 0.72) / (1.0 + 0.045 * safeAge));
  float plumeSpread = 0.25 + 0.34 * pow(safeAge, 0.62) / (1.0 + 0.045 * safeAge);

  vec3 pNose = -inc * standoff;
  vec3 boxLo = min(vec3(0.0), min(pNose + inc * (fwdLen + 0.30), pNose - inc * (backLen + 0.30))) - vec3(0.65);
  vec3 boxHi = max(vec3(0.0), max(pNose + inc * (fwdLen + 0.30), pNose - inc * (backLen + 0.30))) + vec3(0.65);
  float padXZ = plumeSpread * 1.7 + 0.85;
  boxLo = min(boxLo, vec3(-padXZ, air ? -plumeSpread * 1.4 : -0.20, -padXZ));
  boxHi = max(boxHi, vec3(padXZ, plumeTop + plumeSpread * 1.2 + 0.6, padXZ));

  vec2 span = intersectBox(origin, ray, boxLo, boxHi, stopNorm);
  if (span.y <= span.x) return vec4(0.0);

  vec2 lanceSpan = (jetLife > 0.002 || flash > 0.002)
    ? intersectAxisCyl(origin, ray, inc, 0.42, span.x, span.y)
    : vec2(1.0, -1.0);
  bool hitsLance = lanceSpan.y > lanceSpan.x;
  float outerStep = max(0.044, (span.y - span.x) / 38.0);
  float lanceStep = hitsLance ? max(0.016, (lanceSpan.y - lanceSpan.x) / 14.0) : 1e6;

  vec3 sunDir = safeNormalize(uSunDir, normalize(vec3(0.68, 0.38, -0.62)));
  vec3 noiseOff = vec3(fract(safeSeed * 0.137), fract(safeSeed * 0.293), fract(safeSeed * 0.541)) * 6.0;
  int rayObbMask = uObsCount > 0
    ? computeRayObbMask(uEye, ray, span.x * radius, span.y * radius, uObsCenterYaw, uObsHalfExt, uObsCount)
    : 0;

  float trans = 1.0;
  vec3 light = vec3(0.0);
  float tCursor = span.x + jitter * min(outerStep, lanceStep);

  for (int i = 0; i < 52; ++i) {
    if (tCursor >= span.y || trans < 0.015) break;
    float stepL = outerStep;
    if (hitsLance && tCursor >= lanceSpan.x && tCursor < lanceSpan.y) {
      stepL = min(stepL, lanceStep);
    }
    float segLen = min(stepL, span.y - tCursor);
    if (segLen <= 1e-5) break;
    float t = tCursor + segLen * 0.5;
    tCursor += segLen;

    vec3 p = origin + ray * t;
    float depthFade = smoothstep(0.0, max(segLen * 1.5, 0.025), stopNorm - t);

    float s = dot(p, inc);
    float sFromNose = s + standoff;
    float px = dot(p, uAxis);
    float py = dot(p, vAxis);
    float rPerp = length(vec2(px, py));

    float sampleDens = 0.0;
    vec3 sampleRad = vec3(0.0);

    if ((jetLife > 0.002 || flash > 0.002) && sFromNose > -(backLen + 0.12) && sFromNose < (fwdLen + 0.16) && rPerp < 0.52) {
      float sNorm = sFromNose < 0.0 ? (-sFromNose / max(backLen, 0.06)) : (sFromNose / max(fwdLen, 0.12));
      float axialMask = 1.0 - smoothstep(0.72, 1.03, sNorm);
      float dirW = sFromNose < 0.0 ? 0.36 : 1.0;
      float lanceR = mix(0.092, 0.030, smoothstep(0.0, 0.96, sNorm)) * (0.65 + 0.35 * jetLife);
      float mc = max(0.0, cos(sFromNose * 24.0 - safeAge * 58.0));
      float machWave = 0.42 + 0.58 * mc * mc * sqrt(mc);
      float streak = fbm2Smooth(vec3(px * 10.0, py * 10.0, sFromNose * 5.0 - safeAge * 28.0), uNoiseTex);

      float radQ = rPerp / max(lanceR * (0.85 + 0.30 * streak), 0.008);
      float coreLance = exp(-radQ * radQ * 5.4) * axialMask * jetLife * dirW;
      float sheath = exp(-radQ * radQ * 1.35) * axialMask * jetLife * (0.52 + 0.54 * streak) * dirW;
      float breachDist = length(vec3(px, py, (s - 0.02) * 0.85));
      float breachFlash = exp(-breachDist * breachDist * 38.0) * (flash * 1.05 + jetLife * 0.55);

      vec3 coreCol = vec3(2.8, 7.2, 12.8);
      vec3 sheathCol = mix(vec3(0.22, 1.95, 6.80), vec3(4.30, 1.75, 0.28), smoothstep(0.20, 0.86, sNorm));
      sampleRad += coreCol * coreLance * (4.0 + 3.4 * machWave)
                 + sheathCol * sheath * 1.95
                 + vec3(2.6, 5.8, 9.6) * breachFlash * 1.30;
      sampleDens += coreLance * 5.8 + sheath * 2.0 + breachFlash * 2.1;
    }

    if (plumeLife > 0.002) {
      vec3 pWorld = uCenter + p * radius;
      SmokeObbMod obb = evalSmokeObbMod(pWorld, uCenter, uObsCenterYaw, uObsHalfExt, uObsCount, rayObbMask);
      if (obb.exclusion > 0.002) {
        vec2 windP = impactWindOffset(p.y, safeAge, wVel, air);
        vec3 qp = vec3(p.x - windP.x, p.y, p.z - windP.y) + obb.deflectWorld / radius;
        float xzR = length(qp.xz);
        float capY = qp.y - plumeTop * 0.86;
        float dCrown = length(vec3(qp.x, capY * 1.12, qp.z)) - plumeSpread * 0.78;
        float dCol = air ? 10.0 : max(xzR - plumeSpread * 0.42, max(-0.08 - qp.y, qp.y - plumeTop * 0.86));
        float dPlume = air ? dCrown : softUnion(dCrown, dCol, 0.22);

        vec3 pWarp = curlWarpFast(vec3(qp.x, qp.y - plumeTop * 0.5 - safeAge * 0.26, qp.z) * 1.35 + noiseOff, uNoiseTex, 0.34);
        float pBillow = billowFbm2Fast(pWarp * 1.25, uNoiseTex);
        float pRadBias = clamp(xzR / max(plumeSpread * 0.95, 0.12), 0.0, 1.2) * 0.22;
        float pBreakPow = plumeBreakup > 1e-5 ? pow(plumeBreakup, 0.90) : 0.0;
        float pErodeT = mix(0.14, 0.95, pBreakPow) + pRadBias * plumeBreakup;
        float pVolThin = 1.0 / (1.0 + 2.0 * (plumeBreakup > 1e-5 ? pow(plumeBreakup, 1.20) : 0.0));
        float sdfP = dPlume - (pBillow - 0.46) * (0.46 + 0.18 * plumeBreakup) + plumeBreakup * 0.10;
        float pEdge = max(0.09, outerStep * 1.5);
        float sDens = (1.0 - smoothstep(-pEdge, pEdge * 1.5, sdfP))
                    * smoothstep(pErodeT, pErodeT + mix(0.36, 0.16, plumeBreakup), pBillow + (1.0 - plumeBreakup) * 0.10)
                    * plumeLife * pVolThin * 2.55 * obb.exclusion * obb.leeAtten;
        if (!air) sDens *= smoothstep(-0.10, 0.04, p.y);
        if (sDens > 0.004) {
          float sunLit = 0.24 + 0.76 * saturate(dot(safeNormalize(qp + vec3(0.0, 0.25, 0.0), vec3(0.0, 1.0, 0.0)), sunDir) * 0.5 + 0.5);
          vec3 pCol = mix(vec3(0.018, 0.022, 0.028), water ? vec3(0.32, 0.40, 0.48) : vec3(0.28, 0.23, 0.19), sunLit);
          float glow = exp(-length(p) * 2.3) * jetLife;
          pCol += (land ? vec3(3.2, 1.05, 0.14) : vec3(0.20, 0.80, 1.65)) * glow * 0.75;
          sampleRad += pCol * sDens;
          sampleDens += sDens;
        }
      }
    }

    if (sampleDens > 0.002) {
      float alpha = (1.0 - exp(-sampleDens * segLen * 2.55)) * depthFade;
      light += trans * alpha * (sampleRad / max(sampleDens, 1e-4));
      trans *= 1.0 - alpha;
    }
  }
  return vec4(light, clamp(1.0 - trans, 0.0, 1.0));
}

// Fast coarse distance for empty-space skipping in impact AABB
float impactCoarseDist(vec3 p, float height, float spread, float a, vec2 wVel, bool air) {
  vec2 wShift = impactWindOffset(p.y, a, wVel, air);
  vec2 qxz = p.xz - wShift;
  float r = length(qxz);
  float capR = spread * 1.15 + 0.35;
  float dCap = length(vec3(qxz.x, (p.y - height) * 0.92, qxz.y)) - capR;
  if (air) return dCap;
  float dStem = max(r - (spread * 0.72 + 0.28), max(-0.20 - p.y, p.y - (height + 0.25)));
  float dSkirt = max(r - (spread * 1.52 + 0.42), max(-0.18 - p.y, p.y - 0.52));
  return min(dCap, min(dStem, dSkirt));
}

// Evaluates buoyant 5-lobe toroidal vortex plume (airburst_h2k / Conventional / Thermobaric / Cluster)
// Returns vec4(density, thermalTemp, dustMix, coreBounce)
vec4 evalImpactField(
  vec3 p, float age, float life, float kind, bool land, bool water, bool air,
  vec2 wVel, float stepHint, vec3 deflectNorm, float obsExcl, float leeAtten,
  vec3 boxLo, vec3 boxHi, float safeSeed
) {
  if (obsExcl <= 0.001) return vec4(0.0);
  float a = max(age, 0.001);
  bool isH2K = (kind < 0.5);
  bool isCluster = (kind > 3.5 && kind < 4.5);
  bool isThermo = (kind > 5.5 && kind < 6.5);

  float flameEnd = isH2K ? 0.58 : (isThermo ? 2.40 : (isCluster ? 0.85 : 1.25));
  float safeLife = life > 0.1 ? life : (isH2K ? 7.8 : (isThermo ? 13.5 : (isCluster ? 9.8 : 11.2)));
  float smokeStart = safeLife * (isH2K ? 0.68 : 0.72);
  float effEnd = safeLife * 0.985;

  float lightLife = smoothstep(0.003, 0.035, a) * (1.0 - smoothstep(flameEnd * 0.35, flameEnd, a));
  float breakup = smoothstep(safeLife * 0.36, effEnd, a);
  float ashFade = max(1.0 - smoothstep(smokeStart, effEnd, a), 0.0);
  float ashLife = smoothstep(0.03, 0.18, a) * (ashFade > 1e-5 ? pow(ashFade, 1.20) : 0.0);
  float volThin = 1.0 / (1.0 + 1.30 * (breakup > 1e-5 ? pow(breakup, 1.15) : 0.0));
  float pulse = 1.0 - smoothstep(0.006, isH2K ? 0.065 : (isThermo ? 0.18 : 0.11), a);

  float open = 1.0 - exp(-a * (isH2K ? 5.2 : (isThermo ? 2.4 : 3.2)));
  float climbRate = isH2K ? 0.24 : (isThermo ? 0.50 : 0.44);
  float baseH = air ? 0.0 : (isThermo ? 0.22 : 0.18);
  float ageDamp = 1.0 / (1.0 + 0.052 * a);
  float height = baseH + climbRate * pow(a, 0.74) * ageDamp;

  float initR = isH2K ? 0.22 : (isThermo ? 0.34 : 0.25);
  float spreadRate = isH2K ? 0.28 : (isThermo ? 0.30 : 0.23);
  float spread = initR + open * (isH2K ? 0.26 : (isThermo ? 0.32 : 0.20)) + spreadRate * pow(a, 0.62) * ageDamp;

  vec2 windShift = impactWindOffset(p.y, a, wVel, air);
  vec3 q = vec3(p.x - windShift.x, p.y, p.z - windShift.y) + deflectNorm;

  // Bounded angle strictly in [0, 2pi) -> immune to float32 large-seed sin/cos degeneration!
  float ang = mod(safeSeed * 2.39996, 6.2831853);
  float ca = cos(ang), sa = sin(ang);
  vec3 qRot = vec3(q.x * ca + q.z * sa, q.y, -q.x * sa + q.z * ca);
  vec3 noiseOff = vec3(fract(safeSeed * 0.137), fract(safeSeed * 0.293), fract(safeSeed * 0.541)) * 7.0;

  float radial = length(qRot.xz);
  float capY = qRot.y - height;
  float rollR = spread * 0.56;

  float h1 = fract(safeSeed * 0.713) - 0.5;
  float h2 = fract(safeSeed * 0.389) - 0.5;
  float crownR = spread * 0.66;
  float dCrown = length((qRot - vec3(h1 * 0.16 * spread, height + 0.08 * spread, h2 * 0.16 * spread)) * vec3(1.0, 1.15, 1.0)) - crownR;
  float dTorus = length(vec2(radial - rollR, capY + 0.05 * spread)) - spread * 0.30 * (0.80 + 0.30 * open);
  float dL1 = length(qRot - vec3(0.40 * spread, height - 0.08 * spread, 0.14 * spread)) - spread * 0.44;
  float dL2 = length(qRot - vec3(-0.28 * spread, height + 0.14 * spread, 0.34 * spread)) - spread * 0.46;
  float dL3 = length(qRot - vec3(-0.16 * spread, height - 0.06 * spread, -0.38 * spread)) - spread * 0.42;
  float dKnuckles = min(dL1, min(dL2, dL3));
  float dVortex = softUnion(softUnion(dCrown, dTorus, 0.20), dKnuckles, 0.18);

  float sdf = dVortex;
  float localFloorY = air ? -100.0 : (land ? -0.10 : -0.06);
  float dSkirt = 10.0;
  float skirtH = 0.22;
  float floorMask = 1.0;

  if (air) {
    float morph = smoothstep(0.10, 0.68, a);
    float dEarly = min(length(qRot - vec3(0.0, height * 0.5, 0.0)) - spread * 0.78, dKnuckles);
    sdf = mix(dEarly, dVortex, morph);
  } else {
    float pinch = smoothstep(safeLife * 0.18, safeLife * 0.72, a);
    float stemBot = mix(localFloorY - 0.04, max(0.04, height * 0.26), pinch);
    float stemT = saturate((qRot.y - stemBot) / max(height - stemBot, 0.12));
    float stemR = spread * (0.28 + 0.18 * stemT) * mix(1.0, 0.46 + 0.54 * stemT, pinch);
    float dStem = max(radial - stemR, max(stemBot - qRot.y, qRot.y - height));
    sdf = softUnion(dVortex, dStem, 0.22);
    floorMask = smoothstep(localFloorY - 0.04, localFloorY + 0.06, p.y);
    float skirtR = spread * (land ? (isThermo ? 1.44 : 1.24) : 1.16) + 0.16 * pow(a, 0.70) * ageDamp;
    skirtH = (land ? (isThermo ? 0.24 : 0.20) : 0.15) * (0.72 + 0.36 * open) * (1.0 - 0.28 * breakup);
    dSkirt = length(vec2((radial - skirtR * 0.60) / max(skirtR * 0.44, 0.10), (qRot.y - skirtH * 0.38) / max(skirtH, 0.04))) - 1.0;
  }

  float edgeW = max(mix(0.068, 0.118, saturate(a * 0.16)), stepHint * 1.48);
  if (sdf > 0.48 + edgeW * 1.4 && dSkirt > 0.56) return vec4(0.0);

  vec2 rollVec = vec2(radial - rollR, capY);
  float rollInfl = exp(-dot(rollVec, rollVec) / max(spread * spread * 0.38, 0.05));
  float rollAng = a * (isH2K ? 0.90 : 0.56) + 0.45 * open;
  float cR = cos(rollAng), sR = sin(rollAng);
  vec2 rolled = vec2(cR * rollVec.x - sR * rollVec.y, sR * rollVec.x + cR * rollVec.y);
  vec2 radDir = radial > 1e-4 ? (qRot.xz / radial) : vec2(1.0, 0.0);

  vec3 flow = vec3(qRot.x, qRot.y - (height * 0.56 + a * 0.24), qRot.z);
  flow.y += rollInfl * (rolled.y - rollVec.y) * 0.42;
  flow.xz += radDir * (rollInfl * ((rolled.x - rollVec.x) * 0.42 - open * 0.14));

  vec3 warped = curlWarpFast(flow * 1.32 + noiseOff, uNoiseTex, 0.40 + 0.16 * open);
  vec4 n0 = texture(uNoiseTex, warped * 0.52);
  vec4 n1 = texture(uNoiseTex, warped * 1.15 + vec3(0.37, 0.19 - a * 0.12, 0.53));
  float billow = smoothstep(0.22, 0.84, n0.g * 0.60 + n1.g * 0.28 + n1.b * 0.12);
  float ridge = smoothstep(0.18, 0.82, n0.a * 0.60 + n1.a * 0.40);
  float turb = (billow - 0.46) * 0.72 + (ridge - 0.48) * 0.28;

  float skirtMask = air ? 0.0 : ((1.0 - smoothstep(-0.24, 0.28, dSkirt - turb * 0.54)) * floorMask * leeAtten);
  // Genuine edge-inward 3D Worley/FBM volumetric erosion (ZERO 0.34 floor, threshold climbs to 0.96!):
  // Outer shell & bottom stem shred first; upper wind-drifted cumulus wisps linger longest and hit 0.0 before uLife.
  float radialNorm = clamp(radial / max(spread * 1.05, 0.15), 0.0, 1.35);
  float vertKeep = air
    ? smoothstep(-spread * 0.85, spread * 0.65, capY)
    : smoothstep(localFloorY + 0.06, height + spread * 0.25, qRot.y);
  float qxzLen = length(q.xz);
  float windBias = (length(wVel) > 1e-4 && qxzLen > 1e-4)
    ? dot(q.xz / qxzLen, normalize(wVel))
    : 0.0;
  float spatialBias = radialNorm * 0.22 + (1.0 - vertKeep) * 0.22 - windBias * 0.08 * breakup;

  // Smooth low-frequency billow field mapped cleanly across [0..1] (velvety cloudlets, ZERO grainy speckles!)
  float smoothBillow = smoothstep(0.18, 0.74, n0.g * 0.76 + n1.g * 0.24);
  float wispField = smoothstep(0.12, 0.78, smoothBillow * 0.78 + ridge * 0.22);
  float breakupPow = breakup > 1e-5 ? pow(breakup, 1.35) : 0.0;
  float breakupSpatial = breakup > 1e-5 ? pow(breakup, 1.15) : 0.0;
  float erodeThresh = mix(0.06, 0.96, breakupPow) + spatialBias * breakupSpatial;
  float erodeBand = mix(0.38, 0.22, breakup);
  float erodeMask = smoothstep(erodeThresh, erodeThresh + erodeBand, wispField + (1.0 - breakup) * 0.14);
  float skirtErode = smoothstep(erodeThresh + 0.10 * breakup, erodeThresh + erodeBand + 0.10 * breakup, wispField);
  float sdfWarped = sdf - turb * (0.42 + 0.16 * open + 0.16 * breakup) + breakup * 0.08 * spread;
  float groundClip = air ? 1.0 : smoothstep(localFloorY - 0.04, localFloorY + 0.06, p.y + (billow - 0.5) * 0.05);
  float edgeEff = max(edgeW, stepHint * 1.68);
  float shape = (1.0 - smoothstep(-edgeEff, edgeEff * 1.28, sdfWarped)) * groundClip;

  // Smooth interior-of-box envelope guarantees zero rectangular box clipping on any blast!
  vec3 bfLo = smoothstep(vec3(0.0), vec3(0.24), p - boxLo);
  vec3 bfHi = smoothstep(vec3(0.0), vec3(0.24), boxHi - p);
  float wallFade = bfLo.x * bfLo.z * bfHi.x * bfHi.y * bfHi.z * (air ? bfLo.y : 1.0);

  float baseGain = isThermo ? 4.8 : (isH2K ? 4.5 : 4.2);
  float dens = max(shape * erodeMask * baseGain, skirtMask * skirtErode * (land ? 2.4 : 1.65) * groundClip);
  dens *= max(ashLife * volThin, lightLife * 0.96) * obsExcl * wallFade;
  if (dens < 0.002) return vec4(0.0);

  float depthInside = clamp(-sdfWarped / max(spread * 0.45, 0.08), 0.0, 1.0);
  float crevice = pow(max(0.0, 1.0 - smoothstep(0.16, 0.54, billow)), 1.45);
  float distFromCore = length(qRot - vec3(0.0, height, 0.0)) / max(spread * 0.90, 0.12);
  float coreHeat = exp(-sq(distFromCore) * 1.55);

  float sootTemp = max(
    coreHeat * (0.14 + 1.55 * crevice + 0.45 * depthInside * crevice),
    pulse * exp(-distFromCore * 2.5) * (isH2K ? 2.65 : 2.15)
  );
  float dustSuppress = land ? clamp(skirtMask * 0.86, 0.0, 0.86) : 0.0;
  sootTemp *= lightLife * (isThermo ? 2.45 : (isH2K ? 2.25 : 1.98)) * (1.0 - dustSuppress) * wallFade;
  float dustMix = air ? 0.0 : clamp(skirtMask * 1.05, 0.0, 1.0);
  float coreBounce = coreHeat * crevice * lightLife * (1.0 - dustSuppress * 0.78);
  return vec4(dens, sootTemp, dustMix, coreBounce);
}

// Fast single-fetch density tap for directional Beer-Powder sun occlusion
float evalImpactDensityFast(vec3 p, float height, float spread, float a, vec2 wVel, bool air, float safeSeed) {
  vec2 wShift = impactWindOffset(p.y, a, wVel, air);
  vec3 q = vec3(p.x - wShift.x, p.y, p.z - wShift.y);
  float dCrown = length((q - vec3(0.0, height + 0.06 * spread, 0.0)) * vec3(1.0, 1.12, 1.0)) - spread * 0.72;
  float d = air ? dCrown : min(dCrown, max(length(q.xz) - spread * 0.42, max(-0.08 - q.y, q.y - height)));
  if (d > 0.44) return 0.0;
  vec3 noiseOff = vec3(fract(safeSeed * 0.137), fract(safeSeed * 0.293), fract(safeSeed * 0.541)) * 7.0;
  float rawB = texture(uNoiseTex, (vec3(q.x, q.y - (height * 0.56 + a * 0.24), q.z) * 1.32 + noiseOff) * 0.52).g;
  float billow = smoothstep(0.22, 0.84, rawB);
  float sdf = d - (billow - 0.46) * 0.40;
  return (1.0 - smoothstep(-0.08, 0.12, sdf)) * 3.2 * smoothstep(0.16, 0.68, billow);
}

void main() {
  if (uAge <= 0.0005 || (uLife > 0.1 && uAge >= uLife)) discard;

  vec3 ray;
  float stopWorld;
  vec2 uv;
  buildVolRayAndStop(gl_FragCoord.xy, uViewport, uEye, uCamFwd, uInvVP, uHalfDepthTex, uDepthIsLinear, uCamFar, ray, stopWorld, uv);

  float radius = max(uRadius, 1.0);
  vec3 origin = (uEye - uCenter) / radius;
  float stopNorm = stopWorld / radius;
  float jitter = texelFetch(uBlueNoiseTex, ivec2(gl_FragCoord.xy) & 63, 0).r;
  float safeSeed = mod(uSeed, 997.0) + 1.0;

  bool water = uSurface < 0.5;
  bool air = uSurface > 1.5;
  bool land = !water && !air;

  vec2 rawWind = uWindXZ / radius;
  float wMag = length(rawWind);
  vec2 wVel = wMag > 1.5 ? rawWind * (1.5 / wMag) : rawWind;

  if (uKind > 6.5) {
    vec4 fc = evalFocusedBlast(origin, ray, stopNorm, uAge, uLife, water, land, air, jitter, wVel, radius);
    if (fc.a <= 0.0001) discard;
    fragColor = fc;
    return;
  }

  bool isH2K = (uKind < 0.5);
  bool isThermo = (uKind > 5.5 && uKind < 6.5);
  float a = max(uAge, 0.001);
  float open = 1.0 - exp(-a * (isH2K ? 5.2 : (isThermo ? 2.4 : 3.2)));
  float ageDamp = 1.0 / (1.0 + 0.052 * a);
  float height = (air ? 0.0 : (isThermo ? 0.22 : 0.18)) + (isH2K ? 0.24 : (isThermo ? 0.50 : 0.44)) * pow(a, 0.74) * ageDamp;
  float spread = (isH2K ? 0.22 : (isThermo ? 0.34 : 0.25)) + open * (isH2K ? 0.26 : (isThermo ? 0.32 : 0.20)) + (isH2K ? 0.28 : (isThermo ? 0.30 : 0.23)) * pow(a, 0.62) * ageDamp;

  // Expanded AABB bounds with clean interior margin so no fireball ever clips a box wall!
  float topY = height + spread * 1.48 + 0.92;
  float botY = air ? (height - spread * 1.32 - 0.65) : (land ? -0.24 : -0.14);
  vec2 wTop = impactWindOffset(topY, a, wVel, air);
  vec2 wBot = impactWindOffset(botY, a, wVel, air);
  vec2 wMin = min(vec2(0.0), min(wTop, wBot));
  vec2 wMax = max(vec2(0.0), max(wTop, wBot));
  float padXZ = spread * 1.88 + 0.88;
  vec3 boxLo = vec3(wMin.x - padXZ, botY, wMin.y - padXZ);
  vec3 boxHi = vec3(wMax.x + padXZ, topY, wMax.y + padXZ);

  vec2 span = intersectBox(origin, ray, boxLo, boxHi, stopNorm);
  if (span.y <= span.x) discard;

  int rayObbMask = uObsCount > 0
    ? computeRayObbMask(uEye, ray, span.x * radius, span.y * radius, uObsCenterYaw, uObsHalfExt, uObsCount)
    : 0;

  vec3 sunDir = safeNormalize(uSunDir, normalize(vec3(0.68, 0.38, -0.62)));
  vec3 sunTint = max(uSunColor, vec3(0.95, 0.88, 0.78));
  vec3 ambFill = max(uAmbientSky, vec3(0.020, 0.026, 0.036));
  float hgPhase = dualLobeHG(dot(ray, sunDir));

  vec3 palShadow = air ? vec3(0.015, 0.017, 0.022) : (land ? vec3(0.018, 0.014, 0.011) : vec3(0.012, 0.016, 0.022));
  vec3 palLit = air
    ? (isH2K ? vec3(0.32, 0.30, 0.29) : vec3(0.34, 0.35, 0.38)) * sunTint
    : (land ? vec3(0.32, 0.25, 0.19) : vec3(0.22, 0.25, 0.30)) * sunTint;
  vec3 palDust = land ? vec3(0.42, 0.32, 0.22) * sunTint : vec3(0.48, 0.56, 0.65) * sunTint;
  vec3 palBounce = isH2K ? vec3(3.6, 0.92, 0.24) : (isThermo ? vec3(3.8, 0.72, 0.032) : vec3(3.4, 0.58, 0.026));

  float h2kFlashPulse = isH2K ? exp(-a / 0.055) : 0.0;

  float stepScale = clamp(uStepScale, 0.85, 1.85);
  float stepLen = max(0.048 * stepScale, (span.y - span.x) / (34.0 / stepScale));
  float t = span.x + jitter * stepLen;
  float trans = 1.0;
  vec3 result = vec3(0.0);

  for (int i = 0; i < 42; ++i) {
    if (t >= span.y || trans < 0.030) break;
    float segLen = min(stepLen, span.y - t);
    vec3 p = origin + ray * (t + segLen * 0.5);

    float cDist = impactCoarseDist(p, height, spread, a, wVel, air);
    if (cDist > 0.14) {
      float leaps = max(1.0, floor((cDist * 0.72) / stepLen));
      t += leaps * stepLen;
      continue;
    }

    vec3 deflectNorm = vec3(0.0);
    float obsExcl = 1.0;
    float leeAtten = 1.0;
    if (rayObbMask != 0) {
      SmokeObbMod obb = evalSmokeObbMod(uCenter + p * radius, uCenter, uObsCenterYaw, uObsHalfExt, uObsCount, rayObbMask);
      deflectNorm = obb.deflectWorld / radius;
      obsExcl = obb.exclusion;
      leeAtten = obb.leeAtten;
    }

    vec4 s = evalImpactField(p, uAge, uLife, uKind, land, water, air, wVel, stepLen, deflectNorm, obsExcl, leeAtten, boxLo, boxHi, safeSeed);

    if (s.x > 0.004) {
      float dens = s.x;
      float sootTemp = s.y;
      float dustMix = s.z;
      float coreBounce = s.w;

      // Skip sun shadow tap on wispy edges or blinding incandescent cores (4x GPU savings!)
      float sunVis = 0.56;
      if (dens >= 0.04 && sootTemp < 1.35) {
        float dSun1 = evalImpactDensityFast(p + sunDir * 0.16, height, spread, a, wVel, air, safeSeed);
        sunVis = ozMultiScatter(dSun1, dSun1 * 0.60, dens, hgPhase);
      }

      vec3 sootLitEff = mix(palLit, palDust, dustMix);
      vec3 sootShadowEff = mix(palShadow, palDust * 0.20, dustMix);
      vec3 colSoot = mix(sootShadowEff, sootLitEff, clamp(sunVis, 0.0, 1.0)) + ambFill * 0.14;
      vec3 innerBounce = palBounce * coreBounce * 1.25;
      vec3 emission = sootTemp > 0.14 ? blackbodyRamp(sootTemp) * smoothstep(0.14, 0.98, sootTemp) * 1.24 : vec3(0.0);

      if (h2kFlashPulse > 0.01) {
        float flashCore = exp(-dot(p, p) * 5.2) * h2kFlashPulse;
        emission += vec3(4.2, 4.8, 6.4) * flashCore * 2.2;
      }

      float depthFade = smoothstep(0.0, max(segLen * 1.5, 0.025), stopNorm - (t + segLen * 0.5));
      float alpha = (1.0 - exp(-dens * segLen)) * depthFade;
      result += trans * alpha * (colSoot + innerBounce + emission);
      trans *= 1.0 - alpha;
    }
    t += stepLen;
  }

  float outAlpha = clamp(1.0 - trans, 0.0, 1.0);
  if (outAlpha <= 0.0001) discard;
  fragColor = vec4(result, outAlpha);
}
`;

// ============================================================================
// 3. SHOCKWAVE_OPTICS_FS — Friedlander N-Wave + Cauchy B>G>R (+/-7.2%) +
//    Linearized Depth Guards + 3D OBB Windward Mach Reflection (1.8x-2.6x) &
//    Leeward Huygens Wrap-Around + Reentry Wake Heat Shimmer
// ============================================================================
export const SHOCKWAVE_OPTICS_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

out vec4 fragColor;

uniform mat4 uVP;
uniform mat4 uInvVP;
uniform vec3 uEye;
uniform vec3 uCamFwd;
uniform float uCamNear;
uniform float uCamFar;
uniform vec2 uViewport;
uniform sampler2D uSceneTex;
uniform sampler2D uSceneDepthTex;
uniform sampler2D uBlueNoiseTex;
uniform sampler3D uNoiseTex;

uniform vec3 uCenter;
uniform float uRadius;
uniform float uAge;
uniform float uSeed;
uniform float uShockRadius;    // world meters
uniform float uShockWidth;     // world meters
uniform float uShockStrength;  // [0..1]
uniform float uPressureLife;
uniform float uSurface;        // 0=Sea, 1=Land, 2=Air
uniform float uKind;           // 0=airburst_h2k, 1=HE, 2=Nuclear, 4=Cluster, 6=Thermo, 7=Focused
uniform vec2 uWindXZ;
uniform vec3 uSunDir;
uniform float uHeatStrength;

// 3D OBB spatial diffraction array
uniform vec4 uObsCenterYaw[8];
uniform vec4 uObsHalfExt[8];
uniform int uObsCount;

// Optional hypersonic reentry wake heat shimmer proxies
// uShimmerPosR: xyz = world wake center, w = radius (m)
// uShimmerDirS: xyz = wake axis (unit), w = strength [0..1]
// uShimmerLen:  total wake cylinder length (m)
uniform vec4 uShimmerPosR[4];
uniform vec4 uShimmerDirS[4];
uniform float uShimmerLen[4];
uniform int uShimmerCount;
uniform float uTime;

${IMPACT_COMMON_GLSL}

vec2 intersectSphereShell(vec3 origin, vec3 ray, float r) {
  float b = dot(origin, ray);
  float c = dot(origin, origin) - r * r;
  float disc = b * b - c;
  if (disc <= 0.0) return vec2(1.0, -1.0);
  float root = sqrt(disc);
  return vec2(-b - root, -b + root);
}

// Layer 1: Exact 3D OBB ray-slab windward Mach reflection (1.8x-2.6x) +
// leeward Huygens creeping-wave detour lag & acoustic shadow reconnection
struct ObbDiffraction {
  float lagM;            // >= 0 Huygens detour lag in world meters
  float transmission;    // [0.22..1.0] Fresnel-Kirchhoff attenuation
  float reflectionBoost; // [0.0..1.6] -> 1.0 + boost = 1.8x..2.6x windward Mach boost
  float reflCrest;       // [0..1] backward reflected compression crescent intensity
  float shearLip;        // [0..1] flanking/roof diffraction shear lip
  vec3 bendCurl;         // world-space tangent pull around corners/roof
};

ObbDiffraction evalObbShockDiffraction(vec3 pWorld, vec3 oWorld, float frontM, float widthM, float machNorm) {
  ObbDiffraction res;
  res.lagM = 0.0;
  res.transmission = 1.0;
  res.reflectionBoost = 0.0;
  res.reflCrest = 0.0;
  res.shearLip = 0.0;
  res.bendCurl = vec3(0.0);

  if (uObsCount <= 0) return res;
  float safeW = max(widthM, 1.5);

  for (int k = 0; k < 8; ++k) {
    if (k >= uObsCount) break;
    vec3 h = uObsHalfExt[k].xyz;
    if (h.x <= 0.05 || h.y <= 0.05 || h.z <= 0.05) continue;
    vec3 c = uObsCenterYaw[k].xyz;
    // Fast bounding-sphere & chord reject before cos/sin
    float obbR = length(h);
    vec3 segW = pWorld - oWorld;
    float segLenSq = dot(segW, segW);
    if (segLenSq < 0.01) continue;
    float tProj = clamp(dot(c - oWorld, segW) / segLenSq, 0.0, 1.0);
    vec3 closestOnChord = oWorld + segW * tProj;
    float chordMargin = obbR + max(safeW * 1.8, 12.0);
    vec3 dChord = closestOnChord - c;
    if (dot(dChord, dChord) > chordMargin * chordMargin) continue;

    float yaw = uObsCenterYaw[k].w;
    float cy = cos(yaw), sy = sin(yaw);

    vec3 oL = toObbLocal(oWorld, c, cy, sy);
    vec3 pL = toObbLocal(pWorld, c, cy, sy);
    float directD = length(pL - oL);
    if (directD < 0.1) continue;

    float sdM = sdBox3(pL, h);
    vec2 slab = slabHitSegment(oL, pL, h);

    // A) Leeward acoustic shadow + Huygens creeping-wave wrap-around (0 < tEnter < tExit < 1)
    if (slab.x < slab.y && slab.x > 0.0 && slab.y < 1.0) {
      float tMid = clamp(0.5 * (slab.x + slab.y), 0.0, 1.0);
      vec3 midL = mix(oL, pL, tMid);

      // Exact minimum 3D detour around left/right/front/back edges and roof edge
      vec3 eL = vec3(-h.x, clamp(midL.y, -h.y, h.y), clamp(midL.z, -h.z, h.z));
      vec3 eR = vec3( h.x, clamp(midL.y, -h.y, h.y), clamp(midL.z, -h.z, h.z));
      vec3 eF = vec3(clamp(midL.x, -h.x, h.x), clamp(midL.y, -h.y, h.y), -h.z);
      vec3 eB = vec3(clamp(midL.x, -h.x, h.x), clamp(midL.y, -h.y, h.y),  h.z);
      vec3 eT = vec3(clamp(midL.x, -h.x, h.x),  h.y, clamp(midL.z, -h.z, h.z));

      float dL = length(eL - oL) + length(pL - eL);
      float dR = length(eR - oL) + length(pL - eR);
      float dF = length(eF - oL) + length(pL - eF);
      float dB = length(eB - oL) + length(pL - eB);
      float dT = length(eT - oL) + length(pL - eT);

      float dMin = dL;
      vec3 bestEdge = eL;
      if (dR < dMin) { dMin = dR; bestEdge = eR; }
      if (dF < dMin) { dMin = dF; bestEdge = eF; }
      if (dB < dMin) { dMin = dB; bestEdge = eB; }
      if (dT < dMin) { dMin = dT; bestEdge = eT; }

      float lag = max(0.0, dMin - directD);
      float transK = clamp(1.0 / (1.0 + 1.85 * sqrt(lag / safeW)), 0.22, 1.0);
      res.lagM = max(res.lagM, lag);
      res.transmission = min(res.transmission, transK);

      // Grazing shadow edge triggers crisp Mach diffraction shear lip
      float grazing = 1.0 - smoothstep(0.0, 0.22, (slab.y - slab.x));
      res.shearLip = max(res.shearLip, grazing * 0.85);
      vec3 curlL = safeNormalize(pL - bestEdge, vec3(0.0, 1.0, 0.0)) - safeNormalize(pL - oL, vec3(0.0, 1.0, 0.0));
      res.bendCurl += toObbWorldDir(curlL, cy, sy) * clamp(1.0 - transK, 0.0, 0.85);
    } else if (sdM >= 0.0) {
      // B) Windward Mach reflection (1.8x - 2.6x) on blast-facing faces of cliffs, frigate, target barge
      vec3 pFace = clamp(pL, -h, h);
      vec3 nL = boxNormalLocal(pL, h);
      vec3 toBlastL = safeNormalize(oL - pFace, nL);
      float cosTheta = dot(nL, toBlastL);
      if (cosTheta > 0.05 && sdM < max(safeW * 1.65, 8.0)) {
        float rRefl = length(pFace - oL) + length(pL - pFace);
        float reflDist = (rRefl - frontM) / max(safeW * 0.55, 1.0);
        float reflArc = exp(-reflDist * reflDist * 1.8);
        float faceProx = 1.0 - smoothstep(0.0, max(safeW * 1.55, 7.0), sdM);
        float boost = pow(max(cosTheta, 0.0), 1.4) * (0.85 + 0.75 * machNorm) * faceProx;
        res.reflectionBoost = max(res.reflectionBoost, boost);
        res.reflCrest = max(res.reflCrest, reflArc * boost);
        res.bendCurl += toObbWorldDir(nL, cy, sy) * (reflArc * faceProx * 0.65);
      }
      // Subtle flank diffraction lip just outside OBB corners as front sweeps past
      float grazeGap = slab.x - slab.y;
      if (grazeGap >= 0.0 && grazeGap < 0.14 && sdM < safeW * 1.25) {
        float flank = (1.0 - smoothstep(0.0, 0.14, grazeGap)) * (1.0 - smoothstep(0.0, safeW * 1.25, sdM));
        res.shearLip = max(res.shearLip, flank * 0.75);
      }
    }
  }
  return res;
}

// Friedlander N-wave double-gradient profile (positive crest + negative suction trough)
void evalFriedlanderNWave(
  float uParam, float relSigma, float negBoost,
  out float signedWave, out float envAmp, out float crestBright, out float crestDark
) {
  float dIn = (1.0 - uParam) / max(relSigma, 0.036);
  if (dIn < 0.0) {
    float qOut = dIn / 0.34;
    float rise = exp(-qOut * qOut);
    signedWave = rise;
    envAmp = rise;
    crestBright = exp(-sq((dIn + 0.08) / 0.24));
    crestDark = 0.0;
  } else {
    float tau = dIn / 0.88;
    float rawFried = (1.0 - tau) * exp(-0.72 * tau);
    float negGain = mix(1.0, negBoost, smoothstep(0.0, 0.18, -rawFried));
    float fried = rawFried * negGain;
    float joined = mix(fried, 1.0, exp(-tau * 7.8));
    float innerFade = (1.0 - smoothstep(1.15, 4.5, tau)) * smoothstep(0.06, 0.44, uParam);
    signedWave = joined * innerFade;
    envAmp = abs(signedWave);
    crestBright = exp(-sq(dIn / 0.28));
    crestDark = exp(-sq((dIn - 0.56) / 0.42)) * smoothstep(0.0, 0.28, dIn) * smoothstep(0.08, 0.40, uParam);
  }
}

void main() {
  vec2 safeVP = max(uViewport, vec2(1.0));
  vec2 uv = gl_FragCoord.xy / safeVP;
  vec3 farPt = unprojectWorld(uv, 1.0, uInvVP);
  vec3 ray = safeNormalize(farPt - uEye, uCamFwd);
  float cosCam = max(dot(ray, uCamFwd), 1e-4);

  float rawSceneD = texture(uSceneDepthTex, uv).r;
  float linSceneZ = rawSceneD < 0.99999 ? linearizeRawDepth(rawSceneD, uCamNear, uCamFar) : uCamFar;
  float stopWorld = rawSceneD < 0.99999 ? (linSceneZ / cosCam) : 1.0e7;

  float radius = max(uRadius, 1.0);
  vec3 origin = (uEye - uCenter) / radius;
  float stopNorm = stopWorld / radius;
  float frontM = max(0.0, uShockRadius);
  float widthM = max(uShockWidth, 2.5);
  float front = frontM / radius;
  float width = max(widthM / radius, 0.045);

  bool hasActiveShock = (uAge >= 0.001 && uAge < uPressureLife && uShockStrength > 0.001 && front > 0.02);
  bool hasShimmer = (uShimmerCount > 0);
  if (!hasActiveShock && !hasShimmer) discard;

  bool isSurface = uSurface < 1.5;
  bool onWater = uSurface < 0.5;
  bool onLand = (uSurface > 0.5 && uSurface < 1.5);
  bool isAir = uSurface > 1.5;
  bool isNuclear = abs(uKind - 2.0) < 0.5;
  bool isThermobaric = abs(uKind - 6.0) < 0.5;
  bool isFocused = abs(uKind - 7.0) < 0.5;

  float jitter = texelFetch(uBlueNoiseTex, ivec2(gl_FragCoord.xy) & 63, 0).r;
  float safeSeed = mod(uSeed, 997.0) + 1.0;
  float hVal = fract(sin(safeSeed * 12.9898 + 78.233) * 43758.5453);
  vec4 variant = fract(sin(vec4(hVal, hVal + 1.3, hVal + 2.7, hVal + 4.1)) * 43758.5453);
  vec3 lightDir = safeNormalize(uSunDir, normalize(vec3(0.68, 0.42, -0.62)));

  float bDot = dot(origin, ray);
  float tClosest = max(0.0, -bDot);
  vec3 pClosest = origin + ray * tClosest;
  float rMin = length(pClosest);
  float outerOptR = front + width * 1.65;
  float outerHazeR = front + width * (onLand ? 1.10 : 0.72);
  bool nearShock = hasActiveShock && (rMin < max(outerOptR, outerHazeR));
  bool wantBlastHeat = hasActiveShock && (uHeatStrength > 0.01) && (rMin < max(front * 1.02, 0.38));

  // --------------------------------------------------------------------------
  // 1) Friedlander N-wave refraction + 3D OBB Mach reflection & Huygens wrap
  // --------------------------------------------------------------------------
  float effRefract = 0.0;
  vec2 shockUvOffset = vec2(0.0);
  float linWaveZ = uCamFar;
  float causticBias = 0.0;
  float crestBrightOut = 0.0;
  vec3 schlierenSheen = vec3(0.0);

  if (nearShock && rMin < outerOptR) {
    float insideSq = max(0.0, front * front - rMin * rMin);
    float tFront = max(0.0, -bDot - sqrt(insideSq));

    if (tFront < stopNorm) {
      vec3 pSurf = origin + ray * tFront;
      vec3 worldPos = uEye + ray * (tFront * radius);
      float surfLen = length(pSurf);
      vec3 domeDir = surfLen > 1e-4 ? (pSurf / surfLen) : vec3(0.0, 1.0, 0.0);

      // Smooth non-binary 8-tap screen-space depth probe gated to shock rim / OBB band
      float tFrontLinZ = (tFront * radius) * cosCam;
      float screenWrap = 0.0;
      float screenLip = 0.0;
      vec2 wrapDir2 = vec2(0.0);
      if (abs(rMin - front) < width * 2.25 || uObsCount > 0) {
        float outerPx = clamp(min(safeVP.x, safeVP.y) * 0.012, 5.0, 12.0);
        vec2 outerStep = outerPx / safeVP;
        float tolO = max(2.5, tFrontLinZ * 0.032);
        float oBlocked = 0.0;
        vec2 openDir = vec2(0.0);
        for (int i = 0; i < 8; ++i) {
          float ang8 = float(i) * 0.78539816;
          vec2 d8 = vec2(cos(ang8), sin(ang8));
          vec2 pUv = clamp(uv + d8 * outerStep, vec2(0.001), vec2(0.999));
          float pd = texture(uSceneDepthTex, pUv).r;
          float pLin = pd < 0.99999 ? linearizeRawDepth(pd, uCamNear, uCamFar) : uCamFar;
          float blk = 1.0 - smoothstep(tFrontLinZ - tolO, tFrontLinZ - tolO * 0.15, pLin);
          oBlocked += blk;
          openDir += d8 * (1.0 - blk);
        }
        screenWrap = oBlocked * 0.125;
        screenLip = saturate(4.0 * screenWrap * (1.0 - screenWrap));
        wrapDir2 = length(openDir) > 1e-4 ? normalize(openDir) : vec2(0.0);
      }

      // Exact 3D OBB diffraction (windward 1.8x-2.6x Mach reflection + leeward Huygens lag)
      float machNorm = saturate(uShockStrength * (1.0 - uAge / max(uPressureLife, 0.5)));
      ObbDiffraction obbD = evalObbShockDiffraction(worldPos, uCenter, frontM, widthM, machNorm);

      float turbCoarse = fbm2Smooth(domeDir * (3.8 + variant.w * 2.0) + variant.xyz * 4.2, uNoiseTex);
      float turbFine = fbm2Smooth(domeDir * 9.5 - variant.xyz * 2.6 + vec3(0.0, uAge * 0.25, 0.0), uNoiseTex);
      float microWarp = (turbCoarse - 0.5) * 0.11 + (turbFine - 0.5) * 0.04;

      // Effective radius incorporates exact Huygens detour lag (r_eff = r_direct + lag -> front lags behind obstacle)
      float lagNorm = obbD.lagM / radius + 0.20 * width * screenWrap;
      float rPerturbed = max(0.05, front + width * microWarp - lagNorm);
      float uParam = rMin / rPerturbed;
      float relSigma = clamp(width / max(rPerturbed, 0.12), 0.050, 0.26);
      float negBoost = isThermobaric ? 2.25 : (isNuclear ? 1.98 : 1.78);

      float nWaveSigned = 0.0, nWaveEnv = 0.0, crestBright = 0.0, crestDark = 0.0;
      evalFriedlanderNWave(uParam, relSigma, negBoost, nWaveSigned, nWaveEnv, crestBright, crestDark);

      float lipTot = saturate(max(obbD.shearLip, screenLip * 0.85));
      float windwardAmp = 1.0 + obbD.reflectionBoost; // 1.8x..2.6x windward Mach reflection!
      float obsAmp = obbD.transmission * windwardAmp * (1.0 - 0.22 * screenWrap) + 0.48 * lipTot;
      float crestCombined = saturate(max(crestBright, obbD.reflCrest * 0.92));

      float yMask = isSurface ? smoothstep(-0.10, 0.20, pSurf.y / max(width, 0.04)) : 1.0;
      float depthClear = smoothstep(0.0, max(width * 0.30, 0.035), stopNorm - tFront);
      float limbFactor = smoothstep(0.06, 0.66, uParam);
      float organicMod = 0.82 + 0.34 * turbCoarse;

      float rawEnv = max(nWaveEnv, max(lipTot * 0.36, obbD.reflCrest * 0.62));
      effRefract = saturate(rawEnv * obsAmp * yMask * depthClear * limbFactor * organicMod * smoothstep(0.0, 0.055, uAge) * uShockStrength);
      crestBrightOut = crestCombined;

      if (effRefract > 0.001) {
        vec4 clipCenter = uVP * vec4(worldPos, 1.0);
        vec3 bendDir = safeNormalize(domeDir + vec3(turbCoarse - 0.5, (turbFine - 0.5) * 0.5, turbFine - 0.5) * 0.12 + obbD.bendCurl * 0.60, domeDir);
        float dispWorld = widthM * (isNuclear || isThermobaric ? 2.65 : 2.35);
        vec4 clipDisp = uVP * vec4(worldPos + bendDir * dispWorld, 1.0);

        if (clipCenter.w > 1e-4 && clipDisp.w > 1e-4) {
          vec2 baseDir = ((clipDisp.xy / clipDisp.w) - (clipCenter.xy / clipCenter.w)) * 0.5;
          if (screenLip > 0.02) {
            baseDir += wrapDir2 * (length(baseDir) * 0.38 * screenLip);
          }
          float signFactor = nWaveSigned + obbD.reflCrest * 0.55;
          shockUvOffset = baseDir * signFactor * saturate(obsAmp * yMask * depthClear * limbFactor * uShockStrength);
          float maxOff = isNuclear || isThermobaric ? 0.0155 : 0.0135;
          float offLen = length(shockUvOffset);
          if (offLen > maxOff) shockUvOffset *= maxOff / offLen;

          linWaveZ = tFrontLinZ;
          float lipBoost = 1.0 + 0.65 * lipTot + 0.85 * obbD.reflectionBoost;
          causticBias = (crestCombined * 0.20 * lipBoost - crestDark * 0.11 * obbD.transmission) * effRefract;

          // Subtle Schlieren grazing rim sheen (stronger on windward Mach reflection crescent!)
          float fwdScatter = pow(max(0.0, dot(-ray, lightDir)), 3.2);
          float rimFres = pow(max(0.0, 1.0 - abs(dot(domeDir, ray))), 2.6);
          float sheenAmt = (crestCombined * (0.018 + 0.046 * fwdScatter) + lipTot * 0.042 + obbD.reflCrest * 0.085)
                         * effRefract * (0.28 + 0.72 * rimFres) * obbD.transmission;
          vec3 sheenCol = onLand ? vec3(1.00, 0.90, 0.76) : (onWater ? vec3(0.84, 0.93, 1.00) : vec3(0.92, 0.96, 1.00));
          schlierenSheen = sheenCol * sheenAmt * (isFocused ? 1.25 : 1.0);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 2) Convective Blast Heat Shimmer + Hypersonic Reentry Wake Heat Shimmer
  // --------------------------------------------------------------------------
  float effHeat = 0.0;
  vec2 heatUvOffset = vec2(0.0);
  float linHeatZ = uCamFar;

  if (wantBlastHeat) {
    float heatFade = 1.0 - smoothstep(uPressureLife * 0.45, uPressureLife * 0.96, uAge);
    float tAxis = clamp(-dot(origin.xz, ray.xz) / max(dot(ray.xz, ray.xz), 1e-4), 0.0, min(stopNorm, length(origin) + front + 1.4));
    vec3 pHeat = origin + ray * tAxis;
    vec2 windDir = length(uWindXZ) > 1e-3 ? normalize(uWindXZ) : vec2(0.86, 0.51);
    vec2 relXZ = pHeat.xz - windDir * (0.04 * max(pHeat.y, 0.0) * pow(max(uAge, 0.001), 0.9));
    float plumeR = max(0.35, (isNuclear ? 0.95 : 0.72) + front * 0.30);
    float radialEnv = 1.0 - smoothstep(plumeR * 0.25, plumeR * 1.15, length(relXZ));
    float vertEnv = isSurface
      ? smoothstep(-0.08, 0.22, pHeat.y) * (1.0 - smoothstep(plumeR * 1.9, plumeR * 3.6, pHeat.y))
      : (1.0 - smoothstep(plumeR * 0.9, plumeR * 2.2, abs(pHeat.y)));
    float depthKeep = smoothstep(0.0, max(width * 0.35, 0.05), stopNorm - tAxis);

    effHeat = saturate(uHeatStrength * heatFade * radialEnv * vertEnv * depthKeep);
    if (effHeat > 0.002) {
      vec3 hc1 = vec3(pHeat.x * 2.4, pHeat.y * 1.35 - uAge * 1.4, pHeat.z * 2.4) + variant.xyz * 3.7;
      vec2 turb = texture(uNoiseTex, hc1 * 0.36).rg - 0.5;
      heatUvOffset = vec2(turb.x, turb.y * 0.65) * (0.0085 * effHeat);
      linHeatZ = (tAxis * radius) * cosCam;
    }
  }

  // Reentry wake heat shimmer proxies (Oreshnik / Kinzhal / Zircon ionized wake)
  if (hasShimmer) {
    for (int s = 0; s < 4; ++s) {
      if (s >= uShimmerCount) break;
      vec3 sCenter = uShimmerPosR[s].xyz;
      float sRad = max(uShimmerPosR[s].w, 1.0);
      vec3 sAxis = safeNormalize(uShimmerDirS[s].xyz, vec3(0.0, 1.0, 0.0));
      float sStr = clamp(uShimmerDirS[s].w, 0.0, 1.0);
      float halfLen = max(uShimmerLen[s] * 0.5, sRad * 2.2);
      if (sStr <= 0.005) continue;

      vec3 oc = uEye - sCenter;
      float tS = max(0.0, -dot(oc, ray));
      if (tS >= stopWorld) continue;
      vec3 pW = uEye + ray * tS;
      vec3 rel = pW - sCenter;
      float along = dot(rel, sAxis);
      float perp = length(rel - sAxis * along);
      // Centered wake cylinder spanning [-halfLen .. +halfLen] along missile axis
      if (abs(along) > halfLen) continue;
      float tailFrac = saturate(0.5 - along / max(2.0 * halfLen, 1.0));
      float localR = sRad * (0.68 + 0.72 * tailFrac);
      float rMask = 1.0 - smoothstep(localR * 0.15, localR, perp);
      float aMask = 1.0 - smoothstep(halfLen * 0.45, halfLen, abs(along));
      float shW = saturate(rMask * aMask * sStr);
      if (shW > 0.003) {
        vec3 sc = (rel / max(sRad, 1.0)) * 0.55 + sAxis * (uTime * 4.2);
        vec2 turb = texture(uNoiseTex, sc * 0.42).rg - 0.5;
        vec2 shOff = turb * (0.0095 * shW);
        heatUvOffset += shOff;
        effHeat = max(effHeat, shW);
        linHeatZ = min(linHeatZ, tS * cosCam);
      }
    }
    float hLen = length(heatUvOffset);
    if (hLen > 0.0052) heatUvOffset *= 0.0052 / hLen;
  }

  // --------------------------------------------------------------------------
  // 3) Patchy Prandtl-Glauert condensation veil (capA <= 0.18 Air) + Mach skirt
  // --------------------------------------------------------------------------
  vec4 haze = vec4(0.0);
  if (nearShock && front > 0.03) {
    float outerR = outerHazeR;
    float innerR = max(0.0, front - width * (onLand ? 1.85 : 1.25));
    vec2 outerHit = intersectSphereShell(origin, ray, outerR);
    if (outerHit.y > outerHit.x) {
      float t0 = max(0.0, outerHit.x);
      float t1 = min(stopNorm, outerHit.y);
      if (isSurface) {
        float floorY = onLand ? (-0.12 * width) : (-0.05 * width);
        if (abs(ray.y) < 1e-6) {
          if (origin.y < floorY) t1 = t0;
        } else {
          float tFloor = (floorY - origin.y) / ray.y;
          if (ray.y > 0.0) t0 = max(t0, tFloor);
          else t1 = min(t1, tFloor);
        }
      }

      if (t1 > t0) {
        float segStart[2];
        float segEnd[2];
        int segCount = 1;
        segStart[0] = t0;
        segEnd[0] = t1;
        if (innerR > 0.015) {
          vec2 innerHit = intersectSphereShell(origin, ray, innerR);
          if (innerHit.y > innerHit.x) {
            float i0 = max(t0, innerHit.x);
            float i1 = min(t1, innerHit.y);
            if (i1 > i0) {
              segStart[0] = t0; segEnd[0] = i0;
              segStart[1] = i1; segEnd[1] = t1;
              segCount = 2;
            }
          }
        }

        float trans = 1.0;
        vec3 hazeCol = vec3(0.0);
        const int SHELL_STEPS = 8;
        float hazeU = smoothstep(uPressureLife * 0.18, uPressureLife * 0.96, uAge);
        float hazeUPow = hazeU > 1e-5 ? pow(hazeU, 0.92) : 0.0;
        float fadeRem = max(1.0 - smoothstep(uPressureLife * 0.20, uPressureLife * 0.985, uAge), 0.0);
        float fade = smoothstep(0.0, 0.08, uAge) * (fadeRem > 1e-5 ? pow(fadeRem, 2.20) : 0.0);

        for (int seg = 0; seg < 2; ++seg) {
          if (seg >= segCount) break;
          float segLen = segEnd[seg] - segStart[seg];
          if (segLen <= 1e-4) continue;
          float stepLen = segLen / float(SHELL_STEPS);
          for (int i = 0; i < SHELL_STEPS; ++i) {
            float d = segStart[seg] + (float(i) + jitter) * stepLen;
            vec3 p = origin + ray * d;
            if (isSurface && p.y < -0.06 * width) continue;

            vec3 domeVec = vec3(p.x, isSurface ? max(0.0, p.y) : p.y, p.z);
            float domeDist = length(domeVec);
            vec3 domeDir = domeDist > 1e-4 ? (domeVec / domeDist) : vec3(0.0, 1.0, 0.0);
            float humidity = fbm2Smooth(domeDir * 4.2 + variant.xyz * 4.0 - vec3(0.0, uAge * 0.35, 0.0), uNoiseTex);
            float fineWisp = fbm2Smooth(domeDir * 9.5 + variant.yzx * 6.0 + vec3(uAge * 0.28, -uAge * 0.52, 0.0), uNoiseTex);
            float wispMix = humidity * 0.62 + fineWisp * 0.38;

            float rDome = (domeDist - (front + width * (humidity - 0.5) * 0.06)) / width;
            float wakeBand = smoothstep(-1.12, -0.18, rDome) * (1.0 - smoothstep(-0.06, 0.12, rDome));
            float fresnel = pow(max(0.0, 1.0 - abs(dot(domeDir, ray))), 2.4);
            float strata = pow(max(0.0, 0.5 + 0.5 * sin((p.y / max(front, 0.25)) * 10.0 + variant.y * 6.0 + 3.0 * (humidity - 0.5))), 1.85);
            float hazeThresh = mix(0.38, 0.92, hazeUPow);
            float patchMask = smoothstep(hazeThresh, hazeThresh + mix(0.38, 0.16, hazeU), wispMix);
            float poleRelief = 1.0 - 0.62 * pow(max(abs(domeDir.y), 0.0), 2.2);
            float domeDensity = wakeBand * strata * patchMask * poleRelief * (0.14 + 0.86 * fresnel) * (isAir ? 0.68 : 0.78);

            // Surface sea spray / land dust Mach-stem skirt
            float ringDensity = 0.0;
            if (!isAir && p.y < width * 0.58) {
              float radialXZ = length(p.xz);
              float collar = exp(-sq((radialXZ - front) / (width * 0.36)));
              float hEnv = (1.0 - smoothstep(0.02 * width, width * 0.50, p.y)) * smoothstep(-0.01, 0.04, p.y);
              ringDensity = collar * hEnv * patchMask * (onLand ? 2.15 : 1.05);
            }

            float dens = max(domeDensity, ringDensity);
            if (dens > 0.001) {
              float depthFade = smoothstep(0.0, max(stepLen * 1.5, 0.035), stopNorm - d);
              float alpha = (1.0 - exp(-dens * stepLen / width * 0.55)) * depthFade;
              if (alpha > 0.0005) {
                float sunLit = 0.30 + 0.70 * saturate(dot(domeDir, lightDir) * 0.5 + 0.5);
                vec3 vCol = onLand
                  ? mix(vec3(0.07, 0.055, 0.042), vec3(0.38, 0.29, 0.20), sunLit)
                  : (onWater ? mix(vec3(0.06, 0.08, 0.11), vec3(0.38, 0.46, 0.56), sunLit)
                             : mix(vec3(0.06, 0.07, 0.09), vec3(0.34, 0.38, 0.44), sunLit));
                hazeCol += trans * vCol * alpha;
                trans *= 1.0 - alpha;
              }
            }
          }
        }
        float rawHazeA = 1.0 - trans;
        // Strict Air condensation ceiling capA <= 0.18 (zero soap-bubble spheres!)
        float capA = isAir ? 0.18 : (onWater ? 0.28 : 0.48);
        float hazeLimit = rawHazeA > 0.001 ? inversesqrt(1.0 + sq(rawHazeA / capA)) : 0.0;
        float hazeFade = fade * (0.30 + 0.70 * exp(-uAge * 0.52));
        haze = vec4(hazeCol, rawHazeA) * (hazeLimit * hazeFade);
      }
    }
  }

  if (effRefract <= 0.0005 && effHeat <= 0.001 && haze.a <= 0.0005) discard;

  vec3 baseBg = texture(uSceneTex, uv).rgb;
  vec3 opticalBg = baseBg;

  // Apply convective / reentry wake heat shimmer with linearized foreground depth guard
  if (effHeat > 0.001 && dot(heatUvOffset, heatUvOffset) > 1e-11) {
    float hTol = max(1.8, linHeatZ * 0.018);
    vec2 hUvG = clamp(uv + heatUvOffset, vec2(0.001), vec2(0.999));
    vec2 hUvB = clamp(uv + heatUvOffset * 1.05, vec2(0.001), vec2(0.999));
    vec2 hUvR = clamp(uv + heatUvOffset * 0.95, vec2(0.001), vec2(0.999));

    float hdG = texture(uSceneDepthTex, hUvG).r;
    float hdB = texture(uSceneDepthTex, hUvB).r;
    float hdR = texture(uSceneDepthTex, hUvR).r;
    float hlG = hdG < 0.99999 ? linearizeRawDepth(hdG, uCamNear, uCamFar) : uCamFar;
    float hlB = hdB < 0.99999 ? linearizeRawDepth(hdB, uCamNear, uCamFar) : uCamFar;
    float hlR = hdR < 0.99999 ? linearizeRawDepth(hdR, uCamNear, uCamFar) : uCamFar;

    float hvG = smoothstep(linHeatZ - hTol, linHeatZ + hTol * 0.35, hlG);
    float hvB = smoothstep(linHeatZ - hTol, linHeatZ + hTol * 0.35, hlB);
    float hvR = smoothstep(linHeatZ - hTol, linHeatZ + hTol * 0.35, hlR);

    vec2 hSafeG = mix(uv, hUvG, hvG);
    vec2 hSafeB = mix(hSafeG, hUvB, hvB);
    vec2 hSafeR = mix(hSafeG, hUvR, hvR);

    vec3 shimmered = vec3(
      texture(uSceneTex, hSafeR).r,
      texture(uSceneTex, hSafeG).g,
      texture(uSceneTex, hSafeB).b
    );
    opticalBg = mix(baseBg, shimmered, effHeat * hvG);
  }

  // Apply Friedlander N-wave refraction with LOCKED physical Cauchy dispersion (n_B > n_G > n_R, +/-7.2% crest-only)
  if (effRefract > 0.0005 && dot(shockUvOffset, shockUvOffset) > 1e-12) {
    float disp = 0.072 * (0.20 + 0.80 * crestBrightOut);
    vec2 uvB = clamp(uv + shockUvOffset * (1.0 + disp), vec2(0.001), vec2(0.999));
    vec2 uvG = clamp(uv + shockUvOffset, vec2(0.001), vec2(0.999));
    vec2 uvR = clamp(uv + shockUvOffset * (1.0 - disp), vec2(0.001), vec2(0.999));

    float tol = max(1.6, linWaveZ * 0.016);
    float dB = texture(uSceneDepthTex, uvB).r;
    float dG = texture(uSceneDepthTex, uvG).r;
    float dR = texture(uSceneDepthTex, uvR).r;
    float lB = dB < 0.99999 ? linearizeRawDepth(dB, uCamNear, uCamFar) : uCamFar;
    float lG = dG < 0.99999 ? linearizeRawDepth(dG, uCamNear, uCamFar) : uCamFar;
    float lR = dR < 0.99999 ? linearizeRawDepth(dR, uCamNear, uCamFar) : uCamFar;

    float visB = smoothstep(linWaveZ - tol, linWaveZ + tol * 0.35, lB);
    float visG = smoothstep(linWaveZ - tol, linWaveZ + tol * 0.35, lG);
    float visR = smoothstep(linWaveZ - tol, linWaveZ + tol * 0.35, lR);

    vec2 safeG = mix(uv, uvG, visG);
    vec2 safeB = mix(safeG, uvB, visB);
    vec2 safeR = mix(safeG, uvR, visR);

    vec3 refracted = vec3(
      texture(uSceneTex, safeR).r,
      texture(uSceneTex, safeG).g,
      texture(uSceneTex, safeB).b
    );

    float shadowgraph = max(0.76, 1.0 + causticBias * visG);
    vec3 shockRgb = refracted * shadowgraph + schlierenSheen * visG;
    opticalBg = mix(opticalBg, shockRgb, effRefract * visG);
  }

  vec3 finalRgb = haze.rgb + opticalBg * (1.0 - haze.a);
  fragColor = vec4(finalRgb, 1.0);
}
`;

// ============================================================================
// 4. GPU-Instanced Ballistic Gravity Water Splash Columns (1 Draw Call Total)
// ============================================================================
export const WATER_SPLASH_VS = /* glsl */ `
precision highp float;

in vec3 aOrigin;     // world splash start (m)
in vec3 aVel;        // initial ballistic launch velocity (m/s)
in vec4 aTiming;     // (spawnTime, life, drag, gravity)
in vec4 aStyle;      // (baseWidth, endWidth, seed, role: 0=column, 1=crown, 2=mist)

uniform float uTime;
uniform vec2 uWindXZ;
uniform vec3 uCamPos;

out vec2 vUv;
out float vAgeNorm;
out float vSeed;
out float vRole;
out vec3 vWorldPos;
out vec3 vNormalApprox;
out float vAlpha;

float dragTravel(float t, float d) {
  float dt = d * t;
  if (dt < 0.02) return t * (1.0 - 0.5 * dt + dt * dt * 0.1666667);
  return (1.0 - exp(-dt)) / d;
}

float dragGrav(float t, float d) {
  float dt = d * t;
  if (dt < 0.02) return 0.5 * t * t * (1.0 - dt * 0.3333333);
  return (t - dragTravel(t, d)) / d;
}

vec3 evalBallisticPos(vec3 p0, vec3 v0, float t, float drag, float grav, vec2 wind) {
  float d = max(drag, 0.001);
  float tr = dragTravel(t, d);
  float gd = dragGrav(t, d);
  float wl = max(0.0, t - tr);
  return p0 + v0 * tr + vec3(wind.x * 0.35 * wl, -grav * gd, wind.y * 0.35 * wl);
}

void main() {
  float spawnT = aTiming.x;
  float life = max(aTiming.y, 0.001);
  float t = uTime - spawnT;
  if (t <= 0.0 || t >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0);
    vAgeNorm = 1.0;
    vSeed = 0.0;
    vRole = 0.0;
    vWorldPos = vec3(0.0);
    vNormalApprox = vec3(0.0, 1.0, 0.0);
    vAlpha = 0.0;
    return;
  }

  float drag = aTiming.z;
  float grav = aTiming.w;
  float ageNorm = clamp(t / life, 0.0, 1.0);
  float role = aStyle.w;

  // Elongated water ribbon segment spanning trailing ballistic arc from tTail -> tHead
  float spanDt = role > 1.5 ? 0.06 : (role > 0.5 ? 0.14 : 0.22);
  float tTail = max(0.0, t - spanDt * (0.45 + 0.55 * (1.0 - ageNorm)));
  vec3 posHead = evalBallisticPos(aOrigin, aVel, t, drag, grav, uWindXZ);
  vec3 posTail = evalBallisticPos(aOrigin, aVel, tTail, drag, grav, uWindXZ);

  // Clamp base surge mist above water surface while letting falling arcs plunge cleanly into sea
  if (role > 1.5) {
    posHead.y = max(posHead.y, 0.35);
    posTail.y = max(posTail.y, 0.25);
  }
  if (posHead.y < -4.5 && posTail.y < -4.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    vUv = vec2(0.0);
    vAgeNorm = 1.0;
    vSeed = 0.0;
    vRole = role;
    vWorldPos = posHead;
    vNormalApprox = vec3(0.0, 1.0, 0.0);
    return;
  }

  float vFrac = position.y * 0.5 + 0.5; // 0 = tail, 1 = head
  vec3 spinePos = mix(posTail, posHead, vFrac);
  vec3 tangent = posHead - posTail;
  float tLen = length(tangent);
  vec3 axis = tLen > 0.01 ? (tangent / tLen) : vec3(0.0, 1.0, 0.0);
  vec3 toCam = normalize(uCamPos - spinePos);
  vec3 side = cross(axis, toCam);
  float sLen = length(side);
  side = sLen > 1e-4 ? (side / sLen) : vec3(1.0, 0.0, 0.0);

  // Broaden smoothly as liquid sheets atomize into sea spray; taper tip softly
  float width = mix(aStyle.x, aStyle.y, pow(ageNorm, 0.65));
  float taper = role > 1.5 ? 1.0 : mix(0.88, 0.58, vFrac);
  float minLen = width * (role > 1.5 ? 1.15 : 1.55);
  vec3 center = 0.5 * (posHead + posTail);
  float halfLen = max(0.5 * tLen, 0.5 * minLen);
  vec3 worldPos = center + axis * (position.y * halfLen) + side * (position.x * width * taper);

  // Water-entry fade below sea level (y < 0) + soft birth & feathered end fade reaching 0 before expiry
  float subFade = smoothstep(-2.4, 0.4, worldPos.y);
  float birthFade = smoothstep(0.0, 0.06, ageNorm);
  float endRem = max(0.0, 1.0 - smoothstep(0.18, 0.985, ageNorm));
  float endFade = endRem > 1e-5 ? pow(endRem, 1.75) : 0.0;

  vUv = position.xy * 0.5 + 0.5;
  vAgeNorm = ageNorm;
  vSeed = aStyle.z;
  vRole = role;
  vWorldPos = worldPos;
  vNormalApprox = normalize(side * position.x * 0.72 + toCam * 0.52 + vec3(0.0, 0.46, 0.0));
  vAlpha = birthFade * endFade * subFade * (role > 1.5 ? 0.52 : (role > 0.5 ? 0.72 : 0.80));

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

export const WATER_SPLASH_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
in float vAgeNorm;
in float vSeed;
in float vRole;
in vec3 vWorldPos;
in vec3 vNormalApprox;
in float vAlpha;

out vec4 fragColor;

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform vec3 uCamPos;
uniform vec3 uFlashPos;
uniform vec3 uFlashCol;
uniform float uFlashIntensity;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  if (vAlpha <= 0.0001) discard;

  vec2 centered = vUv * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  if (r2 >= 1.0) discard;

  // Multi-octave aerated spray / sea-mist wispy breakup (zero flat circular disc cutoff!)
  vec2 nCoord = vec2(vUv.x * 3.6 + vSeed * 13.7, vUv.y * 5.2 - vAgeNorm * 3.4 + vSeed * 7.1);
  float n0 = noise2(nCoord);
  float n1 = noise2(nCoord * 2.4 + vec2(4.1 + n0 * 0.9, 1.9 - vAgeNorm * 1.4));
  float n2 = noise2(nCoord * 5.1 + vec2(n1 * 1.2, -n0 * 1.1 + vAgeNorm * 2.1));
  float foamTex = n0 * 0.46 + n1 * 0.34 + n2 * 0.20;

  // Soft feathered edge-inward mist erosion climbing smoothly to 0.94 with per-sheet phase offset
  float radBase = max(0.0, 1.0 - r2);
  float radEnv = radBase > 1e-5 ? pow(radBase, 1.55) : 0.0;
  float sheetPhase = fract(vSeed * 0.4317) * 0.14;
  float diss = smoothstep(0.14 + sheetPhase, 0.97, vAgeNorm);
  float dissPow = diss > 1e-5 ? pow(diss, 0.92) : 0.0;
  float sprayThresh = mix(0.18, 0.94, dissPow) + r2 * mix(0.18, 0.34, diss);
  float sprayField = foamTex * 0.78 + radEnv * 0.22 * (1.0 - diss * 0.85);
  float droplets = smoothstep(sprayThresh, sprayThresh + mix(0.32, 0.14, diss), sprayField);
  float mistThin = 1.0 / (1.0 + 1.65 * (vAgeNorm > 1e-5 ? pow(clamp(vAgeNorm, 0.0, 1.0), 1.25) : 0.0));
  float alpha = radEnv * droplets * mistThin * vAlpha;
  if (alpha <= 0.00005) discard;

  vec3 viewDir = normalize(uCamPos - vWorldPos);
  vec3 sunDir = normalize(uSunDir);
  vec3 nrm = normalize(vNormalApprox);

  // Photometric sea-spray shading: backlit sun silver-lining + twilight sky fill + dynamic blast bounce
  float ndl = clamp(dot(nrm, sunDir) * 0.5 + 0.5, 0.0, 1.0);
  float backLight = pow(max(0.0, dot(-viewDir, sunDir)), 3.2);
  vec3 shadowCol = max(uAmbientSky, vec3(0.055, 0.075, 0.105)) * 1.45;
  vec3 litCol = vec3(0.62, 0.70, 0.78) * max(uSunColor, vec3(0.95, 0.88, 0.80));
  vec3 sprayRgb = mix(shadowCol, litCol, ndl * 0.82 + 0.18) + litCol * backLight * 0.42;

  // Adjacent warhead flash rim-lights the rising water column warm amber / cyan
  if (uFlashIntensity > 0.05) {
    vec3 toFlash = uFlashPos - vWorldPos;
    float fDist = length(toFlash);
    float atten = uFlashIntensity / max(fDist * fDist * 0.0028 + 1.0, 1.0);
    float fDot = clamp(dot(nrm, toFlash / max(fDist, 0.1)) * 0.5 + 0.5, 0.0, 1.0);
    sprayRgb += uFlashCol * min(atten * fDot * 0.18, 1.25);
  }

  fragColor = vec4(sprayRgb, clamp(alpha, 0.0, 0.92));
}
`;

// ============================================================================
// Scissor Rect Helper (projects 3D AABB into native renderTarget pixels)
// ============================================================================
const _tmpCorners = Array.from({ length: 8 }, () => new THREE.Vector3());
const _tmpProj = new THREE.Vector4();

function projectWorldBoxToScissor(minX, minY, minZ, maxX, maxY, maxZ, vpMat, targetW, targetH, padPx = 10) {
  _tmpCorners[0].set(minX, minY, minZ);
  _tmpCorners[1].set(maxX, minY, minZ);
  _tmpCorners[2].set(minX, maxY, minZ);
  _tmpCorners[3].set(maxX, maxY, minZ);
  _tmpCorners[4].set(minX, minY, maxZ);
  _tmpCorners[5].set(maxX, minY, maxZ);
  _tmpCorners[6].set(minX, maxY, maxZ);
  _tmpCorners[7].set(maxX, maxY, maxZ);

  let ndcMinX = Infinity;
  let ndcMinY = Infinity;
  let ndcMaxX = -Infinity;
  let ndcMaxY = -Infinity;
  let anyInFront = false;
  let anyBehind = false;

  for (let i = 0; i < 8; i++) {
    const c = _tmpCorners[i];
    _tmpProj.set(c.x, c.y, c.z, 1.0).applyMatrix4(vpMat);
    if (_tmpProj.w <= 0.05) {
      anyBehind = true;
      continue;
    }
    anyInFront = true;
    const invW = 1.0 / _tmpProj.w;
    const nx = _tmpProj.x * invW;
    const ny = _tmpProj.y * invW;
    if (nx < ndcMinX) ndcMinX = nx;
    if (ny < ndcMinY) ndcMinY = ny;
    if (nx > ndcMaxX) ndcMaxX = nx;
    if (ny > ndcMaxY) ndcMaxY = ny;
  }

  if (!anyInFront) return null;
  // If any corner crosses behind camera plane (camera inside or grazing volume), use full viewport safely
  if (anyBehind) {
    return { x: 0, y: 0, w: targetW, h: targetH };
  }
  if (ndcMaxX < -1.02 || ndcMinX > 1.02 || ndcMaxY < -1.02 || ndcMinY > 1.02) return null;

  const x0 = Math.max(0, Math.floor((ndcMinX * 0.5 + 0.5) * targetW) - padPx);
  const y0 = Math.max(0, Math.floor((ndcMinY * 0.5 + 0.5) * targetH) - padPx);
  const x1 = Math.min(targetW, Math.ceil((ndcMaxX * 0.5 + 0.5) * targetW) + padPx);
  const y1 = Math.min(targetH, Math.ceil((ndcMaxY * 0.5 + 0.5) * targetH) + padPx);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 1 || h <= 1) return null;
  return { x: x0, y: y0, w, h };
}

// ============================================================================
// Normalize OBB Obstacle Uniform Arrays
// ============================================================================
function packObsUniforms(obsData, dstCenterYaw, dstHalfExt) {
  let count = 0;
  if (!obsData) return 0;

  // Format A: pre-packed { centerYaw / obsCenterYaw, halfExt / obsHalfExt, count / obsCount }
  const srcC = obsData.centerYaw || obsData.obsCenterYaw;
  const srcH = obsData.halfExt || obsData.obsHalfExt;
  if (Array.isArray(srcC) && Array.isArray(srcH)) {
    const n = Math.min(MAX_OBBS, Number.isFinite(obsData.count) ? obsData.count : (Number.isFinite(obsData.obsCount) ? obsData.obsCount : srcC.length));
    for (let i = 0; i < n; i++) {
      const c = srcC[i];
      const h = srcH[i];
      if (!c || !h) continue;
      dstCenterYaw[count].set(c.x || 0, c.y || 0, c.z || 0, c.w || 0);
      dstHalfExt[count].set(Math.abs(h.x || 0), Math.abs(h.y || 0), Math.abs(h.z || 0), h.w || 0);
      count++;
    }
    return count;
  }

  // Format B: array of OBB structs (or { obbs: [...] })
  const list = Array.isArray(obsData) ? obsData : (Array.isArray(obsData.obbs) ? obsData.obbs : null);
  if (!list) return 0;
  for (let i = 0; i < list.length && count < MAX_OBBS; i++) {
    const o = list[i];
    if (!o) continue;
    let cx = 0, cy = 0, cz = 0, hx = 0, hy = 0, hz = 0;
    if (o.center && o.halfExtents) {
      const c = readVec3(o.center);
      const h = readVec3(o.halfExtents);
      cx = c.x; cy = c.y; cz = c.z;
      hx = Math.abs(h.x); hy = Math.abs(h.y); hz = Math.abs(h.z);
    } else if (o.min && o.max) {
      const mn = readVec3(o.min);
      const mx = readVec3(o.max);
      cx = 0.5 * (mn.x + mx.x); cy = 0.5 * (mn.y + mx.y); cz = 0.5 * (mn.z + mx.z);
      hx = 0.5 * Math.abs(mx.x - mn.x); hy = 0.5 * Math.abs(mx.y - mn.y); hz = 0.5 * Math.abs(mx.z - mn.z);
    } else if (Number.isFinite(o.cx) && Number.isFinite(o.hx)) {
      cx = o.cx; cy = o.cy || 0; cz = o.cz || 0;
      hx = Math.abs(o.hx); hy = Math.abs(o.hy || 1); hz = Math.abs(o.hz || 1);
    } else {
      continue;
    }
    if (hx < 0.05 || hy < 0.05 || hz < 0.05) continue;
    const yaw = Number.isFinite(o.yaw) ? o.yaw : (Number.isFinite(o.rotationY) ? o.rotationY : 0);
    const kind = Number.isFinite(o.kind) ? o.kind : (Number.isFinite(o.flags) ? o.flags : 0);
    dstCenterYaw[count].set(cx, cy, cz, yaw);
    dstHalfExt[count].set(hx, hy, hz, kind);
    count++;
  }
  return count;
}

// ============================================================================
// Blast Warhead Kind Resolver
// ============================================================================
function resolveBlastKind(opts) {
  const raw = opts.kind !== undefined ? opts.kind : opts.warhead;
  if (typeof raw === 'string') {
    const s = raw.toLowerCase();
    if (s.includes('airburst') || s.includes('h2k') || s.includes('kinetic') || s.includes('intercept')) return 'airburst_h2k';
    if (s.includes('nuc')) return 'nuclear';
    if (s.includes('therm')) return 'thermobaric';
    if (s.includes('focus') || s.includes('tandem')) return 'focused';
    if (s.includes('clust')) return 'cluster';
    return 'conventional';
  }
  if (raw === WarheadKind.Nuclear) return 'nuclear';
  if (raw === WarheadKind.Thermobaric) return 'thermobaric';
  if (raw === WarheadKind.Focused) return 'focused';
  if (raw === WarheadKind.Cluster) return 'cluster';
  if (raw === 8 || raw === 0) return 'airburst_h2k'; // WarheadKind.Kinetic === 8
  return 'conventional';
}

function kindToShaderFloat(kindName) {
  if (kindName === 'airburst_h2k') return 0.0;
  if (kindName === 'nuclear') return 2.0;
  if (kindName === 'cluster') return 4.0;
  if (kindName === 'thermobaric') return 6.0;
  if (kindName === 'focused') return 7.0;
  return 1.0;
}

// ============================================================================
// Main Factory Export: createImpactVfxSystem(noise3D, blueNoiseTex)
// ============================================================================
export function createImpactVfxSystem(noise3D, blueNoiseTex) {
  let ownedNoise = null;
  let ownedBlueNoise = null;
  const resolvedNoise3D = noise3D || (ownedNoise = createFallbackNoise3D(16));
  const resolvedBlueNoise = blueNoiseTex || (ownedBlueNoise = createFallbackBlueNoise64());
  const fallbackDepthTex = createFallbackDepthTex();
  const fallbackSceneTex = createFallbackSceneTex();

  const group = new THREE.Group();
  group.name = 'ApogeeImpactVfxGroup';

  // Shared fullscreen quad + orthographic camera for volRT and sceneCopyRT passes
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();

  // Master OBB uniform arrays + dedicated per-draw culled arrays (zero aliasing, zero per-frame alloc!)
  const obsCenterYaw = Array.from({ length: MAX_OBBS }, () => new THREE.Vector4(0, 0, 0, 0));
  const obsHalfExt = Array.from({ length: MAX_OBBS }, () => new THREE.Vector4(0, 0, 0, 0));
  const drawObsCenterYaw = Array.from({ length: MAX_OBBS }, () => new THREE.Vector4(0, 0, 0, 0));
  const drawObsHalfExt = Array.from({ length: MAX_OBBS }, () => new THREE.Vector4(0, 0, 0, 0));
  let activeObsCount = 0;

  const shimmerPosR = Array.from({ length: MAX_SHIMMER_PROXIES }, () => new THREE.Vector4(0, 0, 0, 1));
  const shimmerDirS = Array.from({ length: MAX_SHIMMER_PROXIES }, () => new THREE.Vector4(0, 1, 0, 0));
  const shimmerLen = new Float32Array(MAX_SHIMMER_PROXIES);

  const sharedSunDir = new THREE.Vector3(0.68, 0.38, -0.62).normalize();
  const sharedSunColor = new THREE.Vector3(1.05, 0.94, 0.82);
  const sharedAmbientSky = new THREE.Vector3(0.055, 0.075, 0.115);

  // Pre-compiled Material 1: Nuclear Volumetric Mushroom Cloud
  const nuclearVolMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VOLUME_PROXY_VS,
    fragmentShader: NUCLEAR_VOLUME_FS,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvVP: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamFar: { value: 120000.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uHalfDepthTex: { value: fallbackDepthTex },
      uDepthIsLinear: { value: 1.0 },
      uBlueNoiseTex: { value: resolvedBlueNoise },
      uNoiseTex: { value: resolvedNoise3D },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: 100.0 },
      uAge: { value: 0.0 },
      uLife: { value: 16.5 },
      uSeed: { value: 1.0 },
      uSurface: { value: 0.0 },
      uWindXZ: { value: new THREE.Vector2(4.5, 2.6) },
      uSunDir: { value: sharedSunDir },
      uSunColor: { value: sharedSunColor },
      uAmbientSky: { value: sharedAmbientSky },
      uHumidity: { value: 0.78 },
      uStepScale: { value: 1.0 },
      uObsCenterYaw: { value: drawObsCenterYaw },
      uObsHalfExt: { value: drawObsHalfExt },
      uObsCount: { value: 0 },
    },
  });

  // Pre-compiled Material 2: General Volumetric Blast (airburst_h2k / HE / Thermo / Focused / Cluster)
  const impactVolMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VOLUME_PROXY_VS,
    fragmentShader: BLAST_VOLUME_FS,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvVP: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamFar: { value: 120000.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uHalfDepthTex: { value: fallbackDepthTex },
      uDepthIsLinear: { value: 1.0 },
      uBlueNoiseTex: { value: resolvedBlueNoise },
      uNoiseTex: { value: resolvedNoise3D },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: 40.0 },
      uAge: { value: 0.0 },
      uSeed: { value: 1.0 },
      uLife: { value: 5.0 },
      uKind: { value: 1.0 },
      uSurface: { value: 0.0 },
      uIncoming: { value: new THREE.Vector3(0, -1, 0) },
      uWindXZ: { value: new THREE.Vector2(4.5, 2.6) },
      uSunDir: { value: sharedSunDir },
      uSunColor: { value: sharedSunColor },
      uAmbientSky: { value: sharedAmbientSky },
      uStepScale: { value: 1.0 },
      uObsCenterYaw: { value: drawObsCenterYaw },
      uObsHalfExt: { value: drawObsHalfExt },
      uObsCount: { value: 0 },
    },
  });

  // Pre-compiled Material 3: Refractive Optical Shockwave + Cauchy B>G>R + 3D OBB + Wake Shimmer
  const shockOpticsMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VOLUME_PROXY_VS,
    fragmentShader: SHOCKWAVE_OPTICS_FS,
    transparent: false,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uVP: { value: new THREE.Matrix4() },
      uInvVP: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamNear: { value: 1.0 },
      uCamFar: { value: 120000.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uSceneTex: { value: fallbackSceneTex },
      uSceneDepthTex: { value: fallbackDepthTex },
      uBlueNoiseTex: { value: resolvedBlueNoise },
      uNoiseTex: { value: resolvedNoise3D },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: 40.0 },
      uAge: { value: 0.0 },
      uSeed: { value: 1.0 },
      uShockRadius: { value: 0.0 },
      uShockWidth: { value: 8.0 },
      uShockStrength: { value: 0.0 },
      uPressureLife: { value: 2.0 },
      uSurface: { value: 0.0 },
      uKind: { value: 1.0 },
      uWindXZ: { value: new THREE.Vector2(4.5, 2.6) },
      uSunDir: { value: sharedSunDir },
      uHeatStrength: { value: 0.0 },
      uObsCenterYaw: { value: drawObsCenterYaw },
      uObsHalfExt: { value: drawObsHalfExt },
      uObsCount: { value: 0 },
      uShimmerPosR: { value: shimmerPosR },
      uShimmerDirS: { value: shimmerDirS },
      uShimmerLen: { value: shimmerLen },
      uShimmerCount: { value: 0 },
      uTime: { value: 0.0 },
    },
  });

  const quadMesh = new THREE.Mesh(quadGeo, impactVolMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  // ============================================================================
  // Pre-allocated Single-Draw-Call Ballistic Water Splash Geometry (2400 arcs)
  // ============================================================================
  const splashGeo = new THREE.InstancedBufferGeometry();
  const unitQuad = new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]);
  splashGeo.setAttribute('position', new THREE.BufferAttribute(unitQuad, 3));
  splashGeo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1));

  const spOriginArr = new Float32Array(MAX_SPLASH_ARCS * 3);
  const spVelArr = new Float32Array(MAX_SPLASH_ARCS * 3);
  const spTimingArr = new Float32Array(MAX_SPLASH_ARCS * 4);
  const spStyleArr = new Float32Array(MAX_SPLASH_ARCS * 4);
  // Mark all arcs expired initially
  for (let i = 0; i < MAX_SPLASH_ARCS; i++) {
    spTimingArr[i * 4] = -1000.0;
    spTimingArr[i * 4 + 1] = 0.01;
  }

  const spOriginAttr = new THREE.InstancedBufferAttribute(spOriginArr, 3);
  const spVelAttr = new THREE.InstancedBufferAttribute(spVelArr, 3);
  const spTimingAttr = new THREE.InstancedBufferAttribute(spTimingArr, 4);
  const spStyleAttr = new THREE.InstancedBufferAttribute(spStyleArr, 4);
  spOriginAttr.setUsage(THREE.DynamicDrawUsage);
  spVelAttr.setUsage(THREE.DynamicDrawUsage);
  spTimingAttr.setUsage(THREE.DynamicDrawUsage);
  spStyleAttr.setUsage(THREE.DynamicDrawUsage);

  splashGeo.setAttribute('aOrigin', spOriginAttr);
  splashGeo.setAttribute('aVel', spVelAttr);
  splashGeo.setAttribute('aTiming', spTimingAttr);
  splashGeo.setAttribute('aStyle', spStyleAttr);
  splashGeo.instanceCount = MAX_SPLASH_ARCS;

  const splashMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: WATER_SPLASH_VS,
    fragmentShader: WATER_SPLASH_FS,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uWindXZ: { value: new THREE.Vector2(4.5, 2.6) },
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: sharedSunDir },
      uSunColor: { value: sharedSunColor },
      uAmbientSky: { value: sharedAmbientSky },
      uFlashPos: { value: new THREE.Vector3() },
      uFlashCol: { value: new THREE.Vector3(1.0, 0.72, 0.34) },
      uFlashIntensity: { value: 0.0 },
    },
  });

  const splashMesh = new THREE.Mesh(splashGeo, splashMat);
  splashMesh.name = 'ApogeeBallisticWaterSplashes';
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 14;
  splashMesh.onBeforeRender = (_renderer, _scene, camera) => {
    splashMat.uniforms.uCamPos.value.copy(camera.position);
  };
  group.add(splashMesh);

  // ============================================================================
  // Pooled Simulation State (Zero Runtime Heap Churn)
  // ============================================================================
  const blasts = Array.from({ length: MAX_ACTIVE_BLASTS }, () => ({
    active: false,
    kindName: 'conventional',
    kindFloat: 1.0,
    surface: 0, // 0=Sea, 1=Land, 2=Air
    center: new THREE.Vector3(),
    incoming: new THREE.Vector3(0, -1, 0),
    radius: 36.0,
    tier: 1,
    age: 0.0,
    life: 6.0,
    seed: 1.0,
    flashIntensity: 0.0,
    flashBase: 0.0,
    flashColor: new THREE.Color(0xffb454),
    flashDecay: 5.5,
  }));

  const shocks = Array.from({ length: MAX_ACTIVE_SHOCKS }, () => ({
    active: false,
    kindName: 'conventional',
    kindFloat: 1.0,
    surface: 0,
    center: new THREE.Vector3(),
    radius: 36.0,
    age: 0.0,
    life: 2.0,
    maxShockR: 260.0,
    shockRadius: 0.0,
    shockWidth: 8.0,
    strength: 0.0,
    heatStrength: 0.0,
    seed: 1.0,
  }));

  const oceanWaves = Array.from({ length: MAX_OCEAN_WAVES }, () => ({
    active: false,
    x: 0,
    z: 0,
    age: 0,
    life: 6.0,
    amp: 0,
    amplitude: 0,
    radius: 0,
    speed: 24.0,
    isNuclear: false,
    strength: 0,
  }));

  const activeFlashPool = Array.from({ length: MAX_FLASH_LIGHTS }, () => ({
    position: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    color: new THREE.Color(),
    col: new THREE.Vector3(),
    intensity: 0,
    radius: 0,
    age: 0,
  }));

  let simTime = 0.0;
  let splashArcCursor = 0;
  let splashGeoDirty = false;
  let splashSeq = 1;
  let blastSeq = 1;
  let waveCursor = 0;
  let pendingRecoil = null;
  let warmedUp = false;

  const _vpMat = new THREE.Matrix4();
  const _invVPMat = new THREE.Matrix4();
  const _camFwd = new THREE.Vector3();
  const _prevScissor = new THREE.Vector4();
  const _sortBuf = [];

  function allocBlastSlot() {
    let oldestIdx = 0;
    let maxAgeFrac = -1;
    for (let i = 0; i < MAX_ACTIVE_BLASTS; i++) {
      if (!blasts[i].active) return blasts[i];
      const frac = blasts[i].age / Math.max(blasts[i].life, 0.1);
      if (frac > maxAgeFrac) {
        maxAgeFrac = frac;
        oldestIdx = i;
      }
    }
    return blasts[oldestIdx];
  }

  function allocShockSlot() {
    let oldestIdx = 0;
    let maxAgeFrac = -1;
    for (let i = 0; i < MAX_ACTIVE_SHOCKS; i++) {
      if (!shocks[i].active) return shocks[i];
      const frac = shocks[i].age / Math.max(shocks[i].life, 0.1);
      if (frac > maxAgeFrac) {
        maxAgeFrac = frac;
        oldestIdx = i;
      }
    }
    return shocks[oldestIdx];
  }

  function pushOceanWave(x, z, amplitude, speed, life, isNuclear) {
    let slot = null;
    for (let i = 0; i < MAX_OCEAN_WAVES; i++) {
      if (!oceanWaves[i].active) {
        slot = oceanWaves[i];
        break;
      }
    }
    if (!slot) {
      slot = oceanWaves[waveCursor % MAX_OCEAN_WAVES];
      waveCursor = (waveCursor + 1) % MAX_OCEAN_WAVES;
    }
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.age = 0.01;
    slot.life = life;
    slot.amplitude = amplitude;
    slot.amp = amplitude;
    slot.radius = 4.0;
    slot.speed = speed;
    slot.isNuclear = isNuclear;
    slot.strength = 1.0;
  }

  function spawnBlast(opts = {}) {
    const pos = readVec3(opts.pos || opts.position || opts.center, 0, 0, 0);
    const dirRaw = readVec3(opts.incomingDir || opts.dir || opts.velocity, 0, -1, 0);
    const dLen = Math.hypot(dirRaw.x, dirRaw.y, dirRaw.z) || 1;
    const kindName = resolveBlastKind(opts);
    const tier = clamp(Math.round(Number.isFinite(opts.tier) ? opts.tier : 1), 1, 10);
    const scaleBoost = Number.isFinite(opts.scale) ? clamp(opts.scale, 0.25, 4.0) : 1.0;

    // Determine surface: 0=Sea, 1=Land/Cliff, 2=Air
    let surface = 0;
    if (Number.isFinite(opts.surface)) {
      surface = clamp(Math.round(opts.surface), 0, 2);
    } else if (kindName === 'airburst_h2k' || pos.y > 16.0 || opts.isAir) {
      surface = 2;
    } else if (opts.onLand || pos.y > 2.5) {
      surface = 1;
    }

    const isNuc = kindName === 'nuclear';
    const isH2K = kindName === 'airburst_h2k';
    const isThermo = kindName === 'thermobaric';
    const isFocused = kindName === 'focused';
    const isCluster = kindName === 'cluster';

    const nucYield = isNuc ? nuclearYieldForTier(tier) : null;
    const renderRadius = isNuc
      ? Math.min(260.0, Math.max(76.0, nucYield.radius * 0.44)) * scaleBoost
      : isThermo ? 46.0 * scaleBoost
      : isH2K ? 32.0 * scaleBoost
      : isFocused ? 24.0 * scaleBoost
      : isCluster ? 22.0 * scaleBoost
      : 34.0 * scaleBoost;

    const life = isNuc ? 16.5
      : isThermo ? 13.5
      : isH2K ? 7.8
      : isFocused ? 10.2
      : isCluster ? 9.8
      : 11.2;

    // Always fold seed into [1..999) so GLSL float32 sin/cos/fract retain full precision on Metal GPUs!
    const rawSeedInt = Number.isFinite(opts.seed)
      ? Math.floor(opts.seed)
      : (blastSeq * 173 + Math.round(pos.x * 13) + Math.round(pos.z * 17));
    const seedHash = hashU32(rawSeedInt ^ Math.imul(blastSeq++, 0x9e3779b9));
    const seed = 1.0 + (seedHash % 997) + ((hashU32(seedHash + 31) & 1023) / 1024.0);

    // 1) Allocate Volumetric Blast Slot
    const b = allocBlastSlot();
    b.active = true;
    b.kindName = kindName;
    b.kindFloat = kindToShaderFloat(kindName);
    b.surface = surface;
    b.center.set(pos.x, pos.y, pos.z);
    b.incoming.set(dirRaw.x / dLen, dirRaw.y / dLen, dirRaw.z / dLen);
    b.radius = renderRadius;
    b.tier = tier;
    b.age = 0.0;
    b.life = life;
    b.seed = seed;
    b.flashBase = isNuc ? (14500 * Math.cbrt(tier)) : isH2K ? 6800 : isThermo ? 9200 : isFocused ? 5400 : 6200 * scaleBoost;
    b.flashIntensity = b.flashBase;
    b.flashDecay = isNuc ? 1.85 : isH2K ? 9.5 : isFocused ? 6.8 : 4.8;
    b.flashColor.setHex(isFocused ? 0x67e8f9 : isH2K ? 0xdbeafe : isNuc ? 0xffe4a8 : 0xffb357);

    // 2) Allocate Optical Refractive Shockwave Slot
    const s = allocShockSlot();
    s.active = true;
    s.kindName = kindName;
    s.kindFloat = b.kindFloat;
    s.surface = surface;
    s.center.set(pos.x, pos.y, pos.z);
    s.radius = renderRadius;
    s.age = 0.0;
    s.life = isNuc ? 6.2 : isThermo ? 2.4 : isH2K ? 1.75 : isCluster ? 1.15 : 1.85;
    s.maxShockR = isNuc
      ? Math.min(1800.0, nucYield.visibleRadius * 0.42)
      : isThermo ? 340.0 * scaleBoost
      : isH2K ? 220.0 * scaleBoost
      : isFocused ? 145.0 * scaleBoost
      : isCluster ? 115.0 * scaleBoost
      : 210.0 * scaleBoost;
    s.shockRadius = Math.max(2.0, renderRadius * 0.14);
    s.shockWidth = isNuc ? 16.0 * Math.cbrt(tier) : (isThermo ? 12.0 : 8.0) * scaleBoost;
    s.strength = 1.0;
    s.heatStrength = isNuc ? 1.0 : isThermo ? 0.92 : isH2K ? 0.48 : 0.65;
    s.seed = seed;

    // 3) Ocean Impact Ring Wave & Water Splash Coupling for Sea Impacts
    if (surface === 0) {
      const waveAmp = isNuc ? (4.8 * Math.cbrt(tier)) : isThermo ? 2.4 : isCluster ? 1.2 : 1.85 * scaleBoost;
      const waveSpeed = isNuc ? (38.0 + tier * 2.5) : 26.0;
      pushOceanWave(pos.x, pos.z, waveAmp, waveSpeed, isNuc ? 9.5 : 5.8, isNuc);
    }

    // 4) Record Causal Camera Recoil Impulse
    const recoilMag = isNuc ? (1.0 + 0.16 * tier) : isH2K ? 0.72 : isThermo ? 0.85 : isCluster ? 0.35 : 0.58 * scaleBoost;
    if (!pendingRecoil || recoilMag > pendingRecoil.strength) {
      pendingRecoil = {
        strength: recoilMag,
        origin: new THREE.Vector3(pos.x, pos.y, pos.z),
        delaySec: isH2K ? 0.05 : 0.065,
        isNuclear: isNuc,
        isAirburst: isH2K,
      };
    }

    return b;
  }

  function spawnWaterSplash(pos, dir, scale = 1.0, seed = undefined) {
    const p = readVec3(pos, 0, 0, 0);
    const d = readVec3(dir, 0, -1, 0);
    const dLen = Math.hypot(d.x, d.y, d.z) || 1;
    const dx = d.x / dLen;
    const dy = d.y / dLen;
    const dz = d.z / dLen;

    const s = clamp(Number.isFinite(scale) ? scale : 1.0, 0.2, 4.5);
    const resolvedSeed = Number.isFinite(seed)
      ? seed
      : ((splashSeq++ * 0x9e3779b9) ^ (Math.round(p.x * 10) * 73856093) ^ (Math.round(p.z * 10) * 19349663)) >>> 0;
    const rng = createMulberry32(resolvedSeed);

    // 120-240 GPU-instanced parabolic arcs per splash (fewer for tiny chunk splashes, full 240 for heavy impacts)
    const arcCount = Math.round(clamp(120 + (s - 0.35) * 95, 120, 240));
    const steepness = clamp(Math.abs(dy), 0.0, 1.0);
    const hLen = Math.hypot(dx, dz);
    const fwdX = hLen > 1e-3 ? dx / hLen : 1.0;
    const fwdZ = hLen > 1e-3 ? dz / hLen : 0.0;
    const sideX = -fwdZ;
    const sideZ = fwdX;
    // Shallow sea-skim missiles fan spray heavily forward along incoming horizontal velocity!
    const shallowFactor = 1.0 - smoothstepJS(0.18, 0.78, steepness);
    const vScale = Math.pow(s, 0.44);

    for (let i = 0; i < arcCount; i++) {
      const idx = splashArcCursor;
      splashArcCursor = (splashArcCursor + 1) % MAX_SPLASH_ARCS;

      const u = i / arcCount;
      let role = 0.0; // 0 = tall ballistic column, 1 = forward-fanned crown curtain, 2 = low surge collar
      if (u >= 0.42 && u < 0.86) role = 1.0;
      else if (u >= 0.86) role = 2.0;

      const az = rng() * Math.PI * 2.0;
      const cosA = Math.cos(az);
      const sinA = Math.sin(az);
      const radialOff = (role === 0 ? (0.4 + rng() * 3.8) : role === 1 ? (2.2 + rng() * 6.5) : (4.0 + rng() * 9.0)) * s;

      const ox = p.x + cosA * radialOff;
      const oy = Math.max(0.0, p.y) + (role === 0 ? rng() * 2.2 : 0.35 + rng() * 0.8);
      const oz = p.z + sinA * radialOff;

      let vx, vy, vz, drag, grav, life, w0, w1;
      if (role === 0) {
        // Tall ballistic central cavitation column
        const spreadR = (4.0 + rng() * 14.0) * vScale;
        const fwdKick = shallowFactor * (22.0 + rng() * 32.0) * vScale;
        vx = cosA * spreadR + fwdX * fwdKick;
        vz = sinA * spreadR + fwdZ * fwdKick;
        vy = (32.0 + Math.pow(rng(), 0.72) * 52.0) * vScale * (1.0 - shallowFactor * 0.24);
        drag = 0.34 + rng() * 0.26;
        grav = 26.0 + rng() * 8.0;
        life = (1.65 + rng() * 1.45) * Math.pow(s, 0.25);
        w0 = (1.6 + rng() * 1.8) * s;
        w1 = (5.2 + rng() * 4.5) * s;
      } else if (role === 1) {
        // Parabolic spray curtain — asymmetrically forward-fanned for shallow Kalibr/Zircon sea-skim!
        const fanAngle = shallowFactor > 0.15
          ? ((rng() - 0.5) * Math.PI * (2.0 - shallowFactor * 1.28))
          : az;
        const dirX = shallowFactor > 0.15 ? (fwdX * Math.cos(fanAngle) + sideX * Math.sin(fanAngle)) : cosA;
        const dirZ = shallowFactor > 0.15 ? (fwdZ * Math.cos(fanAngle) + sideZ * Math.sin(fanAngle)) : sinA;
        const hSpd = (14.0 + rng() * 28.0 + shallowFactor * 26.0) * vScale;
        vx = dirX * hSpd;
        vz = dirZ * hSpd;
        vy = (18.0 + rng() * 30.0) * vScale;
        drag = 0.42 + rng() * 0.32;
        grav = 24.0 + rng() * 8.0;
        life = (1.35 + rng() * 1.25) * Math.pow(s, 0.22);
        w0 = (1.3 + rng() * 1.5) * s;
        w1 = (4.8 + rng() * 4.2) * s;
      } else {
        // Low rolling whitewater base-surge spray collar
        const hSpd = (18.0 + rng() * 22.0) * vScale;
        vx = cosA * hSpd + fwdX * shallowFactor * 16.0 * vScale;
        vz = sinA * hSpd + fwdZ * shallowFactor * 16.0 * vScale;
        vy = (4.5 + rng() * 8.5) * vScale;
        drag = 0.85 + rng() * 0.45;
        grav = 14.0 + rng() * 6.0;
        life = (2.10 + rng() * 1.65) * Math.pow(s, 0.22);
        w0 = (2.2 + rng() * 2.0) * s;
        w1 = (8.4 + rng() * 5.8) * s;
      }

      const i3 = idx * 3;
      const i4 = idx * 4;
      spOriginArr[i3] = ox;
      spOriginArr[i3 + 1] = oy;
      spOriginArr[i3 + 2] = oz;

      spVelArr[i3] = vx;
      spVelArr[i3 + 1] = vy;
      spVelArr[i3 + 2] = vz;

      spTimingArr[i4] = simTime + rng() * 0.045;
      spTimingArr[i4 + 1] = life;
      spTimingArr[i4 + 2] = drag;
      spTimingArr[i4 + 3] = grav;

      spStyleArr[i4] = w0;
      spStyleArr[i4 + 1] = w1;
      spStyleArr[i4 + 2] = rng() * 100.0;
      spStyleArr[i4 + 3] = role;
    }

    splashGeoDirty = true;
    pushOceanWave(p.x, p.z, 1.35 * s, 22.0 + 4.0 * Math.min(s, 2.0), 4.6 + 1.2 * Math.min(s, 2.0), false);
  }

  function update(dt, t, windFn, obsData) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    if (Number.isFinite(t)) {
      if (t + 0.05 < simTime) {
        // Time jumped backward (e.g. replay scrub) -> clear stale rings cleanly
        clear();
      }
      simTime = t;
    } else {
      simTime += safeDt;
    }

    const [wx, wz] = sampleWind(windFn, 120.0);
    nuclearVolMat.uniforms.uWindXZ.value.set(wx, wz);
    impactVolMat.uniforms.uWindXZ.value.set(wx, wz);
    shockOpticsMat.uniforms.uWindXZ.value.set(wx, wz);
    shockOpticsMat.uniforms.uTime.value = simTime;
    splashMat.uniforms.uTime.value = simTime;
    splashMat.uniforms.uWindXZ.value.set(wx, wz);

    if (obsData !== undefined) {
      activeObsCount = packObsUniforms(obsData, obsCenterYaw, obsHalfExt);
      nuclearVolMat.uniforms.uObsCount.value = activeObsCount;
      impactVolMat.uniforms.uObsCount.value = activeObsCount;
      shockOpticsMat.uniforms.uObsCount.value = activeObsCount;
    }

    // Advance pooled volumetric blasts & track strongest flash for water splash rim lighting
    let bestFlashI = 0;
    let bestFlashBlast = null;
    for (let i = 0; i < MAX_ACTIVE_BLASTS; i++) {
      const b = blasts[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age >= b.life) {
        b.active = false;
        b.flashIntensity = 0;
        continue;
      }
      b.flashIntensity = b.flashBase * Math.exp(-b.age * b.flashDecay);
      if (b.flashIntensity > bestFlashI) {
        bestFlashI = b.flashIntensity;
        bestFlashBlast = b;
      }
    }

    if (bestFlashBlast && bestFlashI > 1.0) {
      splashMat.uniforms.uFlashPos.value.copy(bestFlashBlast.center);
      splashMat.uniforms.uFlashCol.value.set(bestFlashBlast.flashColor.r, bestFlashBlast.flashColor.g, bestFlashBlast.flashColor.b);
      splashMat.uniforms.uFlashIntensity.value = bestFlashI;
    } else {
      splashMat.uniforms.uFlashIntensity.value = 0.0;
    }

    // Advance pooled optical shockwaves (realistic Sedov-Taylor -> acoustic expansion curve)
    for (let i = 0; i < MAX_ACTIVE_SHOCKS; i++) {
      const s = shocks[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        s.strength = 0;
        continue;
      }
      const u = clamp(s.age / s.life, 0, 1);
      // Fast supersonic initial Sedov burst slowing into sonic wave propagation
      const expand = Math.pow(u, 0.58);
      s.shockRadius = s.radius * 0.14 + expand * s.maxShockR;
      const fadeIn = smoothstepJS(0.0, 0.05, s.age);
      const fadeOut = Math.pow(Math.max(0, 1.0 - u), 1.45);
      s.strength = fadeIn * fadeOut;
    }

    // Advance ocean ring waves
    for (let i = 0; i < MAX_OCEAN_WAVES; i++) {
      const w = oceanWaves[i];
      if (!w.active) continue;
      w.age += safeDt;
      if (w.age >= w.life) {
        w.active = false;
        w.strength = 0;
        continue;
      }
      w.radius += w.speed * safeDt;
      w.strength = Math.pow(Math.max(0, 1.0 - w.age / w.life), 1.35);
      w.amp = w.amplitude * w.strength;
    }

    if (splashGeoDirty) {
      spOriginAttr.needsUpdate = true;
      spVelAttr.needsUpdate = true;
      spTimingAttr.needsUpdate = true;
      spStyleAttr.needsUpdate = true;
      splashGeoDirty = false;
    }
  }

  function renderVolPass(renderer, camera, halfDepthTex, volRT) {
    if (!renderer || !camera || !volRT) return false;
    let activeCount = 0;
    _sortBuf.length = 0;
    for (let i = 0; i < MAX_ACTIVE_BLASTS; i++) {
      if (blasts[i].active) {
        _sortBuf.push(blasts[i]);
        activeCount++;
      }
    }
    if (activeCount === 0) return false;

    camera.updateMatrixWorld();
    _vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _invVPMat.copy(_vpMat).invert();
    camera.getWorldDirection(_camFwd);

    // Sort farthest-to-nearest for clean premultiplied back-to-front compositing
    _sortBuf.sort((a, b) => camera.position.distanceToSquared(b.center) - camera.position.distanceToSquared(a.center));

    const depthTex = halfDepthTex || fallbackDepthTex;
    const isLin = (
      (depthTex.userData && depthTex.userData.isLinearHalfDepth) ||
      depthTex.type === THREE.HalfFloatType ||
      depthTex.type === THREE.FloatType ||
      depthTex.format === THREE.RGFormat
    ) ? 1.0 : 0.0;
    const targetW = volRT.width;
    const targetH = volRT.height;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = volRT.scissorTest;
    _prevScissor.copy(volRT.scissor);
    renderer.autoClear = false;

    const volAreaTotal = Math.max(1, targetW * targetH);
    const multiScale = activeCount >= 4 ? 1.58 : activeCount === 3 ? 1.40 : activeCount === 2 ? 1.24 : 1.0;

    let drewAny = false;
    for (let i = 0; i < _sortBuf.length; i++) {
      const b = _sortBuf[i];
      const isNuc = b.kindName === 'nuclear';
      const r = b.radius;
      const safeAge = Math.max(b.age, 0.001);

      // Compute generous world AABB matching GLSL bounds (including wind drift -> ZERO cap/Wilson/wind clipping!)
      const wxRaw = nuclearVolMat.uniforms.uWindXZ.value.x / Math.max(r, 1.0);
      const wzRaw = nuclearVolMat.uniforms.uWindXZ.value.y / Math.max(r, 1.0);
      const wMag = Math.hypot(wxRaw, wzRaw);
      const wCap = isNuc ? 1.25 : 1.50;
      const wnx = wMag > wCap ? (wxRaw * wCap / wMag) : wxRaw;
      const wnz = wMag > wCap ? (wzRaw * wCap / wMag) : wzRaw;
      let padXZ, minY, maxY, windMinX = 0, windMaxX = 0, windMinZ = 0, windMaxZ = 0;
      if (isNuc) {
        const g = 1.0 - Math.exp(-safeAge * 1.48);
        const h = 0.24 + 0.98 * Math.pow(safeAge, 0.62) / (1.0 + 0.12 * safeAge);
        const sp = 0.20 + g * 1.12 + 0.20 * Math.pow(safeAge, 0.86) / (1.0 + 0.042 * safeAge);
        const crownHMax = 0.28 + g * 0.66 + 0.06 * Math.pow(safeAge, 0.68) / (1.0 + 0.035 * safeAge);
        const surgePad = 1.25 + g * 1.48 + 0.44 * Math.pow(safeAge, 0.82) / (1.0 + 0.04 * safeAge);
        padXZ = Math.max(sp * 1.56 + 0.96, surgePad + 0.70, 2.55) * r;
        minY = b.surface === 2 ? -(1.42 * r) : -0.32 * r;
        maxY = (Math.max(h + crownHMax + 1.12, h + sp * 1.06) + 0.98) * r;
        const shearHi = 0.12 + 0.56 * Math.pow(Math.max(maxY / r + 0.08, 0.01), 0.72);
        const wSpan = 0.24 * Math.pow(safeAge, 1.05) * shearHi * r;
        windMinX = Math.min(0, wnx * wSpan);
        windMaxX = Math.max(0, wnx * wSpan);
        windMinZ = Math.min(0, wnz * wSpan);
        windMaxZ = Math.max(0, wnz * wSpan);
      } else {
        const open = 1.0 - Math.exp(-safeAge * 3.0);
        const ageDamp = 1.0 / (1.0 + 0.052 * safeAge);
        const h = (b.surface === 2 ? 0.0 : 0.22) + 0.52 * Math.pow(safeAge, 0.74) * ageDamp;
        const sp = 0.34 + open * 0.32 + 0.30 * Math.pow(safeAge, 0.62) * ageDamp;
        padXZ = (sp * 1.94 + 0.94) * r;
        minY = b.surface === 2 ? -(sp * 1.40 + 0.72) * r : -0.35 * r;
        maxY = (h + sp * 1.55 + 0.98) * r;
        if (b.kindName === 'focused') {
          padXZ = Math.max(padXZ, 2.65 * r);
          maxY = Math.max(maxY, 2.85 * r);
        }
        const hFac = b.surface === 2 ? (0.55 + 0.45 * Math.max(0, maxY / r + 0.8)) : (0.35 + 0.65 * Math.max(0, maxY / r));
        const wSpan = 0.16 * Math.pow(safeAge, 1.05) * hFac * r;
        windMinX = Math.min(0, wnx * wSpan);
        windMaxX = Math.max(0, wnx * wSpan);
        windMinZ = Math.min(0, wnz * wSpan);
        windMaxZ = Math.max(0, wnz * wSpan);
      }

      const sc = projectWorldBoxToScissor(
        b.center.x + windMinX - padXZ, b.center.y + minY, b.center.z + windMinZ - padXZ,
        b.center.x + windMaxX + padXZ, b.center.y + maxY, b.center.z + windMaxZ + padXZ,
        _vpMat, targetW, targetH, 12
      );
      if (!sc) continue;

      // Per-blast CPU OBB culling into dedicated drawObs arrays (never mutates master obsCenterYaw!)
      let localObsCount = 0;
      if (activeObsCount > 0) {
        const blastBoundR = Math.hypot(padXZ, Math.max(Math.abs(maxY), Math.abs(minY)));
        for (let k = 0; k < activeObsCount; k++) {
          const oc = obsCenterYaw[k];
          const oh = obsHalfExt[k];
          const obbR = Math.hypot(oh.x, oh.y, oh.z);
          const dx = b.center.x - oc.x;
          const dy = (b.center.y + 0.5 * (minY + maxY)) - oc.y;
          const dz = b.center.z - oc.z;
          const maxD = blastBoundR + obbR + 18.0;
          if (dx * dx + dy * dy + dz * dz <= maxD * maxD) {
            drawObsCenterYaw[localObsCount].copy(oc);
            drawObsHalfExt[localObsCount].copy(oh);
            localObsCount++;
          }
        }
      }

      // Adaptive raymarch step scaling for locked 60 FPS under multi-blast Retina 2x load
      const areaFrac = (sc.w * sc.h) / volAreaTotal;
      const areaScale = areaFrac > 0.42 ? (1.0 + Math.min(0.45, (areaFrac - 0.42) * 0.85)) : 1.0;
      const stepScale = clamp(Math.max(multiScale, areaScale), 1.0, 1.72);

      const mat = isNuc ? nuclearVolMat : impactVolMat;
      const u = mat.uniforms;
      u.uInvVP.value.copy(_invVPMat);
      u.uEye.value.copy(camera.position);
      u.uCamFwd.value.copy(_camFwd);
      u.uCamFar.value = camera.far;
      u.uViewport.value.set(targetW, targetH);
      u.uHalfDepthTex.value = depthTex;
      u.uDepthIsLinear.value = isLin;
      u.uCenter.value.copy(b.center);
      u.uRadius.value = r;
      u.uAge.value = b.age;
      u.uLife.value = b.life;
      u.uSeed.value = b.seed;
      u.uSurface.value = b.surface;
      u.uStepScale.value = stepScale;
      u.uObsCount.value = localObsCount;
      if (!isNuc) {
        u.uKind.value = b.kindFloat;
        u.uIncoming.value.copy(b.incoming);
      }

      quadMesh.material = mat;
      volRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
      volRT.scissorTest = true;
      renderer.setRenderTarget(volRT);
      renderer.render(quadScene, orthoCam);
      drewAny = true;
    }

    volRT.scissor.copy(_prevScissor);
    volRT.scissorTest = prevScissorTest;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    return drewAny;
  }

  function renderRefractionPass(renderer, camera, sceneCopyTex, sceneDepthTex, viewport, obsData, shimmerProxies) {
    if (!renderer || !camera || !sceneCopyTex) return false;

    if (obsData !== undefined) {
      activeObsCount = packObsUniforms(obsData, obsCenterYaw, obsHalfExt);
      shockOpticsMat.uniforms.uObsCount.value = activeObsCount;
    }

    // Pack reentry wake heat shimmer proxies (handles both UV-scale 0..0.008 from plume_reentry_shaders.js & normalized 0..1)
    let shimCount = 0;
    if (Array.isArray(shimmerProxies)) {
      for (let i = 0; i < shimmerProxies.length && shimCount < MAX_SHIMMER_PROXIES; i++) {
        const sp = shimmerProxies[i];
        if (!sp) continue;
        const rawStr = Number.isFinite(sp.strength) ? sp.strength : (Number.isFinite(sp.heat) ? sp.heat : 0);
        if (rawStr <= 0.0002) continue;
        const normStr = rawStr <= 0.05 ? clamp(rawStr / 0.008, 0, 1) : clamp(rawStr, 0, 1);
        const pos = readVec3(sp.pos || sp.position || sp.center);
        const dir = readVec3(sp.axis || sp.dir || sp.wakeDir, 0, 1, 0);
        const rad = Number.isFinite(sp.radius) ? sp.radius : 12.0;
        const len = Number.isFinite(sp.length) ? sp.length : rad * 4.5;
        shimmerPosR[shimCount].set(pos.x, pos.y, pos.z, rad);
        shimmerDirS[shimCount].set(dir.x, dir.y, dir.z, normStr);
        shimmerLen[shimCount] = len;
        shimCount++;
      }
    }
    shockOpticsMat.uniforms.uShimmerCount.value = shimCount;

    _sortBuf.length = 0;
    for (let i = 0; i < MAX_ACTIVE_SHOCKS; i++) {
      if (shocks[i].active && shocks[i].strength > 0.002) {
        _sortBuf.push(shocks[i]);
      }
    }
    if (_sortBuf.length === 0 && shimCount === 0) return false;

    camera.updateMatrixWorld();
    _vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _invVPMat.copy(_vpMat).invert();
    camera.getWorldDirection(_camFwd);

    const curRT = renderer.getRenderTarget();
    const vpW = curRT ? curRT.width : (viewport ? (viewport.x || viewport.width || 1) : 1);
    const vpH = curRT ? curRT.height : (viewport ? (viewport.y || viewport.height || 1) : 1);

    const su = shockOpticsMat.uniforms;
    su.uVP.value.copy(_vpMat);
    su.uInvVP.value.copy(_invVPMat);
    su.uEye.value.copy(camera.position);
    su.uCamFwd.value.copy(_camFwd);
    su.uCamNear.value = camera.near;
    su.uCamFar.value = camera.far;
    su.uViewport.value.set(vpW, vpH);
    su.uSceneTex.value = sceneCopyTex;
    su.uSceneDepthTex.value = sceneDepthTex || fallbackDepthTex;

    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = curRT ? curRT.scissorTest : false;
    if (curRT) _prevScissor.copy(curRT.scissor);
    renderer.autoClear = false;

    let drewAny = false;
    quadMesh.material = shockOpticsMat;

    // Render up to 2-3 brightest active shockwaves scissored tightly (capped by screen fill for 60 FPS Retina 2x)
    _sortBuf.sort((a, b) => camera.position.distanceToSquared(b.center) - camera.position.distanceToSquared(a.center));
    const fullArea = Math.max(1, vpW * vpH);
    let shockAreaAcc = 0;
    const maxDraw = Math.min(_sortBuf.length, 3);
    for (let i = 0; i < maxDraw; i++) {
      const s = _sortBuf[i];
      const rPad = s.shockRadius + s.shockWidth * 2.1;
      const sc = projectWorldBoxToScissor(
        s.center.x - rPad, s.center.y - (s.surface === 2 ? rPad : s.shockWidth * 1.5), s.center.z - rPad,
        s.center.x + rPad, s.center.y + rPad, s.center.z + rPad,
        _vpMat, vpW, vpH, 16
      );
      if (!sc) continue;
      const scFrac = (sc.w * sc.h) / fullArea;
      if (i >= 1 && shockAreaAcc + scFrac > 1.15) continue;
      shockAreaAcc += scFrac;

      // Per-shock CPU OBB culling into dedicated drawObs arrays (zero aliasing!)
      let localObs = 0;
      if (activeObsCount > 0) {
        for (let k = 0; k < activeObsCount; k++) {
          const oc = obsCenterYaw[k];
          const oh = obsHalfExt[k];
          const obbR = Math.hypot(oh.x, oh.y, oh.z);
          const dx = s.center.x - oc.x;
          const dy = s.center.y - oc.y;
          const dz = s.center.z - oc.z;
          const maxD = rPad + obbR + 24.0;
          if (dx * dx + dy * dy + dz * dz <= maxD * maxD) {
            drawObsCenterYaw[localObs].copy(oc);
            drawObsHalfExt[localObs].copy(oh);
            localObs++;
          }
        }
      }
      su.uObsCount.value = localObs;

      su.uCenter.value.copy(s.center);
      su.uRadius.value = s.radius;
      su.uAge.value = s.age;
      su.uSeed.value = s.seed;
      su.uShockRadius.value = s.shockRadius;
      su.uShockWidth.value = s.shockWidth;
      su.uShockStrength.value = s.strength;
      su.uPressureLife.value = s.life;
      su.uSurface.value = s.surface;
      su.uKind.value = s.kindFloat;
      su.uHeatStrength.value = s.heatStrength;
      su.uShimmerCount.value = 0;

      if (curRT) {
        curRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
        curRT.scissorTest = true;
        renderer.setRenderTarget(curRT);
      }
      renderer.render(quadScene, orthoCam);
      drewAny = true;
    }

    // Separate scissored pass for reentry wake heat shimmer proxies (zero shockwave overhead!)
    if (shimCount > 0) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < shimCount; i++) {
        const pr = shimmerPosR[i];
        const dr = shimmerDirS[i];
        const halfL = Math.max(shimmerLen[i] * 0.5, pr.w * 2.2) + pr.w * 1.4;
        const pad = pr.w * 1.8;
        minX = Math.min(minX, pr.x - Math.abs(dr.x) * halfL - pad);
        minY = Math.min(minY, pr.y - Math.abs(dr.y) * halfL - pad);
        minZ = Math.min(minZ, pr.z - Math.abs(dr.z) * halfL - pad);
        maxX = Math.max(maxX, pr.x + Math.abs(dr.x) * halfL + pad);
        maxY = Math.max(maxY, pr.y + Math.abs(dr.y) * halfL + pad);
        maxZ = Math.max(maxZ, pr.z + Math.abs(dr.z) * halfL + pad);
      }
      const sc = projectWorldBoxToScissor(minX, minY, minZ, maxX, maxY, maxZ, _vpMat, vpW, vpH, 12);
      if (sc) {
        su.uAge.value = 0.0;
        su.uShockStrength.value = 0.0;
        su.uHeatStrength.value = 0.0;
        su.uShimmerCount.value = shimCount;
        if (curRT) {
          curRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
          curRT.scissorTest = true;
          renderer.setRenderTarget(curRT);
        }
        renderer.render(quadScene, orthoCam);
        drewAny = true;
      }
    }

    if (curRT) {
      curRT.scissor.copy(_prevScissor);
      curRT.scissorTest = prevScissorTest;
      renderer.setRenderTarget(curRT);
    }
    renderer.autoClear = prevAutoClear;
    return drewAny;
  }

  function hasActiveRefraction(shimmerProxies) {
    for (let i = 0; i < MAX_ACTIVE_SHOCKS; i++) {
      if (shocks[i].active && shocks[i].strength > 0.002) return true;
    }
    if (Array.isArray(shimmerProxies)) {
      for (let i = 0; i < shimmerProxies.length; i++) {
        const sp = shimmerProxies[i];
        if (sp && ((sp.strength || sp.heat || 0) > 0.0002)) return true;
      }
    }
    return false;
  }

  function getActiveOceanWaves() {
    const out = [];
    for (let i = 0; i < MAX_OCEAN_WAVES; i++) {
      const w = oceanWaves[i];
      if (w.active && w.strength > 0.005) {
        out.push(w);
      }
    }
    return out;
  }

  function getActiveFlashLights() {
    let n = 0;
    for (let i = 0; i < MAX_ACTIVE_BLASTS && n < MAX_FLASH_LIGHTS; i++) {
      const b = blasts[i];
      if (!b.active || b.flashIntensity <= 2.0) continue;
      const dst = activeFlashPool[n++];
      dst.position.copy(b.center);
      dst.pos.copy(b.center);
      dst.color.copy(b.flashColor);
      const hdrGain = clamp(b.flashIntensity / 1200.0, 0.25, 14.0);
      dst.col.set(b.flashColor.r * hdrGain, b.flashColor.g * hdrGain, b.flashColor.b * hdrGain);
      dst.intensity = b.flashIntensity;
      dst.radius = b.radius * 12.0;
      dst.age = b.age;
    }
    return activeFlashPool.slice(0, n);
  }

  function consumeCameraRecoil() {
    const r = pendingRecoil;
    pendingRecoil = null;
    return r;
  }

  function setSunLighting(sunDir, sunColor, ambientSky) {
    if (sunDir) sharedSunDir.set(sunDir.x, sunDir.y, sunDir.z).normalize();
    if (sunColor) sharedSunColor.set(sunColor.x ?? sunColor.r ?? 1, sunColor.y ?? sunColor.g ?? 0.92, sunColor.z ?? sunColor.b ?? 0.8);
    if (ambientSky) sharedAmbientSky.set(ambientSky.x ?? ambientSky.r ?? 0.05, ambientSky.y ?? ambientSky.g ?? 0.07, ambientSky.z ?? ambientSky.b ?? 0.11);
  }

  function clear() {
    for (let i = 0; i < MAX_ACTIVE_BLASTS; i++) {
      blasts[i].active = false;
      blasts[i].flashIntensity = 0;
    }
    for (let i = 0; i < MAX_ACTIVE_SHOCKS; i++) {
      shocks[i].active = false;
      shocks[i].strength = 0;
    }
    for (let i = 0; i < MAX_OCEAN_WAVES; i++) {
      oceanWaves[i].active = false;
      oceanWaves[i].strength = 0;
    }
    for (let i = 0; i < MAX_SPLASH_ARCS; i++) {
      spTimingArr[i * 4] = -1000.0;
      spTimingArr[i * 4 + 1] = 0.01;
    }
    spTimingAttr.needsUpdate = true;
    splashGeoDirty = false;
    pendingRecoil = null;
  }

  function warmUp(renderer, camera) {
    if (warmedUp || !renderer || !camera || typeof renderer.render !== 'function') return;
    // Execute actual tiny 8x8 HalfFloatType GPU draws so ANGLE/Metal compiles & caches
    // the real RenderPipelineState objects at boot (eliminating 533-800 ms mid-flight stalls!)
    const dummyNoDepthRT = new THREE.WebGLRenderTarget(8, 8, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    const dummyWithDepthRT = new THREE.WebGLRenderTarget(8, 8, {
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

    camera.updateMatrixWorld();
    _vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _invVPMat.copy(_vpMat).invert();
    camera.getWorldDirection(_camFwd);

    const dummyCenter = _camFwd.clone().multiplyScalar(80.0).add(camera.position);

    // 1) Warm up nuclearVolMat & impactVolMat on HalfFloat no-depth target (matches volRT)
    const nu = nuclearVolMat.uniforms;
    nu.uInvVP.value.copy(_invVPMat);
    nu.uEye.value.copy(camera.position);
    nu.uCamFwd.value.copy(_camFwd);
    nu.uViewport.value.set(8, 8);
    nu.uHalfDepthTex.value = fallbackDepthTex;
    nu.uDepthIsLinear.value = 1.0;
    nu.uCenter.value.copy(dummyCenter);
    nu.uRadius.value = 45.0;
    nu.uAge.value = 1.2;
    nu.uLife.value = 16.5;

    const iu = impactVolMat.uniforms;
    iu.uInvVP.value.copy(_invVPMat);
    iu.uEye.value.copy(camera.position);
    iu.uCamFwd.value.copy(_camFwd);
    iu.uViewport.value.set(8, 8);
    iu.uHalfDepthTex.value = fallbackDepthTex;
    iu.uDepthIsLinear.value = 1.0;
    iu.uCenter.value.copy(dummyCenter);
    iu.uRadius.value = 32.0;
    iu.uAge.value = 0.45;
    iu.uLife.value = 5.0;
    iu.uKind.value = 1.0;

    // 2) Warm up shockOpticsMat on BOTH no-depth and depth-attached HalfFloat targets
    const su = shockOpticsMat.uniforms;
    su.uVP.value.copy(_vpMat);
    su.uInvVP.value.copy(_invVPMat);
    su.uEye.value.copy(camera.position);
    su.uCamFwd.value.copy(_camFwd);
    su.uCamNear.value = camera.near;
    su.uCamFar.value = camera.far;
    su.uViewport.value.set(8, 8);
    su.uSceneTex.value = fallbackSceneTex;
    su.uSceneDepthTex.value = dummyWithDepthRT.depthTexture;
    su.uCenter.value.copy(dummyCenter);
    su.uRadius.value = 36.0;
    su.uAge.value = 0.35;
    su.uShockRadius.value = 42.0;
    su.uShockWidth.value = 10.0;
    su.uShockStrength.value = 0.85;
    su.uPressureLife.value = 2.0;
    su.uHeatStrength.value = 0.5;
    su.uShimmerCount.value = 0;

    renderer.setRenderTarget(dummyNoDepthRT);
    quadMesh.material = nuclearVolMat;
    renderer.render(quadScene, orthoCam);
    quadMesh.material = impactVolMat;
    renderer.render(quadScene, orthoCam);
    quadMesh.material = shockOpticsMat;
    renderer.render(quadScene, orthoCam);

    // 3) Warm up splashMesh on HalfFloat depth-attached target (matches hdrRT)
    renderer.setRenderTarget(dummyWithDepthRT);
    renderer.render(group, camera);
    su.uSceneDepthTex.value = fallbackDepthTex;

    // Reset warm-up dummy state cleanly
    nu.uAge.value = 0.0;
    iu.uAge.value = 0.0;
    su.uAge.value = 0.0;
    su.uShockStrength.value = 0.0;
    su.uHeatStrength.value = 0.0;

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    dummyNoDepthRT.dispose();
    dummyWithDepthRT.dispose();
    warmedUp = true;
  }

  function dispose() {
    clear();
    quadGeo.dispose();
    nuclearVolMat.dispose();
    impactVolMat.dispose();
    shockOpticsMat.dispose();
    splashGeo.dispose();
    splashMat.dispose();
    fallbackDepthTex.dispose();
    fallbackSceneTex.dispose();
    if (ownedNoise) ownedNoise.dispose();
    if (ownedBlueNoise) ownedBlueNoise.dispose();
  }

  return {
    spawnBlast,
    spawnWaterSplash,
    update,
    renderVolPass,
    renderRefractionPass,
    hasActiveRefraction,
    getActiveOceanWaves,
    getActiveFlashLights,
    consumeCameraRecoil,
    setSunLighting,
    clear,
    warmUp,
    group,
    dispose,
  };
}
