// Photometric Wind-Sheared Cylindrical Contrails & Spatial-Confined Event Smoke System
//   1. createContrailSystem(noise3D, maxTrails = 14)
//      - Photometrically calibrated linear HDR smoke (strictly <= 0.35 linear > 40 m aft — ZERO fluorescent neon-peach!)
//      - Reconstructed 3D cylindrical normals + 64^3 3D curl billow -> crisp sunlit top / shadowed slate underside
//      - Henyey-Greenstein solar forward scattering (g=0.68..0.78) + distance-limited nozzle firelight (0 beyond 32 m)
//      - Real altitude-sheared wind drift + turbulent late breakup + soft scene-depth edges
//      - updateOrientationOnly(camera) keeps ribbons full cylindrical volume when paused & orbited 90 deg!
//   2. createEventPuffPool(noise3D, maxPuffs = 64)
//      - 1-draw-call GPU-instanced volumetric puffs with hard spatial floor confinement:
//        * spawnVlsDeckSteam(pos, deckY = 8.4): strictly confined y >= 8.4 m rolling across foredeck (ZERO keel bleed!)
//        * spawnCanisterBackblast(pos, dir, padY = 0.0): deflects radially across concrete apron (ZERO underground clip!)
//        * spawnStagingPuff(pos, vel): Oreshnik Stage-1 pyrotechnic separation ring
//        * spawnAcmWisp(pos, dir): crisp discrete PAC-3 terminal ACM lateral divert wisps
//
// Zero unseeded Math.random(); zero runtime shader compilation stalls via warmUp(renderer, camera).

import * as THREE from 'three';

// ============================================================================
// Deterministic Seeded PRNG & Fallback 3D Noise
// ============================================================================
function createRng(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(a, b = 0, c = 0) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0);
}

let dummyDepth1x1 = null;
function getDummyDepth1x1() {
  if (dummyDepth1x1) return dummyDepth1x1;
  dummyDepth1x1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  dummyDepth1x1.needsUpdate = true;
  return dummyDepth1x1;
}

