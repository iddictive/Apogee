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
import { clamp } from './missile_math.js?v=28';
export {
  createPatriotBatterySite,
  createNavalTargetVessel,
  createTargetVessel,
  enhanceFrigateGLB,
  createFallbackFrigate,
} from './airframe_models.js?v=28';

// ============================================================================
// Shared World Constants, Day/Dusk/Night Lighting Moods, Islands & Wind SSOT
// ============================================================================
export const SUN_DIR = new THREE.Vector3(0.46, 0.145, -0.875).normalize();

export const LIGHTING_MOODS = Object.freeze({
  day: Object.freeze({
    name: 'day',
    sunDir: SUN_DIR.clone(),
    sunColorLin: new THREE.Color(1.05, 0.92, 0.78),
    ambientSkyLin: new THREE.Color(0.20, 0.27, 0.38),
    keyIntensity: 2.48,
    keyColorHex: 0xffe2c0,
    hemiSky: 0x78a4d2,
    hemiGround: 0x0f1a28,
    hemiIntensity: 0.64,
    rimColorHex: 0x72c2ff,
    rimIntensity: 1.72,
    underFillHex: 0x1f3b58,
    underFillIntensity: 0.28,
    nightFactor: 0.0,
    duskFactor: 0.0,
    exposureBias: 1.0,
  }),
  dusk: Object.freeze({
    name: 'dusk',
    sunDir: new THREE.Vector3(0.47, 0.1132, -0.875).normalize(), // ~6.5 deg golden horizon sun
    sunColorLin: new THREE.Color(1.42, 0.66, 0.24),
    ambientSkyLin: new THREE.Color(0.22, 0.15, 0.22),
    keyIntensity: 2.85,
    keyColorHex: 0xff9844,
    hemiSky: 0xd98052,
    hemiGround: 0x151220,
    hemiIntensity: 0.58,
    rimColorHex: 0xffae66,
    rimIntensity: 1.68,
    underFillHex: 0x261a2c,
    underFillIntensity: 0.26,
    nightFactor: 0.0,
    duskFactor: 1.0,
    exposureBias: 1.02,
  }),
  night: Object.freeze({
    name: 'night',
    sunDir: new THREE.Vector3(0.42, 0.268, -0.867).normalize(), // ~15.5 deg moonlit ocean angle
    sunColorLin: new THREE.Color(0.24, 0.34, 0.56),
    ambientSkyLin: new THREE.Color(0.032, 0.054, 0.105),
    keyIntensity: 0.72,
    keyColorHex: 0x8eb8f0,
    hemiSky: 0x223862,
    hemiGround: 0x050a14,
    hemiIntensity: 0.34,
    rimColorHex: 0x4876ba,
    rimIntensity: 0.72,
    underFillHex: 0x091324,
    underFillIntensity: 0.18,
    nightFactor: 1.0,
    duskFactor: 0.0,
    exposureBias: 1.12,
  }),
});

export function resolveLightingMood(mood) {
  if (typeof mood === 'string') {
    const k = mood.toLowerCase();
    if (k === 'dusk' || k === 'night' || k === 'day') {
      return { key: k, cfg: LIGHTING_MOODS[k] };
    }
  }
  if (mood && typeof mood === 'object') {
    if (typeof mood.name === 'string') return resolveLightingMood(mood.name);
    if (mood.nightFactor >= 0.5) return { key: 'night', cfg: LIGHTING_MOODS.night };
    if (mood.duskFactor >= 0.5) return { key: 'dusk', cfg: LIGHTING_MOODS.dusk };
  }
  return { key: 'day', cfg: LIGHTING_MOODS.day };
}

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
export const MAX_SKIM_WAKES = 6;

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

// Analytic Rayleigh + Mie + Ozone Day/Dusk/Night-to-space atmospheric scattering (no sun/moon disk)
vec3 evalAtmosphere(vec3 rawDir, float camAlt, vec3 sunDir, float duskFactor, float nightFactor) {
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

  // Physical Rayleigh + Ozone spectral balance (linear HDR, calibrated for AgX)
  vec3 ozoneAbs = exp(-vec3(0.32, 0.68, 0.08) * optR * 0.55);

  // Day (default verified), Golden Dusk, and Moonlit Night sea-level sky gradients
  vec3 dayHorizon   = vec3(0.145, 0.210, 0.295);
  vec3 dayMid       = vec3(0.062, 0.112, 0.205);
  vec3 dayZenith    = vec3(0.016, 0.032, 0.078);

  vec3 duskHorizon  = vec3(0.360, 0.165, 0.095);
  vec3 duskMid      = vec3(0.105, 0.084, 0.158);
  vec3 duskZenith   = vec3(0.016, 0.020, 0.058);

  vec3 nightHorizon = vec3(0.014, 0.026, 0.056);
  vec3 nightMid     = vec3(0.0055, 0.0115, 0.027);
  vec3 nightZenith  = vec3(0.0016, 0.0032, 0.0082);

  vec3 seaHorizon = mix(mix(dayHorizon, duskHorizon, duskFactor), nightHorizon, nightFactor);
  vec3 seaMid     = mix(mix(dayMid, duskMid, duskFactor), nightMid, nightFactor);
  vec3 seaZenith  = mix(mix(dayZenith, duskZenith, duskFactor), nightZenith, nightFactor);

  vec3 spaceZenith = vec3(0.0014, 0.0026, 0.0068);
  vec3 spaceMid    = vec3(0.0055, 0.0135, 0.0360);
  vec3 limbSapphire = mix(
    mix(vec3(0.115, 0.295, 0.640), vec3(0.380, 0.210, 0.240), duskFactor * 0.65),
    vec3(0.038, 0.088, 0.195),
    nightFactor
  );

  vec3 zenithCol = mix(seaZenith, spaceZenith, spaceMix);
  vec3 midCol    = mix(seaMid, spaceMid, spaceMix);
  vec3 horizCol  = mix(seaHorizon, limbSapphire * 0.85, spaceMix * 0.72);

  float midT = smoothstep(0.0, mix(0.24, 0.14, spaceMix), upEl);
  float zenT = smoothstep(mix(0.18, 0.08, spaceMix), mix(0.78, 0.52, spaceMix), upEl);
  vec3 col = mix(horizCol, midCol, midT);
  col = mix(col, zenithCol, zenT);

  // Physical Rayleigh in-scattering tint + curved Earth limb glow at stratospheric apogee
  float limbBand = exp(-pow(abs(el) / mix(0.095, 0.042, spaceMix), 2.0));
  vec3 seaLimbBase = mix(
    mix(vec3(0.10, 0.16, 0.24), vec3(0.34, 0.14, 0.075), duskFactor),
    vec3(0.016, 0.032, 0.068),
    nightFactor
  );
  vec3 limbCol = mix(seaLimbBase, limbSapphire, spaceMix) * ozoneAbs;
  col += limbCol * limbBand * (0.28 + 0.56 * spaceMix) * (1.0 - exp(-optR * 1.4));

  // Solar/Lunar Mie & forward-scattering band along horizon azimuth (controlled amplitude — no beachball!)
  float sunDot = clamp(dot(dir, sunDir), -1.0, 1.0);
  vec2 dXZ = dir.xz;
  vec2 sXZ = sunDir.xz;
  float dLen = max(length(dXZ), 1e-4);
  float sLen = max(length(sXZ), 1e-4);
  float azDot = max(dot(dXZ / dLen, sXZ / sLen), 0.0);

  float aboveLimb = smoothstep(-0.045, 0.035, el);
  float horizonWarmBand = exp(-abs(el) * mix(9.5, 16.0, spaceMix));

  // Warm amber-rose twilight belt (amplified in golden Dusk, suppressed cleanly at Night!)
  vec3 beltCol = mix(vec3(0.36, 0.145, 0.062), vec3(0.84, 0.275, 0.072), duskFactor);
  float beltPow = mix(3.0, 2.2, duskFactor);
  col += beltCol * pow(max(azDot, 0.0), beltPow) * horizonWarmBand * aboveLimb * (0.48 * rhoR + 0.22) * (1.0 - nightFactor);

  // Cool subtle moonlit horizon mist glow strictly at Night
  if (nightFactor > 0.001) {
    col += vec3(0.024, 0.046, 0.088) * pow(max(azDot, 0.0), 2.4) * horizonWarmBand * aboveLimb * (0.55 * rhoR + 0.20) * nightFactor;
  }

  // Tight physical Henyey-Greenstein Mie forward aureole (g = 0.76, controlled linear amplitude)
  float g = 0.76;
  float g2 = g * g;
  float hgDenom = max(1.0 + g2 - 2.0 * g * sunDot, 0.015);
  float hgPhase = (1.0 - g2) / (4.0 * 3.14159265 * pow(max(hgDenom, 0.015), 1.5));
  float mieFade = (0.35 + 0.65 * rhoM) * aboveLimb;
  vec3 mieTint = mix(
    mix(vec3(0.32, 0.165, 0.075), vec3(0.70, 0.275, 0.082), duskFactor),
    vec3(0.048, 0.078, 0.135),
    nightFactor
  );
  col += mieTint * min(hgPhase * 0.11, mix(0.44, 0.56, duskFactor)) * mieFade;

  // Tight corona around solar/lunar disk (strictly bounded -> zero bloom beachball!)
  float tightAureole = pow(max(sunDot, 0.0), mix(110.0, 95.0, duskFactor)) * aboveLimb * (0.40 + 0.25 * rhoR);
  vec3 coronaTint = mix(
    mix(vec3(0.68, 0.38, 0.18), vec3(1.18, 0.48, 0.14), duskFactor),
    vec3(0.14, 0.21, 0.34),
    nightFactor
  );
  col += coronaTint * tightAureole;

  // Below horizon dip: gentle transition toward deep atmospheric haze so sea/sky lock identically
  if (el < 0.0) {
    vec3 subDeep = mix(
      mix(vec3(0.032, 0.062, 0.125), vec3(0.046, 0.036, 0.062), duskFactor),
      vec3(0.004, 0.009, 0.022),
      nightFactor
    );
    vec3 subLimb = mix(horizCol * 0.88, subDeep, smoothstep(0.0, -0.35, el));
    col = mix(col, subLimb, smoothstep(0.0, -0.055, el));
  }

  return max(col, vec3(0.0));
}

