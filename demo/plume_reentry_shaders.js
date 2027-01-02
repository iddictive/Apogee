// Pooled WebGL2 3D Raymarched Flight VFX Volumes (GLSL 300 es, Half-Res Scissored volRT)
//   1. createVolumetricPlumePool(noise3D, blueNoiseTex, maxPlumes = 16)
//      - Sea-level crisp standing oblique-shock Mach X-diamonds (>= 4 resolved peaks)
//      - Smooth ISA altitude under-expansion exp(-alt / 8500) -> >= 2.2x stratospheric bell bloom at 6.5 km+
//      - Propellant spectral palettes (solid booster orange-gold, scramjet/cruise blue-violet, PAC-3 ACM squibs)
//      - High-G centrifugal plume bend, strict tail cutoff at ax >= 0.88, eyeInside-safe, soft depth termination
//   2. createReentryPlasmaPool(noise3D, blueNoiseTex, maxSheaths = 8)
//      - Oreshnik / hypersonic detached paraboloid bow-shock ionization sheath
//      - Planckian blackbody + N2+/O2 violet-white-gold-crimson spectrum, axisymmetric periodic 3D wake
//      - Eye-inside safe, zero blown-out cotton cylinder, zero longitudinal stripes, wake shimmer proxies
//   3. createMachConePool(noise3D, blueNoiseTex, maxCones = 12)
//      - 16-step blue-noise raymarched Prandtl-Glauert transonic condensation cone (Mach 0.88..1.38)
//      - Photometrically lit linear [0.35..0.95] (zero over-bloomed white orb)
//
// Zero unseeded Math.random(); zero runtime shader compile stalls via warmUp(renderer, camera).

import * as THREE from 'three';
import { buildBlueNoise64Texture } from './vfx_post.js?v=26';

// ============================================================================
// Deterministic Fallback 3D Noise (only used if caller omits shared 64^3 noise3D)
// ============================================================================
let fallbackNoise3D = null;

function hash3i(x, y, z, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function getFallbackNoise3D() {
  if (fallbackNoise3D) return fallbackNoise3D;
  const S = 32;
  const data = new Uint8Array(S * S * S * 4);
  const mask = S - 1;
  const samplePeriodic = (x, y, z, freq, seed) => {
    const fx = (x / S) * freq;
    const fy = (y / S) * freq;
    const fz = (z / S) * freq;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const ty = fy - iy;
    const tz = fz - iz;
    const ux = tx * tx * (3 - 2 * tx);
    const uy = ty * ty * (3 - 2 * ty);
    const uz = tz * tz * (3 - 2 * tz);
    const p = (a) => ((a % freq) + freq) % freq;
    const c000 = hash3i(p(ix), p(iy), p(iz), seed);
    const c100 = hash3i(p(ix + 1), p(iy), p(iz), seed);
    const c010 = hash3i(p(ix), p(iy + 1), p(iz), seed);
    const c110 = hash3i(p(ix + 1), p(iy + 1), p(iz), seed);
    const c001 = hash3i(p(ix), p(iy), p(iz + 1), seed);
    const c101 = hash3i(p(ix + 1), p(iy), p(iz + 1), seed);
    const c011 = hash3i(p(ix), p(iy + 1), p(iz + 1), seed);
    const c111 = hash3i(p(ix + 1), p(iy + 1), p(iz + 1), seed);
    const x00 = c000 + (c100 - c000) * ux;
    const x10 = c010 + (c110 - c010) * ux;
    const x01 = c001 + (c101 - c001) * ux;
    const x11 = c011 + (c111 - c011) * ux;
    const y0 = x00 + (x10 - x00) * uy;
    const y1 = x01 + (x11 - x01) * uy;
    return y0 + (y1 - y0) * uz;
  };
  let ptr = 0;
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const v0 = samplePeriodic(x & mask, y & mask, z & mask, 4, 11);
        const v1 = samplePeriodic(x & mask, y & mask, z & mask, 8, 29);
        const v2 = samplePeriodic(x & mask, y & mask, z & mask, 16, 47);
        const billow = Math.min(1, Math.max(0, 1.0 - Math.abs(v0 * 2.0 - 1.0) * 0.72 + v1 * 0.28));
        data[ptr++] = Math.round(v0 * 255);
        data[ptr++] = Math.round(billow * 255);
        data[ptr++] = Math.round((v1 * 0.55 + v2 * 0.45) * 255);
        data[ptr++] = Math.round(v2 * 255);
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, S, S, S);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  fallbackNoise3D = tex;
  return tex;
}

// ============================================================================
// Shared Unit Bounding Box Geometry ([-1, 1]^3) & Scissor Projection
// ============================================================================
function createUnitVolumeBoxGeometry() {
  const g = new THREE.BoxGeometry(2, 2, 2);
  return g;
}

const _tmpCorner = new THREE.Vector4();
const _tmpCamFwd = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpAxis = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _tmpVP = new THREE.Matrix4();

function readVec3(src, out, fx = 0, fy = 0, fz = 0) {
  if (!src) {
    out.set(fx, fy, fz);
    return out;
  }
  const x = Number.isFinite(src.x) ? src.x : fx;
  const y = Number.isFinite(src.y) ? src.y : fy;
  const z = Number.isFinite(src.z) ? src.z : fz;
  out.set(x, y, z);
  return out;
}

function buildOrthonormalBasis(axis, rightOut, upOut) {
  const lenSq = axis.lengthSq();
  if (lenSq < 1e-10) {
    axis.set(0, 1, 0);
  } else {
    axis.multiplyScalar(1 / Math.sqrt(lenSq));
  }
  if (Math.abs(axis.y) < 0.9) {
    _tmpVec.set(0, 1, 0);
  } else {
    _tmpVec.set(1, 0, 0);
  }
  rightOut.crossVectors(axis, _tmpVec).normalize();
  upOut.crossVectors(rightOut, axis).normalize();
}

/**
 * Projects an oriented 3D bounding box to pixel scissor rect [x, y, w, h] on volRT.
 * Returns null if completely off-screen or behind the camera; returns full viewport if
 * the camera is inside or near-clipping the box so eyeInside raymarching never crops.
 */
function projectObbToScissor(center, right, up, axis, halfW, halfH, halfL, vpMat, vpW, vpH, outRect) {
  let minX = 1e9;
  let minY = 1e9;
  let maxX = -1e9;
  let maxY = -1e9;
  let anyBehind = false;
  let allBehind = true;

  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sy = -1; sy <= 1; sy += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        const wx = center.x + right.x * (sx * halfW) + up.x * (sy * halfH) + axis.x * (sz * halfL);
        const wy = center.y + right.y * (sx * halfW) + up.y * (sy * halfH) + axis.y * (sz * halfL);
        const wz = center.z + right.z * (sx * halfW) + up.z * (sy * halfH) + axis.z * (sz * halfL);
        _tmpCorner.set(wx, wy, wz, 1.0).applyMatrix4(vpMat);
        if (_tmpCorner.w <= 0.05) {
          anyBehind = true;
          continue;
        }
        allBehind = false;
        const invW = 1.0 / _tmpCorner.w;
        const ndcX = _tmpCorner.x * invW;
        const ndcY = _tmpCorner.y * invW;
        if (ndcX < minX) minX = ndcX;
        if (ndcX > maxX) maxX = ndcX;
        if (ndcY < minY) minY = ndcY;
        if (ndcY > maxY) maxY = ndcY;
      }
    }
  }

  if (allBehind) return null;
  if (anyBehind) {
    outRect.x = 0;
    outRect.y = 0;
    outRect.w = vpW;
    outRect.h = vpH;
    return outRect;
  }

  if (maxX < -1.02 || minX > 1.02 || maxY < -1.02 || minY > 1.02) return null;

  const pad = 2;
  const x0 = Math.max(0, Math.floor((minX * 0.5 + 0.5) * vpW) - pad);
  const y0 = Math.max(0, Math.floor((minY * 0.5 + 0.5) * vpH) - pad);
  const x1 = Math.min(vpW, Math.ceil((maxX * 0.5 + 0.5) * vpW) + pad);
  const y1 = Math.min(vpH, Math.ceil((maxY * 0.5 + 0.5) * vpH) + pad);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 1 || h < 1) return null;

  outRect.x = x0;
  outRect.y = y0;
  outRect.w = w;
  outRect.h = h;
  return outRect;
}

// ============================================================================
// Shared GLSL 300 es Volume Box Vertex & Ray/Depth Common Helpers
// ============================================================================
export const VOLUME_BOX_VS = /* glsl */ `
uniform vec3 uBoxCenter;
uniform vec3 uBoxRight;
uniform vec3 uBoxUp;
uniform vec3 uBoxAxis;
uniform vec3 uBoxHalfSize;

out vec3 vWorldPos;

void main() {
  vec3 worldPos = uBoxCenter
    + uBoxRight * (position.x * uBoxHalfSize.x)
    + uBoxUp    * (position.y * uBoxHalfSize.y)
    + uBoxAxis  * (position.z * uBoxHalfSize.z);
  vWorldPos = worldPos;
  vec4 clipPos = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  // Prevent back-face far-plane clipping on very large/distant volumes.
  clipPos.z = min(clipPos.z, clipPos.w * 0.9999);
  gl_Position = clipPos;
}
`;

const VOLUME_COMMON_GLSL = /* glsl */ `
const float MAX_HALF_DEPTH_M = 60000.0;

float sq(float x) {
  return x * x;
}

vec3 safeNormalize(vec3 v, vec3 fallback) {
  float ls = dot(v, v);
  return ls > 1e-10 ? v * inversesqrt(ls) : fallback;
}

vec2 intersectUnitBox(vec3 ro, vec3 rd) {
  vec3 safeRd = mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
  vec3 invRd = 1.0 / safeRd;
  vec3 tA = (-1.0 - ro) * invRd;
  vec3 tB = ( 1.0 - ro) * invRd;
  vec3 tMin = min(tA, tB);
  vec3 tMax = max(tA, tB);
  float t0 = max(0.0, max(tMin.x, max(tMin.y, tMin.z)));
  float t1 = min(tMax.x, min(tMax.y, tMax.z));
  return vec2(t0, t1);
}

float linearizeHwDepth(float d, float nearZ, float farZ) {
  float zNdc = d * 2.0 - 1.0;
  float denom = max(farZ + nearZ - zNdc * (farZ - nearZ), 1e-4);
  return min((2.0 * nearZ * farZ) / denom, MAX_HALF_DEPTH_M);
}

float sampleSceneStopMeters(
  sampler2D depthTex,
  float hasDepth,
  float depthIsLinear,
  vec2 volViewport,
  float nearZ,
  float farZ,
  vec3 rayDirW,
  vec3 camFwdW
) {
  if (hasDepth < 0.5) return 1.0e6;
  float linZ;
  if (depthIsLinear > 0.5) {
    ivec2 maxIdx = max(textureSize(depthTex, 0) - ivec2(1), ivec2(0));
    ivec2 px = clamp(ivec2(gl_FragCoord.xy), ivec2(0), maxIdx);
    linZ = texelFetch(depthTex, px, 0).r;
  } else {
    vec2 uv = gl_FragCoord.xy / max(volViewport, vec2(1.0));
    float hwD = texture(depthTex, uv).r;
    if (hwD >= 0.99999) return 1.0e6;
    linZ = linearizeHwDepth(hwD, nearZ, farZ);
  }
  if (linZ >= 59800.0) return 1.0e6;
  float cosView = max(dot(rayDirW, camFwdW), 0.02);
  return linZ / cosView;
}

float sampleBlueNoise(sampler2D bnTex, float seed) {
  ivec2 offset = ivec2(int(floor(seed * 19.37)), int(floor(seed * 41.73)));
  ivec2 coord = (ivec2(gl_FragCoord.xy) + offset) & 63;
  return texelFetch(bnTex, coord, 0).r;
}
`;

// ============================================================================
// 1. Volumetric Altitude-Adaptive Rocket Exhaust Plume Shader (GLSL 300 es)
// ============================================================================
export const EXHAUST_VOLUME_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec3 vWorldPos;
out vec4 fragColor;

uniform sampler3D uNoiseTex;
uniform sampler2D uBlueNoiseTex;
uniform sampler2D uDepthTex;
uniform float uHasDepth;
uniform float uDepthIsLinear;
uniform vec2 uVolViewport;
uniform float uCamNear;
uniform float uCamFar;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uBoxCenter;
uniform vec3 uBoxRight;
uniform vec3 uBoxUp;
uniform vec3 uBoxAxis;
uniform vec3 uBoxHalfSize;

uniform float uTime;
uniform float uThrottle;
uniform float uMach;
uniform float uPressureRatio; // exp(-alt / 8500): ISA ambient pressure ratio
uniform float uUnderExpand;   // smooth altitude bell-bloom factor [0..1] (0 sea level -> >=0.62 at 2.5km -> 0.92 at 6.5km)
uniform float uMode;          // 0=solid booster, 1=scramjet/cruise blue-violet, 2=PAC-3 ACM squib
uniform float uSeed;
uniform vec2 uBendLocal;      // high-G downstream plume deflection in local XY

