// Shared WebGL2 Linear-HDR Post-Processing, Blue Noise & Cross-Bilateral Volumetric Pipeline
// Zero external CDN dependencies — uses local Three.js r188 + GLSL 300 es.
//
// Exports:
//   - buildBlueNoise64Texture()
//   - createHalfDepthPass(width, height, scale?)
//   - createVolBilateralCompositeMaterial(volTex, sceneDepthTex, halfDepthTex)
//   - createPostBloomPipeline(width, height, opts?)
//   - VOL_BILATERAL_COMPOSITE_FS

import * as THREE from 'three';

const OPTICS_MODE_NAMES = ['optical', 'flir', 'schlieren'];

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeOpticsMode(mode) {
  if (typeof mode === 'number' && Number.isFinite(mode)) {
    const idx = Math.round(mode);
    if (idx === 1) return 1;
    if (idx === 2) return 2;
    return 0;
  }
  if (typeof mode === 'string') {
    const key = mode.trim().toLowerCase();
    if (key === 'flir' || key === 'whot' || key === 'thermal') return 1;
    if (key === 'schlieren' || key === 'knife' || key === 'shadowgraph') return 2;
  }
  return 0;
}

// ============================================================================
// Deterministic PRNG (Zero unseeded Math.random())
// ============================================================================
function createMulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 1. Procedural 64x64 Void-and-Cluster Blue Noise Texture (Ulichney 1993)
// ============================================================================
let cachedBlueNoiseTex = null;

/**
 * Generates a deterministic 64x64 tileable Void-and-Cluster blue-noise DataTexture.
 * Sample in GLSL3 via: texelFetch(uBlueNoiseTex, ivec2(gl_FragCoord.xy) & 63, 0).r
 * @returns {THREE.DataTexture}
 */
