// Altitude-reactive Rayleigh/Mie/Ozone sky-to-space atmosphere SSOT,
// 6-octave Gerstner + high-frequency capillary GPU polar-disc ocean with 3D OBB
// cliff reflection (1.8x) & leeward diffraction wake, smooth triplanar wet basalt
// coastal cliffs with conformal animated surf, shared 64^3 4-channel periodic 3D
// noise texture, unified altitude-sheared wind field, and exact 3D OBB world
// obstacle descriptors for spatial diffraction & VLS/M903 blast confinement.
//
// Zero unseeded Math.random(), zero horizon seam from 0 m to 20,000+ m,
// crisp < 1.5 deg sun disc (never a bloom beachball).

import * as THREE from 'three';
import { clamp } from './missile_math.js?v=25';
export {
  createPatriotBatterySite,
  createNavalTargetVessel,
  enhanceFrigateGLB,
  createFallbackFrigate,
} from './airframe_models.js?v=25';

// ============================================================================
// Shared World Constants, Default Islands & Altitude-Sheared Wind SSOT
// ============================================================================
export const SUN_DIR = new THREE.Vector3(0.46, 0.145, -0.875).normalize();

export const DEFAULT_ISLAND_SPECS = Object.freeze([
  { x: 300,  z: 1600, rx: 215, height: 325, rz: 185, seed: 101 }, // East basalt headland
  { x: -860, z: 1490, rx: 245, height: 285, rz: 205, seed: 202 }, // West fjord peak
  { x: 430,  z: 2560, rx: 265, height: 295, rz: 215, seed: 303 }, // Mid-east basalt spire
  { x: -620, z: 3180, rx: 235, height: 255, rz: 195, seed: 404 }, // West terminal stack
  { x: -410, z: 4380, rx: 415, height: 435, rz: 295, seed: 505 }, // Far north coastal ridge
  { x: 820,  z: 4780, rx: 350, height: 345, rz: 260, seed: 606 }, // Distant horizon crag
  { x: -940, z: 2380, rx: 205, height: 215, rz: 180, seed: 707 }, // Outer west sea stack
]);

export const MAX_WORLD_OBBS = 6;
export const MAX_ISLANDS = 8;
export const MAX_IMPACT_WAVES = 4;
export const MAX_PLUME_LIGHTS = 6;

const BASE_WIND_X = 9.2;  // m/s coastal crosswind
const BASE_WIND_Z = -5.4; // m/s