${VOLUME_COMMON_GLSL}

void main() {
  if (uThrottle <= 0.001) discard;

  vec3 rayDirW = safeNormalize(vWorldPos - uCamPos, uCamForward);
  vec3 relEye = uCamPos - uBoxCenter;

  // Transform camera ray into normalized [-1, 1]^3 volume space where t is in world meters.
  vec3 invHalf = 1.0 / max(uBoxHalfSize, vec3(0.02));
  vec3 ro = vec3(
    dot(relEye, uBoxRight) * invHalf.x,
    dot(relEye, uBoxUp)    * invHalf.y,
    dot(relEye, uBoxAxis)  * invHalf.z
  );
  vec3 rd = vec3(
    dot(rayDirW, uBoxRight) * invHalf.x,
    dot(rayDirW, uBoxUp)    * invHalf.y,
    dot(rayDirW, uBoxAxis)  * invHalf.z
  );

  vec2 hit = intersectUnitBox(ro, rd);
  float tStop = sampleSceneStopMeters(
    uDepthTex, uHasDepth, uDepthIsLinear, uVolViewport, uCamNear, uCamFar, rayDirW, uCamForward
  );
  float t0 = hit.x;
  float t1 = min(hit.y, tStop);
  if (t1 <= t0 + 1e-4) discard;

  bool isScram = uMode > 0.5 && uMode < 1.5;
  bool isDivert = uMode > 1.5 && uMode < 2.5;
  bool isCruise = uMode > 2.5;

  // Unified altitude under-expansion [0..1]: crisp sea-level jet -> wide stratospheric vacuum bell at >= 2.5 km.
  float underExpand = (isDivert || isCruise) ? 0.0 : clamp(uUnderExpand, 0.0, 1.0);
  float machVal = max(uMach, 0.55);
  float machFactor = isDivert ? 1.0 : (isCruise ? smoothstep(0.45, 0.95, machVal) * 0.72 : smoothstep(0.70, 1.25, machVal));

  // Standing shock-cell frequency stretches and diffuses smoothly as the nozzle becomes under-expanded aloft.
  float baseFreq = isDivert
    ? 4.2
    : (isCruise ? 6.4 : mix(8.8, 6.8, clamp((machVal - 1.0) / 4.5, 0.0, 1.0)));
  float shockFreq = baseFreq * mix(1.0, 0.50, underExpand);
  float diamondVis = isDivert ? 1.0 : (isCruise ? 0.55 : (1.0 - smoothstep(0.18, 0.72, underExpand)));

  float flowSpeed = isDivert ? 3.0 : (2.2 + 0.65 * clamp(machVal - 1.0, 0.0, 5.0));
  float advPhase = mod(uTime * flowSpeed + uSeed * 7.13, 64.0);

  // Propellant-calibrated linear HDR spectral palettes (bloom threshold = 1.25).
  vec3 outerCol = isDivert
    ? vec3(1.25, 0.44, 0.07)
    : (isScram
      ? vec3(0.22, 0.48, 1.38)
      : (isCruise ? vec3(0.92, 0.22, 0.025) : vec3(0.92, 0.18, 0.022)));
  vec3 midCol = isDivert
    ? vec3(2.55, 1.52, 0.52)
    : (isScram
      ? vec3(0.62, 1.25, 2.85)
      : (isCruise ? vec3(2.25, 0.88, 0.14) : vec3(2.25, 0.84, 0.14)));
  vec3 hotCol = isDivert
    ? vec3(4.65, 3.90, 2.65)
    : (isScram
      ? vec3(3.60, 4.10, 5.40)
      : (isCruise ? vec3(4.60, 3.45, 1.65) : vec3(5.25, 4.35, 2.85)));
  // Stratospheric vacuum plume outer ionized bell veil (translucent lavender-violet-peach).
  vec3 stratVeilCol = isScram
    ? vec3(0.50, 0.76, 1.92)
    : vec3(0.86, 0.56, 1.38);

  // View-adaptive step budget (24 side-on -> 44 looking down the exhaust axis) eliminates
  // axial slicing into separated beads AND eliminates blue-noise salt-and-pepper stippling!
  float axialAlign = abs(dot(rayDirW, uBoxAxis));
  int stepCount = int(mix(24.0, 44.0, axialAlign * axialAlign));
  float dt = (t1 - t0) / float(stepCount);
  float jitter = sampleBlueNoise(uBlueNoiseTex, uSeed);
  float opticalScale = dt / max(uBoxHalfSize.x * 1.10, 0.14);
  float softContactM = max(0.35, uBoxHalfSize.x * 0.35);

  vec3 accRgb = vec3(0.0);
  float accA = 0.0;

  for (int k = 0; k < 44; k++) {
    if (k >= stepCount) break;
    float t = t0 + (float(k) + jitter) * dt;
    vec3 q = ro + rd * t;
    float d = (1.0 - q.z) * 0.5; // 0 = nozzle exit, 1 = downstream box exit

    // Hard mathematical tail cutoff: alpha == 0.000 strictly for d >= 0.88.
    if (d <= 0.004 || d >= 0.88) continue;

    vec2 qBent = q.xy - uBendLocal * (d * d);
    float rBox = length(q.xy);
    if (rBox >= 0.97) continue;

    // Smooth 3D shear turbulence (low-passed radial/axial sampling prevents grainy noise specks).
    float billow = smoothstep(isDivert ? 0.24 : 0.18, 0.86, d);
    vec3 np1 = vec3(qBent * 1.15, d * 1.85 - advPhase * 0.55) + vec3(uSeed * 0.13);
    vec4 s1 = texture(uNoiseTex, np1 * 0.48);
    vec3 np2 = vec3(qBent * 2.15 + (s1.rg - 0.5) * 0.38, d * 3.6 - advPhase * 0.95);
    vec4 s2 = texture(uNoiseTex, np2 * 0.48);
    float fbm = s1.g * 0.64 + s2.b * 0.36;

    // Continuous sea-level supersonic jet vs wide soft stratospheric under-expanded bell bloom.
    float tailDropSea = pow(clamp(smoothstep(0.28, 0.88, d), 0.0, 1.0), 1.18);
    float baseRSea = isDivert
      ? mix(0.22, 0.36, smoothstep(0.0, 0.15, d)) * (1.0 - 0.54 * tailDropSea)
      : mix(0.26, 0.38, smoothstep(0.0, 0.12, d)) * (1.0 - 0.48 * tailDropSea);

    float bellGrow = pow(clamp(d / 0.76, 0.0, 1.0), 0.44);
    float tailDropHi = pow(clamp(smoothstep(0.58, 0.88, d), 0.0, 1.0), 1.25);
    float baseRHi = mix(0.20, 0.82, bellGrow) * (1.0 - 0.18 * tailDropHi);

    float shockPos = d * shockFreq;
    float cellFrac = fract(shockPos);
    float cellFade = (1.0 - smoothstep(0.24, isDivert ? 0.78 : 0.85, d)) * machFactor * diamondVis;

    // Subtle realistic +/-16% Prandtl-Meyer barrel modulation (NEVER pinches jet into beads!).
    float pinchSin = max(sin(cellFrac * 3.14159265), 0.0);
    float pinch = 1.0 - 0.16 * cellFade * pow(pinchSin, 1.35);

    float baseR = mix(baseRSea, baseRHi, underExpand);
    float R = baseR * pinch * mix(0.98, 0.80 + 0.44 * fbm, billow * (isDivert ? 0.42 : 0.78));

    vec2 qSway = qBent + (s1.rg - 0.5) * (0.10 * billow * (isDivert ? 0.25 : 0.65));
    float rs = length(qSway);
    float rn = rs / max(R, 0.03);

    // Smooth Nyquist-safe Mach shock diamonds: glowing compression discs + soft oblique cones
    // embedded inside a silky continuous luminous jet core (zero hollow paper-cut rhombi!).
    float triWave = abs(cellFrac * 2.0 - 1.0);
    float ox = (rn * 0.80 - triWave * 0.56) / 0.21;
    float obliqueCone = exp(-sq(ox)) * smoothstep(1.02, 0.32, rn);
    float dxNode = (cellFrac - 0.5) / 0.165;
    float drNode = rn / 0.46;
    float machDisc = exp(-(sq(dxNode) + sq(drNode)));
    float diamondCell = clamp((obliqueCone * 0.40 + machDisc * 1.35) * cellFade, 0.0, 1.55);

    // Silky continuous core & outer turbulent flame sheath (gentle +/-24% shock wave modulation).
    float outerSheath = 1.0 - smoothstep(0.18, 1.02 + 0.14 * s2.b, rn);
    float continuousCore = exp(-sq(rn / mix(0.50, 0.58, underExpand)))
      * (1.0 - smoothstep(0.14, 0.84, d));
    float waveMod = mix(1.0, 0.74 + 0.52 * clamp(diamondCell, 0.0, 1.0), cellFade * 0.85);

    // Smooth nozzle throat exit glow strictly inside nozzle lip.
    float throat = exp(-sq(d / 0.045)) * exp(-sq(rn / 0.68)) * smoothstep(0.004, 0.014, d);

    // Smooth ends reaching exact 0.000 before d = 0.88 and rBox = 0.97.
    float headFade = smoothstep(0.004, 0.034, d);
    float tailFade = pow(max(1.0 - smoothstep(0.28, 0.875, d), 0.0), 1.55);
    float boxFade = 1.0 - smoothstep(0.74, 0.96, rBox);
    float tongue = mix(1.0, smoothstep(0.14, 0.86, fbm + 0.36 * (1.0 - d)), billow * (isDivert ? 0.30 : 0.62));
    float depthSoft = clamp((tStop - t) / softContactM, 0.0, 1.0);

    // Stratospheric vacuum bell softens density smoothly across the expanded ionized envelope.
    float altDensityScale = mix(1.0, 0.56, underExpand);
    float dens = outerSheath * headFade * tailFade * boxFade * tongue * depthSoft * altDensityScale
      * (0.68 + 0.34 * fbm)
      * (0.42 * waveMod + 0.44 * continuousCore + 0.86 * diamondCell + 0.48 * throat);

    float dA = 1.0 - exp(-max(dens, 0.0) * uThrottle * opticalScale * (isDivert ? 4.4 : 3.45));
    if (dA < 0.0002) continue;

    // Smooth photographic temperature ramp: fiery crimson-amber sheath -> continuous gold-orange jet
    // -> blazing white-gold Mach diamond discs (clean luminance separation without dark neck gaps).
    float coreHeat = continuousCore * mix(0.36, 0.64, underExpand) * mix(1.0, 0.58, cellFade);
    float heatBand = clamp(
      coreHeat + diamondCell * 0.88 + throat * 0.78 + (1.0 - d) * 0.14 * outerSheath,
      0.0,
      1.0
    );
    vec3 col = heatBand < 0.48
      ? mix(outerCol, midCol, heatBand / 0.48)
      : mix(midCol, hotCol, (heatBand - 0.48) / 0.52);

    // Soft luminous ionized lavender-violet-peach vacuum bell skirt at high altitude (>= 2.5 km).
    float outerBellSkirt = smoothstep(0.26, 0.86, rn) * underExpand * (1.0 - clamp(diamondCell * 0.8, 0.0, 1.0));
    col = mix(col, stratVeilCol, outerBellSkirt * 0.64);

    // Scramjet / cruise subtle warm tail cooling.
    if (isScram) {
      col = mix(col, vec3(0.95, 0.42, 0.12), smoothstep(0.58, 0.86, d) * 0.24);
    }

    accRgb += (1.0 - accA) * col * dA;
    accA += (1.0 - accA) * dA;
    if (accA > 0.985) break;
  }

  if (accA < 0.00008) discard;
  fragColor = vec4(accRgb, accA);
}
`;

// ============================================================================
// 2. Hypersonic Detached Bow-Shock Reentry Plasma Sheath Shader (GLSL 300 es)
// ============================================================================
export const REENTRY_PLASMA_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec3 vWorldPos;
out vec4 fragColor;

uniform sampler3D uNoiseTex;
uniform sampler2D uBlueNoiseTex;
uniform sampler2D uDepthTex;
uniform float uHasDepth;
uniform float uDepthIsLinear;
uniform vec2 uVolViewport;
uniform float uCamNear;
uniform float uCamFar;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uBoxCenter;
uniform vec3 uBoxRight;
uniform vec3 uBoxUp;
uniform vec3 uBoxAxis;
uniform vec3 uBoxHalfSize;

uniform float uTime;
uniform float uHeat; // reentryHeat in [0..1]
uniform float uMach; // Mach number (>= 2.8 for plasma onset)
uniform float uSeed;

${VOLUME_COMMON_GLSL}

void main() {
  float activeGain = smoothstep(2.8, 3.6, uMach) * smoothstep(0.05, 0.22, uHeat);
  if (activeGain <= 0.001) discard;

  vec3 rayDirW = safeNormalize(vWorldPos - uCamPos, uCamForward);
  vec3 relEye = uCamPos - uBoxCenter;

  vec3 invHalf = 1.0 / max(uBoxHalfSize, vec3(0.05));
  vec3 ro = vec3(
    dot(relEye, uBoxRight) * invHalf.x,
    dot(relEye, uBoxUp)    * invHalf.y,
    dot(relEye, uBoxAxis)  * invHalf.z
  );
  vec3 rd = vec3(
    dot(rayDirW, uBoxRight) * invHalf.x,
    dot(rayDirW, uBoxUp)    * invHalf.y,
    dot(rayDirW, uBoxAxis)  * invHalf.z
  );

  vec2 hit = intersectUnitBox(ro, rd);
  float tStop = sampleSceneStopMeters(
    uDepthTex, uHasDepth, uDepthIsLinear, uVolViewport, uCamNear, uCamFar, rayDirW, uCamForward
  );
  float t0 = hit.x;
  float t1 = min(hit.y, tStop);
  if (t1 <= t0 + 1e-4) discard;

  // Detached paraboloid bow-shock geometry tightens with hypersonic Mach number.
  float machT = clamp((uMach - 3.0) / 8.0, 0.0, 1.0);
  float standoff = mix(0.145, 0.088, machT);
  float kBow = mix(0.68, 0.44, machT);

  const int STEPS = 20;
  float dt = (t1 - t0) / float(STEPS);
  float jitter = sampleBlueNoise(uBlueNoiseTex, uSeed + 3.17);
  float opticalScale = dt / max(uBoxHalfSize.x * 1.05, 0.25);
  float softContactM = max(0.30, uBoxHalfSize.x * 0.22);
  float flowAdv = mod(uTime * 3.8 + uSeed * 5.3, 64.0);

  // Planckian blackbody + N2+/O2 atomic recombination HDR colors (bloom threshold = 1.25).
  vec3 colIonCore = vec3(3.25, 3.30, 6.40);  // 10500 K blinding white-violet stagnation shock nose
  vec3 colIonHalo = vec3(0.95, 0.62, 5.20);  // 391/428 nm N2+ electric violet-blue ionization rim
  vec3 colShoulder = vec3(3.45, 2.38, 1.05); // 5500-7500 K incandescent white-gold shoulder
  vec3 colOrange = vec3(2.35, 0.56, 0.075);  // 3200-4800 K swept orange plasma sheath
  vec3 colWake = vec3(0.72, 0.070, 0.012);   // 2000-2800 K turbulent crimson ionized wake

  vec3 accRgb = vec3(0.0);
  float accA = 0.0;

  for (int k = 0; k < STEPS; k++) {
    float t = t0 + (float(k) + jitter) * dt;
    vec3 q = ro + rd * t;
    float d = (1.0 - q.z) * 0.5; // 0 = ahead of standoff, 1 = trailing wake exit
    float r = length(q.xy);
    if (r >= 0.96 || d <= 0.02 || d >= 0.95) continue;

    float sDist = max(0.0, d - standoff);
    float bowR = sqrt(max(0.0, sDist * kBow + 0.009));
    float sFrac = clamp(sDist / max(1.0 - standoff, 0.1), 0.0, 1.0);
    float bowThick = mix(0.036, 0.125, pow(sFrac, 0.72));

    // Thin detached shock shell keeps interior translucent so nosecone reads crisply inside!
    float radialErr = (r - bowR) / bowThick;
    float shell = exp(-radialErr * radialErr);

    // Aspect-true world-space paraboloid normal for grazing Fresnel rim brilliance.
    float dRdD = (0.5 * kBow) / max(bowR, 0.075);
    vec2 radDir = q.xy / max(r, 1e-4);
    vec3 worldN = safeNormalize(
      uBoxRight * (radDir.x * invHalf.x)
      + uBoxUp  * (radDir.y * invHalf.y)
      + uBoxAxis * (dRdD * 0.5 * invHalf.z),
      uBoxAxis
    );
    float ndv = abs(dot(worldN, rayDirW));
    float fresnel = mix(0.24, 1.48, pow(max(1.0 - ndv, 0.0), 2.15));

    // Axisymmetric periodic 3D coordinates eliminate azimuthal seams and axial fuselage striping.
    float invR = 1.0 / max(r, 0.06);
    float ca = q.x * invR;
    float sa = q.y * invR;
    vec3 nCoord1 = vec3(ca * 0.28 + uSeed * 0.11, sa * 0.28, d * 1.15 - flowAdv * 0.34);
    vec3 nCoord2 = vec3(sa * 0.52 - ca * 0.18, ca * 0.52 + uSeed * 0.23, d * 2.45 - flowAdv * 0.58);
    float n1 = texture(uNoiseTex, nCoord1).g;
    float n2 = texture(uNoiseTex, nCoord2).b;
    float wakeTurb = mix(0.92, 0.48 + 0.88 * (n1 * 0.60 + n2 * 0.40), smoothstep(0.16, 0.60, d));

    // Detached leading stagnation plasma cap + tight violet N2+ bow-shock precursor (zero box-front clip).
    vec3 stagDelta = vec3(q.xy / 0.155, (d - standoff - 0.032) / 0.038);
    float stagCap = exp(-dot(stagDelta, stagDelta));
    vec3 haloDelta = vec3(q.xy / 0.24, (d - standoff - 0.048) / 0.052);
    float ionPrecursor = exp(-dot(haloDelta, haloDelta)) * (0.40 + 0.60 * fresnel);

    // Downstream turbulent wake shedding envelope (hollow sheath behind shoulder -> wispy tail).
    float frontBoxFade = smoothstep(0.025, 0.10, d);
    float frontMask = smoothstep(standoff - 0.024, standoff + 0.045, d);
    float rearFade = pow(max(1.0 - smoothstep(0.42, 0.94, d), 0.0), 1.55);
    float boxFade = (1.0 - smoothstep(0.70, 0.95, r)) * frontBoxFade;
    float depthSoft = clamp((tStop - t) / softContactM, 0.0, 1.0);

    // Subtle trailing ionized slipstream glow behind shoulder (never a solid opaque cotton rod).
    float wakeCore = exp(-sq(r / max(bowR * 0.72, 0.14)))
      * smoothstep(0.32, 0.64, d) * rearFade * (0.35 + 0.65 * n2) * 0.24;

    float dens = (shell * fresnel * frontMask * rearFade * wakeTurb
      + stagCap * (1.20 + 0.45 * uHeat)
      + ionPrecursor * 0.44 * (0.55 + 0.45 * machT)
      + wakeCore) * boxFade * depthSoft;

    float dA = 1.0 - exp(-max(dens, 0.0) * activeGain * opticalScale * 3.15);
    if (dA < 0.0002) continue;

    // Temperature progression: violet-blue N2+ bow halo -> white-violet cap -> gold shoulder -> orange -> crimson wake.
    vec3 col = mix(colWake, colOrange, smoothstep(0.88, 0.38, d));
    col = mix(col, colShoulder, smoothstep(0.52, 0.22, d) * (0.65 + 0.35 * uHeat));
    float bowIonZone = smoothstep(standoff + 0.24, standoff + 0.01, d);
    float haloWeight = clamp(
      ionPrecursor * 1.15 + bowIonZone * (0.55 + 0.45 * shell),
      0.0,
      1.0
    );
    col = mix(col, colIonHalo, haloWeight * (0.78 + 0.22 * machT));
    float coreWeight = clamp(stagCap * 0.96, 0.0, 1.0);
    col = mix(col, colIonCore, coreWeight * (0.74 + 0.26 * uHeat));

    accRgb += (1.0 - accA) * col * dA;
    accA += (1.0 - accA) * dA;
    if (accA > 0.96) break;
  }

  if (accA < 0.00008) discard;
  fragColor = vec4(accRgb, accA);
}
`;