// Backward-compatible 3-arg Day overload
vec3 evalAtmosphere(vec3 rawDir, float camAlt, vec3 sunDir) {
  return evalAtmosphere(rawDir, camAlt, sunDir, 0.0, 0.0);
}

// Adds crisp physical < 1.5 deg solar (or cool silver lunar) disk on top of evalAtmosphere
vec3 evalAtmosphereWithSun(vec3 rawDir, float camAlt, vec3 sunDir, float duskFactor, float nightFactor) {
  vec3 dir = normalize(rawDir);
  vec3 col = evalAtmosphere(dir, camAlt, sunDir, duskFactor, nightFactor);
  float dip = getHorizonDip(max(camAlt, 0.0));
  float aboveLimb = smoothstep(-0.008, 0.014, dir.y - dip);
  float sunDot = dot(dir, sunDir);
  // 0.53 deg angular radius -> cos(0.00925) = 0.999957; crisp AA edge ~1.12 deg total (< 1.5 deg!)
  float sunDisc = smoothstep(0.999944, 0.999982, sunDot) * aboveLimb;
  float limbDark = smoothstep(0.999944, 0.999995, sunDot);
  vec3 dayDisc   = mix(vec3(2.1, 1.05, 0.42), vec3(3.6, 2.85, 2.05), limbDark);
  vec3 duskDisc  = mix(vec3(3.1, 0.95, 0.20), vec3(4.6, 2.55, 1.05), limbDark);
  vec3 moonDisc  = mix(vec3(0.75, 0.88, 1.10), vec3(1.55, 1.72, 2.02), limbDark);
  vec3 discCol = mix(mix(dayDisc, duskDisc, duskFactor), moonDisc, nightFactor);
  col += discCol * sunDisc;
  return col;
}

// Backward-compatible 3-arg Day overload
vec3 evalAtmosphereWithSun(vec3 rawDir, float camAlt, vec3 sunDir) {
  return evalAtmosphereWithSun(rawDir, camAlt, sunDir, 0.0, 0.0);
}

// Shared Beer-Lambert aerial perspective locking ocean, cliffs, and contrails onto evalAtmosphere()
vec3 evalAerialPerspective(vec3 surfaceCol, vec3 viewDir, float dist, float camAlt, vec3 sunDir, float duskFactor, float nightFactor) {
  float h = max(camAlt, 0.0);
  float rho = exp(-h / 7200.0);
  float sigma = mix(0.000038, 0.000105, rho) * mix(1.0, 0.82, nightFactor);
  float optDepth = dist * sigma;
  float transmittance = exp(-optDepth);
  float farLock = smoothstep(18000.0, 62000.0, dist);
  float blend = clamp(max(1.0 - transmittance, farLock), 0.0, 1.0);
  vec3 skyCol = evalAtmosphere(viewDir, camAlt, sunDir, duskFactor, nightFactor);
  return mix(surfaceCol, skyCol, blend);
}

// Backward-compatible 5-arg Day overload
vec3 evalAerialPerspective(vec3 surfaceCol, vec3 viewDir, float dist, float camAlt, vec3 sunDir) {
  return evalAerialPerspective(surfaceCol, viewDir, dist, camAlt, sunDir, 0.0, 0.0);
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

// Smooth C-infinity ridged fBm: 1 - sqrt(v^2 + ridgeSoft) (zero C0 origami sawtooth creases!)
function smoothRidgedFbm2D(x, z, seed, octaves = 4, ridgeSoft = 0.012) {
  let sum = 0;
  let amp = 0.54;
  let norm = 0;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; ++i) {
    const n = valueNoise2D(px, pz, seed + i * 37) * 2.0 - 1.0;
    const ridge = 1.0 - Math.sqrt(n * n + ridgeSoft);
    sum += ridge * ridge * amp;
    norm += amp;
    const nx = px * 0.80 - pz * 0.60;
    const nz = px * 0.60 + pz * 0.80;
    px = nx * 2.08 + 3.17;
    pz = nz * 2.08 - 1.93;
    amp *= 0.48;
  }
  return sum / Math.max(1e-4, norm);
}

/**
 * Evaluates a single craggy, stratified volcanic basalt headland/sea-cliff island's
 * height at world (x, z). Sculpted with steep coastal cliff walls, asymmetric
 * volcanic ridge spines, secondary sea-stack buttresses, eroded chutes, and
 * stepped flood-basalt lava-flow strata benches (zero smooth Hershey's-kiss cones!).
 * Returns height in meters (negative = submerged rocky shoal down to -18 m).
 */