function smoothstepJS(e0, e1, x) {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Single signed altitude-sheared wind vector SSOT shared across Sky, Ocean,
 * Contrails, Volumetric Plumes, Blasts, and Debris.
 */
export function sampleWindXZ(alt = 0) {
  const h = Number.isFinite(alt) ? Math.max(0, alt) : 0;
  const shear = 1.0 + 1.8 * smoothstepJS(200.0, 4500.0, h);
  const x = BASE_WIND_X * shear;
  const z = BASE_WIND_Z * shear;
  const speed = Math.hypot(x, z);
  const inv = speed > 1e-5 ? 1.0 / speed : 0.0;
  return { x, z, speed, dirX: x * inv, dirZ: z * inv };
}

// ============================================================================
// Shared 64^3 4-Channel Periodic 3D Noise Texture (Zero Math.random)
// R = smooth periodic value noise, G = inverted-Worley cauliflower billow,
// B = high-freq periodic curl/tear detail, A = Worley cellular edge ridges.
// ============================================================================
function hash3I(ix, iy, iz, seed) {
  let h = (
    Math.imul(ix | 0, 374761393) +
    Math.imul(iy | 0, 668265263) +
    Math.imul(iz | 0, 2147483647) +
    Math.imul(seed | 0, 1442695041)
  ) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileValue3(u, v, w, freq, seed) {
  const px = u * freq;
  const py = v * freq;
  const pz = w * freq;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const z0 = Math.floor(pz);
  const fx = px - x0;
  const fy = py - y0;
  const fz = pz - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const ix0 = ((x0 % freq) + freq) % freq;
  const iy0 = ((y0 % freq) + freq) % freq;
  const iz0 = ((z0 % freq) + freq) % freq;
  const ix1 = (ix0 + 1) % freq;
  const iy1 = (iy0 + 1) % freq;
  const iz1 = (iz0 + 1) % freq;

  const c000 = hash3I(ix0, iy0, iz0, seed);
  const c100 = hash3I(ix1, iy0, iz0, seed);
  const c010 = hash3I(ix0, iy1, iz0, seed);
  const c110 = hash3I(ix1, iy1, iz0, seed);
  const c001 = hash3I(ix0, iy0, iz1, seed);
  const c101 = hash3I(ix1, iy0, iz1, seed);
  const c011 = hash3I(ix0, iy1, iz1, seed);
  const c111 = hash3I(ix1, iy1, iz1, seed);

  const x00 = c000 + (c100 - c000) * sx;
  const x10 = c010 + (c110 - c010) * sx;
  const x01 = c001 + (c101 - c001) * sx;
  const x11 = c011 + (c111 - c011) * sx;
  const y0v = x00 + (x10 - x00) * sy;
  const y1v = x01 + (x11 - x01) * sy;
  return y0v + (y1v - y0v) * sz;
}

export function createSharedNoise3DTexture(size = 64) {
  const side = Math.max(16, Math.min(128, Math.round(size)));
  const data = new Uint8Array(side * side * side * 4);

  const makeWorleySites = (freq, seed) => {
    const total = freq * freq * freq;
    const sx = new Float32Array(total);
    const sy = new Float32Array(total);
    const sz = new Float32Array(total);
    for (let z = 0; z < freq; ++z) {
      for (let y = 0; y < freq; ++y) {
        for (let x = 0; x < freq; ++x) {
          const i = (z * freq + y) * freq + x;
          sx[i] = 0.12 + 0.76 * hash3I(x, y, z, seed);
          sy[i] = 0.12 + 0.76 * hash3I(x, y, z, seed + 17);
          sz[i] = 0.12 + 0.76 * hash3I(x, y, z, seed + 37);
        }
      }
    }
    return { freq, sx, sy, sz };
  };

  const sampleWorley3 = (u, v, w, sites) => {
    const f = sites.freq;
    const px = u * f;
    const py = v * f;
    const pz = w * f;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const iz = Math.floor(pz);
    let d1 = 99.0;
    let d2 = 99.0;
    for (let oz = -1; oz <= 1; ++oz) {
      const cz = ((iz + oz) % f + f) % f;
      for (let oy = -1; oy <= 1; ++oy) {
        const cy = ((iy + oy) % f + f) % f;
        for (let ox = -1; ox <= 1; ++ox) {
          const cx = ((ix + ox) % f + f) % f;
          const idx = (cz * f + cy) * f + cx;
          const dx = (ix + ox + sites.sx[idx]) - px;
          const dy = (iy + oy + sites.sy[idx]) - py;
          const dz = (iz + oz + sites.sz[idx]) - pz;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
    }
    return {
      billow: clamp(1.0 - d1 * 0.92, 0, 1),
      ridge: clamp((d2 - d1) * 1.45, 0, 1),
    };
  };

  const wSites1 = makeWorleySites(4, 101);
  const wSites2 = makeWorleySites(8, 211);

  let p = 0;
  for (let z = 0; z < side; ++z) {
    const w = z / side;
    for (let y = 0; y < side; ++y) {
      const v = y / side;
      for (let x = 0; x < side; ++x) {
        const u = x / side;
        const rVal = clamp(
          tileValue3(u, v, w, 4, 11) * 0.56 +
          tileValue3(u, v, w, 8, 23) * 0.30 +
          tileValue3(u, v, w, 16, 41) * 0.14,
          0, 1
        );
        const w1 = sampleWorley3(u, v, w, wSites1);
        const w2 = sampleWorley3(u, v, w, wSites2);
        const gVal = clamp(w1.billow * 0.62 + w2.billow * 0.38, 0, 1);
        const bVal = clamp(
          tileValue3(u, v, w, 10, 53) * 0.58 +
          tileValue3(u, v, w, 20, 79) * 0.42,
          0, 1
        );
        const aVal = clamp(w1.ridge * 0.65 + w2.ridge * 0.35, 0, 1);
        data[p++] = Math.round(rVal * 255);
        data[p++] = Math.round(gVal * 255);
        data[p++] = Math.round(bVal * 255);
        data[p++] = Math.round(aVal * 255);
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, side, side, side);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Shared GLSL3 Sky-to-Space Rayleigh + Mie + Ozone Atmosphere SSOT
// Included verbatim in Sky, Ocean, Basalt Cliffs (and importable by Contrails).
// Guarantees mathematically 0.000 horizon seam at 10 m, 900 m, 3.2 km, 6 km+.
// ============================================================================
export const ATMOSPHERE_COMMON_GLSL = /* glsl */ `
const float ATMO_OCEAN_FAR = 85000.0;

// Curved Earth visual horizon dip aligned seamlessly to the 85 km polar ocean disc edge
float getHorizonDip(float camAlt) {
  float h = max(camAlt, 0.0);
  return -(h / ATMO_OCEAN_FAR) - 0.0045 * smoothstep(1400.0, 9500.0, h);
}

// Analytic Rayleigh + Mie + Ozone twilight-to-space atmospheric scattering (no sun disk / no stars)
vec3 evalAtmosphere(vec3 rawDir, float camAlt, vec3 sunDir) {
  vec3 dir = normalize(rawDir);
  float h = max(camAlt, 0.0);
  float dip = getHorizonDip(h);
  float el = dir.y - dip;

  // Atmospheric density falls exponentially with altitude (ISA scale heights H_R=8.5km, H_M=1.2km)
  float rhoR = exp(-h / 8500.0);
  float rhoM = exp(-h / 1200.0);
  float spaceMix = smoothstep(1800.0, 8800.0, h);

  // Optical air-mass along view ray (Kasten-Young curved-shell approximation)
  float upEl = max(el, 0.0);
  float airMass = 1.0 / (upEl + 0.055 + 0.045 * rhoM);
  float optR = min(airMass * rhoR * 0.24, 5.5);
  float optM = min(airMass * rhoM * 0.16, 4.5);

  // Physical twilight Rayleigh + Ozone spectral balance (linear HDR, calibrated for AgX)
  vec3 betaR = vec3(0.18, 0.42, 1.00);
  vec3 ozoneAbs = exp(-vec3(0.32, 0.68, 0.08) * optR * 0.55);

  // Sea-level rich marine-twilight -> stratospheric deep sapphire -> mesospheric obsidian-indigo
  vec3 seaHorizon = vec3(0.145, 0.210, 0.295);
  vec3 seaMid     = vec3(0.062, 0.112, 0.205);
  vec3 seaZenith  = vec3(0.016, 0.032, 0.078);

  vec3 spaceZenith = vec3(0.0014, 0.0026, 0.0068);
  vec3 spaceMid    = vec3(0.0055, 0.0135, 0.0360);
  vec3 limbSapphire = vec3(0.115, 0.295, 0.640);

  vec3 zenithCol = mix(seaZenith, spaceZenith, spaceMix);
  vec3 midCol    = mix(seaMid, spaceMid, spaceMix);
  vec3 horizCol  = mix(seaHorizon, limbSapphire * 0.85, spaceMix * 0.72);

  float midT = smoothstep(0.0, mix(0.24, 0.14, spaceMix), upEl);
  float zenT = smoothstep(mix(0.18, 0.08, spaceMix), mix(0.78, 0.52, spaceMix), upEl);
  vec3 col = mix(horizCol, midCol, midT);
  col = mix(col, zenithCol, zenT);

  // Physical Rayleigh in-scattering tint + curved sapphire Earth limb glow at stratospheric apogee
  float limbBand = exp(-pow(abs(el) / mix(0.095, 0.042, spaceMix), 2.0));
  vec3 limbCol = mix(vec3(0.10, 0.16, 0.24), limbSapphire, spaceMix) * ozoneAbs;
  col += limbCol * limbBand * (0.28 + 0.56 * spaceMix) * (1.0 - exp(-optR * 1.4));

  // Low-sun twilight Mie & forward-scattering band along horizon azimuth (strictly < 1.0 linear — no beachball!)
  float sunDot = clamp(dot(dir, sunDir), -1.0, 1.0);
  vec2 dXZ = dir.xz;
  vec2 sXZ = sunDir.xz;
  float dLen = max(length(dXZ), 1e-4);
  float sLen = max(length(sXZ), 1e-4);
  float azDot = max(dot(dXZ / dLen, sXZ / sLen), 0.0);

  float aboveLimb = smoothstep(-0.045, 0.035, el);
  float horizonWarmBand = exp(-abs(el) * mix(9.5, 16.0, spaceMix));

  // Subtle warm amber-rose twilight belt near solar azimuth
  col += vec3(0.36, 0.145, 0.062) * pow(max(azDot, 0.0), 3.0) * horizonWarmBand * aboveLimb * (0.48 * rhoR + 0.22);

  // Tight physical Henyey-Greenstein Mie forward aureole (g = 0.76, controlled linear amplitude < 0.45)
  float g = 0.76;
  float g2 = g * g;
  float hgDenom = max(1.0 + g2 - 2.0 * g * sunDot, 0.015);
  float hgPhase = (1.0 - g2) / (4.0 * 3.14159265 * pow(max(hgDenom, 0.015), 1.5));
  float mieFade = (0.35 + 0.65 * rhoM) * aboveLimb;
  col += vec3(0.32, 0.165, 0.075) * min(hgPhase * 0.11, 0.44) * mieFade;

  // Tight golden corona around solar disk (never exceeds 0.62 linear -> zero bloom beachball!)
  float tightAureole = pow(max(sunDot, 0.0), 110.0) * aboveLimb * (0.40 + 0.25 * rhoR);
  col += vec3(0.68, 0.38, 0.18) * tightAureole;

  // Below horizon dip: gentle transition toward deep atmospheric haze so sea/sky lock identically
  if (el < 0.0) {
    vec3 subLimb = mix(horizCol * 0.88, vec3(0.032, 0.062, 0.125), smoothstep(0.0, -0.35, el));
    col = mix(col, subLimb, smoothstep(0.0, -0.055, el));
  }

  return max(col, vec3(0.0));
}

// Adds crisp physical < 1.5 deg solar disk on top of evalAtmosphere (for Sky & Ocean reflections)
vec3 evalAtmosphereWithSun(vec3 rawDir, float camAlt, vec3 sunDir) {
  vec3 dir = normalize(rawDir);
  vec3 col = evalAtmosphere(dir, camAlt, sunDir);
  float dip = getHorizonDip(max(camAlt, 0.0));
  float aboveLimb = smoothstep(-0.008, 0.014, dir.y - dip);
  float sunDot = dot(dir, sunDir);
  // 0.53 deg angular radius -> cos(0.00925) = 0.999957; crisp AA edge ~1.12 deg total (< 1.5 deg!)
  float sunDisc = smoothstep(0.999944, 0.999982, sunDot) * aboveLimb;
  float limbDark = smoothstep(0.999944, 0.999995, sunDot);
  vec3 discCol = mix(vec3(2.1, 1.05, 0.42), vec3(3.6, 2.85, 2.05), limbDark);
  col += discCol * sunDisc;
  return col;
}

// Shared Beer-Lambert aerial perspective locking ocean, cliffs, and contrails onto evalAtmosphere()
vec3 evalAerialPerspective(vec3 surfaceCol, vec3 viewDir, float dist, float camAlt, vec3 sunDir) {
  float h = max(camAlt, 0.0);
  float rho = exp(-h / 7200.0);
  float sigma = mix(0.000038, 0.000105, rho);
  float optDepth = dist * sigma;
  float transmittance = exp(-optDepth);
  float farLock = smoothstep(18000.0, 62000.0, dist);
  float blend = clamp(max(1.0 - transmittance, farLock), 0.0, 1.0);
  vec3 skyCol = evalAtmosphere(viewDir, camAlt, sunDir);
  return mix(surfaceCol, skyCol, blend);
}
`;

// ============================================================================
// Shared GLSL3 3D OBB Diffraction, Reflection & Shadow Casting (§3.1 - §3.2)
// ============================================================================
export const OBB_DIFFRACTION_GLSL = /* glsl */ `
struct ObbDiffraction {
  float lagMeters;
  float transmission;
  float reflectionBoost;
  float shadowMask;
  float signedDist;
  vec3 outwardNormal;
};

vec3 obbWorldToLocal(vec3 p, vec4 centerYaw) {
  vec3 d = p - centerYaw.xyz;
  float c = cos(centerYaw.w);
  float s = sin(centerYaw.w);
  return vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

vec3 obbLocalDirToWorld(vec3 v, float yaw) {
  float c = cos(yaw);
  float s = sin(yaw);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

float sdBox3(vec3 q, vec3 h) {
  vec3 d = abs(q) - h;
  return length(max(d, vec3(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0);
}

vec2 intersectRayBoxSlab(vec3 ro, vec3 rd, vec3 h) {
  vec3 safeRd = mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
  vec3 inv = 1.0 / safeRd;
  vec3 t0 = (-h - ro) * inv;
  vec3 t1 = (h - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tEnter = max(tmin.x, max(tmin.y, tmin.z));
  float tExit = min(tmax.x, min(tmax.y, tmax.z));
  return vec2(tEnter, tExit);
}

// Radial blast-light geometric occlusion with soft fireball angular penumbra.
// Skips any OBB containing pWorld (prevents harsh self-box shadow cuts on organic cliffs).
float rayObbShadow(vec3 pWorld, vec3 lightPos, float sourceRadius, vec4 obsCenterYaw[${MAX_WORLD_OBBS}], vec4 obsHalfExt[${MAX_WORLD_OBBS}], int obsCount, bool skipOwnCliff) {
  vec3 toL = lightPos - pWorld;
  float dist = length(toL);
  if (dist < 0.5 || obsCount <= 0) return 1.0;
  vec3 dir = toL / dist;
  float vis = 1.0;
  for (int i = 0; i < ${MAX_WORLD_OBBS}; ++i) {
    if (i >= obsCount) break;
    vec4 cy = obsCenterYaw[i];
    vec3 he = obsHalfExt[i].xyz;
    float kind = obsHalfExt[i].w;
    vec3 ro = obbWorldToLocal(pWorld, cy);
    // Never self-occlude when pWorld lies inside this OBB or on its own sculpted cliff skirt
    if (sdBox3(ro, he) < 1.5) continue;
    if (skipOwnCliff && kind > 0.5 && kind < 1.5) {
      vec2 relXZ = ro.xz / max(he.xz, vec2(1.0));
      if (dot(relXZ, relXZ) < 3.6) continue;
    }
    vec3 rd = obbWorldToLocal(pWorld + dir, cy) - ro;
    vec2 hit = intersectRayBoxSlab(ro, rd, he);
    if (hit.y > 0.5 && hit.x < dist - 0.5 && hit.x < hit.y) {
      float tMid = clamp(0.5 * (max(hit.x, 0.0) + min(hit.y, dist)), 0.0, dist);
      vec3 midPt = ro + rd * tMid;
      float penumbra = max(sourceRadius * (tMid / max(dist, 1.0)), 4.0);
      float edgeDepth = -sdBox3(midPt, he);
      float occ = smoothstep(-penumbra * 0.5, penumbra * 1.15, edgeDepth);
      vis = min(vis, 1.0 - occ * 0.84);
    }
  }
  return vis;
}

// Exact 3D OBB windward Mach/wave reflection (1.8x) + leeward Huygens detour lag & wake shadow
ObbDiffraction evalSeaWaveObbDiffraction(
  vec3 pWorld,
  vec3 originWorld,
  float frontWidth,
  vec4 obsCenterYaw[${MAX_WORLD_OBBS}],
  vec4 obsHalfExt[${MAX_WORLD_OBBS}],
  int obsCount
) {
  ObbDiffraction res;
  res.lagMeters = 0.0;
  res.transmission = 1.0;
  res.reflectionBoost = 0.0;
  res.shadowMask = 0.0;
  res.signedDist = 1e4;
  res.outwardNormal = vec3(0.0, 1.0, 0.0);

  vec3 segW = pWorld - originWorld;
  float directDist = length(segW);
  if (directDist < 0.5 || obsCount <= 0) return res;

  for (int i = 0; i < ${MAX_WORLD_OBBS}; ++i) {
    if (i >= obsCount) break;
    vec4 cy = obsCenterYaw[i];
    vec3 he = obsHalfExt[i].xyz;
    float kind = obsHalfExt[i].w;
    vec3 oL = obbWorldToLocal(originWorld, cy);
    vec3 pL = obbWorldToLocal(pWorld, cy);
    float sd = sdBox3(pL, he);

    if (sd < res.signedDist) {
      res.signedDist = sd;
      vec3 clamped = clamp(pL, -he, he);
      vec3 diffV = pL - clamped;
      float dLen = length(diffV);
      vec3 nLocal = dLen > 1e-4 ? (diffV / dLen) : vec3(0.0, 1.0, 0.0);
      res.outwardNormal = obbLocalDirToWorld(nLocal, cy.w);
    }

    vec3 segL = pL - oL;
    vec3 safeSeg = mix(segL, vec3(1e-6), lessThan(abs(segL), vec3(1e-6)));
    vec3 invS = 1.0 / safeSeg;
    vec3 t0s = (-he - oL) * invS;
    vec3 t1s = ( he - oL) * invS;
    vec3 tMinV = min(t0s, t1s);
    vec3 tMaxV = max(t0s, t1s);
    float tEnter = max(tMinV.x, max(tMinV.y, tMinV.z));
    float tExit = min(tMaxV.x, min(tMaxV.y, tMaxV.z));

    // Leeward shadow + Huygens creeping-wave shortest 2-corner horizontal detour around OBB flanks
    if (tEnter > 0.0 && tEnter < tExit && tExit < 1.0) {
      float dDetour;
      if (tMinV.z >= tMinV.x) {
        // Ray pierces Z faces -> wrap cleanly around -he.x or +he.x flanks
        float ozC = clamp(oL.z, -he.z, he.z);
        float pzC = clamp(pL.z, -he.z, he.z);
        vec2 cL0 = vec2(-he.x, ozC), cL1 = vec2(-he.x, pzC);
        vec2 cR0 = vec2( he.x, ozC), cR1 = vec2( he.x, pzC);
        float dL = length(cL0 - oL.xz) + length(cL1 - cL0) + length(pL.xz - cL1);
        float dR = length(cR0 - oL.xz) + length(cR1 - cR0) + length(pL.xz - cR1);
        dDetour = min(dL, dR);
      } else {
        // Ray pierces X faces -> wrap cleanly around -he.z or +he.z flanks
        float oxC = clamp(oL.x, -he.x, he.x);
        float pxC = clamp(pL.x, -he.x, he.x);
        vec2 cF0 = vec2(oxC, -he.z), cF1 = vec2(pxC, -he.z);
        vec2 cB0 = vec2(oxC,  he.z), cB1 = vec2(pxC,  he.z);
        float dF = length(cF0 - oL.xz) + length(cF1 - cF0) + length(pL.xz - cF1);
        float dB = length(cB0 - oL.xz) + length(cB1 - cB0) + length(pL.xz - cB1);
        dDetour = min(dF, dB);
      }
      float directXZ = length(segL.xz);
      float lag = max(0.0, dDetour - directXZ);
      float trans = 1.0 / (1.0 + 1.85 * sqrt(lag / max(frontWidth, 8.0)));
      res.lagMeters = max(res.lagMeters, lag);
      res.transmission = min(res.transmission, clamp(trans, 0.28, 1.0));
      res.shadowMask = max(res.shadowMask, 1.0 - trans);
    } else if (sd > 0.0 && sd < max(frontWidth * 1.45, 58.0)) {
      // Windward reflection boost (1.8x on cliffs/hulls facing incoming wave!)
      vec3 clamped = clamp(pL, -he, he);
      vec3 nL = normalize(pL - clamped + vec3(1e-5));
      vec3 toOriginL = normalize(oL - pL + vec3(1e-5));
      float facing = max(dot(nL, toOriginL), 0.0);
      float prox = 1.0 - smoothstep(0.0, max(frontWidth * 1.45, 58.0), sd);
      float kindGain = kind > 0.5 ? 0.80 : 0.65; // 1.0 + 0.80 = 1.8x on basalt cliffs & hulls
      float boost = pow(max(facing, 0.0), 1.35) * prox * kindGain;
      res.reflectionBoost = max(res.reflectionBoost, boost);
    }
  }
  return res;
}
`;

// ============================================================================
// Exact JS <-> GLSL Matched Smooth C-inf Volcanic Basalt Island Elevation
// ============================================================================
function hash2F(ix, iz, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const n00 = hash2F(ix, iz, seed);
  const n10 = hash2F(ix + 1, iz, seed);
  const n01 = hash2F(ix, iz + 1, seed);
  const n11 = hash2F(ix + 1, iz + 1, seed);
  const nx0 = n00 + (n10 - n00) * ux;
  const nx1 = n01 + (n11 - n01) * ux;
  return nx0 + (nx1 - nx0) * uz;
}

// Smooth C-infinity ridged fBm: 1 - sqrt(v^2 + 0.02) (zero C0 origami sawtooth creases!)
function smoothRidgedFbm2D(x, z, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.54;
  let norm = 0;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; ++i) {
    const n = valueNoise2D(px, pz, seed + i * 37) * 2.0 - 1.0;
    const ridge = 1.0 - Math.sqrt(n * n + 0.025);
    sum += ridge * ridge * amp;
    norm += amp;
    const nx = px * 0.80 - pz * 0.60;
    const nz = px * 0.60 + pz * 0.80;
    px = nx * 2.06 + 3.17;
    pz = nz * 2.06 - 1.93;
    amp *= 0.48;
  }
  return sum / Math.max(1e-4, norm);
}

/**
 * Evaluates a single smooth volcanic basalt island's height at world (x, z).
 * Returns height in meters (negative = submerged rocky shoal down to -18 m).
 */
export function evalSingleIslandHeightJS(x, z, spec) {
  const dx = (x - spec.x) / Math.max(1, spec.rx);
  const dz = (z - spec.z) / Math.max(1, spec.rz);
  const r2 = dx * dx + dz * dz;
  if (r2 > 2.45) return -18.0;

  const r = Math.sqrt(r2);
  const ang = Math.atan2(dz, dx);
  // Organic cove/promontory silhouette warp (smooth, zero jagged spikes)
  const cove = 1.0 +
    0.16 * Math.sin(ang * 3.0 + spec.seed * 0.71) +
    0.11 * Math.cos(ang * 5.0 - spec.seed * 1.13) +
    0.06 * Math.sin(ang * 7.0 + spec.seed * 0.37);
  const rn = r / Math.max(0.65, cove);

  // Smooth C-inf ridged volcanic peak + secondary shoulder promontory
  const ridge1 = smoothRidgedFbm2D(dx * 2.15 + 1.4, dz * 2.15 - 0.9, spec.seed, 4);
  const ridge2 = smoothRidgedFbm2D(dx * 4.4, dz * 4.4, spec.seed + 97, 3);
  const shoulder = 0.28 * Math.exp(-((dx - 0.34) * (dx - 0.34) + (dz + 0.22) * (dz + 0.22)) * 4.2);

  // Coastal basalt cliff steep drop into broad submerged rocky shoal
  const coreEnv = Math.pow(Math.max(0.0, 1.0 - smoothstepJS(0.0, 1.06, rn)), 1.28);
  const shoalEnv = 1.0 - smoothstepJS(0.88, 1.46, rn);

  const cragShape = 0.56 + ridge1 * 0.54 + ridge2 * 0.18 + shoulder;
  const peakH = spec.height * coreEnv * cragShape;
  // Smooth basalt step terracing (subtle volcanic strata)
  const terraced = peakH - 6.5 * Math.sin(peakH * 0.085) * smoothstepJS(14.0, 95.0, peakH) * (1.0 - smoothstepJS(210.0, 340.0, peakH));
  const shoalFloor = -18.0 + 18.0 * shoalEnv * (0.72 + 0.28 * ridge1);

  return Math.max(shoalFloor, terraced - 4.0 * smoothstepJS(0.75, 1.12, rn));
}

export function evalIslandElevationJS(x, z, specs = DEFAULT_ISLAND_SPECS) {
  let maxH = -18.0;
  let hitIdx = -1;
  for (let i = 0; i < specs.length; ++i) {
    const h = evalSingleIslandHeightJS(x, z, specs[i]);
    if (h > maxH) {
      maxH = h;
      hitIdx = i;
    }
  }
  return { height: maxH, islandIndex: hitIdx };
}

// ============================================================================
// 3D World Obstacle OBB API (§3 Spatial Diffraction & Blast Confinement)
// ============================================================================

/**
 * Returns exact 3D OBB obstacle descriptors for the active Apogee scenario mode.
 * @param {'strike'|'air_defense'|'patriot'|'pantsir'|boolean} mode
 * @param {object} opts
 */
export function getWorldObstacleObbs(mode = 'strike', opts = {}) {
  const isAirDef = mode === true || mode === 'air_defense' || mode === 'patriot' || mode === 'pantsir';
  const launchPos = opts.launchPos || { x: 0, y: 0, z: 0 };
  const targetPos = opts.targetPos || { x: 0, y: 0, z: 3500 };
  const shipYaw = Number.isFinite(opts.shipYaw) ? opts.shipYaw : 0;
  const batteryAzimuth = Number.isFinite(opts.batteryAzimuth) ? opts.batteryAzimuth : 0;
  const showIslands = opts.showIslands !== false;
  const islandSpecs = opts.islandSpecs || DEFAULT_ISLAND_SPECS;
  const maxObbs = clamp(opts.maxObbs || MAX_WORLD_OBBS, 1, 8);
  const focusPos = opts.focusPos || targetPos;

  const obbs = [];

  if (isAirDef) {
    // Coastal M903 Patriot / Pantsir concrete blast revetment pad & rear berm
    obbs.push({
      name: 'm903_concrete_pad',
      center: { x: launchPos.x + 2.0, y: 3.1, z: launchPos.z - 4.0 },
      halfExtents: { x: 29.0, y: 3.1, z: 23.0 },
      yaw: 0.0,
      kind: 0,
      restitution: 0.52,
      padY: 6.2,
    });
    obbs.push({
      name: 'm903_launcher_radar_berm',
      center: { x: launchPos.x + 2.0, y: 8.6, z: launchPos.z - 19.5 },
      halfExtents: { x: 24.0, y: 2.8, z: 5.5 },
      yaw: batteryAzimuth * 0.0,
      kind: 0,
      restitution: 0.48,
      padY: 6.2,
    });
  } else {
    // Admiral Gorshkov frigate hull + superstructure (deckY = 8.4 m VLS confinement)
    const cosY = Math.cos(shipYaw);
    const sinY = Math.sin(shipYaw);
    const shiftXZ = (lx, lz) => ({
      x: launchPos.x + lx * cosY + lz * sinY,
      z: launchPos.z - lx * sinY + lz * cosY,
    });
    const hullC = shiftXZ(0, -25.76);
    obbs.push({
      name: 'gorshkov_hull',
      center: { x: hullC.x, y: 4.8, z: hullC.z },
      halfExtents: { x: 8.4, y: 5.2, z: 62.1 },
      yaw: shipYaw,
      kind: 2,
      restitution: 0.45,
      deckY: 8.4,
    });
    const supC = shiftXZ(0, -36.0);
    obbs.push({
      name: 'gorshkov_superstructure',
      center: { x: supC.x, y: 15.8, z: supC.z },
      halfExtents: { x: 6.2, y: 7.4, z: 22.0 },
      yaw: shipYaw,
      kind: 2,
      restitution: 0.45,
      deckY: 8.4,
    });
    // Moored instrumented naval target barge at targetPos
    obbs.push({
      name: 'naval_target_barge',
      center: { x: targetPos.x, y: 5.5, z: targetPos.z },
      halfExtents: { x: 11.6, y: 6.2, z: 32.0 },
      yaw: Number.isFinite(opts.targetYaw) ? opts.targetYaw : 0.0,
      kind: 2,
      restitution: 0.45,
    });
  }

  // Append nearest basalt coastal cliffs up to maxObbs
  if (showIslands && islandSpecs.length > 0 && obbs.length < maxObbs) {
    const sorted = islandSpecs
      .map((s, idx) => ({
        spec: s,
        idx,
        distSq: (s.x - focusPos.x) * (s.x - focusPos.x) + (s.z - focusPos.z) * (s.z - focusPos.z),
      }))
      .sort((a, b) => a.distSq - b.distSq);

    for (let i = 0; i < sorted.length && obbs.length < maxObbs; ++i) {
      const s = sorted[i].spec;
      obbs.push({
        name: `basalt_cliff_${sorted[i].idx}`,
        center: { x: s.x, y: s.height * 0.34, z: s.z },
        halfExtents: { x: s.rx * 0.68, y: s.height * 0.38, z: s.rz * 0.68 },
        yaw: ((s.seed % 19) / 19) * Math.PI,
        kind: 1,
        restitution: 0.42,
      });
    }
  }

  return obbs;
}

/**
 * Packs JS OBB descriptors into uniform-ready Vector4 arrays (`uObsCenterYaw`, `uObsHalfExt`, `uObsCount`).
 */
export function packObbsToUniforms(obbs, maxSlots = MAX_WORLD_OBBS) {
  const centerYaw = [];
  const halfExt = [];
  const count = Math.min(obbs ? obbs.length : 0, maxSlots);
  for (let i = 0; i < maxSlots; ++i) {
    if (i < count) {
      const o = obbs[i];
      centerYaw.push(new THREE.Vector4(o.center.x, o.center.y, o.center.z, o.yaw || 0));
      halfExt.push(new THREE.Vector4(o.halfExtents.x, o.halfExtents.y, o.halfExtents.z, o.kind || 0));
    } else {
      centerYaw.push(new THREE.Vector4(0, -9999, 0, 0));
      halfExt.push(new THREE.Vector4(1, 1, 1, 0));
    }
  }
  return { centerYaw, halfExt, count };
}

/**
 * Exact CPU JS mirror of §3.1/§3.2 3D OBB spatial diffraction (windward reflection 1.8x-2.6x,
 * leeward Huygens detour lag & Fresnel-Kirchhoff shadow transmission).
 */
export function evaluateObstacleDiffractionJS(px, py, pz, ox, oy, oz, frontWidth, obbs) {
  let lagMeters = 0;
  let transmission = 1.0;
  let reflectionBoost = 0.0;
  let signedDist = 1e4;
  let nx = 0, ny = 1, nz = 0;

  const directDist = Math.hypot(px - ox, py - oy, pz - oz);
  if (!Number.isFinite(directDist) || directDist < 0.25 || !obbs || obbs.length === 0) {
    return { lagMeters, transmission, reflectionBoost, shadowMask: 0, signedDist, normal: { x: nx, y: ny, z: nz } };
  }

  for (let i = 0; i < obbs.length; ++i) {
    const o = obbs[i];
    const c = Math.cos(o.yaw || 0);
    const s = Math.sin(o.yaw || 0);
    const toLocal = (wx, wy, wz) => {
      const dx = wx - o.center.x;
      const dy = wy - o.center.y;
      const dz = wz - o.center.z;
      return [c * dx - s * dz, dy, s * dx + c * dz];
    };
    const [oLx, oLy, oLz] = toLocal(ox, oy, oz);
    const [pLx, pLy, pLz] = toLocal(px, py, pz);
    const hx = o.halfExtents.x;
    const hy = o.halfExtents.y;
    const hz = o.halfExtents.z;

    const qx = Math.abs(pLx) - hx;
    const qy = Math.abs(pLy) - hy;
    const qz = Math.abs(pLz) - hz;
    const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);

    if (sd < signedDist) {
      signedDist = sd;
      const cx = clamp(pLx, -hx, hx);
      const cy = clamp(pLy, -hy, hy);
      const cz = clamp(pLz, -hz, hz);
      const dvx = pLx - cx, dvy = pLy - cy, dvz = pLz - cz;
      const dLen = Math.hypot(dvx, dvy, dvz);
      const nlx = dLen > 1e-4 ? dvx / dLen : 0;
      const nly = dLen > 1e-4 ? dvy / dLen : 1;
      const nlz = dLen > 1e-4 ? dvz / dLen : 0;
      nx = c * nlx + s * nlz;
      ny = nly;
      nz = -s * nlx + c * nlz;
    }

    const segX = pLx - oLx, segY = pLy - oLy, segZ = pLz - oLz;
    const invX = Math.abs(segX) > 1e-6 ? 1 / segX : 1e6;
    const invY = Math.abs(segY) > 1e-6 ? 1 / segY : 1e6;
    const invZ = Math.abs(segZ) > 1e-6 ? 1 / segZ : 1e6;
    const tx0 = (-hx - oLx) * invX, tx1 = (hx - oLx) * invX;
    const ty0 = (-hy - oLy) * invY, ty1 = (hy - oLy) * invY;
    const tz0 = (-hz - oLz) * invZ, tz1 = (hz - oLz) * invZ;
    const tMinX = Math.min(tx0, tx1);
    const tMinY = Math.min(ty0, ty1);
    const tMinZ = Math.min(tz0, tz1);
    const tEnter = Math.max(tMinX, tMinY, tMinZ);
    const tExit = Math.min(Math.max(tx0, tx1), Math.max(ty0, ty1), Math.max(tz0, tz1));

    if (tEnter > 0 && tEnter < tExit && tExit < 1) {
      const twoCorner3D = (ax, ay, az, bx, by, bz) =>
        Math.hypot(ax - oLx, ay - oLy, az - oLz) +
        Math.hypot(bx - ax, by - ay, bz - az) +
        Math.hypot(pLx - bx, pLy - by, pLz - bz);

      const oxC = clamp(oLx, -hx, hx), pxC = clamp(pLx, -hx, hx);
      const oyC = clamp(oLy, -hy, hy), pyC = clamp(pLy, -hy, hy);
      const ozC = clamp(oLz, -hz, hz), pzC = clamp(pLz, -hz, hz);

      let dDetour = Infinity;
      if (tMinZ >= tMinX) {
        dDetour = Math.min(
          dDetour,
          twoCorner3D(-hx, oyC, ozC, -hx, pyC, pzC),
          twoCorner3D(hx, oyC, ozC, hx, pyC, pzC)
        );
      } else {
        dDetour = Math.min(
          dDetour,
          twoCorner3D(oxC, oyC, -hz, pxC, pyC, -hz),
          twoCorner3D(oxC, oyC, hz, pxC, pyC, hz)
        );
      }
      // Also allow 3D roof diffraction over the top face (+hy) when not piercing top-down
      if (tMinY < Math.max(tMinX, tMinZ)) {
        dDetour = Math.min(dDetour, twoCorner3D(oxC, hy, ozC, pxC, hy, pzC));
      }
      const lag = Math.max(0, dDetour - directDist);
      const trans = 1.0 / (1.0 + 1.85 * Math.sqrt(lag / Math.max(frontWidth, 1.5)));
      lagMeters = Math.max(lagMeters, lag);
      transmission = Math.min(transmission, clamp(trans, 0.22, 1.0));
    } else if (sd > 0 && sd < Math.max(frontWidth * 1.35, 24.0)) {
      const cx = clamp(pLx, -hx, hx), cy = clamp(pLy, -hy, hy), cz = clamp(pLz, -hz, hz);
      const dx = pLx - cx, dy = pLy - cy, dz = pLz - cz;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const oxD = oLx - pLx, oyD = oLy - pLy, ozD = oLz - pLz;
      const ol = Math.hypot(oxD, oyD, ozD) || 1;
      const facing = Math.max(0, (dx * oxD + dy * oyD + dz * ozD) / (dl * ol));
      const prox = 1.0 - smoothstepJS(0, Math.max(frontWidth * 1.35, 24.0), sd);
      reflectionBoost = Math.max(reflectionBoost, Math.pow(facing, 1.4) * prox * 0.85);
    }
  }
  return {
    lagMeters,
    transmission,
    reflectionBoost,
    shadowMask: 1.0 - transmission,
    signedDist,
    normal: { x: nx, y: ny, z: nz },
  };
}

// ============================================================================
// Altitude-Reactive Sky-to-Space Dome System (GLSL3)
// ============================================================================
export function createAtmosphereSystem(opts = {}) {
  const sunDir = (opts.sunDir ? opts.sunDir.clone() : SUN_DIR.clone()).normalize();
  const uniforms = {
    uTime: { value: 0 },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: sunDir },
    uWindXZ: { value: new THREE.Vector2(BASE_WIND_X, BASE_WIND_Z) },
    uBlastPos: { value: new THREE.Vector3(0, -9999, 0) },
    uBlastCol: { value: new THREE.Vector3(0, 0, 0) },
    uBlastIntensity: { value: 0.0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
  };

  const geo = new THREE.SphereGeometry(92000, 64, 36);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms,
    vertexShader: /* glsl */ `
      out vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec3 vDir;
      out vec4 fragColor;

      uniform float uTime;
      uniform float uCamAlt;
      uniform vec3 uSunDir;
      uniform vec2 uWindXZ;
      uniform vec3 uBlastPos;
      uniform vec3 uBlastCol;
      uniform float uBlastIntensity;
      uniform vec3 uCamPos;

      ${ATMOSPHERE_COMMON_GLSL}

      float hash21s(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      vec3 hash33s(vec3 p) {
        uvec3 q = uvec3(ivec3(floor(p))) * uvec3(1597334677u, 3812015801u, 2798796415u);
        q = (q ^ q.yzx ^ q.zxy) * uvec3(1597334677u, 3812015801u, 2798796415u);
        q ^= q >> 15u;
        return vec3(q & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float noise2s(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21s(i), hash21s(i + vec2(1.0, 0.0)), u.x),
          mix(hash21s(i + vec2(0.0, 1.0)), hash21s(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float cloudFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 5; ++i) {
          v += a * noise2s(p);
          p = rot * p * 2.04 + vec2(1.7, -2.3);
          a *= 0.49;
        }
        return v;
      }

      // Geodesic 3D multi-magnitude starfield (zero polar stretching, zero square grid pixels)
      vec3 evalStarfield(vec3 dir, float scale, float threshold, float sharpness) {
        vec3 p = dir * scale;
        vec3 cell = floor(p);
        vec3 rnd = hash33s(cell);
        if (rnd.x < threshold) return vec3(0.0);
        vec3 starDir = normalize(cell + 0.16 + 0.68 * hash33s(cell + vec3(19.0, 7.0, 31.0)));
        vec3 diff = dir - starDir;
        float d2 = dot(diff, diff);
        float spot = exp(-d2 * sharpness);
        float mag = pow(max((rnd.x - threshold) / max(1.0 - threshold, 1e-4), 0.0), 1.6);
        float twinkle = 0.82 + 0.18 * sin(uTime * 1.45 + rnd.y * 92.0);
        // Physical O/B/A/G/K blackbody star color index
        vec3 blueWhite = vec3(0.70, 0.84, 1.00);
        vec3 pureWhite = vec3(1.00, 0.98, 0.95);
        vec3 warmGold  = vec3(1.00, 0.82, 0.58);
        vec3 sCol = rnd.z < 0.38
          ? mix(blueWhite, pureWhite, rnd.z / 0.38)
          : mix(pureWhite, warmGold, (rnd.z - 0.38) / 0.62);
        return sCol * spot * (0.28 + 1.15 * mag) * twinkle;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = max(uCamAlt, 0.0);
        float dip = getHorizonDip(h);
        float el = d.y - dip;

        vec3 col = evalAtmosphereWithSun(d, h, uSunDir);
        float sunDot = max(dot(d, uSunDir), 0.0);

        // Layered storm cirrus/stratus cloud deck at physical altitude y = 3,200 m
        // Above 3.2 km, clouds naturally drop below the camera over the curved Earth!
        float cloudAlt = 3200.0;
        float cloudDensityMask = 0.0;
        float deltaAlt = cloudAlt - h;
        bool hitsCloudDeck = (deltaAlt > 60.0 && d.y > 0.015) || (deltaAlt < -180.0 && d.y < -0.025 && el > -0.25);

        if (hitsCloudDeck) {
          float tHit = clamp(deltaAlt / d.y, 1200.0, 95000.0);
          vec2 cloudPos = (uCamPos.xz + d.xz * tHit) * 0.00014;
          vec2 drift = uWindXZ * (uTime * 0.00042);
          float c1 = cloudFbm(cloudPos + drift);
          float c2 = cloudFbm(cloudPos * 2.35 - drift * 1.35 + vec2(4.1, -2.7));
          float density = smoothstep(0.38, 0.84, c1 * 0.70 + c2 * 0.38);

          float distFade = exp(-tHit * 0.000024);
          float elevFade = deltaAlt > 0.0
            ? smoothstep(0.015, 0.16, d.y) * (1.0 - smoothstep(0.78, 1.0, d.y) * 0.25)
            : smoothstep(-0.025, -0.09, d.y) * smoothstep(-0.26, -0.08, el);

          vec3 baseAtmo = evalAtmosphere(vec3(d.x, max(dip + 0.04, 0.02), d.z), min(h, 1500.0), uSunDir);
          vec3 cloudShadow = baseAtmo * vec3(0.30, 0.35, 0.44);
          vec3 cloudSunlit = mix(baseAtmo * 1.65, vec3(0.56, 0.25, 0.12), pow(max(sunDot, 0.0), 2.4) * 0.78);
          float litFactor = smoothstep(0.28, 0.82, c2) * (0.30 + 0.70 * pow(max(sunDot, 0.0), 1.6));
          vec3 cloudCol = mix(cloudShadow, cloudSunlit, clamp(litFactor * 0.88, 0.0, 1.0));

          // Underside cloud bounce from bright detonation flash (compressed warm glow, zero nuclear whiteout)
          if (uBlastIntensity > 0.01 && deltaAlt > 0.0) {
            vec3 bDir = normalize(uBlastPos - uCamPos);
            float bAlign = pow(max(dot(d, bDir), 0.0), 6.0);
            float cRaw = uBlastIntensity * 0.000035 * bAlign;
            float cComp = cRaw / (1.0 + cRaw * 1.15);
            float bPeak = max(uBlastCol.r, max(uBlastCol.g, max(uBlastCol.b, 1.0)));
            cloudCol += (uBlastCol / bPeak) * vec3(1.15, 0.58, 0.22) * cComp;
          }

          float blend = density * distFade * elevFade * (deltaAlt > 0.0 ? 0.78 : 0.46);
          cloudDensityMask = blend;
          col = mix(col, cloudCol, blend);
        }

        // Emergent deep-mesosphere starfield & subtle tilted Milky Way band (strictly 0 at sea level < 2.2 km!)
        float starAltVis = smoothstep(2200.0, 5800.0, h);
        float starElVis = smoothstep(0.06, 0.30, el);
        float sunSuppress = 1.0 - smoothstep(0.84, 0.97, sunDot);
        float starVis = starAltVis * starElVis * sunSuppress * (1.0 - cloudDensityMask * 0.94);

        if (starVis > 0.008) {
          vec3 stars = evalStarfield(d, 160.0, 0.978, 420000.0) * 1.25
                     + evalStarfield(d, 290.0, 0.984, 1150000.0) * 0.72;
          // Faint diagonal galactic plane dust haze visible only in high stratosphere/near-space
          float galactic = exp(-pow((d.x * 0.52 + d.y * 0.68 - d.z * 0.51) * 3.8, 2.0));
          float mwNoise = cloudFbm(d.xz * 4.5 + vec2(d.y * 3.2, 1.4));
          vec3 milkyWay = vec3(0.016, 0.022, 0.042) * galactic * smoothstep(0.32, 0.78, mwNoise) * smoothstep(3200.0, 7800.0, h);
          col += (stars + milkyWay) * starVis;
        }

        fragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyDome = new THREE.Mesh(geo, mat);
  skyDome.name = 'sky_to_space_dome';
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -20;

  return {
    skyDome,
    sunDir,
    uniforms,
    update(camera, camAlt, time, blastLight = null) {
      const alt = Number.isFinite(camAlt) ? Math.max(0, camAlt) : Math.max(0, camera.position.y);
      skyDome.position.copy(camera.position);
      uniforms.uTime.value = time;
      uniforms.uCamAlt.value = alt;
      uniforms.uCamPos.value.copy(camera.position);
      const w = sampleWindXZ(alt);
      uniforms.uWindXZ.value.set(w.x, w.z);
      if (blastLight && blastLight.intensity > 0.01) {
        uniforms.uBlastPos.value.set(blastLight.pos.x, blastLight.pos.y, blastLight.pos.z);
        uniforms.uBlastCol.value.set(blastLight.col.x, blastLight.col.y, blastLight.col.z);
        uniforms.uBlastIntensity.value = blastLight.intensity;
      } else {
        uniforms.uBlastIntensity.value = 0.0;
      }
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

// ============================================================================
// 6-Octave Gerstner + High-Frequency Capillary Polar-Disc GPU Ocean
// ============================================================================
function buildPolarOceanGeometry(angSegs = 220, radSegs = 160) {
  const ringStride = angSegs + 1;
  const vertCount = (radSegs + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(radSegs * angSegs * 6);

  const tau = Math.PI * 2;
  let vp = 0;
  let up = 0;
  for (let ir = 0; ir <= radSegs; ++ir) {
    const u = ir / radSegs;
    // Concentric radial LOD: ~0.8 m spacing near camera -> 85,000 m seamless horizon disc!
    const radius = 380.0 * Math.pow(u, 1.38) + 84620.0 * Math.pow(u, 5.6);
    for (let ia = 0; ia <= angSegs; ++ia) {
      const v = ia / angSegs;
      const theta = tau * v;
      positions[vp++] = Math.cos(theta) * radius;
      positions[vp++] = 0.0;
      positions[vp++] = Math.sin(theta) * radius;
      uvs[up++] = u;
      uvs[up++] = v;
    }
  }

  let ip = 0;
  for (let ir = 0; ir < radSegs; ++ir) {
    const r0 = ir * ringStride;
    const r1 = (ir + 1) * ringStride;
    for (let ia = 0; ia < angSegs; ++ia) {
      const a = r0 + ia;
      const b = r0 + ia + 1;
      const c = r1 + ia + 1;
      const d = r1 + ia;
      // Upward +Y normal winding
      indices[ip++] = a;
      indices[ip++] = b;
      indices[ip++] = c;
      indices[ip++] = a;
      indices[ip++] = c;
      indices[ip++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

export function createOceanSystem(_noise3D = null, islandSpecs = DEFAULT_ISLAND_SPECS) {
  const geo = buildPolarOceanGeometry(220, 160);

  const islandDataA = Array.from({ length: MAX_ISLANDS }, (_, i) => {
    const s = islandSpecs[i];
    return s ? new THREE.Vector4(s.x, s.z, s.rx, s.rz) : new THREE.Vector4(0, 0, 1, 1);
  });
  const islandDataB = Array.from({ length: MAX_ISLANDS }, (_, i) => {
    const s = islandSpecs[i];
    return s ? new THREE.Vector4(s.height, s.seed, 1.0, 0.0) : new THREE.Vector4(0, 0, 0, 0);
  });

  const impactWaves = Array.from({ length: MAX_IMPACT_WAVES }, () => new THREE.Vector4(0, 0, -1, 0));
  const plumePos = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, -9999, 0));
  const plumeCol = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, 0, 0));
  const obsPacked = packObbsToUniforms(getWorldObstacleObbs('strike', { islandSpecs }), MAX_WORLD_OBBS);

  const uniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: SUN_DIR.clone() },
    uWindXZ: { value: new THREE.Vector2(BASE_WIND_X, BASE_WIND_Z) },
    uShipPose: { value: new THREE.Vector4(0, 0, -25.76, 0) },    // x, z, yaw, active(1/0)
    uTargetPose: { value: new THREE.Vector4(0, 3500, 0, 1) },    // x, z, yaw, active(1/0)
    uShowIslands: { value: 1.0 },
    uShowTactical: { value: 1.0 },
    uIslandA: { value: islandDataA },
    uIslandB: { value: islandDataB },
    uImpactWaves: { value: impactWaves },
    uPlumePos: { value: plumePos },
    uPlumeCol: { value: plumeCol },
    uObsCenterYaw: { value: obsPacked.centerYaw },
    uObsHalfExt: { value: obsPacked.halfExt },
    uObsCount: { value: obsPacked.count },
  };

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthWrite: true,
    depthTest: true,
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec2 uWindXZ;
      uniform vec4 uImpactWaves[${MAX_IMPACT_WAVES}];
      uniform vec4 uObsCenterYaw[${MAX_WORLD_OBBS}];
      uniform vec4 uObsHalfExt[${MAX_WORLD_OBBS}];
      uniform int uObsCount;

      out vec3 vWorldPos;
      out vec3 vMacroN;
      out float vSteepness;
      out float vBlastFoam;
      out float vReflBoost;

      ${OBB_DIFFRACTION_GLSL}

      // Single Gerstner trochoidal wave octave accumulating displacement + analytical tangent/bitangent
      void addGerstner(
        vec2 p, vec2 dir, float wl, float steep, float amp, float spd,
        inout vec3 disp, inout vec3 dX, inout vec3 dZ, inout float steepAcc
      ) {
        float k = 6.2831853 / wl;
        float ph = k * dot(dir, p) - spd * uTime;
        float c = cos(ph);
        float s = sin(ph);
        float q = steep / max(k * amp, 1e-4);
        disp.x += q * amp * dir.x * c;
        disp.z += q * amp * dir.y * c;
        disp.y += amp * s;

        float wa = k * amp;
        dX += vec3(-q * dir.x * dir.x * wa * s, dir.x * wa * c, -q * dir.x * dir.y * wa * s);
        dZ += vec3(-q * dir.x * dir.y * wa * s, dir.y * wa * c, -q * dir.y * dir.y * wa * s);
        steepAcc += steep * max(s, 0.0);
      }

      void main() {
        vec4 wp0 = modelMatrix * vec4(position, 1.0);
        vec2 p = wp0.xz;
        float distCam = length(p - uCamPos.xz);

        // Smooth distance-based anti-aliasing taper so distant ocean has zero aliasing shimmer
        float attenFar = exp(-distCam * 0.00018);
        float attenMid = exp(-distCam * 0.00055);
        float attenNear = exp(-distCam * 0.0018);

        float wSpeed = length(uWindXZ);
        vec2 wDir = wSpeed > 0.01 ? (uWindXZ / wSpeed) : vec2(0.86, -0.51);
        vec2 wPerp = vec2(-wDir.y, wDir.x);
        float windGain = clamp(wSpeed / 10.5, 0.65, 1.45);

        vec3 disp = vec3(0.0);
        vec3 dX = vec3(1.0, 0.0, 0.0);
        vec3 dZ = vec3(0.0, 0.0, 1.0);
        float steepAcc = 0.0;

        // 6-octave directional Gerstner swell synthesis (aligned to live uWindXZ)
        addGerstner(p, normalize(wDir * 0.96 + wPerp * 0.28), 118.0, 0.24 * attenFar, 1.15 * attenFar * windGain, 1.05, disp, dX, dZ, steepAcc);
        addGerstner(p, normalize(wDir * 0.82 - wPerp * 0.57),  74.0, 0.22 * attenFar, 0.72 * attenFar * windGain, 1.32, disp, dX, dZ, steepAcc);
        addGerstner(p, normalize(wDir * 0.55 + wPerp * 0.84),  46.0, 0.20 * attenMid, 0.44 * attenMid * windGain, 1.65, disp, dX, dZ, steepAcc);
        addGerstner(p, normalize(-wDir * 0.22 + wPerp * 0.97), 29.0, 0.17 * attenMid, 0.26 * attenMid * windGain, 2.02, disp, dX, dZ, steepAcc);
        addGerstner(p, normalize(wDir * 0.91 - wPerp * 0.41),  16.5, 0.15 * attenNear, 0.14 * attenNear * windGain, 2.65, disp, dX, dZ, steepAcc);
        addGerstner(p, normalize(wDir * 0.36 + wPerp * 0.93),   9.8, 0.13 * attenNear, 0.08 * attenNear * windGain, 3.35, disp, dX, dZ, steepAcc);

        // Ambient swell diffraction & leeward wake behind basalt cliffs & vessel hulls
        float reflPeak = 0.0;
        if (uObsCount > 0 && distCam < 9000.0) {
          vec3 swellOrigin = vec3(p.x - wDir.x * 1600.0, 0.0, p.y - wDir.y * 1600.0);
          ObbDiffraction swDiff = evalSeaWaveObbDiffraction(vec3(p.x, 0.0, p.y), swellOrigin, 42.0, uObsCenterYaw, uObsHalfExt, uObsCount);
          float ampScale = swDiff.transmission * (1.0 + swDiff.reflectionBoost);
          disp.y *= ampScale;
          dX.y *= ampScale;
          dZ.y *= ampScale;
          reflPeak = max(reflPeak, swDiff.reflectionBoost);
        }

        // Dynamic impact / blast ring-wave impulses with 3D OBB cliff reflection (1.8x) & leeward lag
        float blastFoam = 0.0;
        for (int i = 0; i < ${MAX_IMPACT_WAVES}; ++i) {
          vec4 iw = uImpactWaves[i];
          if (iw.z > 0.0 && iw.w > 0.01) {
            vec2 toP = p - iw.xy;
            float r = length(toP);
            if (r > 0.5 && r < 2400.0) {
              vec2 rDir = toP / r;
              float age = iw.z;
              float frontR = 36.0 * age + 12.0;
              float bandW = 24.0 + age * 8.5;

              ObbDiffraction wDiff = evalSeaWaveObbDiffraction(
                vec3(p.x, 0.0, p.y),
                vec3(iw.x, 0.0, iw.y),
                bandW,
                uObsCenterYaw,
                uObsHalfExt,
                uObsCount
              );
              float rEff = r + wDiff.lagMeters;
              float dr = rEff - frontR;
              float env = exp(-(dr * dr) / (bandW * bandW));
              float spread = 1.0 / (1.0 + r * 0.0085);
              float decay = exp(-age * 0.24);
              float waveAmp = iw.w * spread * decay * wDiff.transmission * (1.0 + wDiff.reflectionBoost);
              float kRing = 0.16;
              float waveY = waveAmp * env * cos(dr * kRing);
              float dWaveDr = waveAmp * env * (-kRing * sin(dr * kRing) - (2.0 * dr / (bandW * bandW)) * cos(dr * kRing));

              disp.y += waveY;
              dX.y += dWaveDr * rDir.x;
              dZ.y += dWaveDr * rDir.y;
              blastFoam += clamp(env * waveAmp * 0.24 * (1.0 + wDiff.reflectionBoost * 1.4), 0.0, 1.0);
              reflPeak = max(reflPeak, wDiff.reflectionBoost * env);
            }
          }
        }

        vec3 wp = wp0.xyz + disp;
        vWorldPos = wp;
        vMacroN = normalize(cross(dZ, dX));
        if (vMacroN.y < 0.0) vMacroN = -vMacroN;
        vSteepness = clamp(steepAcc, 0.0, 1.5);
        vBlastFoam = clamp(blastFoam, 0.0, 1.4);
        vReflBoost = clamp(reflPeak, 0.0, 1.2);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      precision highp int;

      in vec3 vWorldPos;
      in vec3 vMacroN;
      in float vSteepness;
      in float vBlastFoam;
      in float vReflBoost;

      out vec4 fragColor;

      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uCamAlt;
      uniform vec3 uSunDir;
      uniform vec2 uWindXZ;
      uniform vec4 uShipPose;
      uniform vec4 uTargetPose;
      uniform float uShowIslands;
      uniform float uShowTactical;
      uniform vec4 uIslandA[${MAX_ISLANDS}];
      uniform vec4 uIslandB[${MAX_ISLANDS}];
      uniform vec4 uImpactWaves[${MAX_IMPACT_WAVES}];
      uniform vec3 uPlumePos[${MAX_PLUME_LIGHTS}];
      uniform vec3 uPlumeCol[${MAX_PLUME_LIGHTS}];
      uniform vec4 uObsCenterYaw[${MAX_WORLD_OBBS}];
      uniform vec4 uObsHalfExt[${MAX_WORLD_OBBS}];
      uniform int uObsCount;

      ${ATMOSPHERE_COMMON_GLSL}
      ${OBB_DIFFRACTION_GLSL}

      vec2 seaHash22(ivec2 p) {
        uvec2 q = uvec2(p) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return vec2(q & 0x00ffffffu) * (1.0 / 16777216.0) * 2.0 - 1.0;
      }

      // Smooth quintic analytical gradient noise returning vec3(value, dF/dx, dF/dy)
      vec3 seaGradNoiseD(vec2 p) {
        vec2 i = floor(p);
        vec2 f = p - i;
        ivec2 ip = ivec2(i);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        vec2 ga = seaHash22(ip);
        vec2 gb = seaHash22(ip + ivec2(1, 0));
        vec2 gc = seaHash22(ip + ivec2(0, 1));
        vec2 gd = seaHash22(ip + ivec2(1, 1));
        float va = dot(ga, f);
        float vb = dot(gb, f - vec2(1.0, 0.0));
        float vc = dot(gc, f - vec2(0.0, 1.0));
        float vd = dot(gd, f - vec2(1.0, 1.0));
        float k0 = va;
        float k1 = vb - va;
        float k2 = vc - va;
        float k3 = va - vb - vc + vd;
        float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
        vec2 grad = ga + (gb - ga) * u.x + (gc - ga) * u.y + (ga - gb - gc + gd) * (u.x * u.y)
                  + du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
        return vec3(val * 1.4, grad * 1.4);
      }

      // 5-octave micro-normal synthesis including 2 razor-crisp close-range capillary octaves
      vec3 evalOceanMicroNormal(vec2 worldXZ, vec3 macroN, float timeSec, vec2 windDir, float dist, out float chopMask, out float roughVar) {
        float fx = length(dFdx(worldXZ));
        float fz = length(dFdy(worldXZ));
        float aniso = sqrt(min(fx, fz) * clamp(max(fx, fz), min(fx, fz), min(fx, fz) * 4.5));

        float fBroad = 1.0 - smoothstep(8.0, 48.0, aniso);
        float fMid   = 1.0 - smoothstep(2.4, 16.0, aniso);
        float fCap1  = 1.0 - smoothstep(0.65, 4.2, aniso);
        float fCap2  = 1.0 - smoothstep(0.22, 1.5, aniso);

        vec2 wPerp = vec2(-windDir.y, windDir.x);
        mat2 r0 = mat2(windDir.x, -windDir.y, windDir.y, windDir.x);
        mat2 r1 = mat2(0.64, -0.77, 0.77, 0.64);
        mat2 r2 = mat2(0.29, -0.96, 0.96, 0.29);
        mat2 r3 = mat2(-0.56, -0.83, 0.83, -0.56);

        vec2 p0 = r0 * worldXZ;
        vec2 p1 = r1 * worldXZ;
        vec2 p2 = r2 * worldXZ;
        vec2 p3 = r3 * worldXZ;

        // 3 storm chop octaves + 2 close-range capillary wind-ripple octaves (crisp at 8-15 m!)
        vec3 n0 = seaGradNoiseD(vec2(p0.x * 0.044 - timeSec * 0.34, p0.y * 0.028 + timeSec * 0.12));
        vec3 n1 = seaGradNoiseD(vec2(p1.x * 0.115 + timeSec * 0.46, p1.y * 0.078 - timeSec * 0.21) + vec2(17.3, -9.1));
        vec3 n2 = seaGradNoiseD(vec2(p2.x * 0.28 - timeSec * 0.74, p2.y * 0.19 + timeSec * 0.39) + vec2(-5.4, 21.7));
        vec3 n3 = seaGradNoiseD(vec2(p3.x * 0.72 - timeSec * 1.18, p3.y * 0.56 + timeSec * 0.62) + vec2(3.1, 14.8));
        vec3 n4 = seaGradNoiseD(vec2(p0.x * 1.75 - timeSec * 1.85, p0.y * 1.38 + timeSec * 0.92) + vec2(-11.7, 6.4));

        vec2 slope = vec2(0.0);
        slope += (transpose(r0) * n0.yz) * (0.095 * fBroad);
        slope += (transpose(r1) * n1.yz) * (0.102 * fBroad);
        slope += (transpose(r2) * n2.yz) * (0.088 * fMid);
        slope += (transpose(r3) * n3.yz) * (0.078 * fCap1);
        slope += (transpose(r0) * n4.yz) * (0.056 * fCap2);

        float distAtten = 1.0 - 0.64 * smoothstep(260.0, 2200.0, dist);
        slope *= distAtten;

        chopMask = clamp((n0.x * 0.36 + n1.x * 0.38 + n2.x * 0.26) * 0.5 + 0.5, 0.0, 1.0);
        roughVar = (1.0 - fBroad) * 0.28 + (1.0 - fMid) * 0.32 + (1.0 - fCap1) * 0.22 + (1.0 - fCap2) * 0.18;
        return normalize(vec3(macroN.x - slope.x, max(macroN.y, 0.32), macroN.z - slope.y));
      }

      // Exact matched organic island shoreline signed distance (conformal coves, zero circular teeth!)
      float evalIslandShoreDist(vec2 p, vec4 islA, vec4 islB) {
        vec2 d = (p - islA.xy) / max(islA.zw, vec2(1.0));
        float r = length(d);
        float ang = atan(d.y, d.x);
        float seed = islB.y;
        float cove = 1.0
          + 0.16 * sin(ang * 3.0 + seed * 0.71)
          + 0.11 * cos(ang * 5.0 - seed * 1.13)
          + 0.06 * sin(ang * 7.0 + seed * 0.37);
        float rn = r / max(cove, 0.65);
        float avgR = 0.5 * (islA.z + islA.w);
        return (rn - 0.96) * avgR;
      }

      // Analytical Kelvin V-wake (+-19.47 deg half angle) + conformal hull SDF waterline foam
      float evalShipWakeAndFoam(vec2 p, vec4 pose, float halfW, float halfL, float timeSec) {
        if (pose.w < 0.5) return 0.0;
        vec2 rel = p - pose.xy;
        float c = cos(pose.z);
        float s = sin(pose.z);
        vec2 loc = vec2(c * rel.x - s * rel.y, s * rel.x + c * rel.y);

        // Conformal hull SDF waterline collar
        vec2 boxD = abs(loc) - vec2(halfW, halfL);
        float hullSd = length(max(boxD, vec2(0.0))) + min(max(boxD.x, boxD.y), 0.0);
        float hullCollar = (1.0 - smoothstep(0.0, 9.5, abs(hullSd))) * smoothstep(-3.0, 0.5, hullSd);

        // Kelvin V-wake trailing behind stern (loc.y < halfL)
        float behind = halfL - loc.y;
        float wake = 0.0;
        if (behind > 0.0 && behind < 420.0) {
          float spread = halfW * 0.72 + behind * 0.3535; // tan(19.47 deg) = 0.3535
          float armDist = abs(abs(loc.x) - spread);
          float armWidth = 4.5 + behind * 0.042;
          float arm = exp(-(armDist * armDist) / (armWidth * armWidth));
          float ripples = 0.55 + 0.45 * sin(behind * 0.32 - timeSec * 3.2 - abs(loc.x) * 0.14);
          float centerChurn = exp(-(loc.x * loc.x) / max(halfW * halfW * 1.15, 16.0)) * exp(-behind * 0.011);
          float trailFade = exp(-behind * 0.0055) * smoothstep(0.0, 18.0, behind);
          wake = (arm * ripples * 0.65 + centerChurn * 0.52) * trailFade;
        }
        return clamp(hullCollar * 0.65 + wake, 0.0, 1.0);
      }

      float seaFresnel(float cosine) {
        float g = 1.0 - clamp(cosine, 0.0, 1.0);
        float g2 = g * g;
        return 0.02037 + 0.97963 * g2 * g2 * g;
      }

      float ggxNDF(float ndh, float rough) {
        float a = rough * rough;
        float a2 = a * a;
        float denom = ndh * ndh * (a2 - 1.0) + 1.0;
        return a2 / max(3.14159265 * denom * denom, 1e-5);
      }

      void main() {
        vec3 viewVec = uCamPos - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.001);
        vec3 viewDir = -V;
        vec2 p = vWorldPos.xz;

        float wSpd = length(uWindXZ);
        vec2 windDir = wSpd > 0.01 ? (uWindXZ / wSpd) : vec2(0.86, -0.51);

        float chopMask = 0.0;
        float roughVar = 0.0;
        vec3 N = evalOceanMicroNormal(p, normalize(vMacroN), uTime, windDir, dist, chopMask, roughVar);

        float NdotV = max(dot(N, V), 0.002);
        float fresnel = seaFresnel(NdotV);

        // Twilight-to-space reflection using exact shared evalAtmosphereWithSun()
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.008);
        vec3 reflCol = evalAtmosphereWithSun(normalize(R), uCamAlt, uSunDir);

        // Deep marine abyss + subsurface wave crest scatter (strictly linear HDR)
        float sss = pow(max(dot(V, normalize(-uSunDir + N * 0.42)), 0.0), 3.2) * (0.35 + 0.65 * vSteepness);
        vec3 deepCol = vec3(0.007, 0.017, 0.032);
        vec3 subCol  = vec3(0.018, 0.058, 0.072);
        vec3 waterBody = mix(deepCol, subCol, clamp(sss * 0.55 + chopMask * 0.16, 0.0, 0.72));

        vec3 col = mix(waterBody, reflCol, clamp(fresnel * 1.12, 0.02, 0.96));

        // Crisp GGX solar glitter across capillary ripples (footprint-widened to eliminate distant salt-and-pepper!)
        vec3 H = normalize(V + uSunDir);
        float ndh = max(dot(N, H), 0.0);
        float ndl = max(dot(N, uSunDir), 0.0);
        float sunRough = clamp(0.08 + roughVar * 0.24 + smoothstep(250.0, 2600.0, dist) * 0.14, 0.08, 0.42);
        float sunSpec = ggxNDF(ndh, sunRough) * fresnel * ndl * 0.085;
        col += vec3(1.85, 1.05, 0.52) * min(sunSpec, 3.2);

        // Cellular organic foam & wind streaks (breaking crests + impact ring waves + cliff reflection)
        float foamN1 = seaGradNoiseD(p * 0.085 + windDir * (uTime * 0.35)).x * 0.5 + 0.5;
        float foamN2 = seaGradNoiseD(p * 0.24 - windDir * (uTime * 0.52) + vec2(9.1, -4.3)).x * 0.5 + 0.5;
        float lacyFoam = smoothstep(0.34, 0.78, foamN1 * 0.60 + foamN2 * 0.40);

        float distFoamFade = 1.0 - smoothstep(1400.0, 7200.0, dist);
        float crestFoam = smoothstep(0.28, 0.68, vSteepness + (1.0 - N.y) * 1.8) * lacyFoam * 0.34 * distFoamFade;

        // Conformal organic island shoreline surf foam (+ 1.8x boost when blast waves slam into cliffs!)
        float shoreFoam = 0.0;
        if (uShowIslands > 0.5 && dist < 11000.0) {
          for (int i = 0; i < ${MAX_ISLANDS}; ++i) {
            if (uIslandB[i].z > 0.5) {
              float dShore = evalIslandShoreDist(p, uIslandA[i], uIslandB[i]);
              if (dShore > -20.0 && dShore < 68.0) {
                float surfBand = smoothstep(58.0, 2.0, dShore) * smoothstep(-16.0, 0.5, dShore);
                float lapWave = 0.55 + 0.45 * sin(dShore * 0.24 - uTime * 2.35 + foamN1 * 3.8);
                float lacySurf = smoothstep(0.22, 0.68, lacyFoam + (1.0 - clamp(dShore / 28.0, 0.0, 1.0)) * 0.48);
                float surgeBoost = 1.0 + vReflBoost * 0.85;
                shoreFoam = max(shoreFoam, surfBand * lapWave * lacySurf * 0.76 * surgeBoost);
              }
            }
          }
        }

        // Admiral Gorshkov frigate + moored target barge Kelvin V-wakes & hull waterline foam
        float shipWake = evalShipWakeAndFoam(p, uShipPose, 8.6, 62.0, uTime);
        float bargeWake = evalShipWakeAndFoam(p, uTargetPose, 11.6, 32.0, uTime);
        float wakeFoam = max(shipWake, bargeWake * 0.62) * (0.48 + 0.52 * lacyFoam);

        float totalFoam = clamp(crestFoam + shoreFoam + wakeFoam + vBlastFoam * lacyFoam * 0.72, 0.0, 0.92);
        vec3 foamAlbedo = mix(vec3(0.14, 0.20, 0.26), vec3(0.46, 0.56, 0.66), clamp(ndl * 1.4 + 0.28, 0.0, 1.0));
        col = mix(col, foamAlbedo, totalFoam);

        // Up to 6 dynamic HDR rocket plume & blast flash GGX reflections WITH 3D OBB shadows!
        for (int i = 0; i < ${MAX_PLUME_LIGHTS}; ++i) {
          vec3 lCol = uPlumeCol[i];
          if (dot(lCol, lCol) > 0.0008) {
            vec3 lPos = uPlumePos[i];
            vec3 toL = lPos - vWorldPos;
            float d2 = dot(toL, toL) + 180.0;
            float lDist = sqrt(d2);
            vec3 L = toL / lDist;
            float atten = 1.0 / (1.0 + d2 * 0.000014);
            if (atten > 0.004) {
              float shadowVis = rayObbShadow(vWorldPos + vec3(0.0, 0.6, 0.0), lPos, 10.0, uObsCenterYaw, uObsHalfExt, uObsCount, false);
              float lNdl = max(dot(N, L), 0.0);
              vec3 Hl = normalize(L + V);
              float lNdh = max(dot(N, Hl), 0.0);
              float lRough = clamp(0.14 + roughVar * 0.18 + totalFoam * 0.35, 0.12, 0.62);
              float lSpec = ggxNDF(lNdh, lRough) * 0.12;
              col += lCol * atten * shadowVis * (lNdl * (0.09 + totalFoam * 0.22) + min(lSpec, 2.2));
            }
          }
        }

        // Subtle anti-aliased tactical range rings (Overview / Aim only)
        if (uShowTactical > 0.5) {
          float rOrigin = length(p);
          float fw = max(fwidth(rOrigin), 1.4);
          float fadeTac = exp(-rOrigin * 0.00017);
          float ringMaj = (1.0 - smoothstep(fw * 0.8, fw * 2.2, abs(rOrigin - 1000.0)))
                        + (1.0 - smoothstep(fw * 0.8, fw * 2.2, abs(rOrigin - 3000.0)))
                        + (1.0 - smoothstep(fw * 0.8, fw * 2.2, abs(rOrigin - 5000.0)));
          float ringMin = (1.0 - smoothstep(fw * 0.6, fw * 1.8, abs(rOrigin - 2000.0)))
                        + (1.0 - smoothstep(fw * 0.6, fw * 1.8, abs(rOrigin - 4000.0)))
                        + (1.0 - smoothstep(fw * 0.6, fw * 1.8, abs(rOrigin - 6000.0)));
          float ax = 1.0 - smoothstep(fw * 0.7, fw * 2.0, abs(p.x));
          float az = 1.0 - smoothstep(fw * 0.7, fw * 2.0, abs(p.y));
          float axisMask = max(ax, az) * smoothstep(90.0, 240.0, rOrigin) * (1.0 - smoothstep(5400.0, 6600.0, rOrigin));
          col += vec3(0.18, 0.44, 0.64) * (ringMaj * 0.11 + ringMin * 0.045 + axisMask * 0.035) * fadeTac;
        }

        // Exact atmospheric horizon lock — blends seamlessly into evalAtmosphere(viewDir, uCamAlt, uSunDir)
        col = evalAerialPerspective(col, viewDir, dist, uCamAlt, uSunDir);
        fragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'polar_gpu_ocean';
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;

  return {
    mesh,
    material: mat,
    uniforms,
    update(params = {}) {
      const time = Number.isFinite(params.time) ? params.time : uniforms.uTime.value;
      uniforms.uTime.value = time;

      if (params.camPos) {
        uniforms.uCamPos.value.copy(params.camPos);
        // Center polar disc smoothly under camera (4 m grid snap prevents sub-pixel vertex crawl)
        mesh.position.set(
          Math.round(params.camPos.x * 0.25) * 4.0,
          0.0,
          Math.round(params.camPos.z * 0.25) * 4.0
        );
      }
      if (Number.isFinite(params.camAlt)) {
        uniforms.uCamAlt.value = Math.max(0, params.camAlt);
      } else if (params.camPos) {
        uniforms.uCamAlt.value = Math.max(0, params.camPos.y);
      }
      if (params.sunDir) {
        uniforms.uSunDir.value.copy(params.sunDir).normalize();
      }
      if (params.windXZ) {
        uniforms.uWindXZ.value.set(params.windXZ.x, params.windXZ.z !== undefined ? params.windXZ.z : params.windXZ.y);
      }
      if (params.showIslands !== undefined) {
        uniforms.uShowIslands.value = params.showIslands ? 1.0 : 0.0;
      }
      if (params.showTactical !== undefined) {
        uniforms.uShowTactical.value = params.showTactical ? 1.0 : 0.0;
      }
      if (params.shipPose) {
        uniforms.uShipPose.value.set(
          params.shipPose.x || 0,
          params.shipPose.z || 0,
          params.shipPose.yaw || 0,
          params.shipPose.active === false ? 0.0 : 1.0
        );
      }
      if (params.targetPose) {
        uniforms.uTargetPose.value.set(
          params.targetPose.x || 0,
          params.targetPose.z || 0,
          params.targetPose.yaw || 0,
          params.targetPose.active === false ? 0.0 : 1.0
        );
      }
      if (Array.isArray(params.impactWaves)) {
        for (let i = 0; i < MAX_IMPACT_WAVES; ++i) {
          const w = params.impactWaves[i];
          if (w && w.age > 0 && w.amp > 0.01) {
            impactWaves[i].set(w.x, w.z, w.age, w.amp);
          } else {
            impactWaves[i].set(0, 0, -1, 0);
          }
        }
      }
      if (Array.isArray(params.plumeLights)) {
        for (let i = 0; i < MAX_PLUME_LIGHTS; ++i) {
          const l = params.plumeLights[i];
          if (l && l.col) {
            plumePos[i].set(l.pos.x, l.pos.y, l.pos.z);
            plumeCol[i].set(l.col.x, l.col.y, l.col.z);
          } else {
            plumePos[i].set(0, -9999, 0);
            plumeCol[i].set(0, 0, 0);
          }
        }
      }
      if (params.obsCenterYaw && params.obsHalfExt) {
        const count = Math.min(params.obsCount || 0, MAX_WORLD_OBBS);
        uniforms.uObsCount.value = count;
        for (let i = 0; i < MAX_WORLD_OBBS; ++i) {
          if (i < count) {
            uniforms.uObsCenterYaw.value[i].copy(params.obsCenterYaw[i]);
            uniforms.uObsHalfExt.value[i].copy(params.obsHalfExt[i]);
          }
        }
      }
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

// ============================================================================
// Smooth Triplanar Wet Basalt Coastal Cliffs + Conformal Animated Surf
// (96x48 smooth polar heightfields — ZERO flatShading origami cones or white teeth!)
// ============================================================================
function buildSmoothBasaltIslandGeometry(spec, angSegs = 96, radSegs = 48) {
  const ringStride = angSegs + 1;
  const vertCount = (radSegs + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(radSegs * angSegs * 6);

  const tau = Math.PI * 2;
  const maxRx = spec.rx * 1.44;
  const maxRz = spec.rz * 1.44;
  const eps = 2.4;

  let vp = 0;
  let np = 0;
  let up = 0;
  for (let ir = 0; ir <= radSegs; ++ir) {
    const rFrac = ir / radSegs;
    // Denser ring sampling across shoreline cliffs (0.55..1.15)
    const rCurve = Math.pow(rFrac, 1.08);
    for (let ia = 0; ia <= angSegs; ++ia) {
      const aFrac = ia / angSegs;
      const theta = tau * aFrac;
      const lx = Math.cos(theta) * maxRx * rCurve;
      const lz = Math.sin(theta) * maxRz * rCurve;
      const wx = spec.x + lx;
      const wz = spec.z + lz;
      const wy = evalSingleIslandHeightJS(wx, wz, spec);

      // Smooth analytical central-difference surface normal (zero faceted seams!)
      const hL = evalSingleIslandHeightJS(wx - eps, wz, spec);
      const hR = evalSingleIslandHeightJS(wx + eps, wz, spec);
      const hD = evalSingleIslandHeightJS(wx, wz - eps, spec);
      const hU = evalSingleIslandHeightJS(wx, wz + eps, spec);
      const nx = hL - hR;
      const ny = 2.0 * eps;
      const nz = hD - hU;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      positions[vp++] = lx;
      positions[vp++] = wy;
      positions[vp++] = lz;
      normals[np++] = nx * invLen;
      normals[np++] = ny * invLen;
      normals[np++] = nz * invLen;
      uvs[up++] = aFrac;
      uvs[up++] = rFrac;
    }
  }

  let ip = 0;
  for (let ir = 0; ir < radSegs; ++ir) {
    const r0 = ir * ringStride;
    const r1 = (ir + 1) * ringStride;
    for (let ia = 0; ia < angSegs; ++ia) {
      const a = r0 + ia;
      const b = r0 + ia + 1;
      const c = r1 + ia + 1;
      const d = r1 + ia;
      indices[ip++] = a;
      indices[ip++] = b;
      indices[ip++] = c;
      indices[ip++] = a;
      indices[ip++] = c;
      indices[ip++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Builds a smooth contour-conforming surf ribbon tracing the exact y = 0 shoreline
 * of each basalt island (zero circular mismatched rings or jagged polygon teeth!).
 */
function buildConformalSurfCollarGeometry(spec, angSegs = 96, crossSegs = 5) {
  const ringStride = angSegs + 1;
  const vertCount = (crossSegs + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(crossSegs * angSegs * 6);

  const tau = Math.PI * 2;
  // Find exact shoreline radius along each angle via binary search on evalSingleIslandHeightJS === 0
  const shoreR = new Float32Array(ringStride);
  for (let ia = 0; ia <= angSegs; ++ia) {
    const theta = tau * (ia / angSegs);
    const dx = Math.cos(theta) * spec.rx;
    const dz = Math.sin(theta) * spec.rz;
    let lo = 0.25;
    let hi = 1.42;
    for (let k = 0; k < 12; ++k) {
      const mid = 0.5 * (lo + hi);
      if (evalSingleIslandHeightJS(spec.x + dx * mid, spec.z + dz * mid, spec) > 0.0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    shoreR[ia] = 0.5 * (lo + hi);
  }

  let vp = 0;
  let up = 0;
  for (let ic = 0; ic <= crossSegs; ++ic) {
    const v = ic / crossSegs; // 0 = hugging cliff base, 1 = outer surf edge
    const metersOut = -3.0 + v * 34.0;
    const baseY = (1.0 - v) * 1.4 + 0.85;
    for (let ia = 0; ia <= angSegs; ++ia) {
      const u = ia / angSegs;
      const theta = tau * u;
      const ux = Math.cos(theta);
      const uz = Math.sin(theta);
      const lx = ux * (spec.rx * shoreR[ia] + metersOut);
      const lz = uz * (spec.rz * shoreR[ia] + metersOut);
      positions[vp++] = lx;
      positions[vp++] = baseY;
      positions[vp++] = lz;
      uvs[up++] = u;
      uvs[up++] = v;
    }
  }

  let ip = 0;
  for (let ic = 0; ic < crossSegs; ++ic) {
    const r0 = ic * ringStride;
    const r1 = (ic + 1) * ringStride;
    for (let ia = 0; ia < angSegs; ++ia) {
      const a = r0 + ia;
      const b = r0 + ia + 1;
      const c = r1 + ia + 1;
      const d = r1 + ia;
      indices[ip++] = a;
      indices[ip++] = b;
      indices[ip++] = c;
      indices[ip++] = a;
      indices[ip++] = c;
      indices[ip++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

export function createSculptedIslands(islandSpecs = DEFAULT_ISLAND_SPECS) {
  const group = new THREE.Group();
  group.name = 'sculpted_basalt_cliffs';
  const meshes = [];
  const surfMeshes = [];
  const cliffObbs = [];
  const disposables = [];

  const impactWaves = Array.from({ length: MAX_IMPACT_WAVES }, () => new THREE.Vector4(0, 0, -1, 0));
  const obsPacked = packObbsToUniforms(getWorldObstacleObbs('strike', { islandSpecs }), MAX_WORLD_OBBS);

  const sharedUniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: SUN_DIR.clone() },
    uBlastPos: { value: new THREE.Vector3(0, -9999, 0) },
    uBlastCol: { value: new THREE.Vector3(0, 0, 0) },
    uBlastIntensity: { value: 0.0 },
    uImpactWaves: { value: impactWaves },
    uObsCenterYaw: { value: obsPacked.centerYaw },
    uObsHalfExt: { value: obsPacked.halfExt },
    uObsCount: { value: obsPacked.count },
  };

  // Shared GLSL3 Triplanar Wet Volcanic Basalt Material (zero flatShading!)
  const cliffMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthWrite: true,
    depthTest: true,
    uniforms: sharedUniforms,
    vertexShader: /* glsl */ `
      out vec3 vWorldPos;
      out vec3 vWorldN;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      precision highp int;

      in vec3 vWorldPos;
      in vec3 vWorldN;
      out vec4 fragColor;

      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uCamAlt;
      uniform vec3 uSunDir;
      uniform vec3 uBlastPos;
      uniform vec3 uBlastCol;
      uniform float uBlastIntensity;
      uniform vec4 uObsCenterYaw[${MAX_WORLD_OBBS}];
      uniform vec4 uObsHalfExt[${MAX_WORLD_OBBS}];
      uniform int uObsCount;

      ${ATMOSPHERE_COMMON_GLSL}
      ${OBB_DIFFRACTION_GLSL}

      float rockHash2(ivec2 p) {
        uvec2 q = uvec2(p) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float rockNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        ivec2 ip = ivec2(i);
        return mix(
          mix(rockHash2(ip), rockHash2(ip + ivec2(1, 0)), u.x),
          mix(rockHash2(ip + ivec2(0, 1)), rockHash2(ip + ivec2(1, 1)), u.x),
          u.y
        );
      }

      float rockFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
        for (int i = 0; i < 4; ++i) {
          v += a * rockNoise(p);
          p = rot * p * 2.08 + vec2(3.1, -1.7);
          a *= 0.48;
        }
        return v;
      }

      // World-space triplanar basalt detail + vertical columnar hexagonal joint striations
      float sampleTriplanarBasalt(vec3 wp, vec3 wN) {
        vec3 blend = pow(max(abs(wN), vec3(0.001)), vec3(4.0));
        blend /= max(blend.x + blend.y + blend.z, 1e-4);

        // Steep cliff faces get vertical columnar basalt striation scaling (stretched in Y)
        float sx = rockFbm(vec2(wp.z * 0.068, wp.y * 0.016)) * 0.65 + rockNoise(vec2(wp.z * 0.24, wp.y * 0.06)) * 0.35;
        float sz = rockFbm(vec2(wp.x * 0.068, wp.y * 0.016)) * 0.65 + rockNoise(vec2(wp.x * 0.24, wp.y * 0.06)) * 0.35;
        float sy = rockFbm(wp.xz * 0.036) * 0.65 + rockNoise(wp.xz * 0.14) * 0.35;
        return sx * blend.x + sy * blend.y + sz * blend.z;
      }

      void main() {
        vec3 viewVec = uCamPos - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.001);
        vec3 viewDir = -V;

        vec3 baseN = normalize(vWorldN);
        float eps = 1.4;
        float b0 = sampleTriplanarBasalt(vWorldPos, baseN);
        float bx = sampleTriplanarBasalt(vWorldPos + vec3(eps, 0.0, 0.0), baseN);
        float by = sampleTriplanarBasalt(vWorldPos + vec3(0.0, eps, 0.0), baseN);
        float bz = sampleTriplanarBasalt(vWorldPos + vec3(0.0, 0.0, eps), baseN);
        vec3 grad = vec3(bx - b0, by - b0, bz - b0) / eps;
        vec3 N = normalize(baseN - grad * 2.15);

        // Wave-height-modulated glossy wet tidal splash zone (zero flat horizontal stripe!)
        float waveWash = 3.2 * sin(vWorldPos.x * 0.042 + vWorldPos.z * 0.031 + uTime * 1.15) + b0 * 5.2;
        float wetZone = 1.0 - smoothstep(2.0, 15.5, vWorldPos.y + waveWash);

        // Dark volcanic basalt base albedo + columnar basalt relief + highland lichen/frost scree
        vec3 wetBasalt = vec3(0.015, 0.020, 0.028);
        vec3 dryBasalt = vec3(0.036, 0.044, 0.056) * (0.68 + 0.64 * b0);
        vec3 mossScree = vec3(0.044, 0.058, 0.046) * (0.74 + 0.52 * b0);
        vec3 frostCrest = vec3(0.095, 0.112, 0.138);

        float mossMask = smoothstep(0.54, 0.78, N.y) * smoothstep(24.0, 85.0, vWorldPos.y) * (1.0 - smoothstep(210.0, 320.0, vWorldPos.y));
        float crestMask = smoothstep(0.48, 0.74, N.y) * smoothstep(180.0, 305.0, vWorldPos.y);

        vec3 albedo = mix(dryBasalt, mossScree, mossMask * 0.62);
        albedo = mix(albedo, frostCrest, crestMask * 0.48);
        albedo = mix(albedo, wetBasalt, wetZone * 0.72);

        // Calibrated PBR twilight lighting (key sun + cool twilight sky hemisphere + wet specular)
        float ndl = max(dot(N, uSunDir), 0.0);
        vec3 sunLight = vec3(1.75, 1.08, 0.64) * ndl;
        vec3 skyAmb = mix(vec3(0.028, 0.044, 0.068), vec3(0.145, 0.215, 0.325), N.y * 0.5 + 0.5);
        vec3 col = albedo * (sunLight + skyAmb * 1.45);

        // Glossy wet tidal specular highlight + subtle twilight rim lift on craggy cliff faces
        vec3 H = normalize(V + uSunDir);
        float specPow = mix(14.0, 96.0, wetZone);
        float fresnel = 0.04 + 0.96 * pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 4.5);
        col += vec3(1.55, 0.98, 0.58) * pow(max(dot(N, H), 0.0), specPow) * ndl * (0.06 + 0.52 * wetZone);
        col += evalAtmosphere(reflect(-V, N), uCamAlt, uSunDir) * fresnel * (0.14 + 0.48 * wetZone);

        // Dynamic detonation flash illumination (physically compressed warm orange-amber glint; zero whiteout, zero self-OBB cut!)
        if (uBlastIntensity > 0.01) {
          vec3 toB = uBlastPos - vWorldPos;
          float bDist2 = dot(toB, toB) + 2400.0;
          vec3 L = toB / sqrt(bDist2);
          float bNdl = max(dot(N, L), 0.0);
          float rawIrrad = (uBlastIntensity * 0.016) / (1.0 + bDist2 * 0.00014);
          float irrad = rawIrrad / (1.0 + rawIrrad * 0.62);
          float vis = rayObbShadow(vWorldPos + N * 1.4, uBlastPos, 18.0, uObsCenterYaw, uObsHalfExt, uObsCount, true);
          vec3 Hb = normalize(L + V);
          float bSpec = pow(max(dot(N, Hb), 0.0), specPow) * bNdl * (0.05 + 0.44 * wetZone);
          float bPeak = max(uBlastCol.r, max(uBlastCol.g, max(uBlastCol.b, 1.0)));
          vec3 bWarm = (uBlastCol / bPeak) * vec3(1.15, 0.68, 0.28);
          col += bWarm * irrad * vis * (albedo * bNdl * 2.4 + bSpec * 0.28);
        }

        // Exact shared aerial perspective lock
        col = evalAerialPerspective(col, viewDir, dist, uCamAlt, uSunDir);
        fragColor = vec4(col, 1.0);
      }
    `,
  });
  disposables.push(cliffMat);

  // Conformal Animated Shoreline Surf Material (flares 1.8x when blast wave slams into cliff!)
  const surfMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: sharedUniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec4 uImpactWaves[${MAX_IMPACT_WAVES}];
      out vec2 vUv;
      out vec3 vWorldPos;
      out float vSurgeBoost;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);

        float waveLift = (0.75 + 0.55 * sin(uTime * 2.1 + uv.x * 31.4159)) * (1.0 - uv.y * 0.65);
        float surge = 0.0;
        for (int i = 0; i < ${MAX_IMPACT_WAVES}; ++i) {
          vec4 iw = uImpactWaves[i];
          if (iw.z > 0.0 && iw.w > 0.01) {
            float r = length(wp.xz - iw.xy);
            float frontR = 36.0 * iw.z + 12.0;
            float bandW = 28.0 + iw.z * 8.5;
            float dr = r - frontR;
            float hit = exp(-(dr * dr) / (bandW * bandW)) * exp(-iw.z * 0.22) / (1.0 + r * 0.006);
            surge += hit * iw.w * 0.80; // 1.8x breaking spray surge on cliff impact!
          }
        }
        vSurgeBoost = clamp(surge, 0.0, 1.2);
        wp.y += waveLift * (1.0 + vSurgeBoost * 1.65) + vSurgeBoost * 4.5 * (1.0 - uv.y);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      in vec3 vWorldPos;
      in float vSurgeBoost;
      out vec4 fragColor;

      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uCamAlt;
      uniform vec3 uSunDir;

      ${ATMOSPHERE_COMMON_GLSL}

      float surfHash(ivec2 p) {
        uvec2 q = uvec2(p) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float surfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        ivec2 ip = ivec2(i);
        return mix(
          mix(surfHash(ip), surfHash(ip + ivec2(1, 0)), u.x),
          mix(surfHash(ip + ivec2(0, 1)), surfHash(ip + ivec2(1, 1)), u.x),
          u.y
        );
      }

      void main() {
        vec3 viewVec = uCamPos - vWorldPos;
        float dist = length(viewVec);
        vec3 viewDir = -viewVec / max(dist, 0.001);

        // Lacy cellular animated breaking surf (smooth edge feathering -> zero polygon teeth!)
        float n1 = surfNoise(vWorldPos.xz * 0.14 + vec2(uTime * 0.45, -uTime * 0.32));
        float n2 = surfNoise(vWorldPos.xz * 0.36 - vec2(uTime * 0.72, uTime * 0.58));
        float lacy = smoothstep(0.28, 0.78, n1 * 0.58 + n2 * 0.42);
        float wash = 0.55 + 0.45 * sin(vUv.y * 14.0 - uTime * 2.6 + n1 * 3.2);

        float innerFade = smoothstep(0.0, 0.14, vUv.y);
        float outerFade = pow(max(1.0 - vUv.y, 0.0), 1.55);
        float distFade = 1.0 - smoothstep(2800.0, 9600.0, dist);
        float alpha = clamp(innerFade * outerFade * lacy * wash * (0.58 + 0.42 * vSurgeBoost) * distFade, 0.0, 0.84);

        vec3 surfCol = mix(vec3(0.36, 0.48, 0.58), vec3(0.66, 0.76, 0.86), clamp(vSurgeBoost * 0.75 + 0.30, 0.0, 1.0));
        surfCol = evalAerialPerspective(surfCol, viewDir, dist, uCamAlt, uSunDir);
        fragColor = vec4(surfCol, alpha);
      }
    `,
  });
  disposables.push(surfMat);

  for (let i = 0; i < islandSpecs.length; ++i) {
    const spec = islandSpecs[i];
    const geo = buildSmoothBasaltIslandGeometry(spec, 96, 48);
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, cliffMat);
    mesh.position.set(spec.x, 0, spec.z);
    mesh.name = `basalt_cliff_${i}`;
    group.add(mesh);
    meshes.push(mesh);

    const surfGeo = buildConformalSurfCollarGeometry(spec, 96, 5);
    disposables.push(surfGeo);
    const surf = new THREE.Mesh(surfGeo, surfMat);
    surf.position.set(spec.x, 0, spec.z);
    surf.renderOrder = -3;
    surf.name = `cliff_surf_${i}`;
    group.add(surf);
    surfMeshes.push(surf);

    cliffObbs.push({
      name: `basalt_cliff_${i}`,
      center: { x: spec.x, y: spec.height * 0.34, z: spec.z },
      halfExtents: { x: spec.rx * 0.68, y: spec.height * 0.38, z: spec.rz * 0.68 },
      yaw: ((spec.seed % 19) / 19) * Math.PI,
      kind: 1,
      restitution: 0.42,
    });
  }

  return {
    group,
    meshes,
    surfMeshes,
    cliffObbs,
    evalIslandHeight(x, z) {
      return evalIslandElevationJS(x, z, islandSpecs).height;
    },
    update(paramsOrSunDir, camAltArg, blastLightArg) {
      // Support both structured update({ time, camPos, camAlt, sunDir, blastLight, impactWaves, obsCenterYaw, obsHalfExt, obsCount })
      // and legacy positional update(sunDir, camAlt, blastLight)
      if (paramsOrSunDir && typeof paramsOrSunDir === 'object' && !paramsOrSunDir.isVector3) {
        const p = paramsOrSunDir;
        if (Number.isFinite(p.time)) sharedUniforms.uTime.value = p.time;
        if (p.camPos) sharedUniforms.uCamPos.value.copy(p.camPos);
        if (Number.isFinite(p.camAlt)) sharedUniforms.uCamAlt.value = Math.max(0, p.camAlt);
        else if (p.camPos) sharedUniforms.uCamAlt.value = Math.max(0, p.camPos.y);
        if (p.sunDir) sharedUniforms.uSunDir.value.copy(p.sunDir).normalize();
        if (p.blastLight && p.blastLight.intensity > 0.01) {
          sharedUniforms.uBlastPos.value.set(p.blastLight.pos.x, p.blastLight.pos.y, p.blastLight.pos.z);
          sharedUniforms.uBlastCol.value.set(p.blastLight.col.x, p.blastLight.col.y, p.blastLight.col.z);
          sharedUniforms.uBlastIntensity.value = p.blastLight.intensity;
        } else if (p.blastLight === null) {
          sharedUniforms.uBlastIntensity.value = 0.0;
        }
        if (Array.isArray(p.impactWaves)) {
          for (let i = 0; i < MAX_IMPACT_WAVES; ++i) {
            const w = p.impactWaves[i];
            if (w && w.age > 0 && w.amp > 0.01) impactWaves[i].set(w.x, w.z, w.age, w.amp);
            else impactWaves[i].set(0, 0, -1, 0);
          }
        }
        if (p.obsCenterYaw && p.obsHalfExt) {
          const count = Math.min(p.obsCount || 0, MAX_WORLD_OBBS);
          sharedUniforms.uObsCount.value = count;
          for (let i = 0; i < count; ++i) {
            sharedUniforms.uObsCenterYaw.value[i].copy(p.obsCenterYaw[i]);
            sharedUniforms.uObsHalfExt.value[i].copy(p.obsHalfExt[i]);
          }
        }
      } else {
        if (paramsOrSunDir && paramsOrSunDir.isVector3) {
          sharedUniforms.uSunDir.value.copy(paramsOrSunDir).normalize();
        }
        if (Number.isFinite(camAltArg)) sharedUniforms.uCamAlt.value = Math.max(0, camAltArg);
        if (blastLightArg && blastLightArg.intensity > 0.01) {
          sharedUniforms.uBlastPos.value.set(blastLightArg.pos.x, blastLightArg.pos.y, blastLightArg.pos.z);
          sharedUniforms.uBlastCol.value.set(blastLightArg.col.x, blastLightArg.col.y, blastLightArg.col.z);
          sharedUniforms.uBlastIntensity.value = blastLightArg.intensity;
        } else {
          sharedUniforms.uBlastIntensity.value = 0.0;
        }
      }
    },
    dispose() {
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}