// ============================================================================
// 3. Raymarched Transonic Prandtl-Glauert Mach Vapor Cone Shader (GLSL 300 es)
// ============================================================================
export const MACH_CONE_VOLUME_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec3 vWorldPos;
out vec4 fragColor;

uniform sampler3D uNoiseTex;
uniform sampler2D uBlueNoiseTex;
uniform sampler2D uDepthTex;
uniform float uHasDepth;
uniform float uDepthIsLinear;
uniform vec2 uVolViewport;
uniform float uCamNear;
uniform float uCamFar;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uBoxCenter;
uniform vec3 uBoxRight;
uniform vec3 uBoxUp;
uniform vec3 uBoxAxis;
uniform vec3 uBoxHalfSize;

uniform float uTime;
uniform float uMach;
uniform float uOpacity;
uniform float uSeed;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;

${VOLUME_COMMON_GLSL}

void main() {
  if (uOpacity <= 0.001) discard;

  vec3 rayDirW = safeNormalize(vWorldPos - uCamPos, uCamForward);
  vec3 relEye = uCamPos - uBoxCenter;

  vec3 invHalf = 1.0 / max(uBoxHalfSize, vec3(0.05));
  vec3 ro = vec3(
    dot(relEye, uBoxRight) * invHalf.x,
    dot(relEye, uBoxUp)    * invHalf.y,
    dot(relEye, uBoxAxis)  * invHalf.z
  );
  vec3 rd = vec3(
    dot(rayDirW, uBoxRight) * invHalf.x,
    dot(rayDirW, uBoxUp)    * invHalf.y,
    dot(rayDirW, uBoxAxis)  * invHalf.z
  );

  vec2 hit = intersectUnitBox(ro, rd);
  float tStop = sampleSceneStopMeters(
    uDepthTex, uHasDepth, uDepthIsLinear, uVolViewport, uCamNear, uCamFar, rayDirW, uCamForward
  );
  float t0 = hit.x;
  float t1 = min(hit.y, tStop);
  if (t1 <= t0 + 1e-4) discard;

  // Mach cone angle narrows as speed climbs across transonic band [0.88..1.38].
  float machSweep = clamp((uMach - 0.88) / 0.50, 0.0, 1.0);
  float coneSlope = mix(0.88, 0.48, machSweep);
  float lipD = 0.14;

  // Henyey-Greenstein forward scattering for realistic sunlit condensation sheen.
  vec3 sunDir = safeNormalize(uSunDir, vec3(0.5, 0.4, -0.7));
  float cosSun = dot(rayDirW, sunDir);
  float g = 0.62;
  float hg = (1.0 - g * g) / (4.0 * 3.14159265 * pow(max(1.0 + g * g - 2.0 * g * cosSun, 0.04), 1.5));
  float forwardScatter = clamp(hg * 0.55, 0.0, 0.42);

  const int STEPS = 16;
  float dt = (t1 - t0) / float(STEPS);
  float jitter = sampleBlueNoise(uBlueNoiseTex, uSeed + 9.41);
  float opticalScale = dt / max(uBoxHalfSize.x * 1.15, 0.25);
  float softContactM = max(0.30, uBoxHalfSize.x * 0.20);
  float flowAdv = mod(uTime * 1.85 + uSeed * 3.7, 64.0);

  vec3 accRgb = vec3(0.0);
  float accA = 0.0;

  for (int k = 0; k < STEPS; k++) {
    float t = t0 + (float(k) + jitter) * dt;
    vec3 q = ro + rd * t;
    float d = (1.0 - q.z) * 0.5;
    float r = length(q.xy);
    if (r >= 0.97 || d <= 0.04 || d >= 0.96) continue;

    float s = max(0.0, d - lipD);
    float sNorm = clamp(s / 0.80, 0.0, 1.0);
    float rCone = mix(0.15, 0.15 + coneSlope * 0.82, pow(max(sNorm, 1e-5), 0.92));
    float thick = mix(0.022, 0.068, pow(max(sNorm, 1e-5), 0.85));
    float shell = exp(-sq((r - rCone) / thick));

    // Aspect-true conical world normal for grazing rim sharpness & solar shading.
    vec2 radDir = q.xy / max(r, 1e-4);
    vec3 coneN = safeNormalize(
      uBoxRight * (radDir.x * invHalf.x)
      + uBoxUp  * (radDir.y * invHalf.y)
      + uBoxAxis * (coneSlope * 0.85 * invHalf.z),
      uBoxAxis
    );
    float ndv = abs(dot(coneN, rayDirW));
    float fresnel = 0.24 + 1.45 * pow(max(1.0 - ndv, 0.0), 2.55);

    // Sharp shock-front onset lip + feathered downstream tail + fine 3D humidity wisps.
    float lipMask = smoothstep(lipD - 0.015, lipD + 0.024, d);
    float tailMask = pow(max(1.0 - smoothstep(0.28, 0.92, d), 0.0), 1.65);
    float lipHighlight = exp(-sq((d - lipD - 0.022) / 0.038));

    float invR = 1.0 / max(r, 0.06);
    vec3 wispCoord = vec3(q.x * invR * 0.42, q.y * invR * 0.42, s * 2.2 - flowAdv * 0.28);
    float wisp = 0.72 + 0.42 * texture(uNoiseTex, wispCoord).b;

    float boxFade = 1.0 - smoothstep(0.84, 0.97, r);
    float depthSoft = clamp((tStop - t) / softContactM, 0.0, 1.0);

    float dens = shell * fresnel * lipMask * (tailMask * wisp + lipHighlight * 0.82) * boxFade * depthSoft;
    float dA = 1.0 - exp(-max(dens, 0.0) * uOpacity * opticalScale * 4.4);
    if (dA < 0.0002) continue;

    // Photometric cloud condensation lighting strictly bounded in linear [0.35..0.95] (zero bloom blob).
    float ndl = dot(coneN, sunDir);
    float sunWrap = smoothstep(-0.35, 0.85, ndl);
    vec3 litVapor = uAmbientSky * 1.35 + uSunColor * (0.28 + 0.42 * sunWrap + forwardScatter);
    litVapor = mix(litVapor, vec3(0.88, 0.92, 0.96), lipHighlight * 0.35);
    litVapor = clamp(litVapor, vec3(0.32, 0.35, 0.40), vec3(0.92, 0.94, 0.96));

    accRgb += (1.0 - accA) * litVapor * dA;
    accA += (1.0 - accA) * dA;
    if (accA > 0.92) break;
  }

  if (accA < 0.00008) discard;
  fragColor = vec4(accRgb, accA);
}
`;

// ============================================================================
// 4. Full-Resolution HDR Rocket Motor Torch & Nozzle Flare (Pass 3c -> hdrRT)
// ============================================================================
// Eliminates sub-pixel half-res volRT melting in Overview/Intercept while leaving
// up-close Follow/Launch Mach diamonds crisp & unobstructed. Reads sceneRT.depthTexture
// cleanly for exact occlusion behind frigate, cliffs, and terrain.
export const PLUME_TORCH_VS = /* glsl */ `
in vec4 aOriginRad; // xyz = nozzle world origin, w = physical nozzle radius (scaled)
in vec4 aAxisLen;   // xyz = slipstream forward axis (exhaust flows -axis), w = physical plume length (scaled)
in vec4 aParams;    // x = throttle, y = mode (0=solid,1=scram,2=acm,3=cruise), z = underExpand, w = seed
in vec4 aBend;      // xyz = world-space parabolic tail-tip wake bend offset (meters), w = unused