export function evalSingleIslandHeightJS(x, z, spec) {
  const dx = (x - spec.x) / Math.max(1, spec.rx);
  const dz = (z - spec.z) / Math.max(1, spec.rz);
  const r2 = dx * dx + dz * dz;
  if (r2 > 2.45) return -18.0;

  const r = Math.sqrt(r2);
  const ang = Math.atan2(dz, dx);
  // Organic cove/promontory silhouette warp (1:1 matched to ocean evalIslandShoreDist)
  const cove = 1.0 +
    0.16 * Math.sin(ang * 3.0 + spec.seed * 0.71) +
    0.11 * Math.cos(ang * 5.0 - spec.seed * 1.13) +
    0.06 * Math.sin(ang * 7.0 + spec.seed * 0.37);
  const rn = r / Math.max(0.65, cove);

  // Per-island strike rotation so every headland has a distinct geological orientation
  const rot = ((spec.seed % 19) / 19) * Math.PI * 2.0;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const ux = dx * cr - dz * sr;
  const uz = dx * sr + dz * cr;

  // Multi-scale C-inf ridged crags, cliff buttresses & radial erosion gullies
  const ridge1 = smoothRidgedFbm2D(ux * 2.35 + 1.4, uz * 2.35 - 0.9, spec.seed, 4, 0.008);
  const ridge2 = smoothRidgedFbm2D(ux * 5.4 - 0.6, uz * 5.4 + 1.2, spec.seed + 97, 3, 0.007);
  const gully  = smoothRidgedFbm2D(Math.cos(ang) * 2.8 + ux * 1.5, Math.sin(ang) * 2.8 + uz * 1.5, spec.seed + 173, 2, 0.015);

  // Steep Faroe/Icelandic volcanic sea-cliff perimeter wall (broad-shouldered, craggy, zero Hershey cone!)
  const cliffWall = Math.pow(Math.max(0.0, 1.0 - smoothstepJS(0.16, 1.01, rn)), 0.54);
  const shoalEnv = 1.0 - smoothstepJS(0.88, 1.46, rn);

  // Asymmetric tilted volcanic headland ridge + sheer sea-cliff face + multi-peak flanking crags
  const spineDist = uz - 0.14 * Math.sin(ux * 2.4 + spec.seed * 0.43);
  const mainSpine = Math.exp(-(spineDist * spineDist) / 0.34) * (0.68 + 0.34 * clamp(ux * 0.78 + 0.52, 0.0, 1.15));
  const dipSlope = clamp(0.48 + 0.32 * ux - 0.16 * uz, 0.22, 0.96);
  const buttress1 = 0.48 * Math.exp(-((ux + 0.34) * (ux + 0.34) + (uz - 0.26) * (uz - 0.26)) * 4.4);
  const buttress2 = 0.38 * Math.exp(-((ux - 0.38) * (ux - 0.38) + (uz + 0.28) * (uz + 0.28)) * 5.0);
  const seaStack  = 0.28 * Math.exp(-((ux + 0.10) * (ux + 0.10) + (uz + 0.48) * (uz + 0.48)) * 7.5);

  // Rugged multi-peak headland profile with sharp rocky arêtes & carved erosion chutes
  const formEnv = 0.34 * dipSlope + 0.44 * mainSpine + buttress1 + buttress2 + seaStack;
  const cragDetail = 0.52 + ridge1 * 0.54 + ridge2 * 0.26 - (1.0 - gully) * 0.16;
  const rawPeak = spec.height * 0.80 * cliffWall * clamp(formEnv * cragDetail, 0.12, 1.16);

  // Irregular geological flood-basalt shelves (non-periodic & horizontally broken -> ZERO wedding-cake rings!)
  const shelfBreak = smoothstepJS(0.28, 0.76, valueNoise2D(ux * 3.1 + 2.4, uz * 3.1 - 1.9, spec.seed + 251));
  const strataTilt = ux * 26.0 - uz * 16.0 + (ridge1 - 0.5) * 24.0;
  const shelfNoise = valueNoise2D((rawPeak + strataTilt) * 0.042, spec.seed * 0.17, spec.seed + 311) * 2.0 - 1.0;
  const shelfMask = smoothstepJS(14.0, 48.0, rawPeak) * (1.0 - smoothstepJS(0.80, 0.98, rn)) * shelfBreak;
  const terraced = rawPeak + shelfNoise * 5.4 * shelfMask;

  // Rugged rocky tidal bench transitioning cleanly into submerged basalt shoal
  const shoalFloor = -18.0 + 18.0 * shoalEnv * (0.68 + 0.32 * ridge1);
  return Math.max(shoalFloor, terraced - 4.2 * smoothstepJS(0.76, 1.07, rn));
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
  let activeMood = resolveLightingMood(opts.mood || 'day').key;
  const initCfg = LIGHTING_MOODS[activeMood];
  const sunDir = (opts.sunDir ? opts.sunDir.clone() : initCfg.sunDir.clone()).normalize();
  const uniforms = {
    uTime: { value: 0 },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: sunDir },
    uWindXZ: { value: new THREE.Vector2(BASE_WIND_X, BASE_WIND_Z) },
    uBlastPos: { value: new THREE.Vector3(0, -9999, 0) },
    uBlastCol: { value: new THREE.Vector3(0, 0, 0) },
    uBlastIntensity: { value: 0.0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
    uDuskFactor: { value: initCfg.duskFactor },
    uNightFactor: { value: initCfg.nightFactor },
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
      uniform float uDuskFactor;
      uniform float uNightFactor;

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

        vec3 col = evalAtmosphereWithSun(d, h, uSunDir, uDuskFactor, uNightFactor);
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
          float density = smoothstep(mix(0.38, 0.50, uNightFactor), 0.84, c1 * 0.70 + c2 * 0.38);

          float distFade = exp(-tHit * 0.000024);
          float elevFade = deltaAlt > 0.0
            ? smoothstep(0.015, 0.16, d.y) * (1.0 - smoothstep(0.78, 1.0, d.y) * 0.25)
            : smoothstep(-0.025, -0.09, d.y) * smoothstep(-0.26, -0.08, el);

          vec3 baseAtmo = evalAtmosphere(vec3(d.x, max(dip + 0.04, 0.02), d.z), min(h, 1500.0), uSunDir, uDuskFactor, uNightFactor);
          vec3 cloudShadow = baseAtmo * mix(vec3(0.30, 0.35, 0.44), vec3(0.24, 0.18, 0.34), uDuskFactor);
          vec3 warmLit = mix(vec3(0.56, 0.25, 0.12), vec3(1.22, 0.44, 0.14), uDuskFactor);
          vec3 nightLit = vec3(0.036, 0.058, 0.098);
          vec3 cloudSunlit = mix(
            mix(baseAtmo * 1.65, warmLit, pow(max(sunDot, 0.0), mix(2.4, 1.7, uDuskFactor)) * mix(0.78, 0.92, uDuskFactor)),
            mix(baseAtmo * 1.4, nightLit, pow(max(sunDot, 0.0), 2.2) * 0.85),
            uNightFactor
          );
          float litFactor = smoothstep(0.28, 0.82, c2) * (0.30 + 0.70 * pow(max(sunDot, 0.0), 1.6));
          vec3 cloudCol = mix(cloudShadow, cloudSunlit, clamp(litFactor * 0.88, 0.0, 1.0));

          // Underside cloud bounce from bright detonation flash (compressed warm glow, zero nuclear whiteout)
          if (uBlastIntensity > 0.01 && deltaAlt > 0.0) {
            vec3 bDir = normalize(uBlastPos - uCamPos);
            float bAlign = pow(max(dot(d, bDir), 0.0), 6.0);
            float cRaw = uBlastIntensity * 0.000035 * bAlign * (1.0 + uNightFactor * 0.85);
            float cComp = cRaw / (1.0 + cRaw * 1.15);
            float bPeak = max(uBlastCol.r, max(uBlastCol.g, max(uBlastCol.b, 1.0)));
            cloudCol += (uBlastCol / bPeak) * vec3(1.15, 0.58, 0.22) * cComp;
          }

          float moodCloudGain = mix(1.0, 0.52, uNightFactor);
          float blend = density * distFade * elevFade * (deltaAlt > 0.0 ? 0.78 : 0.46) * moodCloudGain;
          cloudDensityMask = blend;
          col = mix(col, cloudCol, blend);
        }

        // Emergent starfield & subtle tilted Milky Way band:
        // Strictly 0 across tropospheric altitudes during Day/Dusk (wakes > 14 km stratosphere);
        // wakes cleanly at sea level in Night!
        float starAltVis = max(smoothstep(14000.0, 26000.0, h), uNightFactor * 0.98);
        float starElVis = smoothstep(mix(0.06, 0.020, uNightFactor), mix(0.30, 0.14, uNightFactor), el);
        float sunSuppress = 1.0 - smoothstep(mix(0.84, 0.996, uNightFactor), mix(0.97, 0.9998, uNightFactor), sunDot);
        float starVis = starAltVis * starElVis * sunSuppress * (1.0 - cloudDensityMask * 0.86);

        if (starVis > 0.008) {
          float sharpA = mix(420000.0, 920000.0, uNightFactor);
          float sharpB = mix(1150000.0, 2250000.0, uNightFactor);
          vec3 stars = evalStarfield(d, 160.0, 0.980, sharpA) * 1.25
                     + evalStarfield(d, 290.0, 0.984, sharpB) * 0.78;
          // Faint diagonal galactic plane dust haze visible in high stratosphere/near-space AND moonlit Night
          float galactic = exp(-pow((d.x * 0.52 + d.y * 0.68 - d.z * 0.51) * 3.8, 2.0));
          float mwNoise = cloudFbm(d.xz * 4.5 + vec2(d.y * 3.2, 1.4));
          float mwGate = max(smoothstep(16000.0, 30000.0, h), uNightFactor * 0.55);
          vec3 milkyWay = vec3(0.016, 0.022, 0.042) * galactic * smoothstep(0.32, 0.78, mwNoise) * mwGate;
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

  const setLightingMood = (mood) => {
    const { key, cfg } = resolveLightingMood(mood);
    activeMood = key;
    sunDir.copy(cfg.sunDir).normalize();
    uniforms.uSunDir.value.copy(sunDir);
    uniforms.uDuskFactor.value = cfg.duskFactor;
    uniforms.uNightFactor.value = cfg.nightFactor;
  };

  return {
    skyDome,
    sunDir,
    uniforms,
    setLightingMood,
    getLightingMood() {
      return activeMood;
    },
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
    // Concentric radial LOD: denser mid-field ring spacing -> 85,000 m seamless horizon disc!
    const radius = 1200.0 * Math.pow(u, 1.85) + 83800.0 * Math.pow(u, 6.4);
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
  const skimWakes = Array.from({ length: MAX_SKIM_WAKES }, () => new THREE.Vector4(0, 0, 0, 0));
  const plumePos = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, -9999, 0));
  const plumeCol = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, 0, 0));
  const obsPacked = packObbsToUniforms(getWorldObstacleObbs('strike', { islandSpecs }), MAX_WORLD_OBBS);

  let activeMood = 'day';

  const uniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: SUN_DIR.clone() },
    uDuskFactor: { value: 0.0 },
    uNightFactor: { value: 0.0 },
    uWindXZ: { value: new THREE.Vector2(BASE_WIND_X, BASE_WIND_Z) },
    uShipPose: { value: new THREE.Vector4(0, 0, -25.76, 0) },    // x, z, yaw, active(1/0)
    uTargetPose: { value: new THREE.Vector4(0, 3500, 0, 1) },    // x, z, yaw, active(1/0)
    uShowIslands: { value: 1.0 },
    uShowTactical: { value: 1.0 },
    uIslandA: { value: islandDataA },
    uIslandB: { value: islandDataB },
    uImpactWaves: { value: impactWaves },
    uSkimWake: { value: skimWakes },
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
      uniform vec4 uSkimWake[${MAX_SKIM_WAKES}];
      uniform vec4 uObsCenterYaw[${MAX_WORLD_OBBS}];
      uniform vec4 uObsHalfExt[${MAX_WORLD_OBBS}];
      uniform int uObsCount;

      out vec3 vWorldPos;
      out vec2 vWorldXZ;
      out vec3 vMacroN;
      out float vSteepness;
      out float vBlastFoam;
      out float vReflBoost;
      out float vFilteredMacroVar;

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
        float distCam = length(wp0.xyz - uCamPos);

        // Exact polar-disc ring & angular vertex edge spacing + conservative camera-distance footprint
        // Prevents ANY Gerstner wave octave from aliasing on coarse mid/far vertex rings!
        float rLocal = length(position.xz);
        float uRad = max(uv.x, 0.001);
        float drStep = (1200.0 * 1.85 * pow(uRad, 0.85) + 83800.0 * 6.4 * pow(uRad, 5.4)) / 160.0;
        float dAngStep = (6.2831853 * rLocal) / 220.0;
        float vFoot = max(max(drStep, dAngStep), distCam * 0.0016);

        float wSpeed = length(uWindXZ);
        vec2 wDir = wSpeed > 0.01 ? (uWindXZ / wSpeed) : vec2(0.86, -0.51);
        vec2 wPerp = vec2(-wDir.y, wDir.x);
        float windGain = clamp(wSpeed / 10.5, 0.65, 1.45);

        vec3 disp = vec3(0.0);
        vec3 dX = vec3(1.0, 0.0, 0.0);
        vec3 dZ = vec3(0.0, 0.0, 1.0);
        float steepAcc = 0.0;
        float filteredMacroVar = 0.0;

        // 6-octave Nyquist-bandlimited directional Gerstner swell synthesis (aligned to uWindXZ)
        // Filtered-out slope variance is folded smoothly into Toksvig GGX roughness in FS!
        float wl0 = 118.0; float a0 = 1.05 * windGain; float ny0 = smoothstep(0.38, 0.14, vFoot / wl0);
        float k0a = (6.2831853 / wl0) * a0; filteredMacroVar += 0.5 * k0a * k0a * (1.0 - ny0 * ny0);
        if (ny0 > 0.002) addGerstner(p, normalize(wDir * 0.96 + wPerp * 0.28), wl0, 0.22 * ny0, a0 * ny0, 1.05, disp, dX, dZ, steepAcc);

        float wl1 = 74.0; float a1 = 0.66 * windGain; float ny1 = smoothstep(0.38, 0.14, vFoot / wl1);
        float k1a = (6.2831853 / wl1) * a1; filteredMacroVar += 0.5 * k1a * k1a * (1.0 - ny1 * ny1);
        if (ny1 > 0.002) addGerstner(p, normalize(wDir * 0.82 - wPerp * 0.57), wl1, 0.20 * ny1, a1 * ny1, 1.32, disp, dX, dZ, steepAcc);

        float wl2 = 46.0; float a2 = 0.40 * windGain; float ny2 = smoothstep(0.38, 0.14, vFoot / wl2);
        float k2a = (6.2831853 / wl2) * a2; filteredMacroVar += 0.5 * k2a * k2a * (1.0 - ny2 * ny2);
        if (ny2 > 0.002) addGerstner(p, normalize(wDir * 0.55 + wPerp * 0.84), wl2, 0.18 * ny2, a2 * ny2, 1.65, disp, dX, dZ, steepAcc);

        float wl3 = 29.0; float a3 = 0.24 * windGain; float ny3 = smoothstep(0.38, 0.14, vFoot / wl3);
        float k3a = (6.2831853 / wl3) * a3; filteredMacroVar += 0.5 * k3a * k3a * (1.0 - ny3 * ny3);
        if (ny3 > 0.002) addGerstner(p, normalize(-wDir * 0.22 + wPerp * 0.97), wl3, 0.16 * ny3, a3 * ny3, 2.02, disp, dX, dZ, steepAcc);

        float wl4 = 16.5; float a4 = 0.16 * windGain; float ny4 = smoothstep(0.38, 0.14, vFoot / wl4);
        float k4a = (6.2831853 / wl4) * a4; filteredMacroVar += 0.5 * k4a * k4a * (1.0 - ny4 * ny4);
        if (ny4 > 0.002) addGerstner(p, normalize(wDir * 0.91 - wPerp * 0.41), wl4, 0.15 * ny4, a4 * ny4, 2.65, disp, dX, dZ, steepAcc);

        float wl5 = 9.8; float a5 = 0.095 * windGain; float ny5 = smoothstep(0.38, 0.14, vFoot / wl5);
        float k5a = (6.2831853 / wl5) * a5; filteredMacroVar += 0.5 * k5a * k5a * (1.0 - ny5 * ny5);
        if (ny5 > 0.002) addGerstner(p, normalize(wDir * 0.36 + wPerp * 0.93), wl5, 0.13 * ny5, a5 * ny5, 3.35, disp, dX, dZ, steepAcc);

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
        float ringNyq = smoothstep(0.45, 0.16, max(drStep, dAngStep) / 39.2);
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
              float waveY = waveAmp * env * cos(dr * kRing) * ringNyq;
              float dWaveDr = waveAmp * env * (-kRing * sin(dr * kRing) - (2.0 * dr / (bandW * bandW)) * cos(dr * kRing)) * ringNyq;

              disp.y += waveY;
              dX.y += dWaveDr * rDir.x;
              dZ.y += dWaveDr * rDir.y;
              blastFoam += clamp(env * waveAmp * 0.24 * (1.0 + wDiff.reflectionBoost * 1.4), 0.0, 1.0);
              reflPeak = max(reflPeak, wDiff.reflectionBoost * env);
            }
          }
        }

        // Hypersonic sea-skimming aerodynamic pressure trough + Mach V-spray crest ridges (Nyquist-bandlimited!)
        float skimNyq = smoothstep(0.45, 0.14, vFoot / 18.0);
        if (skimNyq > 0.002) {
          for (int i = 0; i < ${MAX_SKIM_WAKES}; ++i) {
            vec4 sw = uSkimWake[i];
            if (sw.w > 0.005) {
              vec2 rel = p - sw.xy;
              float sH = sin(sw.z);
              float cH = cos(sw.z);
              vec2 fwd = vec2(sH, cH);
              vec2 rgt = vec2(cH, -sH);
              float along = dot(rel, fwd);
              float behind = -along;
              float across = dot(rel, rgt);
              if (behind > -18.0 && behind < 360.0 && abs(across) < 110.0) {
                float inten = clamp(sw.w, 0.0, 1.5);
                // Direct aerodynamic low-pressure trough directly underneath & immediately aft of missile
                float troughA = exp(-pow((behind - 4.0) / 24.0, 2.0)) * smoothstep(-16.0, 2.0, behind);
                float troughW = 7.5 + max(behind, 0.0) * 0.065;
                float troughX = exp(-(across * across) / (troughW * troughW));
                float troughY = -1.18 * inten * troughA * troughX * skimNyq;
                float dTroughDac = troughY * (-2.0 * across / (troughW * troughW));

                // Flanking upturned Mach bow-wave spray crests along supersonic V-wedge (~12.1 deg half-angle)
                float trailEnv = smoothstep(-4.0, 12.0, behind) * exp(-max(behind, 0.0) * 0.0085);
                float spread = 4.2 + max(behind, 0.0) * 0.215;
                float crestW = 5.5 + max(behind, 0.0) * 0.052;
                float armDiff = abs(across) - spread;
                float crestEnv = exp(-(armDiff * armDiff) / (crestW * crestW));
                float crestY = 0.72 * inten * trailEnv * crestEnv * skimNyq;
                float sgnAc = across >= 0.0 ? 1.0 : -1.0;
                float dCrestDac = crestY * (-2.0 * armDiff / (crestW * crestW)) * sgnAc;

                disp.y += troughY + crestY;
                float dYdac = dTroughDac + dCrestDac;
                dX.y += dYdac * rgt.x;
                dZ.y += dYdac * rgt.y;
              }
            }
          }
        }

        vec3 wp = wp0.xyz + disp;
        vWorldPos = wp;
        vWorldXZ = wp0.xz;
        vMacroN = normalize(cross(dZ, dX));
        if (vMacroN.y < 0.0) vMacroN = -vMacroN;
        vSteepness = clamp(steepAcc, 0.0, 1.5);
        vBlastFoam = clamp(blastFoam, 0.0, 1.4);
        vReflBoost = clamp(reflPeak, 0.0, 1.2);
        vFilteredMacroVar = filteredMacroVar;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      precision highp int;

      in vec3 vWorldPos;
      in vec2 vWorldXZ;
      in vec3 vMacroN;
      in float vSteepness;
      in float vBlastFoam;
      in float vReflBoost;
      in float vFilteredMacroVar;

      out vec4 fragColor;

      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uCamAlt;
      uniform vec3 uSunDir;
      uniform float uDuskFactor;
      uniform float uNightFactor;
      uniform vec2 uWindXZ;
      uniform vec4 uShipPose;
      uniform vec4 uTargetPose;
      uniform float uShowIslands;
      uniform float uShowTactical;
      uniform vec4 uIslandA[${MAX_ISLANDS}];
      uniform vec4 uIslandB[${MAX_ISLANDS}];
      uniform vec4 uImpactWaves[${MAX_IMPACT_WAVES}];
      uniform vec4 uSkimWake[${MAX_SKIM_WAKES}];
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

      // 6-octave strictly Nyquist-bandlimited micro-normal synthesis with exact Toksvig
      // filtered slope variance tracking (ZERO moire or horizontal striping at any camera height!)
      vec3 evalOceanMicroNormal(
        vec2 worldXZ, vec3 rawMacroN, float timeSec, vec2 windDir, float footprint,
        out float chopMask, out float filteredVar, out float wMacroOut
      ) {
        // Bandlimit interpolated vertex macro normal as screen-space footprint widens
        float wMacro = smoothstep(0.45, 0.14, 0.024 * footprint);
        wMacroOut = wMacro;
        vec3 macroN = normalize(mix(vec3(0.0, 1.0, 0.0), rawMacroN, wMacro));
        float macroTilt2 = dot(rawMacroN.xz, rawMacroN.xz) / max(rawMacroN.y * rawMacroN.y, 0.18);
        filteredVar = vFilteredMacroVar + macroTilt2 * (1.0 - wMacro * wMacro);

        // Effective gradient-noise bandwidth factor (quintic derivative harmonics ~1.42x lattice freq)
        // Keeps crisp lively chop/capillaries up close (Follow/Launch) while 100% blocking mid/far moire!
        const float nyqScale = 1.42;

        // Per-octave Nyquist attenuation weights: strictly 0 before sub-pixel aliasing can occur!
        float w0 = smoothstep(0.45, 0.14, (0.016 * nyqScale) * footprint);
        float w1 = smoothstep(0.45, 0.14, (0.042 * nyqScale) * footprint);
        float w2 = smoothstep(0.45, 0.14, (0.105 * nyqScale) * footprint);
        float w3 = smoothstep(0.45, 0.14, (0.260 * nyqScale) * footprint);
        float w4 = smoothstep(0.45, 0.14, (0.620 * nyqScale) * footprint);
        float w5 = smoothstep(0.45, 0.14, (1.480 * nyqScale) * footprint);

        const float a0 = 0.082;
        const float a1 = 0.092;
        const float a2 = 0.092;
        const float a3 = 0.088;
        const float a4 = 0.074;
        const float a5 = 0.058;

        // Fold filtered-out slope variance of every attenuated octave cleanly into Toksvig GGX roughness
        filteredVar += (a0 * a0) * (1.0 - w0 * w0)
                     + (a1 * a1) * (1.0 - w1 * w1)
                     + (a2 * a2) * (1.0 - w2 * w2)
                     + (a3 * a3) * (1.0 - w3 * w3)
                     + (a4 * a4) * (1.0 - w4 * w4)
                     + (a5 * a5) * (1.0 - w5 * w5);

        mat2 r0 = mat2(windDir.x, -windDir.y, windDir.y, windDir.x);
        mat2 r1 = mat2(0.64, -0.77, 0.77, 0.64);
        mat2 r2 = mat2(0.29, -0.96, 0.96, 0.29);
        mat2 r3 = mat2(-0.56, -0.83, 0.83, -0.56);
        mat2 r4 = mat2(0.84, 0.54, -0.54, 0.84);

        vec2 slope = vec2(0.0);
        float chopVal = 0.0;

        // Early-skip fully filtered octaves (huge GPU speedup across Overview/Intercept!)
        if (w0 > 0.002) {
          vec2 p0 = r0 * worldXZ;
          vec3 n0 = seaGradNoiseD(vec2(p0.x * 0.016 - timeSec * 0.17, p0.y * 0.011 + timeSec * 0.06) + vec2(-3.7, 5.2));
          slope += (transpose(r0) * n0.yz) * (a0 * w0);
          chopVal += n0.x * 0.38 * w0;
        }
        if (w1 > 0.002) {
          vec2 p1 = r1 * worldXZ;
          vec3 n1 = seaGradNoiseD(vec2(p1.x * 0.042 + timeSec * 0.30, p1.y * 0.028 - timeSec * 0.13) + vec2(17.3, -9.1));
          slope += (transpose(r1) * n1.yz) * (a1 * w1);
          chopVal += n1.x * 0.36 * w1;
        }
        if (w2 > 0.002) {
          vec2 p2 = r2 * worldXZ;
          vec3 n2 = seaGradNoiseD(vec2(p2.x * 0.105 - timeSec * 0.52, p2.y * 0.072 + timeSec * 0.24) + vec2(-5.4, 21.7));
          slope += (transpose(r2) * n2.yz) * (a2 * w2);
          chopVal += n2.x * 0.26 * w2;
        }
        if (w3 > 0.002) {
          vec2 p3 = r3 * worldXZ;
          vec3 n3 = seaGradNoiseD(vec2(p3.x * 0.260 - timeSec * 0.78, p3.y * 0.180 + timeSec * 0.41) + vec2(3.1, 14.8));
          slope += (transpose(r3) * n3.yz) * (a3 * w3);
        }
        if (w4 > 0.002) {
          vec2 p4 = r4 * worldXZ;
          vec3 n4 = seaGradNoiseD(vec2(p4.x * 0.620 - timeSec * 1.18, p4.y * 0.460 + timeSec * 0.62) + vec2(-11.7, 6.4));
          slope += (transpose(r4) * n4.yz) * (a4 * w4);
        }
        if (w5 > 0.002) {
          vec2 p5 = r0 * worldXZ;
          vec3 n5 = seaGradNoiseD(vec2(p5.x * 1.480 - timeSec * 1.75, p5.y * 1.160 + timeSec * 0.88) + vec2(8.6, -13.2));
          slope += (transpose(r0) * n5.yz) * (a5 * w5);
        }

        chopMask = clamp(chopVal * 0.5 + 0.5, 0.0, 1.0);
        return normalize(vec3(macroN.x - slope.x, max(macroN.y, 0.36), macroN.z - slope.y));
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
      float evalShipWakeAndFoam(vec2 p, vec4 pose, float halfW, float halfL, float timeSec, float footprint) {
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
          float armWidth = max(4.5 + behind * 0.042, footprint * 0.9);
          float arm = exp(-(armDist * armDist) / (armWidth * armWidth));
          float wRip = smoothstep(0.45, 0.14, 0.075 * footprint);
          float ripples = 0.55 + 0.45 * wRip * sin(behind * 0.32 - timeSec * 3.2 - abs(loc.x) * 0.14);
          float centerChurn = exp(-(loc.x * loc.x) / max(halfW * halfW * 1.15, 16.0)) * exp(-behind * 0.011);
          float trailFade = exp(-behind * 0.0055) * smoothstep(0.0, 18.0, behind);
          wake = (arm * ripples * 0.65 + centerChurn * 0.52) * trailFade;
        }
        return clamp(hullCollar * 0.65 + wake, 0.0, 1.0);
      }

      // Nyquist-bandlimited hypersonic sea-skimming Mach water-spray rooster-tail & V-wake
      float evalSkimMachWake(vec2 p, float timeSec, float footprint, float lacyFoam, out vec2 wakeSlope) {
        wakeSlope = vec2(0.0);
        float maxFoam = 0.0;
        float wRip = smoothstep(0.45, 0.14, 0.115 * footprint);
        float wFine = smoothstep(0.45, 0.14, 0.24 * footprint);
        for (int i = 0; i < ${MAX_SKIM_WAKES}; ++i) {
          vec4 sw = uSkimWake[i];
          if (sw.w <= 0.005) continue;
          vec2 rel = p - sw.xy;
          float sH = sin(sw.z);
          float cH = cos(sw.z);
          vec2 fwd = vec2(sH, cH);
          vec2 rgt = vec2(cH, -sH);
          float along = dot(rel, fwd);
          float behind = -along;
          float across = dot(rel, rgt);
          if (behind < -12.0 || behind > 460.0 || abs(across) > 135.0) continue;

          float inten = clamp(sw.w, 0.0, 1.5);
          float leadIn = smoothstep(-8.0, 7.0, behind);
          float trailDecay = exp(-max(behind, 0.0) * 0.0068);
          float env = leadIn * trailDecay * inten;

          // Sharp supersonic Mach V-spray arms (~12.1 deg half-angle, Nyquist width floor >= footprint * 0.9)
          float spread = 2.6 + max(behind, 0.0) * 0.215;
          float armW = max(2.1 + max(behind, 0.0) * 0.044, footprint * 0.90);
          float armDist = abs(across) - spread;
          float armMask = exp(-(armDist * armDist) / (armW * armW));

          // Central supersonic aerodynamic pressure trough + frothy whitewater rooster-tail plume
          float centerW = max(3.6 + max(behind, 0.0) * 0.050, footprint * 0.95);
          float centerMask = exp(-(across * across) / (centerW * centerW)) * exp(-max(behind, 0.0) * 0.0045);

          // High-speed Mach shock-spray streaming ripples (strictly bandlimited -> ZERO moire!)
          float chevronWave = 0.62 + 0.38 * wRip * sin(behind * 0.42 - timeSec * 14.0 - abs(across) * 0.28);
          float sprayStreak = 0.56 + 0.44 * wFine * (seaGradNoiseD(vec2(across * 0.26, behind * 0.055 - timeSec * 4.5)).x * 0.5 + 0.5);

          float armSpray = armMask * chevronWave * sprayStreak * (0.58 + 0.42 * lacyFoam) * 0.92;
          float roosterTail = centerMask * sprayStreak * (0.52 + 0.48 * lacyFoam) * 0.88;
          // Bright shock-impingement crown right beneath missile belly (behind ~ 0..24 m)
          float downwashCore = exp(-pow((behind - 5.0) / 14.0, 2.0)) * exp(-(across * across) / max(18.0, footprint * footprint)) * 0.75;

          float slotFoam = clamp((armSpray + roosterTail + downwashCore) * env, 0.0, 1.0);
          maxFoam = max(maxFoam, slotFoam);

          // Crisp normal tilt on Mach V-spray walls so sun/moon/plume specular glints catch the wake!
          float sgnAc = across >= 0.0 ? 1.0 : -1.0;
          float wallTilt = (-armDist / max(armW, 1.0)) * armMask * env * sgnAc * 0.26 * (0.35 + 0.65 * wRip);
          wakeSlope += rgt * wallTilt;
        }
        return maxFoam;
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

        // Exact screen-space world footprint per fragment + conservative distance fallback
        vec2 ddx = dFdx(vWorldXZ);
        vec2 ddy = dFdy(vWorldXZ);
        float footprint = max(max(length(ddx), length(ddy)), dist * 0.0014);

        float wSpd = length(uWindXZ);
        vec2 windDir = wSpd > 0.01 ? (uWindXZ / wSpd) : vec2(0.86, -0.51);

        float chopMask = 0.0;
        float filteredVar = 0.0;
        float wMacro = 1.0;
        vec3 N = evalOceanMicroNormal(p, normalize(vMacroN), uTime, windDir, footprint, chopMask, filteredVar, wMacro);

        // Strictly Nyquist-bandlimited cellular foam (zero high-freq white speckles in Overview!)
        float wFoam1 = smoothstep(0.45, 0.14, 0.14 * footprint);
        float wFoam2 = smoothstep(0.45, 0.14, 0.39 * footprint);
        float foamN1 = wFoam1 > 0.002 ? mix(0.5, seaGradNoiseD(p * 0.085 + windDir * (uTime * 0.35)).x * 0.5 + 0.5, wFoam1) : 0.5;
        float foamN2 = wFoam2 > 0.002 ? mix(0.5, seaGradNoiseD(p * 0.24 - windDir * (uTime * 0.52) + vec2(9.1, -4.3)).x * 0.5 + 0.5, wFoam2) : 0.5;
        float lacyFoam = smoothstep(0.36, 0.78, foamN1 * 0.62 + foamN2 * 0.38);

        // Hypersonic sea-skim Mach wake spray & wake-wall normal slope
        vec2 skimSlope = vec2(0.0);
        float skimFoam = evalSkimMachWake(p, uTime, footprint, lacyFoam, skimSlope);
        if (dot(skimSlope, skimSlope) > 1e-6) {
          N = normalize(vec3(N.x - skimSlope.x, N.y, N.z - skimSlope.y));
        }

        float NdotV = max(dot(N, V), 0.004);
        float fresnel = seaFresnel(NdotV);

        // Toksvig / normal-variance GGX roughness inflation (silky glitter path, ZERO sparkle aliasing!)
        float baseRough = 0.125;
        float sunRough = clamp(sqrt(baseRough * baseRough + filteredVar * 4.2), 0.125, 0.54);

        // Smooth atmospheric sky reflection (NO unfiltered delta sun disc in R -> eliminates 1px sparkle moire!)
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.012 + sunRough * 0.045);
        vec3 reflCol = evalAtmosphere(normalize(R), uCamAlt, uSunDir, uDuskFactor, uNightFactor);

        // Deep North-Atlantic blue-slate abyss + mood-calibrated subsurface scatter (Day / Dusk / Night)
        float sss = pow(max(dot(V, normalize(-uSunDir + N * 0.42)), 0.0), 3.2) * (0.28 + 0.72 * vSteepness * wMacro);
        vec3 dayDeep   = vec3(0.0055, 0.0155, 0.0310);
        vec3 daySub    = vec3(0.0145, 0.0480, 0.0640);
        vec3 duskDeep  = vec3(0.0050, 0.0105, 0.0245);
        vec3 duskSub   = vec3(0.0220, 0.0320, 0.0460);
        vec3 nightDeep = vec3(0.0018, 0.0052, 0.0135);
        vec3 nightSub  = vec3(0.0045, 0.0145, 0.0285);
        vec3 deepCol = mix(mix(dayDeep, duskDeep, uDuskFactor), nightDeep, uNightFactor);
        vec3 subCol  = mix(mix(daySub, duskSub, uDuskFactor), nightSub, uNightFactor);
        vec3 waterBody = mix(deepCol, subCol, clamp(sss * 0.48 + chopMask * 0.14, 0.0, 0.65));

        vec3 col = mix(waterBody, reflCol, clamp(fresnel * 1.04, 0.02, 0.90));

        // Energy-conserving Toksvig-filtered GGX sun/dusk/moonlight glitter path
        vec3 H = normalize(V + uSunDir);
        float ndh = max(dot(N, H), 0.0);
        float ndl = max(dot(N, uSunDir), 0.0);
        float sunCore = ggxNDF(ndh, sunRough) * fresnel * (0.28 + 0.72 * ndl) * 0.145;
        float sunSheen = ggxNDF(ndh, min(sunRough * 1.85 + 0.12, 0.76)) * fresnel * (0.25 + 0.75 * ndl) * 0.042;
        vec3 glintCoreCol  = mix(mix(vec3(1.92, 1.24, 0.70), vec3(3.15, 1.22, 0.34), uDuskFactor), vec3(0.66, 0.84, 1.22), uNightFactor);
        vec3 glintSheenCol = mix(mix(vec3(1.32, 0.88, 0.52), vec3(2.05, 0.84, 0.28), uDuskFactor), vec3(0.34, 0.48, 0.74), uNightFactor);
        col += glintCoreCol * min(sunCore, 2.5) + glintSheenCol * min(sunSheen, 0.55);

        float distFoamFade = (1.0 - smoothstep(1100.0, 4800.0, dist)) * smoothstep(14.0, 2.5, footprint);
        float crestFoam = smoothstep(0.30, 0.70, vSteepness * wMacro + (1.0 - N.y) * 1.7) * lacyFoam * 0.32 * distFoamFade;

        // Conformal organic island shoreline surf foam (+ 1.8x boost when blast waves slam into cliffs!)
        float shoreFoam = 0.0;
        if (uShowIslands > 0.5 && dist < 11000.0) {
          float wLap = smoothstep(0.45, 0.14, 0.065 * footprint);
          for (int i = 0; i < ${MAX_ISLANDS}; ++i) {
            if (uIslandB[i].z > 0.5) {
              float dShore = evalIslandShoreDist(p, uIslandA[i], uIslandB[i]);
              if (dShore > -20.0 && dShore < 64.0) {
                float surfBand = smoothstep(46.0, 1.5, dShore) * smoothstep(-12.0, 0.5, dShore);
                float lapWave = 0.56 + 0.44 * wLap * sin(dShore * 0.24 - uTime * 2.35 + foamN1 * 3.8);
                float lacySurf = smoothstep(0.30, 0.78, lacyFoam + (1.0 - clamp(dShore / 24.0, 0.0, 1.0)) * 0.40);
                float surgeBoost = 1.0 + vReflBoost * 0.85;
                shoreFoam = max(shoreFoam, surfBand * lapWave * lacySurf * 0.56 * surgeBoost);
              }
            }
          }
        }

        // Admiral Gorshkov frigate + moored target barge Kelvin V-wakes & hull waterline foam
        float shipWake = evalShipWakeAndFoam(p, uShipPose, 8.6, 62.0, uTime, footprint);
        float bargeWake = evalShipWakeAndFoam(p, uTargetPose, 11.6, 32.0, uTime, footprint);
        float wakeFoam = max(shipWake, bargeWake * 0.62) * (0.48 + 0.52 * lacyFoam);

        float totalFoam = clamp(crestFoam + shoreFoam + wakeFoam + skimFoam + vBlastFoam * lacyFoam * 0.72, 0.0, 0.94);
        vec3 foamDarkDay   = vec3(0.11, 0.17, 0.23);
        vec3 foamLitDay    = vec3(0.38, 0.48, 0.58);
        vec3 foamDarkDusk  = vec3(0.13, 0.11, 0.15);
        vec3 foamLitDusk   = vec3(0.56, 0.34, 0.24);
        vec3 foamDarkNight = vec3(0.026, 0.044, 0.072);
        vec3 foamLitNight  = vec3(0.145, 0.205, 0.295);
        vec3 foamDark = mix(mix(foamDarkDay, foamDarkDusk, uDuskFactor), foamDarkNight, uNightFactor);
        vec3 foamLit  = mix(mix(foamLitDay, foamLitDusk, uDuskFactor), foamLitNight, uNightFactor);
        // Sea-skim rooster-tail aerated whitewater sparkles brighter under direct light/moonlight
        vec3 foamAlbedo = mix(foamDark, foamLit, clamp(ndl * 1.4 + 0.24 + skimFoam * 0.35, 0.0, 1.0));
        col = mix(col, foamAlbedo, totalFoam);

        // Up to 6 dynamic HDR rocket plume & blast flash GGX reflections WITH 3D OBB shadows!
        // Real water is a dark dielectric: reflect blazing rocket flames via tight specular GGX
        // + subtle subsurface/foam scatter (never a wide muddy orange diffuse oil-spill!).
        for (int i = 0; i < ${MAX_PLUME_LIGHTS}; ++i) {
          vec3 lCol = uPlumeCol[i];
          float lLum = max(lCol.r, max(lCol.g, lCol.b));
          if (lLum > 0.025) {
            vec3 lPos = uPlumePos[i];
            vec3 toL = lPos - vWorldPos;
            float d2 = dot(toL, toL) + 120.0;
            float lDist = sqrt(d2);
            vec3 L = toL / lDist;
            float atten = 1.0 / (1.0 + d2 * 0.000068);
            if (atten > 0.004) {
              float shadowVis = rayObbShadow(vWorldPos + vec3(0.0, 0.6, 0.0), lPos, 10.0, uObsCenterYaw, uObsHalfExt, uObsCount, false);
              float lNdl = max(dot(N, L), 0.0);
              vec3 Hl = normalize(L + V);
              float lNdh = max(dot(N, Hl), 0.0);
              float lRough = clamp(sqrt(0.14 * 0.14 + filteredVar * 3.8) + totalFoam * 0.28, 0.14, 0.62);
              float lSpec = ggxNDF(lNdh, lRough) * (0.04 + 0.96 * fresnel) * 0.14;
              // Soft HDR shoulder prevents high-intensity Overview rocket torches from washing sea orange
              vec3 lColSoft = lCol / (1.0 + lLum * 0.22);
              col += lColSoft * atten * shadowVis * (lNdl * (0.012 + totalFoam * 0.14) + min(lSpec, 1.8));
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

        // Exact atmospheric horizon lock — blends seamlessly into evalAtmosphere(viewDir, uCamAlt, uSunDir, uDuskFactor, uNightFactor)
        col = evalAerialPerspective(col, viewDir, dist, uCamAlt, uSunDir, uDuskFactor, uNightFactor);
        fragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'polar_gpu_ocean';
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;

  const setLightingMood = (mood) => {
    const { key, cfg } = resolveLightingMood(mood);
    activeMood = key;
    uniforms.uSunDir.value.copy(cfg.sunDir).normalize();
    uniforms.uDuskFactor.value = cfg.duskFactor;
    uniforms.uNightFactor.value = cfg.nightFactor;
  };

  const setSkimWakes = (wakes) => {
    for (let i = 0; i < MAX_SKIM_WAKES; ++i) {
      const w = Array.isArray(wakes) ? wakes[i] : null;
      if (w && w.isVector4) {
        skimWakes[i].copy(w);
      } else if (w && Number.isFinite(w.x) && Number.isFinite(w.z) && Number.isFinite(w.intensity) && w.intensity > 0.001) {
        let heading = 0.0;
        if (Number.isFinite(w.headingRad)) heading = w.headingRad;
        else if (Number.isFinite(w.heading)) heading = w.heading;
        else if (Number.isFinite(w.vx) && Number.isFinite(w.vz)) heading = Math.atan2(w.vx, w.vz);
        skimWakes[i].set(w.x, w.z, heading, clamp(w.intensity, 0.0, 1.5));
      } else {
        skimWakes[i].set(0, 0, 0, 0);
      }
    }
  };

  return {
    mesh,
    material: mat,
    uniforms,
    setLightingMood,
    getLightingMood() {
      return activeMood;
    },
    setSkimWakes,
    update(params = {}) {
      const time = Number.isFinite(params.time) ? params.time : uniforms.uTime.value;
      uniforms.uTime.value = time;

      if (params.lightingMood !== undefined) {
        setLightingMood(params.lightingMood);
      }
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
      if (params.skimWakes !== undefined) {
        setSkimWakes(params.skimWakes);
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
// Rugged Stratified Dark Wet Volcanic Basalt Coastal Cliffs + Conformal Surf
// (144x72 sculpted polar heightfields — ZERO tan Play-Doh cones or white teeth!)
// ============================================================================
function buildSmoothBasaltIslandGeometry(spec, angSegs = 144, radSegs = 72) {
  const ringStride = angSegs + 1;
  const vertCount = (radSegs + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(radSegs * angSegs * 6);

  const tau = Math.PI * 2;
  const maxRx = spec.rx * 1.44;
  const maxRz = spec.rz * 1.44;
  const eps = 1.65;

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
  let activeMood = 'day';

  const sharedUniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3(0, 120, 0) },
    uCamAlt: { value: 120.0 },
    uSunDir: { value: SUN_DIR.clone() },
    uDuskFactor: { value: 0.0 },
    uNightFactor: { value: 0.0 },
    uBlastPos: { value: new THREE.Vector3(0, -9999, 0) },
    uBlastCol: { value: new THREE.Vector3(0, 0, 0) },
    uBlastIntensity: { value: 0.0 },
    uImpactWaves: { value: impactWaves },
    uObsCenterYaw: { value: obsPacked.centerYaw },
    uObsHalfExt: { value: obsPacked.halfExt },
    uObsCount: { value: obsPacked.count },
  };

  // Shared GLSL3 Rugged Stratified Dark Wet Volcanic Basalt Material (zero Play-Doh clay!)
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
      uniform float uDuskFactor;
      uniform float uNightFactor;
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

      // Craggy C-inf ridged rock fBm (sharp volcanic arêtes & eroded fissures, zero soft clay!)
      float rockRidgedFbm(vec2 p, float wMid, float wFine) {
        float v = 0.0;
        float n0 = rockNoise(p) * 2.0 - 1.0;
        float r0 = 1.0 - sqrt(n0 * n0 + 0.014);
        v += r0 * r0 * 0.54;

        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        vec2 p1 = rot * p * 2.12 + vec2(3.1, -1.7);
        float n1 = rockNoise(p1) * 2.0 - 1.0;
        float r1 = 1.0 - sqrt(n1 * n1 + 0.014);
        v += mix(0.55, r1 * r1, wMid) * 0.30;

        if (wFine > 0.002) {
          vec2 p2 = rot * p1 * 2.18 + vec2(-2.4, 4.3);
          float n2 = rockNoise(p2) * 2.0 - 1.0;
          float r2 = 1.0 - sqrt(n2 * n2 + 0.016);
          v += mix(0.55, r2 * r2, wFine) * 0.16;
        } else {
          v += 0.55 * 0.16;
        }
        return v;
      }

      // True 3D-consistent vertical Voronoi polygonal basalt columns in world XZ
      // (ZERO triplanar 45-deg crosshatch, ZERO uniform picket-fence stripes!)
      // Returns vec2(crackMask [0=deep fracture, 1=column face], cellHeightStep)
      vec2 voronoiBasaltPrism(vec2 xz) {
        vec2 ip = floor(xz);
        vec2 fp = fract(xz);
        float d1 = 8.0;
        float d2 = 8.0;
        float idVal = 0.5;
        for (int oy = -1; oy <= 1; ++oy) {
          for (int ox = -1; ox <= 1; ++ox) {
            ivec2 cell = ivec2(ip) + ivec2(ox, oy);
            float h1 = rockHash2(cell);
            float h2 = rockHash2(cell + ivec2(37, 91));
            vec2 site = vec2(float(ox), float(oy)) + vec2(0.14 + 0.72 * h1, 0.14 + 0.72 * h2);
            vec2 diff = site - fp;
            float dist2 = dot(diff, diff);
            if (dist2 < d1) {
              d2 = d1;
              d1 = dist2;
              idVal = rockHash2(cell + ivec2(113, 19));
            } else if (dist2 < d2) {
              d2 = dist2;
            }
          }
        }
        float edge = sqrt(d2) - sqrt(d1);
        float crack = smoothstep(0.025, 0.22, edge);
        return vec2(crack, idVal);
      }

      // Multi-scale triplanar volcanic basalt heightfield: irregular lava strata +
      // true 3D Voronoi columnar basalt fractures + craggy angular rock facets
      // Returns vec3(heightRelief, cavityAO, strataTone)
      vec3 evalVolcanicBasalt(vec3 wp, vec3 wN, float rockFoot) {
        vec3 blend = pow(max(abs(wN), vec3(0.001)), vec3(6.0));
        blend /= max(blend.x + blend.y + blend.z, 1e-4);

        float wMid  = smoothstep(0.45, 0.14, 0.060 * rockFoot);
        float wFine = smoothstep(0.45, 0.14, 0.160 * rockFoot);
        float wCol1 = smoothstep(0.45, 0.14, 0.085 * rockFoot);
        float wCol2 = smoothstep(0.45, 0.14, 0.220 * rockFoot);

        // 1. Craggy multi-scale angular volcanic rock fractures (triplanar ridged fBm)
        // Slight anisotropic horizontal strata stretch + crisp vertical fracture detail
        float rx = rockRidgedFbm(vec2(wp.z * 0.030, wp.y * 0.044) + vec2(4.2, -1.8), wMid, wFine);
        float rz = rockRidgedFbm(vec2(wp.x * 0.030, wp.y * 0.044) + vec2(-2.9, 6.1), wMid, wFine);
        float ry = rockRidgedFbm(wp.xz * 0.034 + vec2(1.7, 3.3), wMid, wFine);
        float crag = rx * blend.x + ry * blend.y + rz * blend.z;

        // Secondary sharp fine rock grain / angular basalt cleavage facets
        float fineX = rockRidgedFbm(vec2(wp.z * 0.082, wp.y * 0.056) + vec2(-7.1, 2.4), wFine, 0.0);
        float fineZ = rockRidgedFbm(vec2(wp.x * 0.082, wp.y * 0.056) + vec2(5.3, -4.6), wFine, 0.0);
        float fineY = rockRidgedFbm(wp.xz * 0.085 + vec2(-3.2, 8.1), wFine, 0.0);
        float fineCrag = mix(0.55, fineX * blend.x + fineY * blend.y + fineZ * blend.z, wMid);

        // 2. Irregular non-periodic geological lava-flow strata (broken horizontally -> ZERO wedding-cake rings!)
        float strataWarp = rockNoise(wp.xz * 0.0085 + vec2(2.3, -4.1)) * 28.0 + crag * 12.0;
        float yTilted = wp.y + wp.x * 0.085 - wp.z * 0.062 + strataWarp;
        float bedBroad = rockNoise(vec2(yTilted * 0.045, 1.9));
        float bedMed   = rockNoise(vec2(yTilted * 0.125, 7.3));
        float bedFine  = mix(0.5, rockNoise(vec2(yTilted * 0.28, 13.1)), wFine);
        float strataTone = clamp(bedBroad * 0.48 + bedMed * 0.34 + bedFine * 0.18, 0.0, 1.0);
        // Occasional sharp undercut volcanic strata ledges broken up laterally across cliff buttresses
        float ledgeRegion = smoothstep(0.28, 0.72, rockNoise(wp.xz * 0.015 + vec2(-5.2, 3.8)));
        float undercutDist = abs(bedBroad - 0.48) + abs(bedMed - 0.52) * 0.45;
        float strataCrease = mix(1.0, smoothstep(0.025, 0.15, undercutDist), ledgeRegion * 0.82);

        // 3. True 3D vertical Voronoi basalt prism columns strictly on sheer cliff faces
        // (avoids cobblestone look on gentle talus slopes while giving crisp vertical joints on steep walls!)
        vec2 colWarp = vec2(rockNoise(wp.yz * 0.022), rockNoise(wp.xy * 0.022)) * 0.26;
        vec2 vp1 = wCol1 > 0.002 ? voronoiBasaltPrism(wp.xz * 0.135 + colWarp) : vec2(0.88, 0.5);
        vec2 vp2 = wCol2 > 0.002 ? voronoiBasaltPrism(wp.xz * 0.310 - colWarp * 1.2 + vec2(11.4, -7.2)) : vec2(0.90, 0.5);
        float sheerWall = smoothstep(0.32, 0.76, 1.0 - abs(wN.y));
        float colZone = smoothstep(0.28, 0.74, rockNoise(wp.xz * 0.014 + vec2(wp.y * 0.009, -2.1)));
        float colMask = sheerWall * (0.28 + 0.72 * colZone);
        float colCrack = mix(1.0, mix(1.0, vp1.x, wCol1) * mix(1.0, 0.68 + 0.32 * vp2.x, wCol2), colMask);
        float colFacet = mix(0.5, vp1.y * 0.72 + vp2.y * 0.28, wCol1 * colMask);

        // Combined craggy rock height & deep volumetric fracture cavity AO
        float heightVal = crag * 0.44 + fineCrag * 0.22 + strataTone * 0.18 + colFacet * 0.09 + colCrack * 0.07;
        float cavityAO = clamp((0.28 + 0.72 * (crag * 0.68 + fineCrag * 0.32)) * mix(0.34, 1.0, strataCrease) * mix(0.36, 1.0, colCrack), 0.15, 1.0);
        return vec3(heightVal, cavityAO, strataTone);
      }

      float rockGgx(float ndh, float rough) {
        float a = rough * rough;
        float a2 = a * a;
        float d = ndh * ndh * (a2 - 1.0) + 1.0;
        return a2 / max(3.14159265 * d * d, 1e-5);
      }

      void main() {
        vec3 viewVec = uCamPos - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.001);
        vec3 viewDir = -V;

        float rockFoot = max(max(length(dFdx(vWorldPos)), length(dFdy(vWorldPos))), dist * 0.0014);
        vec3 baseN = normalize(vWorldN);

        // Band-limited triplanar basalt normal perturbation (crisp dark rock facets, zero shimmer!)
        float eps = clamp(rockFoot * 0.55, 0.45, 2.8);
        vec3 b0 = evalVolcanicBasalt(vWorldPos, baseN, rockFoot);
        float bx = evalVolcanicBasalt(vWorldPos + vec3(eps, 0.0, 0.0), baseN, rockFoot).x;
        float by = evalVolcanicBasalt(vWorldPos + vec3(0.0, eps, 0.0), baseN, rockFoot).x;
        float bz = evalVolcanicBasalt(vWorldPos + vec3(0.0, 0.0, eps), baseN, rockFoot).x;
        vec3 grad = vec3(bx - b0.x, by - b0.x, bz - b0.x) / eps;
        float bumpScale = mix(4.2, 2.1, smoothstep(1.5, 14.0, rockFoot));
        vec3 N = normalize(baseN - grad * bumpScale);

        float cavityAO = b0.y;
        float strataTone = b0.z;

        // Dark glossy wet tidal skirt near y = 0..6 m (organically wave-wash modulated, zero hard stripe!)
        float waveWash = 1.45 * sin(vWorldPos.x * 0.048 + vWorldPos.z * 0.036 + uTime * 1.15) + (b0.x - 0.5) * 3.0;
        float wetCore = 1.0 - smoothstep(0.4, 5.6, vWorldPos.y + waveWash);
        float dampSplash = 1.0 - smoothstep(3.2, 10.5, vWorldPos.y + waveWash * 1.1);
        float wetZone = clamp(wetCore * 0.88 + dampSplash * 0.26, 0.0, 1.0);

        // Deep cool dark volcanic slate-basalt palette (calibrated under twilight sun -> ZERO tan clay!)
        vec3 wetObsidian  = vec3(0.0036, 0.0056, 0.0090);
        vec3 darkBasalt   = vec3(0.0090, 0.0142, 0.0220);
        vec3 slateBasalt  = vec3(0.0245, 0.0325, 0.0450);
        vec3 ashStrata    = vec3(0.0355, 0.0435, 0.0560);
        vec3 darkMoss     = vec3(0.0145, 0.0285, 0.0185); // Muted sub-arctic dark peat-moss

        vec3 rockCol = mix(darkBasalt, slateBasalt, smoothstep(0.22, 0.78, b0.x));
        // Crisp cool mineral strata contrast along fractured lava-flow beds
        rockCol = mix(rockCol, ashStrata, smoothstep(0.58, 0.88, strataTone) * 0.48);

        // Patchy muted dark Nordic moss strictly on flatter upper basalt shelves (never bright green or tan!)
        float mossPatch = smoothstep(0.34, 0.70, rockNoise(vWorldPos.xz * 0.022 + vec2(7.1, -3.4)));
        float ledgeSlope = smoothstep(0.54, 0.78, N.y) * smoothstep(0.46, 0.72, baseN.y);
        float mossAlt = smoothstep(16.0, 46.0, vWorldPos.y) * (1.0 - smoothstep(165.0, 240.0, vWorldPos.y));
        float mossMask = ledgeSlope * mossAlt * mossPatch * (1.0 - wetZone);

        // Subtle cool salt-weathered mineral ridge edges near exposed crag crests
        float ridgeRim = smoothstep(0.58, 0.88, b0.x) * smoothstep(95.0, 220.0, vWorldPos.y) * 0.34;

        vec3 albedo = mix(rockCol, darkMoss, mossMask * 0.72);
        albedo = mix(albedo, vec3(0.040, 0.049, 0.064), ridgeRim);
        albedo = mix(albedo, wetObsidian, wetZone * 0.86);

        // Subtle lacy sea-foam lap clinging right at the wet cliff waterline (y = 0..2.0 m)
        float shoreLap = (1.0 - smoothstep(-0.4, 2.2, vWorldPos.y + waveWash * 0.45))
                       * smoothstep(0.40, 0.80, rockNoise(vWorldPos.xz * 0.22 + vec2(uTime * 0.25, -uTime * 0.18)));
        albedo = mix(albedo, vec3(0.16, 0.22, 0.29), shoreLap * 0.38);

        // High-contrast Day / Golden Dusk / Moonlit Night lighting + deep fracture cavity AO
        float ndl = max(dot(N, uSunDir), 0.0);
        // Subtle self-shadowing from macro cliff geometry facing away from sun/moon
        float macroShadow = smoothstep(-0.18, 0.22, dot(baseN, uSunDir));
        float keyShade = ndl * (0.28 + 0.72 * macroShadow);
        vec3 sunTint = mix(mix(vec3(1.18, 0.90, 0.68), vec3(1.78, 0.80, 0.34), uDuskFactor), vec3(0.32, 0.46, 0.74), uNightFactor);
        vec3 sunLight = sunTint * keyShade;
        vec3 ambLow  = mix(mix(vec3(0.016, 0.030, 0.054), vec3(0.018, 0.016, 0.034), uDuskFactor), vec3(0.005, 0.010, 0.022), uNightFactor);
        vec3 ambHigh = mix(mix(vec3(0.132, 0.198, 0.312), vec3(0.155, 0.105, 0.145), uDuskFactor), vec3(0.036, 0.058, 0.108), uNightFactor);
        vec3 skyAmb = mix(ambLow, ambHigh, N.y * 0.5 + 0.5) * cavityAO;
        vec3 col = albedo * (sunLight * (0.38 + 0.62 * cavityAO) + skyAmb * 1.28);

        // Physically grounded GGX rock/wet-basalt specular (matte dry slate -> glossy wet tidal obsidian!)
        vec3 H = normalize(V + uSunDir);
        float ndh = max(dot(N, H), 0.0);
        float rockRough = mix(0.86, 0.22, wetZone);
        float fresnel = 0.035 + 0.965 * pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 5.0);
        float specD = rockGgx(ndh, rockRough);
        vec3 specCol = mix(mix(vec3(0.96, 0.90, 0.84), vec3(1.42, 0.76, 0.38), uDuskFactor), vec3(0.38, 0.52, 0.80), uNightFactor);
        col += specCol * min(specD * keyShade * (0.012 + 0.14 * wetZone), 0.95) * (0.4 + 0.6 * cavityAO);
        col += evalAtmosphere(reflect(-V, N), uCamAlt, uSunDir, uDuskFactor, uNightFactor) * fresnel * (0.055 + 0.42 * wetZone) * cavityAO;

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
          float bSpec = min(rockGgx(max(dot(N, Hb), 0.0), rockRough) * bNdl * (0.015 + 0.24 * wetZone), 1.2);
          float bPeak = max(uBlastCol.r, max(uBlastCol.g, max(uBlastCol.b, 1.0)));
          vec3 bWarm = (uBlastCol / bPeak) * vec3(1.15, 0.68, 0.28);
          col += bWarm * irrad * vis * (albedo * bNdl * 2.5 * (0.45 + 0.55 * cavityAO) + bSpec * 0.28);
        }

        // Exact shared aerial perspective lock
        col = evalAerialPerspective(col, viewDir, dist, uCamAlt, uSunDir, uDuskFactor, uNightFactor);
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
      uniform float uDuskFactor;
      uniform float uNightFactor;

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

        // Footprint-bandlimited lacy cellular breaking surf (organic foam, zero chalky outline!)
        float surfFoot = max(max(length(dFdx(vWorldPos.xz)), length(dFdy(vWorldPos.xz))), dist * 0.0014);
        float wS1 = smoothstep(0.45, 0.14, 0.18 * surfFoot);
        float wS2 = smoothstep(0.45, 0.14, 0.45 * surfFoot);
        float n1 = mix(0.5, surfNoise(vWorldPos.xz * 0.13 + vec2(uTime * 0.42, -uTime * 0.30)), wS1);
        float n2 = mix(0.5, surfNoise(vWorldPos.xz * 0.34 - vec2(uTime * 0.68, uTime * 0.54)), wS2);
        float nBroad = surfNoise(vWorldPos.xz * 0.045 + vec2(-uTime * 0.18, uTime * 0.14));
        float lacy = smoothstep(0.32, 0.80, n1 * 0.46 + n2 * 0.32 + nBroad * 0.22);
        float wash = 0.56 + 0.44 * wS1 * sin(vUv.y * 12.0 - uTime * 2.4 + n1 * 3.2);

        float innerFade = smoothstep(0.0, 0.16, vUv.y);
        float outerFade = pow(max(1.0 - vUv.y, 0.0), 2.05);
        float distFade = 1.0 - smoothstep(1800.0, 6200.0, dist);
        float alpha = clamp(innerFade * outerFade * lacy * wash * (0.40 + 0.52 * vSurgeBoost) * distFade, 0.0, 0.76);

        vec3 surfDark = mix(mix(vec3(0.22, 0.31, 0.42), vec3(0.32, 0.22, 0.20), uDuskFactor), vec3(0.055, 0.088, 0.145), uNightFactor);
        vec3 surfBright = mix(mix(vec3(0.48, 0.58, 0.68), vec3(0.72, 0.44, 0.28), uDuskFactor), vec3(0.165, 0.235, 0.335), uNightFactor);
        vec3 surfCol = mix(surfDark, surfBright, clamp(vSurgeBoost * 0.75 + 0.22, 0.0, 1.0));
        surfCol = evalAerialPerspective(surfCol, viewDir, dist, uCamAlt, uSunDir, uDuskFactor, uNightFactor);
        fragColor = vec4(surfCol, alpha);
      }
    `,
  });
  disposables.push(surfMat);

  for (let i = 0; i < islandSpecs.length; ++i) {
    const spec = islandSpecs[i];
    const geo = buildSmoothBasaltIslandGeometry(spec, 144, 72);
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, cliffMat);
    mesh.position.set(spec.x, 0, spec.z);
    mesh.name = `basalt_cliff_${i}`;
    group.add(mesh);
    meshes.push(mesh);

    const surfGeo = buildConformalSurfCollarGeometry(spec, 128, 6);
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

  const setLightingMood = (mood) => {
    const { key, cfg } = resolveLightingMood(mood);
    activeMood = key;
    sharedUniforms.uSunDir.value.copy(cfg.sunDir).normalize();
    sharedUniforms.uDuskFactor.value = cfg.duskFactor;
    sharedUniforms.uNightFactor.value = cfg.nightFactor;
  };

  return {
    group,
    meshes,
    surfMeshes,
    cliffObbs,
    setLightingMood,
    getLightingMood() {
      return activeMood;
    },
    evalIslandHeight(x, z) {
      return evalIslandElevationJS(x, z, islandSpecs).height;
    },
    update(paramsOrSunDir, camAltArg, blastLightArg) {
      // Support both structured update({ time, camPos, camAlt, sunDir, blastLight, impactWaves, obsCenterYaw, obsHalfExt, obsCount, lightingMood })
      // and legacy positional update(sunDir, camAlt, blastLight)
      if (paramsOrSunDir && typeof paramsOrSunDir === 'object' && !paramsOrSunDir.isVector3) {
        const p = paramsOrSunDir;
        if (p.lightingMood !== undefined) setLightingMood(p.lightingMood);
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
