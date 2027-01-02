// High-craft 32-segment aerospace PBR missile models, Oreshnik Stage-1/Stage-2 assemblies,
// 16 finned Cluster submunition darts, coastal M903 Patriot + AN/MPQ-65 / Pantsir-S1 battery,
// Admiral Gorshkov frigate GLB calibration, and moored naval target barge.
// Zero unseeded Math.random(), zero raw 90-deg PBR BoxGeometry, cold studio uHeat = 0 default.

import * as THREE from 'three';
import {
  Type,
  noseTip,
  tailTip,
  bodyRadius,
  outerRadius,
  clamp,
} from './missile_math.js?v=28';
import { patriotVisualSpec } from './patriot_sim.js?v=28';

// ============================================================================
// Deterministic Hash & Value Noise Helpers (Zero Math.random)
// ============================================================================
function hash01(seed, salt) {
  let x = ((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function hash2D(ix, iy, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileNoise2D(u, v, freq, seed) {
  const px = u * freq;
  const py = v * freq;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % freq) + freq) % freq;
  const iy0 = ((y0 % freq) + freq) % freq;
  const ix1 = (ix0 + 1) % freq;
  const iy1 = (iy0 + 1) % freq;
  const n00 = hash2D(ix0, iy0, seed);
  const n10 = hash2D(ix1, iy0, seed);
  const n01 = hash2D(ix0, iy1, seed);
  const n11 = hash2D(ix1, iy1, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function smoothstepJS(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ============================================================================
// Shared Procedural PBR Atlas Builders (Pure DataTexture — Works in WebGL2 & Node)
// ============================================================================
let _aerospaceAtlasCache = null;
let _industrialMapsCache = null;

function buildNormalFromHeight(heightBuf, size, strength) {
  const normData = new Uint8Array(size * size * 4);
  const mask = size - 1;
  for (let y = 0; y < size; ++y) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const rowM = ym * size;
    const row0 = y * size;
    const rowP = yp * size;
    for (let x = 0; x < size; ++x) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const hL = heightBuf[row0 + xm];
      const hR = heightBuf[row0 + xp];
      const hD = heightBuf[rowM + x];
      const hU = heightBuf[rowP + x];
      const hDL = heightBuf[rowM + xm];
      const hDR = heightBuf[rowM + xp];
      const hUL = heightBuf[rowP + xm];
      const hUR = heightBuf[rowP + xp];
      const dx = ((hR - hL) * 2.0 + (hUR - hUL) + (hDR - hDL)) * strength;
      const dy = ((hU - hD) * 2.0 + (hUR - hDR) + (hUL - hDL)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      const o = (row0 + x) * 4;
      normData[o] = Math.round(clamp((-dx * invLen) * 0.5 + 0.5, 0, 1) * 255);
      normData[o + 1] = Math.round(clamp((-dy * invLen) * 0.5 + 0.5, 0, 1) * 255);
      normData[o + 2] = Math.round(clamp((dz * invLen) * 0.5 + 0.5, 0, 1) * 255);
      normData[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeDataTexture(data, size, isSRGB = false) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1024x1024 procedural aerospace PBR atlas:
 * - albedoMap: subtle panel tonal variation, dielectric radome collar, weathered stencil rings
 * - roughnessMap: dielectric matte ceramic radome (0.54) vs brushed titanium (0.24..0.38) vs scorched nozzle
 * - metalnessMap: ceramic nose (0.06) vs satin titanium body (0.85) vs composite service hatches (0.34)
 * - normalMap: crisp bulkhead seams, axial stringers, flush rivet rows, service hatch bevels
 */
export function getAerospacePbrAtlas() {
  if (_aerospaceAtlasCache) return _aerospaceAtlasCache;
  const size = 1024;
  const pxCount = size * size;
  const albedoData = new Uint8Array(pxCount * 4);
  const roughData = new Uint8Array(pxCount * 4);
  const metalData = new Uint8Array(pxCount * 4);
  const heightBuf = new Float32Array(pxCount);

  // Circumferential bulkhead seams along V (0 = aft nozzle, 1 = nose tip)
  const bulkheadVs = [0.09, 0.19, 0.34, 0.50, 0.66, 0.78, 0.87];
  const axialUs = [0.0, 0.25, 0.5, 0.75];

  // Precompute per-row fine circumferential lathe brushing
  const rowBrush = new Float32Array(size);
  for (let y = 0; y < size; ++y) {
    rowBrush[y] = (hash01(2903, y * 13 + 7) - 0.5) * 0.12 + (hash01(8819, (y >> 1) * 7 + 3) - 0.5) * 0.06;
  }

  for (let y = 0; y < size; ++y) {
    const v = y / size;
    const radomeMask = smoothstepJS(0.775, 0.790, v);
    const aftScorchMask = 1.0 - smoothstepJS(0.0, 0.145, v);
    const bandPanel = Math.floor(v * 7.0);
    const brushY = rowBrush[y];

    // Check distance to nearest bulkhead ring
    let minSeamV = 1.0;
    let nearRivetV = 1.0;
    for (let s = 0; s < bulkheadVs.length; ++s) {
      const dv = Math.abs(v - bulkheadVs[s]);
      if (dv < minSeamV) minSeamV = dv;
      const dr = Math.abs(dv - 0.0085);
      if (dr < nearRivetV) nearRivetV = dr;
    }
    const seamVGroove = 1.0 - smoothstepJS(0.0008, 0.0023, minSeamV);

    // Subtle dark tactical identification ring near v = 0.665..0.682 & thin amber-olive warning stripe at 0.348..0.354
    const darkStencilRing = smoothstepJS(0.662, 0.665, v) * (1.0 - smoothstepJS(0.680, 0.683, v));
    const cautionRing = smoothstepJS(0.346, 0.348, v) * (1.0 - smoothstepJS(0.353, 0.355, v));

    const rowOffset = y * size;
    for (let x = 0; x < size; ++x) {
      const u = x / size;
      const colPanel = Math.floor(u * 4.0);
      const panelHash = hash2D(colPanel, bandPanel, 733);

      // Axial stringer seam
      let minSeamU = 1.0;
      for (let k = 0; k < axialUs.length; ++k) {
        let du = Math.abs(u - axialUs[k]);
        if (du > 0.5) du = 1.0 - du;
        if (du < minSeamU) minSeamU = du;
      }
      const seamUGroove = (1.0 - smoothstepJS(0.0006, 0.0020, minSeamU)) * (1.0 - radomeMask);

      // Countersunk rivets running parallel to bulkheads
      let rivet = 0.0;
      if (nearRivetV < 0.0032 && radomeMask < 0.5) {
        const rivetPeriod = 1.0 / 48.0;
        const ru = ((u % rivetPeriod) / rivetPeriod) - 0.5;
        const rDist = Math.hypot(ru * rivetPeriod, nearRivetV);
        rivet = 1.0 - smoothstepJS(0.0012, 0.0026, rDist);
      }

      // Flush recessed service access hatches on mid-body
      const hatchU = Math.abs(((u + 0.125) % 0.5) - 0.25);
      const hatchV = Math.abs(v - 0.42);
      const inHatch = hatchU < 0.036 && hatchV < 0.026 ? 1.0 : 0.0;
      const hatchEdge =
        (Math.abs(hatchU - 0.036) < 0.0022 && hatchV <= 0.028) ||
        (Math.abs(hatchV - 0.026) < 0.0022 && hatchU <= 0.038)
          ? 1.0
          : 0.0;

      // Multi-scale weathered metal micro-grain
      const weatherLow = tileNoise2D(u, v, 8, 17);
      const weatherMid = tileNoise2D(u, v, 24, 53);
      const streak = tileNoise2D(u * 0.5, v * 4.0, 16, 97);

      const groove = clamp(Math.max(seamVGroove, seamUGroove * 0.85, hatchEdge * 0.9, rivet * 0.55), 0, 1);

      // Albedo value (neutral sRGB carrier multiplied by per-missile tactical tint)
      let baseLum = 0.78 + (panelHash - 0.5) * 0.08 + (weatherLow - 0.5) * 0.09 + (weatherMid - 0.5) * 0.04 + brushY * 0.25;
      baseLum *= 1.0 - groove * 0.48;
      baseLum *= 1.0 - inHatch * 0.07;

      let ar = baseLum;
      let ag = baseLum;
      let ab = baseLum;

      // Matte ceramic nosecone dielectric neutral shift
      if (radomeMask > 0.001) {
        const radL = 0.64 + (weatherMid - 0.5) * 0.035;
        ar = ar * (1 - radomeMask) + radL * 0.97 * radomeMask;
        ag = ag * (1 - radomeMask) + radL * 0.98 * radomeMask;
        ab = ab * (1 - radomeMask) + radL * 1.01 * radomeMask;
      }

      // Heat-blued & soot-darkened aft section near rocket nozzle
      if (aftScorchMask > 0.001) {
        const soot = aftScorchMask * (0.55 + 0.30 * streak);
        ar *= 1.0 - soot * 0.58;
        ag *= 1.0 - soot * 0.54;
        ab *= 1.0 - soot * 0.46;
      }

      // Restrained tactical identification markings
      if (darkStencilRing > 0.001) {
        const m = darkStencilRing * 0.62;
        ar *= 1.0 - m;
        ag *= 1.0 - m;
        ab *= 1.0 - m;
      }
      if (cautionRing > 0.001) {
        const m = cautionRing * 0.68;
        ar = ar * (1 - m) + 0.76 * m;
        ag = ag * (1 - m) + 0.62 * m;
        ab = ab * (1 - m) + 0.22 * m;
      }

      // Roughness: brushed titanium ~0.28, ceramic nosecone ~0.54, scorched aft ~0.46, seam groove ~0.76
      let rough = 0.27 + (panelHash - 0.5) * 0.07 + brushY * 0.55 + (weatherLow - 0.5) * 0.11 + (weatherMid - 0.5) * 0.05;
      rough = rough * (1 - radomeMask) + (0.54 + (weatherMid - 0.5) * 0.05) * radomeMask;
      rough = rough * (1 - aftScorchMask * 0.6) + 0.48 * (aftScorchMask * 0.6);
      rough = rough * (1 - inHatch * 0.5) + 0.44 * (inHatch * 0.5);
      rough = clamp(rough + groove * 0.36, 0.14, 0.92);

      // Metalness: dielectric ceramic radome (0.06) vs satin titanium fuselage (0.86) vs hatch (0.38)
      let metal = 0.86 + (panelHash - 0.5) * 0.06 - (weatherLow - 0.5) * 0.06;
      metal = metal * (1 - radomeMask) + 0.06 * radomeMask;
      metal = metal * (1 - inHatch * 0.6) + 0.36 * (inHatch * 0.6);
      metal = metal * (1 - darkStencilRing * 0.75) + 0.14 * (darkStencilRing * 0.75);
      metal = metal * (1 - cautionRing * 0.80) + 0.12 * (cautionRing * 0.80);
      metal = clamp(metal * (1.0 - groove * 0.5), 0.04, 0.95);

      const idx = rowOffset + x;
      heightBuf[idx] =
        0.5 +
        brushY * 0.12 +
        (weatherMid - 0.5) * 0.06 -
        seamVGroove * 0.55 -
        seamUGroove * 0.42 -
        hatchEdge * 0.46 -
        rivet * 0.32 -
        inHatch * 0.05;

      const o = idx * 4;
      albedoData[o] = Math.round(clamp(ar, 0, 1) * 255);
      albedoData[o + 1] = Math.round(clamp(ag, 0, 1) * 255);
      albedoData[o + 2] = Math.round(clamp(ab, 0, 1) * 255);
      albedoData[o + 3] = 255;

      const rv = Math.round(rough * 255);
      roughData[o] = rv;
      roughData[o + 1] = rv;
      roughData[o + 2] = rv;
      roughData[o + 3] = 255;

      const mv = Math.round(metal * 255);
      metalData[o] = mv;
      metalData[o + 1] = mv;
      metalData[o + 2] = mv;
      metalData[o + 3] = 255;
    }
  }

  _aerospaceAtlasCache = {
    albedoMap: makeDataTexture(albedoData, size, true),
    roughnessMap: makeDataTexture(roughData, size, false),
    metalnessMap: makeDataTexture(metalData, size, false),
    normalMap: buildNormalFromHeight(heightBuf, size, 1.85),
  };
  return _aerospaceAtlasCache;
}

/**
 * 512x512 procedural industrial concrete, weathered steel, radar phased-array face,
 * and naval target barge bullseye textures (pure DataTexture, deterministic).
 */
function getIndustrialPbrMaps() {
  if (_industrialMapsCache) return _industrialMapsCache;
  const size = 512;
  const pxCount = size * size;

  // 1. Concrete Revetment Slab PBR (expansion joints, aggregate grain, blast scorch)
  const concAlb = new Uint8Array(pxCount * 4);
  const concRgh = new Uint8Array(pxCount * 4);
  const concH = new Float32Array(pxCount);

  // 2. Weathered Naval / Military Steel PBR
  const stlAlb = new Uint8Array(pxCount * 4);
  const stlRgh = new Uint8Array(pxCount * 4);
  const stlH = new Float32Array(pxCount);

  // 3. AN/MPQ-65 Octagonal Phased-Array T/R Element Matrix
  const radAlb = new Uint8Array(pxCount * 4);
  const radRgh = new Uint8Array(pxCount * 4);
  const radH = new Float32Array(pxCount);

  // 4. Naval Target Barge Bullseye Deck Pad
  const trgAlb = new Uint8Array(pxCount * 4);

  for (let y = 0; y < size; ++y) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; ++x) {
      const u = x / size;
      const idx = row + x;
      const o = idx * 4;

      const nLow = tileNoise2D(u, v, 6, 311);
      const nMid = tileNoise2D(u, v, 18, 619);
      const nHi = tileNoise2D(u, v, 48, 977);
      const grit = nLow * 0.45 + nMid * 0.35 + nHi * 0.20;

      // Concrete slab expansion joints (4x4 slabs)
      const su = Math.abs(((u * 4.0) % 1.0) - 0.5);
      const sv = Math.abs(((v * 4.0) % 1.0) - 0.5);
      const joint = (su > 0.486 || sv > 0.486) ? 1.0 : 0.0;
      // Subtle yellow-ochre safety perimeter border near slab edge
      const hazardBand = (u > 0.035 && u < 0.062 && v > 0.04 && v < 0.96) ||
                         (u > 0.938 && u < 0.965 && v > 0.04 && v < 0.96) ||
                         (v > 0.035 && v < 0.062 && u > 0.04 && u < 0.96) ||
                         (v > 0.938 && v < 0.965 && u > 0.04 && u < 0.96)
        ? 1.0 : 0.0;
      // Blast scorch apron center-back
      const dScorch = Math.hypot((u - 0.5) * 1.4, (v - 0.28) * 1.7);
      const scorch = Math.exp(-dScorch * dScorch * 6.5) * (0.65 + 0.35 * nMid);

      let cBase = (0.34 + grit * 0.16) * (1.0 - joint * 0.45) * (1.0 - scorch * 0.52);
      let cr = cBase * 1.02;
      let cg = cBase * 1.00;
      let cb = cBase * 0.96;
      if (hazardBand > 0.5) {
        const worn = 0.65 + 0.25 * nMid;
        cr = cr * (1 - worn) + 0.72 * worn;
        cg = cg * (1 - worn) + 0.56 * worn;
        cb = cb * (1 - worn) + 0.14 * worn;
      }
      concAlb[o] = Math.round(clamp(cr, 0, 1) * 255);
      concAlb[o + 1] = Math.round(clamp(cg, 0, 1) * 255);
      concAlb[o + 2] = Math.round(clamp(cb, 0, 1) * 255);
      concAlb[o + 3] = 255;

      const cR = Math.round(clamp(0.74 + (1.0 - grit) * 0.18 + joint * 0.10 - scorch * 0.08, 0.55, 0.96) * 255);
      concRgh[o] = cR; concRgh[o + 1] = cR; concRgh[o + 2] = cR; concRgh[o + 3] = 255;
      concH[idx] = grit * 0.38 - joint * 0.62;

      // Weathered Military / Naval Steel plating
      const pU = Math.abs(((u * 6.0) % 1.0) - 0.5);
      const pV = Math.abs(((v * 3.0) % 1.0) - 0.5);
      const weld = (pU > 0.482 || pV > 0.485) ? 1.0 : 0.0;
      const rustStreak = smoothstepJS(0.62, 0.88, tileNoise2D(u * 2.0, v * 0.4, 10, 443)) * 0.24;
      const sLum = (0.48 + (nLow - 0.5) * 0.10 + (nHi - 0.5) * 0.05) * (1.0 - weld * 0.28);
      stlAlb[o] = Math.round(clamp(sLum + rustStreak * 0.28, 0, 1) * 255);
      stlAlb[o + 1] = Math.round(clamp(sLum + rustStreak * 0.08, 0, 1) * 255);
      stlAlb[o + 2] = Math.round(clamp(sLum - rustStreak * 0.08, 0, 1) * 255);
      stlAlb[o + 3] = 255;
      const sR = Math.round(clamp(0.42 + (1.0 - nMid) * 0.22 + rustStreak * 0.40 + weld * 0.18, 0.24, 0.90) * 255);
      stlRgh[o] = sR; stlRgh[o + 1] = sR; stlRgh[o + 2] = sR; stlRgh[o + 3] = 255;
      stlH[idx] = nMid * 0.22 + weld * 0.30;

      // Phased-Array Radar Face (micro-grid of circular T/R phase shifter cells)
      const cellFreq = 32.0;
      const cu = ((u * cellFreq) % 1.0) - 0.5;
      const cv = ((v * cellFreq) % 1.0) - 0.5;
      const cellR = Math.hypot(cu, cv);
      const trElem = 1.0 - smoothstepJS(0.24, 0.34, cellR);
      const radialD = Math.hypot(u - 0.5, v - 0.5);
      const arrayMask = 1.0 - smoothstepJS(0.38, 0.42, radialD);
      const radL = 0.24 + trElem * arrayMask * 0.16 + (nMid - 0.5) * 0.04;
      radAlb[o] = Math.round(clamp(radL * 0.94, 0, 1) * 255);
      radAlb[o + 1] = Math.round(clamp(radL * 0.98, 0, 1) * 255);
      radAlb[o + 2] = Math.round(clamp(radL * 0.88, 0, 1) * 255);
      radAlb[o + 3] = 255;
      const radR = Math.round(clamp(0.48 - trElem * arrayMask * 0.22, 0.20, 0.72) * 255);
      radRgh[o] = radR; radRgh[o + 1] = radR; radRgh[o + 2] = radR; radRgh[o + 3] = 255;
      radH[idx] = trElem * arrayMask * 0.45 + nHi * 0.06;

      // Target Barge Bullseye Deck (weathered steel deck + painted red/white target rings)
      const dx = (u - 0.5) * 2.0;
      const dy = (v - 0.5) * 2.0;
      const rd = Math.hypot(dx, dy);
      const wear = 0.82 + 0.18 * nMid;
      let tr = sLum * 0.42;
      let tg = sLum * 0.45;
      let tb = sLum * 0.49;
      if (rd < 0.76) {
        const ringOuter = rd > 0.58 && rd < 0.72;
        const ringMid = rd > 0.34 && rd < 0.48;
        const centerDot = rd < 0.18;
        const cross = (Math.abs(dx) < 0.035 || Math.abs(dy) < 0.035) && rd < 0.74;
        if (ringOuter || centerDot) {
          tr = 0.68 * wear; tg = 0.16 * wear; tb = 0.14 * wear;
        } else if (ringMid || cross) {
          tr = 0.76 * wear; tg = 0.77 * wear; tb = 0.75 * wear;
        }
      }
      trgAlb[o] = Math.round(clamp(tr, 0, 1) * 255);
      trgAlb[o + 1] = Math.round(clamp(tg, 0, 1) * 255);
      trgAlb[o + 2] = Math.round(clamp(tb, 0, 1) * 255);
      trgAlb[o + 3] = 255;
    }
  }

  _industrialMapsCache = {
    concreteAlbedo: makeDataTexture(concAlb, size, true),
    concreteRough: makeDataTexture(concRgh, size, false),
    concreteNormal: buildNormalFromHeight(concH, size, 1.5),
    steelAlbedo: makeDataTexture(stlAlb, size, true),
    steelRough: makeDataTexture(stlRgh, size, false),
    steelNormal: buildNormalFromHeight(stlH, size, 1.4),
    radarAlbedo: makeDataTexture(radAlb, size, true),
    radarRough: makeDataTexture(radRgh, size, false),
    radarNormal: buildNormalFromHeight(radH, size, 1.9),
    targetDeckAlbedo: makeDataTexture(trgAlb, size, true),
  };
  return _industrialMapsCache;
}

// ============================================================================
// Machined Geometry Primitives (Smooth 32-Seg Creased Lathe, 3D Wedge Fins, Chamfered Boxes)
// ============================================================================

/**
 * Centered beveled/chamfered prism via ExtrudeGeometry (catches grazing rim highlights,
 * zero raw 90-degree BoxGeometry slabs).
 */
function createChamferedBoxGeometry(w, h, d, bevel = 0.06, uvMode = 'fit') {
  const b = Math.min(bevel, w * 0.18, h * 0.18, d * 0.18);
  const hw = Math.max(0.002, w * 0.5 - b);
  const hh = Math.max(0.002, h * 0.5 - b);
  const depth = Math.max(0.002, d - b * 2);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: 0,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();

  // Remap ExtrudeGeometry raw world-unit UVs into clean box-projected UVs (no waffle tiling!)
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const invW = 1.0 / Math.max(w, 0.01);
  const invH = 1.0 / Math.max(h, 0.01);
  const invD = 1.0 / Math.max(d, 0.01);
  const tileMeters = typeof uvMode === 'number' ? uvMode : 0;

  for (let i = 0; i < pos.count; ++i) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i));
    const ay = Math.abs(nrm.getY(i));
    const az = Math.abs(nrm.getZ(i));
    let u = 0;
    let v = 0;
    if (ay >= ax && ay >= az) {
      // Top / bottom face (XZ plane)
      u = tileMeters > 0 ? (px / tileMeters + 0.5) : (px * invW + 0.5);
      v = tileMeters > 0 ? (pz / tileMeters + 0.5) : (pz * invD + 0.5);
    } else if (ax >= ay && ax >= az) {
      // Left / right face (ZY plane)
      u = tileMeters > 0 ? (pz / tileMeters + 0.5) : (pz * invD + 0.5);
      v = tileMeters > 0 ? (py / tileMeters + 0.5) : (py * invH + 0.5);
    } else {
      // Front / back face (XY plane)
      u = tileMeters > 0 ? (px / tileMeters + 0.5) : (px * invW + 0.5);
      v = tileMeters > 0 ? (py / tileMeters + 0.5) : (py * invH + 0.5);
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Builds a smooth 32-segment radial indexed fuselage along +Z with explicitly creased
 * hard edges ONLY where `ring.crease === true` (bulkhead steps, radome collar, nozzle lip),
 * plus a recessed convergent-divergent rocket nozzle cavity at the aft ring.
 */
function buildSmoothCreasedLathe(rings, opts = {}) {
  const sides = opts.sides || 32;
  const xScale = opts.xScale || 1.0;
  const yScale = opts.yScale || 1.0;
  const zMin = opts.zMin !== undefined ? opts.zMin : rings[0].z;
  const zMax = opts.zMax !== undefined ? opts.zMax : rings[rings.length - 1].z;
  const zSpan = Math.max(0.01, zMax - zMin);
  const includeAftNozzle = opts.includeAftNozzle !== false;
  const includeFwdCavity = opts.includeFwdCavity === true;

  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  const emitVertex = (px, py, pz, nx, ny, nz, u, v, col) => {
    const idx = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    colors.push(col[0], col[1], col[2]);
    return idx;
  };

  // Helper to compute exact smooth axial slope normal for segment (r0, z0) -> (r1, z1)
  const segNormal = (r0, z0, r1, z1, cosA, sinA) => {
    const dz = z1 - z0;
    const dr = r1 - r0;
    // Outward normal for revolved surface (r(z)*xScale*cosA, r(z)*yScale*sinA, z)
    const radialX = cosA / Math.max(0.1, xScale);
    const radialY = sinA / Math.max(0.1, yScale);
    const rLen = Math.hypot(radialX, radialY) || 1.0;
    const rx = radialX / rLen;
    const ry = radialY / rLen;
    const len = Math.hypot(dz, dr) || 1.0;
    const nRad = dz / len;
    const nZ = -dr / len;
    const nx = rx * nRad;
    const ny = ry * nRad;
    const nl = Math.hypot(nx, ny, nZ) || 1.0;
    return [nx / nl, ny / nl, nZ / nl];
  };

  // Group contiguous smooth spans split at `ring.crease === true`
  const spans = [];
  let spanStart = 0;
  for (let i = 1; i < rings.length - 1; ++i) {
    if (rings[i].crease) {
      spans.push({ start: spanStart, end: i });
      spanStart = i;
    }
  }
  spans.push({ start: spanStart, end: rings.length - 1 });

  const tau = Math.PI * 2;
  for (const span of spans) {
    const ringCount = span.end - span.start + 1;
    const rowStride = sides + 1; // duplicate seam vertex at u=1 for seamless UV wrap
    const baseVert = positions.length / 3;

    for (let li = 0; li < ringCount; ++li) {
      const rIdx = span.start + li;
      const ring = rings[rIdx];
      const v = clamp((ring.z - zMin) / zSpan, 0, 1);
      const col = ring.color || [0.82, 0.84, 0.86];

      for (let s = 0; s <= sides; ++s) {
        const u = s / sides;
        const a = tau * (s % sides) / sides;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const px = ring.r * xScale * ca;
        const py = ring.r * yScale * sa;
        const pz = ring.z;

        // Average adjacent segment normals strictly within this smooth span
        let nx = 0, ny = 0, nz = 0;
        if (li > 0) {
          const prev = rings[rIdx - 1];
          const n0 = segNormal(prev.r, prev.z, ring.r, ring.z, ca, sa);
          nx += n0[0]; ny += n0[1]; nz += n0[2];
        }
        if (li + 1 < ringCount) {
          const next = rings[rIdx + 1];
          const n1 = segNormal(ring.r, ring.z, next.r, next.z, ca, sa);
          nx += n1[0]; ny += n1[1]; nz += n1[2];
        }
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-5) {
          nx /= nLen; ny /= nLen; nz /= nLen;
        } else {
          nx = ca; ny = sa; nz = 0;
        }
        emitVertex(px, py, pz, nx, ny, nz, u, v, col);
      }
    }

    for (let li = 0; li + 1 < ringCount; ++li) {
      const rA = baseVert + li * rowStride;
      const rB = baseVert + (li + 1) * rowStride;
      for (let s = 0; s < sides; ++s) {
        const a = rA + s;
        const b = rA + s + 1;
        const c = rB + s + 1;
        const d = rB + s;
        // Outward CCW winding: (b - a) = +theta, (d - a) = +Z -> (+theta) x (+Z) = +radial outward!
        indices.push(a, b, c, a, c, d);
      }
    }
  }

  // Recessed convergent-divergent rocket nozzle bell at aft ring[0]
  if (includeAftNozzle && rings[0].r > 0.04) {
    const rOuter = rings[0].r;
    const zTail = rings[0].z;
    const lipThick = Math.max(0.025, rOuter * 0.11);
    const rInnerLip = Math.max(0.02, rOuter - lipThick);
    const rThroat = Math.max(0.015, rInnerLip * 0.56);
    const zThroat = zTail + Math.max(0.18, rOuter * 0.72);
    const zChamber = zThroat + Math.max(0.08, rOuter * 0.22);

    const lipCol = [0.28, 0.30, 0.33];
    const wallCol = [0.12, 0.13, 0.15];
    const coreCol = [0.05, 0.06, 0.08];

    // Beveled metallic aft lip ring (facing -Z outward)
    const lipBase = positions.length / 3;
    for (let s = 0; s <= sides; ++s) {
      const u = s / sides;
      const a = tau * (s % sides) / sides;
      const ca = Math.cos(a), sa = Math.sin(a);
      emitVertex(rOuter * xScale * ca, rOuter * yScale * sa, zTail, 0, 0, -1, u, 0.005, lipCol);
      emitVertex(rInnerLip * xScale * ca, rInnerLip * yScale * sa, zTail + 0.015, -ca * 0.25, -sa * 0.25, -0.96, u, 0.002, wallCol);
    }
    for (let s = 0; s < sides; ++s) {
      const a0 = lipBase + s * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      indices.push(a0, a1, b1, a0, b1, b0);
    }

    // Converging interior nozzle wall (facing inward -radial so visible from aft!)
    const wallBase = positions.length / 3;
    for (let s = 0; s <= sides; ++s) {
      const u = s / sides;
      const a = tau * (s % sides) / sides;
      const ca = Math.cos(a), sa = Math.sin(a);
      emitVertex(rInnerLip * xScale * ca, rInnerLip * yScale * sa, zTail + 0.015, -ca * 0.85, -sa * 0.85, -0.52, u, 0.01, wallCol);
      emitVertex(rThroat * xScale * ca, rThroat * yScale * sa, zThroat, -ca * 0.85, -sa * 0.85, -0.52, u, 0.02, coreCol);
    }
    for (let s = 0; s < sides; ++s) {
      const a0 = wallBase + s * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      indices.push(a0, a1, b1, a0, b1, b0);
    }

    // Deep dark combustion chamber throat cap (facing -Z outward)
    const centerIdx = emitVertex(0, 0, zChamber, 0, 0, -1, 0.5, 0.01, coreCol);
    const capBase = positions.length / 3;
    for (let s = 0; s <= sides; ++s) {
      const u = s / sides;
      const a = tau * (s % sides) / sides;
      emitVertex(rThroat * xScale * Math.cos(a), rThroat * yScale * Math.sin(a), zThroat, 0, 0, -1, u, 0.01, coreCol);
    }
    for (let s = 0; s < sides; ++s) {
      indices.push(centerIdx, capBase + s + 1, capBase + s);
    }
  }

  // Optional scorched hollow forward interstage cavity (Oreshnik Stage-1 detached booster)
  if (includeFwdCavity) {
    const topRing = rings[rings.length - 1];
    const rOuter = topRing.r;
    const zTop = topRing.z;
    const rInner = rOuter * 0.84;
    const zRecess = zTop - Math.max(0.55, rOuter * 0.65);
    const rimCol = [0.18, 0.20, 0.19];
    const cavCol = [0.06, 0.07, 0.08];

    const rimBase = positions.length / 3;
    for (let s = 0; s <= sides; ++s) {
      const u = s / sides;
      const a = tau * (s % sides) / sides;
      const ca = Math.cos(a), sa = Math.sin(a);
      emitVertex(rOuter * ca, rOuter * sa, zTop, 0, 0, 1, u, 0.99, rimCol);
      emitVertex(rInner * ca, rInner * sa, zTop, 0, 0, 1, u, 0.98, rimCol);
    }
    for (let s = 0; s < sides; ++s) {
      const a0 = rimBase + s * 2;
      indices.push(a0, a0 + 2, a0 + 3, a0, a0 + 3, a0 + 1);
    }

    const cavCenter = emitVertex(0, 0, zRecess, 0, 0, 1, 0.5, 0.95, cavCol);
    const cavBase = positions.length / 3;
    for (let s = 0; s <= sides; ++s) {
      const u = s / sides;
      const a = tau * (s % sides) / sides;
      emitVertex(rInner * Math.cos(a), rInner * Math.sin(a), zTop, -Math.cos(a) * 0.7, -Math.sin(a) * 0.7, 0.7, u, 0.96, cavCol);
    }
    for (let s = 0; s < sides; ++s) {
      indices.push(cavCenter, cavBase + s, cavBase + s + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a real 3D double-wedge airfoil fin with solid tip cap & root mounting fairing
 * oriented at radial azimuth `angle` around +Z (zero paper-thin coplanar triangles!).
 */
function buildBeveledWedgeFin(opts) {
  const {
    angle = 0,
    rootR = 0.5,
    spanR = 1.2,
    rootFwdZ = -2.0,
    rootAftZ = -3.8,
    tipFwdZ = -3.1,
    tipAftZ = -3.7,
    halfThickRoot = 0.048,
    halfThickTip = 0.016,
    color = [0.68, 0.72, 0.74],
    zMin = -5.0,
    zMax = 5.0,
  } = opts;

  const rad = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
  const tan = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0);
  const zSpan = Math.max(0.01, zMax - zMin);

  // Double-wedge diamond airfoil stations at root and tip:
  // Leading edge (sharp) -> max-thickness ridge at 36% chord -> trailing edge (crisp blunt chamfer)
  const rootMidZ = rootFwdZ + (rootAftZ - rootFwdZ) * 0.36;
  const tipMidZ = tipFwdZ + (tipAftZ - tipFwdZ) * 0.36;
  const aftThickR = halfThickRoot * 0.32;
  const aftThickT = halfThickTip * 0.32;

  const pt = (r, tOff, z) => [
    rad.x * r + tan.x * tOff,
    rad.y * r + tan.y * tOff,
    z,
  ];

  const rLE = pt(rootR, 0, rootFwdZ);
  const rML = pt(rootR, halfThickRoot, rootMidZ);
  const rMR = pt(rootR, -halfThickRoot, rootMidZ);
  const rAL = pt(rootR, aftThickR, rootAftZ);
  const rAR = pt(rootR, -aftThickR, rootAftZ);

  const tLE = pt(spanR, 0, tipFwdZ);
  const tML = pt(spanR, halfThickTip, tipMidZ);
  const tMR = pt(spanR, -halfThickTip, tipMidZ);
  const tAL = pt(spanR, aftThickT, tipAftZ);
  const tAR = pt(spanR, -aftThickT, tipAftZ);

  const positions = [];
  const uvs = [];
  const colors = [];

  const pushTri = (a, b, c, shade = 1.0) => {
    const verts = [a, b, c];
    for (let k = 0; k < 3; ++k) {
      const p = verts[k];
      positions.push(p[0], p[1], p[2]);
      const rDist = Math.hypot(p[0], p[1]);
      const u = clamp((rDist - rootR) / Math.max(0.05, spanR - rootR), 0, 1);
      const v = clamp((p[2] - zMin) / zSpan, 0, 1);
      uvs.push(u * 0.4 + 0.1, v);
      colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
    }
  };

  const pushQuad = (a, b, c, d, shade = 1.0) => {
    pushTri(a, b, c, shade);
    pushTri(a, c, d, shade);
  };

  // Left airfoil side (+tan): leading bevel + aft ramp
  pushQuad(rLE, tLE, tML, rML, 1.04);
  pushQuad(rML, tML, tAL, rAL, 0.94);

  // Right airfoil side (-tan): leading bevel + aft ramp (reversed winding for outward normal)
  pushQuad(rLE, rMR, tMR, tLE, 1.04);
  pushQuad(rMR, rAR, tAR, tMR, 0.94);

  // Blunt beveled trailing edge face (-Z facing)
  pushQuad(rAL, tAL, tAR, rAR, 0.72);

  // Solid tip cap (outward along +rad)
  pushTri(tLE, tMR, tML, 0.88);
  pushQuad(tML, tMR, tAR, tAL, 0.88);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges an array of compatible BufferGeometries (positions, normals, uvs, colors) into one indexed geometry.
 */
function mergePartGeometries(geos) {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  const idx = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const vc = g.attributes.position.count;
    pos.set(g.attributes.position.array, vOff * 3);
    if (!g.attributes.normal) g.computeVertexNormals();
    nrm.set(g.attributes.normal.array, vOff * 3);
    if (g.attributes.uv) {
      uv.set(g.attributes.uv.array, vOff * 2);
    }
    if (g.attributes.color) {
      col.set(g.attributes.color.array, vOff * 3);
    } else {
      for (let k = 0; k < vc; ++k) {
        col[(vOff + k) * 3] = 0.85;
        col[(vOff + k) * 3 + 1] = 0.85;
        col[(vOff + k) * 3 + 2] = 0.85;
      }
    }
    if (g.index) {
      const src = g.index.array;
      for (let k = 0; k < src.length; ++k) idx[iOff + k] = src[k] + vOff;
      iOff += src.length;
    } else {
      for (let k = 0; k < vc; ++k) idx[iOff + k] = vOff + k;
      iOff += vc;
    }
    vOff += vc;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

/**
 * Creates a calibrated aerospace PBR MeshStandardMaterial with thermal stagnation
 * nose/nozzle glow controlled strictly by `uHeat` (0.0 = 100% cold studio default).
 */
function createAirframeMaterial(paletteHex, zMin, zMax, opts = {}) {
  const atlas = getAerospacePbrAtlas();
  const uHeat = opts.uHeat || { value: 0.0 };
  const wireframe = opts.wireframe === true;

  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(paletteHex),
    vertexColors: true,
    map: atlas.albedoMap,
    roughnessMap: atlas.roughnessMap,
    metalnessMap: atlas.metalnessMap,
    normalMap: atlas.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    metalness: 0.92,
    roughness: 0.88, // modulated cleanly by roughnessMap (0.24..0.58)
    envMapIntensity: 1.45,
    wireframe,
  });

  if (!wireframe) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHeat = uHeat;
      shader.uniforms.uZMin = { value: zMin };
      shader.uniforms.uZMax = { value: zMax };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uZMin;\nuniform float uZMax;\nvarying float vAxialT;`)
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vAxialT = clamp((position.z - uZMin) / max(uZMax - uZMin, 0.001), 0.0, 1.0);
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uHeat;\nvarying float vAxialT;`)
        .replace('#include <emissivemap_fragment>', `
          #include <emissivemap_fragment>
          float heat = max(uHeat, 0.0);
          if (heat > 0.001) {
            float noseMask = smoothstep(0.68, 0.996, vAxialT);
            float hotCore = pow(max(noseMask, 0.0), 2.15);
            vec3 heatCol = mix(
              vec3(0.95, 0.22, 0.03),
              vec3(2.85, 1.55, 0.52),
              pow(max(noseMask, 0.0), 3.8)
            );
            totalEmissiveRadiance += heatCol * hotCore * heat;
            float aftGlow = smoothstep(0.055, 0.0, vAxialT);
            totalEmissiveRadiance += vec3(0.82, 0.26, 0.05) * aftGlow * clamp(heat * 0.85, 0.0, 0.90);
          }
        `);
    };
  }
  return mat;
}

function getAirframeTintHex(type) {
  switch (type) {
    case Type.Kinzhal:  return 0x9aa9b8; // satin dark titanium-slate
    case Type.Oreshnik: return 0x8f9789; // heavy strategic olive-gunmetal
    case Type.Zircon:   return 0x7f93ad; // stealth blue-charcoal waverider alloy
    case Type.Kalibr:   return 0x97a194; // tactical olive-titanium
    case Type.Shtorm:   return 0x798ba0; // maritime stealth slate steel
    case Type.Patriot:  return 0xd4d7d2; // PAC-3 MSE satin off-white defense alloy
    case Type.Pantsir:  return 0xb4beb8; // tactical pale-grey / dark booster
    default:            return 0x9aa5b0;
  }
}

/**
 * Adds a sleek dorsal/ventral cable raceway strake along the fuselage.
 */
function buildRacewayStrake(rootR, zStart, zEnd, angle = Math.PI * 0.5, width = 0.08, height = 0.055, zMin = -5, zMax = 5) {
  const geo = createChamferedBoxGeometry(width, height, Math.max(0.2, zEnd - zStart), Math.min(width, height) * 0.25);
  geo.translate(0, rootR + height * 0.35, (zStart + zEnd) * 0.5);
  if (angle !== Math.PI * 0.5) {
    geo.rotateZ(angle - Math.PI * 0.5);
  }
  const vc = geo.attributes.position.count;
  const cols = new Float32Array(vc * 3);
  const uvs = new Float32Array(vc * 2);
  const pos = geo.attributes.position;
  const zSpan = Math.max(0.01, zMax - zMin);
  for (let i = 0; i < vc; ++i) {
    cols[i * 3] = 0.66;
    cols[i * 3 + 1] = 0.69;
    cols[i * 3 + 2] = 0.72;
    uvs[i * 2] = 0.25;
    uvs[i * 2 + 1] = clamp((pos.getZ(i) - zMin) / zSpan, 0, 1);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Builds the 16-port recessed ACM thruster collar ring on Patriot PAC-3 forebody (z = -1.15 m).
 */
function buildPatriotAcmBand(bodyR, acmZ, zMin, zMax) {
  const parts = [];
  const collarRings = [
    { z: acmZ - 0.19, r: bodyR * 1.005, crease: true, color: [0.58, 0.60, 0.62] },
    { z: acmZ - 0.16, r: bodyR * 1.032, crease: true, color: [0.46, 0.48, 0.50] },
    { z: acmZ + 0.16, r: bodyR * 1.032, crease: true, color: [0.46, 0.48, 0.50] },
    { z: acmZ + 0.19, r: bodyR * 1.005, crease: true, color: [0.58, 0.60, 0.62] },
  ];
  parts.push(buildSmoothCreasedLathe(collarRings, { sides: 32, zMin, zMax, includeAftNozzle: false }));

  // 16 distinct dark radial ACM squib thruster ports around circumference
  const portCount = 16;
  const tau = Math.PI * 2;
  for (let p = 0; p < portCount; ++p) {
    const a = (tau * p) / portCount;
    const zRow = acmZ + ((p % 2 === 0) ? -0.055 : 0.055);
    const portGeo = new THREE.CylinderGeometry(0.030, 0.036, 0.045, 10, 1, false);
    portGeo.rotateZ(a - Math.PI * 0.5);
    portGeo.translate(Math.cos(a) * (bodyR * 1.022), Math.sin(a) * (bodyR * 1.022), zRow);
    const vc = portGeo.attributes.position.count;
    const cols = new Float32Array(vc * 3);
    for (let k = 0; k < vc; ++k) {
      cols[k * 3] = 0.10;
      cols[k * 3 + 1] = 0.11;
      cols[k * 3 + 2] = 0.12;
    }
    portGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(portGeo);
  }
  return mergePartGeometries(parts);
}

/**
 * Builds the Zircon underside scramjet chin inlet cowl with dark intake ramp & splitter lip.
 */
function buildZirconScramjetCowl(bodyR, zMin, zMax) {
  const parts = [];
  const cowlGeo = createChamferedBoxGeometry(bodyR * 1.25, bodyR * 0.44, 2.55, 0.035);
  cowlGeo.translate(0, -bodyR * 0.72, 2.65);
  const vc = cowlGeo.attributes.position.count;
  const cols = new Float32Array(vc * 3);
  const uvs = new Float32Array(vc * 2);
  const pos = cowlGeo.attributes.position;
  const zSpan = Math.max(0.01, zMax - zMin);
  for (let i = 0; i < vc; ++i) {
    const pz = pos.getZ(i);
    const isIntakeFace = pz > 3.82;
    cols[i * 3] = isIntakeFace ? 0.08 : 0.46;
    cols[i * 3 + 1] = isIntakeFace ? 0.09 : 0.52;
    cols[i * 3 + 2] = isIntakeFace ? 0.11 : 0.60;
    uvs[i * 2] = 0.5;
    uvs[i * 2 + 1] = clamp((pz - zMin) / zSpan, 0, 1);
  }
  cowlGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  cowlGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  parts.push(cowlGeo);

  // Dark recessed intake aperture lip
  const lipGeo = createChamferedBoxGeometry(bodyR * 1.04, bodyR * 0.28, 0.16, 0.015);
  lipGeo.translate(0, -bodyR * 0.74, 3.92);
  const lvc = lipGeo.attributes.position.count;
  const lcols = new Float32Array(lvc * 3);
  for (let i = 0; i < lvc; ++i) {
    lcols[i * 3] = 0.05;
    lcols[i * 3 + 1] = 0.06;
    lcols[i * 3 + 2] = 0.08;
  }
  lipGeo.setAttribute('color', new THREE.BufferAttribute(lcols, 3));
  parts.push(lipGeo);
  return mergePartGeometries(parts);
}

/**
 * Builds Oreshnik Stage-1 standalone booster mesh (z = -5.0..+5.15) with scorched
 * interstage collar, hollow forward separation cavity, and 4 beveled aft stabilizer fins.
 */
export function createOreshnikStage1Mesh(opts = {}) {
  const zMin = -5.0;
  const zMax = 15.0;
  const bodyR = bodyRadius(Type.Oreshnik);
  const uHeat = opts.uHeat || { value: clamp(opts.initialHeat || 0.0, 0, 1.5) };
  const wireframe = opts.wireframe === true;

  const s1Rings = [
    { z: -5.00, r: 1.18, crease: true, color: [0.46, 0.50, 0.52] },
    { z: -4.55, r: bodyR, crease: true, color: [0.64, 0.68, 0.62] },
    { z: -2.20, r: bodyR, crease: false, color: [0.72, 0.76, 0.68] },
    { z: 4.55,  r: bodyR, crease: true, color: [0.70, 0.74, 0.66] },
    { z: 4.68,  r: bodyR * 1.028, crease: true, color: [0.22, 0.25, 0.23] },
    { z: 5.15,  r: bodyR * 1.015, crease: true, color: [0.26, 0.29, 0.27] },
  ];

  const parts = [
    buildSmoothCreasedLathe(s1Rings, {
      sides: 32,
      zMin,
      zMax,
      includeAftNozzle: true,
      includeFwdCavity: true,
    }),
  ];

  // 4 beveled aft booster stabilizer fins + dorsal cable raceway
  const tau = Math.PI * 2;
  for (let f = 0; f < 4; ++f) {
    const a = (tau * f) / 4 + tau * 0.125;
    parts.push(buildBeveledWedgeFin({
      angle: a,
      rootR: bodyR * 0.94,
      spanR: bodyR * 1.40,
      rootFwdZ: -2.25,
      rootAftZ: -4.65,
      tipFwdZ: -3.55,
      tipAftZ: -4.45,
      halfThickRoot: 0.085,
      halfThickTip: 0.028,
      color: [0.48, 0.53, 0.46],
      zMin,
      zMax,
    }));
  }
  parts.push(buildRacewayStrake(bodyR, -4.1, 4.45, Math.PI * 0.5, 0.16, 0.11, zMin, zMax));
  parts.push(buildRacewayStrake(bodyR, -4.1, 4.45, -Math.PI * 0.5, 0.16, 0.11, zMin, zMax));

  const geo = mergePartGeometries(parts);
  const mat = createAirframeMaterial(getAirframeTintHex(Type.Oreshnik), zMin, zMax, { uHeat, wireframe });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'oreshnik_stage1';

  const group = new THREE.Group();
  group.add(mesh);
  return {
    group,
    mesh,
    material: mat,
    uHeat,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Builds a complete high-craft 32-segment PBR missile assembly matching C++20 coordinates.
 * Cold studio default: `initialHeat = 0.0` (never glowing orange in Model 3D!).
 */
export function createHighCraftMissile(type, opts = {}) {
  const wireframe = opts.wireframe === true;
  const initialHeat = Number.isFinite(opts.initialHeat) ? clamp(opts.initialHeat, 0, 1.5) : 0.0;
  const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1.0;

  const isPatriot = type === Type.Patriot;
  const isOreshnik = type === Type.Oreshnik;
  const isKalibr = type === Type.Kalibr;
  const isZircon = type === Type.Zircon;
  const isPantsir = type === Type.Pantsir;
  const isShtorm = type === Type.Shtorm;

  const zTail = isPatriot ? patriotVisualSpec.tailZ : tailTip(type);
  const zNose = isPatriot ? patriotVisualSpec.noseZ : noseTip(type);
  const bR = isPatriot ? patriotVisualSpec.bodyRadius : bodyRadius(type);
  const oR = isPatriot ? patriotVisualSpec.outerRadius : outerRadius(type);

  const uHeat = { value: initialHeat };
  const mat = createAirframeMaterial(getAirframeTintHex(type), zTail, zNose, { uHeat, wireframe });
  const disposables = [mat];

  const group = new THREE.Group();
  group.scale.setScalar(scale);

  let stage1Group = null;
  let stage2Group = new THREE.Group();
  const wings = [];
  let totalTriangles = 0;

  if (isOreshnik) {
    // Stage 1 Booster Group (detachable mid-flight!)
    const s1 = createOreshnikStage1Mesh({ uHeat, wireframe });
    stage1Group = s1.group;
    disposables.push(s1.mesh.geometry, s1.material);
    totalTriangles += s1.mesh.geometry.index ? s1.mesh.geometry.index.count / 3 : s1.mesh.geometry.attributes.position.count / 3;
    group.add(stage1Group);

    // Stage 2 Upper Bus & Carbon-Phenolic Ablative Reentry Nosecone (z = +4.2..+15.0)
    const s2Rings = [
      { z: 4.20,  r: 0.94, crease: true,  color: [0.40, 0.44, 0.46] },
      { z: 4.95,  r: 1.50, crease: true,  color: [0.74, 0.78, 0.70] },
      { z: 8.90,  r: 1.48, crease: true,  color: [0.70, 0.74, 0.67] },
      { z: 9.15,  r: 1.45, crease: true,  color: [0.44, 0.47, 0.45] },
      { z: 11.10, r: 1.18, crease: false, color: [0.38, 0.40, 0.39] },
      { z: 12.60, r: 0.86, crease: false, color: [0.30, 0.32, 0.31] },
      { z: 13.85, r: 0.48, crease: false, color: [0.24, 0.25, 0.26] },
      { z: 14.62, r: 0.19, crease: false, color: [0.20, 0.21, 0.22] },
      { z: 15.00, r: 0.00, crease: false, color: [0.18, 0.19, 0.20] },
    ];
    const s2Parts = [
      buildSmoothCreasedLathe(s2Rings, { sides: 32, zMin: zTail, zMax: zNose, includeAftNozzle: true }),
      buildRacewayStrake(1.48, 5.1, 8.85, Math.PI * 0.5, 0.14, 0.09, zTail, zNose),
    ];
    const s2Geo = mergePartGeometries(s2Parts);
    disposables.push(s2Geo);
    const s2Mesh = new THREE.Mesh(s2Geo, mat);
    s2Mesh.name = 'oreshnik_stage2';
    totalTriangles += s2Geo.index ? s2Geo.index.count / 3 : s2Geo.attributes.position.count / 3;
    stage2Group.add(s2Mesh);
    group.add(stage2Group);
  } else {
    // Single-stage & tandem tactical airframes (32-segment smooth lathe + creased bulkheads)
    let profileRings;
    let xScale = 1.0;
    let yScale = 1.0;

    if (isPatriot) {
      profileRings = [
        { z: -5.20, r: 0.33, crease: true,  color: [0.56, 0.58, 0.58] },
        { z: -4.85, r: bR,   crease: true,  color: [0.80, 0.82, 0.80] },
        { z: -1.35, r: bR,   crease: true,  color: [0.86, 0.87, 0.84] },
        { z: -0.98, r: 0.35, crease: false, color: [0.88, 0.88, 0.84] },
        { z: -0.58, r: 0.23, crease: false, color: [0.90, 0.90, 0.85] },
        { z: -0.24, r: 0.11, crease: false, color: [0.91, 0.90, 0.86] },
        { z: 0.00,  r: 0.00, crease: false, color: [0.92, 0.91, 0.86] },
      ];
    } else if (isZircon) {
      xScale = 1.08;
      yScale = 0.76;
      profileRings = [
        { z: -4.60, r: 0.31, crease: true,  color: [0.42, 0.48, 0.55] },
        { z: -3.70, r: bR,   crease: true,  color: [0.64, 0.71, 0.78] },
        { z: 0.10,  r: bR,   crease: false, color: [0.70, 0.77, 0.84] },
        { z: 2.90,  r: 0.42, crease: true,  color: [0.74, 0.80, 0.86] },
        { z: 4.55,  r: 0.29, crease: false, color: [0.78, 0.84, 0.90] },
        { z: 5.75,  r: 0.16, crease: false, color: [0.72, 0.78, 0.85] },
        { z: 6.45,  r: 0.06, crease: false, color: [0.62, 0.68, 0.74] },
        { z: 6.80,  r: 0.00, crease: false, color: [0.55, 0.60, 0.66] },
      ];
    } else if (isKalibr) {
      profileRings = [
        { z: -4.00, r: 0.42, crease: true,  color: [0.46, 0.50, 0.48] },
        { z: -3.40, r: bR,   crease: true,  color: [0.66, 0.72, 0.64] },
        { z: -2.40, r: bR * 1.02, crease: true, color: [0.58, 0.63, 0.56] }, // solid booster collar
        { z: -2.30, r: bR,   crease: true,  color: [0.76, 0.81, 0.72] },
        { z: 2.25,  r: bR,   crease: true,  color: [0.78, 0.83, 0.74] },
        { z: 3.15,  r: 0.50, crease: false, color: [0.64, 0.70, 0.62] },
        { z: 3.85,  r: 0.34, crease: false, color: [0.56, 0.62, 0.55] },
        { z: 4.30,  r: 0.16, crease: false, color: [0.50, 0.55, 0.49] },
        { z: 4.50,  r: 0.00, crease: false, color: [0.46, 0.50, 0.46] },
      ];
    } else if (isPantsir) {
      profileRings = [
        { z: -2.80, r: 0.38, crease: true,  color: [0.42, 0.47, 0.44] },
        { z: -2.45, r: 0.45, crease: true,  color: [0.50, 0.56, 0.52] },
        { z: -1.00, r: 0.45, crease: true,  color: [0.52, 0.58, 0.54] },
        { z: -0.45, r: 0.23, crease: true,  color: [0.86, 0.90, 0.88] },
        { z: 1.90,  r: 0.23, crease: true,  color: [0.88, 0.92, 0.90] },
        { z: 2.65,  r: 0.18, crease: false, color: [0.44, 0.48, 0.46] },
        { z: 3.25,  r: 0.09, crease: false, color: [0.36, 0.40, 0.38] },
        { z: 3.60,  r: 0.00, crease: false, color: [0.32, 0.36, 0.34] },
      ];
    } else if (isShtorm) {
      profileRings = [
        { z: -6.00, r: 0.70, crease: true,  color: [0.40, 0.48, 0.56] },
        { z: -5.20, r: bR,   crease: true,  color: [0.58, 0.67, 0.76] },
        { z: -0.50, r: bR,   crease: true,  color: [0.64, 0.72, 0.80] },
        { z: 3.00,  r: bR,   crease: true,  color: [0.66, 0.74, 0.82] },
        { z: 4.35,  r: 0.84, crease: false, color: [0.44, 0.54, 0.64] },
        { z: 5.25,  r: 0.54, crease: false, color: [0.36, 0.45, 0.54] },
        { z: 5.75,  r: 0.24, crease: false, color: [0.30, 0.38, 0.46] },
        { z: 6.00,  r: 0.00, crease: false, color: [0.26, 0.34, 0.42] },
      ];
    } else {
      // Kinzhal aeroballistic missile
      profileRings = [
        { z: -5.00, r: 0.46, crease: true,  color: [0.44, 0.49, 0.52] },
        { z: -4.30, r: bR,   crease: true,  color: [0.66, 0.72, 0.74] },
        { z: -0.40, r: bR,   crease: true,  color: [0.76, 0.82, 0.84] },
        { z: 2.40,  r: bR,   crease: true,  color: [0.76, 0.82, 0.84] },
        { z: 3.55,  r: 0.56, crease: false, color: [0.56, 0.62, 0.64] },
        { z: 4.45,  r: 0.36, crease: false, color: [0.48, 0.54, 0.56] },
        { z: 5.02,  r: 0.14, crease: false, color: [0.42, 0.48, 0.50] },
        { z: 5.30,  r: 0.00, crease: false, color: [0.38, 0.44, 0.46] },
      ];
    }

    const bodyParts = [
      buildSmoothCreasedLathe(profileRings, {
        sides: 32,
        xScale,
        yScale,
        zMin: zTail,
        zMax: zNose,
        includeAftNozzle: true,
      }),
    ];

    const tau = Math.PI * 2;
    if (isPatriot) {
      // Forebody 16-port ACM thruster band at z = -1.15 m
      bodyParts.push(buildPatriotAcmBand(bR, -1.15, zTail, zNose));
      bodyParts.push(buildRacewayStrake(bR, -4.5, -1.5, Math.PI * 0.5, 0.055, 0.036, zTail, zNose));
      // 4 clipped swept beveled tail fins on 45-deg diagonals
      for (let f = 0; f < 4; ++f) {
        const a = (f + 0.5) * Math.PI * 0.5;
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR: bR * 0.90,
          spanR: oR,
          rootFwdZ: -3.78,
          rootAftZ: -4.96,
          tipFwdZ: -4.64,
          tipAftZ: -5.08,
          halfThickRoot: 0.034,
          halfThickTip: 0.012,
          color: [0.76, 0.78, 0.76],
          zMin: zTail,
          zMax: zNose,
        }));
      }
    } else if (isZircon) {
      bodyParts.push(buildZirconScramjetCowl(bR, zTail, zNose));
      bodyParts.push(buildRacewayStrake(bR * yScale, -3.5, 2.5, Math.PI * 0.5, 0.06, 0.04, zTail, zNose));
      for (let f = 0; f < 4; ++f) {
        const a = (tau * f) / 4 + tau * 0.125;
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR: bR * 0.80,
          spanR: oR,
          rootFwdZ: -2.45,
          rootAftZ: -4.32,
          tipFwdZ: -3.65,
          tipAftZ: -4.16,
          halfThickRoot: 0.036,
          halfThickTip: 0.012,
          color: [0.62, 0.70, 0.78],
          zMin: zTail,
          zMax: zNose,
        }));
      }
    } else if (isPantsir) {
      for (let f = 0; f < 4; ++f) {
        const a = (tau * f) / 4;
        // Aft booster fins
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR: 0.41,
          spanR: 0.74,
          rootFwdZ: -1.52,
          rootAftZ: -2.72,
          tipFwdZ: -2.28,
          tipAftZ: -2.65,
          halfThickRoot: 0.028,
          halfThickTip: 0.010,
          color: [0.54, 0.60, 0.56],
          zMin: zTail,
          zMax: zNose,
        }));
        // Forward dart control canards
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR: 0.21,
          spanR: 0.40,
          rootFwdZ: 2.42,
          rootAftZ: 1.90,
          tipFwdZ: 2.18,
          tipAftZ: 1.94,
          halfThickRoot: 0.020,
          halfThickTip: 0.008,
          color: [0.84, 0.88, 0.86],
          zMin: zTail,
          zMax: zNose,
        }));
      }
    } else if (isKalibr) {
      // Ventral recessed turbojet scoop
      const scoop = createChamferedBoxGeometry(0.32, 0.18, 0.92, 0.025);
      scoop.translate(0, -bR - 0.04, -1.65);
      const svc = scoop.attributes.position.count;
      const scols = new Float32Array(svc * 3);
      for (let k = 0; k < svc; ++k) {
        scols[k * 3] = 0.48;
        scols[k * 3 + 1] = 0.53;
        scols[k * 3 + 2] = 0.48;
      }
      scoop.setAttribute('color', new THREE.BufferAttribute(scols, 3));
      bodyParts.push(scoop);

      // 4 aft stabilizer fins
      for (let f = 0; f < 4; ++f) {
        const a = (tau * f) / 4 + tau * 0.125;
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR: bR * 0.90,
          spanR: 1.15,
          rootFwdZ: -2.75,
          rootAftZ: -3.88,
          tipFwdZ: -3.45,
          tipAftZ: -3.80,
          halfThickRoot: 0.036,
          halfThickTip: 0.012,
          color: [0.64, 0.70, 0.62],
          zMin: zTail,
          zMax: zNose,
        }));
      }

      // Folding mid-body swept cruise wings (unfold smoothly via setWingDeploy(u); real 3M-14/3M-54 swept span!)
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * (bR * 0.86), -0.04, 0.62);
        const wingGeo = buildBeveledWedgeFin({
          angle: side > 0 ? 0 : Math.PI,
          rootR: 0.0,
          spanR: 2.45,
          rootFwdZ: 0.58,
          rootAftZ: -0.36,
          tipFwdZ: -0.42,
          tipAftZ: -0.94,
          halfThickRoot: 0.048,
          halfThickTip: 0.018,
          color: [0.80, 0.86, 0.78],
          zMin: zTail,
          zMax: zNose,
        });
        disposables.push(wingGeo);
        const wingMesh = new THREE.Mesh(wingGeo, mat);
        pivot.add(wingMesh);
        pivot.userData = { side };
        totalTriangles += wingGeo.index ? wingGeo.index.count / 3 : wingGeo.attributes.position.count / 3;
        wings.push(pivot);
        stage2Group.add(pivot);
      }
    } else {
      // Kinzhal / Shtorm heavy aeroballistic fins + raceway strakes
      const rootR = isShtorm ? 0.95 : 0.64;
      const fwdZ = isShtorm ? -2.95 : -2.55;
      const aftZ = isShtorm ? -5.25 : -4.05;
      const tipFwdZ = isShtorm ? -4.35 : -3.45;
      const tipAftZ = isShtorm ? -5.05 : -3.90;
      const thick = isShtorm ? 0.072 : 0.048;
      for (let f = 0; f < 4; ++f) {
        const a = (tau * f) / 4;
        bodyParts.push(buildBeveledWedgeFin({
          angle: a,
          rootR,
          spanR: oR,
          rootFwdZ: fwdZ,
          rootAftZ: aftZ,
          tipFwdZ,
          tipAftZ,
          halfThickRoot: thick,
          halfThickTip: thick * 0.30,
          color: isShtorm ? [0.56, 0.66, 0.76] : [0.68, 0.74, 0.74],
          zMin: zTail,
          zMax: zNose,
        }));
      }
      bodyParts.push(buildRacewayStrake(bR, -3.6, 2.1, Math.PI * 0.25, isShtorm ? 0.11 : 0.075, isShtorm ? 0.075 : 0.052, zTail, zNose));
      bodyParts.push(buildRacewayStrake(bR, -3.6, 2.1, -Math.PI * 0.75, isShtorm ? 0.11 : 0.075, isShtorm ? 0.075 : 0.052, zTail, zNose));
    }

    const bodyGeo = mergePartGeometries(bodyParts);
    disposables.push(bodyGeo);
    const bodyMesh = new THREE.Mesh(bodyGeo, mat);
    bodyMesh.name = `missile_body_${type}`;
    totalTriangles += bodyGeo.index ? bodyGeo.index.count / 3 : bodyGeo.attributes.position.count / 3;
    stage2Group.add(bodyMesh);
    group.add(stage2Group);
  }

  // Exact bounding sphere for Model 3D 3/4 oblique hero framing
  const bbox = new THREE.Box3().setFromObject(group);
  const sphere = new THREE.Sphere();
  bbox.getBoundingSphere(sphere);

  const setWingDeploy = (u) => {
    const t = clamp(u, 0, 1);
    const eased = t * t * (3 - 2 * t);
    for (const pivot of wings) {
      // Stowed (t=0): folded aft flush against fuselage (rotY = ±78 deg); Deployed (t=1): 0 deg full span
      const side = pivot.userData.side || 1;
      pivot.rotation.y = side * (1.0 - eased) * 1.36;
    }
  };
  // Default deployed in Model 3D or unless caller stows for VLS launch
  setWingDeploy(opts.stowedWings ? 0.0 : 1.0);

  const sockets = {
    nozzleZ: zTail,
    noseZ: zNose,
    acmZ: isPatriot ? -1.15 : zNose - (zNose - zTail) * 0.22,
    interstageZ: isOreshnik ? 4.90 : null,
    stage2NozzleZ: isOreshnik ? 4.20 : zTail,
    bodyR: bR,
    outerR: oR,
    length: zNose - zTail,
    midZ: (zNose + zTail) * 0.5,
  };

  return {
    group,
    stage1: stage1Group,
    stage2: stage2Group,
    wings,
    sockets,
    uHeat,
    boundingRadius: Math.max(1.0, sphere.radius),
    boundingCenter: sphere.center.clone(),
    triCount: Math.round(totalTriangles),
    setHeat(h) {
      uHeat.value = Number.isFinite(h) ? clamp(h, 0.0, 1.8) : 0.0;
    },
    setWingDeploy,
    setStageSeparated(sep) {
      if (stage1Group) stage1Group.visible = !sep;
    },
    setWireframe(w) {
      const flag = Boolean(w);
      group.traverse((obj) => {
        if (obj.isMesh && obj.material) {
          obj.material.wireframe = flag;
        }
      });
    },
    dispose() {
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}

// ============================================================================
// 16 Finned Cluster Submunition Darts (Replacing Bare Orange Dots)
// ============================================================================
export function createClusterSubmunitionDart(opts = {}) {
  const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1.0;
  const zMin = -1.25;
  const zMax = 1.35;
  const rings = [
    { z: -1.25, r: 0.14, crease: true,  color: [0.34, 0.37, 0.40] },
    { z: -1.02, r: 0.21, crease: true,  color: [0.46, 0.50, 0.54] },
    { z: 0.32,  r: 0.21, crease: true,  color: [0.76, 0.46, 0.16] }, // high-vis copper-amber seeker collar
    { z: 0.58,  r: 0.21, crease: true,  color: [0.42, 0.46, 0.50] },
    { z: 1.04,  r: 0.13, crease: false, color: [0.30, 0.33, 0.36] },
    { z: 1.35,  r: 0.00, crease: false, color: [0.24, 0.27, 0.30] },
  ];
  const parts = [
    buildSmoothCreasedLathe(rings, { sides: 16, zMin, zMax, includeAftNozzle: true }),
  ];
  const tau = Math.PI * 2;
  for (let f = 0; f < 4; ++f) {
    parts.push(buildBeveledWedgeFin({
      angle: (tau * f) / 4,
      rootR: 0.18,
      spanR: 0.48,
      rootFwdZ: -0.62,
      rootAftZ: -1.20,
      tipFwdZ: -0.96,
      tipAftZ: -1.18,
      halfThickRoot: 0.022,
      halfThickTip: 0.008,
      color: [0.56, 0.60, 0.64],
      zMin,
      zMax,
    }));
  }
  const geo = mergePartGeometries(parts);
  const mat = createAirframeMaterial(0x9ea6ae, zMin, zMax, { initialHeat: 0.0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(scale);
  return {
    mesh,
    geometry: geo,
    material: mat,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Reusable pool of 16 finned Cluster submunition darts sharing ONE geometry & material.
 */
export function createClusterSubmunitionPool(count = 16, scale = 1.6) {
  const proto = createClusterSubmunitionDart({ scale: 1.0 });
  const group = new THREE.Group();
  const darts = [];
  for (let i = 0; i < count; ++i) {
    const m = new THREE.Mesh(proto.geometry, proto.material);
    m.scale.setScalar(scale);
    m.visible = false;
    m.name = `cluster_dart_${i}`;
    group.add(m);
    darts.push(m);
  }
  return {
    group,
    darts,
    count,
    setDartPose(index, pos, vel) {
      const m = darts[index];
      if (!m) return;
      m.visible = true;
      m.position.set(pos.x, pos.y, pos.z);
      if (vel) {
        const lSq = vel.x * vel.x + vel.y * vel.y + vel.z * vel.z;
        if (lSq > 1e-4) {
          m.lookAt(pos.x + vel.x, pos.y + vel.y, pos.z + vel.z);
        }
      }
    },
    hideAll() {
      for (const m of darts) m.visible = false;
    },
    dispose() {
      proto.dispose();
    },
  };
}

// ============================================================================
// Shared Pre-Allocated Battle-Damage VFX Rig (Zero Runtime Allocations!)
// Scorch crater decal + flickering flame tongues + rising dark oil-smoke column
// ============================================================================
function normalizeMoodKey(mood) {
  if (typeof mood === 'string') {
    const k = mood.toLowerCase();
    if (k === 'dusk' || k === 'night') return k;
    return 'day';
  }
  if (mood && typeof mood === 'object') {
    if (mood.nightFactor >= 0.5) return 'night';
    if (mood.duskFactor >= 0.5) return 'dusk';
    if (typeof mood.name === 'string') return normalizeMoodKey(mood.name);
  }
  return 'day';
}

function createBattleDamageVfxRig(opts = {}) {
  const scorchW = opts.scorchW || 22.0;
  const scorchD = opts.scorchD || 52.0;
  const scorchY = opts.scorchY !== undefined ? opts.scorchY : 5.74;
  const fireCount = opts.fireCount || 20;
  const smokeCount = opts.smokeCount || 42;
  const maxSmokeHeight = opts.maxSmokeHeight || 78.0;
  const baseSmokeRadius = opts.baseSmokeRadius || 3.4;
  const fireScale = opts.fireScale || 1.0;
  const lightDist = opts.lightDist || 145.0;
  const lightGain = opts.lightGain || 240.0;

  const group = new THREE.Group();
  group.name = opts.name || 'battle_damage_vfx';
  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  // 1. Procedural Charcoal Blast Scorch + Glowing Ember Fissures Decal
  const scorchUniforms = {
    uTime: { value: 0.0 },
    uScorchAlpha: { value: 0.0 },
    uEmberGlow: { value: 0.0 },
    uScorchCenter: { value: new THREE.Vector2(0.0, 0.0) },
    uScorchRadius: { value: 0.42 },
  };
  const scorchGeo = track(new THREE.PlaneGeometry(scorchW, scorchD, 1, 1));
  scorchGeo.rotateX(-Math.PI * 0.5);
  const scorchMat = track(new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: scorchUniforms,
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      out vec4 fragColor;

      uniform float uTime;
      uniform float uScorchAlpha;
      uniform float uEmberGlow;
      uniform vec2 uScorchCenter;
      uniform float uScorchRadius;

      float scHash(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float scNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(scHash(i), scHash(i + vec2(1.0, 0.0)), u.x),
          mix(scHash(i + vec2(0.0, 1.0)), scHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float scFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; ++i) {
          v += a * scNoise(p);
          p = p * 2.08 + vec2(3.7, -2.1);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec2 rel = (vUv - 0.5) * 2.0 - uScorchCenter;
        float n1 = scFbm(vUv * 8.5 + vec2(1.3, 4.1));
        float n2 = scFbm(vUv * 22.0 - vec2(5.2, 2.7));
        float r = length(rel) / max(uScorchRadius, 0.12);
        float warpedR = r + (n1 - 0.5) * 0.42;

        float sootMask = smoothstep(1.35, 0.15, warpedR) * uScorchAlpha;
        float coreMask = smoothstep(0.75, 0.06, warpedR) * uScorchAlpha;
        float edgeFade = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x)
                       * smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
        float alpha = clamp(sootMask * edgeFade * 0.92, 0.0, 0.94);

        // Charcoal soot surface + smoldering orange-crimson deck fissures
        vec3 charcoal = mix(vec3(0.022, 0.024, 0.028), vec3(0.008, 0.009, 0.011), coreMask);
        float crack = smoothstep(0.64, 0.88, n2) * smoothstep(0.68, 0.05, warpedR);
        float pulse = 0.72 + 0.28 * sin(uTime * 3.8 + n1 * 9.0);
        vec3 ember = vec3(2.45, 0.62, 0.08) * crack * pulse * uEmberGlow;
        vec3 col = charcoal + ember;
        fragColor = vec4(col, alpha);
      }
    `,
  }));
  const scorchMesh = new THREE.Mesh(scorchGeo, scorchMat);
  scorchMesh.position.y = scorchY;
  scorchMesh.visible = false;
  scorchMesh.renderOrder = 2;
  group.add(scorchMesh);

  // 2. Pre-Allocated Flickering Orange-Amber Deck Fire Tongues (1 InstancedMesh Draw Call)
  const fireGeo = track(new THREE.PlaneGeometry(1.0, 1.0, 1, 1));
  const fireAnchors = new Float32Array(fireCount * 4);
  const fireMeta = new Float32Array(fireCount * 4);
  const fireAnchorAttr = new THREE.InstancedBufferAttribute(fireAnchors, 4);
  const fireMetaAttr = new THREE.InstancedBufferAttribute(fireMeta, 4);
  fireGeo.setAttribute('aAnchor', fireAnchorAttr);
  fireGeo.setAttribute('aMeta', fireMetaAttr);

  const fireUniforms = {
    uTime: { value: 0.0 },
    uFireIntensity: { value: 0.0 },
    uMoodNight: { value: 0.0 },
  };
  const fireMat = track(new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: fireUniforms,
    vertexShader: /* glsl */ `
      in vec4 aAnchor;
      in vec4 aMeta;
      uniform float uTime;
      uniform float uFireIntensity;
      out vec2 vUv;
      out float vPhase;
      out float vGain;

      void main() {
        vUv = uv;
        vPhase = aMeta.x;
        float flick = 0.78 + 0.22 * sin(uTime * (5.2 + aMeta.y * 3.4) + aMeta.x * 19.0)
                    * cos(uTime * (2.9 + aMeta.y * 2.1) - aMeta.x * 7.3);
        vGain = aMeta.w * uFireIntensity * flick;

        vec3 worldBase = (modelMatrix * vec4(aAnchor.xyz, 1.0)).xyz;
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 billUp = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, 0.42));

        float wSize = aAnchor.w * (0.85 + 0.30 * flick) * (0.55 + 0.45 * clamp(uFireIntensity, 0.0, 1.4));
        float hSize = wSize * aMeta.z * (0.88 + 0.28 * flick);
        float sway = sin(uTime * 4.4 + aMeta.x * 13.0) * 0.14 * wSize * uv.y;

        vec3 wp = worldBase
          + camRight * (position.x * wSize + sway)
          + billUp * ((position.y + 0.5) * hSize);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      in float vPhase;
      in float vGain;
      out vec4 fragColor;

      uniform float uTime;
      uniform float uMoodNight;

      float fHash(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float fNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x),
          mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; ++i) {
          v += a * fNoise(p);
          p = p * 2.04 + vec2(1.9, -3.1);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float flow = uTime * 3.1 + vPhase * 17.0;
        float turb = fFbm(vec2(p.x * 2.4 + vPhase * 5.0, p.y * 3.2 - flow));
        float turb2 = fFbm(vec2(p.x * 5.0 - vPhase * 3.0, p.y * 6.0 - flow * 1.65));

        // Narrowing flame tongue silhouette with licking tips & smooth zero-cliff radial fade
        float widthEnv = mix(0.68, 0.14, smoothstep(0.05, 0.96, p.y));
        float xWarp = p.x + (turb - 0.5) * 0.58 * smoothstep(0.05, 0.95, p.y);
        float horiz = exp(-(xWarp * xWarp) / max(widthEnv * widthEnv, 0.02));
        float vert = smoothstep(0.0, 0.14, p.y) * pow(max(1.0 - p.y, 0.0), 1.35);
        float tongue = horiz * vert * smoothstep(0.24, 0.78, turb * 0.65 + turb2 * 0.45 + (1.0 - p.y) * 0.35);
        float edgeWindow = smoothstep(1.0, 0.12, length(vec2(p.x, (p.y - 0.42) * 1.4)));
        float energy = clamp(tongue * edgeWindow * 1.45, 0.0, 1.0);

        // Blackbody incandescent core -> rich orange-amber body -> deep ember crimson tips
        vec3 crimson = vec3(1.15, 0.16, 0.02);
        vec3 amber   = vec3(2.85, 0.96, 0.14);
        vec3 hotCore = vec3(4.20, 2.75, 1.25);
        float coreMask = smoothstep(0.32, 0.88, energy * (1.05 - p.y * 0.65));
        vec3 col = mix(crimson, amber, smoothstep(0.08, 0.55, energy));
        col = mix(col, hotCore, coreMask);

        float boost = 1.0 + uMoodNight * 0.35;
        vec3 outRgb = col * energy * vGain * boost;
        fragColor = vec4(outRgb, clamp(energy * vGain, 0.0, 1.0));
      }
    `,
  }));
  const fireMesh = new THREE.InstancedMesh(fireGeo, fireMat, fireCount);
  fireMesh.name = `${group.name}_fires`;
  fireMesh.frustumCulled = false;
  fireMesh.visible = false;
  fireMesh.renderOrder = 6;
  const identMat = new THREE.Matrix4();
  for (let i = 0; i < fireCount; ++i) {
    fireMesh.setMatrixAt(i, identMat);
  }
  fireMesh.instanceMatrix.needsUpdate = true;
  group.add(fireMesh);

  // 3. Pre-Allocated Rising Dark Oil-Smoke Column (1 InstancedMesh Draw Call)
  const smokeGeo = track(new THREE.PlaneGeometry(1.0, 1.0, 1, 1));
  const smokeAnchors = new Float32Array(smokeCount * 4);
  const smokeMeta = new Float32Array(smokeCount * 4);
  const smokeAnchorAttr = new THREE.InstancedBufferAttribute(smokeAnchors, 4);
  const smokeMetaAttr = new THREE.InstancedBufferAttribute(smokeMeta, 4);
  smokeGeo.setAttribute('aAnchor', smokeAnchorAttr);
  smokeGeo.setAttribute('aMeta', smokeMetaAttr);

  const smokeUniforms = {
    uTime: { value: 0.0 },
    uDamageAge: { value: 0.0 },
    uSmokeIntensity: { value: 0.0 },
    uWindXZ: { value: new THREE.Vector2(9.2, -5.4) },
    uMoodDusk: { value: 0.0 },
    uMoodNight: { value: 0.0 },
  };
  const smokeMat = track(new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: smokeUniforms,
    vertexShader: /* glsl */ `
      in vec4 aAnchor;
      in vec4 aMeta;
      uniform float uTime;
      uniform float uDamageAge;
      uniform float uSmokeIntensity;
      uniform vec2 uWindXZ;
      out vec2 vUv;
      out float vRiseFrac;
      out float vFade;
      out float vSeed;

      void main() {
        vUv = uv;
        vSeed = aMeta.x;
        float period = max(aMeta.y, 4.0);
        float maxH = aMeta.z;
        float spread = aMeta.w;

        // Progressive thick billowing smoke column from t=0 after impact (continuous dense plume!)
        float stagger = aMeta.x * 2.2;
        float activeAge = max(uDamageAge - stagger, 0.0);
        float aliveMask = smoothstep(0.0, 0.35, activeAge);
        float cycle = fract(activeAge / period);
        float riseFrac = clamp(cycle, 0.0, 1.0);
        vRiseFrac = riseFrac;

        // Buoyant rise slows smoothly aloft while wind bends plume downwind
        float riseY = maxH * pow(riseFrac, 0.80);
        float windLag = pow(riseFrac, 1.32) * period * 0.42;
        vec2 driftXZ = uWindXZ * windLag;

        float swirlAng = uTime * 0.65 + aMeta.x * 25.0 + riseFrac * 4.2;
        vec2 swirlXZ = vec2(cos(swirlAng), sin(swirlAng)) * (spread * (0.28 + 1.35 * riseFrac));

        vec3 worldBase = (modelMatrix * vec4(aAnchor.xyz, 1.0)).xyz;
        vec3 puffCenter = worldBase + vec3(driftXZ.x + swirlXZ.x, riseY, driftXZ.y + swirlXZ.y);

        float rad = aAnchor.w * (0.95 + 3.85 * pow(riseFrac, 0.76));
        float rotA = aMeta.x * 6.28318 + riseFrac * (aMeta.x > 0.5 ? 1.4 : -1.4);
        float cR = cos(rotA);
        float sR = sin(rotA);
        vec2 rotP = vec2(position.x * cR - position.y * sR, position.x * sR + position.y * cR);

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = puffCenter + (camRight * rotP.x + camUp * rotP.y) * rad;

        float birthFade = smoothstep(0.0, 0.12, riseFrac);
        float deathFade = pow(max(1.0 - riseFrac, 0.0), 1.45);
        vFade = aliveMask * birthFade * deathFade * clamp(uSmokeIntensity, 0.0, 1.25);

        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      in float vRiseFrac;
      in float vFade;
      in float vSeed;
      out vec4 fragColor;

      uniform float uTime;
      uniform float uSmokeIntensity;
      uniform float uMoodDusk;
      uniform float uMoodNight;

      float smHash(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334677u, 3812015801u);
        q = (q ^ q.yx) * uvec2(1597334677u, 3812015801u);
        q ^= q >> 15u;
        return float(q.x & 0x00ffffffu) * (1.0 / 16777216.0);
      }

      float smNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(smHash(i), smHash(i + vec2(1.0, 0.0)), u.x),
          mix(smHash(i + vec2(0.0, 1.0)), smHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float smFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; ++i) {
          v += a * smNoise(p);
          p = p * 2.06 + vec2(2.3, -4.1);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float radial = smoothstep(1.0, 0.14, r);
        float billow = smFbm(p * 2.1 + vec2(vSeed * 13.7, -uTime * 0.28 + vRiseFrac * 2.4));
        float detail = smFbm(p * 4.5 + vec2(-vSeed * 7.1, uTime * 0.18));
        float density = radial * smoothstep(0.18, 0.80, billow * 0.68 + detail * 0.32 + (1.0 - r) * 0.28);
        float alpha = clamp(density * vFade * 0.84, 0.0, 0.90);

        // Thick black-charcoal diesel oil-smoke with sunlit/dusk rim + fire underglow at base
        vec3 sootCore = vec3(0.014, 0.016, 0.020);
        vec3 dayLit   = vec3(0.072, 0.082, 0.098);
        vec3 duskLit  = vec3(0.155, 0.076, 0.044);
        vec3 nightLit = vec3(0.024, 0.032, 0.048);
        vec3 rimTint = mix(dayLit, duskLit, uMoodDusk);
        rimTint = mix(rimTint, nightLit, uMoodNight);

        float topRim = smoothstep(-0.35, 0.75, p.y * 0.75 + p.x * 0.45) * (0.35 + 0.65 * billow);
        vec3 col = mix(sootCore, rimTint, clamp(topRim * 0.82, 0.0, 1.0));

        // Fiery orange-amber underglow illuminating base of smoke column directly above flames
        float baseGlow = pow(max(1.0 - vRiseFrac * 2.4, 0.0), 1.65)
                       * smoothstep(0.65, -0.55, p.y)
                       * (0.55 + 0.45 * billow)
                       * clamp(uSmokeIntensity, 0.0, 1.2);
        col += vec3(1.85, 0.52, 0.08) * baseGlow * (0.65 + 0.85 * uMoodNight + 0.35 * uMoodDusk);

        fragColor = vec4(col, alpha);
      }
    `,
  }));
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, smokeCount);
  smokeMesh.name = `${group.name}_oil_smoke`;
  smokeMesh.frustumCulled = false;
  smokeMesh.visible = false;
  smokeMesh.renderOrder = 5;
  for (let i = 0; i < smokeCount; ++i) {
    smokeMesh.setMatrixAt(i, identMat);
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
  group.add(smokeMesh);

  // 4. Flickering Warm Fire PointLight
  const fireLight = new THREE.PointLight(0xff6b1c, 0, lightDist, 1.48);
  fireLight.position.set(0, scorchY + 3.2, 0);
  group.add(fireLight);

  let active = false;
  let fireIntensity = 0.0;
  let damageAge = 0.0;
  let moodDusk = 0.0;
  let moodNight = 0.0;
  let anchorSeed = 1;

  const populateClusters = (cx, cz, spreadX, spreadZ, seed, intensity) => {
    anchorSeed = seed >>> 0;
    const baseY = scorchY + 0.15;
    // 4 distributed fire clusters centered near impact zone
    const clusterOffsets = [
      [0.0, 0.0],
      [-spreadX * 0.55, spreadZ * 0.48],
      [spreadX * 0.52, -spreadZ * 0.44],
      [-spreadX * 0.28, -spreadZ * 0.72],
    ];
    for (let i = 0; i < fireCount; ++i) {
      const c = clusterOffsets[i % clusterOffsets.length];
      const rx = (hash01(anchorSeed, i * 17 + 3) - 0.5) * spreadX * 0.82;
      const rz = (hash01(anchorSeed, i * 17 + 7) - 0.5) * spreadZ * 0.82;
      const fx = clamp(cx + c[0] + rx, -scorchW * 0.42, scorchW * 0.42);
      const fz = clamp(cz + c[1] + rz, -scorchD * 0.42, scorchD * 0.42);
      const sz = (2.6 + 2.4 * hash01(anchorSeed, i * 17 + 11)) * fireScale * (0.75 + 0.35 * intensity);
      fireAnchors[i * 4] = fx;
      fireAnchors[i * 4 + 1] = baseY;
      fireAnchors[i * 4 + 2] = fz;
      fireAnchors[i * 4 + 3] = sz;

      fireMeta[i * 4] = hash01(anchorSeed, i * 17 + 13);
      fireMeta[i * 4 + 1] = 0.6 + 0.9 * hash01(anchorSeed, i * 17 + 19);
      fireMeta[i * 4 + 2] = 1.45 + 0.75 * hash01(anchorSeed, i * 17 + 23);
      fireMeta[i * 4 + 3] = 0.65 + 0.55 * hash01(anchorSeed, i * 17 + 29);
    }
    fireAnchorAttr.needsUpdate = true;
    fireMetaAttr.needsUpdate = true;

    for (let i = 0; i < smokeCount; ++i) {
      const c = clusterOffsets[i % clusterOffsets.length];
      const rx = (hash01(anchorSeed + 99, i * 19 + 5) - 0.5) * spreadX * 0.70;
      const rz = (hash01(anchorSeed + 99, i * 19 + 9) - 0.5) * spreadZ * 0.70;
      const sx = clamp(cx + c[0] * 0.8 + rx, -scorchW * 0.40, scorchW * 0.40);
      const sz = clamp(cz + c[1] * 0.8 + rz, -scorchD * 0.40, scorchD * 0.40);
      smokeAnchors[i * 4] = sx;
      smokeAnchors[i * 4 + 1] = baseY + 1.2;
      smokeAnchors[i * 4 + 2] = sz;
      smokeAnchors[i * 4 + 3] = baseSmokeRadius * (0.78 + 0.52 * hash01(anchorSeed + 99, i * 19 + 13));

      smokeMeta[i * 4] = i / smokeCount + hash01(anchorSeed + 99, i * 19 + 17) * (0.6 / smokeCount);
      smokeMeta[i * 4 + 1] = 6.2 + 4.4 * hash01(anchorSeed + 99, i * 19 + 23);
      smokeMeta[i * 4 + 2] = maxSmokeHeight * (0.74 + 0.36 * hash01(anchorSeed + 99, i * 19 + 29));
      smokeMeta[i * 4 + 3] = 1.6 + 3.2 * hash01(anchorSeed + 99, i * 19 + 31);
    }
    smokeAnchorAttr.needsUpdate = true;
    smokeMetaAttr.needsUpdate = true;
  };

  return {
    group,
    scorchMesh,
    fireMesh,
    smokeMesh,
    fireLight,
    ignite(localX, localZ, intensity = 1.0, seed = 1, spreadX = 5.5, spreadZ = 10.0) {
      const clampedInt = clamp(Number.isFinite(intensity) ? intensity : 1.0, 0.35, 1.4);
      const lx = clamp(Number.isFinite(localX) ? localX : 0.0, -scorchW * 0.35, scorchW * 0.35);
      const lz = clamp(Number.isFinite(localZ) ? localZ : 0.0, -scorchD * 0.35, scorchD * 0.35);
      if (!active) damageAge = 0.0;
      active = true;
      fireIntensity = Math.max(fireIntensity, clampedInt);

      scorchUniforms.uScorchCenter.value.set(
        clamp((lx / (scorchW * 0.5)), -0.65, 0.65),
        clamp(-(lz / (scorchD * 0.5)), -0.65, 0.65)
      );
      scorchUniforms.uScorchRadius.value = clamp(0.64 + 0.28 * fireIntensity, 0.55, 0.96);
      scorchUniforms.uScorchAlpha.value = clamp(0.84 + 0.16 * fireIntensity, 0.0, 1.0);
      scorchUniforms.uEmberGlow.value = clamp(0.95 * fireIntensity, 0.0, 1.35);

      fireUniforms.uFireIntensity.value = fireIntensity;
      smokeUniforms.uSmokeIntensity.value = fireIntensity;

      populateClusters(lx, lz, spreadX, spreadZ, seed, fireIntensity);
      fireLight.position.set(lx, scorchY + 3.4, lz);

      scorchMesh.visible = true;
      fireMesh.visible = true;
      smokeMesh.visible = true;
    },
    reset() {
      active = false;
      fireIntensity = 0.0;
      damageAge = 0.0;
      scorchUniforms.uScorchAlpha.value = 0.0;
      scorchUniforms.uEmberGlow.value = 0.0;
      fireUniforms.uFireIntensity.value = 0.0;
      smokeUniforms.uSmokeIntensity.value = 0.0;
      smokeUniforms.uDamageAge.value = 0.0;
      fireLight.intensity = 0.0;
      scorchMesh.visible = false;
      fireMesh.visible = false;
      smokeMesh.visible = false;
    },
    setMood(dusk, night) {
      moodDusk = clamp(dusk, 0, 1);
      moodNight = clamp(night, 0, 1);
      fireUniforms.uMoodNight.value = moodNight;
      smokeUniforms.uMoodDusk.value = moodDusk;
      smokeUniforms.uMoodNight.value = moodNight;
    },
    update(dt, wallTime, windXZ) {
      if (!active) return;
      const stepDt = Number.isFinite(dt) ? clamp(dt, 0.0, 0.1) : 0.0;
      const t = Number.isFinite(wallTime) ? wallTime : 0.0;
      damageAge += stepDt;
      scorchUniforms.uTime.value = t;
      fireUniforms.uTime.value = t;
      smokeUniforms.uTime.value = t;
      smokeUniforms.uDamageAge.value = damageAge;
      if (windXZ) {
        const wx = Number.isFinite(windXZ.x) ? windXZ.x : 9.2;
        const wz = Number.isFinite(windXZ.z) ? windXZ.z : (Number.isFinite(windXZ.y) ? windXZ.y : -5.4);
        smokeUniforms.uWindXZ.value.set(wx, wz);
      }
      const flicker = 0.72 + 0.18 * Math.sin(t * 11.4 + anchorSeed) + 0.10 * Math.cos(t * 19.7);
      const nightBoost = 1.0 + moodNight * 0.95 + moodDusk * 0.35;
      fireLight.intensity = lightGain * fireIntensity * flicker * nightBoost;
    },
    getIntensity() {
      return active ? fireIntensity : 0.0;
    },
    dispose() {
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}

// ============================================================================
// Coastal M903 Patriot TEL + AN/MPQ-65 Radar Battery & Pantsir-S1 Variant
// ============================================================================
export function createPatriotBatterySite(type = Type.Patriot, threatAzimuth = 0) {
  const maps = getIndustrialPbrMaps();
  const isPantsir = type === Type.Pantsir;
  const padY = 6.2;
  const group = new THREE.Group();
  group.name = isPantsir ? 'pantsir_coastal_battery' : 'patriot_m903_battery';

  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  // Materials (all calibrated PBR with micro-surface maps; zero flat scalar slabs)
  const basaltMat = track(new THREE.MeshStandardMaterial({
    color: 0x3b4147,
    map: maps.concreteAlbedo,
    roughnessMap: maps.concreteRough,
    normalMap: maps.concreteNormal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.92,
    metalness: 0.06,
    envMapIntensity: 0.45,
  }));

  const concreteMat = track(new THREE.MeshStandardMaterial({
    color: 0x9fa39e,
    map: maps.concreteAlbedo,
    roughnessMap: maps.concreteRough,
    normalMap: maps.concreteNormal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.55,
  }));

  const concreteBermMat = track(new THREE.MeshStandardMaterial({
    color: 0x7b807d,
    map: maps.steelAlbedo,
    roughnessMap: maps.concreteRough,
    normalMap: maps.concreteNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.90,
    metalness: 0.05,
    envMapIntensity: 0.45,
  }));

  const intactOliveHex = 0x626b58;
  const oliveMat = track(new THREE.MeshStandardMaterial({
    color: intactOliveHex,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.62,
    metalness: 0.38,
    envMapIntensity: 0.90,
  }));

  const darkSteelMat = track(new THREE.MeshStandardMaterial({
    color: 0x363d42,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.46,
    metalness: 0.78,
    envMapIntensity: 1.15,
  }));

  const radarFaceMat = track(new THREE.MeshStandardMaterial({
    color: 0x9aa390,
    map: maps.radarAlbedo,
    roughnessMap: maps.radarRough,
    normalMap: maps.radarNormal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.42,
    metalness: 0.64,
    envMapIntensity: 1.25,
  }));

  const tireMat = track(new THREE.MeshStandardMaterial({
    color: 0x1e2022,
    roughnessMap: maps.concreteRough,
    normalMap: maps.concreteNormal,
    roughness: 0.90,
    metalness: 0.05,
    envMapIntensity: 0.30,
  }));

  const beaconMat = track(new THREE.MeshStandardMaterial({
    color: 0xff3b28,
    emissive: 0xff2814,
    emissiveIntensity: 2.2,
    roughness: 0.16,
    metalness: 0.10,
    envMapIntensity: 1.2,
  }));

  const floodLensMat = track(new THREE.MeshStandardMaterial({
    color: 0xffd79a,
    emissive: 0xffa638,
    emissiveIntensity: 0.55,
    roughness: 0.14,
    metalness: 0.12,
    envMapIntensity: 1.2,
  }));

  // 1. Rugged Coastal Basalt Outcrop Foundation (broad volcanic headland anchoring pad solidly into sea)
  const rockGeo = track(new THREE.CylinderGeometry(48.0, 68.0, 16.0, 48, 5));
  const rPos = rockGeo.attributes.position;
  for (let i = 0; i < rPos.count; ++i) {
    const vx = rPos.getX(i);
    const vy = rPos.getY(i);
    const vz = rPos.getZ(i);
    const ang = Math.atan2(vz, vx);
    const rad = Math.hypot(vx, vz);
    if (rad > 1.0) {
      const n = 1.0 + 0.12 * Math.sin(ang * 5.0 + 1.1) + 0.07 * Math.cos(ang * 9.0 - 0.6);
      const topFlatten = smoothstepJS(4.0, 7.6, vy);
      const factor = n * (1.0 - topFlatten * 0.35) + topFlatten * 0.35;
      rPos.setX(i, vx * factor);
      rPos.setZ(i, vz * factor);
    }
  }
  rockGeo.computeVertexNormals();
  const rockMesh = new THREE.Mesh(rockGeo, basaltMat);
  rockMesh.position.set(2.0, -2.2, -4.0);
  group.add(rockMesh);

  // 2. Main Concrete Blast Revetment Pad (top strictly at y = padY = 6.2 m; 1:1 slab UV fit!)
  const padGeo = track(createChamferedBoxGeometry(58.0, 4.8, 46.0, 0.25, 'fit'));
  const padMesh = new THREE.Mesh(padGeo, concreteMat);
  padMesh.position.set(2.0, padY - 2.4, -4.0);
  group.add(padMesh);

  // Protective Perimeter Blast Berm Walls (rear + flanks — clean weathered concrete without pad stripe)
  const rearBermGeo = track(createChamferedBoxGeometry(54.0, 2.8, 2.6, 0.22, 14.0));
  const rearBerm = new THREE.Mesh(rearBermGeo, concreteBermMat);
  rearBerm.position.set(2.0, padY + 1.35, -24.5);
  group.add(rearBerm);

  const sideBermGeo = track(createChamferedBoxGeometry(2.4, 2.4, 26.0, 0.20, 14.0));
  const leftBerm = new THREE.Mesh(sideBermGeo, concreteBermMat);
  leftBerm.position.set(-25.2, padY + 1.15, -12.0);
  const rightBerm = new THREE.Mesh(sideBermGeo, concreteBermMat);
  rightBerm.position.set(29.2, padY + 1.15, -12.0);
  group.add(leftBerm, rightBerm);

  // 2b. Perimeter Warm-Amber Pad Work Floodlight Stanchions & Rear Berm Warning Beacons
  const stanchionPoleGeo = track(new THREE.CylinderGeometry(0.11, 0.16, 7.6, 8));
  const lampHoodGeo = track(createChamferedBoxGeometry(1.15, 0.42, 0.62, 0.05));
  const lampLensGeo = track(createChamferedBoxGeometry(0.96, 0.16, 0.44, 0.02));
  const bermBeaconGeo = track(new THREE.SphereGeometry(0.22, 10, 8));
  const stanchionSpecs = [
    { x: -22.8, z: -21.5, yaw: 0.72 },
    { x: 26.8,  z: -21.5, yaw: -0.72 },
    { x: -22.8, z: 14.5,  yaw: 2.38 },
    { x: 26.8,  z: 14.5,  yaw: -2.38 },
  ];
  for (const sp of stanchionSpecs) {
    const post = new THREE.Group();
    post.position.set(sp.x, padY, sp.z);
    post.rotation.y = sp.yaw;
    const pole = new THREE.Mesh(stanchionPoleGeo, darkSteelMat);
    pole.position.y = 3.8;
    const hood = new THREE.Mesh(lampHoodGeo, darkSteelMat);
    hood.position.set(0, 7.62, 0.18);
    hood.rotation.x = 0.42;
    const lens = new THREE.Mesh(lampLensGeo, floodLensMat);
    lens.position.set(0, 7.45, 0.30);
    lens.rotation.x = 0.42;
    post.add(pole, hood, lens);
    group.add(post);
  }
  const bermBeaconL = new THREE.Mesh(bermBeaconGeo, beaconMat);
  bermBeaconL.position.set(-24.2, padY + 2.95, -24.5);
  const bermBeaconR = new THREE.Mesh(bermBeaconGeo, beaconMat);
  bermBeaconR.position.set(28.2, padY + 2.95, -24.5);
  group.add(bermBeaconL, bermBeaconR);

  // Two warm-amber work floodlights illuminating launcher + radar pad in Dusk & Night
  const workFloodA = new THREE.PointLight(0xff9d3a, 0, 82, 1.55);
  workFloodA.position.set(-14.0, padY + 7.4, -12.0);
  const workFloodB = new THREE.PointLight(0xffa442, 0, 82, 1.55);
  workFloodB.position.set(18.0, padY + 7.4, 8.0);
  group.add(workFloodA, workFloodB);

  // 3. ECS Command Shelter + Comms Masts (west pad)
  const ecsGroup = new THREE.Group();
  ecsGroup.position.set(-16.5, padY, -11.5);
  const ecsBody = new THREE.Mesh(track(createChamferedBoxGeometry(6.8, 3.4, 9.6, 0.16)), oliveMat);
  ecsBody.position.y = 2.0;
  const ecsBase = new THREE.Mesh(track(createChamferedBoxGeometry(7.2, 0.7, 10.2, 0.10)), darkSteelMat);
  ecsBase.position.y = 0.35;
  const acUnit = new THREE.Mesh(track(createChamferedBoxGeometry(2.4, 1.8, 1.3, 0.08)), darkSteelMat);
  acUnit.position.set(0, 2.0, -5.2);
  const mastPole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.18, 9.5, 10)), darkSteelMat);
  mastPole.position.set(-2.4, 7.6, -3.8);
  const beaconMesh = new THREE.Mesh(track(new THREE.SphereGeometry(0.24, 12, 10)), beaconMat);
  beaconMesh.position.set(-2.4, 12.5, -3.8);
  ecsGroup.add(ecsBody, ecsBase, acUnit, mastPole, beaconMesh);
  group.add(ecsGroup);

  // 4. Launcher Turret Assembly (M903 Patriot TEL OR Pantsir-S1 Mobile SAM)
  const launcherTurret = new THREE.Group();
  launcherTurret.position.set(0, padY, 0);
  group.add(launcherTurret);

  const localSocketSpecs = []; // in launcherTurret local coords
  const elevRad = (38 * Math.PI) / 180;

  if (!isPantsir) {
    // M903 Patriot Semi-Trailer Chassis + 4 Hydraulic Outriggers
    const chassis = new THREE.Mesh(track(createChamferedBoxGeometry(4.4, 1.05, 11.4, 0.12)), oliveMat);
    chassis.position.set(0, 1.35, -0.8);
    launcherTurret.add(chassis);

    const outriggerGeo = track(createChamferedBoxGeometry(1.1, 0.45, 2.2, 0.06));
    const footGeo = track(createChamferedBoxGeometry(0.95, 0.25, 0.95, 0.04));
    for (const sx of [-2.8, 2.8]) {
      for (const sz of [-4.2, 3.0]) {
        const arm = new THREE.Mesh(outriggerGeo, darkSteelMat);
        arm.position.set(sx * 0.85, 0.95, sz);
        const leg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.22, 1.1, 10)), darkSteelMat);
        leg.position.set(sx, 0.55, sz);
        const foot = new THREE.Mesh(footGeo, darkSteelMat);
        foot.position.set(sx, 0.12, sz);
        launcherTurret.add(arm, leg, foot);
      }
    }

    // Tandem trailer wheels
    const wheelGeo = track(new THREE.CylinderGeometry(0.68, 0.68, 0.48, 16));
    wheelGeo.rotateZ(Math.PI * 0.5);
    for (const sx of [-2.15, 2.15]) {
      for (const sz of [-3.4, -1.6]) {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.position.set(sx, 0.68, sz);
        launcherTurret.add(w);
      }
    }

    // Heavy Steel Elevation Turntable Pedestal + Twin Hydraulic Lift Cylinders (keeps canisters cleanly above bed!)
    const turntable = new THREE.Mesh(track(new THREE.CylinderGeometry(1.85, 2.05, 0.65, 20)), darkSteelMat);
    turntable.position.set(0, 2.15, -0.5);
    const cradleBase = new THREE.Mesh(track(createChamferedBoxGeometry(3.9, 0.62, 5.2, 0.08)), darkSteelMat);
    cradleBase.position.set(0, 2.65, -0.6);
    launcherTurret.add(turntable, cradleBase);

    // Twin hydraulic elevation rams supporting the tilted canister rack from the cradle
    const ramGeo = track(new THREE.CylinderGeometry(0.14, 0.17, 2.85, 10));
    for (const sx of [-1.45, 1.45]) {
      const ram = new THREE.Mesh(ramGeo, darkSteelMat);
      ram.position.set(sx, 3.85, 0.95);
      ram.rotation.x = 0.24;
      const rearHinge = new THREE.Mesh(track(createChamferedBoxGeometry(0.45, 1.25, 0.65, 0.05)), darkSteelMat);
      rearHinge.position.set(sx, 2.85, -2.55);
      launcherTurret.add(ram, rearHinge);
    }

    // Angled Steel Blast Deflector Apron welded behind trailer rear edge
    const deflector = new THREE.Mesh(track(createChamferedBoxGeometry(4.8, 0.28, 3.4, 0.05)), darkSteelMat);
    deflector.position.set(0, 2.15, -6.2);
    deflector.rotation.x = 0.56;
    launcherTurret.add(deflector);

    // Elevated Tilted 4x4 Quad-Pack Canister Rack (16 tubes at 38 deg; lowest rear corner at y=+2.04 m > bed 1.88 m!)
    const rackPivot = new THREE.Group();
    rackPivot.position.set(0, 5.25, -0.35);
    rackPivot.rotation.x = -elevRad; // pitches +Z muzzle UPWARD by 38 deg!
    launcherTurret.add(rackPivot);

    const tubeLen = 6.0;
    const tubeGeo = track(createChamferedBoxGeometry(0.76, 0.76, tubeLen, 0.055));
    const doorGeo = track(createChamferedBoxGeometry(0.60, 0.60, 0.08, 0.02));
    const frameHGeo = track(createChamferedBoxGeometry(4.05, 0.18, 0.26, 0.03));
    const frameVGeo = track(createChamferedBoxGeometry(0.18, 3.68, 0.26, 0.03));

    // Tight welded structural clamping collars flush against the 4x4 canister pack (zero floating bars!)
    for (const zf of [-2.0, 0.0, 2.0]) {
      const topBar = new THREE.Mesh(frameHGeo, darkSteelMat);
      topBar.position.set(0, 1.78, zf);
      const botBar = new THREE.Mesh(frameHGeo, darkSteelMat);
      botBar.position.set(0, -1.78, zf);
      const leftBar = new THREE.Mesh(frameVGeo, darkSteelMat);
      leftBar.position.set(-1.94, 0, zf);
      const rightBar = new THREE.Mesh(frameVGeo, darkSteelMat);
      rightBar.position.set(1.94, 0, zf);
      rackPivot.add(topBar, botBar, leftBar, rightBar);
    }

    for (let row = 0; row < 4; ++row) {
      for (let col = 0; col < 4; ++col) {
        const cx = (col - 1.5) * 0.96;
        const cy = (row - 1.5) * 0.90;
        const tube = new THREE.Mesh(tubeGeo, oliveMat);
        tube.position.set(cx, cy, 0);
        const cap = new THREE.Mesh(doorGeo, darkSteelMat);
        cap.position.set(cx, cy, tubeLen * 0.5 + 0.02);
        rackPivot.add(tube, cap);

        // Compute socket position in launcherTurret local space
        const muzzleLocal = new THREE.Vector3(cx, cy, tubeLen * 0.5 + 0.35).applyEuler(rackPivot.rotation).add(rackPivot.position);
        const rearLocal = new THREE.Vector3(cx, cy, -tubeLen * 0.5 - 0.35).applyEuler(rackPivot.rotation).add(rackPivot.position);
        const dirLocal = new THREE.Vector3(0, 0, 1).applyEuler(rackPivot.rotation).normalize();
        localSocketSpecs.push({ muzzleLocal, rearLocal, dirLocal });
      }
    }
  } else {
    // Pantsir-S1 8x8 Mobile Armored SAM Carrier
    const hull = new THREE.Mesh(track(createChamferedBoxGeometry(3.4, 1.45, 11.8, 0.14)), oliveMat);
    hull.position.set(0, 1.75, 0);
    const cab = new THREE.Mesh(track(createChamferedBoxGeometry(3.2, 1.9, 3.2, 0.14)), oliveMat);
    cab.position.set(0, 2.85, 4.1);
    const windshield = new THREE.Mesh(track(createChamferedBoxGeometry(2.6, 0.72, 0.16, 0.03)), darkSteelMat);
    windshield.position.set(0, 3.18, 5.66);
    launcherTurret.add(hull, cab, windshield);

    // 8 rugged wheels
    const wheelGeo = track(new THREE.CylinderGeometry(0.76, 0.76, 0.56, 16));
    wheelGeo.rotateZ(Math.PI * 0.5);
    for (const sx of [-1.85, 1.85]) {
      for (const sz of [-4.2, -2.0, 1.8, 4.0]) {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.position.set(sx, 0.76, sz);
        launcherTurret.add(w);
      }
    }

    // Combat Module Turret
    const turretBase = new THREE.Mesh(track(createChamferedBoxGeometry(2.8, 1.75, 3.6, 0.14)), oliveMat);
    turretBase.position.set(0, 3.35, -1.2);
    const trackRadar = new THREE.Mesh(track(createChamferedBoxGeometry(1.4, 1.35, 0.35, 0.06)), radarFaceMat);
    trackRadar.position.set(0, 3.65, 0.72);
    trackRadar.rotation.x = -0.25;
    launcherTurret.add(turretBase, trackRadar);

    // Twin 6-tube SAM pods (12 tilted canisters) + twin 30mm autocannons
    const podPivot = new THREE.Group();
    podPivot.position.set(0, 3.55, -1.0);
    podPivot.rotation.x = -elevRad;
    launcherTurret.add(podPivot);

    const pTubeGeo = track(new THREE.CylinderGeometry(0.18, 0.18, 3.6, 12));
    pTubeGeo.rotateX(Math.PI * 0.5);
    const gunGeo = track(new THREE.CylinderGeometry(0.055, 0.075, 3.2, 10));
    gunGeo.rotateX(Math.PI * 0.5);

    const raw12 = [];
    for (const side of [-1, 1]) {
      const gunA = new THREE.Mesh(gunGeo, darkSteelMat);
      gunA.position.set(side * 1.52, -0.35, 1.2);
      const gunB = new THREE.Mesh(gunGeo, darkSteelMat);
      gunB.position.set(side * 1.52, -0.15, 1.2);
      podPivot.add(gunA, gunB);

      for (let r = 0; r < 2; ++r) {
        for (let c = 0; c < 3; ++c) {
          const cx = side * (1.88 + c * 0.38);
          const cy = (r - 0.5) * 0.42 + 0.32;
          const tMesh = new THREE.Mesh(pTubeGeo, oliveMat);
          tMesh.position.set(cx, cy, 0);
          podPivot.add(tMesh);

          const muzzleLocal = new THREE.Vector3(cx, cy, 2.0).applyEuler(podPivot.rotation).add(podPivot.position);
          const rearLocal = new THREE.Vector3(cx, cy, -2.0).applyEuler(podPivot.rotation).add(podPivot.position);
          const dirLocal = new THREE.Vector3(0, 0, 1).applyEuler(podPivot.rotation).normalize();
          raw12.push({ muzzleLocal, rearLocal, dirLocal });
        }
      }
    }
    for (let i = 0; i < 16; ++i) {
      localSocketSpecs.push(raw12[i % raw12.length]);
    }
  }

  // 5. AN/MPQ-65 Phased-Array Radar Unit (offset +20 m East on concrete pad)
  const radarUnit = new THREE.Group();
  radarUnit.position.set(18.5, padY, -5.5);
  group.add(radarUnit);

  const rTrailer = new THREE.Mesh(track(createChamferedBoxGeometry(3.8, 1.15, 8.8, 0.12)), oliveMat);
  rTrailer.position.set(0, 1.35, 0);
  // Grounded trailer outrigger legs + tandem wheels for AN/MPQ-65 radar unit
  const rWheelGeo = track(new THREE.CylinderGeometry(0.64, 0.64, 0.44, 14));
  rWheelGeo.rotateZ(Math.PI * 0.5);
  for (const sx of [-1.85, 1.85]) {
    for (const sz of [-2.6, -1.0]) {
      const rw = new THREE.Mesh(rWheelGeo, tireMat);
      rw.position.set(sx, 0.64, sz);
      radarUnit.add(rw);
    }
    for (const sz of [-3.6, 3.2]) {
      const rLeg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.16, 0.20, 1.0, 10)), darkSteelMat);
      rLeg.position.set(sx * 1.18, 0.50, sz);
      const rFoot = new THREE.Mesh(track(createChamferedBoxGeometry(0.85, 0.20, 0.85, 0.04)), darkSteelMat);
      rFoot.position.set(sx * 1.18, 0.10, sz);
      radarUnit.add(rLeg, rFoot);
    }
  }
  const rPedestal = new THREE.Mesh(track(createChamferedBoxGeometry(2.6, 1.6, 2.6, 0.10)), darkSteelMat);
  rPedestal.position.set(0, 2.55, 0.4);
  const rHousing = new THREE.Mesh(track(createChamferedBoxGeometry(4.8, 4.1, 1.4, 0.16)), oliveMat);
  rHousing.position.set(0, 4.75, 0.9);
  rHousing.rotation.x = -0.34;
  // Octagonal Phased-Array Face
  const rFaceGeo = track(new THREE.CylinderGeometry(1.92, 1.92, 0.24, 8));
  rFaceGeo.rotateX(Math.PI * 0.5);
  rFaceGeo.rotateZ(Math.PI / 8);
  const rFace = new THREE.Mesh(rFaceGeo, radarFaceMat);
  rFace.position.set(0, 4.92, 1.65);
  rFace.rotation.x = -0.34;
  // Top IFF Bar + Red Radar Warning Beacon
  const iffBar = new THREE.Mesh(track(createChamferedBoxGeometry(2.8, 0.45, 0.35, 0.04)), darkSteelMat);
  iffBar.position.set(0, 6.85, 0.35);
  iffBar.rotation.x = -0.34;
  const radarBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.22, 10, 8)), beaconMat);
  radarBeacon.position.set(0, 7.30, 0.22);
  radarUnit.add(rTrailer, rPedestal, rHousing, rFace, iffBar, radarBeacon);

  // Subtle animated volumetric radar acquisition fan (Overview/tactical only, < 0.07 opacity)
  const sweepUniforms = { uTime: { value: 0.0 }, uOpacity: { value: 0.065 } };
  const sweepGeo = track(new THREE.PlaneGeometry(180, 260, 1, 1));
  sweepGeo.rotateX(-Math.PI * 0.5);
  sweepGeo.translate(0, 0, 130);
  const sweepMat = track(new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: sweepUniforms,
    vertexShader: `
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      in vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;
      out vec4 fragColor;
      void main() {
        vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float dist = length(p);
        float ang = abs(atan(p.x, max(p.y, 0.001)));
        float cone = 1.0 - smoothstep(0.32, 0.52, ang);
        float sweepAngle = sin(uTime * 1.4) * 0.32;
        float beam = exp(-pow(abs(atan(p.x, max(p.y, 0.001)) - sweepAngle) * 7.5, 2.0));
        float rangeFade = smoothstep(0.02, 0.14, dist) * pow(max(1.0 - dist, 0.0), 1.6);
        float alpha = cone * rangeFade * (0.28 + 0.72 * beam) * uOpacity;
        fragColor = vec4(vec3(0.28, 0.78, 0.92) * alpha, alpha);
      }
    `,
  }));
  const radarSweepMesh = new THREE.Mesh(sweepGeo, sweepMat);
  radarSweepMesh.position.set(0, 5.2, 1.8);
  radarSweepMesh.rotation.x = -0.22;
  radarUnit.add(radarSweepMesh);

  // 6. Pre-Allocated Breakthrough Battle-Damage Rig (Scorch + Propellant Cook-Off Fire + Smoke + Debris)
  const damageVfx = createBattleDamageVfxRig({
    name: `${group.name}_cookoff`,
    scorchW: 48.0,
    scorchD: 38.0,
    scorchY: padY + 0.07,
    fireCount: 14,
    smokeCount: 28,
    maxSmokeHeight: 38.0,
    baseSmokeRadius: 2.2,
    fireScale: 0.78,
    lightDist: 105.0,
    lightGain: 185.0,
  });
  damageVfx.group.position.set(2.0, 0.0, -4.0);
  group.add(damageVfx.group);

  const padDebrisCount = 10;
  const padDebrisGeoA = track(createChamferedBoxGeometry(0.95, 0.36, 1.15, 0.06));
  const padDebrisGeoB = track(createChamferedBoxGeometry(0.65, 0.45, 0.72, 0.05));
  const padDebris = [];
  for (let i = 0; i < padDebrisCount; ++i) {
    const m = new THREE.Mesh(i % 2 === 0 ? padDebrisGeoA : padDebrisGeoB, i % 3 === 0 ? darkSteelMat : concreteBermMat);
    m.visible = false;
    group.add(m);
    padDebris.push({
      mesh: m,
      active: false,
      settled: false,
      vx: 0, vy: 0, vz: 0,
      wx: 0, wy: 0, wz: 0,
    });
  }

  // Dynamic Launch Flash Light (illuminates canisters & concrete apron on ignition)
  const launchLight = new THREE.PointLight(0xffaa52, 0, 140, 1.5);
  launchLight.position.set(0, padY + 4.5, 2.5);
  group.add(launchLight);
  let flashEnergy = 0;

  // Breakthrough damage spring-damped launcher cant state (6-11 deg on hit)
  let damaged = false;
  let damageLevel = 0.0;
  let targetCantX = 0.0;
  let targetCantZ = 0.0;
  let cantX = 0.0;
  let cantZ = 0.0;
  let cantVelX = 0.0;
  let cantVelZ = 0.0;
  let targetDropY = 0.0;
  let dropY = 0.0;
  let lightingMood = 'day';

  // Compute world-ready launcherSockets[16] and update cleanly on azimuth change
  const launcherSockets = localSocketSpecs.map(() => ({
    pos: new THREE.Vector3(),
    rearPos: new THREE.Vector3(),
    dir: new THREE.Vector3(0, Math.sin(elevRad), Math.cos(elevRad)),
    padY,
  }));

  let currentAzimuth = 0;
  const setThreatAzimuth = (az) => {
    currentAzimuth = Number.isFinite(az) ? az : 0;
    launcherTurret.rotation.y = currentAzimuth;
    radarUnit.rotation.y = currentAzimuth;
    const cosA = Math.cos(currentAzimuth);
    const sinA = Math.sin(currentAzimuth);
    for (let i = 0; i < localSocketSpecs.length; ++i) {
      const s = localSocketSpecs[i];
      const out = launcherSockets[i];
      out.pos.set(
        s.muzzleLocal.x * cosA + s.muzzleLocal.z * sinA,
        padY + s.muzzleLocal.y,
        -s.muzzleLocal.x * sinA + s.muzzleLocal.z * cosA
      );
      out.rearPos.set(
        s.rearLocal.x * cosA + s.rearLocal.z * sinA,
        padY + s.rearLocal.y,
        -s.rearLocal.x * sinA + s.rearLocal.z * cosA
      );
      out.dir.set(
        s.dirLocal.x * cosA + s.dirLocal.z * sinA,
        s.dirLocal.y,
        -s.dirLocal.x * sinA + s.dirLocal.z * cosA
      ).normalize();
    }
  };
  setThreatAzimuth(threatAzimuth);

  const setLightingMood = (mood) => {
    lightingMood = normalizeMoodKey(mood);
    const isDusk = lightingMood === 'dusk';
    const isNight = lightingMood === 'night';
    floodLensMat.emissiveIntensity = isNight ? 5.2 : isDusk ? 2.6 : 0.55;
    workFloodA.intensity = isNight ? 210 : isDusk ? 72 : 0;
    workFloodB.intensity = isNight ? 185 : isDusk ? 64 : 0;
    damageVfx.setMood(isDusk ? 1.0 : 0.0, isNight ? 1.0 : 0.0);
  };
  setLightingMood('day');

  const applyBreakthroughDamage = (hitPos = null, seed = 1) => {
    const s = ((seed | 0) * 2654435761) >>> 0;
    damaged = true;
    damageLevel = clamp(damageLevel + 0.85, 0.75, 1.0);

    // Local hit point relative to battery group
    let hx = 0.0;
    let hz = 0.0;
    if (hitPos && Number.isFinite(hitPos.x) && Number.isFinite(hitPos.z)) {
      hx = clamp(hitPos.x - group.position.x, -20.0, 24.0);
      hz = clamp(hitPos.z - group.position.z, -18.0, 14.0);
    } else {
      hx = (hash01(s, 3) - 0.5) * 10.0;
      hz = (hash01(s, 7) - 0.5) * 8.0;
    }

    // Physical launcher cant/tilt strictly in 6.5 - 10.8 deg range with immediate spring impulse
    const cantDeg = 6.8 + 3.9 * hash01(s, 11);
    const cantRad = (cantDeg * Math.PI) / 180;
    const tiltDir = hash01(s, 13) * Math.PI * 2.0;
    const dirX = Math.abs(hx) > 1.2 ? Math.sign(hx) : Math.cos(tiltDir);
    const dirZ = Math.abs(hz) > 1.2 ? Math.sign(hz) : Math.sin(tiltDir);
    const dLen = Math.hypot(dirX, dirZ) || 1.0;
    targetCantZ = -(dirX / dLen) * cantRad;
    targetCantX = (dirZ / dLen) * cantRad * 0.78;
    cantVelZ += targetCantZ * 4.2;
    cantVelX += targetCantX * 4.2;
    targetDropY = -0.26;

    // Slight soot darkening on scorched launcher olive hull
    oliveMat.color.setHex(0x454a3e);

    // Ignite pad blast scorch + propellant cook-off fire + rising dark smoke wisps
    damageVfx.ignite(hx - 2.0, hz + 4.0, damageLevel, s + 17, 4.4, 5.2);

    // Launch pre-allocated pad blast debris chunks (zero runtime alloc!)
    for (let i = 0; i < padDebrisCount; ++i) {
      const d = padDebris[i];
      const ang = (Math.PI * 2 * i) / padDebrisCount + hash01(s, i * 11 + 5) * 0.5;
      const spd = 6.5 + 11.5 * hash01(s, i * 11 + 7);
      d.active = true;
      d.settled = false;
      d.mesh.visible = true;
      d.mesh.position.set(hx + Math.cos(ang) * 1.4, padY + 1.4 + hash01(s, i * 11 + 9) * 1.6, hz + Math.sin(ang) * 1.4);
      d.mesh.rotation.set(hash01(s, i * 11 + 13) * 3.1, hash01(s, i * 11 + 17) * 3.1, 0);
      d.vx = Math.cos(ang) * spd;
      d.vy = 7.5 + 10.5 * hash01(s, i * 11 + 19);
      d.vz = Math.sin(ang) * spd;
      d.wx = (hash01(s, i * 11 + 23) - 0.5) * 8.5;
      d.wy = (hash01(s, i * 11 + 29) - 0.5) * 8.5;
      d.wz = (hash01(s, i * 11 + 31) - 0.5) * 8.5;
    }
  };

  const resetDamage = () => {
    damaged = false;
    damageLevel = 0.0;
    targetCantX = 0.0;
    targetCantZ = 0.0;
    cantX = 0.0;
    cantZ = 0.0;
    cantVelX = 0.0;
    cantVelZ = 0.0;
    targetDropY = 0.0;
    dropY = 0.0;
    launcherTurret.rotation.x = 0.0;
    launcherTurret.rotation.z = 0.0;
    launcherTurret.position.y = padY;
    oliveMat.color.setHex(intactOliveHex);
    damageVfx.reset();
    for (let i = 0; i < padDebrisCount; ++i) {
      padDebris[i].active = false;
      padDebris[i].settled = false;
      padDebris[i].mesh.visible = false;
    }
  };

  // Exact 3D OBB descriptors for spatial blast diffraction & backblast confinement
  const obbs = [
    {
      name: 'm903_concrete_pad',
      center: { x: 2.0, y: padY * 0.5, z: -4.0 },
      halfExtents: { x: 29.0, y: padY * 0.5, z: 23.0 },
      yaw: 0.0,
      kind: 0,
      restitution: 0.52,
      padY,
    },
    {
      name: 'm903_rear_berm_shelter',
      center: { x: 2.0, y: padY + 2.2, z: -20.5 },
      halfExtents: { x: 24.0, y: 2.6, z: 5.5 },
      yaw: 0.0,
      kind: 0,
      restitution: 0.48,
      padY,
    },
  ];

  return {
    group,
    launcherSockets,
    radarUnit,
    radarSweepMesh,
    obbs,
    padY,
    setThreatAzimuth,
    setLightingMood,
    applyBreakthroughDamage,
    resetDamage,
    getDamageState() {
      return {
        damaged,
        damageLevel,
        cantDeg: (Math.hypot(cantX, cantZ) * 180) / Math.PI,
        fireIntensity: damageVfx.getIntensity(),
        lightingMood,
      };
    },
    setTacticalSweep(visible) {
      radarSweepMesh.visible = Boolean(visible);
    },
    triggerLaunchFlash(cellIdx = 0) {
      const sock = launcherSockets[cellIdx % launcherSockets.length];
      if (sock) {
        launchLight.position.set(sock.pos.x, sock.pos.y + 1.2, sock.pos.z);
      }
      flashEnergy = 1.0;
    },
    update(dt, t, windXZ = null) {
      const stepDt = Number.isFinite(dt) ? clamp(dt, 0.0, 0.1) : 0.0;
      const wallT = Number.isFinite(t) ? t : 0.0;
      sweepUniforms.uTime.value = wallT;

      // Red radar warning beacon pulse (vivid in dusk/night!)
      const pulsePhase = (wallT * 1.15) % 1.0;
      const beaconPulse = pulsePhase < 0.16 ? 1.0 : 0.22;
      const moodMul = lightingMood === 'night' ? 3.2 : lightingMood === 'dusk' ? 1.9 : 1.0;
      beaconMat.emissiveIntensity = (1.6 + 2.4 * beaconPulse) * moodMul;

      if (flashEnergy > 0.001) {
        flashEnergy = Math.max(0, flashEnergy - stepDt * 3.8);
        launchLight.intensity = flashEnergy * flashEnergy * 950;
      } else {
        launchLight.intensity = 0;
      }

      if (damaged) {
        // Spring-damped launcher cant settling
        const stiffness = 14.0;
        const damping = 5.4;
        cantVelX += ((targetCantX - cantX) * stiffness - cantVelX * damping) * stepDt;
        cantVelZ += ((targetCantZ - cantZ) * stiffness - cantVelZ * damping) * stepDt;
        cantX += cantVelX * stepDt;
        cantZ += cantVelZ * stepDt;
        dropY += (targetDropY - dropY) * clamp(stepDt * 6.0, 0, 1);
        launcherTurret.rotation.x = cantX;
        launcherTurret.rotation.z = cantZ;
        launcherTurret.position.y = padY + dropY;

        for (let i = 0; i < padDebrisCount; ++i) {
          const d = padDebris[i];
          if (!d.active || d.settled) continue;
          d.vy -= 9.81 * stepDt;
          d.mesh.position.x += d.vx * stepDt;
          d.mesh.position.y += d.vy * stepDt;
          d.mesh.position.z += d.vz * stepDt;
          d.mesh.rotation.x += d.wx * stepDt;
          d.mesh.rotation.y += d.wy * stepDt;
          d.mesh.rotation.z += d.wz * stepDt;
          const floorY = padY + 0.20;
          if (d.mesh.position.y <= floorY) {
            d.mesh.position.y = floorY;
            if (Math.abs(d.vy) > 1.8) {
              d.vy = -d.vy * 0.26;
              d.vx *= 0.55;
              d.vz *= 0.55;
            } else {
              d.settled = true;
            }
          }
        }
        damageVfx.update(stepDt, wallT, windXZ);
      }
    },
    dispose() {
      damageVfx.dispose();
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}

// ============================================================================
// Moored Instrumented Destructible Naval Target Barge / Vessel
// ============================================================================
export function createNavalTargetVessel(opts = {}) {
  const maps = getIndustrialPbrMaps();
  const group = new THREE.Group();
  group.name = 'naval_target_barge';

  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  const intactHullHex = 0x3b444e;
  const intactDeckHex = 0xd4d8dc;

  const hullMat = track(new THREE.MeshStandardMaterial({
    color: intactHullHex,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.56,
    metalness: 0.68,
    envMapIntensity: 1.05,
  }));

  const bootTopMat = track(new THREE.MeshStandardMaterial({
    color: 0x6b2622,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    roughness: 0.42,
    metalness: 0.28,
    envMapIntensity: 0.75,
  }));

  const deckMat = track(new THREE.MeshStandardMaterial({
    color: intactDeckHex,
    map: maps.targetDeckAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.80,
    metalness: 0.16,
    envMapIntensity: 0.65,
  }));

  const towerOrangeMat = track(new THREE.MeshStandardMaterial({
    color: 0xc95224,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    roughness: 0.48,
    metalness: 0.42,
    envMapIntensity: 0.95,
  }));

  const reflectorMat = track(new THREE.MeshStandardMaterial({
    color: 0xd4dce2,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    roughness: 0.22,
    metalness: 0.92,
    envMapIntensity: 1.65,
  }));

  const markerBeaconMat = track(new THREE.MeshStandardMaterial({
    color: 0xffa62b,
    emissive: 0xff7e14,
    emissiveIntensity: 2.0,
    roughness: 0.18,
    metalness: 0.10,
    envMapIntensity: 1.1,
  }));

  const scorchedSteelMat = track(new THREE.MeshStandardMaterial({
    color: 0x262a2e,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    roughness: 0.74,
    metalness: 0.48,
    envMapIntensity: 0.75,
  }));

  const hullGroup = new THREE.Group();
  group.add(hullGroup);

  // Lower red anti-fouling boot-top + upper dark steel chamfered barge hull (64m x 22m)
  const lowerHull = new THREE.Mesh(track(createChamferedBoxGeometry(22.4, 3.6, 62.0, 0.35)), bootTopMat);
  lowerHull.position.y = -0.3;
  const upperHull = new THREE.Mesh(track(createChamferedBoxGeometry(23.0, 4.2, 64.0, 0.35)), hullMat);
  upperHull.position.y = 3.2;
  const deckPad = new THREE.Mesh(track(createChamferedBoxGeometry(21.4, 0.45, 56.0, 0.08)), deckMat);
  deckPad.position.y = 5.45;
  hullGroup.add(lowerHull, upperHull, deckPad);

  // Raised bow & stern armored instrumentation bulkheads
  const bowWall = new THREE.Mesh(track(createChamferedBoxGeometry(21.6, 2.2, 4.2, 0.18)), hullMat);
  bowWall.position.set(0, 6.4, 29.0);
  const sternWall = new THREE.Mesh(track(createChamferedBoxGeometry(21.6, 2.2, 4.2, 0.18)), hullMat);
  sternWall.position.set(0, 6.4, -29.0);
  hullGroup.add(bowWall, sternWall);

  // 4 Corner Radar-Reflector Truss Towers (individually grouped so impact can snap/blast/bend them!)
  const pylonGeo = track(createChamferedBoxGeometry(1.15, 7.6, 1.15, 0.10));
  const octGeo = track(new THREE.OctahedronGeometry(1.55, 0));
  const beaconGeo = track(new THREE.SphereGeometry(0.28, 12, 10));
  const towers = [];

  for (const sx of [-8.8, 8.8]) {
    for (const sz of [-25.2, 25.2]) {
      const tGroup = new THREE.Group();
      tGroup.position.set(sx, 5.65, sz);
      const pylon = new THREE.Mesh(pylonGeo, towerOrangeMat);
      pylon.position.set(0, 3.55, 0);
      const reflector = new THREE.Mesh(octGeo, reflectorMat);
      reflector.position.set(0, 8.15, 0);
      const bcn = new THREE.Mesh(beaconGeo, markerBeaconMat);
      bcn.position.set(0, 10.0, 0);
      tGroup.add(pylon, reflector, bcn);
      hullGroup.add(tGroup);
      towers.push({ group: tGroup, baseX: sx, baseY: 5.65, baseZ: sz });
    }
  }

  // Deck Target Instrumentation Containers & Radar Target Panels (detach/buckle on missile strike!)
  const containerGeo = track(createChamferedBoxGeometry(5.6, 2.7, 8.4, 0.16));
  const panelGeo = track(createChamferedBoxGeometry(0.32, 3.2, 5.4, 0.05));
  const deckStructures = [];
  const containerSpecs = [
    { x: -4.2, y: 7.02, z: 16.5, mat: towerOrangeMat },
    { x: 4.5,  y: 7.02, z: -16.8, mat: hullMat },
  ];
  for (const cs of containerSpecs) {
    const cMesh = new THREE.Mesh(containerGeo, cs.mat);
    cMesh.position.set(cs.x, cs.y, cs.z);
    hullGroup.add(cMesh);
    deckStructures.push({ mesh: cMesh, baseX: cs.x, baseY: cs.y, baseZ: cs.z, baseRotY: 0, kind: 'container' });
  }
  const panelSpecs = [
    { x: -9.6, y: 7.35, z: 9.2,  rotY: 0.08 },
    { x: 9.6,  y: 7.35, z: 9.2,  rotY: -0.08 },
    { x: -9.6, y: 7.35, z: -9.2, rotY: -0.08 },
    { x: 9.6,  y: 7.35, z: -9.2, rotY: 0.08 },
  ];
  for (const ps of panelSpecs) {
    const pMesh = new THREE.Mesh(panelGeo, reflectorMat);
    pMesh.position.set(ps.x, ps.y, ps.z);
    pMesh.rotation.y = ps.rotY;
    hullGroup.add(pMesh);
    deckStructures.push({ mesh: pMesh, baseX: ps.x, baseY: ps.y, baseZ: ps.z, baseRotY: ps.rotY, kind: 'panel' });
  }

  // Mooring bollards along deck rails
  const bollardGeo = track(new THREE.CylinderGeometry(0.32, 0.36, 1.1, 10));
  for (const sx of [-10.4, 10.4]) {
    for (const sz of [-16, 0, 16]) {
      const bol = new THREE.Mesh(bollardGeo, hullMat);
      bol.position.set(sx, 5.8, sz);
      hullGroup.add(bol);
    }
  }

  // Pre-Allocated Deck Fire + Rising Dark Oil-Smoke Column + Charcoal Blast Scorch (inside hullGroup!)
  const damageVfx = createBattleDamageVfxRig({
    name: 'target_barge_damage',
    scorchW: 21.2,
    scorchD: 55.4,
    scorchY: 5.73,
    fireCount: 22,
    smokeCount: 48,
    maxSmokeHeight: 88.0,
    baseSmokeRadius: 4.4,
    fireScale: 1.15,
    lightDist: 175.0,
    lightGain: 290.0,
  });
  hullGroup.add(damageVfx.group);

  // Pre-Allocated Ballistic Debris Pool (18 tumbling radar reflectors, struts & deck panels — ZERO runtime alloc!)
  const debrisCount = 18;
  const debrisGeos = [
    octGeo,
    track(createChamferedBoxGeometry(0.72, 3.8, 0.72, 0.06)),
    track(createChamferedBoxGeometry(0.28, 2.4, 3.4, 0.04)),
    track(createChamferedBoxGeometry(1.85, 0.42, 2.35, 0.06)),
  ];
  const debrisMats = [reflectorMat, towerOrangeMat, scorchedSteelMat, hullMat];
  const debrisPool = [];
  for (let i = 0; i < debrisCount; ++i) {
    const m = new THREE.Mesh(debrisGeos[i % debrisGeos.length], debrisMats[i % debrisMats.length]);
    m.visible = false;
    group.add(m);
    debrisPool.push({
      mesh: m,
      active: false,
      vx: 0, vy: 0, vz: 0,
      wx: 0, wy: 0, wz: 0,
    });
  }

  // Spring-Damped Flooding, List/Roll, Pitch & Buoyancy Dynamics State
  let damaged = false;
  let damageLevel = 0.0;
  let targetDraft = 0.0;
  let draftVal = 0.0;
  let draftVel = 0.0;
  let targetList = 0.0;
  let listVal = 0.0;
  let listVel = 0.0;
  let targetTrim = 0.0;
  let trimVal = 0.0;
  let trimVel = 0.0;
  let lightingMood = 'day';

  const obb = {
    name: 'naval_target_barge',
    center: { x: opts.x || 0, y: 5.5, z: opts.z || 3500 },
    halfExtents: { x: 11.6, y: 6.2, z: 32.0 },
    yaw: opts.yaw || 0,
    kind: 2,
    restitution: 0.45,
  };
  group.position.set(obb.center.x, 0, obb.center.z);
  group.rotation.y = obb.yaw;

  const setLightingMood = (mood) => {
    lightingMood = normalizeMoodKey(mood);
    const isDusk = lightingMood === 'dusk';
    const isNight = lightingMood === 'night';
    markerBeaconMat.emissiveIntensity = isNight ? 5.6 : isDusk ? 3.4 : 2.0;
    damageVfx.setMood(isDusk ? 1.0 : 0.0, isNight ? 1.0 : 0.0);
  };
  setLightingMood('day');

  const applyImpactDamage = (hitPos = null, yieldScale = 1.0, seed = 1) => {
    const yScale = clamp(Number.isFinite(yieldScale) ? yieldScale : 1.0, 0.35, 3.0);
    const s = ((seed | 0) * 2654435761) >>> 0;
    damaged = true;
    damageLevel = clamp(damageLevel + 0.68 * Math.sqrt(yScale), 0.58, 1.0);

    // Transform hitPos into barge local XZ coordinates
    let localX = (hash01(s, 5) - 0.5) * 10.0;
    let localZ = (hash01(s, 9) - 0.5) * 24.0;
    if (hitPos && Number.isFinite(hitPos.x) && Number.isFinite(hitPos.z)) {
      const dx = hitPos.x - group.position.x;
      const dz = hitPos.z - group.position.z;
      const cy = Math.cos(-group.rotation.y);
      const sy = Math.sin(-group.rotation.y);
      const rx = dx * cy - dz * sy;
      const rz = dx * sy + dz * cy;
      if (Math.hypot(rx, rz) < 120.0) {
        localX = clamp(rx, -9.5, 9.5);
        localZ = clamp(rz, -24.0, 24.0);
      }
    }

    // Physical flood list (14-24 deg), trim/pitch (4.5-9.5 deg), and partial sink draft (-1.4..-2.2 m)
    const listSign = Math.abs(localX) > 1.2 ? -Math.sign(localX) : (hash01(s, 13) > 0.5 ? 1 : -1);
    const trimSign = Math.abs(localZ) > 3.0 ? Math.sign(localZ) : (hash01(s, 17) > 0.5 ? 1 : -1);
    const listDeg = clamp(14.5 + 9.0 * clamp((damageLevel - 0.45) * 1.45 + 0.28 * hash01(s, 23), 0, 1), 14.2, 23.8);
    const trimDeg = clamp(4.6 + 4.8 * clamp(damageLevel * 0.85 + 0.25 * hash01(s, 29), 0, 1), 4.2, 9.6);
    targetList = listSign * (listDeg * Math.PI) / 180;
    targetTrim = trimSign * (trimDeg * Math.PI) / 180;
    targetDraft = -clamp(1.42 + 0.76 * damageLevel, 1.4, 2.2);

    // Immediate hydrodynamic impulse recoil into spring-damped buoyancy rig
    draftVel -= 2.65 * clamp(Math.sqrt(yScale), 0.7, 1.6);
    listVel += listSign * 0.78 * clamp(Math.sqrt(yScale), 0.7, 1.5);
    trimVel += trimSign * 0.34 * clamp(Math.sqrt(yScale), 0.7, 1.5);

    // Scorch deck charcoal & darken upper steel plating
    const charMix = clamp(damageLevel * 0.82, 0.35, 0.85);
    deckMat.color.setRGB(
      0.83 * (1 - charMix) + 0.16 * charMix,
      0.85 * (1 - charMix) + 0.17 * charMix,
      0.86 * (1 - charMix) + 0.19 * charMix
    );
    hullMat.color.setRGB(
      0.23 * (1 - charMix * 0.45) + 0.09 * charMix * 0.45,
      0.27 * (1 - charMix * 0.45) + 0.10 * charMix * 0.45,
      0.31 * (1 - charMix * 0.45) + 0.11 * charMix * 0.45
    );

    // Shear/blast off nearest corner radar reflector towers & bend survivors
    for (let i = 0; i < towers.length; ++i) {
      const tw = towers[i];
      const dist = Math.hypot(tw.baseX - localX, tw.baseZ - localZ);
      const destroyThresh = 28.0 + 18.0 * clamp(yScale, 0.6, 2.0);
      if (dist < destroyThresh || i < 2) {
        tw.group.visible = false;
      } else {
        tw.group.visible = true;
        tw.group.rotation.z = listSign * (0.32 + 0.25 * hash01(s, 41 + i));
        tw.group.rotation.x = trimSign * (0.20 + 0.22 * hash01(s, 53 + i));
      }
    }

    // Blast off deck target panels & buckle instrumentation containers
    for (let i = 0; i < deckStructures.length; ++i) {
      const ds = deckStructures[i];
      const dist = Math.hypot(ds.baseX - localX, ds.baseZ - localZ);
      if (ds.kind === 'panel' && (dist < 32.0 || damageLevel > 0.72)) {
        ds.mesh.visible = false;
      } else {
        ds.mesh.visible = true;
        ds.mesh.rotation.z = (hash01(s, 71 + i) - 0.5) * 0.42;
        ds.mesh.rotation.x = (hash01(s, 83 + i) - 0.5) * 0.28;
        ds.mesh.rotation.y = ds.baseRotY + (hash01(s, 97 + i) - 0.5) * 0.45;
      }
    }

    // Launch all 18 pre-allocated tumbling ballistic debris pieces outward/upward
    for (let i = 0; i < debrisCount; ++i) {
      const d = debrisPool[i];
      const ang = (Math.PI * 2 * i) / debrisCount + (hash01(s, i * 13 + 3) - 0.5) * 0.45;
      const radialSpd = (7.5 + 19.5 * hash01(s, i * 13 + 7)) * clamp(Math.sqrt(yScale), 0.75, 1.55);
      const launchY = (14.0 + 21.0 * hash01(s, i * 13 + 11)) * clamp(Math.sqrt(yScale), 0.75, 1.55);
      d.active = true;
      d.mesh.visible = true;
      d.mesh.position.set(
        localX + Math.cos(ang) * (2.5 + 5.5 * hash01(s, i * 13 + 17)),
        6.8 + 4.2 * hash01(s, i * 13 + 19),
        localZ + Math.sin(ang) * (3.0 + 7.5 * hash01(s, i * 13 + 23))
      );
      d.mesh.rotation.set(hash01(s, i * 13 + 29) * 3.14, hash01(s, i * 13 + 31) * 3.14, 0);
      d.vx = Math.cos(ang) * radialSpd;
      d.vy = launchY;
      d.vz = Math.sin(ang) * radialSpd;
      d.wx = (hash01(s, i * 13 + 37) - 0.5) * 10.0;
      d.wy = (hash01(s, i * 13 + 41) - 0.5) * 10.0;
      d.wz = (hash01(s, i * 13 + 43) - 0.5) * 10.0;
    }

    // Ignite charcoal deck scorch + flickering orange-amber deck fires + rising dark oil-smoke column
    damageVfx.ignite(localX, localZ, clamp(damageLevel * 1.15, 0.7, 1.35), s + 31, 6.4, 13.5);
  };

  const resetDamage = () => {
    damaged = false;
    damageLevel = 0.0;
    targetDraft = 0.0;
    draftVal = 0.0;
    draftVel = 0.0;
    targetList = 0.0;
    listVal = 0.0;
    listVel = 0.0;
    targetTrim = 0.0;
    trimVal = 0.0;
    trimVel = 0.0;
    deckMat.color.setHex(intactDeckHex);
    hullMat.color.setHex(intactHullHex);
    for (let i = 0; i < towers.length; ++i) {
      const tw = towers[i];
      tw.group.visible = true;
      tw.group.position.set(tw.baseX, tw.baseY, tw.baseZ);
      tw.group.rotation.set(0, 0, 0);
    }
    for (let i = 0; i < deckStructures.length; ++i) {
      const ds = deckStructures[i];
      ds.mesh.visible = true;
      ds.mesh.position.set(ds.baseX, ds.baseY, ds.baseZ);
      ds.mesh.rotation.set(0, ds.baseRotY, 0);
    }
    for (let i = 0; i < debrisCount; ++i) {
      debrisPool[i].active = false;
      debrisPool[i].mesh.visible = false;
    }
    damageVfx.reset();
    hullGroup.position.y = 0;
    hullGroup.rotation.set(0, 0, 0);
  };

  return {
    group,
    obb,
    applyImpactDamage,
    resetDamage,
    setLightingMood,
    getDamageState() {
      let activeDebris = 0;
      for (let i = 0; i < debrisCount; ++i) {
        if (debrisPool[i].active) activeDebris++;
      }
      return {
        damaged,
        damageLevel,
        draftOffset: draftVal,
        listDeg: (Math.abs(listVal) * 180) / Math.PI,
        pitchDeg: (Math.abs(trimVal) * 180) / Math.PI,
        fireIntensity: damageVfx.getIntensity(),
        activeDebris,
        lightingMood,
      };
    },
    setPosition(x, y, z, yaw = 0) {
      group.position.set(x, y, z);
      group.rotation.y = yaw;
      obb.center.x = x;
      obb.center.y = y + 5.5;
      obb.center.z = z;
      obb.yaw = yaw;
    },
    update(dt, wallTime, windXZ = null) {
      const stepDt = Number.isFinite(dt) ? clamp(dt, 0.0, 0.1) : 0.0;
      const t = Number.isFinite(wallTime) ? wallTime : 0.0;

      // Spring-damped buoyancy & flooded hull list dynamics
      if (damaged || Math.abs(draftVal) > 1e-4 || Math.abs(listVal) > 1e-4 || Math.abs(trimVal) > 1e-4) {
        const kDraft = 2.8;
        const cDraft = 1.25;
        const kRot = 2.4;
        const cRot = 1.12;
        draftVel += ((targetDraft - draftVal) * kDraft - draftVel * cDraft) * stepDt;
        listVel += ((targetList - listVal) * kRot - listVel * cRot) * stepDt;
        trimVel += ((targetTrim - trimVal) * kRot - trimVel * cRot) * stepDt;
        draftVal += draftVel * stepDt;
        listVal += listVel * stepDt;
        trimVal += trimVel * stepDt;
      }

      // water buoy wave motion layered cleanly atop spring-damped battle-damage list/sink
      const swellScale = damaged ? 0.65 : 1.0;
      const heave = Math.sin(t * 0.88 + 0.6) * 0.42 * swellScale;
      const waveList = Math.sin(t * 0.68 + 1.4) * 0.018 * swellScale;
      const waveTrim = Math.cos(t * 0.54) * 0.010 * swellScale;
      hullGroup.position.y = draftVal + heave;
      hullGroup.rotation.z = listVal + waveList;
      hullGroup.rotation.x = trimVal + waveTrim;

      // Step tumbling ballistic debris chunks until they splash beneath waves
      for (let i = 0; i < debrisCount; ++i) {
        const d = debrisPool[i];
        if (!d.active) continue;
        d.vy -= 9.81 * stepDt;
        d.mesh.position.x += d.vx * stepDt;
        d.mesh.position.y += d.vy * stepDt;
        d.mesh.position.z += d.vz * stepDt;
        d.mesh.rotation.x += d.wx * stepDt;
        d.mesh.rotation.y += d.wy * stepDt;
        d.mesh.rotation.z += d.wz * stepDt;
        if (d.mesh.position.y < -3.2) {
          d.active = false;
          d.mesh.visible = false;
        }
      }

      if (damaged) {
        damageVfx.update(stepDt, t, windXZ);
      }
    },
    dispose() {
      damageVfx.dispose();
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}

// Convenient spec alias so callers can import either createNavalTargetVessel or createTargetVessel
export const createTargetVessel = createNavalTargetVessel;

// ============================================================================
// Admiral Gorshkov Project 22350 GLB Calibration + Weathered Naval PBR + Bridge/Nav Lights
// ============================================================================
function buildUKSKSockets(deckY = 8.4) {
  // Exact 2x4 UKSK VLS cell matrix matching ap-build-physics salvoLaunchOffset()
  const cols = [-1.35, 1.35];
  const rows = [-3.2, -1.1, 1.1, 3.2];
  const sockets = [];
  for (let r = 0; r < rows.length; ++r) {
    for (let c = 0; c < cols.length; ++c) {
      sockets.push({
        pos: new THREE.Vector3(cols[c], deckY, rows[r]),
        dir: new THREE.Vector3(0, 1, 0),
        deckY,
      });
    }
  }
  return sockets;
}

function buildFrigateAttachments(deckY = 8.4, opts = {}) {
  const isFallback = opts.isFallback === true;
  const maps = getIndustrialPbrMaps();
  const group = new THREE.Group();
  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  // Recessed machined 2x4 UKSK VLS hatch collars at y = deckY
  const hatchMat = track(new THREE.MeshStandardMaterial({
    color: 0x242c34,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    roughness: 0.48,
    metalness: 0.68,
    envMapIntensity: 0.95,
  }));
  const vlsSockets = buildUKSKSockets(deckY);
  const hatchGeo = track(createChamferedBoxGeometry(1.12, 0.16, 1.12, 0.04));
  for (const s of vlsSockets) {
    const h = new THREE.Mesh(hatchGeo, hatchMat);
    h.position.set(s.pos.x, deckY + 0.04, s.pos.z);
    group.add(h);
  }

  // Warm-amber illuminated bridge windows + dark steel mullion framing (snapped cleanly to Gorshkov bridge!)
  const bridgeWindowMat = track(new THREE.MeshStandardMaterial({
    color: 0x16110c,
    emissive: 0xff8e28,
    emissiveIntensity: 0.45,
    roughness: 0.14,
    metalness: 0.72,
    envMapIntensity: 1.35,
  }));
  const mullionMat = track(new THREE.MeshStandardMaterial({
    color: 0x181f26,
    roughness: 0.54,
    metalness: 0.58,
    envMapIntensity: 0.80,
  }));

  const fwdPaneGeo = track(createChamferedBoxGeometry(0.96, 0.54, 0.10, 0.015));
  const fwdMullionGeo = track(createChamferedBoxGeometry(0.24, 0.78, 0.16, 0.02));
  const sidePaneGeo = track(createChamferedBoxGeometry(0.10, 0.56, 1.28, 0.015));
  const frameBarGeo = track(createChamferedBoxGeometry(10.6, 0.16, 0.18, 0.02));

  if (!isFallback) {
    // Exact measured GLB pilot-house windscreen: y=14.32, z=-11.55, x=[-5.3..+5.3], canted outward ~10 deg
    const bridgeBand = new THREE.Group();
    bridgeBand.position.set(0, 14.32, -11.52);
    bridgeBand.rotation.x = 0.17;
    const topMullion = new THREE.Mesh(frameBarGeo, mullionMat);
    topMullion.position.set(0, 0.36, 0.02);
    const botMullion = new THREE.Mesh(frameBarGeo, mullionMat);
    botMullion.position.set(0, -0.36, 0.02);
    bridgeBand.add(topMullion, botMullion);
    for (let i = -3; i <= 3; ++i) {
      const pane = new THREE.Mesh(fwdPaneGeo, bridgeWindowMat);
      pane.position.set(i * 1.46, 0, 0.01);
      bridgeBand.add(pane);
    }
    for (let i = -3; i <= 2; ++i) {
      const vPost = new THREE.Mesh(fwdMullionGeo, mullionMat);
      vPost.position.set((i + 0.5) * 1.46, 0, 0.03);
      bridgeBand.add(vPost);
    }
    group.add(bridgeBand);

    // Angled port & starboard bridge-wing wrap windows + side pilot-house windows
    for (const side of [-1, 1]) {
      const wingPane = new THREE.Mesh(fwdPaneGeo, bridgeWindowMat);
      wingPane.position.set(side * 6.08, 14.32, -12.02);
      wingPane.rotation.y = side * 0.44;
      wingPane.rotation.x = 0.17;
      group.add(wingPane);

      for (const sz of [-13.6, -15.4, -17.2]) {
        const sPane = new THREE.Mesh(sidePaneGeo, bridgeWindowMat);
        sPane.position.set(side * 7.06, 14.32, sz);
        group.add(sPane);
      }
      // Subtle lower combat ops deck porthole slits
      const opsPane = new THREE.Mesh(track(createChamferedBoxGeometry(0.10, 0.38, 1.15, 0.015)), bridgeWindowMat);
      opsPane.position.set(side * 6.85, 11.75, -14.8);
      group.add(opsPane);
    }
  } else {
    // Fallback frigate bridge windscreen snapped onto fallback bridge block (z = -18.0, y = 17.5)
    for (let i = -2; i <= 2; ++i) {
      const pane = new THREE.Mesh(fwdPaneGeo, bridgeWindowMat);
      pane.position.set(i * 1.85, 17.6, -17.92);
      group.add(pane);
    }
    for (const side of [-1, 1]) {
      const sPane = new THREE.Mesh(sidePaneGeo, bridgeWindowMat);
      sPane.position.set(side * 6.14, 17.6, -21.5);
      group.add(sPane);
    }
  }

  // Realistic glossy marine navigation & mast strobe lights (COLREGs exact: bow=+Z, +X=Port Red, -X=Starboard Green!)
  const navMats = [];
  const strobeMats = [];
  const makeNavLight = (colorHex, emissiveHex, pos, r = 0.24, isStrobe = false) => {
    const mat = track(new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: emissiveHex,
      emissiveIntensity: 2.4,
      roughness: 0.14,
      metalness: 0.1,
      envMapIntensity: 1.2,
    }));
    const mesh = new THREE.Mesh(track(new THREE.SphereGeometry(r, 10, 8)), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    group.add(mesh);
    if (isStrobe) strobeMats.push(mat);
    else navMats.push(mat);
    return mesh;
  };

  if (!isFallback) {
    makeNavLight(0xff3828, 0xff2210, [7.18, 15.26, -12.35], 0.24, false);  // Port red (+X = left facing +Z bow)
    makeNavLight(0x28ff78, 0x10e860, [-7.18, 15.26, -12.35], 0.24, false); // Starboard green (-X = right facing +Z bow)
    makeNavLight(0xfff4d8, 0xffe8b0, [0.05, 25.85, -17.35], 0.22, false);  // Forward yardarm masthead white
    makeNavLight(0xfff8e6, 0xfff0c8, [0.05, 35.48, -22.02], 0.24, false);  // Top masthead white
    makeNavLight(0xfff8e6, 0xff4028, [0.05, 36.12, -22.04], 0.26, true);   // Mast peak aviation strobe
    makeNavLight(0xff3b28, 0xff2412, [0.0, 20.48, -35.06], 0.22, true);    // Aft mast red aviation strobe
    makeNavLight(0xfff0cc, 0xffe29c, [0.0, 8.22, -87.45], 0.22, false);    // Stern white nav
  } else {
    makeNavLight(0xff3828, 0xff2210, [6.25, 19.6, -21.0], 0.24, false);
    makeNavLight(0x28ff78, 0x10e860, [-6.25, 19.6, -21.0], 0.24, false);
    makeNavLight(0xfff4d8, 0xffe8b0, [0.0, 34.15, -30.0], 0.26, true);
    makeNavLight(0xfff0cc, 0xffe29c, [0.0, 8.45, -76.5], 0.22, false);
  }

  // Warm interior bridge light + aft flight-deck amber work wash (scales dramatically in Dusk/Night!)
  const bridgeLight = new THREE.PointLight(0xffbe72, 16, 44, 1.7);
  bridgeLight.position.set(0, isFallback ? 18.2 : 15.6, isFallback ? -16.8 : -10.4);
  group.add(bridgeLight);

  const aftDeckLight = new THREE.PointLight(0xffb45c, 0, 46, 1.75);
  aftDeckLight.position.set(0, 12.2, -62.0);
  group.add(aftDeckLight);

  // Dynamic VLS launch flash light on foredeck (0 idle, bursts warm orange-white on cell fire)
  const vlsFlashLight = new THREE.PointLight(0xffa852, 0, 160, 1.45);
  vlsFlashLight.position.set(0, deckY + 2.6, 0);
  group.add(vlsFlashLight);

  let lightingMood = 'day';
  let navBaseGain = 2.4;
  let strobePeakGain = 3.2;

  const setMood = (mood) => {
    lightingMood = normalizeMoodKey(mood);
    const isDusk = lightingMood === 'dusk';
    const isNight = lightingMood === 'night';
    bridgeWindowMat.emissiveIntensity = isNight ? 2.45 : isDusk ? 1.45 : 0.45;
    navBaseGain = isNight ? 5.6 : isDusk ? 3.8 : 2.2;
    strobePeakGain = isNight ? 8.8 : isDusk ? 5.2 : 3.0;
    for (let i = 0; i < navMats.length; ++i) {
      navMats[i].emissiveIntensity = navBaseGain;
    }
    bridgeLight.intensity = isNight ? 72 : isDusk ? 38 : 12;
    aftDeckLight.intensity = isNight ? 52 : isDusk ? 18 : 0;
  };
  setMood('day');

  const updateStrobes = (wallTime) => {
    const t = Number.isFinite(wallTime) ? wallTime : 0.0;
    // Authentic maritime double-pulse masthead aviation strobe
    const ph = (t * 0.85) % 1.0;
    const pulse = (ph < 0.08 || (ph > 0.16 && ph < 0.24)) ? 1.0 : 0.14;
    const val = strobePeakGain * pulse;
    for (let i = 0; i < strobeMats.length; ++i) {
      strobeMats[i].emissiveIntensity = val;
    }
  };

  return {
    group,
    vlsSockets,
    vlsFlashLight,
    disposables,
    setMood,
    updateStrobes,
    getMood() {
      return lightingMood;
    },
  };
}

export function enhanceFrigateGLB(gltfScene) {
  const deckY = 8.4;
  const group = new THREE.Group();
  group.name = 'gorshkov_frigate';

  // Project 22350 Admiral Gorshkov: 135 m * 0.92 = 124.2 m; shifts UKSK VLS (0, 9.16, +28) -> (0, 8.4, 0)
  const shipScale = 0.92;
  gltfScene.scale.setScalar(shipScale);
  gltfScene.position.set(0, 0, -28.0 * shipScale);

  gltfScene.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      mat.depthWrite = true;
      if ('envMapIntensity' in mat) mat.envMapIntensity = 1.04;
      if ('roughness' in mat && typeof mat.roughness === 'number') {
        mat.roughness = 0.56;
      }
      if ('metalness' in mat && typeof mat.metalness === 'number') {
        mat.metalness = 0.36;
      }
      // Deepen pale GLB grey to weathered North-Atlantic dark naval haze-grey steel (matching DDG-51 realism!)
      if (mat.color) mat.color.setRGB(0.45, 0.50, 0.56);

      // World/ship-space weathered naval steel PBR shader pass (non-skid dark flight/foredeck, hull plates, waterline)
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nvarying vec3 vShipLocalPos;\nvarying vec3 vShipLocalN;`)
          .replace('#include <begin_vertex>', `
            #include <begin_vertex>
            vShipLocalPos = position * 0.92 + vec3(0.0, 0.0, -25.76);
            vShipLocalN = normalize(normal);
          `);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `
            #include <common>
            varying vec3 vShipLocalPos;
            varying vec3 vShipLocalN;

            float shipHash(vec2 p) {
              vec2 q = fract(p * vec2(123.34, 456.21));
              q += dot(q, q + 45.32);
              return fract(q.x * q.y);
            }
            float shipNoise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(shipHash(i), shipHash(i + vec2(1.0, 0.0)), u.x),
                mix(shipHash(i + vec2(0.0, 1.0)), shipHash(i + vec2(1.0, 1.0)), u.x),
                u.y
              );
            }
          `)
          .replace('#include <color_fragment>', `
            #include <color_fragment>
            vec3 sp = vShipLocalPos;
            vec3 sn = normalize(vShipLocalN);
            float deckMask = smoothstep(0.76, 0.94, sn.y)
                           * smoothstep(3.8, 6.2, sp.y)
                           * (1.0 - smoothstep(13.6, 16.4, sp.y));
            float plateN = shipNoise(vec2(sp.z * 0.28, sp.y * 0.42));
            float fineN  = shipNoise(vec2(sp.z * 1.15 + sp.x * 0.65, sp.y * 1.65));
            float streak = shipNoise(vec2(sp.z * 1.45, sp.y * 0.16));
            float grime  = smoothstep(0.56, 0.86, streak) * (1.0 - deckMask) * 0.22;
            float panelVar = 0.88 + plateN * 0.16 + (fineN - 0.5) * 0.07;
            // Richer weathered naval haze-grey steel + subtle rust/salt runoff streaks
            diffuseColor.rgb *= panelVar;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.74, 0.68, 0.62), grime);
            // Dark charcoal non-skid foredeck & aft flight deck coating
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.45, 0.48, 0.53), deckMask);
            // Dark wet waterline anti-fouling boot-top below y = 2.0 m
            float wetHull = 1.0 - smoothstep(0.35, 2.35, sp.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.58, 0.34, 0.30), wetHull * 0.62);
          `)
          .replace('#include <roughnessmap_fragment>', `
            #include <roughnessmap_fragment>
            float rDeck = smoothstep(0.76, 0.94, normalize(vShipLocalN).y)
                        * smoothstep(3.8, 6.2, vShipLocalPos.y)
                        * (1.0 - smoothstep(13.6, 16.4, vShipLocalPos.y));
            float rVar = shipNoise(vec2(vShipLocalPos.z * 0.55, vShipLocalPos.y * 0.75));
            float rWet = 1.0 - smoothstep(0.35, 2.35, vShipLocalPos.y);
            roughnessFactor = clamp(roughnessFactor + (rVar - 0.5) * 0.26, 0.34, 0.74);
            roughnessFactor = mix(roughnessFactor, 0.88, rDeck);
            roughnessFactor = mix(roughnessFactor, 0.24, rWet * 0.80);
          `)
          .replace('#include <metalnessmap_fragment>', `
            #include <metalnessmap_fragment>
            float mDeck = smoothstep(0.76, 0.94, normalize(vShipLocalN).y)
                        * smoothstep(3.8, 6.2, vShipLocalPos.y)
                        * (1.0 - smoothstep(13.6, 16.4, vShipLocalPos.y));
            float mVar = shipNoise(vec2(vShipLocalPos.z * 0.42 + 7.1, vShipLocalPos.y * 0.62));
            metalnessFactor = clamp(metalnessFactor + (mVar - 0.5) * 0.22, 0.22, 0.58);
            metalnessFactor = mix(metalnessFactor, 0.12, mDeck);
          `);
      };
      mat.needsUpdate = true;
    }
  });
  group.add(gltfScene);

  const att = buildFrigateAttachments(deckY, { isFallback: false });
  group.add(att.group);

  let flashEnergy = 0;

  const hullObb = {
    name: 'gorshkov_hull',
    center: { x: 0, y: 4.8, z: -25.76 },
    halfExtents: { x: 8.4, y: 5.2, z: 62.1 },
    yaw: 0.0,
    kind: 2,
    restitution: 0.45,
    deckY,
  };
  const superObb = {
    name: 'gorshkov_superstructure',
    center: { x: 0, y: 15.8, z: -36.0 },
    halfExtents: { x: 6.2, y: 7.4, z: 22.0 },
    yaw: 0.0,
    kind: 2,
    restitution: 0.45,
    deckY,
  };

  return {
    group,
    vlsSockets: att.vlsSockets,
    deckY,
    obb: hullObb,
    obbs: [hullObb, superObb],
    setLightingMood(mood) {
      att.setMood(mood);
    },
    triggerVlsFlash(cellIdx = 0) {
      const sock = att.vlsSockets[cellIdx % att.vlsSockets.length];
      if (sock) {
        att.vlsFlashLight.position.set(sock.pos.x, deckY + 2.8, sock.pos.z);
      }
      flashEnergy = 1.0;
    },
    update(dt, t) {
      att.updateStrobes(t);
      if (flashEnergy > 0.001) {
        flashEnergy = Math.max(0, flashEnergy - dt * 3.4);
        att.vlsFlashLight.intensity = flashEnergy * flashEnergy * 1150;
      } else {
        att.vlsFlashLight.intensity = 0;
      }
    },
    dispose() {
      for (const d of att.disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}

/**
 * Chamfered procedural frigate fallback when offline file:// GLB cannot load.
 */
export function createFallbackFrigate() {
  const maps = getIndustrialPbrMaps();
  const deckY = 8.4;
  const group = new THREE.Group();
  group.name = 'gorshkov_fallback';
  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  const navalMat = track(new THREE.MeshStandardMaterial({
    color: 0x3b4856,
    map: maps.steelAlbedo,
    roughnessMap: maps.steelRough,
    normalMap: maps.steelNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.54,
    metalness: 0.44,
    envMapIntensity: 1.02,
  }));

  const nonSkidDeckMat = track(new THREE.MeshStandardMaterial({
    color: 0x242c34,
    map: maps.steelAlbedo,
    roughnessMap: maps.concreteRough,
    normalMap: maps.steelNormal,
    roughness: 0.86,
    metalness: 0.14,
    envMapIntensity: 0.65,
  }));

  const bootMat = track(new THREE.MeshStandardMaterial({
    color: 0x5c2320,
    roughnessMap: maps.steelRough,
    roughness: 0.36,
    metalness: 0.22,
    envMapIntensity: 0.72,
  }));

  const boot = new THREE.Mesh(track(createChamferedBoxGeometry(16.6, 2.2, 102.4, 0.25)), bootMat);
  boot.position.set(0, -0.5, -26.0);
  const hull = new THREE.Mesh(track(createChamferedBoxGeometry(16.4, 9.6, 102.0, 0.45)), navalMat);
  hull.position.set(0, 3.6, -26.0);
  const deckSlab = new THREE.Mesh(track(createChamferedBoxGeometry(15.2, 0.28, 98.0, 0.06)), nonSkidDeckMat);
  deckSlab.position.set(0, deckY - 0.04, -26.0);
  const bow = new THREE.Mesh(track(new THREE.ConeGeometry(11.6, 26.0, 4)), navalMat);
  bow.rotation.x = Math.PI * 0.5;
  bow.rotation.y = Math.PI * 0.25;
  bow.scale.set(1.0, 0.56, 1.0);
  bow.position.set(0, 4.0, 34.0);
  const bridge = new THREE.Mesh(track(createChamferedBoxGeometry(12.2, 11.4, 28.0, 0.35)), navalMat);
  bridge.position.set(0, 14.0, -32.0);
  const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.85, 2.4, 15.0, 8)), navalMat);
  mast.position.set(0, 26.5, -30.0);
  group.add(boot, hull, deckSlab, bow, bridge, mast);

  const att = buildFrigateAttachments(deckY, { isFallback: true });
  group.add(att.group);

  let flashEnergy = 0;
  const hullObb = {
    name: 'gorshkov_hull',
    center: { x: 0, y: 4.8, z: -25.76 },
    halfExtents: { x: 8.4, y: 5.2, z: 62.1 },
    yaw: 0.0,
    kind: 2,
    restitution: 0.45,
    deckY,
  };
  const superObb = {
    name: 'gorshkov_superstructure',
    center: { x: 0, y: 15.8, z: -36.0 },
    halfExtents: { x: 6.2, y: 7.4, z: 22.0 },
    yaw: 0.0,
    kind: 2,
    restitution: 0.45,
    deckY,
  };

  return {
    group,
    vlsSockets: att.vlsSockets,
    deckY,
    obb: hullObb,
    obbs: [hullObb, superObb],
    setLightingMood(mood) {
      att.setMood(mood);
    },
    triggerVlsFlash(cellIdx = 0) {
      const sock = att.vlsSockets[cellIdx % att.vlsSockets.length];
      if (sock) {
        att.vlsFlashLight.position.set(sock.pos.x, deckY + 2.8, sock.pos.z);
      }
      flashEnergy = 1.0;
    },
    update(dt, t) {
      att.updateStrobes(t);
      if (flashEnergy > 0.001) {
        flashEnergy = Math.max(0, flashEnergy - dt * 3.4);
        att.vlsFlashLight.intensity = flashEnergy * flashEnergy * 1150;
      } else {
        att.vlsFlashLight.intensity = 0;
      }
    },
    dispose() {
      for (const d of [...disposables, ...att.disposables]) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}