out vec2 vLocal;     // x in [-1, 1] across flame width, y in [0, 1] nozzle -> tail tip
out float vViewZ;
out float vFarWeight;
out float vThrottle;
out float vMode;
out float vUnderExpand;
out float vSeed;
out float vEndOn;

uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;

void main() {
  float throttle = aParams.x;
  if (throttle <= 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vViewZ = 1.0;
    vFarWeight = 0.0;
    vThrottle = 0.0;
    vMode = 0.0;
    vUnderExpand = 0.0;
    vSeed = 0.0;
    vEndOn = 0.0;
    return;
  }

  vec3 origin = aOriginRad.xyz;
  float nozR = max(aOriginRad.w, 0.14);
  vec3 fwdAxis = normalize(aAxisLen.xyz);
  vec3 tailDir = -fwdAxis;
  float physLen = max(aAxisLen.w, 1.5);
  float mode = aParams.y;
  float underExpand = clamp(aParams.z, 0.0, 1.0);

  bool isDivert = mode > 1.5 && mode < 2.5;
  bool isCruise = mode > 2.5;

  vec3 toCam = uCamPos - origin;
  float dist = max(length(toCam), 1.0);
  vec3 viewDir = toCam / dist;

  // Smooth transition: tight recessed nozzle ember up close (< 70 m) ->
  // sleek, physically scaled rocket lance & incandescent pinpoint spark at Overview / long range.
  float farWeight = isDivert
    ? smoothstep(55.0, 260.0, dist) * 0.42
    : smoothstep(42.0, 220.0, dist);

  // Strictly bounded far-field visibility:
  // - Flame length stays strictly physical (NEVER scaled linearly with worldHalfH!)
  // - Flame radius stays strictly capped so zooming far out yields a crisp incandescent pinpoint spark.
  float worldHalfH = dist * max(uTanHalfFov, 0.15);

  float closeW = nozR * (isDivert ? 1.0 : 1.18);
  float closeL = nozR * (isDivert ? 2.0 : 2.5);
  float farW = isDivert
    ? min(max(nozR * 1.25, worldHalfH * 0.0022), nozR * 2.4)
    : (isCruise
      ? min(max(nozR * 1.35, worldHalfH * 0.0032), nozR * 3.2)
      : min(max(nozR * 1.65, worldHalfH * 0.0042), nozR * 4.2));
  float farL = isDivert
    ? min(physLen * 1.10, physLen + 4.0)
    : (isCruise
      ? min(physLen * 1.12, physLen + 8.0)
      : min(physLen * 1.22, physLen + 14.0));

  float halfW = mix(closeW, farW, farWeight);
  float totalLen = mix(closeL, farL, farWeight);
  float leadBack = halfW * 0.68; // slight forward pad so circular nozzle flare sits centered on nozzle lip

  // Camera-facing ribbon aligned along curved exhaust slipstream, with smooth head-on/tail-on fallback.
  vec3 sideVec = cross(viewDir, tailDir);
  float sideLen = length(sideVec);
  float endOn = 1.0 - smoothstep(0.08, 0.34, sideLen);
  if (sideLen > 1e-4) {
    sideVec /= sideLen;
  } else {
    sideVec = uCamRight;
  }

  // When looking nearly straight down the exhaust nozzle, blend to billboard flare so it never thins to a line.
  vec3 upBillboard = cross(sideVec, viewDir);
  float uCoord = position.y * 0.5 + 0.5; // 0 = nozzle front edge, 1 = downstream tail tip
  float sCoord = position.x;             // [-1, 1] across width

  vec3 alongVec = mix(tailDir, upBillboard, endOn * 0.85);
  float effLen = mix(totalLen, halfW * 2.1, endOn * 0.75);
  float effLead = mix(leadBack, halfW * 1.05, endOn * 0.75);

  // Parabolic aerodynamic slipstream bend: throat stays locked to origin (uTail = 0),
  // while downstream flame tail flows smoothly along the real curved flight wake!
  float u0 = mix(0.11, 0.50, endOn * 0.75);
  float uTail = clamp((uCoord - u0) / max(1.0 - u0, 0.05), 0.0, 1.0);
  float bendLenRatio = clamp(effLen / max(physLen, 1.5), 0.0, 1.25);
  vec3 bendTip = aBend.xyz * (bendLenRatio * (1.0 - endOn * 0.78));

  vec3 spinePos = origin
    + alongVec * (uCoord * (effLen + effLead) - effLead)
    + bendTip * (uTail * uTail);

  vec3 localTail = alongVec * max(effLen, 0.25) + bendTip * (2.0 * uTail);
  vec3 localSide = cross(viewDir, localTail);
  float localSideLen = length(localSide);
  vec3 ribbonSide = localSideLen > 1e-4 ? (localSide / localSideLen) : sideVec;

  vec3 worldPos = spinePos + ribbonSide * (sCoord * halfW);

  vec4 vp = viewMatrix * vec4(worldPos, 1.0);
  // Bias occlusion depth slightly toward camera by ~1.8 * nozzleR so the missile's own tail never self-clips its torch.
  float centerDepth = dot(origin - uCamPos, uCamForward);
  float fragDepth = max(-vp.z, 0.1);
  vViewZ = max(0.1, min(fragDepth, centerDepth) - max(nozR * 1.85, 0.75));

  vLocal = vec2(sCoord, uCoord);
  vFarWeight = farWeight;
  vThrottle = throttle;
  vMode = mode;
  vUnderExpand = underExpand;
  vSeed = aParams.w;
  vEndOn = endOn;

  gl_Position = projectionMatrix * vp;
}
`;

export const PLUME_TORCH_FS = /* glsl */ `
precision highp float;

in vec2 vLocal;
in float vViewZ;
in float vFarWeight;
in float vThrottle;
in float vMode;
in float vUnderExpand;
in float vSeed;
in float vEndOn;

out vec4 fragColor;

uniform sampler2D uSceneDepthTex;
uniform float uHasDepth;
uniform vec2 uViewport;
uniform float uCamNear;
uniform float uCamFar;
uniform float uTime;

${VOLUME_COMMON_GLSL}

void main() {
  if (vThrottle <= 0.005) discard;

  // Exact hardware depth occlusion against frigate, cliffs, islands & terrain (zero feedback loop on hdrRT!).
  float depthVis = 1.0;
  if (uHasDepth > 0.5) {
    vec2 uv = gl_FragCoord.xy / max(uViewport, vec2(1.0));
    float hwD = texture(uSceneDepthTex, uv).r;
    if (hwD < 0.99999) {
      float sceneLinZ = linearizeHwDepth(hwD, uCamNear, uCamFar);
      depthVis = smoothstep(-2.5, 4.5, sceneLinZ - vViewZ);
      if (depthVis <= 0.001) discard;
    }
  }

  bool isScram = vMode > 0.5 && vMode < 1.5;
  bool isDivert = vMode > 1.5 && vMode < 2.5;
  bool isCruise = vMode > 2.5;

  float s = vLocal.x; // [-1, 1] across width
  float u = vLocal.y; // [0, 1] from nozzle front pad to tail tip

  // Nozzle throat sits near u0 (accounting for leadBack pad)
  float u0 = mix(0.11, 0.50, vEndOn * 0.75);
  float uTail = clamp((u - u0) / max(1.0 - u0, 0.05), 0.0, 1.0);
  float preMask = smoothstep(0.0, u0 + 0.02, u);

  // High-frequency deterministic combustion flicker & supersonic shock pulse (zero Math.random!)
  float tPhase = uTime * 22.0 + vSeed * 13.7;
  float flicker = 0.90 + 0.10 * sin(tPhase) * cos(tPhase * 0.63 + 1.4);
  float shockWave = 0.84 + 0.16 * sin(uTail * 28.0 - uTime * 34.0 + vSeed * 5.0);
  float turbEdge = 0.05 * sin(uTail * 19.0 - uTime * 26.0 + vSeed * 9.1)
    + 0.035 * cos(uTail * 37.0 - uTime * 41.0 + s * 3.0);

  // Sleek tapered rocket flame needle profile (razor-sharp core tapering smoothly to fiery tip)
  float widthEnv = mix(0.24, 0.38, smoothstep(0.0, 0.09, uTail))
    * pow(max(1.0 - uTail, 0.0), mix(0.84, 0.68, vUnderExpand));
  float rNorm = abs(s + turbEdge * uTail) / max(widthEnv, 0.032);

  float tailDecay = pow(max(1.0 - uTail, 0.0), 1.48) * preMask;
  float coreSpine = exp(-rNorm * rNorm * 7.2) * pow(max(1.0 - uTail, 0.0), 1.80) * preMask * shockWave;
  float midFlame = exp(-rNorm * rNorm * 2.55) * tailDecay * (0.85 + 0.15 * shockWave);
  float outerHalo = exp(-rNorm * rNorm * 1.12) * pow(max(1.0 - uTail, 0.0), 1.38) * preMask;

  // Razor-sharp incandescent nozzle pinpoint star core at nozzle lip!
  vec2 dNoz = vec2(s / 0.21, (u - u0) / mix(0.074, 0.22, vEndOn * 0.75));
  float rNoz2 = dot(dNoz, dNoz);
  float nozzleCore = exp(-rNoz2 * 2.45);
  float nozzleGlow = exp(-rNoz2 * 0.68);

  // Subtle horizontal photographic glint strictly at nozzle spark (never bloated)
  float glintX = exp(-sq(s / 0.54)) * exp(-sq((u - u0) / mix(0.022, 0.068, vEndOn * 0.75))) * 0.16 * vFarWeight;

  // Propellant-calibrated Linear HDR intensities (crisp pinpoint HDR spark -> controlled Dual-Kawase bloom!)
  vec3 cHot = isScram
    ? vec3(10.5, 13.0, 17.5)
    : (isCruise ? vec3(9.8, 6.2, 2.2) : vec3(15.5, 12.2, 6.8));
  vec3 cMid = isScram
    ? vec3(2.6, 5.8, 13.2)
    : (isCruise ? vec3(4.8, 1.65, 0.20) : vec3(7.4, 2.95, 0.36));
  vec3 cOuter = isScram
    ? vec3(1.4, 1.8, 4.0)
    : (isCruise ? vec3(1.65, 0.30, 0.032) : vec3(2.35, 0.44, 0.045));

  // Up close (Follow / Launch), keep ONLY a tight tasteful recessed throat ember so volumetric Mach diamonds shine!
  float closeScale = mix(0.24, 1.0, vFarWeight);
  float tailScale = mix(0.06, 1.0, vFarWeight);

  vec3 col = cHot * (nozzleCore * (0.95 * closeScale) + coreSpine * (0.58 * tailScale) + glintX)
    + cMid * (nozzleGlow * (0.28 * closeScale) + midFlame * (0.60 * tailScale))
    + cOuter * (outerHalo * (0.26 * tailScale));

  // Subtle warm tail tip shift on scramjet
  if (isScram) {
    col += vec3(3.2, 1.20, 0.20) * midFlame * smoothstep(0.22, 0.85, uTail) * 0.44 * tailScale;
  }

  // Smooth quad boundary feather so quad edges are mathematically invisible
  float edgeFade = (1.0 - smoothstep(0.76, 0.99, abs(s))) * (1.0 - smoothstep(0.84, 0.99, u)) * smoothstep(0.0, 0.03, u);
  vec3 finalRgb = col * flicker * edgeFade * depthVis * clamp(vThrottle, 0.0, 1.35);

  if (max(finalRgb.r, max(finalRgb.g, finalRgb.b)) < 0.0004) discard;
  fragColor = vec4(finalRgb, 1.0);
}
`;

// ============================================================================
// 5. Full-Resolution HDR Hypersonic Reentry Meteor Glow (Pass 3c -> hdrRT)
// ============================================================================
export const REENTRY_GLOW_VS = /* glsl */ `
in vec4 aNoseRad;   // xyz = nose world pos, w = body radius (scaled)
in vec4 aAxisLen;   // xyz = forward velocity axis, w = sheath length (scaled)
in vec4 aHeatMach;  // x = heat [0..1], y = mach, z = seed, w = unused