let fallbackNoise3D = null;
function getFallbackNoise3D() {
  if (fallbackNoise3D) return fallbackNoise3D;
  const S = 32;
  const data = new Uint8Array(S * S * S * 4);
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
    const p = (v) => ((v % freq) + freq) % freq;
    const h = (px, py, pz) => (hashSeed(px + seed * 31, py + seed * 17, pz + seed * 13) / 4294967296);
    const c000 = h(p(ix), p(iy), p(iz));
    const c100 = h(p(ix + 1), p(iy), p(iz));
    const c010 = h(p(ix), p(iy + 1), p(iz));
    const c110 = h(p(ix + 1), p(iy + 1), p(iz));
    const c001 = h(p(ix), p(iy), p(iz + 1));
    const c101 = h(p(ix + 1), p(iy), p(iz + 1));
    const c011 = h(p(ix), p(iy + 1), p(iz + 1));
    const c111 = h(p(ix + 1), p(iy + 1), p(iz + 1));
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
        const v0 = samplePeriodic(x, y, z, 4, 3);
        const v1 = samplePeriodic(x, y, z, 8, 9);
        const v2 = samplePeriodic(x, y, z, 16, 19);
        const billow = Math.min(1, Math.max(0, 1.0 - Math.abs(v0 * 2 - 1) * 0.72 + v1 * 0.28));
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

function defaultSampleWindXZ(alt) {
  const h = Math.max(0, Number.isFinite(alt) ? alt : 0);
  const t = Math.min(1, Math.max(0, (h - 200) / 4300));
  const shear = 1.0 + 1.8 * (t * t * (3 - 2 * t));
  return [5.8 * shear, 3.6 * shear];
}

function readWindXZ(windFn, alt, out) {
  const w = typeof windFn === 'function' ? windFn(alt) : defaultSampleWindXZ(alt);
  if (Array.isArray(w)) {
    out[0] = Number.isFinite(w[0]) ? w[0] : 5.8;
    out[1] = Number.isFinite(w[1]) ? w[1] : 3.6;
  } else if (w && typeof w === 'object') {
    out[0] = Number.isFinite(w.x) ? w.x : 5.8;
    out[1] = Number.isFinite(w.z) ? w.z : (Number.isFinite(w.y) ? w.y : 3.6);
  } else {
    out[0] = 5.8;
    out[1] = 3.6;
  }
}

// ============================================================================
// Shared GLSL 300 es Photometric Smoke & Depth Helpers
// ============================================================================
const SMOKE_COMMON_GLSL = /* glsl */ `
const float MAX_SMOKE_DEPTH_M = 60000.0;

float sq(float x) {
  return x * x;
}

vec3 safeNormalize(vec3 v, vec3 fallback) {
  float ls = dot(v, v);
  return ls > 1e-10 ? v * inversesqrt(ls) : fallback;
}

float linearizeHwDepth(float d, float nearZ, float farZ) {
  float zNdc = d * 2.0 - 1.0;
  float denom = max(farZ + nearZ - zNdc * (farZ - nearZ), 1e-4);
  return min((2.0 * nearZ * farZ) / denom, MAX_SMOKE_DEPTH_M);
}

float sampleSoftDepthFade(
  sampler2D depthTex,
  float hasDepth,
  vec2 viewport,
  float nearZ,
  float farZ,
  float fragLinZ,
  float softRangeM
) {
  if (hasDepth < 0.5) return 1.0;
  vec2 uv = gl_FragCoord.xy / max(viewport, vec2(1.0));
  float hwD = texture(depthTex, uv).r;
  if (hwD >= 0.99999) return 1.0;
  float sceneLinZ = linearizeHwDepth(hwD, nearZ, farZ);
  return clamp((sceneLinZ - fragLinZ) / max(softRangeM, 0.45), 0.0, 1.0);
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.05);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}
`;

// ============================================================================
// 1. Photometric Volumetric Contrail Ribbon Shaders (GLSL 300 es)
// ============================================================================
export const CONTRAIL_VOL_VS = /* glsl */ `
in vec3 aSideDir;
in float aSide;
in float aAgeNorm;
in float aAgeSec;
in float aDistAft;
in float aArcLen;
in float aHalfWidth;
in float aAlt;
in float aSeed;
in float aDensity;
in float aStyle;
in float aFloorY;

out vec3 vWorldPos;
out vec3 vSideDir;
out float vSide;
out float vAgeNorm;
out float vAgeSec;
out float vDistAft;
out float vArcLen;
out float vHalfWidth;
out float vAlt;
out float vSeed;
out float vDensity;
out float vStyle;
out float vFloorY;
out float vViewZ;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec4 vp = viewMatrix * wp;
  vWorldPos = wp.xyz;
  vSideDir = aSideDir;
  vSide = aSide;
  vAgeNorm = aAgeNorm;
  vAgeSec = aAgeSec;
  vDistAft = aDistAft;
  vArcLen = aArcLen;
  vHalfWidth = aHalfWidth;
  vAlt = aAlt;
  vSeed = aSeed;
  vDensity = aDensity;
  vStyle = aStyle;
  vFloorY = aFloorY;
  vViewZ = max(-vp.z, 0.1);
  gl_Position = projectionMatrix * vp;
}
`;

export const CONTRAIL_VOL_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec3 vWorldPos;
in vec3 vSideDir;
in float vSide;
in float vAgeNorm;
in float vAgeSec;
in float vDistAft;
in float vArcLen;
in float vHalfWidth;
in float vAlt;
in float vSeed;
in float vDensity;
in float vStyle;
in float vFloorY;
in float vViewZ;

out vec4 fragColor;

uniform sampler3D uNoiseTex;
uniform sampler2D uSceneDepthTex;
uniform float uHasDepth;
uniform vec2 uViewport;
uniform float uCamNear;
uniform float uCamFar;

uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform int uPlumeCount;
uniform vec4 uPlumePos[6];
uniform vec4 uPlumeCol[6];

${SMOKE_COMMON_GLSL}

void main() {
  if (vAgeNorm >= 0.995 || vDensity <= 0.001 || vHalfWidth <= 0.01) discard;

  // Hard physical spatial floor confinement (y >= 8.4 m VLS deck, y >= 6.2 m M903 pad).
  float floorMask = 1.0;
  if (vFloorY > 1.0) {
    if (vWorldPos.y < vFloorY) discard;
    floorMask = smoothstep(vFloorY, vFloorY + max(0.35, vHalfWidth * 0.25), vWorldPos.y);
  }

  float s = clamp(vSide, -1.0, 1.0);
  if (abs(s) >= 0.998) discard;

  vec3 viewDir = safeNormalize(uCamPos - vWorldPos, vec3(0.0, 0.0, 1.0));
  vec3 sideVec = safeNormalize(vSideDir, vec3(1.0, 0.0, 0.0));

  // Dual-band fixed-scale isotropic 3D Worley+FBM cauliflower billows (ZERO UV-shear comb striping!).
  // Fixed world-space frequency scales eliminate d(1/vHalfWidth)/dx shearing at any range (0..10 km),
  // while blending smoothly from 5.5 m turbulent puffs near nozzle to 28 m cumulus billows on mature trails!
  float maturity = smoothstep(0.0, 2.4, vAgeSec);
  float widthMix = smoothstep(1.4, 7.0, vHalfWidth);

  vec3 pFine = vWorldPos * 0.044 + vec3(vSeed * 0.13, -uTime * 0.012, vSeed * 0.19);
  vec4 nFine = texture(uNoiseTex, pFine);
  vec3 pMid = vWorldPos * 0.0175 + (nFine.rgb - 0.5) * 0.058 + vec3(0.27, -uTime * 0.008, 0.43);
  vec4 nMid = texture(uNoiseTex, pMid);
  vec4 nWide = nMid;
  if (widthMix > 0.02) {
    vec3 pWide = vWorldPos * 0.0076 + (nMid.rgb - 0.5) * 0.046 + vec3(0.61, -uTime * 0.004, 0.17);
    nWide = texture(uNoiseTex, pWide);
  }

  // High-contrast 3D Worley cauliflower billows (.g) + smooth FBM (.r/.b) for puffy rounded cloud silhouettes.
  float worleyMacro = mix(nFine.g * 0.58 + nMid.g * 0.42, nMid.g * 0.54 + nWide.g * 0.46, widthMix);
  float fbmSoft = mix(nFine.r * 0.55 + nMid.b * 0.45, nMid.r * 0.56 + nWide.r * 0.44, widthMix);
  float macroPuff = clamp((worleyMacro - 0.46) * 2.75 + 0.5, 0.0, 1.0);
  float detailTurb = clamp((fbmSoft - 0.47) * 2.15 + 0.5, 0.0, 1.0);
  float billow = clamp(macroPuff * 0.72 + detailTurb * 0.28, 0.0, 1.0);

  // Expressive lateral puff meander & sculpted billowing cauliflower edges (ZERO straight PVC hose!).
  float meanderSample = mix(nFine.r, nMid.r, widthMix);
  float puffShift = (meanderSample - 0.5) * mix(0.28, 0.84, maturity);
  float sTube = s * 1.85 + puffShift;
  float rTube = abs(sTube);
  float edgeLobe = (macroPuff - 0.45) * mix(0.64, 1.28, maturity) + (detailTurb - 0.5) * 0.34;
  float erodedR = rTube - edgeLobe;

  float bodyMask = 1.0 - smoothstep(0.14, 1.08, erodedR);
  float quadGuard = 1.0 - smoothstep(0.72, 0.995, abs(s));
  float sCyl = clamp(sTube / 1.18, -1.0, 1.0);
  float zTube = sqrt(max(1.0 - sCyl * sCyl, 0.0));
  if (bodyMask * quadGuard <= 0.001) discard;

  // Reconstructed 3D cylindrical + cauliflower puff normal (keeps full 3D volume on paused 90-deg orbit!).
  vec3 cylNormal = safeNormalize(sideVec * sCyl + viewDir * (zTube + 0.16), viewDir);
  vec3 nPerturb = mix(nFine.rgb, nMid.rgb, widthMix) * 2.0 - 1.0;
  vec3 nPerturb2 = mix(nMid.rgb, nWide.rgb, widthMix) * 2.0 - 1.0;
  vec3 shadeN = safeNormalize(cylNormal + (nPerturb * 0.62 + nPerturb2 * 0.42) * (0.68 + 0.38 * maturity), cylNormal);

  // Smooth transition from low-alt propellant smoke to sunlit ice-crystal contrail above 4.2 km.
  float iceMix = clamp(smoothstep(4200.0, 6200.0, vAlt) + step(2.5, vStyle), 0.0, 1.0);
  bool isColdSteam = vStyle > 1.5 && vStyle < 2.5;
  bool isCruise = vStyle > 0.5 && vStyle < 1.5;

  // Solar directional cloud shading: crisp sunlit upper crests vs cool atmospheric slate undersides.
  vec3 sunDir = safeNormalize(uSunDir, vec3(0.46, 0.22, -0.86));
  float ndl = dot(shadeN, sunDir);
  float topSun = smoothstep(-0.36, 0.78, ndl);
  float upHem = shadeN.y * 0.5 + 0.5;
  float cosViewSun = dot(-viewDir, sunDir);
  float gPhase = mix(0.66, 0.78, iceMix);
  float hgFwd = clamp(hgPhase(cosViewSun, gPhase) * 0.44, 0.0, 0.34);

  // Internal puff self-shadowing & sunlit cauliflower crest lift (high 3D cloud relief!).
  float puffAo = 0.46 + 0.54 * billow;
  float crestLit = smoothstep(0.28, 0.86, billow) * topSun;
  float silverRim = pow(max(1.0 - zTube, 0.0), 1.65) * (0.35 + 0.65 * hgFwd) * smoothstep(0.28, 0.75, detailTurb);

  // Calibrated twilight albedo (clean atmospheric smoke, zero fluorescent neon-peach saturation!).
  vec3 sootAlbedo = isColdSteam
    ? vec3(0.88, 0.91, 0.95)
    : (isCruise
      ? mix(vec3(0.83, 0.85, 0.89), vec3(0.79, 0.83, 0.89), vAgeNorm)
      : mix(vec3(0.82, 0.80, 0.78), vec3(0.75, 0.79, 0.85), smoothstep(0.06, 0.55, vAgeNorm)));
  vec3 iceAlbedo = vec3(0.91, 0.94, 0.98);
  vec3 albedo = mix(sootAlbedo, iceAlbedo, iceMix);

  vec3 shadowCol = mix(vec3(0.030, 0.042, 0.070), vec3(0.058, 0.080, 0.120), upHem) * puffAo;
  vec3 sunLitCol = uSunColor * (0.14 + 0.19 * topSun + 0.10 * crestLit + 0.12 * hgFwd + 0.06 * silverRim)
    + uAmbientSky * (0.20 + 0.08 * upHem);
  vec3 smokeRgb = albedo * (shadowCol + sunLitCol * (0.26 + 0.74 * topSun) * (0.64 + 0.36 * puffAo));

  // Hard photometric cap on solar/ambient smoke: guarantees <= 0.34 linear everywhere > 32 m aft!
  smokeRgb = min(smokeRgb, vec3(0.34));

  // Strictly local nozzle firelight (< 26 m aft) bridging blazing flame smoothly into sunlit cool smoke!
  vec3 fireLight = vec3(0.0);
  if (!isColdSteam && vDistAft < 28.0) {
    for (int i = 0; i < 6; i++) {
      if (i >= uPlumeCount) break;
      float dNoz = length(vWorldPos - uPlumePos[i].xyz);
      float nearMask = smoothstep(24.0, 2.0, dNoz);
      if (nearMask > 0.001) {
        float atten = exp(-dNoz / 9.5) * nearMask;
        fireLight += uPlumeCol[i].rgb * atten * (0.14 + 0.20 * (0.35 + 0.65 * zTube) * billow);
      }
    }
  }
  vec3 finalRgb = smokeRgb + fireLight * albedo;

  // Full-flight natural age dissipation + parabolic rounded feather tip (0.000 at vDistAft=0 -> ZERO blunt cut!).
  float tipCurve = vDistAft - sq(s) * max(vHalfWidth * 3.2, 4.8) + (macroPuff - 0.5) * 2.4;
  float attachFade = smoothstep(0.0, max(vHalfWidth * 4.8, 11.0), tipCurve)
    * smoothstep(0.0, 2.4, vDistAft);
  float startFade = smoothstep(0.0, 2.2, vArcLen);

  // Edge-inward turbulent detachment & multi-scale dissolution (ZERO un-erodable 0.22 floor, ZERO tail pop!):
  // Sections pinch off into detached wind-drifted cumulus cloudlets and thin optically before maxLife expiry.
  float ageDiss = smoothstep(0.20, 0.98, vAgeNorm);
  float ageDissPow = ageDiss > 1e-5 ? pow(ageDiss, 1.12) : 0.0;
  float absS = clamp(abs(s), 0.0, 1.0);
  float radialErodeBias = (absS > 1e-5 ? pow(absS, 1.25) : 0.0) * mix(0.14, 0.34, ageDiss);
  float macroCurl = smoothstep(0.18, 0.84, mix(nMid.g, nWide.g, 0.62) * 0.58 + macroPuff * 0.42);
  float pinchBias = (0.50 - macroCurl) * mix(0.08, 0.32, smoothstep(0.18, 0.88, vAgeNorm));
  float erodeThresh = mix(0.06, 0.95, ageDissPow) + radialErodeBias + pinchBias;
  float wispSignal = smoothstep(0.14, 0.86, billow * 0.64 + macroPuff * 0.24 + detailTurb * 0.12);
  float erodeSoft = mix(0.36, 0.22, ageDiss);
  float wispyBreakup = smoothstep(erodeThresh, erodeThresh + erodeSoft, wispSignal + 0.16 * zTube * (1.0 - ageDiss));

  // Blend cohesive core smoothly to 0.0 during late dissipation so trails break completely into drifting wisps!
  float baseSolid = mix(0.24, 0.0, smoothstep(0.25, 0.78, vAgeNorm));
  float puffPinchFloor = mix(0.68, 0.0, smoothstep(0.22, 0.80, vAgeNorm));
  float puffString = puffPinchFloor + (1.0 - puffPinchFloor) * smoothstep(
    mix(0.08, 0.42, ageDiss),
    mix(0.76, 0.94, ageDiss),
    macroCurl
  );

  // Optical thinning via atmospheric diffusion + smooth natural tail reaching alpha=0.0 before maxLife.
  float ageNormClamped = clamp(vAgeNorm, 0.0, 1.0);
  float opticalThin = 1.0 / (1.0 + 2.4 * (ageNormClamped > 1e-5 ? pow(ageNormClamped, 1.30) : 0.0));
  float ageRemain = max(1.0 - smoothstep(0.28, 0.985, vAgeNorm), 0.0);
  float ageFade = ageRemain > 1e-5 ? pow(ageRemain, 1.35) : 0.0;

  float softDepth = sampleSoftDepthFade(
    uSceneDepthTex, uHasDepth, uViewport, uCamNear, uCamFar, vViewZ, max(vHalfWidth * 1.35, 1.8)
  );

  float opticalDens = vDensity * attachFade * startFade * ageFade * opticalThin * bodyMask * quadGuard
    * (baseSolid + (1.0 - baseSolid) * wispyBreakup * 1.18) * puffString * floorMask * softDepth;
  float finalAlpha = 1.0 - exp(-max(opticalDens, 0.0) * 1.98);

  if (finalAlpha < 0.00008) discard;
  fragColor = vec4(finalRgb, finalAlpha);
}
`;

// ============================================================================
// Factory 1: Photometric Wind-Sheared Cylindrical Contrail System
// ============================================================================
const MAX_TRAIL_NODES = 768;

function resolveTrailStyle(style) {
  if (style && typeof style === 'object') {
    return {
      baseRadius: Number.isFinite(style.baseRadius) ? style.baseRadius : 0.82,
      maxLife: Number.isFinite(style.maxLife) ? style.maxLife : 56.0,
      density: Number.isFinite(style.density) ? style.density : 0.92,
      styleCode: Number.isFinite(style.styleCode) ? style.styleCode : 0,
      floorY: Number.isFinite(style.floorY) ? style.floorY : 0.35,
      buoyancy: Number.isFinite(style.buoyancy) ? style.buoyancy : 0.90,
    };
  }
  const key = typeof style === 'string' ? style.toLowerCase() : 'solid';
  if (key === 'cold_steam' || key === 'vls') {
    return { baseRadius: 1.02, maxLife: 36.0, density: 0.86, styleCode: 2, floorY: 8.4, buoyancy: 1.9 };
  }
  if (key === 'patriot' || key === 'pantsir' || key === 'sam') {
    return { baseRadius: 0.62, maxLife: 54.0, density: 0.90, styleCode: 0, floorY: 0.35, buoyancy: 0.85 };
  }
  if (key === 'scramjet' || key === 'zircon' || key === 'kalibr' || key === 'cruise') {
    return { baseRadius: 0.68, maxLife: 56.0, density: 0.84, styleCode: 1, floorY: 0.35, buoyancy: 0.72 };
  }
  if (key === 'reentry') {
    return { baseRadius: 0.95, maxLife: 52.0, density: 0.74, styleCode: 3, floorY: 0.35, buoyancy: 0.35 };
  }
  if (key === 'submunition' || key === 'cluster') {
    return { baseRadius: 0.34, maxLife: 36.0, density: 0.66, styleCode: 1, floorY: 0.35, buoyancy: 0.45 };
  }
  if (key === 'ice' || key === 'stratosphere') {
    return { baseRadius: 0.96, maxLife: 60.0, density: 0.80, styleCode: 3, floorY: 0.35, buoyancy: 0.40 };
  }
  return { baseRadius: 0.86, maxLife: 58.0, density: 0.96, styleCode: 0, floorY: 0.35, buoyancy: 0.92 };
}

export function createContrailSystem(noise3D, maxTrails = 14) {
  const n3d = noise3D || getFallbackNoise3D();
  const group = new THREE.Group();
  group.name = 'ApogeeContrailSystem';

  const MAX_LIGHTS = 6;
  const plumePosArr = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(0, -1e6, 0, 0));
  const plumeColArr = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(0, 0, 0, 0));

  const sharedMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: CONTRAIL_VOL_VS,
    fragmentShader: CONTRAIL_VOL_FS,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uNoiseTex: { value: n3d },
      uSceneDepthTex: { value: getDummyDepth1x1() },
      uHasDepth: { value: 0.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
      uTime: { value: 0.0 },
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0.46, 0.22, -0.86).normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.90, 0.76) },
      uAmbientSky: { value: new THREE.Color(0.24, 0.32, 0.44) },
      uPlumeCount: { value: 0 },
      uPlumePos: { value: plumePosArr },
      uPlumeCol: { value: plumeColArr },
    },
  });

  function createTrailSlot(slotIdx) {
    const vCount = MAX_TRAIL_NODES * 2;
    const positions = new Float32Array(vCount * 3);
    const sideDirs = new Float32Array(vCount * 3);
    const sides = new Float32Array(vCount);
    const ageNorms = new Float32Array(vCount);
    const ageSecs = new Float32Array(vCount);
    const distAfts = new Float32Array(vCount);
    const arcLens = new Float32Array(vCount);
    const halfWidths = new Float32Array(vCount);
    const alts = new Float32Array(vCount);
    const seeds = new Float32Array(vCount);
    const densities = new Float32Array(vCount);
    const styles = new Float32Array(vCount);
    const floorYs = new Float32Array(vCount);
    // Per-slot dynamic index buffer: strictly skips any quad spanning a segment break
    // so NO triangle can EVER bridge disconnected rocket stages / coast phases!
    const slotIndices = new Uint16Array((MAX_TRAIL_NODES - 1) * 6);
    const indexAttr = new THREE.BufferAttribute(slotIndices, 1);
    indexAttr.setUsage(THREE.DynamicDrawUsage);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSideDir', new THREE.BufferAttribute(sideDirs, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
    geo.setAttribute('aAgeNorm', new THREE.BufferAttribute(ageNorms, 1));
    geo.setAttribute('aAgeSec', new THREE.BufferAttribute(ageSecs, 1));
    geo.setAttribute('aDistAft', new THREE.BufferAttribute(distAfts, 1));
    geo.setAttribute('aArcLen', new THREE.BufferAttribute(arcLens, 1));
    geo.setAttribute('aHalfWidth', new THREE.BufferAttribute(halfWidths, 1));
    geo.setAttribute('aAlt', new THREE.BufferAttribute(alts, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aDensity', new THREE.BufferAttribute(densities, 1));
    geo.setAttribute('aStyle', new THREE.BufferAttribute(styles, 1));
    geo.setAttribute('aFloorY', new THREE.BufferAttribute(floorYs, 1));
    geo.setIndex(indexAttr);
    geo.setDrawRange(0, 0);

    const mesh = new THREE.Mesh(geo, sharedMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 18;
    mesh.visible = false;
    group.add(mesh);

    return {
      slotIdx,
      key: null,
      mesh,
      geo,
      // Ring buffer (chronological order head..tail)
      count: 0,
      head: 0,
      nextSegId: 1,
      nodeCounter: 0,
      segArcLen: 0.0,
      lastTime: 0,
      lastCallTime: -1e9,
      curX: new Float32Array(MAX_TRAIL_NODES),
      curY: new Float32Array(MAX_TRAIL_NODES),
      curZ: new Float32Array(MAX_TRAIL_NODES),
      tanX: new Float32Array(MAX_TRAIL_NODES),
      tanY: new Float32Array(MAX_TRAIL_NODES),
      tanZ: new Float32Array(MAX_TRAIL_NODES),
      spawnTime: new Float32Array(MAX_TRAIL_NODES),
      age: new Float32Array(MAX_TRAIL_NODES),
      arcLen: new Float32Array(MAX_TRAIL_NODES),
      alt: new Float32Array(MAX_TRAIL_NODES),
      seed: new Float32Array(MAX_TRAIL_NODES),
      baseRadius: new Float32Array(MAX_TRAIL_NODES),
      maxLife: new Float32Array(MAX_TRAIL_NODES),
      density: new Float32Array(MAX_TRAIL_NODES),
      styleCode: new Float32Array(MAX_TRAIL_NODES),
      floorY: new Float32Array(MAX_TRAIL_NODES),
      buoyancy: new Float32Array(MAX_TRAIL_NODES),
      segId: new Uint32Array(MAX_TRAIL_NODES),
      // Vertex & index attribute array views
      positions,
      sideDirs,
      sides,
      ageNorms,
      ageSecs,
      distAfts,
      arcLens,
      halfWidths,
      alts,
      seeds,
      densities,
      styles,
      floorYs,
      indices: slotIndices,
      indexAttr,
    };
  }

  const trails = Array.from({ length: maxTrails }, (_, i) => createTrailSlot(i));
  const idMap = new Map();
  const tmpWind = [0, 0];
  const _camPos = new THREE.Vector3();

  function getSlotForId(id) {
    if (typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < maxTrails) {
      return trails[id];
    }
    if (idMap.has(id)) return trails[idMap.get(id)];
    // Assign first empty slot, or overwrite least-used slot.
    let chosen = 0;
    let foundEmpty = false;
    for (let i = 0; i < maxTrails; i++) {
      if (trails[i].key === null && trails[i].count === 0) {
        chosen = i;
        foundEmpty = true;
        break;
      }
    }
    if (!foundEmpty) {
      chosen = hashSeed(String(id).length, idMap.size) % maxTrails;
    }
    trails[chosen].key = id;
    idMap.set(id, chosen);
    return trails[chosen];
  }

  function pushNode(id, pos, tangent, alt, style, t, floorOverride) {
    if (!pos) return;
    const px = Number.isFinite(pos.x) ? pos.x : 0;
    const py = Number.isFinite(pos.y) ? pos.y : 0;
    const pz = Number.isFinite(pos.z) ? pos.z : 0;
    const slot = getSlotForId(id);
    const st = resolveTrailStyle(style);
    const effFloorY = Number.isFinite(floorOverride) ? Math.max(st.floorY, floorOverride) : st.floorY;
    const now = Number.isFinite(t) ? t : slot.lastTime;
    const clampedY = Math.max(py, effFloorY);

    let tx = tangent && Number.isFinite(tangent.x) ? tangent.x : 0;
    let ty = tangent && Number.isFinite(tangent.y) ? tangent.y : 1;
    let tz = tangent && Number.isFinite(tangent.z) ? tangent.z : 0;
    const tLen = Math.hypot(tx, ty, tz);
    if (tLen > 1e-6) {
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;
    } else {
      tx = 0;
      ty = 1;
      tz = 0;
    }

    let segId = slot.nextSegId;
    let stepDist = 0.0;
    if (slot.count > 0) {
      const newestIdx = (slot.head + slot.count - 1) % MAX_TRAIL_NODES;
      const dx = px - slot.curX[newestIdx];
      const dy = clampedY - slot.curY[newestIdx];
      const dz = pz - slot.curZ[newestIdx];
      const dist = Math.hypot(dx, dy, dz);
      const callGap = now - slot.lastCallTime;
      const backwardTime = now < slot.spawnTime[newestIdx] - 0.05;
      const styleChanged = st.styleCode !== slot.styleCode[newestIdx];

      // Hard segment break on coast/emission pause (> 0.14 s), spatial jump (> 220 m),
      // backward time reset, or style discontinuity -> ZERO phantom bridge lines!
      if (dist > 220.0 || callGap > 0.14 || backwardTime || styleChanged) {
        slot.nextSegId++;
        segId = slot.nextSegId;
        slot.segArcLen = 0.0;
        stepDist = 0.0;
      } else {
        // Smooth adaptive spacing: 768 nodes cover > 26,900 m with ZERO ring-buffer wrap!
        const baseStep = Math.min(72.0, 3.2 + slot.segArcLen * 0.0055);
        if (dist < baseStep) {
          slot.lastCallTime = now;
          return;
        }
        segId = slot.segId[newestIdx];
        stepDist = dist;
      }
    } else {
      slot.segArcLen = 0.0;
    }

    slot.lastCallTime = now;
    slot.segArcLen += stepDist;

    let writeIdx;
    if (slot.count < MAX_TRAIL_NODES) {
      writeIdx = (slot.head + slot.count) % MAX_TRAIL_NODES;
      slot.count++;
    } else {
      writeIdx = slot.head;
      slot.head = (slot.head + 1) % MAX_TRAIL_NODES;
    }

    slot.nodeCounter++;
    const trailShaderSeed = (slot.slotIdx + 1) * 1.37;
    const nodeCurlSeed = (hashSeed(slot.slotIdx + 17, slot.nodeCounter, segId) % 10000) * 0.001;

    slot.curX[writeIdx] = px;
    slot.curY[writeIdx] = clampedY;
    slot.curZ[writeIdx] = pz;
    slot.tanX[writeIdx] = tx;
    slot.tanY[writeIdx] = ty;
    slot.tanZ[writeIdx] = tz;
    slot.spawnTime[writeIdx] = now;
    slot.age[writeIdx] = 0.0;
    slot.arcLen[writeIdx] = slot.segArcLen;
    slot.alt[writeIdx] = Number.isFinite(alt) ? Math.max(0, alt) : Math.max(0, clampedY);
    slot.seed[writeIdx] = nodeCurlSeed;
    slot.shaderSeed = trailShaderSeed;
    slot.baseRadius[writeIdx] = st.baseRadius;
    slot.maxLife[writeIdx] = st.maxLife;
    slot.density[writeIdx] = st.density;
    slot.styleCode[writeIdx] = st.styleCode;
    slot.floorY[writeIdx] = effFloorY;
    slot.buoyancy[writeIdx] = st.buoyancy;
    slot.segId[writeIdx] = segId;
    slot.lastTime = now;
  }

  function updateOrientationOnly(camera) {
    if (!camera) return;
    _camPos.copy(camera.position);
    sharedMat.uniforms.uCamPos.value.copy(_camPos);
    sharedMat.uniforms.uCamNear.value = camera.near;
    sharedMat.uniforms.uCamFar.value = camera.far;

    for (let sIdx = 0; sIdx < maxTrails; sIdx++) {
      const slot = trails[sIdx];
      if (slot.count < 2) {
        slot.mesh.visible = false;
        slot.geo.setDrawRange(0, 0);
        continue;
      }

      const n = slot.count;
      const posArr = slot.positions;
      const sideDirArr = slot.sideDirs;
      const sideArr = slot.sides;
      const ageNormArr = slot.ageNorms;
      const ageSecArr = slot.ageSecs;
      const distAftArr = slot.distAfts;
      const arcLenArr = slot.arcLens;
      const halfWArr = slot.halfWidths;
      const altArr = slot.alts;
      const seedArr = slot.seeds;
      const densArr = slot.densities;
      const styleArr = slot.styles;
      const floorYArr = slot.floorYs;

      // Compute cumulative arc length aft of newest node (index n-1) for nozzle firelight gating.
      let cumDist = 0.0;
      let prevX = 0;
      let prevY = 0;
      let prevZ = 0;
      let prevSeg = 0;

      // Pass backwards from newest node (i = n - 1 -> 0) to write exact distance aft of nozzle.
      for (let i = n - 1; i >= 0; i--) {
        const ringIdx = (slot.head + i) % MAX_TRAIL_NODES;
        const cx = slot.curX[ringIdx];
        const cy = slot.curY[ringIdx];
        const cz = slot.curZ[ringIdx];
        const seg = slot.segId[ringIdx];

        if (i < n - 1) {
          if (seg !== prevSeg) {
            cumDist += 160.0;
          } else {
            cumDist += Math.hypot(cx - prevX, cy - prevY, cz - prevZ);
          }
        }
        prevX = cx;
        prevY = cy;
        prevZ = cz;
        prevSeg = seg;

        // Smooth centerline tangent using neighboring nodes in the same segment.
        let tx = slot.tanX[ringIdx];
        let ty = slot.tanY[ringIdx];
        let tz = slot.tanZ[ringIdx];
        const hasPrev = i > 0 && slot.segId[(slot.head + i - 1) % MAX_TRAIL_NODES] === seg;
        const hasNext = i < n - 1 && slot.segId[(slot.head + i + 1) % MAX_TRAIL_NODES] === seg;
        if (hasPrev && hasNext) {
          const iA = (slot.head + i - 1) % MAX_TRAIL_NODES;
          const iB = (slot.head + i + 1) % MAX_TRAIL_NODES;
          const dtx = slot.curX[iB] - slot.curX[iA];
          const dty = slot.curY[iB] - slot.curY[iA];
          const dtz = slot.curZ[iB] - slot.curZ[iA];
          const dl = Math.hypot(dtx, dty, dtz);
          if (dl > 1e-4) {
            tx = dtx / dl;
            ty = dty / dl;
            tz = dtz / dl;
          }
        } else if (hasNext) {
          const iB = (slot.head + i + 1) % MAX_TRAIL_NODES;
          const dtx = slot.curX[iB] - cx;
          const dty = slot.curY[iB] - cy;
          const dtz = slot.curZ[iB] - cz;
          const dl = Math.hypot(dtx, dty, dtz);
          if (dl > 1e-4) {
            tx = dtx / dl;
            ty = dty / dl;
            tz = dtz / dl;
          }
        } else if (hasPrev) {
          const iA = (slot.head + i - 1) % MAX_TRAIL_NODES;
          const dtx = cx - slot.curX[iA];
          const dty = cy - slot.curY[iA];
          const dtz = cz - slot.curZ[iA];
          const dl = Math.hypot(dtx, dty, dtz);
          if (dl > 1e-4) {
            tx = dtx / dl;
            ty = dty / dl;
            tz = dtz / dl;
          }
        }

        // Camera-facing ribbon side vector = normalize(cross(tangent, toCamera))
        let vx = _camPos.x - cx;
        let vy = _camPos.y - cy;
        let vz = _camPos.z - cz;
        const distToCam = Math.hypot(vx, vy, vz);
        if (distToCam > 1e-5) {
          vx /= distToCam;
          vy /= distToCam;
          vz /= distToCam;
        } else {
          vx = 0;
          vy = 0;
          vz = 1;
        }

        let sx = ty * vz - tz * vy;
        let sy = tz * vx - tx * vz;
        let sz = tx * vy - ty * vx;
        let sLen = Math.hypot(sx, sy, sz);
        if (sLen < 1e-4) {
          const rx = Math.abs(ty) < 0.9 ? 0 : 1;
          const ry = Math.abs(ty) < 0.9 ? 1 : 0;
          sx = ty * 0 - tz * ry;
          sy = tz * rx - tx * 0;
          sz = tx * ry - ty * rx;
          sLen = Math.hypot(sx, sy, sz) || 1.0;
        }
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;

        // Organic turbulent entrainment expansion: narrow behind nozzle (~1.1x fuselage) ->
        // billowing 4x-9x wide curling smoke puffs as trail matures!
        const age = Math.max(0, slot.age[ringIdx]);
        const maxLife = Math.max(0.5, slot.maxLife[ringIdx]);
        const ageNorm = Math.min(1.0, age / maxLife);
        const r0 = slot.baseRadius[ringIdx];
        const maxR = Math.min(20.0, Math.max(r0 * 13.0, 14.0));
        let smokeR = Math.min(maxR, r0 * (1.0 + 4.35 * Math.pow(age, 0.56) + 0.22 * age));

        // Subtle anti-aliasing floor ONLY at Overview distance (> 240 m) so thin young trails
        // stay continuous and never break into sub-pixel dotted dashes.
        if (distToCam > 240.0) {
          const farBlend = Math.min(1.0, (distToCam - 240.0) / 500.0);
          const minFarR = Math.min(5.2, distToCam * 0.0021) * farBlend;
          smokeR = Math.max(smokeR, minFarR);
        }

        // Generous 1.85x quad headroom allows billowing cauliflower puffs to protrude organically
        // inside [-1, 1] without EVER clipping against a straight ribbon border!
        const quadHalfW = smokeR * 1.85;

        // Per-slot index buffer strictly omits quads across segId breaks; collapse isolated orphan nodes cleanly.
        const isOrphan = !hasPrev && !hasNext;
        const dens = isOrphan ? 0.0 : slot.density[ringIdx];
        const effQuadW = isOrphan ? 0.0 : quadHalfW;

        // Clamp vertices strictly above physical floor plane (y >= 8.4 m VLS / y >= 6.2 m M903).
        const flY = slot.floorY[ringIdx];
        const lx = cx - sx * effQuadW;
        const ly = Math.max(flY, cy - sy * effQuadW);
        const lz = cz - sz * effQuadW;
        const rx = cx + sx * effQuadW;
        const ry = Math.max(flY, cy + sy * effQuadW);
        const rz = cz + sz * effQuadW;

        const v0 = i * 2;
        const v1 = v0 + 1;
        const p0 = v0 * 3;
        const p1 = v1 * 3;

        posArr[p0] = lx;
        posArr[p0 + 1] = ly;
        posArr[p0 + 2] = lz;
        posArr[p1] = rx;
        posArr[p1 + 1] = ry;
        posArr[p1 + 2] = rz;

        sideDirArr[p0] = sx;
        sideDirArr[p0 + 1] = sy;
        sideDirArr[p0 + 2] = sz;
        sideDirArr[p1] = sx;
        sideDirArr[p1 + 1] = sy;
        sideDirArr[p1 + 2] = sz;

        sideArr[v0] = -1.0;
        sideArr[v1] = 1.0;
        ageNormArr[v0] = ageNorm;
        ageNormArr[v1] = ageNorm;
        ageSecArr[v0] = age;
        ageSecArr[v1] = age;
        distAftArr[v0] = cumDist;
        distAftArr[v1] = cumDist;
        arcLenArr[v0] = slot.arcLen[ringIdx];
        arcLenArr[v1] = slot.arcLen[ringIdx];
        halfWArr[v0] = smokeR;
        halfWArr[v1] = smokeR;
        altArr[v0] = slot.alt[ringIdx];
        altArr[v1] = slot.alt[ringIdx];
        seedArr[v0] = slot.shaderSeed || (slot.slotIdx + 1) * 1.37;
        seedArr[v1] = slot.shaderSeed || (slot.slotIdx + 1) * 1.37;
        densArr[v0] = dens;
        densArr[v1] = dens;
        styleArr[v0] = slot.styleCode[ringIdx];
        styleArr[v1] = slot.styleCode[ringIdx];
        floorYArr[v0] = flY;
        floorYArr[v1] = flY;
      }

      // Build per-slot triangle indices STRICTLY within matching segId pairs (zero cross-segment bridges!).
      const idxArr = slot.indices;
      let idxCount = 0;
      for (let i = 0; i < n - 1; i++) {
        const segA = slot.segId[(slot.head + i) % MAX_TRAIL_NODES];
        const segB = slot.segId[(slot.head + i + 1) % MAX_TRAIL_NODES];
        if (segA !== segB) continue;
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        idxArr[idxCount++] = a;
        idxArr[idxCount++] = b;
        idxArr[idxCount++] = c;
        idxArr[idxCount++] = b;
        idxArr[idxCount++] = d;
        idxArr[idxCount++] = c;
      }

      if (idxCount === 0) {
        slot.geo.setDrawRange(0, 0);
        slot.mesh.visible = false;
        continue;
      }

      const vUpload = n * 2;
      const uploadAttr = (attr, stride) => {
        if (typeof attr.clearUpdateRanges === 'function') {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, vUpload * stride);
        }
        attr.needsUpdate = true;
      };
      uploadAttr(slot.geo.attributes.position, 3);
      uploadAttr(slot.geo.attributes.aSideDir, 3);
      uploadAttr(slot.geo.attributes.aSide, 1);
      uploadAttr(slot.geo.attributes.aAgeNorm, 1);
      uploadAttr(slot.geo.attributes.aAgeSec, 1);
      uploadAttr(slot.geo.attributes.aDistAft, 1);
      uploadAttr(slot.geo.attributes.aArcLen, 1);
      uploadAttr(slot.geo.attributes.aHalfWidth, 1);
      uploadAttr(slot.geo.attributes.aAlt, 1);
      uploadAttr(slot.geo.attributes.aSeed, 1);
      uploadAttr(slot.geo.attributes.aDensity, 1);
      uploadAttr(slot.geo.attributes.aStyle, 1);
      uploadAttr(slot.geo.attributes.aFloorY, 1);
      if (typeof slot.indexAttr.clearUpdateRanges === 'function') {
        slot.indexAttr.clearUpdateRanges();
        slot.indexAttr.addUpdateRange(0, idxCount);
      }
      slot.indexAttr.needsUpdate = true;
      slot.geo.setDrawRange(0, idxCount);
      slot.mesh.visible = true;
    }
  }

  function update(dt, t, camera, sunDir, windFn, plumeLights, sceneDepthTex, viewport) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0.0;
    const now = Number.isFinite(t) ? t : 0.0;
    sharedMat.uniforms.uTime.value = now;

    if (sunDir) {
      sharedMat.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z).normalize();
    }
    if (sceneDepthTex !== undefined) {
      sharedMat.uniforms.uSceneDepthTex.value = sceneDepthTex || getDummyDepth1x1();
      sharedMat.uniforms.uHasDepth.value = sceneDepthTex ? 1.0 : 0.0;
    }
    if (viewport) {
      sharedMat.uniforms.uViewport.value.set(
        Math.max(1, viewport.x ?? viewport.width ?? 1),
        Math.max(1, viewport.y ?? viewport.height ?? 1)
      );
    }

    // Upload up to 6 active plume nozzle lights for strictly local near-nozzle firelight (< 32 m).
    let lightCount = 0;
    if (Array.isArray(plumeLights)) {
      lightCount = Math.min(MAX_LIGHTS, plumeLights.length);
      for (let i = 0; i < lightCount; i++) {
        const L = plumeLights[i];
        plumePosArr[i].set(L.position.x, L.position.y, L.position.z, L.radius || 22.0);
        const inten = Number.isFinite(L.intensity) ? L.intensity : 1.0;
        plumeColArr[i].set(L.color.r * inten, L.color.g * inten, L.color.b * inten, 1.0);
      }
    }
    sharedMat.uniforms.uPlumeCount.value = lightCount;

    // Advect every live trail node under altitude-sheared crosswind + seeded curl + buoyancy.
    if (safeDt > 0) {
      for (let sIdx = 0; sIdx < maxTrails; sIdx++) {
        const slot = trails[sIdx];
        if (slot.count === 0) continue;

        for (let i = 0; i < slot.count; i++) {
          const ringIdx = (slot.head + i) % MAX_TRAIL_NODES;
          slot.age[ringIdx] += safeDt;
          const age = slot.age[ringIdx];
          const alt = slot.alt[ringIdx];
          const arc = slot.arcLen[ringIdx];

          readWindXZ(windFn, alt, tmpWind);
          // Spatially coherent wind-shear eddies along arc length (organic curling trails, never spiky zig-zag!)
          const p1 = arc * 0.018 + slot.slotIdx * 2.17;
          const p2 = arc * 0.056 - slot.slotIdx * 1.43;
          const eddyAmp = (0.70 + 2.20 * Math.min(1.0, age * 0.24)) * Math.exp(-age * 0.035);
          const curlX = (Math.sin(p1 + age * 0.42) * 0.65 + Math.cos(p2 - age * 0.78) * 0.35) * eddyAmp;
          const curlZ = (Math.cos(p1 * 0.91 - age * 0.36) * 0.65 + Math.sin(p2 * 1.13 + age * 0.66) * 0.35) * eddyAmp;
          const curlY = Math.sin(p2 * 0.73 + age * 0.52) * eddyAmp * 0.26;
          const buoy = slot.buoyancy[ringIdx] * Math.exp(-age * 0.22);

          // Wind advection scales gently so old trails drift realistically without tearing away from launch ship.
          const windScale = 0.55 + 0.45 * Math.min(1.0, age * 0.30);
          slot.curX[ringIdx] += (tmpWind[0] * windScale + curlX) * safeDt;
          slot.curY[ringIdx] = Math.max(slot.floorY[ringIdx], slot.curY[ringIdx] + (buoy + curlY) * safeDt);
          slot.curZ[ringIdx] += (tmpWind[1] * windScale + curlZ) * safeDt;
          slot.alt[ringIdx] = Math.max(0.0, slot.curY[ringIdx]);
        }

        // Evict fully dissipated nodes from the oldest tail of the ring buffer.
        while (slot.count > 0) {
          const oldest = slot.head;
          if (slot.age[oldest] >= slot.maxLife[oldest]) {
            slot.head = (slot.head + 1) % MAX_TRAIL_NODES;
            slot.count--;
          } else {
            break;
          }
        }
      }
    }

    updateOrientationOnly(camera);
  }

  function clear(id) {
    if (id !== undefined && id !== null) {
      const slot = getSlotForId(id);
      slot.count = 0;
      slot.head = 0;
      slot.segArcLen = 0.0;
      slot.lastCallTime = -1e9;
      slot.mesh.visible = false;
      slot.geo.setDrawRange(0, 0);
      return;
    }
    for (let i = 0; i < maxTrails; i++) {
      trails[i].count = 0;
      trails[i].head = 0;
      trails[i].segArcLen = 0.0;
      trails[i].lastCallTime = -1e9;
      trails[i].key = null;
      trails[i].mesh.visible = false;
      trails[i].geo.setDrawRange(0, 0);
    }
    idMap.clear();
  }

  function getTrailStats() {
    const out = [];
    for (let i = 0; i < maxTrails; i++) {
      const slot = trails[i];
      if (slot.count === 0) continue;
      const oldestIdx = slot.head;
      const newestIdx = (slot.head + slot.count - 1) % MAX_TRAIL_NODES;
      let segCount = 1;
      for (let k = 1; k < slot.count; k++) {
        const prevSeg = slot.segId[(slot.head + k - 1) % MAX_TRAIL_NODES];
        const curSeg = slot.segId[(slot.head + k) % MAX_TRAIL_NODES];
        if (curSeg !== prevSeg) segCount++;
      }
      out.push({
        slotIdx: i,
        key: slot.key,
        count: slot.count,
        head: slot.head,
        maxNodes: MAX_TRAIL_NODES,
        segArcLen: Number(slot.segArcLen.toFixed(1)),
        segments: segCount,
        oldestAge: Number(slot.age[oldestIdx].toFixed(2)),
        oldestMaxLife: slot.maxLife[oldestIdx],
        oldestPos: {
          x: Number(slot.curX[oldestIdx].toFixed(1)),
          y: Number(slot.curY[oldestIdx].toFixed(1)),
          z: Number(slot.curZ[oldestIdx].toFixed(1)),
        },
        newestPos: {
          x: Number(slot.curX[newestIdx].toFixed(1)),
          y: Number(slot.curY[newestIdx].toFixed(1)),
          z: Number(slot.curZ[newestIdx].toFixed(1)),
        },
      });
    }
    return out;
  }

  function warmUp(renderer, camera) {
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

    const warmScene = new THREE.Scene();
    const warmGeo = new THREE.PlaneGeometry(1, 1);
    const vCount = warmGeo.attributes.position.count;
    warmGeo.setAttribute('aSideDir', new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(1), 3));
    warmGeo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(vCount), 1));
    warmGeo.setAttribute('aAgeNorm', new THREE.BufferAttribute(new Float32Array(vCount).fill(0.2), 1));
    warmGeo.setAttribute('aAgeSec', new THREE.BufferAttribute(new Float32Array(vCount).fill(1.5), 1));
    warmGeo.setAttribute('aDistAft', new THREE.BufferAttribute(new Float32Array(vCount).fill(10.0), 1));
    warmGeo.setAttribute('aArcLen', new THREE.BufferAttribute(new Float32Array(vCount).fill(50.0), 1));
    warmGeo.setAttribute('aHalfWidth', new THREE.BufferAttribute(new Float32Array(vCount).fill(1.0), 1));
    warmGeo.setAttribute('aAlt', new THREE.BufferAttribute(new Float32Array(vCount).fill(100.0), 1));
    warmGeo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(vCount).fill(0.5), 1));
    warmGeo.setAttribute('aDensity', new THREE.BufferAttribute(new Float32Array(vCount).fill(0.8), 1));
    warmGeo.setAttribute('aStyle', new THREE.BufferAttribute(new Float32Array(vCount), 1));
    warmGeo.setAttribute('aFloorY', new THREE.BufferAttribute(new Float32Array(vCount).fill(0.35), 1));

    const warmMesh = new THREE.Mesh(warmGeo, sharedMat);
    const fwd = new THREE.Vector3();
    camera.updateMatrixWorld();
    camera.getWorldDirection(fwd);
    warmMesh.position.copy(camera.position).addScaledVector(fwd, 20.0);
    warmMesh.frustumCulled = false;
    warmScene.add(warmMesh);

    sharedMat.uniforms.uHasDepth.value = 0.0;
    sharedMat.uniforms.uSceneDepthTex.value = getDummyDepth1x1();
    renderer.setRenderTarget(dummyRT);
    renderer.render(warmScene, camera);

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    warmGeo.dispose();
    dummyRT.dispose();
  }

  function dispose() {
    for (let i = 0; i < maxTrails; i++) {
      trails[i].geo.dispose();
    }
    sharedMat.dispose();
  }

  return {
    pushNode,
    update,
    updateOrientationOnly,
    getTrailStats,
    clear,
    warmUp,
    group,
    mesh: group,
    dispose,
  };
}

// ============================================================================
// 2. Pooled GPU-Instanced Event Puffs (VLS Deck Steam, M903 Backblast, Staging, ACM)
// ============================================================================
export const EVENT_PUFF_VS = /* glsl */ `
in vec4 aCenterRadius; // xyz = world center, w = radius
in vec4 aAgeParams;    // x = ageNorm, y = opacity, z = emberHeat, w = seed
in vec4 aFloorStyle;   // x = floorY (8.4 VLS / padY M903 / -1e5 free), y = kind, z = stretch, w = rotAngle
in vec3 aVelDir;

out vec2 vLocalUv;
out vec3 vWorldPos;
out vec3 vVelDir;
out float vAgeNorm;
out float vOpacity;
out float vEmberHeat;
out float vSeed;
out float vFloorY;
out float vKind;
out float vRadius;
out float vViewZ;

uniform vec3 uCamRight;
uniform vec3 uCamUp;

void main() {
  float rad = aCenterRadius.w;
  if (rad <= 0.001 || aAgeParams.y <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocalUv = vec2(0.0);
    vWorldPos = vec3(0.0);
    vVelDir = vec3(0.0, 1.0, 0.0);
    vAgeNorm = 1.0;
    vOpacity = 0.0;
    vEmberHeat = 0.0;
    vSeed = 0.0;
    vFloorY = -1e5;
    vKind = 0.0;
    vRadius = 0.0;
    vViewZ = 1.0;
    return;
  }

  float c = cos(aFloorStyle.w);
  float s = sin(aFloorStyle.w);
  vec2 q = position.xy;
  vec2 qr = vec2(q.x * c - q.y * s, q.x * s + q.y * c);

  // Subtle horizontal/flow stretching for deck-rolling steam, directional backblast, & aging wind-sheared wisps.
  vec3 offset = (uCamRight * qr.x + uCamUp * qr.y) * rad;
  if (aFloorStyle.z > 0.01) {
    offset += aVelDir * (dot(q, vec2(0.0, 1.0)) * rad * aFloorStyle.z);
  }
  vec3 worldPos = aCenterRadius.xyz + offset;

  vec4 vp = viewMatrix * vec4(worldPos, 1.0);
  vLocalUv = q;
  vWorldPos = worldPos;
  vVelDir = aVelDir;
  vAgeNorm = aAgeParams.x;
  vOpacity = aAgeParams.y;
  vEmberHeat = aAgeParams.z;
  vSeed = aAgeParams.w;
  vFloorY = aFloorStyle.x;
  vKind = aFloorStyle.y;
  vRadius = rad;
  vViewZ = max(-vp.z, 0.1);
  gl_Position = projectionMatrix * vp;
}
`;

export const EVENT_PUFF_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec2 vLocalUv;
in vec3 vWorldPos;
in vec3 vVelDir;
in float vAgeNorm;
in float vOpacity;
in float vEmberHeat;
in float vSeed;
in float vFloorY;
in float vKind;
in float vRadius;
in float vViewZ;

out vec4 fragColor;

uniform sampler3D uNoiseTex;
uniform sampler2D uSceneDepthTex;
uniform float uHasDepth;
uniform vec2 uViewport;
uniform float uCamNear;
uniform float uCamFar;

uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;

${SMOKE_COMMON_GLSL}

void main() {
  if (vOpacity <= 0.001 || vAgeNorm >= 0.995) discard;

  // HARD PHYSICAL CONFINEMENT: ZERO VLS steam pixels below deckY=8.4m (zero keel bleed!),
  // and ZERO M903 canister backblast pixels clipping underground below concrete padY!
  float floorMask = 1.0;
  if (vFloorY > -9000.0) {
    if (vWorldPos.y < vFloorY) discard;
    floorMask = smoothstep(vFloorY, vFloorY + max(0.30, vRadius * 0.24), vWorldPos.y);
  }

  float r2 = dot(vLocalUv, vLocalUv);
  if (r2 >= 1.0) discard;
  float r = sqrt(r2);
  float zSph = sqrt(max(1.0 - r2, 0.0));

  vec3 viewDir = safeNormalize(uCamPos - vWorldPos, vec3(0.0, 0.0, 1.0));
  vec3 sphN = safeNormalize(uCamRight * vLocalUv.x + uCamUp * vLocalUv.y + viewDir * zSph, viewDir);
  vec3 shearDir = safeNormalize(vVelDir, vec3(0.0, 1.0, 0.0));

  // Per-puff seeded phase offset so neighboring puffs NEVER dissolve in lockstep!
  float phaseA = fract(vSeed * 0.3173);
  float phaseB = fract(vSeed * 0.6197);
  float dissOnset = 0.12 + phaseA * 0.10;
  float dissEnd = 0.935 + phaseB * 0.045;
  float dissU = smoothstep(dissOnset, dissEnd, vAgeNorm);
  float advAge = smoothstep(0.15, 1.0, vAgeNorm);

  // Multi-octave 3D FBM + Worley cauliflower noise with curl-stretched wind/buoyancy advection.
  float pScale = 0.17 / max(pow(max(vRadius, 0.5), 0.42), 0.65);
  vec3 pNoise = vWorldPos * pScale
    - shearDir * (advAge * 0.52)
    + vec3(vSeed * 0.13, -uTime * 0.16 - advAge * 0.24, vSeed * 0.23);
  vec4 n0 = texture(uNoiseTex, pNoise);
  vec3 curlWarp1 = (n0.rgb - 0.5) * mix(0.46, 0.84, advAge);
  vec4 n1 = texture(uNoiseTex, pNoise * 2.25 + curlWarp1);
  vec4 n2 = texture(uNoiseTex, pNoise * 4.65 + (n1.rgb - 0.5) * mix(0.34, 0.60, advAge));
  float billow = n0.g * 0.46 + n1.b * 0.34 + n2.a * 0.20;
  float wispNoise = clamp(n0.g * 0.42 + n1.r * 0.33 + n2.b * 0.25, 0.0, 1.0);

  vec3 shadeN = safeNormalize(sphN + (n0.rgb * 2.0 - 1.0) * 0.45 + (n1.rgb * 2.0 - 1.0) * 0.22, sphN);
  vec3 sunDir = safeNormalize(uSunDir, vec3(0.46, 0.22, -0.86));
  float topSun = smoothstep(-0.34, 0.82, dot(shadeN, sunDir));
  float upHem = shadeN.y * 0.5 + 0.5;
  float hgFwd = clamp(hgPhase(dot(-viewDir, sunDir), 0.64) * 0.38, 0.0, 0.28);

  // Kind-specific physical albedo (0=VLS steam, 1=M903 backblast, 2=staging ring, 3=ACM wisp).
  bool isVlsSteam = vKind < 0.5;
  bool isBackblast = vKind > 0.5 && vKind < 1.5;
  bool isAcmWisp = vKind > 2.5;

  vec3 albedo = isVlsSteam
    ? vec3(0.86, 0.89, 0.93)
    : (isAcmWisp
      ? vec3(0.88, 0.90, 0.94)
      : (isBackblast
        ? mix(vec3(0.76, 0.72, 0.68), vec3(0.72, 0.76, 0.81), vAgeNorm)
        : vec3(0.82, 0.85, 0.90)));

  vec3 shadowCol = mix(vec3(0.040, 0.054, 0.082), vec3(0.068, 0.088, 0.125), upHem);
  vec3 sunLit = uSunColor * (0.14 + 0.16 * topSun + 0.10 * hgFwd) + uAmbientSky * 0.24;
  vec3 smokeRgb = min(albedo * (shadowCol + sunLit * (0.36 + 0.64 * topSun)), vec3(0.35));

  // Brief incandescent core flash ONLY during initial M903 ignition backblast or pyro staging split.
  vec3 emberGlow = vec3(0.0);
  if (vEmberHeat > 0.005) {
    float coreMask = exp(-sq(r / 0.54)) * (0.55 + 0.45 * billow);
    vec3 fireCol = mix(vec3(1.85, 0.62, 0.10), vec3(3.25, 2.35, 1.18), clamp(vEmberHeat, 0.0, 1.0));
    emberGlow = fireCol * vEmberHeat * coreMask;
  }

  // Edge-inward 3D FBM+Worley dissolution threshold (0.08 -> 0.96, ZERO flat floor!)
  // Biased stronger at outer radii so outer shell shreds into wind-drawn filaments first.
  float rPow = r > 1e-5 ? pow(r, 1.25) : 0.0;
  float radialBias = rPow * mix(0.24, 0.44, dissU);
  float dissPow = dissU > 1e-5 ? pow(dissU, 0.92) : 0.0;
  float erodeThresh = mix(0.08, 0.96, dissPow) + radialBias;
  float erodeBand = mix(0.28, 0.15, dissU);
  float erodeMask = smoothstep(erodeThresh, erodeThresh + erodeBand, wispNoise + (1.0 - dissU) * 0.14 * zSph);

  // Soft turbulent silhouette boundary + volume-conservation optical thinning (1 / (1 + k * expansion)).
  float radialBase = max(1.0 - smoothstep(0.14, 0.98, r + (0.54 - billow) * mix(0.42, 0.58, advAge)), 0.0);
  float radialSoft = radialBase > 1e-5 ? pow(radialBase, 1.30) : 0.0;
  float ageIn = smoothstep(0.0, 0.06, vAgeNorm);
  float expansion = vAgeNorm > 1e-5 ? pow(clamp(vAgeNorm, 0.0, 1.0), 0.72) : 0.0;
  float volConserve = 1.0 / (1.0 + 2.35 * expansion * (1.0 + 0.90 * dissU));

  // Smooth gossamer tail guarantees alpha = 0.000 naturally before vAgeNorm = 0.995 (zero timer pop!).
  float tailRemain = max(1.0 - smoothstep(0.76, 0.985, vAgeNorm), 0.0);
  float tailFade = tailRemain > 1e-5 ? pow(tailRemain, 1.45) : 0.0;
  float softDepth = sampleSoftDepthFade(
    uSceneDepthTex, uHasDepth, uViewport, uCamNear, uCamFar, vViewZ, max(vRadius * 0.95, 0.9)
  );

  // Cohesive early core blends cleanly to 0.0 floor so late puffs exist purely as wispy filaments.
  float earlyCore = mix(0.42, 0.0, smoothstep(0.14, 0.58, vAgeNorm));
  float filamentDens = earlyCore + (1.0 - earlyCore) * (0.45 + 0.85 * billow);
  float dens = radialSoft * erodeMask * filamentDens * ageIn * volConserve * tailFade * vOpacity * floorMask * softDepth;
  float finalAlpha = 1.0 - exp(-max(dens, 0.0) * 2.05);
  if (finalAlpha < 0.00008) discard;

  fragColor = vec4(smokeRgb + emberGlow, finalAlpha);
}
`;

export function createEventPuffPool(noise3D, maxPuffs = 64) {
  const n3d = noise3D || getFallbackNoise3D();
  const capacity = Math.max(128, Math.floor(maxPuffs));

  const baseQuad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseQuad.index;
  geo.attributes.position = baseQuad.attributes.position;

  const centerRadiusArr = new Float32Array(capacity * 4);
  const ageParamsArr = new Float32Array(capacity * 4);
  const floorStyleArr = new Float32Array(capacity * 4);
  const velDirArr = new Float32Array(capacity * 3);

  const attrCenterRadius = new THREE.InstancedBufferAttribute(centerRadiusArr, 4);
  const attrAgeParams = new THREE.InstancedBufferAttribute(ageParamsArr, 4);
  const attrFloorStyle = new THREE.InstancedBufferAttribute(floorStyleArr, 4);
  const attrVelDir = new THREE.InstancedBufferAttribute(velDirArr, 3);
  attrCenterRadius.setUsage(THREE.DynamicDrawUsage);
  attrAgeParams.setUsage(THREE.DynamicDrawUsage);
  attrFloorStyle.setUsage(THREE.DynamicDrawUsage);
  attrVelDir.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aCenterRadius', attrCenterRadius);
  geo.setAttribute('aAgeParams', attrAgeParams);
  geo.setAttribute('aFloorStyle', attrFloorStyle);
  geo.setAttribute('aVelDir', attrVelDir);
  geo.instanceCount = 0;

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: EVENT_PUFF_VS,
    fragmentShader: EVENT_PUFF_FS,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uNoiseTex: { value: n3d },
      uSceneDepthTex: { value: getDummyDepth1x1() },
      uHasDepth: { value: 0.0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
      uTime: { value: 0.0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uSunDir: { value: new THREE.Vector3(0.46, 0.22, -0.86).normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.90, 0.76) },
      uAmbientSky: { value: new THREE.Color(0.24, 0.32, 0.44) },
    },
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  mesh.visible = false;

  const group = new THREE.Group();
  group.name = 'ApogeeEventPuffPool';
  group.add(mesh);

  const puffs = Array.from({ length: capacity }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 1,
    r0: 1,
    rGrowth: 2,
    opacity: 0.8,
    drag: 1.5,
    buoyancy: 1.0,
    emberInit: 0,
    emberDecay: 4.0,
    floorY: -1e5,
    deflectPad: false,
    kind: 0,
    stretch: 0,
    rot: 0,
    rotSpeed: 0,
    seed: 0,
    originX: 0,
    originZ: 0,
  }));

  let spawnSerial = 1;
  const tmpWind = [0, 0];
  const _camRight = new THREE.Vector3();
  const _camUp = new THREE.Vector3();

  function allocSlot() {
    let oldestIdx = 0;
    let oldestAgeNorm = -1;
    for (let i = 0; i < capacity; i++) {
      if (!puffs[i].active) return puffs[i];
      const frac = puffs[i].age / Math.max(0.01, puffs[i].life);
      if (frac > oldestAgeNorm) {
        oldestAgeNorm = frac;
        oldestIdx = i;
      }
    }
    return puffs[oldestIdx];
  }

  /**
   * VLS cold-launch gas-generator steam strictly confined to y >= deckY (default 8.4 m),
   * rolling radially outward across the Gorshkov foredeck with ZERO keel bleed!
   */
  function spawnVlsDeckSteam(pos, deckY = 8.4, seed) {
    if (!pos) return;
    const floor = Number.isFinite(deckY) ? deckY : 8.4;
    const ox = Number.isFinite(pos.x) ? pos.x : 0;
    const oy = Math.max(floor + 0.25, Number.isFinite(pos.y) ? pos.y : floor + 0.25);
    const oz = Number.isFinite(pos.z) ? pos.z : 0;
    const rng = createRng(seed !== undefined ? seed : hashSeed(spawnSerial++, Math.round(ox * 10), Math.round(oz * 10)));

    // 10 toroidal radially-spreading foredeck steam puffs rolling across y >= deckY.
    const ringCount = 10;
    for (let i = 0; i < ringCount; i++) {
      const p = allocSlot();
      const ang = (i / ringCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.32;
      const spd = 8.5 + rng() * 6.5;
      p.active = true;
      p.originX = ox;
      p.originZ = oz;
      p.x = ox + Math.cos(ang) * (0.65 + rng() * 0.55);
      p.y = floor + 0.45 + rng() * 0.45;
      p.z = oz + Math.sin(ang) * (0.65 + rng() * 0.55);
      p.vx = Math.cos(ang) * spd;
      p.vy = 1.1 + rng() * 1.9;
      p.vz = Math.sin(ang) * spd;
      p.age = 0;
      p.life = (4.8 + rng() * 1.2) * (0.65 + rng() * 0.70);
      p.r0 = 1.15 + rng() * 0.55;
      p.rGrowth = 3.4 + rng() * 1.6;
      p.opacity = 0.78 + rng() * 0.16;
      p.drag = 1.55;
      p.buoyancy = 1.25;
      p.emberInit = 0.0; // Cold launch: pure pressurized white steam, ZERO fire!
      p.emberDecay = 1.0;
      p.floorY = floor;
      p.deflectPad = true;
      p.kind = 0;
      p.stretch = 0.24;
      p.rot = rng() * Math.PI * 2.0;
      p.rotSpeed = (rng() - 0.5) * 1.1;
      p.seed = rng() * 100.0;
    }

    // 4 vertical hatch-ejection steam column puffs rising cleanly out of the UKSK cell.
    for (let i = 0; i < 4; i++) {
      const p = allocSlot();
      const ang = rng() * Math.PI * 2.0;
      p.active = true;
      p.originX = ox;
      p.originZ = oz;
      p.x = ox + Math.cos(ang) * 0.35;
      p.y = Math.max(floor + 0.65, oy) + i * 0.55;
      p.z = oz + Math.sin(ang) * 0.35;
      p.vx = Math.cos(ang) * (1.5 + rng() * 2.2);
      p.vy = 10.5 + rng() * 7.5;
      p.vz = Math.sin(ang) * (1.5 + rng() * 2.2);
      p.age = 0;
      p.life = (4.5 + rng() * 1.1) * (0.65 + rng() * 0.70);
      p.r0 = 0.85 + rng() * 0.35;
      p.rGrowth = 3.1 + rng() * 1.3;
      p.opacity = 0.84;
      p.drag = 1.75;
      p.buoyancy = 1.85;
      p.emberInit = 0.0;
      p.emberDecay = 1.0;
      p.floorY = floor;
      p.deflectPad = false;
      p.kind = 0;
      p.stretch = 0.32;
      p.rot = rng() * Math.PI * 2.0;
      p.rotSpeed = (rng() - 0.5) * 1.4;
      p.seed = rng() * 100.0;
    }
  }

  /**
   * Patriot M903 / Pantsir tilted canister backblast deflecting cleanly along concrete revetment pad
   * at y >= padY with ZERO underground clipping!
   */
  function spawnCanisterBackblast(pos, dir, padY = 0.0, seed) {
    if (!pos) return;
    const floor = Number.isFinite(padY) ? padY : 0.0;
    const ox = Number.isFinite(pos.x) ? pos.x : 0;
    const oy = Math.max(floor + 0.35, Number.isFinite(pos.y) ? pos.y : floor + 1.2);
    const oz = Number.isFinite(pos.z) ? pos.z : 0;

    let dx = dir && Number.isFinite(dir.x) ? dir.x : 0;
    let dy = dir && Number.isFinite(dir.y) ? dir.y : -0.62;
    let dz = dir && Number.isFinite(dir.z) ? dir.z : -0.78;
    const dl = Math.hypot(dx, dy, dz) || 1.0;
    dx /= dl;
    dy /= dl;
    dz /= dl;

    // Build basis around backblast jet axis for cone spread.
    const refX = Math.abs(dy) < 0.9 ? 0 : 1;
    const refY = Math.abs(dy) < 0.9 ? 1 : 0;
    let bx = dy * 0 - dz * refY;
    let by = dz * refX - dx * 0;
    let bz = dx * refY - dy * refX;
    const bl = Math.hypot(bx, by, bz) || 1.0;
    bx /= bl;
    by /= bl;
    bz /= bl;
    const cx = by * dz - bz * dy;
    const cy = bz * dx - bx * dz;
    const cz = bx * dy - by * dx;

    const rng = createRng(seed !== undefined ? seed : hashSeed(spawnSerial++, Math.round(ox * 10), Math.round(oz * 10)));
    const count = 12;
    for (let i = 0; i < count; i++) {
      const p = allocSlot();
      const ang = (i / count) * Math.PI * 2.0 + rng() * 0.45;
      const spread = 0.08 + rng() * 0.24;
      const spd = 22.0 + rng() * 18.0;
      const sx = dx + (bx * Math.cos(ang) + cx * Math.sin(ang)) * spread;
      const sy = dy + (by * Math.cos(ang) + cy * Math.sin(ang)) * spread;
      const sz = dz + (bz * Math.cos(ang) + cz * Math.sin(ang)) * spread;
      const sl = Math.hypot(sx, sy, sz) || 1.0;

      p.active = true;
      p.originX = ox;
      p.originZ = oz;
      p.x = ox + (sx / sl) * (0.3 + i * 0.14);
      p.y = Math.max(floor + 0.35, oy + (sy / sl) * (0.3 + i * 0.14));
      p.z = oz + (sz / sl) * (0.3 + i * 0.14);
      p.vx = (sx / sl) * spd;
      p.vy = (sy / sl) * spd;
      p.vz = (sz / sl) * spd;
      p.age = 0;
      p.life = (4.4 + rng() * 1.1) * (0.65 + rng() * 0.70);
      p.r0 = 0.95 + rng() * 0.55;
      p.rGrowth = 4.4 + rng() * 2.1;
      p.opacity = 0.84;
      p.drag = 1.95;
      p.buoyancy = 2.0;
      p.emberInit = i < 6 ? (0.85 + rng() * 0.25) : 0.35;
      p.emberDecay = 5.2; // Flash cools cleanly in ~0.26 s into dense rocket smoke.
      p.floorY = floor;
      p.deflectPad = true;
      p.kind = 1;
      p.stretch = 0.36;
      p.rot = rng() * Math.PI * 2.0;
      p.rotSpeed = (rng() - 0.5) * 1.8;
      p.seed = rng() * 100.0;
    }
  }

  /**
   * Oreshnik Stage-1 interstage pyrotechnic separation ring & Stage-2 ignition puff.
   */
  function spawnStagingPuff(pos, vel, seed) {
    if (!pos) return;
    const ox = Number.isFinite(pos.x) ? pos.x : 0;
    const oy = Number.isFinite(pos.y) ? pos.y : 100;
    const oz = Number.isFinite(pos.z) ? pos.z : 0;
    const vx0 = vel && Number.isFinite(vel.x) ? vel.x : 0;
    const vy0 = vel && Number.isFinite(vel.y) ? vel.y : 100;
    const vz0 = vel && Number.isFinite(vel.z) ? vel.z : 0;
    const vl = Math.hypot(vx0, vy0, vz0) || 1.0;
    const ax = vx0 / vl;
    const ay = vy0 / vl;
    const az = vz0 / vl;

    const refX = Math.abs(ay) < 0.9 ? 0 : 1;
    const refY = Math.abs(ay) < 0.9 ? 1 : 0;
    let rx = ay * 0 - az * refY;
    let ry = az * refX - ax * 0;
    let rz = ax * refY - ay * refX;
    const rl = Math.hypot(rx, ry, rz) || 1.0;
    rx /= rl;
    ry /= rl;
    rz /= rl;
    const ux = ry * az - rz * ay;
    const uy = rz * ax - rx * az;
    const uz = rx * ay - ry * ax;

    const rng = createRng(seed !== undefined ? seed : hashSeed(spawnSerial++, Math.round(oy), Math.round(oz)));
    const count = 10;
    for (let i = 0; i < count; i++) {
      const p = allocSlot();
      const ang = (i / count) * Math.PI * 2.0 + (rng() - 0.5) * 0.25;
      const radSpd = 14.0 + rng() * 11.0;
      const dirX = rx * Math.cos(ang) + ux * Math.sin(ang);
      const dirY = ry * Math.cos(ang) + uy * Math.sin(ang);
      const dirZ = rz * Math.cos(ang) + uz * Math.sin(ang);

      p.active = true;
      p.originX = ox;
      p.originZ = oz;
      p.x = ox + dirX * 1.1;
      p.y = oy + dirY * 1.1;
      p.z = oz + dirZ * 1.1;
      p.vx = vx0 * 0.28 + dirX * radSpd;
      p.vy = vy0 * 0.28 + dirY * radSpd;
      p.vz = vz0 * 0.28 + dirZ * radSpd;
      p.age = 0;
      p.life = (5.2 + rng() * 1.2) * (0.65 + rng() * 0.70);
      p.r0 = 1.6 + rng() * 0.8;
      p.rGrowth = 6.2 + rng() * 2.4;
      p.opacity = 0.72;
      p.drag = 1.45;
      p.buoyancy = 0.45;
      p.emberInit = 0.92;
      p.emberDecay = 6.5;
      p.floorY = -1e5;
      p.deflectPad = false;
      p.kind = 2;
      p.stretch = 0.22;
      p.rot = rng() * Math.PI * 2.0;
      p.rotSpeed = (rng() - 0.5) * 1.3;
      p.seed = rng() * 100.0;
    }
  }

  /**
   * Discrete PAC-3 terminal Attitude Control Motor (ACM) residual divert smoke wisps.
   */
  function spawnAcmWisp(pos, dir, seed) {
    if (!pos) return;
    const ox = Number.isFinite(pos.x) ? pos.x : 0;
    const oy = Number.isFinite(pos.y) ? pos.y : 100;
    const oz = Number.isFinite(pos.z) ? pos.z : 0;
    let dx = dir && Number.isFinite(dir.x) ? dir.x : 1;
    let dy = dir && Number.isFinite(dir.y) ? dir.y : 0;
    let dz = dir && Number.isFinite(dir.z) ? dir.z : 0;
    const dl = Math.hypot(dx, dy, dz) || 1.0;
    dx /= dl;
    dy /= dl;
    dz /= dl;

    const rng = createRng(seed !== undefined ? seed : hashSeed(spawnSerial++, Math.round(ox), Math.round(oy)));
    for (let i = 0; i < 3; i++) {
      const p = allocSlot();
      const spd = 14.0 + i * 5.5 + rng() * 4.0;
      p.active = true;
      p.originX = ox;
      p.originZ = oz;
      p.x = ox + dx * (0.4 + i * 0.65);
      p.y = oy + dy * (0.4 + i * 0.65);
      p.z = oz + dz * (0.4 + i * 0.65);
      p.vx = dx * spd + (rng() - 0.5) * 2.2;
      p.vy = dy * spd + (rng() - 0.5) * 2.2;
      p.vz = dz * spd + (rng() - 0.5) * 2.2;
      p.age = 0;
      p.life = (3.3 + rng() * 0.8) * (0.65 + rng() * 0.70);
      p.r0 = 0.42 + i * 0.14;
      p.rGrowth = 2.35 + rng() * 0.85;
      p.opacity = 0.72 - i * 0.10;
      p.drag = 3.6;
      p.buoyancy = 0.55;
      p.emberInit = i === 0 ? 0.42 : 0.0;
      p.emberDecay = 12.0;
      p.floorY = -1e5;
      p.deflectPad = false;
      p.kind = 3;
      p.stretch = 0.44;
      p.rot = rng() * Math.PI * 2.0;
      p.rotSpeed = (rng() - 0.5) * 2.0;
      p.seed = rng() * 100.0;
    }
  }

  function update(dt, t, camera, sunDir, windFn, sceneDepthTex, viewport) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0.0;
    const now = Number.isFinite(t) ? t : 0.0;
    mat.uniforms.uTime.value = now;

    if (camera) {
      camera.updateMatrixWorld();
      mat.uniforms.uCamPos.value.copy(camera.position);
      mat.uniforms.uCamNear.value = camera.near;
      mat.uniforms.uCamFar.value = camera.far;
      _camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      _camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      mat.uniforms.uCamRight.value.copy(_camRight);
      mat.uniforms.uCamUp.value.copy(_camUp);
    }
    if (sunDir) {
      mat.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z).normalize();
    }
    if (sceneDepthTex !== undefined) {
      mat.uniforms.uSceneDepthTex.value = sceneDepthTex || getDummyDepth1x1();
      mat.uniforms.uHasDepth.value = sceneDepthTex ? 1.0 : 0.0;
    }
    if (viewport) {
      mat.uniforms.uViewport.value.set(
        Math.max(1, viewport.x ?? viewport.width ?? 1),
        Math.max(1, viewport.y ?? viewport.height ?? 1)
      );
    }

    let liveCount = 0;
    for (let i = 0; i < capacity; i++) {
      const p = puffs[i];
      if (!p.active) continue;

      if (safeDt > 0) {
        p.age += safeDt;
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
        const dragMul = Math.exp(-p.drag * safeDt);
        p.vx *= dragMul;
        p.vy *= dragMul;
        p.vz *= dragMul;

        readWindXZ(windFn, Math.max(0, p.y), tmpWind);
        const windBlend = 1.0 - Math.exp(-1.15 * safeDt);
        const ageNormStep = Math.min(1.0, p.age / Math.max(0.01, p.life));
        // Deterministic per-puff turbulent eddy drift so neighboring puffs separate organically while aging.
        const turbAmp = (0.35 + 1.45 * ageNormStep) * Math.exp(-ageNormStep * 0.6);
        const eddyX = Math.sin(p.seed * 1.7 + now * 0.85) * turbAmp;
        const eddyZ = Math.cos(p.seed * 2.3 - now * 0.72) * turbAmp;
        const eddyY = Math.sin(p.seed * 1.1 + now * 0.64) * turbAmp * 0.32;

        p.vx += (tmpWind[0] * 0.72 + eddyX - p.vx) * windBlend * 0.48;
        p.vz += (tmpWind[1] * 0.72 + eddyZ - p.vz) * windBlend * 0.48;
        p.vy += (p.buoyancy * Math.exp(-p.age * 0.18) + eddyY) * safeDt;

        p.x += p.vx * safeDt;
        p.y += p.vy * safeDt;
        p.z += p.vz * safeDt;
        p.rot += p.rotSpeed * Math.exp(-p.age * 0.25) * safeDt;

        // Exact spatial floor deflection (VLS foredeck y >= 8.4 m & M903 concrete apron y >= padY).
        if (p.floorY > -9000.0) {
          const radCur = p.r0 + p.rGrowth * Math.pow(ageNormStep, 0.72);
          const minCenterY = p.floorY + radCur * 0.24;
          if (p.y < minCenterY) {
            p.y = minCenterY;
            if (p.deflectPad && p.vy < 0) {
              // Deflect downward jet energy smoothly outward along deck/concrete apron!
              const downSpd = -p.vy;
              let rx = p.x - p.originX;
              let rz = p.z - p.originZ;
              let rl = Math.hypot(rx, rz);
              if (rl < 0.05) {
                rx = Math.cos(p.seed);
                rz = Math.sin(p.seed);
                rl = 1.0;
              }
              const spreadPush = downSpd * 0.72;
              p.vx += (rx / rl) * spreadPush;
              p.vz += (rz / rl) * spreadPush;
              p.vy = Math.min(4.8, downSpd * 0.24 + 1.4);
            } else if (p.vy < 0) {
              p.vy = 0.25;
            }
          }
        }
      }

      const ageNorm = Math.min(1.0, p.age / Math.max(0.01, p.life));
      const radius = p.r0 + p.rGrowth * Math.pow(ageNorm, 0.72);
      const ember = p.emberInit * Math.exp(-p.age * p.emberDecay);

      // Blend shear direction from initial momentum into wind + buoyancy curl-stretch during late dissolution.
      readWindXZ(windFn, Math.max(0, p.y), tmpWind);
      const lateShear = Math.max(0, Math.min(1, (ageNorm - 0.15) / 0.85));
      const sxDir = p.vx * (1.0 - 0.55 * lateShear) + tmpWind[0] * 0.65 * lateShear;
      const syDir = p.vy * (1.0 - 0.55 * lateShear) + Math.max(0.3, p.buoyancy * 0.6) * lateShear;
      const szDir = p.vz * (1.0 - 0.55 * lateShear) + tmpWind[1] * 0.65 * lateShear;
      const sLen = Math.hypot(sxDir, syDir, szDir);
      const vdx = sLen > 1e-4 ? sxDir / sLen : 0;
      const vdy = sLen > 1e-4 ? syDir / sLen : 1;
      const vdz = sLen > 1e-4 ? szDir / sLen : 0;

      const vLen = Math.hypot(p.vx, p.vy, p.vz);
      const dynamicStretch = p.stretch * Math.min(1.0, vLen * 0.08) + (0.14 + 0.34 * lateShear) * (0.65 + 0.35 * p.stretch);

      const i4 = liveCount * 4;
      const i3 = liveCount * 3;
      centerRadiusArr[i4] = p.x;
      centerRadiusArr[i4 + 1] = p.y;
      centerRadiusArr[i4 + 2] = p.z;
      centerRadiusArr[i4 + 3] = radius;

      ageParamsArr[i4] = ageNorm;
      ageParamsArr[i4 + 1] = p.opacity;
      ageParamsArr[i4 + 2] = ember;
      ageParamsArr[i4 + 3] = p.seed;

      floorStyleArr[i4] = p.floorY;
      floorStyleArr[i4 + 1] = p.kind;
      floorStyleArr[i4 + 2] = Math.min(0.62, dynamicStretch);
      floorStyleArr[i4 + 3] = p.rot;

      velDirArr[i3] = vdx;
      velDirArr[i3 + 1] = vdy;
      velDirArr[i3 + 2] = vdz;

      liveCount++;
    }

    geo.instanceCount = liveCount;
    mesh.visible = liveCount > 0;
    if (liveCount > 0) {
      attrCenterRadius.needsUpdate = true;
      attrAgeParams.needsUpdate = true;
      attrFloorStyle.needsUpdate = true;
      attrVelDir.needsUpdate = true;
    }
  }

  function clear() {
    for (let i = 0; i < capacity; i++) puffs[i].active = false;
    geo.instanceCount = 0;
    mesh.visible = false;
  }

  function warmUp(renderer, camera) {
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

    const fwd = new THREE.Vector3();
    camera.updateMatrixWorld();
    camera.getWorldDirection(fwd);
    const pos = camera.position.clone().addScaledVector(fwd, 20.0);

    centerRadiusArr[0] = pos.x;
    centerRadiusArr[1] = pos.y;
    centerRadiusArr[2] = pos.z;
    centerRadiusArr[3] = 2.0;
    ageParamsArr[0] = 0.2;
    ageParamsArr[1] = 0.8;
    ageParamsArr[2] = 0.4;
    ageParamsArr[3] = 1.0;
    floorStyleArr[0] = -1e5;
    floorStyleArr[1] = 1.0;
    floorStyleArr[2] = 0.1;
    floorStyleArr[3] = 0.0;
    velDirArr[0] = 0;
    velDirArr[1] = 1;
    velDirArr[2] = 0;

    attrCenterRadius.needsUpdate = true;
    attrAgeParams.needsUpdate = true;
    attrFloorStyle.needsUpdate = true;
    attrVelDir.needsUpdate = true;
    const prevCount = geo.instanceCount;
    const prevVis = mesh.visible;
    geo.instanceCount = 1;
    mesh.visible = true;

    mat.uniforms.uHasDepth.value = 0.0;
    mat.uniforms.uSceneDepthTex.value = getDummyDepth1x1();
    const warmScene = new THREE.Scene();
    warmScene.add(mesh);
    renderer.setRenderTarget(dummyRT);
    renderer.render(warmScene, camera);
    group.add(mesh);

    geo.instanceCount = prevCount;
    mesh.visible = prevVis;
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    dummyRT.dispose();
  }

  function dispose() {
    baseQuad.dispose();
    geo.dispose();
    mat.dispose();
  }

  return {
    spawnVlsDeckSteam,
    spawnCanisterBackblast,
    spawnStagingPuff,
    spawnAcmWisp,
    update,
    clear,
    warmUp,
    group,
    dispose,
  };
}