export function buildBlueNoise64Texture() {
  if (cachedBlueNoiseTex) return cachedBlueNoiseTex;

  const N = 64;
  const TOTAL = N * N;
  const MASK = N - 1;
  const RADIUS = 4;
  const SIGMA2 = 2.0 * 1.5 * 1.5;

  // Precompute periodic 9x9 Gaussian energy footprint (dx, dy in [-4..4]).
  const kernelDx = [];
  const kernelDy = [];
  const kernelW = [];
  for (let dy = -RADIUS; dy <= RADIUS; dy++) {
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      kernelDx.push(dx);
      kernelDy.push(dy);
      kernelW.push(Math.exp(-(dx * dx + dy * dy) / SIGMA2));
    }
  }
  const KLEN = kernelW.length;

  const pattern = new Uint8Array(TOTAL);
  const energy = new Float32Array(TOTAL);
  const rng = createMulberry32(0x517cc1b7);

  function addEnergy(idx, sign) {
    const x0 = idx & MASK;
    const y0 = idx >>> 6;
    for (let k = 0; k < KLEN; k++) {
      const nx = (x0 + kernelDx[k]) & MASK;
      const ny = (y0 + kernelDy[k]) & MASK;
      energy[(ny << 6) | nx] += sign * kernelW[k];
    }
  }

  function setPixel(idx, val) {
    if (pattern[idx] === val) return;
    pattern[idx] = val;
    addEnergy(idx, val ? 1.0 : -1.0);
  }

  function findTightestCluster(targetBit) {
    let bestIdx = -1;
    let bestVal = -1e30;
    for (let i = 0; i < TOTAL; i++) {
      if (pattern[i] !== targetBit) continue;
      // Tie-break deterministically with tiny golden-ratio hash so clusters stay isotropic.
      const tie = (((i * 2654435761) >>> 0) & 0xffff) * 1e-11;
      const v = energy[i] + tie;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function findLargestVoid(targetBit) {
    let bestIdx = -1;
    let bestVal = 1e30;
    for (let i = 0; i < TOTAL; i++) {
      if (pattern[i] !== targetBit) continue;
      const tie = (((i * 2246822519) >>> 0) & 0xffff) * 1e-11;
      const v = energy[i] + tie;
      if (v < bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  // Initial sparse binary pattern (~10% ones, stratified on 2x2 sub-blocks for fast convergence).
  const initialOnes = 410;
  let placed = 0;
  const stride = 3;
  for (let by = 0; by < N && placed < initialOnes; by += stride) {
    for (let bx = 0; bx < N && placed < initialOnes; bx += stride) {
      const ox = Math.floor(rng() * stride);
      const oy = Math.floor(rng() * stride);
      const idx = (((by + oy) & MASK) << 6) | ((bx + ox) & MASK);
      if (!pattern[idx]) {
        setPixel(idx, 1);
        placed++;
      }
    }
  }
  while (placed < initialOnes) {
    const idx = Math.floor(rng() * TOTAL);
    if (!pattern[idx]) {
      setPixel(idx, 1);
      placed++;
    }
  }

  // Relax initial prototype pattern via Void-and-Cluster swaps.
  for (let iter = 0; iter < 96; iter++) {
    const cIdx = findTightestCluster(1);
    setPixel(cIdx, 0);
    const vIdx = findLargestVoid(0);
    setPixel(vIdx, 1);
    if (vIdx === cIdx) break;
  }

  // Snapshot prototype pattern & energy for Phases 1 and 2.
  const protoPattern = new Uint8Array(pattern);
  const protoEnergy = new Float32Array(energy);
  const ranks = new Uint16Array(TOTAL);

  // Phase 1: remove tightest clusters down to 0, assigning ranks [initialOnes-1 .. 0].
  for (let r = initialOnes - 1; r >= 0; r--) {
    const cIdx = findTightestCluster(1);
    setPixel(cIdx, 0);
    ranks[cIdx] = r;
  }

  // Phase 2: restore prototype, insert into largest voids up to TOTAL / 2.
  pattern.set(protoPattern);
  energy.set(protoEnergy);
  const halfTotal = TOTAL >>> 1;
  for (let r = initialOnes; r < halfTotal; r++) {
    const vIdx = findLargestVoid(0);
    setPixel(vIdx, 1);
    ranks[vIdx] = r;
  }

  // Phase 3: invert remaining 0s into sparse minority and peel tightest clusters of zeros.
  const invEnergy = new Float32Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) {
    if (pattern[i] === 0) {
      const x0 = i & MASK;
      const y0 = i >>> 6;
      for (let k = 0; k < KLEN; k++) {
        const nx = (x0 + kernelDx[k]) & MASK;
        const ny = (y0 + kernelDy[k]) & MASK;
        invEnergy[(ny << 6) | nx] += kernelW[k];
      }
    }
  }
  energy.set(invEnergy);
  for (let r = halfTotal; r < TOTAL; r++) {
    // Tightest cluster among remaining 0-pixels receives the next rank.
    const cIdx = findTightestCluster(0);
    pattern[cIdx] = 1;
    addEnergy(cIdx, -1.0);
    ranks[cIdx] = r;
  }

  const data = new Uint8Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) {
    data[i] = Math.min(255, Math.floor(((ranks[i] + 0.5) * 256) / TOTAL));
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  cachedBlueNoiseTex = tex;
  return tex;
}

// ============================================================================
// Shared Fullscreen Triangle Vertex Shader (GLSL 300 es)
// ============================================================================
const FULLSCREEN_QUAD_VS = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

function createFullscreenQuadGeometry() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
  const uv = new Float32Array([0, 0, 2, 0, 0, 2]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// ============================================================================
// 2. Half-Resolution Min/Max Linear Depth Pass (RG16F)
// ============================================================================
// Clamped at 60000 m so RG16F (HalfFloat16 max = 65504) never overflows to Inf
// even when Apogee camera.far extends to 120 km for stratospheric/apogee sky views.
const DEPTH_LINEARIZE_GLSL = /* glsl */ `
const float MAX_HALF_DEPTH_M = 60000.0;

float linearizeHardwareDepth(float d, float nearZ, float farZ) {
  float zNdc = d * 2.0 - 1.0;
  float denom = max(farZ + nearZ - zNdc * (farZ - nearZ), 1e-4);
  return min((2.0 * nearZ * farZ) / denom, MAX_HALF_DEPTH_M);
}
`;

const HALF_DEPTH_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneDepthTex;
uniform float uCamNear;
uniform float uCamFar;

${DEPTH_LINEARIZE_GLSL}

void main() {
  ivec2 fullSize = textureSize(uSceneDepthTex, 0);
  ivec2 fullMax = max(fullSize - ivec2(1), ivec2(0));
  vec2 fullPos = vUv * vec2(fullSize);

  // Sample exact 2x2 footprint centered on this half-res texel to capture thin silhouette features.
  ivec2 base = ivec2(floor(fullPos - vec2(0.5)));
  ivec2 c00 = clamp(base + ivec2(0, 0), ivec2(0), fullMax);
  ivec2 c10 = clamp(base + ivec2(1, 0), ivec2(0), fullMax);
  ivec2 c01 = clamp(base + ivec2(0, 1), ivec2(0), fullMax);
  ivec2 c11 = clamp(base + ivec2(1, 1), ivec2(0), fullMax);

  float z00 = linearizeHardwareDepth(texelFetch(uSceneDepthTex, c00, 0).r, uCamNear, uCamFar);
  float z10 = linearizeHardwareDepth(texelFetch(uSceneDepthTex, c10, 0).r, uCamNear, uCamFar);
  float z01 = linearizeHardwareDepth(texelFetch(uSceneDepthTex, c01, 0).r, uCamNear, uCamFar);
  float z11 = linearizeHardwareDepth(texelFetch(uSceneDepthTex, c11, 0).r, uCamNear, uCamFar);

  float minZ = min(min(z00, z10), min(z01, z11));
  float maxZ = max(max(z00, z10), max(z01, z11));
  fragColor = vec4(minZ, maxZ, 0.0, 1.0);
}
`;

/**
 * Creates a half-resolution min/max linear depth downsampler (RG16F).
 * @param {number} width Full-resolution drawing buffer width in pixels
 * @param {number} height Full-resolution drawing buffer height in pixels
 * @param {number} [scale=0.5] Downsample scale factor
 */
export function createHalfDepthPass(width, height, scale = 0.5) {
  const hw = Math.max(2, Math.floor(width * scale));
  const hh = Math.max(2, Math.floor(height * scale));

  const halfDepthRT = new THREE.WebGLRenderTarget(hw, hh, {
    type: THREE.HalfFloatType,
    format: THREE.RGFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  halfDepthRT.texture.userData = { camNear: 0.5, camFar: 95000.0, isLinearHalfDepth: true };

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: HALF_DEPTH_FS,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uSceneDepthTex: { value: null },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
    },
  });

  const quadGeo = createFullscreenQuadGeometry();
  const quadMesh = new THREE.Mesh(quadGeo, mat);
  quadMesh.frustumCulled = false;
  const passScene = new THREE.Scene();
  passScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    halfDepthRT,
    render(renderer, sceneDepthTex, cameraNear, cameraFar) {
      const near = Math.max(0.01, Number.isFinite(cameraNear) ? cameraNear : 0.5);
      const far = Math.max(near + 1.0, Number.isFinite(cameraFar) ? cameraFar : 95000.0);
      mat.uniforms.uSceneDepthTex.value = sceneDepthTex;
      mat.uniforms.uCamNear.value = near;
      mat.uniforms.uCamFar.value = far;
      halfDepthRT.texture.userData.camNear = near;
      halfDepthRT.texture.userData.camFar = far;

      const prevRT = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(halfDepthRT);
      renderer.render(passScene, orthoCam);
      renderer.setRenderTarget(prevRT);
      renderer.autoClear = prevAutoClear;
    },
    resize(w, h) {
      const nhw = Math.max(2, Math.floor(w * scale));
      const nhh = Math.max(2, Math.floor(h * scale));
      if (halfDepthRT.width !== nhw || halfDepthRT.height !== nhh) {
        halfDepthRT.setSize(nhw, nhh);
      }
    },
    dispose() {
      halfDepthRT.dispose();
      quadGeo.dispose();
      mat.dispose();
    },
  };
}

// ============================================================================
// 3. Cross-Bilateral Depth-Aware Volumetric Upsampler (Zero Halos / Hatching)
// ============================================================================
export const VOL_BILATERAL_COMPOSITE_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVolTex;
uniform sampler2D uSceneDepthTex;
uniform sampler2D uHalfDepthTex;
uniform float uCamNear;
uniform float uCamFar;

${DEPTH_LINEARIZE_GLSL}

void main() {
  ivec2 halfSize = textureSize(uHalfDepthTex, 0);
  ivec2 halfMax = max(halfSize - ivec2(1), ivec2(0));
  vec2 halfF = vUv * vec2(halfSize) - vec2(0.5);
  ivec2 base = ivec2(floor(halfF));
  vec2 f = clamp(halfF - vec2(base), vec2(0.0), vec2(1.0));

  ivec2 i00 = clamp(base + ivec2(0, 0), ivec2(0), halfMax);
  ivec2 i10 = clamp(base + ivec2(1, 0), ivec2(0), halfMax);
  ivec2 i01 = clamp(base + ivec2(0, 1), ivec2(0), halfMax);
  ivec2 i11 = clamp(base + ivec2(1, 1), ivec2(0), halfMax);

  vec2 d00 = texelFetch(uHalfDepthTex, i00, 0).rg;
  vec2 d10 = texelFetch(uHalfDepthTex, i10, 0).rg;
  vec2 d01 = texelFetch(uHalfDepthTex, i01, 0).rg;
  vec2 d11 = texelFetch(uHalfDepthTex, i11, 0).rg;

  float fullLinZ = linearizeHardwareDepth(texture(uSceneDepthTex, vUv).r, uCamNear, uCamFar);

  // Detect depth discontinuities across the 2x2 half-res neighborhood.
  float minNeighborhood = min(min(d00.r, d10.r), min(d01.r, d11.r));
  float maxNeighborhood = max(max(d00.g, d10.g), max(d01.g, d11.g));
  float depthSpan = maxNeighborhood - minNeighborhood;
  float relThresh = max(1.8, fullLinZ * 0.045);

  // Smooth interior fast-path (~98% of pixels): silky hardware bilinear upscale with zero blockiness.
  if (depthSpan <= relThresh) {
    vec4 smoothVol = texture(uVolTex, vUv);
    fragColor = max(smoothVol, vec4(0.0));
    return;
  }

  // Silhouette edge path (warship masts, missiles, cliffs): 3x3 cross-bilateral depth filter.
  // VolRT raymarching stops against halfDepth.r (minLinZ), so comparing fullLinZ against
  // each neighbor's minLinZ cleanly separates foreground occluders from background volumes.
  ivec2 centerIdx = clamp(ivec2(round(halfF)), ivec2(0), halfMax);
  vec2 centerPos = vec2(centerIdx);
  float sigmaZ = max(1.5, fullLinZ * 0.032);
  float invSigmaZ = 1.0 / sigmaZ;

  vec4 accum = vec4(0.0);
  float weightSum = 0.0;
  float bestErr = 1e30;
  vec4 bestSample = vec4(0.0);

  for (int oy = -1; oy <= 1; oy++) {
    for (int ox = -1; ox <= 1; ox++) {
      ivec2 tapIdx = clamp(centerIdx + ivec2(ox, oy), ivec2(0), halfMax);
      vec2 hd = texelFetch(uHalfDepthTex, tapIdx, 0).rg;
      vec4 vol = texelFetch(uVolTex, tapIdx, 0);

      // Spatial Gaussian weight centered at exact sub-texel coordinate halfF.
      vec2 delta = (vec2(tapIdx) - halfF);
      float spatialW = exp(-dot(delta, delta) * 0.85);

      // Depth match against minLinZ (exact match for both foreground and clean background taps).
      float errMin = abs(fullLinZ - hd.r);
      float zNorm = errMin * invSigmaZ;
      float depthW = 1.0 / (1.0 + zNorm * zNorm * 6.0);

      // Penalize mixed edge texels when full-res pixel clearly belongs to background behind them.
      float isMixed = step(relThresh, hd.g - hd.r);
      float bgMismatch = step(hd.r + relThresh, fullLinZ) * isMixed;
      depthW *= (1.0 - 0.96 * bgMismatch);

      float w = spatialW * depthW;
      accum += vol * w;
      weightSum += w;

      if (errMin < bestErr) {
        bestErr = errMin;
        bestSample = vol;
      }
    }
  }

  vec4 result = weightSum > 1e-4 ? (accum / weightSum) : bestSample;
  fragColor = max(result, vec4(0.0));
}
`;

/**
 * Creates a premultiplied cross-bilateral volumetric composite ShaderMaterial
 * for compositing half-res volRT onto full-res hdrRT with zero silhouette halos.
 * @param {THREE.Texture} volTex Half-res premultiplied linear HDR volumetric texture
 * @param {THREE.DepthTexture} sceneDepthTex Full-res scene depth texture
 * @param {THREE.Texture} halfDepthTex Half-res RG16F min/max linear depth texture
 * @returns {THREE.ShaderMaterial}
 */
export function createVolBilateralCompositeMaterial(volTex, sceneDepthTex, halfDepthTex) {
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: VOL_BILATERAL_COMPOSITE_FS,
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
      uVolTex: { value: volTex || null },
      uSceneDepthTex: { value: sceneDepthTex || null },
      uHalfDepthTex: { value: halfDepthTex || null },
      uCamNear: { value: 0.5 },
      uCamFar: { value: 95000.0 },
    },
  });

  // Automatically sync camera near/far from halfDepthTex.userData when available.
  mat.onBeforeRender = () => {
    const hd = mat.uniforms.uHalfDepthTex.value;
    if (hd && hd.userData && hd.userData.isLinearHalfDepth) {
      mat.uniforms.uCamNear.value = hd.userData.camNear;
      mat.uniforms.uCamFar.value = hd.userData.camFar;
    }
  };

  mat.setTextures = (vTex, dTex, hdTex) => {
    if (vTex !== undefined) mat.uniforms.uVolTex.value = vTex;
    if (dTex !== undefined) mat.uniforms.uSceneDepthTex.value = dTex;
    if (hdTex !== undefined) mat.uniforms.uHalfDepthTex.value = hdTex;
  };
  mat.setCamera = (cam) => {
    if (!cam) return;
    mat.uniforms.uCamNear.value = cam.near;
    mat.uniforms.uCamFar.value = cam.far;
  };

  return mat;
}

// ============================================================================
// 4. 4-Mip Dual-Kawase HDR Bloom + AgX Filmic Tonemapping + TPDF Dither
// ============================================================================

// Stage A: Karis-weighted 13-tap prefilter + soft-knee HDR threshold (zero specular fireflies).
const BLOOM_PREFILTER_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrcTex;
uniform vec2 uTexelSize;
uniform float uThreshold;
uniform float uKnee;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 karisWeight(vec3 c) {
  vec3 safeC = clamp(c, vec3(0.0), vec3(28.0));
  return safeC / (1.0 + luma(safeC));
}

vec3 softThreshold(vec3 col, float thresh, float knee) {
  float br = max(col.r, max(col.g, col.b));
  float k = max(knee, 1e-4);
  float rq = clamp(br - thresh + k, 0.0, 2.0 * k);
  rq = (rq * rq) / (4.0 * k);
  float contrib = max(rq, br - thresh) / max(br, 1e-5);
  return col * max(contrib, 0.0);
}

void main() {
  vec2 d = uTexelSize;
  // Jimenez 13-tap box downsample grouped into 5 Karis-weighted quads.
  vec3 a = texture(uSrcTex, vUv + d * vec2(-2.0,  2.0)).rgb;
  vec3 b = texture(uSrcTex, vUv + d * vec2( 0.0,  2.0)).rgb;
  vec3 c = texture(uSrcTex, vUv + d * vec2( 2.0,  2.0)).rgb;
  vec3 d0 = texture(uSrcTex, vUv + d * vec2(-1.0,  1.0)).rgb;
  vec3 e0 = texture(uSrcTex, vUv + d * vec2( 1.0,  1.0)).rgb;
  vec3 f = texture(uSrcTex, vUv + d * vec2(-2.0,  0.0)).rgb;
  vec3 g = texture(uSrcTex, vUv).rgb;
  vec3 h = texture(uSrcTex, vUv + d * vec2( 2.0,  0.0)).rgb;
  vec3 i0 = texture(uSrcTex, vUv + d * vec2(-1.0, -1.0)).rgb;
  vec3 j0 = texture(uSrcTex, vUv + d * vec2( 1.0, -1.0)).rgb;
  vec3 k = texture(uSrcTex, vUv + d * vec2(-2.0, -2.0)).rgb;
  vec3 l = texture(uSrcTex, vUv + d * vec2( 0.0, -2.0)).rgb;
  vec3 m = texture(uSrcTex, vUv + d * vec2( 2.0, -2.0)).rgb;

  vec3 g0 = (d0 + e0 + i0 + j0) * 0.25;
  vec3 g1 = (a + b + f + g) * 0.25;
  vec3 g2 = (b + c + g + h) * 0.25;
  vec3 g3 = (f + g + k + l) * 0.25;
  vec3 g4 = (g + h + l + m) * 0.25;

  // Apply Karis luma weighting to suppress sub-pixel firefly aliasing.
  vec3 w0 = karisWeight(g0) * 0.5;
  vec3 w1 = karisWeight(g1) * 0.125;
  vec3 w2 = karisWeight(g2) * 0.125;
  vec3 w3 = karisWeight(g3) * 0.125;
  vec3 w4 = karisWeight(g4) * 0.125;
  float invSum = 1.0 / (
    0.5 / (1.0 + luma(clamp(g0, vec3(0.0), vec3(28.0)))) +
    0.125 / (1.0 + luma(clamp(g1, vec3(0.0), vec3(28.0)))) +
    0.125 / (1.0 + luma(clamp(g2, vec3(0.0), vec3(28.0)))) +
    0.125 / (1.0 + luma(clamp(g3, vec3(0.0), vec3(28.0)))) +
    0.125 / (1.0 + luma(clamp(g4, vec3(0.0), vec3(28.0))))
  );
  vec3 avgCol = (w0 + w1 + w2 + w3 + w4) * invSum;

  vec3 bright = softThreshold(max(avgCol, vec3(0.0)), uThreshold, uKnee);
  fragColor = vec4(bright, 1.0);
}
`;

// Stage B: 5-tap Dual-Kawase downsample (isotropic circular spread, ~0.04 ms/mip).
const KAWASE_DOWN_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrcTex;
uniform vec2 uHalfPixel;

void main() {
  vec3 sum = texture(uSrcTex, vUv).rgb * 4.0;
  sum += texture(uSrcTex, vUv - uHalfPixel).rgb;
  sum += texture(uSrcTex, vUv + uHalfPixel).rgb;
  sum += texture(uSrcTex, vUv + vec2(uHalfPixel.x, -uHalfPixel.y)).rgb;
  sum += texture(uSrcTex, vUv - vec2(uHalfPixel.x, -uHalfPixel.y)).rgb;
  fragColor = vec4(max(sum * 0.125, vec3(0.0)), 1.0);
}
`;

// Stage C: 8-tap Dual-Kawase tent upsample + additive blend with higher mip.
const KAWASE_UP_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uLowTex;
uniform sampler2D uHighTex;
uniform vec2 uHalfPixel;
uniform float uSpread;

void main() {
  vec2 hp = uHalfPixel * uSpread;
  vec3 up = texture(uLowTex, vUv + vec2(-hp.x * 2.0, 0.0)).rgb;
  up += texture(uLowTex, vUv + vec2(-hp.x,  hp.y)).rgb * 2.0;
  up += texture(uLowTex, vUv + vec2( 0.0,  hp.y * 2.0)).rgb;
  up += texture(uLowTex, vUv + vec2( hp.x,  hp.y)).rgb * 2.0;
  up += texture(uLowTex, vUv + vec2( hp.x * 2.0, 0.0)).rgb;
  up += texture(uLowTex, vUv + vec2( hp.x, -hp.y)).rgb * 2.0;
  up += texture(uLowTex, vUv + vec2( 0.0, -hp.y * 2.0)).rgb;
  up += texture(uLowTex, vUv + vec2(-hp.x, -hp.y)).rgb * 2.0;
  up *= (1.0 / 12.0);

  vec3 high = texture(uHighTex, vUv).rgb;
  fragColor = vec4(max(high + up * 0.78, vec3(0.0)), 1.0);
}
`;

// Stage D: Final HDR Composite + Optical Auto-Exposure Iris + Super-HDR Cinema Halation/Glint
//        + 3 Live Military Camera Optics Modes ('optical' | 'flir' | 'schlieren')
//        + Exact AgX Filmic Tonemap + Subtle Vignette + TPDF +/-0.5/255 Dither.
const AGX_FINAL_FS = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uHdrTex;
uniform sampler2D uBloomTex;
uniform sampler2D uBloomCoarseTex;
uniform sampler2D uBlueNoiseTex;
uniform vec2 uHalationTexel;
uniform vec2 uResolution;
uniform vec2 uInvResolution;
uniform float uBloomIntensity;
uniform float uExposure;
uniform float uExposureAdapt;
uniform float uHalationIntensity;
uniform float uOpticsMode;
uniform float uVignette;

// Exact Troy Sobotka / Blender 4.0 AgX Filmic Approximation (linear Rec.709 -> AgX -> linear Rec.709)
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         -  6.868   * x2 * x
         +  0.4298  * x2
         +  0.1191  * x
         -  0.00232;
}

vec3 agxToneMap(vec3 val) {
  const mat3 agx_mat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agx_mat_inv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );

  const float min_ev = -12.47393;
  const float max_ev =  4.026069;

  vec3 c = agx_mat * max(val, vec3(0.0));
  c = clamp(log2(max(c, vec3(1e-6))), min_ev, max_ev);
  c = (c - min_ev) / (max_ev - min_ev);
  c = agxDefaultContrastApprox(c);
  c = agx_mat_inv * c;
  c = clamp(c, vec3(0.0), vec3(1.0));

  // AgX EOTF: agxDefaultContrastApprox outputs gamma-2.2 display-encoded values;
  // linearize via pow(2.2) before linear-space punchy look and exact sRGB OETF.
  c = pow(max(c, vec3(0.0)), vec3(2.2));

  // Subtle AgX punchy look while preserving exact achromatic neutrals (R == G == B).
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, 1.08);
  return clamp(c, vec3(0.0), vec3(1.0));
}

vec3 linearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

// Restrained cinema optical halation + 4-tap horizontal anamorphic glint
// Strictly gated to super-HDR peaks (> 12.0 linear scene radiance; exact zero on normal 0..2.0 daylight!).
// APOGEE_COARSE_NORM (0.55) aligns Apogee threshold=1.25 downRTs[3] onto the same > 12.0 super-HDR gate.
const float APOGEE_COARSE_NORM = 0.55;

vec3 superHdrGate(vec3 s) {
  vec3 safeS = (any(isnan(s)) || any(isinf(s))) ? vec3(0.0) : max(s, vec3(0.0));
  vec3 scaled = safeS * APOGEE_COARSE_NORM;
  float bloomLuma = dot(scaled, vec3(0.2126, 0.7152, 0.0722));
  float gate = smoothstep(0.55, 1.65, bloomLuma);
  float excessLuma = max(bloomLuma - 0.55, 0.0);
  vec3 excessCol = scaled * (excessLuma / max(bloomLuma, 1e-4));
  vec3 compressed = excessCol / (vec3(1.0) + excessCol * 0.45);
  return compressed * gate;
}

vec3 sampleHorizontalCoarse(vec2 uv) {
  float inBounds = step(0.0, uv.x) * step(uv.x, 1.0);
  float edgeFade = inBounds * smoothstep(0.0, 0.015, uv.x) * smoothstep(1.0, 0.985, uv.x);
  return superHdrGate(texture(uBloomCoarseTex, clamp(uv, vec2(0.0), vec2(1.0))).rgb) * edgeFade;
}

vec3 computeOpticalHalation(vec2 uv) {
  if (uHalationIntensity <= 0.0001) return vec3(0.0);
  vec3 c0 = superHdrGate(texture(uBloomCoarseTex, uv).rgb);

  // 4 symmetric horizontal offsets along 1/16 coarse bloom mip (ghost-free 5:1 cinema anamorphic glint)
  float dx1 = uHalationTexel.x * 2.4;
  float dx2 = uHalationTexel.x * 5.6;
  vec3 sL1 = sampleHorizontalCoarse(uv - vec2(dx1, 0.0));
  vec3 sR1 = sampleHorizontalCoarse(uv + vec2(dx1, 0.0));
  vec3 sL2 = sampleHorizontalCoarse(uv - vec2(dx2, 0.0));
  vec3 sR2 = sampleHorizontalCoarse(uv + vec2(dx2, 0.0));

  vec3 streak = c0 * 0.28 + (sL1 + sR1) * 0.24 + (sL2 + sR2) * 0.12;
  vec3 anamorphicGlint = streak * vec3(1.0, 0.74, 0.42) * 0.28;
  vec3 filmHalation = (c0 * 0.65 + (sL1 + sR1) * 0.175) * vec3(1.0, 0.22, 0.04) * 0.26;
  return (anamorphicGlint + filmHalation) * uHalationIntensity;
}

float sampleTpdfDither(vec2 fragXY) {
  ivec2 px = ivec2(fragXY);
  float n1 = texelFetch(uBlueNoiseTex, px & 63, 0).r;
  float n2 = texelFetch(uBlueNoiseTex, (px + ivec2(37, 17)) & 63, 0).r;
  return (n1 - n2) * (0.5 / 255.0);
}

float sampleSafeLogLuma(sampler2D tex, vec2 uv) {
  vec3 raw = texture(tex, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  vec3 safe = (any(isnan(raw)) || any(isinf(raw))) ? vec3(0.0) : max(raw, vec3(0.0));
  return log2(1.0 + dot(safe, vec3(0.2126, 0.7152, 0.0722)) * 3.0);
}

void main() {
  vec3 hdr = max(texture(uHdrTex, vUv).rgb, vec3(0.0));
  vec3 bloom = max(texture(uBloomTex, vUv).rgb, vec3(0.0));

  // Guard against any non-finite pixel values before tonemapping.
  if (any(isnan(hdr)) || any(isinf(hdr))) hdr = vec3(0.0);
  if (any(isnan(bloom)) || any(isinf(bloom))) bloom = vec3(0.0);

  vec3 halation = computeOpticalHalation(vUv);
  float effectiveExposure = uExposure * clamp(uExposureAdapt, 0.35, 1.50);

  if (uOpticsMode > 0.5 && uOpticsMode < 1.5) {
    // Mode 1: White-Hot Military Targeting Pod FLIR (WHOT)
    float lumaBase = dot(hdr, vec3(0.30, 0.52, 0.18));
    float warmBias = max(hdr.r - hdr.b * 0.85, 0.0);
    float superHot = max(max(hdr.r, max(hdr.g, hdr.b)) - 0.85, 0.0);
    float bloomHeat = dot(bloom * uBloomIntensity + halation * 0.85, vec3(0.45, 0.40, 0.15));

    float rawThermal = (lumaBase * 0.52 + warmBias * 0.95 + superHot * 1.15 + bloomHeat * 1.35)
                     * mix(0.65, 1.05, clamp(effectiveExposure, 0.35, 1.35));
    float tMapped = log2(1.0 + max(rawThermal, 0.0) * 4.2) / log2(19.0);
    float whot = clamp(smoothstep(0.012, 0.92, tMapped), 0.0, 1.0);

    // Subtle targeting-pod detail sharpening along thermal contrast boundaries
    float dWhot = abs(dFdx(whot)) + abs(dFdy(whot));
    whot = clamp(whot + dWhot * 0.18 * (1.0 - whot), 0.0, 1.0);

    vec3 flirCold = vec3(0.036, 0.048, 0.058);
    vec3 flirMid  = vec3(0.43, 0.47, 0.50);
    vec3 flirHot  = vec3(0.97, 0.99, 1.00);
    vec3 flirCol  = whot < 0.5
      ? mix(flirCold, flirMid, whot * 2.0)
      : mix(flirMid, flirHot, (whot - 0.5) * 2.0);

    // Gentle deterministic optical thermal micro-grain + soft corner pod vignette
    float microGrain = sampleTpdfDither(gl_FragCoord.xy + vec2(11.0, 29.0)) * 255.0;
    flirCol += vec3(microGrain * 0.022);
    vec2 qF = vUv * 2.0 - 1.0;
    flirCol *= 1.0 - smoothstep(0.55, 1.55, dot(qF, qF)) * 0.30;

    // Clean 1-px center targeting crosshair ticks + subtle gate corner brackets
    vec2 safeRes = max(uResolution, vec2(1.0));
    vec2 pxOffset = abs(gl_FragCoord.xy - safeRes * 0.5);
    float pxScale = max(1.0, min(safeRes.x, safeRes.y) / 720.0);
    float halfThick = 0.65 * pxScale;
    float gap = 14.0 * pxScale;
    float tickEnd = 34.0 * pxScale;
    float horizTick = step(pxOffset.y, halfThick) * step(gap, pxOffset.x) * step(pxOffset.x, tickEnd);
    float vertTick  = step(pxOffset.x, halfThick) * step(gap, pxOffset.y) * step(pxOffset.y, tickEnd);
    float boxR = 68.0 * pxScale;
    float cornerLen = 10.0 * pxScale;
    float cornerH = step(abs(pxOffset.y - boxR), halfThick) * step(boxR - cornerLen, pxOffset.x) * step(pxOffset.x, boxR + halfThick);
    float cornerV = step(abs(pxOffset.x - boxR), halfThick) * step(boxR - cornerLen, pxOffset.y) * step(pxOffset.y, boxR + halfThick);
    float reticleMask = clamp(max(max(horizTick, vertTick) * 0.58, max(cornerH, cornerV) * 0.28), 0.0, 1.0);
    vec3 reticleCol = mix(vec3(0.86, 0.94, 0.92), vec3(0.08, 0.12, 0.14), smoothstep(0.58, 0.80, whot));
    flirCol = mix(flirCol, reticleCol, reticleMask);

    float ditherF = sampleTpdfDither(gl_FragCoord.xy);
    fragColor = vec4(clamp(flirCol + vec3(ditherF), 0.0, 1.0), 1.0);
    return;
  }

  if (uOpticsMode > 1.5) {
    // Mode 2: Scientific Shockwave Schlieren Knife-Edge (directional gradient + high-pass contrast)
    vec2 safeResS = max(uResolution, vec2(1.0));
    float pxScaleS = max(1.0, min(safeResS.x, safeResS.y) / 720.0);
    vec2 pxStep = max(uInvResolution, vec2(1e-5)) * (2.2 * pxScaleS);
    float lC = log2(1.0 + dot(hdr, vec3(0.2126, 0.7152, 0.0722)) * 3.0);
    float lL = sampleSafeLogLuma(uHdrTex, vUv - vec2(pxStep.x, 0.0));
    float lR = sampleSafeLogLuma(uHdrTex, vUv + vec2(pxStep.x, 0.0));
    float lD = sampleSafeLogLuma(uHdrTex, vUv - vec2(0.0, pxStep.y));
    float lU = sampleSafeLogLuma(uHdrTex, vUv + vec2(0.0, pxStep.y));

    vec2 gradCentral = vec2(lR - lL, lU - lD);
    vec2 gradFine = vec2(dFdx(lC), dFdy(lC));
    vec2 grad = gradCentral * 1.15 + gradFine * 1.45;
    float highPass = lC - 0.25 * (lL + lR + lD + lU);

    // 35-deg laboratory knife-edge resolves vertical Mach stems, shock domes & eddies simultaneously
    float knife = dot(grad, vec2(0.82, 0.57)) * 5.6 + highPass * 3.2;
    float gradMag = length(grad);
    float schlierenSignal = knife / (1.0 + abs(knife) * 0.65);
    float baseTone = clamp(0.47 + (lC * 0.13 - 0.11) + schlierenSignal * 0.58, 0.0, 1.0);

    float hdrPeak = max(hdr.r, max(hdr.g, hdr.b));
    float bloomLumaS = dot(bloom * uBloomIntensity, vec3(0.2126, 0.7152, 0.0722));
    float selfEmit = smoothstep(1.6, 8.0, hdrPeak) * 0.65 + smoothstep(0.35, 2.2, bloomLumaS) * 0.28;

    vec3 schDark = vec3(0.052, 0.092, 0.124);
    vec3 schMid  = vec3(0.46, 0.55, 0.60);
    vec3 schHi   = vec3(0.92, 0.985, 1.00);
    vec3 schCol  = baseTone < 0.5
      ? mix(schDark, schMid, baseTone * 2.0)
      : mix(schMid, schHi, (baseTone - 0.5) * 2.0);
    schCol = mix(schCol, vec3(0.88, 0.98, 1.00), clamp(gradMag * 0.45, 0.0, 0.35));
    schCol = mix(schCol, vec3(0.98, 1.00, 1.00), clamp(selfEmit, 0.0, 0.92));

    vec2 qS = vUv * 2.0 - 1.0;
    schCol *= 1.0 - smoothstep(0.62, 1.55, dot(qS, qS)) * 0.24;

    float ditherS = sampleTpdfDither(gl_FragCoord.xy);
    fragColor = vec4(clamp(schCol + vec3(ditherS), 0.0, 1.0), 1.0);
    return;
  }

  // Mode 0: Canonical AgX Filmic Optical + Auto-Iris + Restrained >12.0 HDR Halation
  vec3 col = (hdr + bloom * uBloomIntensity + halation) * effectiveExposure;

  // Gentle peripheral darkroom vignette (kept restrained so horizon/edges remain clear).
  vec2 centered = vUv * 2.0 - 1.0;
  float vig = 1.0 - uVignette * smoothstep(0.45, 1.55, dot(centered, centered));
  col *= vig;

  vec3 mapped = agxToneMap(col);
  vec3 srgb = linearToSrgb(mapped);

  // Blue-noise scalar Triangular-PDF (TPDF) +/-0.5/255 dither eliminates 8-bit twilight sky banding.
  float tpdf = sampleTpdfDither(gl_FragCoord.xy);
  srgb = clamp(srgb + vec3(tpdf), vec3(0.0), vec3(1.0));

  fragColor = vec4(srgb, 1.0);
}
`;

function makeBloomTarget(w, h) {
  return new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
}

/**
 * Creates the shared 4-mip Dual-Kawase HDR Bloom + AgX Filmic + TPDF Dither pipeline.
 * Defaults calibrated for Apogee HDR cores (threshold=1.25, knee=0.55, intensity=0.30, exposure=1.08).
 * @param {number} width Drawing buffer width in pixels
 * @param {number} height Drawing buffer height in pixels
 * @param {{ threshold?: number, knee?: number, intensity?: number, exposure?: number, vignette?: number, spread?: number }} [opts]
 */
export function createPostBloomPipeline(width, height, opts = {}) {
  const params = {
    threshold: opts.threshold ?? 1.25,
    knee: opts.knee ?? 0.55,
    intensity: opts.intensity ?? 0.30,
    exposure: opts.exposure ?? 1.08,
    vignette: opts.vignette ?? 0.12,
    spread: opts.spread ?? 1.15,
    halationIntensity: clampNum(
      Number.isFinite(opts.halationIntensity) ? opts.halationIntensity : 1.0,
      0.0,
      2.0
    ),
  };

  const irisConfig = {
    tauAttack: Math.max(0.005, Number.isFinite(opts.tauAttack) ? opts.tauAttack : 0.08),
    tauRelease: Math.max(0.05, Number.isFinite(opts.tauRelease) ? opts.tauRelease : 1.65),
    minAdapt: clampNum(Number.isFinite(opts.minAdapt) ? opts.minAdapt : 0.44, 0.40, 0.95),
    maxAdapt: clampNum(Number.isFinite(opts.maxAdapt) ? opts.maxAdapt : 1.15, 1.0, 1.35),
  };
  let exposureAdapt = clampNum(
    Number.isFinite(opts.exposureAdapt) ? opts.exposureAdapt : 1.0,
    0.42,
    1.25
  );
  let opticsMode = normalizeOpticsMode(opts.opticsMode);

  let curW = Math.max(4, Math.floor(width));
  let curH = Math.max(4, Math.floor(height));

  // 4-mip Dual-Kawase downsample chain (1/2, 1/4, 1/8, 1/16) + 3 upsample targets (1/8, 1/4, 1/2).
  const MIP_COUNT = 4;
  const downRTs = [];
  const upRTs = [];
  for (let i = 0; i < MIP_COUNT; i++) {
    const div = 1 << (i + 1);
    downRTs.push(makeBloomTarget(Math.floor(curW / div), Math.floor(curH / div)));
    if (i < MIP_COUNT - 1) {
      upRTs.push(makeBloomTarget(Math.floor(curW / div), Math.floor(curH / div)));
    }
  }

  const blueNoiseTex = buildBlueNoise64Texture();
  const quadGeo = createFullscreenQuadGeometry();
  const passScene = new THREE.Scene();
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const prefilterMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: BLOOM_PREFILTER_FS,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uSrcTex: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / curW, 1 / curH) },
      uThreshold: { value: params.threshold },
      uKnee: { value: params.knee },
    },
  });

  const downMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: KAWASE_DOWN_FS,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uSrcTex: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.5 / downRTs[0].width, 0.5 / downRTs[0].height) },
    },
  });

  const upMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: KAWASE_UP_FS,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uLowTex: { value: null },
      uHighTex: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.5, 0.5) },
      uSpread: { value: params.spread },
    },
  });

  const finalMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_QUAD_VS,
    fragmentShader: AGX_FINAL_FS,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uHdrTex: { value: null },
      uBloomTex: { value: upRTs[0].texture },
      uBloomCoarseTex: { value: downRTs[3].texture },
      uBlueNoiseTex: { value: blueNoiseTex },
      uHalationTexel: { value: new THREE.Vector2(1.0 / downRTs[3].width, 1.0 / downRTs[3].height) },
      uResolution: { value: new THREE.Vector2(curW, curH) },
      uInvResolution: { value: new THREE.Vector2(1.0 / curW, 1.0 / curH) },
      uBloomIntensity: { value: params.intensity },
      uExposure: { value: params.exposure },
      uExposureAdapt: { value: exposureAdapt },
      uHalationIntensity: { value: params.halationIntensity },
      uOpticsMode: { value: opticsMode },
      uVignette: { value: params.vignette },
    },
  });

  const quadMesh = new THREE.Mesh(quadGeo, prefilterMat);
  quadMesh.frustumCulled = false;
  passScene.add(quadMesh);

  function setOpticsMode(mode) {
    opticsMode = normalizeOpticsMode(mode);
    finalMat.uniforms.uOpticsMode.value = opticsMode;
    return OPTICS_MODE_NAMES[opticsMode];
  }

  function getOpticsMode() {
    return OPTICS_MODE_NAMES[opticsMode];
  }

  function setExposureAdapt(val) {
    if (Number.isFinite(val)) {
      exposureAdapt = clampNum(val, 0.42, 1.25);
      finalMat.uniforms.uExposureAdapt.value = exposureAdapt;
    }
    return exposureAdapt;
  }

  function getExposureAdapt() {
    return exposureAdapt;
  }

  function resetExposure(baseExposure = 1.0) {
    exposureAdapt = Number.isFinite(baseExposure) ? clampNum(baseExposure, 0.42, 1.25) : 1.0;
    finalMat.uniforms.uExposureAdapt.value = exposureAdapt;
    return exposureAdapt;
  }

  function updateExposureAdaptation(dt, flashEnergy = 0.0, baseExposureOrOpts = 1.0, extraOpts = null) {
    const optsArg =
      baseExposureOrOpts && typeof baseExposureOrOpts === 'object'
        ? baseExposureOrOpts
        : extraOpts && typeof extraOpts === 'object'
          ? extraOpts
          : null;
    const rawBase =
      typeof baseExposureOrOpts === 'number'
        ? baseExposureOrOpts
        : optsArg && typeof optsArg.baseExposure === 'number'
          ? optsArg.baseExposure
          : 1.0;

    const minA = clampNum(
      Number.isFinite(optsArg?.minAdapt) ? optsArg.minAdapt : irisConfig.minAdapt,
      0.40,
      0.95
    );
    const maxA = clampNum(
      Number.isFinite(optsArg?.maxAdapt) ? optsArg.maxAdapt : irisConfig.maxAdapt,
      1.0,
      1.35
    );
    const safeBase = clampNum(Number.isFinite(rawBase) ? rawBase : 1.0, minA, maxA);
    const tauAttack = Math.max(
      0.005,
      Number.isFinite(optsArg?.tauAttack) ? optsArg.tauAttack : irisConfig.tauAttack
    );
    const tauRelease = Math.max(
      0.05,
      Number.isFinite(optsArg?.tauRelease) ? optsArg.tauRelease : irisConfig.tauRelease
    );

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const flash = Number.isFinite(flashEnergy) && flashEnergy > 0 ? flashEnergy : 0;

    // Physical camera auto-iris stop-down response:
    //   flash = 0.0 -> safeBase (1.00 Day, 1.12 Night)
    //   flash = 1.0 -> ~0.48 stop-down on blinding nuclear double-flash / close plasma
    //   flash >> 1  -> asymptotes cleanly to minAdapt (0.44 floor)
    const stopDown = 1.0 - Math.exp(-flash * 2.65);
    const targetAdapt = clampNum(minA + (safeBase - minA) * (1.0 - stopDown), minA, maxA);

    if (safeDt > 0) {
      const tau = targetAdapt < exposureAdapt ? tauAttack : tauRelease;
      const alpha = 1.0 - Math.exp(-safeDt / tau);
      exposureAdapt = clampNum(exposureAdapt + (targetAdapt - exposureAdapt) * alpha, minA, maxA);
    }

    finalMat.uniforms.uExposureAdapt.value = exposureAdapt;
    return exposureAdapt;
  }

  function setParams(next = {}) {
    if (next.threshold !== undefined) {
      params.threshold = next.threshold;
      prefilterMat.uniforms.uThreshold.value = next.threshold;
    }
    if (next.knee !== undefined) {
      params.knee = next.knee;
      prefilterMat.uniforms.uKnee.value = next.knee;
    }
    if (next.intensity !== undefined) {
      params.intensity = next.intensity;
      finalMat.uniforms.uBloomIntensity.value = next.intensity;
    }
    if (next.exposure !== undefined) {
      params.exposure = next.exposure;
      finalMat.uniforms.uExposure.value = next.exposure;
    }
    if (next.exposureAdapt !== undefined) {
      setExposureAdapt(next.exposureAdapt);
    }
    if (next.halationIntensity !== undefined && Number.isFinite(next.halationIntensity)) {
      params.halationIntensity = clampNum(next.halationIntensity, 0.0, 2.0);
      finalMat.uniforms.uHalationIntensity.value = params.halationIntensity;
    }
    if (next.opticsMode !== undefined) {
      setOpticsMode(next.opticsMode);
    }
    if (next.vignette !== undefined) {
      params.vignette = next.vignette;
      finalMat.uniforms.uVignette.value = next.vignette;
    }
    if (next.spread !== undefined) {
      params.spread = next.spread;
      upMat.uniforms.uSpread.value = next.spread;
    }
  }

  function resize(w, h) {
    const nw = Math.max(4, Math.floor(w));
    const nh = Math.max(4, Math.floor(h));
    if (nw === curW && nh === curH) return;
    curW = nw;
    curH = nh;
    for (let i = 0; i < MIP_COUNT; i++) {
      const div = 1 << (i + 1);
      const mw = Math.max(2, Math.floor(curW / div));
      const mh = Math.max(2, Math.floor(curH / div));
      downRTs[i].setSize(mw, mh);
      if (i < MIP_COUNT - 1) {
        upRTs[i].setSize(mw, mh);
      }
    }
    finalMat.uniforms.uHalationTexel.value.set(1.0 / downRTs[3].width, 1.0 / downRTs[3].height);
    finalMat.uniforms.uResolution.value.set(curW, curH);
    finalMat.uniforms.uInvResolution.value.set(1.0 / curW, 1.0 / curH);
  }

  function render(renderer, hdrTex, targetRT = null) {
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevToneMapping = renderer.toneMapping;
    renderer.autoClear = false;
    renderer.toneMapping = THREE.NoToneMapping;

    // 1. Karis prefilter -> downRTs[0] (1/2 res)
    prefilterMat.uniforms.uSrcTex.value = hdrTex;
    prefilterMat.uniforms.uTexelSize.value.set(1.0 / curW, 1.0 / curH);
    quadMesh.material = prefilterMat;
    renderer.setRenderTarget(downRTs[0]);
    renderer.render(passScene, orthoCam);

    // 2. Dual-Kawase downsample chain: downRTs[0] -> [1] -> [2] -> [3]
    quadMesh.material = downMat;
    for (let i = 1; i < MIP_COUNT; i++) {
      const src = downRTs[i - 1];
      const dst = downRTs[i];
      downMat.uniforms.uSrcTex.value = src.texture;
      downMat.uniforms.uHalfPixel.value.set(0.5 / src.width, 0.5 / src.height);
      renderer.setRenderTarget(dst);
      renderer.render(passScene, orthoCam);
    }

    // 3. Dual-Kawase upsample + tent accumulation: down[3] -> up[2] -> up[1] -> up[0]
    quadMesh.material = upMat;
    for (let i = MIP_COUNT - 2; i >= 0; i--) {
      const low = i === MIP_COUNT - 2 ? downRTs[i + 1] : upRTs[i + 1];
      const high = downRTs[i];
      const dst = upRTs[i];
      upMat.uniforms.uLowTex.value = low.texture;
      upMat.uniforms.uHighTex.value = high.texture;
      upMat.uniforms.uHalfPixel.value.set(0.5 / low.width, 0.5 / low.height);
      renderer.setRenderTarget(dst);
      renderer.render(passScene, orthoCam);
    }

    // 4. Final HDR + Bloom + Optical Halation + Iris + Optics Mode + AgX Filmic + TPDF dither -> targetRT
    const outW = targetRT ? targetRT.width : curW;
    const outH = targetRT ? targetRT.height : curH;
    finalMat.uniforms.uHdrTex.value = hdrTex;
    finalMat.uniforms.uBloomTex.value = upRTs[0].texture;
    finalMat.uniforms.uBloomCoarseTex.value = downRTs[3].texture;
    finalMat.uniforms.uHalationTexel.value.set(1.0 / downRTs[3].width, 1.0 / downRTs[3].height);
    finalMat.uniforms.uResolution.value.set(outW, outH);
    finalMat.uniforms.uInvResolution.value.set(1.0 / outW, 1.0 / outH);
    finalMat.uniforms.uExposureAdapt.value = exposureAdapt;
    finalMat.uniforms.uOpticsMode.value = opticsMode;
    quadMesh.material = finalMat;
    renderer.setRenderTarget(targetRT);
    renderer.render(passScene, orthoCam);

    if (targetRT !== null) {
      renderer.setRenderTarget(prevRT);
    }
    renderer.autoClear = prevAutoClear;
    renderer.toneMapping = prevToneMapping;
  }

  function warmUp(renderer) {
    // Force synchronous WebGL2 compilation of all 4 post-pass programs on boot
    // using a separate 1x1 DataTexture source (zero framebuffer-texture feedback loop).
    const dummyRT = makeBloomTarget(8, 8);
    const dummySrc = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    dummySrc.needsUpdate = true;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    prefilterMat.uniforms.uSrcTex.value = dummySrc;
    quadMesh.material = prefilterMat;
    renderer.setRenderTarget(downRTs[MIP_COUNT - 1]);
    renderer.render(passScene, orthoCam);

    downMat.uniforms.uSrcTex.value = dummySrc;
    quadMesh.material = downMat;
    renderer.render(passScene, orthoCam);

    upMat.uniforms.uLowTex.value = dummySrc;
    upMat.uniforms.uHighTex.value = dummySrc;
    quadMesh.material = upMat;
    renderer.render(passScene, orthoCam);

    finalMat.uniforms.uHdrTex.value = dummySrc;
    finalMat.uniforms.uBloomTex.value = dummySrc;
    finalMat.uniforms.uBloomCoarseTex.value = dummySrc;
    finalMat.uniforms.uHalationTexel.value.set(1.0 / downRTs[3].width, 1.0 / downRTs[3].height);
    finalMat.uniforms.uResolution.value.set(8, 8);
    finalMat.uniforms.uInvResolution.value.set(1.0 / 8, 1.0 / 8);
    quadMesh.material = finalMat;
    renderer.setRenderTarget(dummyRT);
    renderer.render(passScene, orthoCam);

    finalMat.uniforms.uBloomTex.value = upRTs[0].texture;
    finalMat.uniforms.uBloomCoarseTex.value = downRTs[3].texture;
    finalMat.uniforms.uResolution.value.set(curW, curH);
    finalMat.uniforms.uInvResolution.value.set(1.0 / curW, 1.0 / curH);

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    dummySrc.dispose();
    dummyRT.dispose();
  }

  function dispose() {
    for (const rt of downRTs) rt.dispose();
    for (const rt of upRTs) rt.dispose();
    quadGeo.dispose();
    prefilterMat.dispose();
    downMat.dispose();
    upMat.dispose();
    finalMat.dispose();
  }

  return {
    render,
    resize,
    setParams,
    setExposureAdapt,
    updateExposureAdaptation,
    getExposureAdapt,
    resetExposure,
    setOpticsMode,
    getOpticsMode,
    warmUp,
    dispose,
  };
}