out vec2 vLocal;
out float vViewZ;
out float vFarWeight;
out float vHeat;
out float vMach;
out float vSeed;
out float vEndOn;

uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamForward;
uniform float uTanHalfFov;

void main() {
  float heat = aHeatMach.x;
  float mach = aHeatMach.y;
  float activeGain = smoothstep(2.8, 3.6, mach) * smoothstep(0.08, 0.25, heat);
  if (activeGain <= 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vViewZ = 1.0;
    vFarWeight = 0.0;
    vHeat = 0.0;
    vMach = 0.0;
    vSeed = 0.0;
    vEndOn = 0.0;
    return;
  }

  vec3 nosePos = aNoseRad.xyz;
  float bodyR = max(aNoseRad.w, 0.35);
  vec3 fwdAxis = normalize(aAxisLen.xyz);
  vec3 wakeDir = -fwdAxis;
  float physLen = max(aAxisLen.w, 12.0);

  vec3 toCam = uCamPos - nosePos;
  float dist = max(length(toCam), 1.0);
  vec3 viewDir = toCam / dist;

  // Invisible up close (< 90 m) so volumetric detached bow shock reads pure;
  // blazes like a true hypersonic reentry fireball from Overview / mid-long range!
  float farWeight = smoothstep(90.0, 290.0, dist);
  if (farWeight <= 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vViewZ = 1.0;
    vFarWeight = 0.0;
    vHeat = 0.0;
    vMach = 0.0;
    vSeed = 0.0;
    vEndOn = 0.0;
    return;
  }

  float worldHalfH = dist * max(uTanHalfFov, 0.15);
  float halfW = min(max(bodyR * 2.2, worldHalfH * 0.0052), bodyR * 5.2) * farWeight;
  float totalLen = min(physLen * 1.25, physLen + 18.0) * farWeight;
  float leadFront = halfW * 0.80;

  vec3 sideVec = cross(viewDir, wakeDir);
  float sideLen = length(sideVec);
  float endOn = 1.0 - smoothstep(0.08, 0.34, sideLen);
  if (sideLen > 1e-4) {
    sideVec /= sideLen;
  } else {
    sideVec = uCamRight;
  }
  vec3 upBillboard = cross(sideVec, viewDir);

  float uCoord = position.y * 0.5 + 0.5;
  float sCoord = position.x;
  vec3 alongVec = mix(wakeDir, upBillboard, endOn * 0.82);
  float effLen = mix(totalLen, halfW * 2.2, endOn * 0.72);
  float effLead = mix(leadFront, halfW * 1.1, endOn * 0.72);

  vec3 worldPos = nosePos
    + alongVec * (uCoord * (effLen + effLead) - effLead)
    + sideVec * (sCoord * halfW);

  vec4 vp = viewMatrix * vec4(worldPos, 1.0);
  float centerDepth = dot(nosePos - uCamPos, uCamForward);
  vViewZ = max(0.1, min(max(-vp.z, 0.1), centerDepth) - max(bodyR * 2.2, 1.5));

  vLocal = vec2(sCoord, uCoord);
  vFarWeight = farWeight * activeGain;
  vHeat = heat;
  vMach = mach;
  vSeed = aHeatMach.z;
  vEndOn = endOn;

  gl_Position = projectionMatrix * vp;
}
`;

export const REENTRY_GLOW_FS = /* glsl */ `
precision highp float;

in vec2 vLocal;
in float vViewZ;
in float vFarWeight;
in float vHeat;
in float vMach;
in float vSeed;
in float vEndOn;

out vec4 fragColor;

uniform sampler2D uSceneDepthTex;
uniform float uHasDepth;
uniform vec2 uViewport;
uniform float uCamNear;
uniform float uCamFar;
uniform float uTime;

${VOLUME_COMMON_GLSL}

void main() {
  if (vFarWeight <= 0.004) discard;

  float depthVis = 1.0;
  if (uHasDepth > 0.5) {
    vec2 uv = gl_FragCoord.xy / max(uViewport, vec2(1.0));
    float hwD = texture(uSceneDepthTex, uv).r;
    if (hwD < 0.99999) {
      float sceneLinZ = linearizeHwDepth(hwD, uCamNear, uCamFar);
      depthVis = smoothstep(-3.0, 5.0, sceneLinZ - vViewZ);
      if (depthVis <= 0.001) discard;
    }
  }

  float s = vLocal.x;
  float u = vLocal.y;
  float u0 = mix(0.13, 0.50, vEndOn * 0.72);
  float uWake = clamp((u - u0) / max(1.0 - u0, 0.05), 0.0, 1.0);
  float preMask = smoothstep(0.0, u0 + 0.025, u);

  float flicker = 0.92 + 0.08 * sin(uTime * 28.0 + vSeed * 11.3);
  float widthEnv = mix(0.42, 0.72, smoothstep(0.0, 0.14, uWake)) * pow(max(1.0 - uWake, 0.0), 0.65);
  float rNorm = abs(s) / max(widthEnv, 0.05);

  vec2 dNose = vec2(s / 0.36, (u - u0) / mix(0.12, 0.36, vEndOn * 0.72));
  float rNose2 = dot(dNose, dNose);
  float noseCap = exp(-rNose2 * 1.9);
  float ionHalo = exp(-rNose2 * 0.44);
  float wakeCore = exp(-rNorm * rNorm * 3.8) * pow(max(1.0 - uWake, 0.0), 1.55) * preMask;
  float wakeSheath = exp(-rNorm * rNorm * 1.15) * pow(max(1.0 - uWake, 0.0), 1.15) * preMask;

  vec3 colIonCore = vec3(13.5, 13.0, 18.0);  // Blinding N2+/O2 stagnation bow-shock cap
  vec3 colIonRim  = vec3(3.2, 2.2, 11.5);    // Electric violet-blue ionization precursor
  vec3 colGold    = vec3(9.5, 5.2, 1.45);    // Incandescent white-gold shoulder plasma
  vec3 colCrimson = vec3(3.4, 0.62, 0.08);   // Swept ionized crimson-orange wake

  vec3 col = colIonCore * noseCap * (0.75 + 0.35 * vHeat)
    + colIonRim * ionHalo * 0.38
    + colGold * wakeCore * 0.72
    + colCrimson * wakeSheath * 0.44;

  float edgeFade = (1.0 - smoothstep(0.75, 0.99, abs(s))) * (1.0 - smoothstep(0.84, 0.99, u)) * smoothstep(0.0, 0.03, u);
  vec3 finalRgb = col * flicker * edgeFade * depthVis * vFarWeight;

  if (max(finalRgb.r, max(finalRgb.g, finalRgb.b)) < 0.0004) discard;
  fragColor = vec4(finalRgb, 1.0);
}
`;

// ============================================================================
// Helper: Build Premultiplied Volume ShaderMaterial & Warm-Up Routine
// ============================================================================
function createVolumePassMaterial(fragmentShader, extraUniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VOLUME_BOX_VS,
    fragmentShader,
    side: THREE.BackSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uNoiseTex: { value: null },
      uBlueNoiseTex: { value: null },
      uDepthTex: { value: null },
      uHasDepth: { value: 0.0 },
      uDepthIsLinear: { value: 0.0 },
      uVolViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uBoxCenter: { value: new THREE.Vector3() },
      uBoxRight: { value: new THREE.Vector3(1, 0, 0) },
      uBoxUp: { value: new THREE.Vector3(0, 1, 0) },
      uBoxAxis: { value: new THREE.Vector3(0, 0, 1) },
      uBoxHalfSize: { value: new THREE.Vector3(1, 1, 1) },
      ...extraUniforms,
    },
  });
}

let dummyTex1x1 = null;
function getDummyTex1x1() {
  if (dummyTex1x1) return dummyTex1x1;
  dummyTex1x1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  dummyTex1x1.needsUpdate = true;
  return dummyTex1x1;
}

function runSingleWarmUpDraw(renderer, camera, volScene, mesh, mat) {
  const dummyRT = new THREE.WebGLRenderTarget(8, 8, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const prevRT = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;

  camera.updateMatrixWorld();
  camera.getWorldDirection(_tmpCamFwd);
  mat.uniforms.uHasDepth.value = 0.0;
  mat.uniforms.uDepthTex.value = getDummyTex1x1();
  mat.uniforms.uVolViewport.value.set(8, 8);
  mat.uniforms.uCamNear.value = camera.near;
  mat.uniforms.uCamFar.value = camera.far;
  mat.uniforms.uCamPos.value.copy(camera.position);
  mat.uniforms.uCamForward.value.copy(_tmpCamFwd);
  mat.uniforms.uBoxCenter.value.copy(camera.position).addScaledVector(_tmpCamFwd, 25.0);
  mat.uniforms.uBoxRight.value.set(1, 0, 0);
  mat.uniforms.uBoxUp.value.set(0, 1, 0);
  mat.uniforms.uBoxAxis.value.set(0, 0, 1);
  mat.uniforms.uBoxHalfSize.value.set(4, 4, 8);

  mesh.visible = true;
  renderer.setRenderTarget(dummyRT);
  renderer.render(volScene, camera);

  renderer.setRenderTarget(prevRT);
  renderer.autoClear = prevAutoClear;
  dummyRT.dispose();
}

function configureCommonRenderUniforms(mat, camera, depthTex, volRT) {
  camera.updateMatrixWorld();
  camera.getWorldDirection(_tmpCamFwd);
  const hasDepth = Boolean(depthTex);
  const isLinear = hasDepth && (
    depthTex.format === THREE.RGFormat ||
    Boolean(depthTex.userData && depthTex.userData.isLinearHalfDepth)
  );
  mat.uniforms.uDepthTex.value = depthTex || getDummyTex1x1();
  mat.uniforms.uHasDepth.value = hasDepth ? 1.0 : 0.0;
  mat.uniforms.uDepthIsLinear.value = isLinear ? 1.0 : 0.0;
  mat.uniforms.uVolViewport.value.set(volRT.width, volRT.height);
  mat.uniforms.uCamNear.value = camera.near;
  mat.uniforms.uCamFar.value = camera.far;
  mat.uniforms.uCamPos.value.copy(camera.position);
  mat.uniforms.uCamForward.value.copy(_tmpCamFwd);
  _tmpVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
}

// ============================================================================
// Factory 1: Pooled Raymarched Volumetric Exhaust Plumes (+ PAC-3 ACM Squibs)
// ============================================================================
export function createVolumetricPlumePool(noise3D, blueNoiseTex, maxPlumes = 16) {
  const n3d = noise3D || getFallbackNoise3D();
  const bn = blueNoiseTex || buildBlueNoise64Texture();
  const boxGeo = createUnitVolumeBoxGeometry();
  const mat = createVolumePassMaterial(EXHAUST_VOLUME_FS, {
    uTime: { value: 0.0 },
    uThrottle: { value: 1.0 },
    uMach: { value: 2.2 },
    uPressureRatio: { value: 1.0 },
    uUnderExpand: { value: 0.0 },
    uMode: { value: 0.0 },
    uSeed: { value: 0.0 },
    uBendLocal: { value: new THREE.Vector2(0, 0) },
  });
  mat.uniforms.uNoiseTex.value = n3d;
  mat.uniforms.uBlueNoiseTex.value = bn;

  const volScene = new THREE.Scene();
  const boxMesh = new THREE.Mesh(boxGeo, mat);
  boxMesh.frustumCulled = false;
  volScene.add(boxMesh);

  // Full-resolution HDR Rocket Motor Torch & Nozzle Flare (Pass 3c -> hdrRT, 1 instanced draw call)
  // 8 axial segments allow smooth parabolic aerodynamic slipstream bending without rigid stick snap.
  const torchBaseQuad = new THREE.PlaneGeometry(2, 2, 1, 8);
  const torchGeo = new THREE.InstancedBufferGeometry();
  torchGeo.index = torchBaseQuad.index;
  torchGeo.attributes.position = torchBaseQuad.attributes.position;

  const torchOriginRadArr = new Float32Array(maxPlumes * 4);
  const torchAxisLenArr = new Float32Array(maxPlumes * 4);
  const torchParamsArr = new Float32Array(maxPlumes * 4);
  const torchBendArr = new Float32Array(maxPlumes * 4);

  const attrTorchOriginRad = new THREE.InstancedBufferAttribute(torchOriginRadArr, 4);
  const attrTorchAxisLen = new THREE.InstancedBufferAttribute(torchAxisLenArr, 4);
  const attrTorchParams = new THREE.InstancedBufferAttribute(torchParamsArr, 4);
  const attrTorchBend = new THREE.InstancedBufferAttribute(torchBendArr, 4);
  attrTorchOriginRad.setUsage(THREE.DynamicDrawUsage);
  attrTorchAxisLen.setUsage(THREE.DynamicDrawUsage);
  attrTorchParams.setUsage(THREE.DynamicDrawUsage);
  attrTorchBend.setUsage(THREE.DynamicDrawUsage);

  torchGeo.setAttribute('aOriginRad', attrTorchOriginRad);
  torchGeo.setAttribute('aAxisLen', attrTorchAxisLen);
  torchGeo.setAttribute('aParams', attrTorchParams);
  torchGeo.setAttribute('aBend', attrTorchBend);
  torchGeo.instanceCount = 0;

  const torchMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: PLUME_TORCH_VS,
    fragmentShader: PLUME_TORCH_FS,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSceneDepthTex: { value: getDummyTex1x1() },
      uHasDepth: { value: 0.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uTanHalfFov: { value: Math.tan((45 * Math.PI) / 360) },
      uTime: { value: 0.0 },
    },
  });

  const torchScene = new THREE.Scene();
  const torchMesh = new THREE.Mesh(torchGeo, torchMat);
  torchMesh.frustumCulled = false;
  torchScene.add(torchMesh);
  const _torchCamRight = new THREE.Vector3();
  const _torchCamUp = new THREE.Vector3();

  const slots = Array.from({ length: maxPlumes }, (_, idx) => ({
    active: false,
    origin: new THREE.Vector3(),
    axis: new THREE.Vector3(0, 1, 0),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0, 1),
    center: new THREE.Vector3(),
    nozzleR: 0.55,
    plumeLen: 10.0,
    halfW: 1.0,
    halfL: 5.0,
    altitude: 0.0,
    pressureRatio: 1.0,
    underExpand: 0.0,
    mach: 2.0,
    throttle: 0.0,
    time: 0.0,
    mode: 0,
    seed: idx * 1.6180339 + 0.37,
    bendLocal: new THREE.Vector2(),
    bendWorld: new THREE.Vector3(),
    distSq: 0.0,
  }));

  const MAX_PLUME_LIGHTS = 6;
  const lightPool = Array.from({ length: MAX_PLUME_LIGHTS }, () => ({
    position: new THREE.Vector3(),
    color: new THREE.Color(),
    intensity: 0.0,
    radius: 0.0,
  }));
  const activeLights = [];
  const drawOrder = [];
  const scissorRect = { x: 0, y: 0, w: 0, h: 0 };

  function resolveMode(params) {
    if (typeof params.palette === 'string') {
      const p = params.palette.toLowerCase();
      if (p === 'acm' || p === 'divert') return 2;
      if (p === 'kalibr_cruise' || p === 'cruise' || p === 'turbofan') return 3;
      if (p === 'scramjet' || p === 'blue' || p === 'zircon') return 1;
      return 0;
    }
    return Number.isFinite(params.mode) ? params.mode : 0;
  }

  function updateSlot(slotIdx, params) {
    if (slotIdx < 0 || slotIdx >= maxPlumes) return;
    const s = slots[slotIdx];
    if (!params || params.active === false || (params.throttle !== undefined && params.throttle <= 0.001)) {
      s.active = false;
      s.throttle = 0.0;
      return;
    }

    const mode = resolveMode(params);
    const isDivert = mode === 2;
    const isCruise = mode === 3;
    const throttle = Math.min(1.5, Math.max(0.0, params.throttle ?? 1.0));
    const alt = Math.max(0.0, Number.isFinite(params.altitude) ? params.altitude : 0.0);
    const pressureRatio = Math.exp(-alt / 8500.0);
    // Smooth altitude bell-bloom onset: 0.0 at sea level -> ~0.62 at 2.5 km -> ~0.82 at 4.5 km -> ~0.92 at 6.5 km.
    const underExpand = (isDivert || isCruise) ? 0.0 : Math.min(1.0, Math.max(0.0, 1.0 - Math.exp(-alt / 2600.0)));
    const scale = Math.max(0.1, Number.isFinite(params.scale) ? params.scale : 1.0);
    const radius = Math.max(0.12, Number.isFinite(params.radius) ? params.radius : (isDivert ? 0.24 : 0.55));
    const baseLen = Math.max(1.5, Number.isFinite(params.length) ? params.length : (isDivert ? 3.2 : radius * 18.0));

    readVec3(params.origin, s.origin, 0, 0, 0);
    if (params.exhaustDir) {
      readVec3(params.exhaustDir, s.axis, 0, -1, 0).negate();
    } else {
      readVec3(params.forward || params.axis, s.axis, 0, 1, 0);
    }
    buildOrthonormalBasis(s.axis, s.right, s.up);

    // Sea-level tight collimated jet -> stratospheric >= 2.2x wide under-expanded bell bloom at 2.5–6.5 km+.
    const flareMult = (isDivert || isCruise) ? 1.0 : (1.0 + 2.55 * Math.pow(underExpand, 1.05));
    const lenMult = (isDivert || isCruise) ? 1.0 : (1.0 + 0.55 * underExpand);
    s.nozzleR = radius * scale;
    s.plumeLen = baseLen * lenMult * scale;
    s.halfW = Math.max(isDivert ? 0.34 : 0.72, radius * (isDivert ? 2.15 : 2.45) * flareMult * scale);
    s.halfL = Math.max(1.1, baseLen * 0.5 * lenMult * scale);
    // Anchor nozzle at d ~= 0.02 so throat sits cleanly inside the recessed nozzle exit.
    s.center.copy(s.origin).addScaledVector(s.axis, -s.halfL * 0.96);

    s.altitude = alt;
    s.pressureRatio = pressureRatio;
    s.underExpand = underExpand;
    s.mach = Number.isFinite(params.mach) ? params.mach : 2.2;
    s.throttle = throttle;
    s.time = Number.isFinite(params.time) ? params.time : 0.0;
    s.mode = mode;
    s.seed = Number.isFinite(params.seed) ? params.seed : (slotIdx * 1.6180339 + 0.37);

    // Aerodynamic slipstream / centrifugal wake curvature projected into plume cross-section plane.
    // params.bend is a dimensionless world-space lateral deflection vector (fraction of plumeLen at tail tip).
    if (params.bend) {
      readVec3(params.bend, _tmpVec, 0, 0, 0);
      const tipScale = s.plumeLen / Math.max(s.halfW, 0.25);
      const rawBx = _tmpVec.dot(s.right) * tipScale;
      const rawBy = _tmpVec.dot(s.up) * tipScale;
      const rawBLen = Math.hypot(rawBx, rawBy);
      const maxBendLocal = 0.44 - 0.18 * underExpand;
      const bScale = rawBLen > maxBendLocal ? (maxBendLocal / rawBLen) : 1.0;
      s.bendLocal.set(rawBx * bScale, rawBy * bScale);

      const wx = _tmpVec.dot(s.right) * s.plumeLen;
      const wy = _tmpVec.dot(s.up) * s.plumeLen;
      const wLen = Math.hypot(wx, wy);
      const maxWorldBend = Math.min(s.plumeLen * 0.24, Math.max(s.halfW * 0.85, s.nozzleR * 3.2));
      const wScale = wLen > maxWorldBend ? (maxWorldBend / wLen) : 1.0;
      s.bendWorld
        .copy(s.right).multiplyScalar(wx * wScale)
        .addScaledVector(s.up, wy * wScale);
    } else {
      s.bendLocal.set(0, 0);
      s.bendWorld.set(0, 0, 0);
    }

    s.active = true;
  }

  function renderVolPass(renderer, camera, depthTex, volRT) {
    drawOrder.length = 0;
    for (let i = 0; i < maxPlumes; i++) {
      const s = slots[i];
      if (!s.active || s.throttle <= 0.001) continue;
      s.distSq = camera.position.distanceToSquared(s.center);
      drawOrder.push(s);
    }
    if (drawOrder.length === 0) return;

    // Back-to-front depth sort for accurate multi-plume alpha compositing in salvoes.
    drawOrder.sort((a, b) => b.distSq - a.distSq);

    configureCommonRenderUniforms(mat, camera, depthTex, volRT);
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = volRT.scissorTest;
    renderer.autoClear = false;
    renderer.setRenderTarget(volRT);

    for (let i = 0; i < drawOrder.length; i++) {
      const s = drawOrder[i];
      const sc = projectObbToScissor(
        s.center, s.right, s.up, s.axis,
        s.halfW, s.halfW, s.halfL,
        _tmpVP, volRT.width, volRT.height,
        scissorRect
      );
      if (!sc) continue;

      volRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
      volRT.scissorTest = true;

      mat.uniforms.uBoxCenter.value.copy(s.center);
      mat.uniforms.uBoxRight.value.copy(s.right);
      mat.uniforms.uBoxUp.value.copy(s.up);
      mat.uniforms.uBoxAxis.value.copy(s.axis);
      mat.uniforms.uBoxHalfSize.value.set(s.halfW, s.halfW, s.halfL);
      mat.uniforms.uTime.value = s.time;
      mat.uniforms.uThrottle.value = s.throttle;
      mat.uniforms.uMach.value = s.mach;
      mat.uniforms.uPressureRatio.value = s.pressureRatio;
      mat.uniforms.uUnderExpand.value = s.underExpand;
      mat.uniforms.uMode.value = s.mode;
      mat.uniforms.uSeed.value = s.seed;
      mat.uniforms.uBendLocal.value.copy(s.bendLocal);

      renderer.render(volScene, camera);
    }

    volRT.scissorTest = prevScissorTest;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }

  function renderTorchPass(renderer, camera, sceneDepthTex, viewport, timeSec = 0.0) {
    let liveCount = 0;
    let latestTime = timeSec;
    for (let i = 0; i < maxPlumes; i++) {
      const s = slots[i];
      if (!s.active || s.throttle <= 0.005) continue;
      const i4 = liveCount * 4;
      torchOriginRadArr[i4] = s.origin.x;
      torchOriginRadArr[i4 + 1] = s.origin.y;
      torchOriginRadArr[i4 + 2] = s.origin.z;
      torchOriginRadArr[i4 + 3] = s.nozzleR;

      torchAxisLenArr[i4] = s.axis.x;
      torchAxisLenArr[i4 + 1] = s.axis.y;
      torchAxisLenArr[i4 + 2] = s.axis.z;
      torchAxisLenArr[i4 + 3] = s.plumeLen;

      torchParamsArr[i4] = s.throttle;
      torchParamsArr[i4 + 1] = s.mode;
      torchParamsArr[i4 + 2] = s.underExpand;
      torchParamsArr[i4 + 3] = s.seed;

      torchBendArr[i4] = s.bendWorld.x;
      torchBendArr[i4 + 1] = s.bendWorld.y;
      torchBendArr[i4 + 2] = s.bendWorld.z;
      torchBendArr[i4 + 3] = 0.0;
      if (s.time > latestTime) latestTime = s.time;
      liveCount++;
    }
    if (liveCount === 0) return;

    torchGeo.instanceCount = liveCount;
    attrTorchOriginRad.needsUpdate = true;
    attrTorchAxisLen.needsUpdate = true;
    attrTorchParams.needsUpdate = true;
    attrTorchBend.needsUpdate = true;

    camera.updateMatrixWorld();
    camera.getWorldDirection(_tmpCamFwd);
    _torchCamRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    _torchCamUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();

    torchMat.uniforms.uSceneDepthTex.value = sceneDepthTex || getDummyTex1x1();
    torchMat.uniforms.uHasDepth.value = sceneDepthTex ? 1.0 : 0.0;
    if (viewport) {
      torchMat.uniforms.uViewport.value.set(
        Math.max(1, viewport.x ?? viewport.width ?? 1),
        Math.max(1, viewport.y ?? viewport.height ?? 1)
      );
    }
    torchMat.uniforms.uCamNear.value = camera.near;
    torchMat.uniforms.uCamFar.value = camera.far;
    torchMat.uniforms.uCamPos.value.copy(camera.position);
    torchMat.uniforms.uCamRight.value.copy(_torchCamRight);
    torchMat.uniforms.uCamUp.value.copy(_torchCamUp);
    torchMat.uniforms.uCamForward.value.copy(_tmpCamFwd);
    torchMat.uniforms.uTanHalfFov.value = Math.tan((Math.max(10, camera.fov || 45) * Math.PI) / 360);
    torchMat.uniforms.uTime.value = latestTime;

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(torchScene, camera);
    renderer.autoClear = prevAutoClear;
  }

  function getActivePlumeLights() {
    activeLights.length = 0;
    const candidates = [];
    for (let i = 0; i < maxPlumes; i++) {
      const s = slots[i];
      if (!s.active || s.throttle <= 0.05) continue;
      const weight = s.throttle * (s.mode === 2 ? 0.55 : 1.0) * (s.halfL * 0.25 + 1.0);
      candidates.push({ s, weight });
    }
    candidates.sort((a, b) => b.weight - a.weight);
    const count = Math.min(MAX_PLUME_LIGHTS, candidates.length);
    for (let i = 0; i < count; i++) {
      const s = candidates[i].s;
      const L = lightPool[i];
      // Offset light slightly aft of nozzle into the brightest first Mach diamond.
      L.position.copy(s.origin).addScaledVector(s.axis, -Math.min(2.6, s.halfL * 0.22));
      if (s.mode === 1) {
        L.color.setRGB(0.55, 0.92, 1.85);
      } else if (s.mode === 2) {
        L.color.setRGB(1.95, 1.42, 0.68);
      } else if (s.mode === 3) {
        L.color.setRGB(2.05, 0.96, 0.26);
      } else {
        L.color.setRGB(2.25, 1.12, 0.34);
      }
      L.intensity = s.throttle * (s.mode === 2 ? 1.15 : 2.35);
      L.radius = Math.max(22.0, s.halfL * 4.2);
      activeLights.push(L);
    }
    return activeLights;
  }

  function clear() {
    for (let i = 0; i < maxPlumes; i++) {
      slots[i].active = false;
      slots[i].throttle = 0.0;
    }
    torchGeo.instanceCount = 0;
    activeLights.length = 0;
  }

  function warmUp(renderer, camera) {
    mat.uniforms.uThrottle.value = 1.0;
    mat.uniforms.uMach.value = 2.6;
    mat.uniforms.uPressureRatio.value = 0.8;
    mat.uniforms.uUnderExpand.value = 0.25;
    mat.uniforms.uMode.value = 0.0;
    runSingleWarmUpDraw(renderer, camera, volScene, boxMesh, mat);

    // Pre-compile full-res HDR torch PSO at boot (zero mid-flight stall)
    const dummyRT = new THREE.WebGLRenderTarget(8, 8, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    camera.updateMatrixWorld();
    camera.getWorldDirection(_tmpCamFwd);
    const wp = camera.position.clone().addScaledVector(_tmpCamFwd, 120.0);
    torchOriginRadArr[0] = wp.x;
    torchOriginRadArr[1] = wp.y;
    torchOriginRadArr[2] = wp.z;
    torchOriginRadArr[3] = 0.6;
    torchAxisLenArr[0] = 0;
    torchAxisLenArr[1] = 1;
    torchAxisLenArr[2] = 0;
    torchAxisLenArr[3] = 12.0;
    torchParamsArr[0] = 1.0;
    torchParamsArr[1] = 0.0;
    torchParamsArr[2] = 0.0;
    torchParamsArr[3] = 1.0;
    torchBendArr[0] = 0.0;
    torchBendArr[1] = 0.0;
    torchBendArr[2] = 0.0;
    torchBendArr[3] = 0.0;
    attrTorchOriginRad.needsUpdate = true;
    attrTorchAxisLen.needsUpdate = true;
    attrTorchParams.needsUpdate = true;
    attrTorchBend.needsUpdate = true;
    torchGeo.instanceCount = 1;
    torchMat.uniforms.uHasDepth.value = 0.0;
    torchMat.uniforms.uSceneDepthTex.value = getDummyTex1x1();
    torchMat.uniforms.uViewport.value.set(8, 8);
    torchMat.uniforms.uCamPos.value.copy(camera.position);
    torchMat.uniforms.uCamForward.value.copy(_tmpCamFwd);
    renderer.autoClear = false;
    renderer.setRenderTarget(dummyRT);
    renderer.render(torchScene, camera);
    torchGeo.instanceCount = 0;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    dummyRT.dispose();
  }

  function dispose() {
    boxGeo.dispose();
    mat.dispose();
    torchBaseQuad.dispose();
    torchGeo.dispose();
    torchMat.dispose();
  }

  function getActiveSlots() {
    const out = [];
    for (let i = 0; i < maxPlumes; i++) {
      const s = slots[i];
      if (!s.active || s.throttle <= 0.005) continue;
      out.push({
        slotIdx: i,
        origin: { x: s.origin.x, y: s.origin.y, z: s.origin.z },
        axis: { x: s.axis.x, y: s.axis.y, z: s.axis.z },
        nozzleR: s.nozzleR,
        plumeLen: s.plumeLen,
        halfW: s.halfW,
        halfL: s.halfL,
        bendLocal: { x: s.bendLocal.x, y: s.bendLocal.y },
        bendWorld: { x: s.bendWorld.x, y: s.bendWorld.y, z: s.bendWorld.z },
        mode: s.mode,
        underExpand: s.underExpand,
        throttle: s.throttle,
      });
    }
    return out;
  }

  return {
    updateSlot,
    updatePlume: updateSlot,
    renderVolPass,
    renderTorchPass,
    getActivePlumeLights,
    getActiveSlots,
    clear,
    warmUp,
    dispose,
  };
}

// ============================================================================
// Factory 2: Pooled Hypersonic Detached Bow-Shock Reentry Plasma Sheaths
// ============================================================================
export function createReentryPlasmaPool(noise3D, blueNoiseTex, maxSheaths = 8) {
  const n3d = noise3D || getFallbackNoise3D();
  const bn = blueNoiseTex || buildBlueNoise64Texture();
  const boxGeo = createUnitVolumeBoxGeometry();
  const mat = createVolumePassMaterial(REENTRY_PLASMA_FS, {
    uTime: { value: 0.0 },
    uHeat: { value: 0.0 },
    uMach: { value: 6.0 },
    uSeed: { value: 0.0 },
  });
  mat.uniforms.uNoiseTex.value = n3d;
  mat.uniforms.uBlueNoiseTex.value = bn;

  const volScene = new THREE.Scene();
  const boxMesh = new THREE.Mesh(boxGeo, mat);
  boxMesh.frustumCulled = false;
  volScene.add(boxMesh);

  // Full-resolution HDR far-field reentry meteor glow (Pass 3c -> hdrRT, 1 instanced draw call)
  const glowBaseQuad = new THREE.PlaneGeometry(2, 2);
  const glowGeo = new THREE.InstancedBufferGeometry();
  glowGeo.index = glowBaseQuad.index;
  glowGeo.attributes.position = glowBaseQuad.attributes.position;

  const glowNoseRadArr = new Float32Array(maxSheaths * 4);
  const glowAxisLenArr = new Float32Array(maxSheaths * 4);
  const glowHeatMachArr = new Float32Array(maxSheaths * 4);

  const attrGlowNoseRad = new THREE.InstancedBufferAttribute(glowNoseRadArr, 4);
  const attrGlowAxisLen = new THREE.InstancedBufferAttribute(glowAxisLenArr, 4);
  const attrGlowHeatMach = new THREE.InstancedBufferAttribute(glowHeatMachArr, 4);
  attrGlowNoseRad.setUsage(THREE.DynamicDrawUsage);
  attrGlowAxisLen.setUsage(THREE.DynamicDrawUsage);
  attrGlowHeatMach.setUsage(THREE.DynamicDrawUsage);

  glowGeo.setAttribute('aNoseRad', attrGlowNoseRad);
  glowGeo.setAttribute('aAxisLen', attrGlowAxisLen);
  glowGeo.setAttribute('aHeatMach', attrGlowHeatMach);
  glowGeo.instanceCount = 0;

  const glowMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: REENTRY_GLOW_VS,
    fragmentShader: REENTRY_GLOW_FS,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSceneDepthTex: { value: getDummyTex1x1() },
      uHasDepth: { value: 0.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uTanHalfFov: { value: Math.tan((45 * Math.PI) / 360) },
      uTime: { value: 0.0 },
    },
  });

  const glowScene = new THREE.Scene();
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.frustumCulled = false;
  glowScene.add(glowMesh);
  const _glowCamRight = new THREE.Vector3();

  const slots = Array.from({ length: maxSheaths }, (_, idx) => ({
    active: false,
    nosePos: new THREE.Vector3(),
    axis: new THREE.Vector3(0, -1, 0),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0, 1),
    center: new THREE.Vector3(),
    bodyR: 1.0,
    sheathLen: 20.0,
    halfW: 3.0,
    halfL: 12.0,
    heat: 0.0,
    mach: 0.0,
    time: 0.0,
    seed: idx * 2.1731 + 0.51,
    distSq: 0.0,
  }));

  const shimmerPool = Array.from({ length: maxSheaths }, () => ({
    center: new THREE.Vector3(),
    axis: new THREE.Vector3(0, -1, 0),
    radius: 4.0,
    length: 18.0,
    strength: 0.0,
  }));
  const activeShimmers = [];
  const drawOrder = [];
  const scissorRect = { x: 0, y: 0, w: 0, h: 0 };

  function updateSlot(slotIdx, params) {
    if (slotIdx < 0 || slotIdx >= maxSheaths) return;
    const s = slots[slotIdx];
    const heat = params && Number.isFinite(params.heat) ? params.heat : 0.0;
    const mach = params && Number.isFinite(params.mach) ? params.mach : 0.0;
    if (!params || params.active === false || heat <= 0.05 || mach < 2.8) {
      s.active = false;
      s.heat = 0.0;
      return;
    }

    const scale = Math.max(0.1, Number.isFinite(params.scale) ? params.scale : 1.0);
    const bodyR = Math.max(0.25, Number.isFinite(params.bodyRadius ?? params.radius)
      ? (params.bodyRadius ?? params.radius)
      : 0.72);
    const length = Math.max(10.0, Number.isFinite(params.length) ? params.length : bodyR * 26.0);

    readVec3(params.nosePos || params.origin, s.nosePos, 0, 0, 0);
    readVec3(params.forward || params.axis, s.axis, 0, -1, 0);
    buildOrthonormalBasis(s.axis, s.right, s.up);

    // Position box so the detached stagnation bow shock visibly leads the nose tip by 0.35..1.15 m.
    const machT = Math.min(1.0, Math.max(0.0, (mach - 3.0) / 8.0));
    const standoffNorm = 0.145 + (0.088 - 0.145) * machT;
    const standoffWorld = Math.max(0.35, bodyR * (1.05 - 0.35 * machT) * scale);

    s.bodyR = bodyR * scale;
    s.sheathLen = length * scale;
    s.halfW = Math.max(1.8, bodyR * 4.5 * scale);
    s.halfL = Math.max(5.5, length * 0.5 * scale);
    // At d = standoffNorm + 0.025 (stagnation cap), zLocal = 1 - 2*d; place cap standoffWorld ahead of nosePos.
    const capZWorldFromCenter = (1.0 - 2.0 * (standoffNorm + 0.025)) * s.halfL;
    s.center.copy(s.nosePos).addScaledVector(s.axis, standoffWorld - capZWorldFromCenter);

    s.heat = Math.min(1.0, Math.max(0.0, heat));
    s.mach = mach;
    s.time = Number.isFinite(params.time) ? params.time : 0.0;
    s.seed = Number.isFinite(params.seed) ? params.seed : (slotIdx * 2.1731 + 0.51);
    s.active = true;
  }

  function renderVolPass(renderer, camera, depthTex, volRT) {
    drawOrder.length = 0;
    for (let i = 0; i < maxSheaths; i++) {
      const s = slots[i];
      if (!s.active || s.heat <= 0.05 || s.mach < 2.8) continue;
      s.distSq = camera.position.distanceToSquared(s.center);
      drawOrder.push(s);
    }
    if (drawOrder.length === 0) return;

    drawOrder.sort((a, b) => b.distSq - a.distSq);

    configureCommonRenderUniforms(mat, camera, depthTex, volRT);
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = volRT.scissorTest;
    renderer.autoClear = false;
    renderer.setRenderTarget(volRT);

    for (let i = 0; i < drawOrder.length; i++) {
      const s = drawOrder[i];
      const sc = projectObbToScissor(
        s.center, s.right, s.up, s.axis,
        s.halfW, s.halfW, s.halfL,
        _tmpVP, volRT.width, volRT.height,
        scissorRect
      );
      if (!sc) continue;

      volRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
      volRT.scissorTest = true;

      mat.uniforms.uBoxCenter.value.copy(s.center);
      mat.uniforms.uBoxRight.value.copy(s.right);
      mat.uniforms.uBoxUp.value.copy(s.up);
      mat.uniforms.uBoxAxis.value.copy(s.axis);
      mat.uniforms.uBoxHalfSize.value.set(s.halfW, s.halfW, s.halfL);
      mat.uniforms.uTime.value = s.time;
      mat.uniforms.uHeat.value = s.heat;
      mat.uniforms.uMach.value = s.mach;
      mat.uniforms.uSeed.value = s.seed;

      renderer.render(volScene, camera);
    }

    volRT.scissorTest = prevScissorTest;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }

  function getHeatShimmerProxies() {
    activeShimmers.length = 0;
    let outIdx = 0;
    for (let i = 0; i < maxSheaths; i++) {
      const s = slots[i];
      if (!s.active || s.heat <= 0.12 || s.mach < 2.8) continue;
      const proxy = shimmerPool[outIdx++];
      // Wake shimmer trails behind the bow-shock shoulder.
      proxy.center.copy(s.center).addScaledVector(s.axis, -s.halfL * 0.45);
      proxy.axis.copy(s.axis);
      proxy.radius = s.halfW * 1.15;
      proxy.length = s.halfL * 2.2;
      const machGain = Math.min(1.0, Math.max(0.0, (s.mach - 2.8) / 2.2));
      proxy.strength = 0.008 * s.heat * machGain;
      activeShimmers.push(proxy);
    }
    return activeShimmers;
  }

  function renderGlowPass(renderer, camera, sceneDepthTex, viewport, timeSec = 0.0) {
    let liveCount = 0;
    let latestTime = timeSec;
    for (let i = 0; i < maxSheaths; i++) {
      const s = slots[i];
      if (!s.active || s.heat <= 0.08 || s.mach < 2.8) continue;
      const i4 = liveCount * 4;
      glowNoseRadArr[i4] = s.nosePos.x;
      glowNoseRadArr[i4 + 1] = s.nosePos.y;
      glowNoseRadArr[i4 + 2] = s.nosePos.z;
      glowNoseRadArr[i4 + 3] = s.bodyR;

      glowAxisLenArr[i4] = s.axis.x;
      glowAxisLenArr[i4 + 1] = s.axis.y;
      glowAxisLenArr[i4 + 2] = s.axis.z;
      glowAxisLenArr[i4 + 3] = s.sheathLen;

      glowHeatMachArr[i4] = s.heat;
      glowHeatMachArr[i4 + 1] = s.mach;
      glowHeatMachArr[i4 + 2] = s.seed;
      glowHeatMachArr[i4 + 3] = 0.0;
      if (s.time > latestTime) latestTime = s.time;
      liveCount++;
    }
    if (liveCount === 0) return;

    glowGeo.instanceCount = liveCount;
    attrGlowNoseRad.needsUpdate = true;
    attrGlowAxisLen.needsUpdate = true;
    attrGlowHeatMach.needsUpdate = true;

    camera.updateMatrixWorld();
    camera.getWorldDirection(_tmpCamFwd);
    _glowCamRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();

    glowMat.uniforms.uSceneDepthTex.value = sceneDepthTex || getDummyTex1x1();
    glowMat.uniforms.uHasDepth.value = sceneDepthTex ? 1.0 : 0.0;
    if (viewport) {
      glowMat.uniforms.uViewport.value.set(
        Math.max(1, viewport.x ?? viewport.width ?? 1),
        Math.max(1, viewport.y ?? viewport.height ?? 1)
      );
    }
    glowMat.uniforms.uCamNear.value = camera.near;
    glowMat.uniforms.uCamFar.value = camera.far;
    glowMat.uniforms.uCamPos.value.copy(camera.position);
    glowMat.uniforms.uCamRight.value.copy(_glowCamRight);
    glowMat.uniforms.uCamForward.value.copy(_tmpCamFwd);
    glowMat.uniforms.uTanHalfFov.value = Math.tan((Math.max(10, camera.fov || 45) * Math.PI) / 360);
    glowMat.uniforms.uTime.value = latestTime;

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(glowScene, camera);
    renderer.autoClear = prevAutoClear;
  }

  function clear() {
    for (let i = 0; i < maxSheaths; i++) {
      slots[i].active = false;
      slots[i].heat = 0.0;
    }
    glowGeo.instanceCount = 0;
    activeShimmers.length = 0;
  }

  function warmUp(renderer, camera) {
    mat.uniforms.uHeat.value = 0.85;
    mat.uniforms.uMach.value = 7.5;
    runSingleWarmUpDraw(renderer, camera, volScene, boxMesh, mat);

    const dummyRT = new THREE.WebGLRenderTarget(8, 8, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    camera.updateMatrixWorld();
    camera.getWorldDirection(_tmpCamFwd);
    const wp = camera.position.clone().addScaledVector(_tmpCamFwd, 360.0);
    glowNoseRadArr[0] = wp.x;
    glowNoseRadArr[1] = wp.y;
    glowNoseRadArr[2] = wp.z;
    glowNoseRadArr[3] = 1.2;
    glowAxisLenArr[0] = 0;
    glowAxisLenArr[1] = -1;
    glowAxisLenArr[2] = 0;
    glowAxisLenArr[3] = 24.0;
    glowHeatMachArr[0] = 0.9;
    glowHeatMachArr[1] = 7.5;
    glowHeatMachArr[2] = 1.0;
    glowHeatMachArr[3] = 0.0;
    attrGlowNoseRad.needsUpdate = true;
    attrGlowAxisLen.needsUpdate = true;
    attrGlowHeatMach.needsUpdate = true;
    glowGeo.instanceCount = 1;
    glowMat.uniforms.uHasDepth.value = 0.0;
    glowMat.uniforms.uSceneDepthTex.value = getDummyTex1x1();
    glowMat.uniforms.uViewport.value.set(8, 8);
    glowMat.uniforms.uCamPos.value.copy(camera.position);
    glowMat.uniforms.uCamForward.value.copy(_tmpCamFwd);
    renderer.autoClear = false;
    renderer.setRenderTarget(dummyRT);
    renderer.render(glowScene, camera);
    glowGeo.instanceCount = 0;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    dummyRT.dispose();
  }

  function dispose() {
    boxGeo.dispose();
    mat.dispose();
    glowBaseQuad.dispose();
    glowGeo.dispose();
    glowMat.dispose();
  }

  return {
    updateSlot,
    updatePlasma: updateSlot,
    renderVolPass,
    renderGlowPass,
    getHeatShimmerProxies,
    clear,
    warmUp,
    dispose,
  };
}

// ============================================================================
// Factory 3: Pooled Raymarched Transonic Prandtl-Glauert Mach Vapor Cones
// ============================================================================
export function createMachConePool(noise3D, blueNoiseTex, maxCones = 12) {
  const n3d = noise3D || getFallbackNoise3D();
  const bn = blueNoiseTex || buildBlueNoise64Texture();
  const boxGeo = createUnitVolumeBoxGeometry();
  const mat = createVolumePassMaterial(MACH_CONE_VOLUME_FS, {
    uTime: { value: 0.0 },
    uMach: { value: 1.02 },
    uOpacity: { value: 0.0 },
    uSeed: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.46, 0.22, -0.86).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.91, 0.78) },
    uAmbientSky: { value: new THREE.Color(0.24, 0.30, 0.40) },
  });
  mat.uniforms.uNoiseTex.value = n3d;
  mat.uniforms.uBlueNoiseTex.value = bn;

  const volScene = new THREE.Scene();
  const boxMesh = new THREE.Mesh(boxGeo, mat);
  boxMesh.frustumCulled = false;
  volScene.add(boxMesh);

  const slots = Array.from({ length: maxCones }, (_, idx) => ({
    active: false,
    center: new THREE.Vector3(),
    axis: new THREE.Vector3(0, 1, 0),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0, 1),
    halfW: 3.5,
    halfL: 4.5,
    mach: 1.0,
    opacity: 0.0,
    time: 0.0,
    seed: idx * 3.14159 + 0.19,
    sunDir: new THREE.Vector3(0.46, 0.22, -0.86).normalize(),
    sunColor: new THREE.Color(1.0, 0.91, 0.78),
    ambientSky: new THREE.Color(0.24, 0.30, 0.40),
    distSq: 0.0,
  }));

  const drawOrder = [];
  const scissorRect = { x: 0, y: 0, w: 0, h: 0 };

  function updateSlot(slotIdx, params) {
    if (slotIdx < 0 || slotIdx >= maxCones) return;
    const s = slots[slotIdx];
    if (!params || params.active === false) {
      s.active = false;
      s.opacity = 0.0;
      return;
    }

    const mach = Number.isFinite(params.mach) ? params.mach : 0.0;
    const airDensity = Number.isFinite(params.airDensity)
      ? params.airDensity
      : Math.exp(-Math.max(0.0, params.altitude ?? 0.0) / 8500.0);

    if (mach < 0.88 || mach > 1.38 || airDensity < 0.18) {
      s.active = false;
      s.opacity = 0.0;
      return;
    }

    const onset = Math.min(1.0, Math.max(0.0, (mach - 0.88) / 0.08));
    const dissolve = Math.min(1.0, Math.max(0.0, (1.38 - mach) / 0.14));
    const sOn = onset * onset * (3.0 - 2.0 * onset);
    const sDis = dissolve * dissolve * (3.0 - 2.0 * dissolve);
    const peak = Math.exp(-Math.pow((mach - 1.02) / 0.14, 2));
    const vis = peak * sOn * sDis * airDensity * (params.strength ?? 1.0);
    if (vis <= 0.025) {
      s.active = false;
      s.opacity = 0.0;
      return;
    }

    const scale = Math.max(0.1, Number.isFinite(params.scale) ? params.scale : 1.0);
    const radius = Math.max(1.2, Number.isFinite(params.radius) ? params.radius : 3.6);
    const length = Math.max(2.4, Number.isFinite(params.length) ? params.length : radius * 2.2);

    readVec3(params.origin, s.center, 0, 0, 0);
    readVec3(params.forward || params.axis, s.axis, 0, 1, 0);
    buildOrthonormalBasis(s.axis, s.right, s.up);

    s.halfW = radius * scale;
    s.halfL = length * 0.5 * scale;
    s.mach = mach;
    s.opacity = Math.min(0.92, vis * 0.95);
    s.time = Number.isFinite(params.time) ? params.time : 0.0;
    s.seed = Number.isFinite(params.seed) ? params.seed : (slotIdx * 3.14159 + 0.19);

    if (params.sunDir) readVec3(params.sunDir, s.sunDir, 0.46, 0.22, -0.86).normalize();
    if (params.sunColor) s.sunColor.copy(params.sunColor);
    if (params.ambientSky) s.ambientSky.copy(params.ambientSky);
    s.active = true;
  }

  function renderVolPass(renderer, camera, depthTex, volRT) {
    drawOrder.length = 0;
    for (let i = 0; i < maxCones; i++) {
      const s = slots[i];
      if (!s.active || s.opacity <= 0.025) continue;
      s.distSq = camera.position.distanceToSquared(s.center);
      drawOrder.push(s);
    }
    if (drawOrder.length === 0) return;

    drawOrder.sort((a, b) => b.distSq - a.distSq);

    configureCommonRenderUniforms(mat, camera, depthTex, volRT);
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = volRT.scissorTest;
    renderer.autoClear = false;
    renderer.setRenderTarget(volRT);

    for (let i = 0; i < drawOrder.length; i++) {
      const s = drawOrder[i];
      const sc = projectObbToScissor(
        s.center, s.right, s.up, s.axis,
        s.halfW, s.halfW, s.halfL,
        _tmpVP, volRT.width, volRT.height,
        scissorRect
      );
      if (!sc) continue;

      volRT.scissor.set(sc.x, sc.y, sc.w, sc.h);
      volRT.scissorTest = true;

      mat.uniforms.uBoxCenter.value.copy(s.center);
      mat.uniforms.uBoxRight.value.copy(s.right);
      mat.uniforms.uBoxUp.value.copy(s.up);
      mat.uniforms.uBoxAxis.value.copy(s.axis);
      mat.uniforms.uBoxHalfSize.value.set(s.halfW, s.halfW, s.halfL);
      mat.uniforms.uTime.value = s.time;
      mat.uniforms.uMach.value = s.mach;
      mat.uniforms.uOpacity.value = s.opacity;
      mat.uniforms.uSeed.value = s.seed;
      mat.uniforms.uSunDir.value.copy(s.sunDir);
      mat.uniforms.uSunColor.value.copy(s.sunColor);
      mat.uniforms.uAmbientSky.value.copy(s.ambientSky);

      renderer.render(volScene, camera);
    }

    volRT.scissorTest = prevScissorTest;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }

  function clear() {
    for (let i = 0; i < maxCones; i++) {
      slots[i].active = false;
      slots[i].opacity = 0.0;
    }
  }

  function warmUp(renderer, camera) {
    mat.uniforms.uMach.value = 1.02;
    mat.uniforms.uOpacity.value = 0.6;
    runSingleWarmUpDraw(renderer, camera, volScene, boxMesh, mat);
  }

  function dispose() {
    boxGeo.dispose();
    mat.dispose();
  }

  return {
    updateSlot,
    updateCone: updateSlot,
    renderVolPass,
    clear,
    warmUp,
    dispose,
  };
}
