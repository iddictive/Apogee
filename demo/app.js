// Apogee Wave-E Complete Integration — 5-Pass Linear HDR WebGL2 Sandbox
// Exclusively local Three.js r188 + Wave-E modules (?v=28), zero CDN dependencies,
// zero EffectComposer/UnrealBloomPass, zero unseeded Math.random(), zero runtime shader stalls.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  Type,
  TYPE_META,
  TYPE_ORDER,
  WarheadKind,
  clusterAirDrag,
  dragTravelTime,
  clusterFallSeconds,
  nuclearYieldForTier,
  isAirDefense,
  defaultVariation,
  duration,
  position,
  kalibrLaunchAxis,
  kalibrLaunchDuration,
  kalibrPivotStart,
  kalibrEjectionDuration,
  kalibrLaunchJetActive,
  kalibrLaunchJetBraking,
  oreshnikStageSeparationAge,
  computeOreshnikStageState,
  createOreshnikStage1Body,
  advanceOreshnikStage1Body,
  evaluateAutoClusterRelease,
  buildClusterDispersal,
  sampleClusterDartState,
  salvoLaunchOffset,
  sampleAeroState,
  computeDisplayScale,
  buildGeometryBuffers,
  exportOBJ,
  noseTip,
  tailTip,
  bodyRadius,
  outerRadius,
  sub,
  mag,
  hash01,
} from './missile_math.js?v=28';
import {
  COASTAL_BATTERY_SITE,
  AIR_DEFENSE_THREATS,
  patriotVisualSpec,
  pantsirMotorActive,
  buildPatriotVisualBuffers,
  simulatePatriotIntercept,
  exportPatriotOBJ,
} from './patriot_sim.js?v=28';
import {
  SUN_DIR,
  LIGHTING_MOODS,
  resolveLightingMood,
  DEFAULT_ISLAND_SPECS,
  MAX_WORLD_OBBS,
  MAX_SKIM_WAKES,
  sampleWindXZ,
  createSharedNoise3DTexture,
  getWorldObstacleObbs,
  packObbsToUniforms,
  evaluateObstacleDiffractionJS,
  createAtmosphereSystem,
  createOceanSystem,
  createSculptedIslands,
} from './world_atmosphere_shaders.js?v=28';
import {
  createHighCraftMissile,
  createOreshnikStage1Mesh,
  createClusterSubmunitionPool,
  createPatriotBatterySite,
  createNavalTargetVessel,
  enhanceFrigateGLB,
  createFallbackFrigate,
} from './airframe_models.js?v=28';
import {
  buildBlueNoise64Texture,
  createHalfDepthPass,
  createVolBilateralCompositeMaterial,
  createPostBloomPipeline,
} from './vfx_post.js?v=28';
import {
  createVolumetricPlumePool,
  createReentryPlasmaPool,
  createMachConePool,
} from './plume_reentry_shaders.js?v=28';
import {
  createContrailSystem,
  createEventPuffPool,
} from './contrail_smoke_system.js?v=28';
import { loadShockwaveBridge } from './cross_repo_loader.js?v=28';
import { createImpactVfxSystem } from './impact_vfx_system.js?v=28';
import { createDebrisSparksSystem } from './debris_sparks_system.js?v=28';
import { createApogeeAudioEngine } from './audio_engine.js?v=28';
import {
  buildOreshnikMirvPlan,
  createOreshnikMirvPool,
  createCiwsDefenseSystem,
  createTacticalRadarCanvas,
} from './mirv_ciws_system.js?v=28';
import { createApogeeHud } from './hud.js?v=28';
import { createCameraDirector } from './camera_director.js?v=28';

// ============================================================================
// 1. Core Simulation State & Deterministic Capture Mode Detection
// ============================================================================
const searchParams = new URLSearchParams(window.location.search);
let externalCaptureMode = searchParams.get('capture') === '1';
if (externalCaptureMode) {
  document.body.classList.add('capture-mode');
}

const RADAR_MIN_VIEWPORT_PX = 900;
const isRadarViewportAllowed = () => window.innerWidth >= RADAR_MIN_VIEWPORT_PX;
let desktopRadarPref = true;

const DEFAULT_STATE = Object.freeze({
  type: Type.Kinzhal,
  range: 3500,
  targetX: 0,
  targetZ: 3500,
  targetY: 0,
  configuredSpeed: 1.0,
  configuredAcceleration: 1.0,
  arcScale: 1.0,
  arcPattern: 0,
  salvoCount: 3,
  dispersion: 40,
  missChance: 0,
  salvoSeed: 1,
  timeScale: 1.0,
  warhead: WarheadKind.Conventional,
  nuclearTier: 1,
  threatMode: 'kinzhal',
  radarVisible: isRadarViewportAllowed(),
  lightingMood: 'day',
  opticsMode: 'optical',
  camMode: 'overview',
  showIslands: true,
  manualAim: false,
  autoLoop: true,
  paused: false,
  cleared: false,
  wireframe: false,
  autoRotate: true,
});

const state = {
  ...DEFAULT_STATE,
  radarVisible: isRadarViewportAllowed(),
  targetNormal: { x: 0, y: 1, z: 0 },
  elapsed: 0,
  flightDuration: 1,
  missiles: [],
  chartAltData: [],
  chartSpdData: [],
  chartEventMarkers: [],
};

function syncRadarForViewport() {
  state.radarVisible = isRadarViewportAllowed() ? desktopRadarPref : false;
  return state.radarVisible;
}

const AUTO_LOOP_COOLDOWN_SEC = 2.6;
const activeSunDir = SUN_DIR.clone();
const activeSunColorLin = new THREE.Color(1.05, 0.92, 0.78);
const activeAmbientSkyLin = new THREE.Color(0.20, 0.27, 0.38);
let activeMoodCfg = LIGHTING_MOODS.day;

// ============================================================================
// 2. WebGL2 Renderer, 5-Pass Linear HDR Targets & Zero-Feedback-Loop Blits
// ============================================================================
const container = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
renderer.setClearColor(0x060b14, 1);
renderer.toneMapping = THREE.AgXToneMapping; // Linear HDR in offscreen RTs; Pass 5 executes AgX Filmic + TPDF dither
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const smokeScene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  45,
  Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
  1.2,
  120000
);
camera.position.set(1700, 920, 1950);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minPolarAngle = 0.04;
controls.maxPolarAngle = Math.PI * 0.89;
controls.minDistance = 4;
controls.maxDistance = 32000;

let inspectGoalPos = null;
let inspectGoalTarget = null;
let evalCameraFloorHeight = () => 0;

const cameraDirector = createCameraDirector(camera, controls, {
  getFloorHeight: (x, z) => evalCameraFloorHeight(x, z),
  isCaptureMode: () => externalCaptureMode,
});

controls.addEventListener('start', () => {
  inspectGoalPos = null;
  inspectGoalTarget = null;
  if (state.camMode !== 'inspect') {
    cameraDirector.markUserOverride();
  }
});

renderer.domElement.addEventListener('wheel', () => {
  inspectGoalPos = null;
  inspectGoalTarget = null;
  if (state.camMode !== 'inspect') {
    cameraDirector.markUserOverride();
  }
}, { passive: true });

// ============================================================================
// 2b. 60 FPS Free-Flight Camera Navigation (WASD + Q/E + Shift, EN/RU e.code Safe)
// ============================================================================
const FLY_MOVE_CODES = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const FLY_TRACKED_CODES = new Set([...FLY_MOVE_CODES, 'ShiftLeft', 'ShiftRight']);
const flyKeys = new Set();
const _flyVel = new THREE.Vector3();
const _flyDesiredVel = new THREE.Vector3();
const _flyFwd = new THREE.Vector3();
const _flyRight = new THREE.Vector3();
const _flyStep = new THREE.Vector3();
const _flyWorldUp = new THREE.Vector3(0, 1, 0);

let hud = null;

function isFlyInputBlocked(target) {
  const el = target || document.activeElement;
  if (el && (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  )) {
    return true;
  }
  if (hud && typeof hud.isModalOpen === 'function' && hud.isModalOpen()) return true;
  const openOverlay = document.querySelector(
    '.portal-backdrop:not([hidden]), #cpp-modal-backdrop:not([hidden]), #shortcuts-modal-backdrop:not([hidden]), #type-portal-menu:not([hidden]), #links-portal-menu:not([hidden])'
  );
  if (openOverlay) return true;
  return false;
}

function clearFreeFlightInput() {
  flyKeys.clear();
  _flyVel.set(0, 0, 0);
}

window.addEventListener('keydown', (e) => {
  if (!FLY_TRACKED_CODES.has(e.code)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (isFlyInputBlocked(e.target)) return;
  flyKeys.add(e.code);
  if (FLY_MOVE_CODES.has(e.code) && state.camMode !== 'inspect') {
    inspectGoalPos = null;
    inspectGoalTarget = null;
    cameraDirector.markUserOverride();
    if (e.code.startsWith('Arrow')) {
      e.preventDefault();
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (FLY_TRACKED_CODES.has(e.code)) {
    flyKeys.delete(e.code);
  }
});

window.addEventListener('blur', clearFreeFlightInput);

function updateFreeFlight(rawDt) {
  if (state.camMode === 'inspect') {
    _flyVel.set(0, 0, 0);
    return false;
  }
  const dt = Math.min(0.05, Math.max(0.0001, rawDt));

  let fwdInput = 0;
  let rightInput = 0;
  let upInput = 0;
  if (flyKeys.has('KeyW') || flyKeys.has('ArrowUp')) fwdInput += 1;
  if (flyKeys.has('KeyS') || flyKeys.has('ArrowDown')) fwdInput -= 1;
  if (flyKeys.has('KeyD') || flyKeys.has('ArrowRight')) rightInput += 1;
  if (flyKeys.has('KeyA') || flyKeys.has('ArrowLeft')) rightInput -= 1;
  if (flyKeys.has('KeyE')) upInput += 1;
  if (flyKeys.has('KeyQ')) upInput -= 1;

  const hasInput = fwdInput !== 0 || rightInput !== 0 || upInput !== 0;
  if (!hasInput && _flyVel.lengthSq() < 1e-4) {
    _flyVel.set(0, 0, 0);
    return false;
  }

  camera.getWorldDirection(_flyFwd);
  _flyFwd.y = 0;
  if (_flyFwd.lengthSq() < 1e-6) {
    _flyFwd.set(0, 0, -1);
  } else {
    _flyFwd.normalize();
  }
  _flyRight.crossVectors(_flyFwd, _flyWorldUp).normalize();

  _flyDesiredVel.set(0, 0, 0);
  if (hasInput) {
    _flyDesiredVel
      .addScaledVector(_flyFwd, fwdInput)
      .addScaledVector(_flyRight, rightInput);
    _flyDesiredVel.y += upInput;
    const len = _flyDesiredVel.length();
    if (len > 1e-5) _flyDesiredVel.divideScalar(len);

    const distToTarget = camera.position.distanceTo(controls.target);
    const refScale = Math.max(Math.max(0, camera.position.y), distToTarget * 0.45);
    const baseSpeed = Math.max(38.0, Math.min(840.0, 24.0 + refScale * 0.48));
    const boost = (flyKeys.has('ShiftLeft') || flyKeys.has('ShiftRight')) ? 3.0 : 1.0;
    _flyDesiredVel.multiplyScalar(baseSpeed * boost);
  }

  const blend = 1.0 - Math.exp(-(hasInput ? 12.0 : 9.5) * dt);
  _flyVel.lerp(_flyDesiredVel, blend);

  if (_flyVel.lengthSq() < 1e-4) {
    _flyVel.set(0, 0, 0);
    return false;
  }

  _flyStep.copy(_flyVel).multiplyScalar(dt);
  camera.position.add(_flyStep);
  controls.target.add(_flyStep);

  // Enforce solid ocean + volcanic cliff clearance so camera NEVER clips underwater or underground!
  const islandH = state.showIslands && typeof islands.evalIslandHeight === 'function'
    ? islands.evalIslandHeight(camera.position.x, camera.position.z)
    : 0;
  const minCamY = Math.max(3.5, Math.max(0, islandH) + 3.0);
  if (camera.position.y < minCamY) {
    const lift = minCamY - camera.position.y;
    camera.position.y = minCamY;
    controls.target.y += lift;
    if (_flyVel.y < 0) _flyVel.y = 0;
  }
  return true;
}

const drawSize = new THREE.Vector2();
renderer.getDrawingBufferSize(drawSize);
let drawW = Math.max(4, Math.floor(drawSize.x));
let drawH = Math.max(4, Math.floor(drawSize.y));
const VOL_SCALE = drawW > 2000 ? 0.40 : 0.50;

function createSceneDepthTexture(w, h) {
  const dt = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
  dt.minFilter = THREE.NearestFilter;
  dt.magFilter = THREE.NearestFilter;
  dt.wrapS = THREE.ClampToEdgeWrapping;
  dt.wrapT = THREE.ClampToEdgeWrapping;
  return dt;
}

// Pass 1 Target: Full-res HalfFloat RGBA + Hardware Depth24/32
const sceneRT = new THREE.WebGLRenderTarget(drawW, drawH, {
  type: THREE.HalfFloatType,
  format: THREE.RGBAFormat,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  depthBuffer: true,
  stencilBuffer: false,
  generateMipmaps: false,
});
sceneRT.depthTexture = createSceneDepthTexture(drawW, drawH);

// Color-only Full-res HDR Accumulation Target (NO depth attachment -> zero WebGL2 feedback loops!)
const hdrRT = new THREE.WebGLRenderTarget(drawW, drawH, {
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

// Pass 3 Half-res Scissored Volumetric Target (Premultiplied Linear HDR RGBA)
const volRT = new THREE.WebGLRenderTarget(
  Math.max(2, Math.floor(drawW * VOL_SCALE)),
  Math.max(2, Math.floor(drawH * VOL_SCALE)),
  {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  }
);

// Pass 4 Lazy Refraction Source Copy Target (0.0 ms when no shocks/shimmer active)
const sceneCopyRT = new THREE.WebGLRenderTarget(drawW, drawH, {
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

// Shared Post & Bilateral Modules
const blueNoiseTex = buildBlueNoise64Texture();
const noise3D = createSharedNoise3DTexture(64);
const halfDepthPass = createHalfDepthPass(drawW, drawH, VOL_SCALE);
const volCompositeMat = createVolBilateralCompositeMaterial(
  volRT.texture,
  sceneRT.depthTexture,
  halfDepthPass.halfDepthRT.texture
);
const postBloom = createPostBloomPipeline(drawW, drawH, {
  threshold: 1.25,
  knee: 0.55,
  intensity: 0.30,
  exposure: 1.08,
  vignette: 0.10,
});

// Fullscreen Triangle Geometry & Copy Blit Pass
function createFullscreenTriangleGeo() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  return geo;
}

const fsTriGeo = createFullscreenTriangleGeo();
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const blitMat = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: THREE.NoBlending,
  uniforms: { uSrcTex: { value: null } },
  vertexShader: /* glsl */ `
    out vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    in vec2 vUv;
    out vec4 fragColor;
    uniform sampler2D uSrcTex;
    void main() {
      fragColor = texture(uSrcTex, vUv);
    }
  `,
});
const blitScene = new THREE.Scene();
const blitMesh = new THREE.Mesh(fsTriGeo, blitMat);
blitMesh.frustumCulled = false;
blitScene.add(blitMesh);

const volCompositeScene = new THREE.Scene();
const volCompositeMesh = new THREE.Mesh(fsTriGeo, volCompositeMat);
volCompositeMesh.frustumCulled = false;
volCompositeScene.add(volCompositeMesh);

function blitTarget(srcTex, dstRT) {
  const prevRT = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  blitMat.uniforms.uSrcTex.value = srcTex;
  renderer.setRenderTarget(dstRT);
  renderer.render(blitScene, orthoCam);
  renderer.setRenderTarget(prevRT);
  renderer.autoClear = prevAutoClear;
}

// ============================================================================
// 3. PMREM Studio + Twilight Environment & Calibrated Lighting Rig
// ============================================================================
function buildEnvironmentMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0a1422);

  const domeGeo = new THREE.SphereGeometry(20, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      out vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec3 vDir;
      out vec4 fragColor;
      void main() {
        float h = vDir.y;
        vec3 zenith = vec3(0.05, 0.11, 0.24);
        vec3 mid = vec3(0.16, 0.28, 0.42);
        vec3 horizon = vec3(0.32, 0.42, 0.54);
        vec3 sea = vec3(0.03, 0.07, 0.12);
        vec3 col = h >= 0.0
          ? mix(horizon, mix(mid, zenith, smoothstep(0.12, 0.78, h)), smoothstep(0.0, 0.32, h))
          : mix(horizon * 0.42, sea, smoothstep(0.0, -0.45, h));
        vec3 sunDir = normalize(vec3(0.55, 0.28, 0.78));
        float s = pow(max(dot(vDir, sunDir), 0.0), 18.0);
        col += vec3(1.85, 1.32, 0.88) * s * 1.35;
        fragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const softboxGeos = [];
  const softboxMats = [];
  const addSoftbox = (hex, intensity, pos, rot, sx, sy) => {
    const g = new THREE.PlaneGeometry(sx, sy);
    const c = new THREE.Color(hex).multiplyScalar(intensity);
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      uniforms: { uCol: { value: c } },
      vertexShader: /* glsl */ `
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uCol;
        out vec4 fragColor;
        void main() {
          fragColor = vec4(uCol, 1.0);
        }
      `,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    envScene.add(mesh);
    softboxGeos.push(g);
    softboxMats.push(m);
  };
  addSoftbox(0xfff1dc, 3.4, [8, 6, 9], [-0.45, 0.65, 0], 10, 3.5);
  addSoftbox(0x9bd6ff, 2.6, [-9, 4, -7], [0.35, -2.2, 0], 12, 3.0);
  addSoftbox(0xe2f0ff, 2.2, [0, 12, 0], [Math.PI / 2, 0, 0], 10, 1.6);
  addSoftbox(0xffa968, 1.1, [0, -7, 6], [-Math.PI / 2, 0, 0], 14, 4.0);

  const rt = pmrem.fromScene(envScene, 0.035);
  domeGeo.dispose();
  domeMat.dispose();
  softboxGeos.forEach((g) => g.dispose());
  softboxMats.forEach((m) => m.dispose());
  pmrem.dispose();
  return rt.texture;
}

scene.environment = buildEnvironmentMap();

const hemiLight = new THREE.HemisphereLight(0x78a4d2, 0x0f1a28, 0.64);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffe2c0, 2.48);
keyLight.position.copy(SUN_DIR).multiplyScalar(2800);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x72c2ff, 1.72);
rimLight.position.set(-1400, 760, 1600);
scene.add(rimLight);

const underFill = new THREE.DirectionalLight(0x1f3b58, 0.28);
underFill.position.set(0, -500, 300);
scene.add(underFill);

// Dynamic scene point-light synced to brightest active detonation flash
const dynamicBlastLight = new THREE.PointLight(0xffb454, 0, 1400, 1.35);
scene.add(dynamicBlastLight);

// Dedicated cold-studio lighting rig for Model 3D Inspect mode
const inspectRig = new THREE.Group();
inspectRig.visible = false;
const inspectKey = new THREE.DirectionalLight(0xfff2dc, 3.2);
inspectKey.position.set(12, 14, 16);
const inspectRim = new THREE.DirectionalLight(0x6ecbff, 2.5);
inspectRim.position.set(-14, 6, -12);
const inspectBack = new THREE.DirectionalLight(0xd8e4f0, 1.15);
inspectBack.position.set(6, -6, -15);
inspectRig.add(inspectKey, inspectRim, inspectBack);
scene.add(inspectRig);

// Studio Backdrop Dome + Subtle Turntable Calibration Disc (Model 3D mode)
const studioDome = new THREE.Mesh(
  new THREE.SphereGeometry(220, 40, 24),
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      out vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec3 vDir;
      out vec4 fragColor;
      void main() {
        float y = clamp(vDir.y, -1.0, 1.0);
        vec3 base = vec3(0.004, 0.006, 0.011);
        vec3 mid = vec3(0.013, 0.019, 0.029);
        vec3 glow = vec3(0.028, 0.042, 0.064);
        float band = exp(-pow((y + 0.02) * 3.2, 2.0));
        vec3 col = mix(base, mid, smoothstep(-0.7, 0.25, y)) + glow * band * 0.56;
        fragColor = vec4(col, 1.0);
      }
    `,
  })
);
studioDome.visible = false;
scene.add(studioDome);

const inspectFloor = new THREE.Mesh(
  new THREE.CircleGeometry(18, 96),
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      out vec4 fragColor;
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        float disc = smoothstep(1.0, 0.05, r);
        vec3 col = vec3(0.012, 0.018, 0.028) * disc * 0.65;
        float ring1 = smoothstep(0.006, 0.0012, abs(r - 0.35));
        float ring2 = smoothstep(0.006, 0.0012, abs(r - 0.62));
        float ring3 = smoothstep(0.005, 0.0012, abs(r - 0.88));
        float ang = atan(vUv.y, vUv.x);
        float ticks = step(0.94, abs(cos(ang * 18.0))) * smoothstep(0.014, 0.002, abs(r - 0.62));
        float lines = (ring1 * 0.38 + ring2 * 0.66 + ring3 * 0.26 + ticks * 0.58) * disc;
        float axisX = smoothstep(0.0025, 0.0005, abs(vUv.x)) * smoothstep(0.92, 0.12, r) * 0.22;
        float axisY = smoothstep(0.0025, 0.0005, abs(vUv.y)) * smoothstep(0.92, 0.12, r) * 0.22;
        col += vec3(0.32, 0.50, 0.68) * (lines + axisX + axisY) * 0.45;
        float alpha = clamp(disc * 0.58 + lines * 0.45, 0.0, 0.82);
        fragColor = vec4(col, alpha);
      }
    `,
  })
);
inspectFloor.rotation.x = -Math.PI / 2;
inspectFloor.position.y = -3.0;
inspectFloor.visible = false;
scene.add(inspectFloor);

// ============================================================================
// 4. World Systems: Sky-to-Space, 6-Octave Polar Ocean, Cliffs, Frigate, Battery, Barge
// ============================================================================
const atmosphere = createAtmosphereSystem({ sunDir: SUN_DIR });
scene.add(atmosphere.skyDome);

const ocean = createOceanSystem(noise3D, DEFAULT_ISLAND_SPECS);
scene.add(ocean.mesh);

const islands = createSculptedIslands(DEFAULT_ISLAND_SPECS);
scene.add(islands.group);
evalCameraFloorHeight = (x, z) => (
  state.showIslands && typeof islands.evalIslandHeight === 'function'
    ? Math.max(0, islands.evalIslandHeight(x, z))
    : 0
);

// Admiral Gorshkov Launch Frigate (Strike Modes ONLY)
const frigateHolder = new THREE.Group();
frigateHolder.name = 'FrigateHolder';
let activeFrigate = createFallbackFrigate();
frigateHolder.add(activeFrigate.group);
scene.add(frigateHolder);

let resolveFrigateReady;
const frigateReadyPromise = new Promise((resolve) => {
  resolveFrigateReady = resolve;
});

new GLTFLoader().load(
  './assets/models/warship-cruiser.glb',
  (gltf) => {
    const enhanced = enhanceFrigateGLB(gltf.scene);
    const oldFrigate = activeFrigate;
    frigateHolder.remove(oldFrigate.group);
    oldFrigate.dispose();
    activeFrigate = enhanced;
    if (typeof activeFrigate.setLightingMood === 'function') {
      activeFrigate.setLightingMood(state.lightingMood);
    }
    frigateHolder.add(activeFrigate.group);
    resolveFrigateReady(true);
  },
  undefined,
  () => {
    resolveFrigateReady(false);
  }
);

// Coastal Concrete M903 Patriot & Pantsir-S1 Battery Sites (Air-Defense Modes ONLY)
const patriotBattery = createPatriotBatterySite(Type.Patriot, 0);
patriotBattery.group.visible = false;
scene.add(patriotBattery.group);

const pantsirBattery = createPatriotBatterySite(Type.Pantsir, 0);
pantsirBattery.group.visible = false;
scene.add(pantsirBattery.group);

function getActiveBattery() {
  return state.type === Type.Pantsir ? pantsirBattery : patriotBattery;
}

// Moored Naval Target Vessel (Strike Modes on Sea)
const targetVessel = createNavalTargetVessel({ x: state.targetX, z: state.targetZ, yaw: 0.25 });
scene.add(targetVessel.group);

// Anti-aliased Shader Tactical Reticles (Zero MeshBasicMaterial)
function createTacticalRingMesh(radius, colorHex, opacity = 0.85) {
  const geo = new THREE.PlaneGeometry(radius * 2.2, radius * 2.2);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex).multiplyScalar(1.35) },
      uOpacity: { value: opacity },
      uPulse: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      out vec4 fragColor;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPulse;
      void main() {
        float r = length(vUv);
        float outer = exp(-pow((r - 0.78 * uPulse) / 0.045, 2.0));
        float inner = exp(-pow((r - 0.30) / 0.038, 2.0)) * 0.75;
        float crossH = (exp(-pow(vUv.y / 0.018, 2.0)) + exp(-pow(vUv.x / 0.018, 2.0)))
                     * smoothstep(0.36, 0.44, r) * (1.0 - smoothstep(0.68, 0.74, r)) * 0.55;
        float a = clamp((outer + inner + crossH) * uOpacity * (1.0 - smoothstep(0.92, 1.0, r)), 0.0, 0.95);
        if (a < 0.00008) discard;
        fragColor = vec4(uColor, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 8;
  return mesh;
}

const targetReticle = createTacticalRingMesh(34, 0xff4c6a, 0.72);
scene.add(targetReticle);

const aimReticle = createTacticalRingMesh(26, 0xff923c, 0.92);
aimReticle.visible = false;
scene.add(aimReticle);

const aimPreviewLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.65 })
);
aimPreviewLine.visible = false;
scene.add(aimPreviewLine);

function alignObjectToNormal(obj, normalVec) {
  const n = new THREE.Vector3(normalVec.x, normalVec.y, normalVec.z).normalize();
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
}

// ============================================================================
// 5. Wave-E Pooled Volumetric Flight, MIRV, CIWS, Spatial Audio & Impact VFX Systems
// ============================================================================
const MAX_PLUME_SLOTS = 32;
const plumePool = createVolumetricPlumePool(noise3D, blueNoiseTex, MAX_PLUME_SLOTS);
const plasmaPool = createReentryPlasmaPool(noise3D, blueNoiseTex, 8);
const machConePool = createMachConePool(noise3D, blueNoiseTex, 12);
const contrailSystem = createContrailSystem(noise3D, 56);
const eventPuffPool = createEventPuffPool(noise3D, 128);

// Procedural Spatial Physics Audio (polite opt-in: defaults OFF, 0 AudioContext before user gesture!)
const audioEngine = createApogeeAudioEngine({ seed: 0x2027a90e });

// Oreshnik 6-Warhead Hypersonic MIRV Pool, 30 mm Rotary CIWS & AN/MPQ-65 PPI Radar Scope
const mirvPool = createOreshnikMirvPool({ maxWarheads: 36 });
const ciwsSystem = createCiwsDefenseSystem({ engageRangeM: 950, rpm: 3800 });
const tacticalRadarEl = document.getElementById('tactical-radar-canvas');
const tacticalRadar = tacticalRadarEl ? createTacticalRadarCanvas(tacticalRadarEl, { size: 156 }) : null;

const _camRightScratch = new THREE.Vector3(1, 0, 0);
function getCameraRightVec() {
  camera.updateMatrixWorld();
  _camRightScratch.setFromMatrixColumn(camera.matrixWorld, 0);
  if (_camRightScratch.lengthSq() > 1e-6) _camRightScratch.normalize();
  else _camRightScratch.set(1, 0, 0);
  return _camRightScratch;
}

// Load live Shockwave v23 pure-leaf runtime bridge BEFORE GPU warm-up & rAF start (zero first-impact stall!)
const crossBridgeResult = await loadShockwaveBridge({ version: '23', timeoutMs: 2600 });
const shockwaveBridge = crossBridgeResult.linked ? crossBridgeResult.bridge : null;
const isShockwaveLinked = Boolean(
  crossBridgeResult.linked &&
  shockwaveBridge &&
  typeof shockwaveBridge.createShockwaveImpactEngine === 'function'
);

const crossLinkState = {
  linked: isShockwaveLinked,
  mode: isShockwaveLinked ? crossBridgeResult.mode : 'offline-fallback',
  sourceUrl: isShockwaveLinked ? crossBridgeResult.sourceUrl : null,
  bridgeVersion: isShockwaveLinked
    ? (shockwaveBridge.SHOCKWAVE_BRIDGE_VERSION || '23.0')
    : null,
  bridgeRepo: isShockwaveLinked
    ? (shockwaveBridge.SHOCKWAVE_BRIDGE_REPO || 'iddictive/Shockwave')
    : null,
  activeEngine: isShockwaveLinked ? 'shockwave-live' : 'local-fallback',
  impactsDriven: 0,
};

function getCrossLinkStatus() {
  return {
    linked: crossLinkState.linked,
    mode: crossLinkState.mode,
    sourceUrl: crossLinkState.sourceUrl,
    bridgeVersion: crossLinkState.bridgeVersion,
    bridgeRepo: crossLinkState.bridgeRepo,
    activeEngine: crossLinkState.activeEngine,
    impactsDriven: crossLinkState.impactsDriven,
    hasActiveSeaSplash: typeof impactVfx?.hasActiveSeaSplash === 'function'
      ? impactVfx.hasActiveSeaSplash()
      : false,
  };
}

// Live Shockwave v23 engine (including Baker-shot sea water columns!) when linked; local fallback offline
const impactVfx = isShockwaveLinked
  ? shockwaveBridge.createShockwaveImpactEngine(renderer, noise3D, {
      blueNoiseTex,
      humidity: 0.82,
      enableSparks: true,
      enableStreamers: true,
      enableFocusedLance: true,
      enableSeaSplash: true,
    })
  : createImpactVfxSystem(noise3D, blueNoiseTex);

function spawnImpactBlast(blastOpts) {
  crossLinkState.impactsDriven++;
  return impactVfx.spawnBlast(blastOpts);
}

const debrisSparks = createDebrisSparksSystem();

impactVfx.setSunLighting(activeSunDir, activeSunColorLin, activeAmbientSkyLin);
scene.add(impactVfx.group);
scene.add(debrisSparks.group);
scene.add(mirvPool.group);
scene.add(ciwsSystem.group);
smokeScene.add(contrailSystem.group);
smokeScene.add(eventPuffPool.group);

function applyLightingMood(mood, { resetIris = false } = {}) {
  const { key, cfg } = resolveLightingMood(mood);
  state.lightingMood = key;
  activeMoodCfg = cfg;
  activeSunDir.copy(cfg.sunDir);
  activeSunColorLin.copy(cfg.sunColorLin);
  activeAmbientSkyLin.copy(cfg.ambientSkyLin);

  keyLight.position.copy(cfg.sunDir).multiplyScalar(2800);
  keyLight.color.setHex(cfg.keyColorHex);
  keyLight.intensity = cfg.keyIntensity;
  hemiLight.color.setHex(cfg.hemiSky);
  hemiLight.groundColor.setHex(cfg.hemiGround);
  hemiLight.intensity = state.camMode === 'inspect' ? 0.44 : cfg.hemiIntensity;
  rimLight.color.setHex(cfg.rimColorHex);
  rimLight.intensity = cfg.rimIntensity;
  underFill.color.setHex(cfg.underFillHex);
  underFill.intensity = cfg.underFillIntensity;

  atmosphere.setLightingMood(key);
  ocean.setLightingMood(key);
  islands.setLightingMood(key);
  targetVessel.setLightingMood(key);
  patriotBattery.setLightingMood(key);
  pantsirBattery.setLightingMood(key);
  if (activeFrigate && typeof activeFrigate.setLightingMood === 'function') {
    activeFrigate.setLightingMood(key);
  }
  impactVfx.setSunLighting(cfg.sunDir, cfg.sunColorLin, cfg.ambientSkyLin);
  if (resetIris && typeof postBloom.resetExposure === 'function') {
    postBloom.resetExposure(cfg.exposureBias);
  }
  return key;
}

function applyOpticsMode(mode) {
  const normalized = postBloom.setOpticsMode(mode);
  state.opticsMode = normalized;
  return normalized;
}

function updateCiwsMountsForAzimuth(threatAz) {
  const rightX = Math.cos(threatAz);
  const rightZ = -Math.sin(threatAz);
  const fwdX = Math.sin(threatAz);
  const fwdZ = Math.cos(threatAz);
  const padY = COASTAL_BATTERY_SITE.patriot.padTopY;
  ciwsSystem.setMounts([
    {
      id: 'ciws_port',
      pos: { x: -rightX * 13.5 + fwdX * 9.5, y: padY + 4.4, z: -rightZ * 13.5 + fwdZ * 9.5 },
      kind: 'battery',
      rpm: 4000,
    },
    {
      id: 'ciws_stbd',
      pos: { x: rightX * 13.5 + fwdX * 9.5, y: padY + 4.4, z: rightZ * 13.5 + fwdZ * 9.5 },
      kind: 'battery',
      rpm: 3600,
    },
  ]);
}

function maybeApplyBargeDamage(hitPos, yieldScale = 1.0, seed = 1) {
  if (isAirDefense(state.type) || state.targetY > 2.5 || !hitPos) return false;
  const dist = Math.hypot(hitPos.x - state.targetX, hitPos.z - state.targetZ);
  const dmgRadius = Math.max(95, 120 * Math.sqrt(Math.max(0.4, yieldScale)));
  if (dist > dmgRadius) return false;
  targetVessel.applyImpactDamage(hitPos, yieldScale, seed);
  audioEngine.triggerImpact({
    kind: 'barge',
    pos: hitPos,
    cameraPos: camera.position,
    cameraRight: getCameraRightVec(),
    scale: Math.min(1.6, Math.max(0.6, yieldScale)),
    seed: (seed ^ 0x51a3) >>> 0,
  });
  return true;
}

const salvoGroup = new THREE.Group();
salvoGroup.name = 'SalvoGroup';
scene.add(salvoGroup);

const trajectoryLinesGroup = new THREE.Group();
trajectoryLinesGroup.name = 'OverviewTrajectoryWires';
scene.add(trajectoryLinesGroup);

const inspectGroup = new THREE.Group();
inspectGroup.name = 'Model3DInspectGroup';
inspectGroup.visible = false;
scene.add(inspectGroup);

let inspectAirframe = null;

// Live 3D World OBB State for Spatial Diffraction & Confinement
let currentWorldObbs = [];
let packedWorldObbs = packObbsToUniforms([], MAX_WORLD_OBBS);

function refreshWorldObbs(focusPos = null) {
  const airDef = isAirDefense(state.type);
  const batteryAz = Math.atan2(state.targetX, state.targetZ);
  currentWorldObbs = getWorldObstacleObbs(airDef ? 'air_defense' : 'strike', {
    launchPos: { x: 0, y: 0, z: 0 },
    targetPos: { x: state.targetX, y: 0, z: state.targetZ },
    shipYaw: 0,
    targetYaw: 0.25,
    batteryAzimuth: batteryAz,
    showIslands: state.showIslands,
    islandSpecs: DEFAULT_ISLAND_SPECS,
    focusPos: focusPos || { x: state.targetX, y: 0, z: state.targetZ },
    maxObbs: MAX_WORLD_OBBS,
  });
  packedWorldObbs = packObbsToUniforms(currentWorldObbs, MAX_WORLD_OBBS);
}

// ============================================================================
// 6. Scenario Builder (High-Craft Airframes, Sequential Salvo, APN/ZEM, Cluster 16)
// ============================================================================
function makeVariation(index) {
  const v = defaultVariation();
  v.configuredSpeed = state.configuredSpeed;
  v.configuredAcceleration = state.configuredAcceleration;
  v.arcScale = state.arcScale;
  v.arcPattern = state.arcPattern;
  v.cluster = state.warhead === WarheadKind.Cluster;
  v.approachSeed = index === 0 ? 0x2468ace1 : ((0x9e3779b9 * (index + 1)) >>> 0);
  v.speedScale = 0.96 + (index % 3) * 0.03;
  v.rampScale = 0.98 + ((index + 1) % 3) * 0.02;
  return v;
}

function getStart() {
  return isAirDefense(state.type)
    ? { x: 0, y: COASTAL_BATTERY_SITE.patriot.padTopY, z: 0 }
    : { x: 0, y: 8.4, z: 0 };
}

function getTarget() {
  return { x: state.targetX, y: state.targetY, z: state.targetZ };
}

function disposeSalvoMissiles() {
  for (const m of state.missiles) {
    if (m.airframe) m.airframe.dispose();
    if (m.threatAirframe) m.threatAirframe.dispose();
    if (m.stage1Visual) m.stage1Visual.dispose();
    if (m.clusterPool) m.clusterPool.dispose();
  }
  salvoGroup.clear();

  trajectoryLinesGroup.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  trajectoryLinesGroup.clear();
}

function samplePath(path, tSec) {
  if (!path || path.length === 0) {
    return {
      pos: getStart(),
      vel: { x: 0, y: 1, z: 0 },
      motorOn: false,
      diverting: false,
      divertExhaust: { x: 0, y: 0, z: 0 },
      lateralG: 0,
      evading: false,
    };
  }
  if (tSec <= path[0].t) return path[0];
  const last = path[path.length - 1];
  if (tSec >= last.t) return last;
  let lo = 0;
  let hi = path.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid].t <= tSec) lo = mid;
    else hi = mid;
  }
  const a = path[lo];
  const b = path[hi];
  const u = (tSec - a.t) / Math.max(1e-5, b.t - a.t);
  return {
    pos: {
      x: a.pos.x + (b.pos.x - a.pos.x) * u,
      y: a.pos.y + (b.pos.y - a.pos.y) * u,
      z: a.pos.z + (b.pos.z - a.pos.z) * u,
    },
    vel: {
      x: a.vel.x + (b.vel.x - a.vel.x) * u,
      y: a.vel.y + (b.vel.y - a.vel.y) * u,
      z: a.vel.z + (b.vel.z - a.vel.z) * u,
    },
    motorOn: a.motorOn !== false,
    diverting: Boolean(a.diverting || b.diverting),
    divertExhaust: a.diverting ? a.divertExhaust : (b.diverting ? b.divertExhaust : { x: 0, y: 0, z: 0 }),
    lateralG: (a.lateralG || 0) + ((b.lateralG || 0) - (a.lateralG || 0)) * u,
    evading: Boolean(a.evading || b.evading),
  };
}

function getModelSpecs() {
  if (state.type === Type.Patriot) {
    const buf = buildPatriotVisualBuffers();
    return {
      tris: Math.round(buf.positions.length / 9),
      length: patriotVisualSpec.noseZ - patriotVisualSpec.tailZ,
      bodyRadius: patriotVisualSpec.bodyRadius,
      outerRadius: patriotVisualSpec.outerRadius,
    };
  }
  const buf = buildGeometryBuffers(state.type);
  return {
    tris: Math.round(buf.positions.length / 9),
    length: noseTip(state.type) - tailTip(state.type),
    bodyRadius: bodyRadius(state.type),
    outerRadius: outerRadius(state.type),
  };
}

function rebuildInspectAirframe() {
  if (inspectAirframe) {
    inspectGroup.remove(inspectAirframe.group);
    inspectAirframe.dispose();
    inspectAirframe = null;
  }
  // Cold studio default (uHeat = 0.0) with deployed cruise wings & smooth 32-seg lathe!
  inspectAirframe = createHighCraftMissile(state.type, {
    wireframe: state.wireframe,
    initialHeat: 0.0,
    scale: 1.0,
    stowedWings: false,
  });
  // Center exact bounding sphere at turntable origin (0, 0, 0) so Patriot/Oreshnik spin centered!
  inspectAirframe.group.position.copy(inspectAirframe.boundingCenter).negate();
  inspectGroup.rotation.set(0, 0, 0);
  inspectGroup.add(inspectAirframe.group);
}

function createSlipstreamTracker() {
  return {
    initialized: false,
    smoothDir: new THREE.Vector3(0, 1, 0),
    smoothAccelPerp: new THREE.Vector3(0, 0, 0),
    prevVel: new THREE.Vector3(0, 0, 0),
    outAxis: new THREE.Vector3(0, 1, 0),
    outBend: new THREE.Vector3(0, 0, 0),
  };
}

function resetSlipstreamTracker(tr) {
  if (!tr) return;
  tr.initialized = false;
  tr.smoothDir.set(0, 1, 0);
  tr.smoothAccelPerp.set(0, 0, 0);
  tr.prevVel.set(0, 0, 0);
  tr.outAxis.set(0, 1, 0);
  tr.outBend.set(0, 0, 0);
}

const _slipTargetDir = new THREE.Vector3();
const _slipVelDir = new THREE.Vector3();
const _slipAccel = new THREE.Vector3();
const _slipLag = new THREE.Vector3();

/**
 * Physically damped aerodynamic slipstream/wake direction & centrifugal curvature tracker.
 * Prevents rigid "magnet-glued" flame snapping on micro-vibrations, high-G turns & pivots:
 * bright nozzle throat stays locked to the nozzle lip while downstream exhaust flows smoothly
 * along the lagged aerodynamic slipstream and curves into the true flight path.
 */
function updateSlipstream(tr, vel, fwd, simDt, tauWake = 0.12) {
  const spd = Math.hypot(vel.x, vel.y, vel.z);
  if (spd > 15.0) {
    _slipVelDir.set(vel.x / spd, vel.y / spd, vel.z / spd);
    const velBlend = Math.min(1.0, (spd - 15.0) / 45.0);
    _slipTargetDir.copy(fwd).lerp(_slipVelDir, velBlend);
    if (_slipTargetDir.lengthSq() > 1e-8) _slipTargetDir.normalize();
    else _slipTargetDir.copy(_slipVelDir);
  } else {
    _slipTargetDir.copy(fwd);
    if (_slipTargetDir.lengthSq() > 1e-8) _slipTargetDir.normalize();
    else _slipTargetDir.set(0, 1, 0);
  }

  if (!tr.initialized) {
    tr.smoothDir.copy(_slipTargetDir);
    tr.prevVel.set(vel.x, vel.y, vel.z);
    tr.smoothAccelPerp.set(0, 0, 0);
    tr.outAxis.copy(_slipTargetDir);
    tr.outBend.set(0, 0, 0);
    tr.initialized = true;
    return tr;
  }

  if (simDt > 1e-5) {
    const invDt = 1.0 / simDt;
    const ax = (vel.x - tr.prevVel.x) * invDt;
    const ay = (vel.y - tr.prevVel.y) * invDt;
    const az = (vel.z - tr.prevVel.z) * invDt;
    const aAlong = ax * _slipTargetDir.x + ay * _slipTargetDir.y + az * _slipTargetDir.z;
    _slipAccel.set(
      ax - aAlong * _slipTargetDir.x,
      ay - aAlong * _slipTargetDir.y,
      az - aAlong * _slipTargetDir.z
    );
    const aMag = _slipAccel.length();
    if (aMag > 600.0) {
      _slipAccel.multiplyScalar(600.0 / aMag);
    }
    const alphaAcc = 1.0 - Math.exp(-simDt / 0.08);
    tr.smoothAccelPerp.lerp(_slipAccel, alphaAcc);
    tr.prevVel.set(vel.x, vel.y, vel.z);

    const alphaDir = 1.0 - Math.exp(-simDt / Math.max(0.05, tauWake));
    tr.smoothDir.lerp(_slipTargetDir, alphaDir);
    if (tr.smoothDir.lengthSq() > 1e-8) tr.smoothDir.normalize();
    else tr.smoothDir.copy(_slipTargetDir);
  }

  // Blend damped wake inertia (72%) lightly with true velocity tangent (28%).
  tr.outAxis.copy(tr.smoothDir).lerp(_slipTargetDir, 0.28);
  if (tr.outAxis.lengthSq() > 1e-8) tr.outAxis.normalize();
  else tr.outAxis.copy(_slipTargetDir);

  // Safeguard max angular divergence from fuselage nozzle axis (<= 24 deg) during sharp cold-launch pivots.
  const cosAngle = tr.outAxis.dot(fwd);
  const minCos = 0.9135; // cos(24 deg)
  if (cosAngle < minCos) {
    const tClamp = Math.min(1.0, (minCos - cosAngle) / Math.max(1e-4, 1.0 - cosAngle));
    tr.outAxis.lerp(fwd, tClamp).normalize();
  }

  // Real curved wake deflection along the past flight path (+a_perp / targetDir - smoothDir):
  // curves the flame tail gracefully INTO the curved smoke contrail during high-G turns & pivots!
  _slipLag.subVectors(_slipTargetDir, tr.smoothDir);
  const lagAlong = _slipLag.dot(tr.outAxis);
  _slipLag.addScaledVector(tr.outAxis, -lagAlong);

  const accAlong = tr.smoothAccelPerp.dot(tr.outAxis);
  _slipAccel.copy(tr.smoothAccelPerp).addScaledVector(tr.outAxis, -accAlong);
  const accGain = 0.22 / Math.max(spd, 140.0);

  tr.outBend.copy(_slipLag).multiplyScalar(1.35).addScaledVector(_slipAccel, accGain);
  const bendMag = tr.outBend.length();
  if (bendMag > 0.26) {
    tr.outBend.multiplyScalar(0.26 / bendMag);
  }
  return tr;
}

function resetMissileRuntimeFlags() {
  mirvPool.resetRuntime();
  ciwsSystem.resetRuntime();
  targetVessel.resetDamage();
  patriotBattery.resetDamage();
  pantsirBattery.resetDamage();
  if (typeof postBloom.resetExposure === 'function') {
    postBloom.resetExposure(activeMoodCfg.exposureBias);
  }
  for (const m of state.missiles) {
    m.launched = false;
    m.exploded = false;
    m.threatImpacted = false;
    m.ciwsKilled = false;
    m.ciwsKillTime = 0;
    m.ciwsKillPos = null;
    m.mirvSplitTriggered = false;
    m.mirvAllImpacted = false;
    m.vlsSteamSpawned = false;
    m.pivotJetWasActive = false;
    m.stageSeparated = false;
    m.stage1Body = null;
    m.reentryHeat = 0.0;
    m.ablativeAccum = 0.0;
    m.prevVel = null;
    resetSlipstreamTracker(m.slipstream);
    resetSlipstreamTracker(m.threatSlipstream);
    m.clusterSplitTriggered = false;
    if (m.airframe) {
      m.airframe.group.visible = false;
      m.airframe.setHeat(0.0);
      m.airframe.setStageSeparated(false);
      if (state.type === Type.Kalibr) m.airframe.setWingDeploy(0.0);
    }
    if (m.threatAirframe) {
      m.threatAirframe.group.visible = false;
      m.threatAirframe.setHeat(0.0);
    }
    if (m.stage1Visual) {
      m.stage1Visual.group.visible = false;
    }
    if (m.clusterPool) {
      m.clusterPool.hideAll();
    }
    if (m.clusterDarts) {
      for (const d of m.clusterDarts) d.exploded = false;
    }
    if (m.acmPulses) {
      for (const p of m.acmPulses) {
        p._wispSpawned = false;
        p._audioTriggered = false;
      }
    }
  }
}

const recentNuclearBlasts = [];

function clearAllVfx() {
  plumePool.clear();
  plasmaPool.clear();
  machConePool.clear();
  contrailSystem.clear();
  eventPuffPool.clear();
  impactVfx.clear();
  debrisSparks.clear();
  mirvPool.resetRuntime();
  ciwsSystem.resetRuntime();
  audioEngine.cancelPending();
  ocean.setSkimWakes([]);
  recentNuclearBlasts.length = 0;
  dynamicBlastLight.intensity = 0;
}

function precomputeCharts() {
  if (!state.missiles.length) {
    state.chartAltData = [];
    state.chartSpdData = [];
    state.chartEventMarkers = [];
    return;
  }
  const lead = state.missiles[0];
  const N = 96;
  const alts = [];
  const spds = [];
  const markers = [];

  if (lead.airDef && lead.samPath && lead.samPath.length) {
    const totalDur = Math.max(0.1, lead.intercepted ? lead.samEndTime : lead.threatDur);
    for (let i = 0; i <= N; ++i) {
      const tSec = (i / N) * totalDur;
      if (tSec < lead.launchDelay) {
        alts.push(lead.padTopY || 6.2);
        spds.push(0);
      } else {
        const s = samplePath(lead.samPath, Math.min(tSec, lead.samEndTime));
        alts.push(Math.max(0, s.pos.y));
        spds.push(tSec <= lead.samEndTime ? mag(s.vel) : 0);
      }
    }
    if (lead.launchDelay > 0.02 && lead.launchDelay < totalDur) {
      markers.push({ progress: lead.launchDelay / totalDur, label: 'Launch' });
    }
    if (lead.samEndTime < totalDur * 0.99) {
      markers.push({ progress: lead.samEndTime / totalDur, label: lead.intercepted ? 'H2K' : 'Overshoot' });
    }
  } else {
    const start = lead.launchOrigin;
    const mTarget = lead.missileTarget;
    const effDur = Math.max(0.05, lead.effectiveDur);
    const fullDur = Math.max(0.05, lead.dur);
    const dt = effDur / N;
    let prev = start;
    for (let i = 0; i <= N; ++i) {
      const tSec = i * dt;
      if (lead.mirvPlan && tSec >= lead.mirvPlan.tSplit) {
        const rvSt = lead.mirvPlan.sampleWarhead(0, tSec);
        alts.push(Math.max(0, rvSt.pos.y));
        spds.push(rvSt.speed);
        prev = rvSt.pos;
        continue;
      }
      const u = Math.min(1, tSec / fullDur);
      const p = position(state.type, start, mTarget, u, fullDur, lead.variation);
      alts.push(Math.max(0, p.y));
      spds.push(i === 0 ? 0 : mag(sub(p, prev)) / Math.max(1e-4, dt));
      prev = p;
    }
    if (state.type === Type.Kalibr) {
      const ignSec = kalibrLaunchDuration(lead.variation);
      if (ignSec < effDur) markers.push({ progress: ignSec / effDur, label: 'Ignition' });
    } else if (state.type === Type.Oreshnik) {
      const st = computeOreshnikStageState(0, fullDur, lead.variation);
      if (st.tSep < effDur) markers.push({ progress: st.tSep / effDur, label: 'Stage 1' });
      if (lead.mirvPlan && lead.mirvPlan.tSplit < effDur) {
        markers.push({ progress: lead.mirvPlan.tSplit / effDur, label: 'MIRV' });
      } else if (st.tBurnout < effDur) {
        markers.push({ progress: st.tBurnout / effDur, label: 'MECO' });
      }
    } else if (state.warhead === WarheadKind.Cluster && lead.clusterSplitSec > 0 && lead.clusterSplitSec < effDur) {
      markers.push({ progress: lead.clusterSplitSec / effDur, label: 'Cluster' });
    }
  }

  state.chartAltData = alts;
  state.chartSpdData = spds;
  state.chartEventMarkers = markers;
}

function rebuildScenario(reframeCamera = false) {
  disposeSalvoMissiles();
  mirvPool.clear();
  clearAllVfx();
  targetVessel.resetDamage();
  patriotBattery.resetDamage();
  pantsirBattery.resetDamage();
  if (typeof postBloom.resetExposure === 'function') {
    postBloom.resetExposure(activeMoodCfg.exposureBias);
  }
  state.missiles = [];
  state.elapsed = 0;
  state.cleared = false;

  const target = getTarget();
  const airDef = isAirDefense(state.type);
  const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];

  // Align coastal Air-Defense battery azimuth & twin 30 mm CIWS mounts toward threat direction
  const threatAz = Math.atan2(target.x, target.z);
  patriotBattery.setThreatAzimuth(threatAz);
  pantsirBattery.setThreatAzimuth(threatAz);
  updateCiwsMountsForAzimuth(threatAz);

  // Position naval target vessel & tactical target reticle
  targetVessel.setPosition(target.x, 0, target.z, 0.25);
  const tn = state.targetNormal || { x: 0, y: 1, z: 0 };
  targetReticle.position.set(
    target.x + tn.x * 0.6,
    Math.max(0.8, target.y) + tn.y * 0.6,
    target.z + tn.z * 0.6
  );
  alignObjectToNormal(targetReticle, tn);

  rebuildInspectAirframe();
  refreshWorldObbs();

  let maxDur = 0;
  const segRay = new THREE.Raycaster();
  const tmpPrev = new THREE.Vector3();
  const tmpCur = new THREE.Vector3();
  const tmpSeg = new THREE.Vector3();

  for (let i = 0; i < state.salvoCount; ++i) {
    const variation = makeVariation(i);
    const missRoll = hash01(state.salvoSeed, i * 17 + 3);
    const isMiss = missRoll < state.missChance / 100;

    if (airDef) {
      const serial = (7 + i * 17 + state.salvoSeed * 37) >>> 0;
      const threatVar = defaultVariation();
      // Mode-0 gentle base approach so all high-G curves come cleanly from Corsairs-style live threat evasion!
      threatVar.approachSeed = ((0x05aa0011 * (i + 1) + state.salvoSeed * 19) & 0x0fffffff) >>> 0;
      threatVar.configuredSpeed = 0.68 * state.configuredSpeed;

      // Orient wide staggered Corsairs dogfight corridors (~3.6..4.5 km) along target bearing!
      const tgtHoriz = Math.max(2600, Math.hypot(target.x, target.z));
      const baseRange = Math.max(3800, tgtHoriz);
      const fwdX = tgtHoriz > 1 ? target.x / tgtHoriz : 0;
      const fwdZ = tgtHoriz > 1 ? target.z / tgtHoriz : 1;
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const slotSpan = Math.max(1, state.salvoCount - 1);
      const normSlot = state.salvoCount === 1 ? 0 : (i / slotSpan) * 2.0 - 1.0; // -1 .. +1
      const latSpread = normSlot * Math.max(540, state.dispersion * 4.5)
        + (hash01(state.salvoSeed, i * 29 + 5) - 0.5) * Math.max(160, state.dispersion * 2.0);
      const depthStagger = i * 280 + (hash01(state.salvoSeed, i * 31 + 11) - 0.5) * 180;
      const threatRange = baseRange + depthStagger;
      const threatAlt = Math.max(250, state.targetY) + ((i % 3) === 1 ? 120 : (i % 3) === 2 ? 60 : 10);
      const threatStart = {
        x: fwdX * threatRange + rightX * latSpread,
        y: threatAlt,
        z: fwdZ * threatRange + rightZ * latSpread,
      };
      const defenseOrigin = { x: 0, y: COASTAL_BATTERY_SITE.patriot.padTopY, z: 0 };
      const activeThreatMode = state.threatMode || 'kinzhal';
      const legacyThreatDur = activeThreatMode === 'kinzhal'
        ? duration(Type.Kinzhal, threatStart, defenseOrigin, threatVar)
        : 0;
      const ic = simulatePatriotIntercept(
        defenseOrigin,
        threatStart,
        activeThreatMode,
        legacyThreatDur,
        threatVar,
        variation,
        {
          forceMiss: isMiss,
          serial,
          samType: state.type,
          threatMode: activeThreatMode,
          islands: state.showIslands ? DEFAULT_ISLAND_SPECS : [],
          cellIndex: i,
          salvoIndex: i,
          salvoSeed: state.salvoSeed,
          evasionRadius: 1200,
          enableEvasion: true,
        }
      );

      const activeDur = ic.intercepted ? ic.samEndTime : ic.threatDur;
      maxDur = Math.max(maxDur, activeDur);

      // Subtle Overview-only trajectory wires showing curving S-turns, corkscrews, and Patriot chases
      const tPts = ic.threatPath.map((pt) => new THREE.Vector3(pt.pos.x, pt.pos.y, pt.pos.z));
      if (tPts.length >= 2) {
        trajectoryLinesGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(tPts),
          new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: i === 0 ? 0.28 : 0.16 })
        ));
      }
      const sPts = ic.samPath.map((pt) => new THREE.Vector3(pt.pos.x, pt.pos.y, pt.pos.z));
      if (sPts.length >= 2) {
        trajectoryLinesGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(sPts),
          new THREE.LineBasicMaterial({ color: meta.color, transparent: true, opacity: i === 0 ? 0.30 : 0.18 })
        ));
      }

      const samAirframe = createHighCraftMissile(state.type, { initialHeat: 0.0, scale: 1.0 });
      const threatAirframe = createHighCraftMissile(ic.threatType, { initialHeat: 0.0, scale: 1.0 });
      samAirframe.group.visible = false;
      threatAirframe.group.visible = false;
      salvoGroup.add(samAirframe.group, threatAirframe.group);

      state.missiles.push({
        index: i,
        airDef: true,
        cellIndex: i,
        intercepted: ic.intercepted,
        hitToKill: ic.hitToKill,
        missDistance: ic.missDistance,
        maneuverProfile: ic.maneuverProfile || 'S-Turn',
        maxEvasionDisplacementM: ic.maxEvasionDisplacementM || 0,
        peakSamLateralG: ic.peakSamLateralG || 0,
        breakthroughImpactPos: ic.breakthroughImpactPos || null,
        variation,
        dur: ic.samDur,
        launchDelay: ic.launchDelay,
        samEndTime: ic.samEndTime,
        samEndPt: ic.samEndPt,
        samPath: ic.samPath,
        threatPath: ic.threatPath,
        threatType: ic.threatType,
        threatKey: ic.threatKey || 'kinzhal',
        isSeaSkimmer: Boolean(ic.isSeaSkimmer),
        ciwsEligible: ic.ciwsEligible !== false,
        ciwsKilled: false,
        ciwsKillTime: 0,
        ciwsKillPos: null,
        threatStart,
        threatDur: ic.threatDur,
        threatVar,
        padTopY: ic.padTopY,
        canisterOrigin: ic.canisterOrigin,
        backblastOrigin: ic.backblastOrigin,
        backblastDir: ic.backblastDir,
        acmPulses: ic.acmPulses || [],
        peakThreatLateralG: ic.peakThreatLateralG || 0,
        momentumSum: ic.momentumSum,
        debrisVelocity: ic.debrisVelocity,
        airframe: samAirframe,
        threatAirframe,
        launched: false,
        exploded: false,
        threatImpacted: false,
        reentryHeat: 0,
        ablativeAccum: 0,
        prevVel: null,
        slipstream: createSlipstreamTracker(),
        threatSlipstream: createSlipstreamTracker(),
      });
      continue;
    }

    // Strike salvo sequential UKSK VLS cell + ripple delay
    const cell = salvoLaunchOffset(state.type, i, state.salvoCount, false);
    const launchOrigin = { x: cell.localOrigin.x, y: cell.deckY, z: cell.localOrigin.z };
    const launchDelay = cell.delaySec;

    const ang = hash01(state.salvoSeed, i * 31 + 7) * Math.PI * 2;
    const rad = Math.sqrt(hash01(state.salvoSeed, i * 37 + 11)) * state.dispersion;
    const missDist = isMiss ? 220 + hash01(state.salvoSeed, i * 43 + 13) * 260 : 0;
    const missileTarget = {
      x: target.x + Math.cos(ang) * (rad + missDist),
      y: target.y,
      z: target.z + Math.sin(ang) * (rad + missDist),
    };

    const fullDur = duration(state.type, launchOrigin, missileTarget, variation);
    let effectiveDur = fullDur;
    let impactPoint = { ...missileTarget };
    let impactNormal = { ...(state.targetNormal || { x: 0, y: 1, z: 0 }) };
    let hitTerrain = false;

    if (state.showIslands && islands.meshes.length > 0) {
      tmpPrev.set(launchOrigin.x, launchOrigin.y, launchOrigin.z);
      for (let s = 1; s <= 100; ++s) {
        const u = s / 100;
        const p = position(state.type, launchOrigin, missileTarget, u, fullDur, variation);
        tmpCur.set(p.x, p.y, p.z);
        tmpSeg.subVectors(tmpCur, tmpPrev);
        const segLen = tmpSeg.length();
        if (segLen > 1e-3) {
          segRay.set(tmpPrev, tmpSeg.divideScalar(segLen));
          segRay.far = segLen;
          const hits = segRay.intersectObjects(islands.meshes, false);
          if (hits.length) {
            const frac = (s - 1 + hits[0].distance / segLen) / 100;
            effectiveDur = Math.max(0.12, frac * fullDur);
            impactPoint = { x: hits[0].point.x, y: hits[0].point.y, z: hits[0].point.z };
            if (hits[0].face) {
              const wn = hits[0].face.normal.clone().transformDirection(hits[0].object.matrixWorld).normalize();
              impactNormal = { x: wn.x, y: wn.y, z: wn.z };
            }
            hitTerrain = true;
            break;
          }
        }
        tmpPrev.copy(tmpCur);
      }
    }

    // Subtle Overview trajectory wire
    const pts = [];
    const samples = 140;
    const maxSampleT = effectiveDur / Math.max(0.01, fullDur);
    for (let s = 0; s <= samples; ++s) {
      const p = position(state.type, launchOrigin, missileTarget, (s / samples) * maxSampleT, fullDur, variation);
      pts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    trajectoryLinesGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({
        color: hitTerrain ? 0xf59e0b : isMiss ? 0x94a3b8 : meta.color,
        transparent: true,
        opacity: i === 0 ? 0.20 : 0.085,
      })
    ));

    const airframe = createHighCraftMissile(state.type, {
      initialHeat: 0.0,
      scale: 1.0,
      stowedWings: state.type === Type.Kalibr,
    });
    airframe.group.visible = false;
    salvoGroup.add(airframe.group);

    let stage1Visual = null;
    let mirvPlan = null;
    if (state.type === Type.Oreshnik) {
      stage1Visual = createOreshnikStage1Mesh({ initialHeat: 0.0 });
      stage1Visual.group.visible = false;
      salvoGroup.add(stage1Visual.group);
    }

    // 16 Finned Cluster Submunition Darts (exact evaluateAutoClusterRelease + buildClusterDispersal)
    let clusterPool = null;
    let clusterDarts = null;
    let clusterSplitSec = -1;
    let missileTotalDur = launchDelay + effectiveDur;

    // Oreshnik 6-Warhead Hypersonic MIRV Bus (past MECO/apogee -> 6 independent RVs in 0.75 s volley!)
    if (state.type === Type.Oreshnik && state.warhead !== WarheadKind.Cluster) {
      mirvPlan = buildOreshnikMirvPlan(
        launchOrigin,
        missileTarget,
        fullDur,
        variation,
        (state.salvoSeed * 197 + i * 59 + 13) >>> 0,
        {
          getGroundHeight: (x, z) => (
            state.showIslands && typeof islands.evalIslandHeight === 'function'
              ? Math.max(0, islands.evalIslandHeight(x, z))
              : 0
          ),
        }
      );
      mirvPool.registerSalvo(mirvPlan, launchDelay, i);
      effectiveDur = Math.max(effectiveDur, mirvPlan.endTime);
      missileTotalDur = Math.max(missileTotalDur, launchDelay + mirvPlan.endTime);

      // Subtle Overview fan preview wires for all 6 hypersonic MIRV reentry branches
      for (let rvIdx = 0; rvIdx < mirvPlan.count; ++rvIdx) {
        const rvPts = mirvPlan.sampleTrajectoryPoints(rvIdx, 36);
        if (rvPts && rvPts.length >= 2) {
          trajectoryLinesGroup.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(
              rvPts.map((pt) => new THREE.Vector3(pt.x, pt.y, pt.z))
            ),
            new THREE.LineBasicMaterial({
              color: 0xf97316,
              transparent: true,
              opacity: i === 0 ? 0.22 : 0.10,
            })
          ));
        }
      }
    }

    if (state.warhead === WarheadKind.Cluster) {
      let splitU = 0.72 * maxSampleT;
      let prevSample = launchOrigin;
      let traveledM = 0;
      for (let s = 20; s <= 90; ++s) {
        const u = (s / 100) * maxSampleT;
        const pNow = position(state.type, launchOrigin, missileTarget, u, fullDur, variation);
        const pPrev = position(state.type, launchOrigin, missileTarget, Math.max(0, u - 0.01), fullDur, variation);
        const dtS = Math.max(1e-4, 0.01 * fullDur);
        const velNow = {
          x: (pNow.x - pPrev.x) / dtS,
          y: (pNow.y - pPrev.y) / dtS,
          z: (pNow.z - pPrev.z) / dtS,
        };
        traveledM += mag(sub(pNow, prevSample));
        prevSample = pNow;
        const rel = evaluateAutoClusterRelease(
          pNow,
          velNow,
          impactPoint,
          Math.max(0, impactPoint.y),
          traveledM,
          mag(sub(impactPoint, launchOrigin)),
          null
        );
        if (rel.ready) {
          splitU = u;
          break;
        }
      }
      clusterSplitSec = splitU * fullDur;
      const pSplit = position(state.type, launchOrigin, missileTarget, splitU, fullDur, variation);
      const pSplitPrev = position(state.type, launchOrigin, missileTarget, Math.max(0, splitU - 0.01), fullDur, variation);
      const dtS = Math.max(1e-4, 0.01 * fullDur);
      const vSplit = {
        x: (pSplit.x - pSplitPrev.x) / dtS,
        y: (pSplit.y - pSplitPrev.y) / dtS,
        z: (pSplit.z - pSplitPrev.z) / dtS,
      };
      const spreadR = Math.max(60, state.dispersion * 1.45);
      clusterDarts = buildClusterDispersal(
        pSplit,
        vSplit,
        impactPoint,
        Math.max(0, impactPoint.y),
        16,
        (state.salvoSeed * 131 + i * 37 + 11) >>> 0,
        spreadR
      );
      clusterPool = createClusterSubmunitionPool(16, 1.45);
      salvoGroup.add(clusterPool.group);

      let maxDartFall = 0;
      for (const d of clusterDarts) {
        maxDartFall = Math.max(maxDartFall, d.fallSeconds + (d.releaseDelay || 0));
      }
      missileTotalDur = Math.max(missileTotalDur, launchDelay + clusterSplitSec + maxDartFall);
    }

    maxDur = Math.max(maxDur, missileTotalDur);

    state.missiles.push({
      index: i,
      airDef: false,
      cellIndex: cell.cellIndex,
      deckY: cell.deckY,
      launchOrigin,
      launchDelay,
      missileTarget,
      impactPoint,
      impactNormal,
      hitTerrain,
      isMiss,
      variation,
      dur: fullDur,
      effectiveDur,
      airframe,
      stage1Visual,
      stage1Body: null,
      stageSeparated: false,
      mirvPlan,
      mirvSplitTriggered: false,
      mirvAllImpacted: false,
      clusterPool,
      clusterDarts,
      clusterSplitSec,
      clusterSplitTriggered: false,
      launched: false,
      exploded: false,
      vlsSteamSpawned: false,
      pivotJetWasActive: false,
      reentryHeat: 0,
      ablativeAccum: 0,
      prevVel: null,
      slipstream: createSlipstreamTracker(),
    });
  }

  state.flightDuration = Math.max(0.5, maxDur);
  precomputeCharts();
  applyCameraMode(reframeCamera, false, !reframeCamera);
  if (hud) {
    hud.syncUI();
    hud.updateTelemetry(getTelemetrySnapshot());
  }
}

// ============================================================================
// 7. 5 Camera Modes + Cinematic Auto-Camera Director Wiring
// ============================================================================
function applyCameraMode(reframe = true, forceSnap = false, preserveOverride = false) {
  const inspect = state.camMode === 'inspect';
  const airDef = isAirDefense(state.type);
  const showOverviewLines = !inspect && state.camMode === 'overview';

  salvoGroup.visible = !inspect;
  trajectoryLinesGroup.visible = showOverviewLines;
  islands.group.visible = !inspect && state.showIslands;
  ocean.mesh.visible = !inspect;
  atmosphere.skyDome.visible = !inspect;

  frigateHolder.visible = !inspect && !airDef;
  patriotBattery.group.visible = !inspect && airDef && state.type === Type.Patriot;
  pantsirBattery.group.visible = !inspect && airDef && state.type === Type.Pantsir;
  patriotBattery.setTacticalSweep(showOverviewLines || state.manualAim);
  pantsirBattery.setTacticalSweep(showOverviewLines || state.manualAim);

  targetVessel.group.visible = !inspect && !airDef && state.targetY <= 2.5;
  targetReticle.visible = !inspect && !airDef && (showOverviewLines || state.manualAim);
  impactVfx.group.visible = !inspect;
  debrisSparks.group.visible = !inspect;
  mirvPool.group.visible = !inspect && state.type === Type.Oreshnik;
  ciwsSystem.group.visible = !inspect && airDef;
  contrailSystem.group.visible = !inspect;
  eventPuffPool.group.visible = !inspect;

  studioDome.visible = inspect;
  inspectFloor.visible = inspect;
  inspectRig.visible = inspect;
  inspectGroup.visible = inspect;
  keyLight.visible = !inspect;
  rimLight.visible = !inspect;
  underFill.visible = !inspect;
  hemiLight.intensity = inspect ? 0.44 : activeMoodCfg.hemiIntensity;

  if (inspect) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
  }

  if (!reframe) {
    if (!inspect) {
      cameraDirector.configureMode(state.camMode, {
        start: getStart(),
        target: getTarget(),
        trajectoryLinesGroup,
        lead: state.missiles[0] || null,
        airDef,
        forceSnap,
        preserveOverride: preserveOverride || cameraDirector.isUserOverride(),
      });
    }
    return;
  }

  if (inspect) {
    const wasFar = camera.position.length() > 80;
    camera.near = 0.2;
    camera.far = 420;
    camera.fov = 38;
    camera.updateProjectionMatrix();
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI * 0.62;
    controls.minDistance = 2.0;

    // Exact bounding-sphere 3/4 oblique 38 deg framing (>= 12% margin horizontally & vertically!)
    const rad = inspectAirframe ? inspectAirframe.boundingRadius : 6.0;
    const vFovRad = (camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.45, camera.aspect);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * aspect);
    const minHalfFov = Math.min(vFovRad, hFovRad) * 0.5;
    const dist = (rad / Math.max(0.12, Math.sin(minHalfFov))) * 1.18;

    const az = 0.72; // 3/4 oblique yaw
    const el = 0.26; // crisp aerospace studio elevation
    const goalT = new THREE.Vector3(0, 0, 0);
    const goalP = new THREE.Vector3(
      Math.sin(az) * Math.cos(el) * dist,
      Math.sin(el) * dist,
      Math.cos(az) * Math.cos(el) * dist
    );
    inspectFloor.position.y = -Math.max(1.6, rad * 0.44);

    if (wasFar || externalCaptureMode || forceSnap) {
      controls.target.copy(goalT);
      camera.position.copy(goalP);
      inspectGoalTarget = null;
      inspectGoalPos = null;
      controls.update();
    } else {
      inspectGoalTarget = goalT;
      inspectGoalPos = goalP;
    }
    cameraDirector.configureMode('inspect');
    return;
  }

  inspectGoalPos = null;
  inspectGoalTarget = null;
  camera.near = 1.2;
  camera.far = 120000;
  controls.minPolarAngle = 0.04;
  controls.maxPolarAngle = Math.PI * 0.89;
  controls.minDistance = 6.0;

  cameraDirector.configureMode(state.camMode, {
    start: getStart(),
    target: getTarget(),
    trajectoryLinesGroup,
    lead: state.missiles[0] || null,
    airDef,
    forceSnap,
    preserveOverride,
  });
  controls.update();
}

const _camTargetVec = new THREE.Vector3();
const _camDesiredPos = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);

// ============================================================================
// 8. Unified Simulation Stepper (Shared Identically by animate() & __apogeeDebug.stepTo())
// ============================================================================
let simWallTime = 0;
let lastLeadTelemetry = {
  phase: 'Standby',
  duration: 1,
  elapsed: 0,
  altitudeM: 0,
  speedMps: 0,
  mach: 0,
  progress: 0,
};

const _fwdVec = new THREE.Vector3();
const _velVec = new THREE.Vector3();
const _bendVec = new THREE.Vector3();
const _nozzlePos = new THREE.Vector3();
const _nosePos = new THREE.Vector3();
const _conePos = new THREE.Vector3();
const _acmPos = new THREE.Vector3();
const _acmDir = new THREE.Vector3();
const _tmpQuatA = new THREE.Quaternion();
const _tmpQuatB = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpMat4 = new THREE.Matrix4();
const _viewportVec = new THREE.Vector2(drawW, drawH);

const oceanPlumeLightsBuf = Array.from({ length: 6 }, () => ({
  pos: new THREE.Vector3(),
  col: new THREE.Vector3(),
}));

const skimWakesPool = Array.from({ length: MAX_SKIM_WAKES }, () => ({
  x: 0,
  z: 0,
  headingRad: 0,
  intensity: 0,
}));
let lastSkimWakesCount = 0;

const ciwsThreatsBuf = [];
const radarInterceptorsBuf = [];
const radarThreatsBuf = [];
const radarInterceptPtsBuf = [];
const _mirvCamFwd = new THREE.Vector3(0, -1, 0);

function getTelemetrySnapshot() {
  const altSeries = state.chartAltData;
  const spdSeries = state.chartSpdData;
  return {
    cleared: state.cleared,
    phase: state.cleared ? 'Standby' : lastLeadTelemetry.phase,
    duration: lastLeadTelemetry.duration,
    elapsed: state.cleared ? 0 : lastLeadTelemetry.elapsed,
    altitudeM: state.cleared ? 0 : lastLeadTelemetry.altitudeM,
    speedMps: state.cleared ? 0 : lastLeadTelemetry.speedMps,
    mach: state.cleared ? 0 : lastLeadTelemetry.mach,
    altSeries,
    spdSeries,
    altMax: altSeries.length ? Math.max(0, ...altSeries) : 0,
    spdMax: spdSeries.length ? Math.max(0, ...spdSeries) : 0,
    progress: state.cleared ? 0 : lastLeadTelemetry.progress,
    eventMarkers: state.chartEventMarkers,
  };
}

function stepSimulationFrame(dt, { updateCamera = true, rawDt = dt } = {}) {
  const simDt = Math.max(0, dt);
  simWallTime += Math.max(0, rawDt);
  const wind0 = sampleWindXZ(0);

  // Update ambient naval, weathered frigate, damaged barge & floodlit battery animations
  activeFrigate.update(rawDt, simWallTime);
  patriotBattery.update(rawDt, simWallTime, wind0);
  pantsirBattery.update(rawDt, simWallTime, wind0);
  targetVessel.update(rawDt, simWallTime, wind0);
  targetReticle.material.uniforms.uPulse.value = 1.0 + 0.04 * Math.sin(simWallTime * 3.8);

  if (state.camMode === 'inspect') {
    audioEngine.updateFlightBed({ throttle: 0, paused: true });
    audioEngine.updateAmbience({ windSpeed: Math.hypot(wind0.x, wind0.z), paused: true });
    if (typeof postBloom.updateExposureAdaptation === 'function') {
      postBloom.updateExposureAdaptation(rawDt, 0, 1.0);
    }
    if (inspectGoalPos && inspectGoalTarget) {
      const alpha = 1 - Math.exp(-7.5 * Math.max(0.001, rawDt));
      camera.position.lerp(inspectGoalPos, alpha);
      controls.target.lerp(inspectGoalTarget, alpha);
      if (camera.position.distanceTo(inspectGoalPos) < 0.08 && controls.target.distanceTo(inspectGoalTarget) < 0.08) {
        inspectGoalPos = null;
        inspectGoalTarget = null;
      }
    }
    if (state.autoRotate && !state.paused && !externalCaptureMode) {
      inspectGroup.rotation.y += rawDt * 0.45;
    }
    return;
  }

  // Advance pooled impact VFX, sparks & chunks (pass monotonic simWallTime so clearScene()+triggerImpact() never falsely triggers backward-time clear)
  impactVfx.update(simDt, simWallTime, sampleWindXZ, currentWorldObbs);
  debrisSparks.update(simDt, state.elapsed, sampleWindXZ, (hitPos, hitVel, scale) => {
    impactVfx.spawnWaterSplash(hitPos, hitVel, scale);
  });

  // Drain any legacy impact recoil queue cleanly (director computes exact dist / 343 m/s acoustic arrival!)
  impactVfx.consumeCameraRecoil();

  // Reset per-frame volumetric flight slots (repopulated below from live missiles)
  plumePool.clear();
  plasmaPool.clear();
  machConePool.clear();

  let plumeSlotIdx = 0;
  let plasmaSlotIdx = 0;
  let coneSlotIdx = 0;
  let skimWakeIdx = 0;

  ciwsThreatsBuf.length = 0;
  radarInterceptorsBuf.length = 0;
  radarThreatsBuf.length = 0;
  radarInterceptPtsBuf.length = 0;

  let nearestAudioDistSq = Infinity;
  let nearestAudioPos = null;
  let nearestAudioVel = null;
  let nearestAudioThrottle = 0;
  let nearestAudioAlt = 0;
  let nearestAudioMach = 0;
  let nearestAudioReentry = false;

  const considerFlightAudio = (pos, vel, throttle, alt, mach, isReentry) => {
    if (!pos || !vel) return;
    if (throttle <= 0.02 && !(isReentry && mach > 3.2)) return;
    const dx = pos.x - camera.position.x;
    const dy = pos.y - camera.position.y;
    const dz = pos.z - camera.position.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < nearestAudioDistSq) {
      nearestAudioDistSq = d2;
      nearestAudioPos = pos;
      nearestAudioVel = vel;
      nearestAudioThrottle = throttle;
      nearestAudioAlt = alt;
      nearestAudioMach = mach;
      nearestAudioReentry = isReentry;
    }
  };

  const pushSkimWake = (pos, vel, isZirconWake) => {
    if (skimWakeIdx >= MAX_SKIM_WAKES || !pos || !vel) return;
    if (pos.y >= 48.0 || pos.y < -2.0) return;
    const spd = Math.hypot(vel.x, vel.y, vel.z);
    if (spd <= 200.0) return;
    const altFactor = Math.max(0.0, 1.0 - pos.y / 48.0);
    const spdFactor = Math.min(1.0, Math.max(0.25, (spd - 180.0) / 560.0));
    const slot = skimWakesPool[skimWakeIdx++];
    slot.x = pos.x;
    slot.z = pos.z;
    slot.headingRad = Math.atan2(vel.x, vel.z);
    slot.intensity = Math.min(1.35, altFactor * spdFactor * (isZirconWake ? 1.25 : 0.92));
  };

  let leadCamPos = null;
  let leadCamFwd = null;
  let leadCamMach = 0;
  let leadThreatPos = null;
  let leadThreatFwd = null;
  let leadSamAlive = false;
  let leadThreatAlive = false;
  let leadOreshnikStageState = null;
  let leadKalibrLaunchDur = 0;
  let leadMirvActiveCount = 0;
  let leadMirvSpreadM = 0;
  const airDefSubjects = [];

  if (!state.cleared) {
    state.elapsed += simDt;

    // Auto-loop after calm 2.6 s cooldown (respects manual userOverride!)
    if (
      state.autoLoop &&
      !externalCaptureMode &&
      simDt > 0 &&
      state.elapsed > state.flightDuration + AUTO_LOOP_COOLDOWN_SEC
    ) {
      state.elapsed = 0;
      cameraDirector.onLoopRestart();
      clearAllVfx();
      resetMissileRuntimeFlags();
    }

    const activeBattery = getActiveBattery();

    for (let idx = 0; idx < state.missiles.length; ++idx) {
      const m = state.missiles[idx];

      // ----------------------------------------------------------------------
      // Branch A: Air-Defense Intercept Salvo (Patriot PAC-3 / Pantsir-S1)
      // ----------------------------------------------------------------------
      if (m.airDef) {
        const threatStopTime = m.intercepted ? m.samEndTime : m.threatDur;
        const threatAlive = !m.ciwsKilled && state.elapsed < threatStopTime;
        const samLaunchedNow = state.elapsed >= m.launchDelay;
        const samAlive = samLaunchedNow && state.elapsed < m.samEndTime;

        // 1) Incoming Evading Threat (sampled from threatPath with live >= 18 G jinks!)
        const tSample = samplePath(m.threatPath, Math.min(state.elapsed, threatStopTime));
        const pThreat = tSample.pos;
        const vThreat = tSample.vel;
        const tSpd = mag(vThreat);
        const tFwd = tSpd > 1e-4
          ? _fwdVec.set(vThreat.x / tSpd, vThreat.y / tSpd, vThreat.z / tSpd).clone()
          : new THREE.Vector3(0, 0, -1);

        const tDistCam = camera.position.distanceTo(
          _tmpEuler.set(0, 0, 0) && _camDesiredPos.set(pThreat.x, pThreat.y, pThreat.z)
        );
        const tBaseScale = computeDisplayScale(state.camMode, tDistCam, state.range);
        const tDispScale = state.camMode === 'overview' ? Math.min(3.0, tBaseScale * 1.18) : tBaseScale;
        m.threatAirframe.group.scale.setScalar(tDispScale);
        m.threatAirframe.group.position.set(pThreat.x, pThreat.y, pThreat.z);
        m.threatAirframe.group.up.copy(_upVec);
        m.threatAirframe.group.lookAt(pThreat.x + tFwd.x, pThreat.y + tFwd.y, pThreat.z + tFwd.z);
        m.threatAirframe.group.visible = threatAlive;

        if (threatAlive) {
          const tAero = sampleAeroState(m.threatType, pThreat, vThreat, state.elapsed, m.threatDur, m.threatVar, null, simDt);
          m.threatAirframe.setHeat(tAero.reentryHeat);

          const tNozZ = m.threatAirframe.sockets.nozzleZ * tDispScale;
          _nozzlePos.set(pThreat.x + tFwd.x * tNozZ, pThreat.y + tFwd.y * tNozZ, pThreat.z + tFwd.z * tNozZ);
          const tSlip = updateSlipstream(m.threatSlipstream, vThreat, tFwd, simDt, 0.12);

          if (plumeSlotIdx < MAX_PLUME_SLOTS && tAero.motorThrottle > 0.02) {
            const tPalette = m.threatType === Type.Zircon
              ? 'scramjet'
              : (m.threatType === Type.Kalibr ? 'kalibr_cruise' : 'solid');
            plumePool.updateSlot(plumeSlotIdx++, {
              origin: _nozzlePos,
              forward: tSlip.outAxis,
              radius: m.threatAirframe.sockets.bodyR * 0.92,
              length: m.threatAirframe.sockets.bodyR * 17.0,
              scale: tDispScale,
              altitude: pThreat.y,
              mach: tAero.mach,
              throttle: tAero.motorThrottle,
              palette: tPalette,
              bend: tSlip.outBend,
              time: simWallTime + idx * 1.37,
              seed: idx * 3.1 + 1.1,
            });
          }
          if (coneSlotIdx < 12 && tAero.mach >= 0.88 && tAero.mach <= 1.38) {
            _conePos.set(pThreat.x, pThreat.y, pThreat.z);
            machConePool.updateSlot(coneSlotIdx++, {
              origin: _conePos,
              forward: tFwd,
              radius: m.threatAirframe.sockets.bodyR * 4.4,
              length: m.threatAirframe.sockets.bodyR * 9.5,
              scale: tDispScale,
              mach: tAero.mach,
              altitude: pThreat.y,
              time: simWallTime,
              sunDir: activeSunDir,
              sunColor: activeSunColorLin,
              ambientSky: activeAmbientSkyLin,
            });
          }
          if (m.threatType === Type.Kalibr || m.threatType === Type.Zircon) {
            pushSkimWake(pThreat, vThreat, m.threatType === Type.Zircon);
          }
          considerFlightAudio(
            pThreat,
            vThreat,
            tAero.motorThrottle,
            pThreat.y,
            tAero.mach,
            m.threatType === Type.Oreshnik && tAero.mach > 3.5
          );
          if (simDt > 0) {
            contrailSystem.pushNode(
              `threat_${idx}`,
              _nozzlePos,
              tFwd,
              pThreat.y,
              m.threatType === Type.Zircon || m.threatType === Type.Kalibr ? 'scramjet' : 'solid',
              state.elapsed
            );
          }

          // Feed surviving / active threats to 30 mm CIWS point-defense & AN/MPQ-65 PPI Radar
          ciwsThreatsBuf.push({
            id: `ad_threat_${idx}`,
            missileIdx: idx,
            pos: pThreat,
            vel: vThreat,
            alive: true,
            interceptedByPatriot: Boolean(m.intercepted),
            ciwsKilled: false,
            seed: (state.salvoSeed * 137 + idx * 41 + 9) >>> 0,
          });
          radarThreatsBuf.push({
            x: pThreat.x,
            z: pThreat.z,
            vx: vThreat.x,
            vz: vThreat.z,
            alive: true,
            isMirv: m.threatType === Type.Oreshnik,
          });
        }

        // 2) Coastal M903 Patriot / Pantsir-S1 Interceptor
        if (samLaunchedNow && !m.launched) {
          m.launched = true;
          const launchSeed = (state.salvoSeed * 97 + idx * 29 + 3) >>> 0;
          activeBattery.triggerLaunchFlash(m.cellIndex);
          eventPuffPool.spawnCanisterBackblast(
            m.backblastOrigin,
            m.backblastDir,
            m.padTopY,
            launchSeed
          );
          audioEngine.triggerLaunch({
            missileType: state.type,
            pos: m.canisterOrigin || m.backblastOrigin,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            isCanister: true,
            seed: launchSeed,
          });
          if (idx === 0 || state.camMode === 'launch') {
            cameraDirector.notifyAcousticEvent({
              origin: m.canisterOrigin || m.backblastOrigin,
              strength: state.camMode === 'launch' ? 0.85 : 0.45,
              durationSec: 0.22,
              kind: 'launch',
              wallTime: simWallTime,
            });
          }
        }

        const samSample = samplePath(m.samPath, Math.min(state.elapsed, m.samEndTime));
        const pSam = samSample.pos;
        const vSam = samSample.vel;
        const sSpd = mag(vSam);
        const sFwd = sSpd > 1e-4
          ? _fwdVec.set(vSam.x / sSpd, vSam.y / sSpd, vSam.z / sSpd).clone()
          : new THREE.Vector3(0, 1, 0);

        const sDistCam = camera.position.distanceTo(_camDesiredPos.set(pSam.x, pSam.y, pSam.z));
        const sBaseScale = computeDisplayScale(state.camMode, sDistCam, state.range);
        const sDispScale = state.camMode === 'overview' ? Math.min(3.0, sBaseScale * 1.18) : sBaseScale;
        m.airframe.group.scale.setScalar(sDispScale);
        m.airframe.group.position.set(pSam.x, pSam.y, pSam.z);
        m.airframe.group.up.copy(_upVec);
        m.airframe.group.lookAt(pSam.x + sFwd.x, pSam.y + sFwd.y, pSam.z + sFwd.z);
        m.airframe.group.visible = samAlive;

        if (samAlive) {
          const samAge = Math.max(0, state.elapsed - m.launchDelay);
          const sAero = sampleAeroState(state.type, pSam, vSam, samAge, m.dur, m.variation, m.reentryHeat, simDt);
          m.reentryHeat = sAero.reentryHeat;
          m.airframe.setHeat(sAero.reentryHeat);

          const nozZ = m.airframe.sockets.nozzleZ * sDispScale;
          _nozzlePos.set(pSam.x + sFwd.x * nozZ, pSam.y + sFwd.y * nozZ, pSam.z + sFwd.z * nozZ);

          // Physically damped aerodynamic slipstream direction + centrifugal wake bend
          const sSlip = updateSlipstream(m.slipstream, vSam, sFwd, simDt, 0.11);
          _bendVec.copy(sSlip.outBend);
          m.prevVel = { x: vSam.x, y: vSam.y, z: vSam.z };

          const burning = state.type === Type.Pantsir
            ? (samSample.motorOn !== false && pantsirMotorActive(samAge))
            : samSample.motorOn !== false;
          const samThrottle = state.type === Type.Pantsir
            ? (burning ? 1.0 : 0.0)
            : (samAge < 2.5 ? 1.1 : 0.72);
          if (plumeSlotIdx < MAX_PLUME_SLOTS && burning) {
            plumePool.updateSlot(plumeSlotIdx++, {
              origin: _nozzlePos,
              forward: sSlip.outAxis,
              radius: m.airframe.sockets.bodyR * 0.96,
              length: m.airframe.sockets.bodyR * 18.0,
              scale: sDispScale,
              altitude: pSam.y,
              mach: sAero.mach,
              throttle: samThrottle,
              palette: 'solid',
              bend: _bendVec,
              time: simWallTime + idx * 0.91,
              seed: idx * 5.3 + 2.7,
            });
          }

          considerFlightAudio(pSam, vSam, burning ? samThrottle : 0.18, pSam.y, sAero.mach, false);

          if (coneSlotIdx < 12 && sAero.mach >= 0.88 && sAero.mach <= 1.38) {
            _conePos.set(pSam.x, pSam.y, pSam.z);
            machConePool.updateSlot(coneSlotIdx++, {
              origin: _conePos,
              forward: sFwd,
              radius: m.airframe.sockets.bodyR * 4.2,
              length: m.airframe.sockets.bodyR * 8.5,
              scale: sDispScale,
              mach: sAero.mach,
              altitude: pSam.y,
              time: simWallTime,
              sunDir: activeSunDir,
              sunColor: activeSunColorLin,
              ambientSky: activeAmbientSkyLin,
            });
          }

          // Discrete PAC-3 Forebody ACM Lateral Divert Squib Pulses + Residual Smoke Wisps + Audio
          if (state.type === Type.Patriot && m.acmPulses && m.acmPulses.length > 0) {
            const acmOff = m.airframe.sockets.acmZ * sDispScale;
            _acmPos.set(pSam.x + sFwd.x * acmOff, pSam.y + sFwd.y * acmOff, pSam.z + sFwd.z * acmOff);
            for (let pi = 0; pi < m.acmPulses.length; ++pi) {
              const pulse = m.acmPulses[pi];
              if (state.elapsed >= pulse.tStart && state.elapsed <= pulse.tEnd) {
                _acmDir.set(pulse.exhaustDir.x, pulse.exhaustDir.y, pulse.exhaustDir.z).normalize();
                if (plumeSlotIdx < MAX_PLUME_SLOTS) {
                  plumePool.updateSlot(plumeSlotIdx++, {
                    origin: _acmPos,
                    exhaustDir: _acmDir,
                    radius: 0.28,
                    length: 3.4,
                    scale: sDispScale,
                    altitude: pSam.y,
                    mach: 3.0,
                    throttle: Math.max(0.55, pulse.strength),
                    palette: 'acm',
                    time: simWallTime + pi * 0.37,
                    seed: pi * 2.17 + idx,
                  });
                }
                const pulseSeed = (idx * 101 + pi * 31 + state.salvoSeed) >>> 0;
                if (!pulse._wispSpawned) {
                  pulse._wispSpawned = true;
                  eventPuffPool.spawnAcmWisp(_acmPos, _acmDir, pulseSeed);
                }
                if (!pulse._audioTriggered) {
                  pulse._audioTriggered = true;
                  audioEngine.triggerAcmSquib({
                    pos: _acmPos,
                    cameraPos: camera.position,
                    cameraRight: getCameraRightVec(),
                    strength: pulse.strength,
                    seed: pulseSeed,
                  });
                }
              }
            }
          }

          if (simDt > 0 && burning) {
            const samHoriz = Math.hypot(pSam.x, pSam.z);
            const samFloor = samHoriz < 38.0 ? m.padTopY : 0.35;
            contrailSystem.pushNode(`sam_${idx}`, _nozzlePos, sFwd, pSam.y, 'patriot', state.elapsed, samFloor);
          }

          radarInterceptorsBuf.push({
            x: pSam.x,
            z: pSam.z,
            vx: vSam.x,
            vz: vSam.z,
            alive: true,
          });
        }

        if (m.samEndPt) {
          radarInterceptPtsBuf.push({
            x: m.samEndPt.x,
            z: m.samEndPt.z,
            intercepted: Boolean(m.intercepted),
          });
        }

        // 3) Hit-to-Kill Intercept Airburst + Conserved Momentum Debris Cone
        if (state.elapsed >= m.samEndTime && !m.exploded) {
          m.exploded = true;
          const seed = (state.salvoSeed * 193 + idx * 53 + 7) >>> 0;
          if (m.intercepted) {
            spawnImpactBlast({
              pos: m.samEndPt,
              kind: 'airburst_h2k',
              surface: 2,
              scale: state.type === Type.Patriot ? 1.15 : 0.95,
              seed,
            });
            debrisSparks.spawnH2KShower(m.samEndPt, m.momentumSum, seed);
            debrisSparks.spawnTumblingChunks(m.samEndPt, m.debrisVelocity, 28, seed);
            audioEngine.triggerImpact({
              kind: 'h2k',
              isH2K: true,
              pos: m.samEndPt,
              cameraPos: camera.position,
              cameraRight: getCameraRightVec(),
              scale: state.type === Type.Patriot ? 1.15 : 0.95,
              seed,
            });
            cameraDirector.notifyAcousticEvent({
              origin: m.samEndPt,
              strength: 1.15,
              durationSec: 0.30,
              kind: 'impact',
              wallTime: simWallTime,
            });
          } else {
            spawnImpactBlast({
              pos: m.samEndPt,
              kind: 'airburst_h2k',
              surface: 2,
              scale: 0.65,
              seed,
            });
            debrisSparks.spawnBlastSparks(m.samEndPt, { x: 0, y: 1, z: 0 }, 'airburst_h2k', 0.65, seed);
            audioEngine.triggerImpact({
              kind: 'h2k',
              isH2K: true,
              pos: m.samEndPt,
              cameraPos: camera.position,
              cameraRight: getCameraRightVec(),
              scale: 0.65,
              seed,
            });
            cameraDirector.notifyAcousticEvent({
              origin: m.samEndPt,
              strength: 0.72,
              durationSec: 0.24,
              kind: 'impact',
              wallTime: simWallTime,
            });
          }
        }

        // Surviving breakthrough threat dives past Patriot & CIWS and strikes coastal defense site!
        if (!m.intercepted && !m.ciwsKilled && state.elapsed >= m.threatDur && !m.threatImpacted) {
          m.threatImpacted = true;
          const endPos = m.breakthroughImpactPos || { x: 0, y: m.padTopY, z: 0 };
          const hitP = { x: endPos.x, y: Math.max(m.padTopY, endPos.y), z: endPos.z };
          const seed = (state.salvoSeed * 251 + idx * 41 + 13) >>> 0;
          refreshWorldObbs(hitP);
          spawnImpactBlast({
            pos: hitP,
            incomingDir: tFwd,
            warhead: WarheadKind.Conventional,
            kind: 'conventional',
            surface: 1,
            scale: 1.65,
            seed,
          });
          activeBattery.applyBreakthroughDamage(hitP, seed);
          audioEngine.triggerImpact({
            kind: WarheadKind.Conventional,
            pos: hitP,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            scale: 1.65,
            seed,
          });
          cameraDirector.notifyAcousticEvent({
            origin: hitP,
            strength: 1.35,
            durationSec: 0.36,
            kind: 'impact',
            wallTime: simWallTime,
          });
          debrisSparks.spawnBlastSparks(hitP, { x: 0, y: 1, z: 0 }, WarheadKind.Conventional, 1.65, seed);
          debrisSparks.spawnTumblingChunks(
            hitP,
            { x: tFwd.x * 110, y: 95, z: tFwd.z * 110 },
            22,
            seed
          );
        }

        airDefSubjects.push({
          missile: m,
          samPos: pSam,
          samFwd: sFwd,
          threatPos: pThreat,
          threatFwd: tFwd,
          samAlive,
          threatAlive,
        });

        if (idx === 0) {
          const phase = !samAlive
            ? (state.elapsed < m.launchDelay
              ? 'Tracking'
              : m.ciwsKilled
                ? 'CIWS Kill'
                : m.intercepted
                  ? (m.hitToKill ? 'H2K Kill' : 'Intercepted')
                  : (threatAlive ? 'Missed' : 'Impact'))
            : (state.type === Type.Pantsir && !pantsirMotorActive(Math.max(0, state.elapsed - m.launchDelay))
              ? 'CLOS Glide'
              : 'Intercepting');
          const spd = samAlive ? sSpd : 0;
          const alt = samAlive ? Math.max(0, pSam.y) : (state.elapsed < m.launchDelay ? m.padTopY : Math.max(0, m.samEndPt.y));
          const sos = Math.max(295, 340.3 - 4.1 * Math.min(11, alt / 1000));
          lastLeadTelemetry = {
            phase,
            duration: threatStopTime,
            elapsed: Math.min(state.elapsed, threatStopTime),
            altitudeM: alt,
            speedMps: spd,
            mach: spd / sos,
            progress: Math.min(1, state.elapsed / Math.max(0.01, threatStopTime)),
          };
          leadCamPos = samAlive ? pSam : (threatAlive ? pThreat : (m.ciwsKillPos || m.samEndPt));
          leadCamFwd = samAlive ? sFwd : tFwd;
          leadCamMach = lastLeadTelemetry.mach;
          leadThreatPos = threatAlive ? pThreat : null;
          leadThreatFwd = threatAlive ? tFwd : null;
          leadSamAlive = samAlive;
          leadThreatAlive = threatAlive;
        }
        continue;
      }

      // ----------------------------------------------------------------------
      // Branch B: Strike Salvo (Kinzhal, Oreshnik, Zircon, Kalibr, Shtorm)
      // ----------------------------------------------------------------------
      const mAge = state.elapsed - m.launchDelay;
      const effDur = m.effectiveDur;
      const fullDur = m.dur;

      if (mAge < 0) {
        m.airframe.group.visible = false;
        if (idx === 0) {
          lastLeadTelemetry = {
            phase: 'Launch',
            duration: effDur,
            elapsed: 0,
            altitudeM: m.deckY,
            speedMps: 0,
            mach: 0,
            progress: 0,
          };
          leadCamPos = m.launchOrigin;
          leadCamFwd = new THREE.Vector3(0, 1, 0);
        }
        continue;
      }

      // Sequential UKSK VLS Launch Event (y >= 8.4 m foredeck confinement!)
      if (!m.launched) {
        m.launched = true;
        const launchSeed = (state.salvoSeed * 83 + idx * 31 + 5) >>> 0;
        activeFrigate.triggerVlsFlash(m.cellIndex);
        eventPuffPool.spawnVlsDeckSteam(
          m.launchOrigin,
          m.deckY,
          launchSeed
        );
        audioEngine.triggerLaunch({
          missileType: state.type,
          pos: m.launchOrigin,
          cameraPos: camera.position,
          cameraRight: getCameraRightVec(),
          isColdVls: state.type === Type.Kalibr,
          seed: launchSeed,
        });
        if (idx === 0 || state.camMode === 'launch') {
          cameraDirector.notifyAcousticEvent({
            origin: m.launchOrigin,
            strength: state.camMode === 'launch' ? 0.88 : 0.45,
            durationSec: 0.22,
            kind: 'launch',
            wallTime: simWallTime,
          });
        }
      }

      const isKalibr = state.type === Type.Kalibr;
      const isOreshnik = state.type === Type.Oreshnik;
      const hasMirv = Boolean(isOreshnik && m.mirvPlan);
      const mirvSplitNow = hasMirv && mAge >= m.mirvPlan.tSplit;
      const active = mAge < effDur;
      const parentActive = hasMirv ? (mAge < m.mirvPlan.tSplit) : active;
      const tNorm = Math.min(1, Math.max(0, mAge / Math.max(0.01, fullDur)));
      const p = position(state.type, m.launchOrigin, m.missileTarget, tNorm, fullDur, m.variation);
      const tPrev = Math.max(0, tNorm - 0.004);
      const tNext = Math.min(1, tNorm + 0.004);
      const pPrev = position(state.type, m.launchOrigin, m.missileTarget, tPrev, fullDur, m.variation);
      const pNext = position(state.type, m.launchOrigin, m.missileTarget, tNext, fullDur, m.variation);
      const dtSample = Math.max(1e-4, (tNext - tPrev) * fullDur);
      const vel = {
        x: (pNext.x - pPrev.x) / dtSample,
        y: (pNext.y - pPrev.y) / dtSample,
        z: (pNext.z - pPrev.z) / dtSample,
      };
      const spd = mag(vel);

      // Compute fuselage forward vector (Kalibr vertical cold-eject & smooth noseover pivot!)
      const kalibrLaunchDur = isKalibr ? kalibrLaunchDuration(m.variation) : 0;
      const kalibrEjectDur = isKalibr ? kalibrEjectionDuration(m.variation) : 0;
      const kalibrPivotStartT = isKalibr ? kalibrPivotStart(m.variation) : 0;

      if (isKalibr && mAge < kalibrLaunchDur + 0.45) {
        const axis = kalibrLaunchAxis(m.launchOrigin, m.missileTarget, Math.min(mAge, kalibrLaunchDur), m.variation);
        _fwdVec.set(axis.x, axis.y, axis.z).normalize();
        if (mAge >= kalibrLaunchDur && spd > 1e-4) {
          _velVec.set(vel.x / spd, vel.y / spd, vel.z / spd);
          const bu = Math.min(1, Math.max(0, (mAge - kalibrLaunchDur) / 0.45));
          const bs = bu * bu * (3 - 2 * bu);
          _fwdVec.lerp(_velVec, bs).normalize();
        }
      } else if (spd > 1e-4) {
        _fwdVec.set(vel.x / spd, vel.y / spd, vel.z / spd);
      } else {
        _fwdVec.set(0, 1, 0);
      }
      const fwd = _fwdVec.clone();

      // Real-scale sizing (1.0x in Follow / Launch / Inspect; crisp visibility boost in Overview)
      const distCam = camera.position.distanceTo(_camDesiredPos.set(p.x, p.y, p.z));
      const baseScale = computeDisplayScale(state.camMode, distCam, state.range);
      const dispScale = state.camMode === 'overview' ? Math.min(3.0, baseScale * 1.18) : baseScale;

      m.airframe.group.scale.setScalar(dispScale);
      m.airframe.group.position.set(p.x, p.y, p.z);
      m.airframe.group.up.copy(_upVec);
      m.airframe.group.lookAt(p.x + fwd.x, p.y + fwd.y, p.z + fwd.z);
      m.airframe.group.visible = parentActive;

      // Kalibr wing unfolding after pivot & ignition
      if (isKalibr) {
        const wingU = Math.min(1, Math.max(0, (mAge - kalibrLaunchDur) / 0.48));
        m.airframe.setWingDeploy(wingU);
      }

      // Advance detached Oreshnik Stage-1 ballistic tumble even after upper bus splits/impacts
      if (isOreshnik && m.stage1Body && m.stage1Visual) {
        if (!m.stage1Body.splashed && simDt > 0) {
          advanceOreshnikStage1Body(m.stage1Body, simDt, sampleWindXZ(m.stage1Body.pos.y), 0);
          if (m.stage1Body.splashed && m.stage1Body.splashPos) {
            impactVfx.spawnWaterSplash(
              m.stage1Body.splashPos,
              m.stage1Body.vel,
              1.45,
              (state.salvoSeed * 313 + idx * 17) >>> 0
            );
          }
        }
        const s1Alive = !m.stage1Body.splashed;
        m.stage1Visual.group.visible = s1Alive;
        if (s1Alive) {
          const b = m.stage1Body;
          const s1Dist = camera.position.distanceTo(_camDesiredPos.set(b.pos.x, b.pos.y, b.pos.z));
          const s1Scale = computeDisplayScale(state.camMode, s1Dist, state.range);
          m.stage1Visual.group.scale.setScalar(s1Scale);
          m.stage1Visual.group.position.set(b.pos.x, b.pos.y, b.pos.z);
          _tmpMat4.lookAt(
            _camTargetVec.set(0, 0, 0),
            _camDesiredPos.set(-b.forward.x, -b.forward.y, -b.forward.z),
            _upVec
          );
          _tmpQuatA.setFromRotationMatrix(_tmpMat4);
          _tmpEuler.set(b.euler.x, b.euler.y, b.euler.z);
          _tmpQuatB.setFromEuler(_tmpEuler);
          m.stage1Visual.group.quaternion.copy(_tmpQuatA).multiply(_tmpQuatB);
        }
      }

      // Aerodynamic & Staging State SSOT
      const aero = sampleAeroState(state.type, p, vel, mAge, fullDur, m.variation, m.reentryHeat, simDt);
      m.reentryHeat = isKalibr && mAge < kalibrLaunchDur ? 0.0 : aero.reentryHeat;
      m.airframe.setHeat(m.reentryHeat);

      if (parentActive) {
        // Oreshnik Stage-1 Detachment Event
        let nozzleLocalZ = m.airframe.sockets.nozzleZ;
        if (isOreshnik) {
          const st = computeOreshnikStageState(mAge, fullDur, m.variation);
          if (st.separated) {
            nozzleLocalZ = m.airframe.sockets.stage2NozzleZ;
            if (!m.stageSeparated) {
              m.stageSeparated = true;
              m.airframe.setStageSeparated(true);
              const sepSeed = (state.salvoSeed * 157 + idx * 43 + 9) >>> 0;
              m.stage1Body = createOreshnikStage1Body(
                p,
                vel,
                fwd,
                mAge,
                sepSeed
              );
              const interZ = (m.airframe.sockets.interstageZ || 4.9) * dispScale;
              const interPos = { x: p.x + fwd.x * interZ, y: p.y + fwd.y * interZ, z: p.z + fwd.z * interZ };
              eventPuffPool.spawnStagingPuff(interPos, vel, (state.salvoSeed * 71 + idx * 19) >>> 0);
              audioEngine.triggerStageSep({
                pos: interPos,
                cameraPos: camera.position,
                cameraRight: getCameraRightVec(),
                seed: sepSeed,
              });
            }
          }
        }

        // Kalibr Cold-Launch Pivot Side Divert Puffs (zero orange flame before ignition!)
        if (isKalibr && mAge >= kalibrPivotStartT && mAge < kalibrLaunchDur) {
          const jetActive = kalibrLaunchJetActive(mAge, m.variation);
          if (jetActive && !m.pivotJetWasActive) {
            const toTgtX = m.missileTarget.x - p.x;
            const toTgtY = m.missileTarget.y - p.y;
            const toTgtZ = m.missileTarget.z - p.z;
            const proj = toTgtX * fwd.x + toTgtY * fwd.y + toTgtZ * fwd.z;
            _acmDir.set(-(toTgtX - proj * fwd.x), -(toTgtY - proj * fwd.y), -(toTgtZ - proj * fwd.z));
            if (_acmDir.lengthSq() > 1e-4) {
              _acmDir.normalize();
              const braking = kalibrLaunchJetBraking(mAge, m.variation);
              const off = (braking ? 2.2 : -2.2) * dispScale;
              _acmPos.set(p.x + fwd.x * off, p.y + fwd.y * off, p.z + fwd.z * off);
              eventPuffPool.spawnAcmWisp(_acmPos, _acmDir, (idx * 61 + Math.round(mAge * 100)) >>> 0);
            }
          }
          m.pivotJetWasActive = jetActive;
        }

        // World nozzle & nose positions
        const nozW = nozzleLocalZ * dispScale;
        const noseW = m.airframe.sockets.noseZ * dispScale;
        _nozzlePos.set(p.x + fwd.x * nozW, p.y + fwd.y * nozW, p.z + fwd.z * nozW);
        _nosePos.set(p.x + fwd.x * noseW, p.y + fwd.y * noseW, p.z + fwd.z * noseW);

        // Volumetric Exhaust Plume (Sea-level Mach X-diamonds -> Stratospheric wide bell bloom)
        const ignitionRamp = isKalibr
          ? Math.min(1.0, Math.max(0.0, (mAge - kalibrLaunchDur) / 0.16))
          : 1.0;
        const effThrottle = aero.motorThrottle * ignitionRamp;

        // Physically damped aerodynamic slipstream direction + real curved wake bend
        const mSlip = updateSlipstream(m.slipstream, vel, fwd, simDt, 0.12);
        _bendVec.copy(mSlip.outBend);
        m.prevVel = { x: vel.x, y: vel.y, z: vel.z };

        if (plumeSlotIdx < MAX_PLUME_SLOTS && effThrottle > 0.02) {
          // Kalibr: blazing solid booster through climb/accel, then hot glowing amber-orange turbofan/afterburner!
          // Zircon: solid booster during initial launch boost, then blinding cyan-amber scramjet!
          let palette = 'solid';
          if (isKalibr) {
            palette = (mAge < kalibrLaunchDur + 3.0) ? 'solid' : 'kalibr_cruise';
          } else if (state.type === Type.Zircon) {
            palette = aero.phase === 'Boost' ? 'solid' : 'scramjet';
          }
          const nozR = isOreshnik && m.stageSeparated
            ? 0.94
            : m.airframe.sockets.bodyR * (state.type === Type.Zircon ? 0.90 : 0.94);
          plumePool.updateSlot(plumeSlotIdx++, {
            origin: _nozzlePos,
            forward: mSlip.outAxis,
            radius: nozR,
            length: Math.max(6.5, nozR * (isOreshnik ? 20.0 : (palette === 'kalibr_cruise' ? 14.5 : 18.0))),
            scale: dispScale,
            altitude: p.y,
            mach: aero.mach,
            throttle: effThrottle,
            palette,
            bend: _bendVec,
            time: simWallTime + idx * 1.13,
            seed: idx * 4.17 + 0.73,
          });
        }

        // Hypersonic / Cruise Sea-Skim Mach Water-Spray Wake (Kalibr & Zircon y < 48 m, speed > 200 m/s)
        if ((isKalibr && mAge >= kalibrLaunchDur) || state.type === Type.Zircon) {
          pushSkimWake(p, vel, state.type === Type.Zircon);
        }

        // Transonic Prandtl-Glauert Mach Vapor Cone (Mach 0.88..1.38)
        if (coneSlotIdx < 12 && aero.mach >= 0.88 && aero.mach <= 1.38 && aero.pressureRatio >= 0.18) {
          const midW = m.airframe.sockets.midZ * dispScale;
          _conePos.set(p.x + fwd.x * midW, p.y + fwd.y * midW, p.z + fwd.z * midW);
          machConePool.updateSlot(coneSlotIdx++, {
            origin: _conePos,
            forward: fwd,
            radius: m.airframe.sockets.bodyR * 4.5,
            length: m.airframe.sockets.bodyR * 9.5,
            scale: dispScale,
            mach: aero.mach,
            altitude: p.y,
            time: simWallTime + idx * 0.7,
            sunDir: activeSunDir,
            sunColor: activeSunColorLin,
            ambientSky: activeAmbientSkyLin,
          });
        }

        // Detached Bow-Shock Reentry Plasma Sheath & Ablative Sparks (Oreshnik / Hypersonic Dive)
        const oreshnikDiving = !isOreshnik || (vel.y < -160 && mAge > fullDur * 0.56);
        considerFlightAudio(
          p,
          vel,
          effThrottle,
          p.y,
          aero.mach,
          oreshnikDiving && m.reentryHeat > 0.22 && aero.mach >= 3.5
        );
        if (plasmaSlotIdx < 8 && oreshnikDiving && m.reentryHeat > 0.08 && aero.mach >= 2.8) {
          plasmaPool.updateSlot(plasmaSlotIdx++, {
            nosePos: _nosePos,
            forward: fwd,
            bodyRadius: m.airframe.sockets.bodyR,
            length: m.airframe.sockets.length * (isOreshnik && m.stageSeparated ? 1.15 : 1.45),
            heat: m.reentryHeat,
            mach: aero.mach,
            scale: dispScale,
            time: simWallTime + idx * 0.53,
            seed: idx * 2.71 + 0.5,
          });
        }
        if (simDt > 0 && oreshnikDiving && m.reentryHeat > 0.22 && aero.mach >= 3.2) {
          m.ablativeAccum += simDt * (35.0 + 45.0 * m.reentryHeat);
          while (m.ablativeAccum >= 1.0) {
            m.ablativeAccum -= 1.0;
            debrisSparks.emitAblativeSpark(
              _nosePos,
              vel,
              m.reentryHeat,
              (state.salvoSeed * 211 + idx * 71 + Math.round(state.elapsed * 1000)) >>> 0
            );
          }
        }

        // Photometric Wind-Sheared Cylindrical Contrail (persists back to launch ship + VLS deck confinement!)
        // Oreshnik phases & Kalibr cold-eject use separated trail keys so coast gaps NEVER bridge with right-angle lines!
        if (simDt > 0) {
          const emitCold = isKalibr && mAge <= kalibrEjectDur + 0.08;
          const emitMain = effThrottle > 0.05;
          const emitReentry = isOreshnik && oreshnikDiving && m.reentryHeat > 0.16 && aero.mach >= 3.0;
          if (emitCold || emitMain || emitReentry) {
            const trailStyle = emitCold
              ? 'cold_steam'
              : (emitReentry
                ? 'reentry'
                : (state.type === Type.Zircon || isKalibr ? 'scramjet' : 'solid'));
            let trailKey = `strike_${idx}`;
            if (isOreshnik) {
              trailKey = emitReentry
                ? `strike_re_${idx}`
                : (m.stageSeparated ? `strike_s2_${idx}` : `strike_s1_${idx}`);
            } else if (emitCold) {
              trailKey = `strike_cold_${idx}`;
            }
            const horizFromShip = Math.hypot(p.x, p.z);
            const shipDeckFloor = (emitCold || horizFromShip < 44.0) ? m.deckY : 0.35;
            contrailSystem.pushNode(trailKey, _nozzlePos, fwd, p.y, trailStyle, state.elapsed, shipDeckFloor);
          }
        }
      }

      // 16 Finned Cluster Submunition Darts Release & Ballistic Impact
      if (m.clusterPool && m.clusterDarts && m.clusterSplitSec >= 0) {
        const subAge = mAge - m.clusterSplitSec;
        if (subAge <= 0) {
          m.clusterPool.hideAll();
        } else {
          if (!m.clusterSplitTriggered) {
            m.clusterSplitTriggered = true;
            const splitPos = m.clusterDarts[0].pSplit;
            eventPuffPool.spawnStagingPuff(splitPos, vel, (state.salvoSeed * 149 + idx * 17) >>> 0);
          }
          for (let k = 0; k < m.clusterDarts.length; ++k) {
            const dart = m.clusterDarts[k];
            if (dart.exploded) {
              m.clusterPool.darts[k].visible = false;
              continue;
            }
            const ds = sampleClusterDartState(dart, subAge, sampleWindXZ(dart.pSplit.y * 0.5));
            if (ds.landed) {
              dart.exploded = true;
              m.clusterPool.darts[k].visible = false;
              const isLandHit = ds.pos.y > 2.0 || m.hitTerrain;
              spawnImpactBlast({
                pos: ds.pos,
                incomingDir: ds.vel,
                kind: 'cluster',
                surface: isLandHit ? 1 : 0,
                scale: 0.58,
                seed: dart.seed,
              });
              debrisSparks.spawnBlastSparks(ds.pos, { x: 0, y: 1, z: 0 }, WarheadKind.Cluster, 0.55, dart.seed);
              if (!isLandHit) {
                impactVfx.spawnWaterSplash(ds.pos, ds.vel, 0.72, dart.seed);
              }
              maybeApplyBargeDamage(ds.pos, 0.55, dart.seed);
              audioEngine.triggerImpact({
                kind: WarheadKind.Cluster,
                pos: ds.pos,
                cameraPos: camera.position,
                cameraRight: getCameraRightVec(),
                scale: 0.58,
                seed: dart.seed,
              });
            } else {
              m.clusterPool.setDartPose(k, ds.pos, ds.vel);
            }
          }
        }
      }

      // Main Warhead Terminal Impact (skipped when Oreshnik 6-RV MIRV pool drives all 6 cascading impacts!)
      if (!hasMirv && !active && !m.exploded) {
        m.exploded = true;
        const impPt = m.impactPoint || m.missileTarget;
        const impNrm = m.impactNormal || { x: 0, y: 1, z: 0 };
        const onLand = m.hitTerrain || impPt.y > 2.5;
        const seed = (state.salvoSeed * 173 + idx * 67 + 11) >>> 0;

        // Re-center nearest basalt cliff OBBs around impact point for accurate spatial diffraction!
        refreshWorldObbs(impPt);

        // If Cluster already released 16 darts, spawn a smaller carrier-bus impact
        const isClusterCarrier = state.warhead === WarheadKind.Cluster;
        const isNuclear = !isClusterCarrier && state.warhead === WarheadKind.Nuclear;

        // Physically coalesce closely-spaced salvo Nuclear strikes landing inside an already-active
        // nuclear fireball (prevents 6 identical 220m mushrooms stacking on the exact same 40m circle
        // while keeping full multi-mushroom salvos when dispersed widely!).
        let coalesceNuke = false;
        if (isNuclear) {
          let activeNukes = 0;
          for (let ni = recentNuclearBlasts.length - 1; ni >= 0; --ni) {
            const nb = recentNuclearBlasts[ni];
            if (state.elapsed - nb.t > 8.5) {
              recentNuclearBlasts.splice(ni, 1);
              continue;
            }
            activeNukes++;
            const d2 = (impPt.x - nb.x) * (impPt.x - nb.x) + (impPt.z - nb.z) * (impPt.z - nb.z);
            if (d2 < 180 * 180 && state.elapsed - nb.t < 5.0) {
              coalesceNuke = true;
            }
          }
          if (activeNukes >= 2) coalesceNuke = true;
          if (!coalesceNuke) {
            recentNuclearBlasts.push({ x: impPt.x, z: impPt.z, t: state.elapsed });
          }
        }

        const blastScale = isClusterCarrier
          ? 0.65
          : (state.type === Type.Oreshnik ? 1.32 : state.type === Type.Shtorm ? 1.12 : 1.0);

        if (!coalesceNuke) {
          spawnImpactBlast({
            pos: impPt,
            incomingDir: fwd,
            warhead: isClusterCarrier ? WarheadKind.Conventional : state.warhead,
            tier: state.nuclearTier,
            surface: onLand ? 1 : 0,
            scale: blastScale,
            seed,
          });
          audioEngine.triggerImpact({
            kind: isClusterCarrier ? WarheadKind.Conventional : state.warhead,
            tier: state.nuclearTier,
            pos: impPt,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            scale: blastScale,
            seed,
          });
          cameraDirector.notifyAcousticEvent({
            origin: impPt,
            strength: isNuclear ? 1.55 : 1.08,
            durationSec: isNuclear ? 0.48 : 0.30,
            kind: isNuclear ? 'nuclear' : 'impact',
            wallTime: simWallTime,
          });
        }
        maybeApplyBargeDamage(
          impPt,
          isNuclear ? Math.cbrt(state.nuclearTier) * 1.55 : blastScale,
          seed
        );
        debrisSparks.spawnBlastSparks(
          impPt,
          impNrm,
          isClusterCarrier || coalesceNuke ? WarheadKind.Conventional : state.warhead,
          isNuclear && !coalesceNuke ? Math.cbrt(state.nuclearTier) * 1.55 : blastScale,
          seed
        );
        if (!coalesceNuke) {
          debrisSparks.spawnTumblingChunks(
            impPt,
            { x: fwd.x * 140, y: Math.abs(fwd.y) * 120 + 55, z: fwd.z * 140 },
            isNuclear ? 22 : 14,
            seed
          );
        }
        if (!onLand && !coalesceNuke) {
          const splashScale = isNuclear
            ? 2.4 * Math.cbrt(state.nuclearTier)
            : (state.type === Type.Oreshnik ? 2.4 : state.type === Type.Shtorm ? 1.9 : 1.55);
          impactVfx.spawnWaterSplash(impPt, fwd, splashScale, seed);
        }
      }

      if (idx === 0 && !mirvSplitNow) {
        const phase = !active ? (m.hitTerrain ? 'Terrain Hit' : 'Impact') : aero.phase;
        lastLeadTelemetry = {
          phase,
          duration: effDur,
          elapsed: Math.min(mAge, effDur),
          altitudeM: active ? Math.max(0, p.y) : Math.max(0, (m.impactPoint || m.missileTarget).y),
          speedMps: active ? spd : 0,
          mach: active ? aero.mach : 0,
          progress: Math.min(1, mAge / Math.max(0.01, effDur)),
        };
        leadCamPos = active ? p : (m.impactPoint || m.missileTarget);
        leadCamFwd = fwd;
        leadCamMach = aero.mach;
        if (isOreshnik) {
          leadOreshnikStageState = computeOreshnikStageState(mAge, fullDur, m.variation);
        }
        if (isKalibr) {
          leadKalibrLaunchDur = kalibrLaunchDur;
        }
      }
    }

    // ------------------------------------------------------------------------
    // Step Oreshnik 6-Warhead Hypersonic MIRV Pool (cascading 0.75 s volley!)
    // ------------------------------------------------------------------------
    if (state.type === Type.Oreshnik && state.warhead !== WarheadKind.Cluster) {
      const mirvTel = mirvPool.update(simDt, state.elapsed, {
        wallTime: simWallTime,
        camera,
        camMode: state.camMode,
        range: state.range,
        viewportW: drawW,
        viewportH: drawH,
        dpr: renderer.getPixelRatio(),
        onMirvDeploy(pSplit, vSplit, salvoIndex, plan) {
          const depSeed = (state.salvoSeed * 223 + salvoIndex * 37 + 5) >>> 0;
          eventPuffPool.spawnStagingPuff(pSplit, vSplit, depSeed);
          audioEngine.triggerMirvDeploy({
            pos: pSplit,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            count: plan ? plan.count : 6,
            seed: depSeed,
          });
        },
        onAblativeSpark(spPos, spVel, heat, seed) {
          debrisSparks.emitAblativeSpark(spPos, spVel, heat, seed);
        },
        onTrailNode(trailKey, tPos, tFwdVec, alt, elapsedSec) {
          if (simDt > 0) {
            contrailSystem.pushNode(trailKey, tPos, tFwdVec, alt, 'reentry', elapsedSec, 0.35);
          }
        },
        onMirvImpact(rvPos, rvVel, rvIndex, seed) {
          const landH = state.showIslands && typeof islands.evalIslandHeight === 'function'
            ? islands.evalIslandHeight(rvPos.x, rvPos.z)
            : 0;
          const onLand = rvPos.y > 2.5 || landH > 1.5;
          const rvSpd = Math.hypot(rvVel.x, rvVel.y, rvVel.z);
          const rvDir = rvSpd > 1e-4
            ? { x: rvVel.x / rvSpd, y: rvVel.y / rvSpd, z: rvVel.z / rvSpd }
            : { x: 0, y: -1, z: 0 };
          refreshWorldObbs(rvPos);

          const isNucWh = state.warhead === WarheadKind.Nuclear;
          let spawnNuke = isNucWh && rvIndex < 2;
          if (spawnNuke) {
            let activeNukes = 0;
            for (let ni = recentNuclearBlasts.length - 1; ni >= 0; --ni) {
              if (state.elapsed - recentNuclearBlasts[ni].t > 8.5) {
                recentNuclearBlasts.splice(ni, 1);
                continue;
              }
              activeNukes++;
            }
            if (activeNukes >= 2) spawnNuke = false;
            else recentNuclearBlasts.push({ x: rvPos.x, z: rvPos.z, t: state.elapsed });
          }

          const rvWarhead = spawnNuke
            ? WarheadKind.Nuclear
            : (isNucWh ? WarheadKind.Thermobaric : state.warhead);
          const rvScale = spawnNuke ? 1.15 : 1.08;
          spawnImpactBlast({
            pos: rvPos,
            incomingDir: rvDir,
            warhead: rvWarhead,
            tier: state.nuclearTier,
            surface: onLand ? 1 : 0,
            scale: rvScale,
            seed,
          });
          debrisSparks.spawnBlastSparks(
            rvPos,
            { x: 0, y: 1, z: 0 },
            rvWarhead,
            spawnNuke ? Math.cbrt(state.nuclearTier) * 1.35 : rvScale,
            seed
          );
          debrisSparks.spawnTumblingChunks(
            rvPos,
            { x: rvDir.x * 130, y: Math.abs(rvDir.y) * 110 + 55, z: rvDir.z * 130 },
            14,
            seed
          );
          if (!onLand) {
            impactVfx.spawnWaterSplash(rvPos, rvDir, spawnNuke ? 2.1 : 1.65, seed);
          }
          maybeApplyBargeDamage(rvPos, spawnNuke ? Math.cbrt(state.nuclearTier) * 1.35 : 1.05, seed);
          audioEngine.triggerImpact({
            kind: rvWarhead,
            tier: state.nuclearTier,
            pos: rvPos,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            scale: rvScale,
            seed,
          });
          cameraDirector.notifyAcousticEvent({
            origin: rvPos,
            strength: spawnNuke ? 1.45 : 0.95,
            durationSec: spawnNuke ? 0.42 : 0.26,
            kind: spawnNuke ? 'nuclear' : 'impact',
            wallTime: simWallTime,
          });
        },
      });

      if (mirvTel && mirvTel.anyActive && mirvTel.leadActive) {
        considerFlightAudio(
          mirvTel.leadActive.pos,
          mirvTel.leadActive.vel,
          0.15,
          mirvTel.leadActive.altitudeM,
          mirvTel.peakMach,
          true
        );
      }

      const leadM = state.missiles[0];
      if (leadM && leadM.mirvPlan) {
        const leadAge = state.elapsed - leadM.launchDelay;
        if (leadAge >= leadM.mirvPlan.tSplit) {
          const effDur = leadM.effectiveDur;
          if (mirvTel && mirvTel.anyActive && mirvTel.centroid && mirvTel.leadActive) {
            const lv = mirvTel.leadActive.vel;
            const lvSpd = Math.hypot(lv.x, lv.y, lv.z);
            if (lvSpd > 1e-4) _mirvCamFwd.set(lv.x / lvSpd, lv.y / lvSpd, lv.z / lvSpd);
            else _mirvCamFwd.set(0, -1, 0);
            leadCamPos = mirvTel.centroid;
            leadCamFwd = _mirvCamFwd;
            leadCamMach = mirvTel.peakMach;
            leadMirvActiveCount = mirvTel.activeCount;
            leadMirvSpreadM = mirvTel.spreadM;
            lastLeadTelemetry = {
              phase: 'MIRV Reentry',
              duration: effDur,
              elapsed: Math.min(leadAge, effDur),
              altitudeM: Math.max(0, mirvTel.centroid.y),
              speedMps: mirvTel.leadActive.speed,
              mach: mirvTel.peakMach,
              progress: Math.min(1, leadAge / Math.max(0.01, effDur)),
            };
          } else {
            leadM.exploded = true;
            const impPt = leadM.impactPoint || leadM.missileTarget;
            leadCamPos = impPt;
            leadCamFwd = _mirvCamFwd;
            lastLeadTelemetry = {
              phase: 'Impact',
              duration: effDur,
              elapsed: effDur,
              altitudeM: Math.max(0, impPt.y),
              speedMps: 0,
              mach: 0,
              progress: 1,
            };
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // Step 30 mm Rotary CIWS Point-Defense (< 950 m leakers -> tracers + flak!)
    // ------------------------------------------------------------------------
    if (isAirDefense(state.type)) {
      ciwsSystem.update(simDt, state.elapsed, ciwsThreatsBuf, {
        salvoSeed: state.salvoSeed,
        viewportW: drawW,
        viewportH: drawH,
        dpr: renderer.getPixelRatio(),
        windXZ: wind0,
        onCiwsFire(origin, dir, meta) {
          audioEngine.triggerCiwsBurst({
            pos: origin,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            durationSec: 0.42,
            seed: (state.salvoSeed * 107 + (meta?.roundCounter || 1)) >>> 0,
          });
        },
        onCiwsKill(killPos, threatVel, threat, seed) {
          const m = threat && Number.isInteger(threat.missileIdx)
            ? state.missiles[threat.missileIdx]
            : null;
          if (m) {
            m.ciwsKilled = true;
            m.ciwsKillTime = state.elapsed;
            m.ciwsKillPos = { x: killPos.x, y: killPos.y, z: killPos.z };
            if (m.threatAirframe) m.threatAirframe.group.visible = false;
          }
          spawnImpactBlast({
            pos: killPos,
            kind: 'airburst_h2k',
            surface: 2,
            scale: 0.80,
            seed,
          });
          debrisSparks.spawnBlastSparks(killPos, { x: 0, y: 1, z: 0 }, 'airburst_h2k', 0.82, seed);
          debrisSparks.spawnTumblingChunks(
            killPos,
            { x: threatVel.x * 0.30, y: Math.max(24, threatVel.y * 0.22 + 30), z: threatVel.z * 0.30 },
            18,
            seed
          );
          audioEngine.triggerImpact({
            kind: 'h2k',
            isH2K: true,
            pos: killPos,
            cameraPos: camera.position,
            cameraRight: getCameraRightVec(),
            scale: 0.80,
            seed,
          });
          cameraDirector.notifyAcousticEvent({
            origin: killPos,
            strength: 0.85,
            durationSec: 0.24,
            kind: 'impact',
            wallTime: simWallTime,
          });
        },
      });
    }
  }

  // Push live low-altitude Kalibr / Zircon sea-skim wakes to ocean shader (0 when none active)
  lastSkimWakesCount = skimWakeIdx;
  ocean.setSkimWakes(skimWakeIdx > 0 ? skimWakesPool.slice(0, skimWakeIdx) : []);

  // Update procedural spatial flight Doppler bed & North-Atlantic ocean ambience
  if (nearestAudioPos && nearestAudioVel && !state.cleared) {
    audioEngine.updateFlightBed({
      nearestPos: nearestAudioPos,
      nearestVel: nearestAudioVel,
      cameraPos: camera.position,
      cameraRight: getCameraRightVec(),
      throttle: nearestAudioThrottle,
      altitudeM: nearestAudioAlt,
      mach: nearestAudioMach,
      isReentry: nearestAudioReentry,
      paused: state.paused,
    });
  } else {
    audioEngine.updateFlightBed({ throttle: 0, paused: true });
  }
  audioEngine.updateAmbience({
    windSpeed: Math.hypot(wind0.x, wind0.z),
    paused: state.paused,
  });

  // Update cinematic auto-camera director (100% hands-off when userOverride === true!)
  if (updateCamera && state.camMode !== 'inspect' && !cameraDirector.isUserOverride()) {
    const leadMissile = state.missiles[0] || null;
    cameraDirector.update({
      camMode: state.camMode,
      type: state.type,
      warhead: state.warhead,
      nuclearTier: state.nuclearTier,
      airDef: isAirDefense(state.type),
      start: getStart(),
      target: getTarget(),
      lead: leadMissile,
      leadPos: leadCamPos,
      leadFwd: leadCamFwd,
      mach: leadCamMach,
      samPos: leadCamPos,
      samFwd: leadCamFwd,
      threatPos: leadThreatPos,
      threatFwd: leadThreatFwd,
      samAlive: leadSamAlive,
      threatAlive: leadThreatAlive,
      airDefSubjects,
      oreshnikStageState: leadOreshnikStageState,
      kalibrLaunchDur: leadKalibrLaunchDur,
      mirvActiveCount: leadMirvActiveCount,
      mirvSpreadM: leadMirvSpreadM,
      elapsed: state.elapsed,
      progress: lastLeadTelemetry.progress,
      paused: state.paused,
      cleared: state.cleared,
      simDt,
      wallTime: simWallTime,
    }, Math.max(0.0001, rawDt));
  }

  // Sync unified atmosphere, ocean, basalt cliffs, auto-iris & contrails with live lights, waves & 3D OBBs
  const activePlumeLights = plumePool.getActivePlumeLights();
  const activeFlashLights = impactVfx.getActiveFlashLights();
  const mirvLights = state.type === Type.Oreshnik ? mirvPool.getActivePlasmaLights() : [];
  const ciwsLights = isAirDefense(state.type) ? ciwsSystem.getActiveMuzzleLights() : [];
  const strongestFlash = activeFlashLights.length > 0 ? activeFlashLights[0] : null;

  // Optical Auto-Exposure Iris adaptation from peak HDR detonation flash energy
  let peakFlashEnergy = 0;
  for (let i = 0; i < activeFlashLights.length; ++i) {
    const fl = activeFlashLights[i];
    const distM = Math.max(25, camera.position.distanceTo(fl.pos));
    const energy = Math.min(1.35, Math.max(0, (fl.intensity / 2400.0) * (340.0 / (distM + 140.0))));
    if (energy > peakFlashEnergy) peakFlashEnergy = energy;
  }
  if (typeof postBloom.updateExposureAdaptation === 'function') {
    postBloom.updateExposureAdaptation(Math.max(0.001, rawDt), peakFlashEnergy, activeMoodCfg.exposureBias);
  }

  if (strongestFlash && strongestFlash.intensity > 2.0) {
    dynamicBlastLight.position.copy(strongestFlash.pos);
    dynamicBlastLight.color.copy(strongestFlash.color);
    dynamicBlastLight.intensity = strongestFlash.intensity;
    dynamicBlastLight.distance = Math.max(400, strongestFlash.radius);
  } else {
    dynamicBlastLight.intensity = 0;
  }

  // Pack ALL active blast flashes + salvo rocket plumes + MIRV plasma + CIWS muzzle into 6 ocean reflection slots
  const MAX_OCEAN_ACTIVE_LIGHTS = 6;
  let oLightIdx = 0;
  for (let i = 0; i < activeFlashLights.length && oLightIdx < MAX_OCEAN_ACTIVE_LIGHTS; ++i) {
    const fl = activeFlashLights[i];
    oceanPlumeLightsBuf[oLightIdx].pos.copy(fl.pos);
    oceanPlumeLightsBuf[oLightIdx].col.copy(fl.col);
    oLightIdx++;
  }
  if (oLightIdx < MAX_OCEAN_ACTIVE_LIGHTS) {
    const rankedPlumes = [];
    for (let i = 0; i < activePlumeLights.length; ++i) {
      const pl = activePlumeLights[i];
      if (pl.position.y > 750) continue;
      const altFade = 1.0 / (1.0 + Math.max(0, pl.position.y) * 0.0085);
      rankedPlumes.push({ pl, score: pl.intensity * altFade });
    }
    for (let i = 0; i < mirvLights.length; ++i) {
      const ml = mirvLights[i];
      if (ml.intensity <= 0.05 || ml.position.y > 900) continue;
      const altFade = 1.0 / (1.0 + Math.max(0, ml.position.y) * 0.007);
      rankedPlumes.push({ pl: ml, score: ml.intensity * 1.4 * altFade });
    }
    for (let i = 0; i < ciwsLights.length; ++i) {
      const cl = ciwsLights[i];
      if (cl.intensity <= 0.05) continue;
      rankedPlumes.push({ pl: cl, score: cl.intensity * 1.2 });
    }
    rankedPlumes.sort((a, b) => b.score - a.score);
    for (let i = 0; i < rankedPlumes.length && oLightIdx < MAX_OCEAN_ACTIVE_LIGHTS; ++i) {
      const pl = rankedPlumes[i].pl;
      oceanPlumeLightsBuf[oLightIdx].pos.copy(pl.position);
      oceanPlumeLightsBuf[oLightIdx].col.set(
        pl.color.r * pl.intensity,
        pl.color.g * pl.intensity,
        pl.color.b * pl.intensity
      );
      oLightIdx++;
    }
  }
  for (let i = oLightIdx; i < 6; ++i) {
    oceanPlumeLightsBuf[i].pos.set(0, -9999, 0);
    oceanPlumeLightsBuf[i].col.set(0, 0, 0);
  }

  const camAlt = Math.max(0, camera.position.y);
  const impactWaves = impactVfx.getActiveOceanWaves();
  const airDef = isAirDefense(state.type);

  atmosphere.update(camera, camAlt, simWallTime, strongestFlash);
  ocean.update({
    time: simWallTime,
    camPos: camera.position,
    camAlt,
    sunDir: activeSunDir,
    windXZ: wind0,
    showIslands: state.showIslands,
    showTactical: state.camMode === 'overview' || state.manualAim,
    shipPose: { x: 0, z: -25.76, yaw: 0, active: !airDef },
    targetPose: { x: state.targetX, z: state.targetZ, yaw: 0.25, active: !airDef && state.targetY <= 2.5 },
    impactWaves,
    plumeLights: oceanPlumeLightsBuf,
    obsCenterYaw: packedWorldObbs.centerYaw,
    obsHalfExt: packedWorldObbs.halfExt,
    obsCount: packedWorldObbs.count,
  });
  islands.update({
    time: simWallTime,
    camPos: camera.position,
    camAlt,
    sunDir: activeSunDir,
    blastLight: strongestFlash,
    impactWaves,
    obsCenterYaw: packedWorldObbs.centerYaw,
    obsHalfExt: packedWorldObbs.halfExt,
    obsCount: packedWorldObbs.count,
  });

  // Update contrails & event puffs (advect only when simDt > 0; ALWAYS orient cylindrical ribbons to live camera!)
  _viewportVec.set(drawW, drawH);
  contrailSystem.update(
    simDt,
    simWallTime,
    camera,
    activeSunDir,
    sampleWindXZ,
    activePlumeLights,
    sceneRT.depthTexture,
    _viewportVec
  );
  eventPuffPool.update(
    simDt,
    simWallTime,
    camera,
    activeSunDir,
    sampleWindXZ,
    sceneRT.depthTexture,
    _viewportVec
  );

  // Render live Retina 2x AN/MPQ-65 PPI Tactical Radar Scope when visible in Air Defense (>= 900px only)
  if (tacticalRadar && airDef && state.camMode !== 'inspect' && isRadarViewportAllowed() && state.radarVisible) {
    const ciwsTel = ciwsSystem.getTelemetry();
    const threatAz = Math.atan2(state.targetX, state.targetZ);
    tacticalRadar.render({
      timeSec: simWallTime,
      maxRangeM: Math.max(4500, (state.range || 3500) + 900),
      origin: { x: 0, z: 0 },
      headingRad: threatAz,
      ciwsRangeM: 950,
      ciwsActive: Boolean(ciwsTel && ciwsTel.firing),
      palette: state.opticsMode === 'flir' ? 'amber' : 'phosphor',
      islands: state.showIslands ? DEFAULT_ISLAND_SPECS : [],
      interceptors: radarInterceptorsBuf,
      threats: radarThreatsBuf,
      interceptPoints: radarInterceptPtsBuf,
    });
  }
}

// ============================================================================
// 9. 5-Pass Linear HDR WebGL2 Frame Execution (Zero Feedback Loops!)
// ============================================================================
const _prevClearColor = new THREE.Color();

function renderFivePassFrame() {
  const inspect = state.camMode === 'inspect';

  // Pass 1: Full-Res HalfFloat Scene + Hardware Depth24/32 -> sceneRT
  renderer.autoClear = true;
  renderer.setRenderTarget(sceneRT);
  renderer.render(scene, camera);

  // Copy sceneRT -> color-only hdrRT (separate from depth-owning sceneRT -> zero WebGL2 feedback loop!)
  blitTarget(sceneRT.texture, hdrRT);

  if (!inspect) {
    // Pass 1c: Photometric Contrails & Confined Event Puffs -> color-only hdrRT
    // Samples sceneRT.depthTexture cleanly for soft occlusion behind cliffs/frigate/missiles!
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(hdrRT);
    renderer.render(smokeScene, camera);
    renderer.autoClear = prevAuto;

    // Pass 2: Half-Resolution Min/Max Linear Depth Downsample (RG16F) -> halfDepthRT
    halfDepthPass.render(renderer, sceneRT.depthTexture, camera.near, camera.far);

    // Pass 3: Half-Resolution Hardware-Scissored Raymarched Volumetrics -> volRT
    renderer.getClearColor(_prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(volRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(_prevClearColor, prevClearAlpha);

    const halfDepthTex = halfDepthPass.halfDepthRT.texture;
    plumePool.renderVolPass(renderer, camera, halfDepthTex, volRT);
    machConePool.renderVolPass(renderer, camera, halfDepthTex, volRT);
    plasmaPool.renderVolPass(renderer, camera, halfDepthTex, volRT);
    if (!impactVfx.hasActiveVols || impactVfx.hasActiveVols()) {
      impactVfx.renderVolPass(renderer, camera, halfDepthTex, volRT, sceneRT.depthTexture);
    }

    // Cross-Bilateral Depth-Aware Composite volRT -> color-only hdrRT (zero halos / hatching!)
    volCompositeMat.setCamera(camera);
    renderer.autoClear = false;
    renderer.setRenderTarget(hdrRT);
    renderer.render(volCompositeScene, orthoCam);

    // Pass 3c: Full-Resolution HDR Rocket Motor Torches, Reentry Meteor Glow & Shockwave Lance/WP/Sparks -> color-only hdrRT
    // Reads sceneRT.depthTexture cleanly with ZERO framebuffer feedback loop (hdrRT has no depth attachment!)
    _viewportVec.set(drawW, drawH);
    renderer.setRenderTarget(hdrRT);
    plumePool.renderTorchPass(renderer, camera, sceneRT.depthTexture, _viewportVec, simWallTime);
    plasmaPool.renderGlowPass(renderer, camera, sceneRT.depthTexture, _viewportVec, simWallTime);
    if (typeof impactVfx.renderPass3c === 'function') {
      impactVfx.renderPass3c(renderer, camera, sceneRT.depthTexture, _viewportVec);
    }
    renderer.autoClear = true;

    // Pass 4 (LAZY — 0.0 ms when no active shockwaves or reentry shimmer!)
    const shimmerProxies = plasmaPool.getHeatShimmerProxies();
    const hasShocks = typeof impactVfx.hasActiveShocks === 'function'
      ? impactVfx.hasActiveShocks(shimmerProxies)
      : impactVfx.hasActiveRefraction(shimmerProxies);
    if (hasShocks) {
      blitTarget(hdrRT.texture, sceneCopyRT);
      renderer.setRenderTarget(hdrRT);
      _viewportVec.set(drawW, drawH);
      const renderShockFn = typeof impactVfx.renderShockPass === 'function'
        ? impactVfx.renderShockPass
        : impactVfx.renderRefractionPass;
      renderShockFn(
        renderer,
        camera,
        sceneCopyRT.texture,
        sceneRT.depthTexture,
        _viewportVec,
        currentWorldObbs,
        shimmerProxies
      );
    }
  }

  // Pass 5: Dual-Kawase 4-Mip HDR Bloom + AgX Filmic + TPDF Dither -> Screen (null)
  postBloom.render(renderer, hdrRT.texture, null);
}

// ============================================================================
// 10. Boot-Time Zero-Stall GPU Warm-Up (Eliminates 533-800 ms First-Blast Stalls)
// ============================================================================
let bootWarmupMs = 0;
function warmUpAllPipelines() {
  const t0 = performance.now();
  camera.updateMatrixWorld();

  postBloom.warmUp(renderer);
  plumePool.warmUp(renderer, camera);
  plasmaPool.warmUp(renderer, camera);
  machConePool.warmUp(renderer, camera);
  contrailSystem.warmUp(renderer, camera);
  eventPuffPool.warmUp(renderer, camera);
  impactVfx.warmUp(renderer, camera);
  debrisSparks.warmUp(renderer, camera, scene);
  mirvPool.warmUp(renderer, camera);
  ciwsSystem.warmUp(renderer, camera);

  // Temporarily unhide ALL scene actors (coastal Patriot/Pantsir batteries, target barge,
  // MIRV cones, CIWS mounts, studio inspect rig, reticles) so ANGLE/Metal pre-compiles EVERY PSO on boot!
  const actors = [
    frigateHolder,
    patriotBattery.group,
    pantsirBattery.group,
    targetVessel.group,
    mirvPool.group,
    ciwsSystem.group,
    inspectGroup,
    studioDome,
    inspectFloor,
    targetReticle,
    aimReticle,
    aimPreviewLine,
  ];
  const savedVis = actors.map((a) => a.visible);
  for (const a of actors) a.visible = true;

  renderer.compile(scene, camera);

  // Force actual tiny 8x8 HalfFloat+Depth draw so ANGLE/Metal materializes PBR + battery PSOs now
  const tinyRT = new THREE.WebGLRenderTarget(8, 8, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture: createSceneDepthTexture(8, 8),
  });
  renderer.setRenderTarget(tinyRT);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  tinyRT.depthTexture.dispose();
  tinyRT.dispose();

  // Run ONE real end-to-end 5-pass pipeline warm-up using the exact live sceneRT/hdrRT/volRT/sceneCopyRT
  // + real DepthTexture & live active blast/shock/plume/plasma/contrail/spark/chunk so ANGLE/Metal
  // compiles EVERY exact RenderPipelineState format at boot (0 mid-flight re-specialization spikes!).
  const camFwd = new THREE.Vector3();
  camera.getWorldDirection(camFwd);
  const wPos = camera.position.clone().addScaledVector(camFwd, 120.0);
  plumePool.updateSlot(0, {
    origin: wPos,
    forward: camFwd,
    radius: 0.7,
    length: 12.0,
    scale: 1.0,
    altitude: 100.0,
    mach: 2.5,
    throttle: 1.0,
    palette: 'solid',
    time: 0.1,
  });
  plasmaPool.updateSlot(0, {
    nosePos: wPos,
    forward: camFwd,
    bodyRadius: 1.0,
    length: 16.0,
    heat: 0.9,
    mach: 6.5,
    scale: 1.0,
    time: 0.1,
  });
  machConePool.updateSlot(0, {
    origin: wPos,
    forward: camFwd,
    radius: 3.5,
    length: 7.0,
    scale: 1.0,
    mach: 1.02,
    altitude: 100.0,
    time: 0.1,
  });
  impactVfx.spawnBlast({ pos: wPos, kind: 'conventional', surface: 0, scale: 1.0, seed: 1 });
  impactVfx.spawnBlast({ pos: wPos, kind: 'nuclear', tier: 2, surface: 0, scale: 1.0, seed: 2 });
  impactVfx.spawnBlast({
    pos: wPos,
    incomingDir: { x: 0.45, y: -0.78, z: 0.43 },
    warhead: WarheadKind.Focused,
    surface: 0,
    scale: 1.0,
    seed: 3,
  });
  impactVfx.spawnWaterSplash(wPos, { x: 0, y: -1, z: 0.3 }, 1.0, 3);
  impactVfx.update(0.28, 0.28, sampleWindXZ, currentWorldObbs);
  debrisSparks.spawnH2KShower(wPos, { x: 0, y: -200, z: 500 }, 4);
  debrisSparks.spawnTumblingChunks(wPos, { x: 0, y: 20, z: 100 }, 8, 5);
  debrisSparks.update(0.016, 0.28, sampleWindXZ);
  contrailSystem.pushNode('warm', wPos, camFwd, 100, 'solid', 0.0);
  contrailSystem.pushNode('warm', wPos.clone().addScaledVector(camFwd, 8), camFwd, 100, 'solid', 0.1);
  contrailSystem.update(0.016, 0.1, camera, activeSunDir, sampleWindXZ, [], sceneRT.depthTexture, _viewportVec);
  eventPuffPool.spawnVlsDeckSteam({ x: 0, y: 8.6, z: 0 }, 8.4, 6);
  eventPuffPool.update(0.016, 0.1, camera, activeSunDir, sampleWindXZ, sceneRT.depthTexture, _viewportVec);

  renderFivePassFrame();

  clearAllVfx();
  simWallTime = 0.28;
  for (let i = 0; i < actors.length; ++i) actors[i].visible = savedVis[i];

  bootWarmupMs = performance.now() - t0;
}

// ============================================================================
// 11. Manual Aim & Fire Raycasting (Ocean + Sculpted Basalt Cliffs)
// ============================================================================
const raycaster = new THREE.Raycaster();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const pointerNDC = new THREE.Vector2();
const hitVec = new THREE.Vector3();

function raycastAimPoint(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);

  if (state.showIslands && islands.meshes.length > 0) {
    const cliffHits = raycaster.intersectObjects(islands.meshes, false);
    if (cliffHits.length > 0) {
      const p = cliffHits[0].point;
      const r = Math.hypot(p.x, p.z);
      let normal = { x: 0, y: 1, z: 0 };
      if (cliffHits[0].face) {
        const wn = cliffHits[0].face.normal.clone().transformDirection(cliffHits[0].object.matrixWorld).normalize();
        normal = { x: wn.x, y: wn.y, z: wn.z };
      }
      if (r >= 250 && r <= 12000) {
        return { x: p.x, y: Math.max(0, p.y), z: p.z, range: r, normal, onCliff: true };
      }
    }
  }

  aimPlane.constant = -state.targetY;
  if (!raycaster.ray.intersectPlane(aimPlane, hitVec)) return null;
  const r = Math.hypot(hitVec.x, hitVec.z);
  if (r < 250 || r > 12000) return null;
  return { x: hitVec.x, y: state.targetY, z: hitVec.z, range: r, normal: { x: 0, y: 1, z: 0 }, onCliff: false };
}

renderer.domElement.addEventListener('pointermove', (e) => {
  if (state.camMode === 'inspect' || (!state.manualAim && !e.shiftKey)) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
    hud.setAimHover(null, null);
    return;
  }
  const pt = raycastAimPoint(e.clientX, e.clientY);
  if (!pt) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
    hud.setAimHover(null, null);
    return;
  }
  const n = pt.normal || { x: 0, y: 1, z: 0 };
  aimReticle.position.set(pt.x + n.x * 0.9, Math.max(0.8, pt.y) + n.y * 0.9, pt.z + n.z * 0.9);
  alignObjectToNormal(aimReticle, n);
  aimReticle.visible = true;

  const bearing = ((Math.atan2(pt.x, pt.z) * 180) / Math.PI + 360) % 360;
  hud.setAimHover(pt.range, bearing);

  const start = getStart();
  const previewType = isAirDefense(state.type) ? Type.Kinzhal : state.type;
  const previewStart = isAirDefense(state.type) ? pt : start;
  const previewEnd = isAirDefense(state.type) ? start : pt;
  const v = makeVariation(0);
  const d = duration(previewType, previewStart, previewEnd, v);
  const pts = [];
  for (let s = 0; s <= 60; ++s) {
    const p = position(previewType, previewStart, previewEnd, s / 60, d, v);
    pts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  aimPreviewLine.geometry.setFromPoints(pts);
  aimPreviewLine.visible = true;
});

let downXY = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downXY = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downXY || Math.hypot(e.clientX - downXY.x, e.clientY - downXY.y) > 10) return;
  if (state.camMode === 'inspect' || (!state.manualAim && !e.shiftKey)) return;
  const pt = raycastAimPoint(e.clientX, e.clientY);
  if (!pt) return;
  state.targetX = pt.x;
  state.targetZ = pt.z;
  state.targetNormal = pt.normal || { x: 0, y: 1, z: 0 };
  if (pt.onCliff) {
    state.targetY = Math.min(300, Math.round(pt.y));
  }
  state.range = Math.min(10000, Math.max(250, pt.range));
  state.paused = false;
  state.cleared = false;
  _flyVel.set(0, 0, 0);
  cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
  rebuildScenario(false);
});

// ============================================================================
// 12. Modular Darkroom HUD Wiring (`createApogeeHud(api)`)
// ============================================================================
function exportActiveObj() {
  const meta = TYPE_META.find((m) => m.id === state.type) || TYPE_META[0];
  const obj = state.type === Type.Patriot ? exportPatriotOBJ(meta.name) : exportOBJ(state.type, meta.name);
  const blob = new Blob([obj], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${meta.name.toLowerCase()}.obj`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

const TIME_SCALE_STEPS = Object.freeze([0.1, 0.25, 0.5, 1.0, 1.5, 2.0]);

hud = createApogeeHud({
  state,
  Type,
  TYPE_ORDER,
  TYPE_META,
  WarheadKind,
  isAirDefense,
  onSelectType(typeId) {
    state.type = typeId;
    state.cleared = false;
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: state.camMode !== 'overview', resetBeats: true, nextMode: state.camMode });
    rebuildScenario(true);
  },
  onSelectCamera(camMode) {
    state.camMode = camMode;
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: camMode });
    applyCameraMode(true, true, false);
  },
  onResetCamera() {
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    applyCameraMode(true, true, false);
    if (state.paused && state.camMode !== 'inspect') {
      contrailSystem.updateOrientationOnly(camera);
    }
    renderFivePassFrame();
  },
  onReplay() {
    state.salvoSeed = (state.salvoSeed + 1) >>> 0;
    state.paused = false;
    state.cleared = false;
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    rebuildScenario(false);
    applyCameraMode(true, true, false);
  },
  onTogglePause() {
    state.paused = !state.paused;
    audioEngine.setPaused(state.paused);
  },
  onStepFrame() {
    state.paused = true;
    audioEngine.setPaused(true);
    const stepDt = 1 / 60;
    stepSimulationFrame(stepDt, { updateCamera: !cameraDirector.isUserOverride(), rawDt: stepDt });
    controls.update();
    if (state.camMode !== 'inspect' && cameraDirector.isUserOverride()) {
      cameraDirector.enforceManualClearance(3.5);
    }
    if (state.camMode !== 'inspect') {
      contrailSystem.updateOrientationOnly(camera);
      _viewportVec.set(drawW, drawH);
      eventPuffPool.update(0, simWallTime, camera, activeSunDir, sampleWindXZ, sceneRT.depthTexture, _viewportVec);
    }
    hud.syncUI();
    hud.updateTelemetry(getTelemetrySnapshot());
    renderFivePassFrame();
  },
  onAdjustTimeScale(deltaDir) {
    const dir = deltaDir >= 0 ? 1 : -1;
    let bestIdx = 0;
    let bestErr = 1e9;
    for (let i = 0; i < TIME_SCALE_STEPS.length; ++i) {
      const err = Math.abs(TIME_SCALE_STEPS[i] - state.timeScale);
      if (err < bestErr) {
        bestErr = err;
        bestIdx = i;
      }
    }
    const nextIdx = Math.max(0, Math.min(TIME_SCALE_STEPS.length - 1, bestIdx + dir));
    state.timeScale = TIME_SCALE_STEPS[nextIdx];
    audioEngine.setTimeScale(state.timeScale);
    hud.syncUI();
    return state.timeScale;
  },
  onToggleHudHide(force) {
    const nextHidden = typeof force === 'boolean'
      ? force
      : !document.body.classList.contains('hud-hidden');
    document.body.classList.toggle('hud-hidden', nextHidden);
    return nextHidden;
  },
  onClear() {
    state.cleared = true;
    state.elapsed = 0;
    clearAllVfx();
    resetMissileRuntimeFlags();
    hud.updateTelemetry(getTelemetrySnapshot());
  },
  onToggleAim(force) {
    state.manualAim = typeof force === 'boolean' ? force : !state.manualAim;
    if (!state.manualAim) {
      aimReticle.visible = false;
      aimPreviewLine.visible = false;
      hud.setAimHover(null, null);
    }
    applyCameraMode(false);
  },
  onToggleAutoLoop(force) {
    state.autoLoop = typeof force === 'boolean' ? force : !state.autoLoop;
  },
  onSetTimeScale(v) {
    if (Number.isFinite(v)) {
      state.timeScale = Math.min(3.0, Math.max(0.1, v));
      audioEngine.setTimeScale(state.timeScale);
    }
  },
  onParamChange(key, val) {
    if (key === 'range') {
      state.range = val;
      state.targetX = 0;
      state.targetZ = val;
      state.targetNormal = { x: 0, y: 1, z: 0 };
      rebuildScenario(true);
      return;
    }
    state[key] = val;
    if (key === 'autoRotate') return;
    if (key === 'wireframe') {
      if (inspectAirframe) inspectAirframe.setWireframe(Boolean(val));
      return;
    }
    rebuildScenario(false);
  },
  onSelectWarhead(wh) {
    state.warhead = wh;
    rebuildScenario(false);
  },
  onSelectThreatMode(mode) {
    const k = String(mode || 'kinzhal').toLowerCase();
    state.threatMode = AIR_DEFENSE_THREATS.includes(k) ? k : 'kinzhal';
    rebuildScenario(false);
  },
  onToggleRadar(visible) {
    if (!isRadarViewportAllowed()) {
      state.radarVisible = false;
      return;
    }
    const next = typeof visible === 'boolean' ? visible : !state.radarVisible;
    desktopRadarPref = next;
    state.radarVisible = next;
  },
  onSelectLightingMood(mood) {
    applyLightingMood(mood, { resetIris: false });
  },
  onSelectOpticsMode(mode) {
    applyOpticsMode(mode);
  },
  onToggleAudio() {
    audioEngine.toggle();
    audioEngine.setPaused(state.paused);
    audioEngine.setTimeScale(state.timeScale);
  },
  getAudioEnabled: () => audioEngine.isEnabled(),
  onExportObj: exportActiveObj,
  onReset() {
    Object.assign(state, DEFAULT_STATE);
    desktopRadarPref = true;
    syncRadarForViewport();
    state.targetNormal = { x: 0, y: 1, z: 0 };
    applyLightingMood(DEFAULT_STATE.lightingMood, { resetIris: true });
    applyOpticsMode(DEFAULT_STATE.opticsMode);
    audioEngine.setTimeScale(state.timeScale);
    audioEngine.setPaused(state.paused);
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    rebuildScenario(true);
  },
  getTelemetrySnapshot,
  getModelSpecs,
  getCrossLinkStatus,
});

audioEngine.onChange(() => {
  if (hud && typeof hud.syncAudioButton === 'function') {
    hud.syncAudioButton();
  }
});

// ============================================================================
// 13. Responsive Resize & Tab-Switch Visibility Protection
// ============================================================================
function handleResize() {
  const prevRadarVis = state.radarVisible;
  const nextRadarVis = syncRadarForViewport();
  if (hud && nextRadarVis !== prevRadarVis) {
    hud.syncUI();
  }

  const w = Math.max(1, container.clientWidth);
  const h = Math.max(1, container.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h);

  renderer.getDrawingBufferSize(drawSize);
  const nw = Math.max(4, Math.floor(drawSize.x));
  const nh = Math.max(4, Math.floor(drawSize.y));
  if (nw !== drawW || nh !== drawH) {
    drawW = nw;
    drawH = nh;
    sceneRT.setSize(drawW, drawH);
    if (sceneRT.depthTexture) sceneRT.depthTexture.dispose();
    sceneRT.depthTexture = createSceneDepthTexture(drawW, drawH);
    hdrRT.setSize(drawW, drawH);
    volRT.setSize(Math.max(2, Math.floor(drawW * VOL_SCALE)), Math.max(2, Math.floor(drawH * VOL_SCALE)));
    sceneCopyRT.setSize(drawW, drawH);
    halfDepthPass.resize(drawW, drawH);
    volCompositeMat.setTextures(volRT.texture, sceneRT.depthTexture, halfDepthPass.halfDepthRT.texture);
    postBloom.resize(drawW, drawH);
  }
}
window.addEventListener('resize', handleResize);

// Rolling Frame Timing Stats for Perf Verification
const perfWindow = new Float32Array(120);
let perfCursor = 0;
let perfSamples = 0;
let perfMaxMs = 0;
let lastFrameMs = 16.6;

function recordFrameMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0 || ms > 1000) return;
  lastFrameMs = ms;
  perfWindow[perfCursor] = ms;
  perfCursor = (perfCursor + 1) % perfWindow.length;
  if (perfSamples < perfWindow.length) perfSamples++;
  if (ms > perfMaxMs) perfMaxMs = ms;
}

function getPerfStats() {
  const n = perfSamples;
  if (n === 0) {
    return { avgMs: 0, avgFps: 0, p95Ms: 0, maxMs: 0, lastFrameMs, samples: 0, bootWarmupMs };
  }
  const sorted = Array.from(perfWindow.subarray(0, n)).sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < n; ++i) sum += sorted[i];
  const avgMs = sum / n;
  const p95Ms = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
  return {
    avgMs: Number(avgMs.toFixed(2)),
    avgFps: Number((1000 / Math.max(0.1, avgMs)).toFixed(2)),
    p95Ms: Number(p95Ms.toFixed(2)),
    maxMs: Number(perfMaxMs.toFixed(2)),
    lastFrameMs: Number(lastFrameMs.toFixed(2)),
    samples: n,
    bootWarmupMs: Number(bootWarmupMs.toFixed(2)),
  };
}

let lastNow = performance.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearFreeFlightInput();
  } else {
    lastNow = performance.now();
  }
});
window.addEventListener('focus', () => {
  lastNow = performance.now();
});

// ============================================================================
// 14. Main Animation Loop
// ============================================================================
let hudFrameCounter = 0;
function animate(now) {
  requestAnimationFrame(animate);
  const frameDeltaMs = now - lastNow;
  lastNow = now;

  // Guard against tab-switch spikes
  const rawDt = Math.min(0.05, Math.max(0.0001, frameDeltaMs / 1000));
  const simDt = state.paused ? 0 : rawDt * state.timeScale;

  const tWorkStart = performance.now();
  updateFreeFlight(rawDt);
  stepSimulationFrame(simDt, { updateCamera: !cameraDirector.isUserOverride(), rawDt });
  controls.update();
  if (state.camMode !== 'inspect' && cameraDirector.isUserOverride()) {
    cameraDirector.enforceManualClearance(3.5);
  }

  // Keep contrails cylindrical & facing live camera even when paused & orbited 90 deg or flown around!
  if (state.paused && state.camMode !== 'inspect') {
    contrailSystem.updateOrientationOnly(camera);
    _viewportVec.set(drawW, drawH);
    eventPuffPool.update(0, simWallTime, camera, activeSunDir, sampleWindXZ, sceneRT.depthTexture, _viewportVec);
  }

  renderFivePassFrame();

  if (state.camMode !== 'inspect' && ((hudFrameCounter++ & 1) === 0 || state.paused)) {
    hud.updateTelemetry(getTelemetrySnapshot());
  }

  const workMs = performance.now() - tWorkStart;
  if (frameDeltaMs > 1 && frameDeltaMs < 250) {
    recordFrameMs(frameDeltaMs);
  } else {
    recordFrameMs(workMs);
  }
}

// ============================================================================
// 15. Deterministic Verification & Debug Harness (`window.__apogeeDebug`)
// ============================================================================
function resolveTypeInput(val) {
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    const match = TYPE_META.find((m) => m.name.toLowerCase() === lower);
    if (match) return match.id;
  }
  return val;
}

const apogeeDebugApi = {
  Type,
  WarheadKind,
  TYPE_META,
  AIR_DEFENSE_THREATS,
  state,
  camera,
  controls,
  scene,
  setCaptureMode(enabled) {
    externalCaptureMode = Boolean(enabled);
    document.body.classList.toggle('capture-mode', externalCaptureMode);
  },
  configure(patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    let needReframe = false;
    if (patch.type !== undefined) { state.type = resolveTypeInput(patch.type); needReframe = true; }
    if (patch.warhead !== undefined) state.warhead = patch.warhead;
    if (patch.nuclearTier !== undefined) state.nuclearTier = patch.nuclearTier;
    if (patch.threatMode !== undefined) {
      const k = String(patch.threatMode || 'kinzhal').toLowerCase();
      state.threatMode = AIR_DEFENSE_THREATS.includes(k) ? k : 'kinzhal';
    }
    if (patch.radarVisible !== undefined) {
      desktopRadarPref = Boolean(patch.radarVisible);
      syncRadarForViewport();
    }
    if (patch.lightingMood !== undefined) applyLightingMood(patch.lightingMood, { resetIris: true });
    if (patch.opticsMode !== undefined) applyOpticsMode(patch.opticsMode);
    if (patch.salvoCount !== undefined) state.salvoCount = patch.salvoCount;
    if (patch.range !== undefined) {
      state.range = patch.range;
      if (patch.targetX === undefined) state.targetX = 0;
      if (patch.targetZ === undefined) state.targetZ = patch.range;
      needReframe = true;
    }
    if (patch.targetX !== undefined) state.targetX = patch.targetX;
    if (patch.targetY !== undefined) state.targetY = patch.targetY;
    if (patch.targetZ !== undefined) state.targetZ = patch.targetZ;
    if (patch.dispersion !== undefined) state.dispersion = patch.dispersion;
    if (patch.missChance !== undefined) state.missChance = patch.missChance;
    if (patch.arcScale !== undefined) state.arcScale = patch.arcScale;
    if (patch.arcPattern !== undefined) state.arcPattern = patch.arcPattern;
    if (patch.configuredSpeed !== undefined) state.configuredSpeed = patch.configuredSpeed;
    if (patch.configuredAcceleration !== undefined) state.configuredAcceleration = patch.configuredAcceleration;
    if (patch.showIslands !== undefined) state.showIslands = Boolean(patch.showIslands);
    if (patch.autoLoop !== undefined) state.autoLoop = Boolean(patch.autoLoop);
    if (patch.wireframe !== undefined) state.wireframe = Boolean(patch.wireframe);
    if (patch.autoRotate !== undefined) state.autoRotate = Boolean(patch.autoRotate);
    if (patch.salvoSeed !== undefined) state.salvoSeed = patch.salvoSeed >>> 0;
    if (patch.camMode !== undefined) { state.camMode = patch.camMode; needReframe = true; }
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    hud.renderTypeButtons();
    rebuildScenario(false);
    if (needReframe) applyCameraMode(true, true, false);
    hud.syncUI();
  },
  setType(typeId) {
    state.type = resolveTypeInput(typeId);
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    hud.renderTypeButtons();
    rebuildScenario(false);
    applyCameraMode(true, true, false);
    hud.syncUI();
  },
  setWarhead(wh, tier = state.nuclearTier) {
    state.warhead = wh;
    state.nuclearTier = tier;
    rebuildScenario(false);
  },
  setSalvo(n) {
    state.salvoCount = Math.max(1, Math.min(6, Math.round(n)));
    rebuildScenario(false);
  },
  setAutoLoop(flag) {
    state.autoLoop = Boolean(flag);
    hud.syncUI();
  },
  setCamMode(mode) {
    state.camMode = mode;
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: mode });
    applyCameraMode(true, true, false);
    hud.syncUI();
    renderFivePassFrame();
  },
  setLightingMood(mood) {
    const key = applyLightingMood(mood, { resetIris: true });
    stepSimulationFrame(0, { updateCamera: false, rawDt: 0 });
    hud.syncUI();
    renderFivePassFrame();
    return key;
  },
  setOpticsMode(mode) {
    const normalized = applyOpticsMode(mode);
    hud.syncUI();
    renderFivePassFrame();
    return normalized;
  },
  setThreatMode(mode) {
    const k = String(mode || 'kinzhal').toLowerCase();
    state.threatMode = AIR_DEFENSE_THREATS.includes(k) ? k : 'kinzhal';
    rebuildScenario(false);
    hud.syncUI();
    renderFivePassFrame();
    return state.threatMode;
  },
  setRadarVisible(visible) {
    desktopRadarPref = Boolean(visible);
    syncRadarForViewport();
    if (state.radarVisible) {
      stepSimulationFrame(0, { updateCamera: false, rawDt: 0 });
    }
    hud.syncUI();
    return state.radarVisible;
  },
  getRadarVisible() {
    return isRadarViewportAllowed() && state.radarVisible !== false;
  },
  getRadarStats() {
    return {
      visible: isRadarViewportAllowed() && state.radarVisible !== false,
      viewportAllowed: isRadarViewportAllowed(),
      renderCount: tacticalRadar ? tacticalRadar.getRenderCount() : 0,
    };
  },
  toggleAudio() {
    audioEngine.toggle();
    hud.syncAudioButton();
    return audioEngine.isEnabled();
  },
  setAudioEnabled(enabled) {
    audioEngine.setEnabled(Boolean(enabled));
    hud.syncAudioButton();
    return audioEngine.isEnabled();
  },
  clearScene() {
    state.cleared = true;
    state.elapsed = 0;
    clearAllVfx();
    resetMissileRuntimeFlags();
    hud.syncUI();
    hud.updateTelemetry(getTelemetrySnapshot());
    renderFivePassFrame();
  },
  triggerImpact(opts = {}) {
    const pos = opts.pos || { x: state.targetX, y: Math.max(0, state.targetY), z: state.targetZ };
    const normal = opts.normal || { x: 0, y: 1, z: 0 };
    const kind = opts.kind ?? opts.warhead ?? state.warhead;
    const tier = opts.tier ?? state.nuclearTier;
    const surface = opts.surface ?? (pos.y > 16 ? 2 : pos.y > 2.5 ? 1 : 0);
    const scale = opts.scale ?? 1.0;
    const seed = opts.seed ?? 77;
    refreshWorldObbs(pos);
    spawnImpactBlast({
      pos,
      incomingDir: opts.incomingDir || { x: 0.42, y: -0.82, z: 0.39 },
      warhead: typeof kind === 'number' ? kind : undefined,
      kind: typeof kind === 'string' ? kind : undefined,
      tier,
      surface,
      scale,
      seed,
    });
    maybeApplyBargeDamage(pos, scale, seed);
    audioEngine.triggerImpact({
      kind,
      tier,
      pos,
      cameraPos: camera.position,
      cameraRight: getCameraRightVec(),
      scale,
      seed,
    });
    debrisSparks.spawnBlastSparks(pos, normal, kind, scale, seed);
    if (surface === 0 && opts.splash !== false) {
      impactVfx.spawnWaterSplash(pos, opts.incomingDir || { x: 0.42, y: -0.82, z: 0.39 }, opts.splashScale ?? 1.6, seed);
    }
    const totalAdv = Math.max(0, Number.isFinite(opts.advanceSec) ? opts.advanceSec : 0.016);
    if (totalAdv <= 0.05) {
      stepSimulationFrame(totalAdv, { updateCamera: false, rawDt: Math.max(0.016, totalAdv) });
    } else {
      const subDt = 0.025;
      const nSteps = Math.ceil(totalAdv / subDt);
      for (let i = 0; i < nSteps; ++i) {
        const sDt = Math.min(subDt, totalAdv - i * subDt);
        stepSimulationFrame(sDt, { updateCamera: false, rawDt: Math.max(0.016, sDt) });
      }
    }
    renderFivePassFrame();
  },
  stepTo(targetSec, dt = 0.025) {
    state.paused = false;
    state.cleared = false;
    state.elapsed = 0;
    _flyVel.set(0, 0, 0);
    cameraDirector.engage({ snap: true, resetBeats: true, nextMode: state.camMode });
    if (state.camMode !== 'inspect') {
      cameraDirector.configureMode(state.camMode, {
        start: getStart(),
        target: getTarget(),
        trajectoryLinesGroup,
        lead: state.missiles[0] || null,
        airDef: isAirDefense(state.type),
        forceSnap: true,
        preserveOverride: false,
      });
    }
    clearAllVfx();
    resetMissileRuntimeFlags();

    const stepDt = Math.max(0.005, Math.min(0.05, dt));
    const clampedTarget = Math.max(0, targetSec);
    const steps = clampedTarget <= 0 ? 1 : Math.ceil(clampedTarget / stepDt);
    for (let i = 0; i < steps; ++i) {
      const sDt = clampedTarget <= 0 ? 0 : Math.min(stepDt, clampedTarget - i * stepDt);
      stepSimulationFrame(sDt, { updateCamera: true, rawDt: Math.max(0.016, sDt) });
    }
    state.paused = true;
    controls.update();
    contrailSystem.updateOrientationOnly(camera);
    hud.syncUI();
    hud.updateTelemetry(getTelemetrySnapshot());
    renderFivePassFrame();
  },
  setCamera(px, py, pz, tx, ty, tz) {
    inspectGoalPos = null;
    inspectGoalTarget = null;
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    controls.update();
    cameraDirector.markUserOverride();
    cameraDirector.syncExternalPose();
    stepSimulationFrame(0, { updateCamera: false, rawDt: 0 });
    contrailSystem.updateOrientationOnly(camera);
    renderFivePassFrame();
  },
  getCameraDirectorState: () => cameraDirector.getDebugState(),
  cameraDirector,
  renderNow() {
    controls.update();
    if (state.camMode !== 'inspect') {
      contrailSystem.updateOrientationOnly(camera);
    }
    renderFivePassFrame();
  },
  resetPerfStats() {
    perfCursor = 0;
    perfSamples = 0;
    perfMaxMs = 0;
  },
  getPerfStats,
  getSimTelemetry: getTelemetrySnapshot,
  getContrailStats: () => contrailSystem.getTrailStats(),
  getPlumeStats: () => plumePool.getActiveSlots(),
  getMirvTelemetry: () => mirvPool.getMirvTelemetry(),
  getCiwsTelemetry: () => ciwsSystem.getTelemetry(),
  getTargetDamage: () => targetVessel.getDamageState(),
  getBatteryDamage: () => getActiveBattery().getDamageState(),
  getAudioState: () => audioEngine.getDiagnostics(),
  getExposureAdapt: () => (typeof postBloom.getExposureAdapt === 'function' ? postBloom.getExposureAdapt() : 1.0),
  getOpticsMode: () => state.opticsMode,
  getLightingMood: () => state.lightingMood,
  getSkimWakes: () => skimWakesPool.slice(0, lastSkimWakesCount).map((w) => ({ ...w })),
  getSlipstreamStats: () => state.missiles.map((m, idx) => ({
    idx,
    airDef: m.airDef,
    axis: m.slipstream ? { x: m.slipstream.outAxis.x, y: m.slipstream.outAxis.y, z: m.slipstream.outAxis.z } : null,
    bend: m.slipstream ? { x: m.slipstream.outBend.x, y: m.slipstream.outBend.y, z: m.slipstream.outBend.z } : null,
    bendMag: m.slipstream ? Number(m.slipstream.outBend.length().toFixed(4)) : 0,
    threatBendMag: m.threatSlipstream ? Number(m.threatSlipstream.outBend.length().toFixed(4)) : 0,
  })),
  getState() {
    return {
      type: state.type,
      warhead: state.warhead,
      nuclearTier: state.nuclearTier,
      threatMode: state.threatMode,
      radarVisible: state.radarVisible,
      lightingMood: state.lightingMood,
      opticsMode: state.opticsMode,
      salvoCount: state.salvoCount,
      camMode: state.camMode,
      elapsed: state.elapsed,
      flightDuration: state.flightDuration,
      paused: state.paused,
      cleared: state.cleared,
      autoLoop: state.autoLoop,
      showIslands: state.showIslands,
      obbCount: currentWorldObbs.length,
      missiles: state.missiles.map((m) => ({
        airDef: m.airDef,
        launched: m.launched,
        exploded: m.exploded,
        intercepted: m.intercepted,
        hitToKill: m.hitToKill,
        ciwsKilled: Boolean(m.ciwsKilled),
        threatKey: m.threatKey || null,
        missDistance: m.missDistance,
        maneuverProfile: m.maneuverProfile || null,
        maxEvasionDisplacementM: m.maxEvasionDisplacementM || 0,
        peakSamLateralG: m.peakSamLateralG || 0,
        threatImpacted: Boolean(m.threatImpacted),
        samEndTime: m.samEndTime || 0,
        threatDur: m.threatDur || 0,
        stageSeparated: m.stageSeparated,
        hasMirvPlan: Boolean(m.mirvPlan),
        reentryHeat: m.reentryHeat,
        acmPulseCount: m.acmPulses ? m.acmPulses.length : 0,
        peakThreatLateralG: m.peakThreatLateralG || 0,
      })),
    };
  },
  getDiffractionProbe(px, py, pz, ox, oy, oz, frontW = 14) {
    if (isShockwaveLinked && typeof impactVfx.getDiffractionProbe === 'function') {
      const probe = impactVfx.getDiffractionProbe(
        { x: px, y: py, z: pz },
        { x: ox, y: oy, z: oz },
        { frontWidthM: frontW, obbs: currentWorldObbs }
      );
      return { ...probe.air, air: probe.air, sea: probe.sea, engine: 'shockwave-live' };
    }
    return evaluateObstacleDiffractionJS(px, py, pz, ox, oy, oz, frontW, currentWorldObbs);
  },
  getBridgeStatus: getCrossLinkStatus,
  getCrossLinkStatus,
  whenFrigateReady() {
    return frigateReadyPromise;
  },
};

window.__apogeeDebug = apogeeDebugApi;
window.__apogee = apogeeDebugApi;

// ============================================================================
// 16. Boot Sequence: Apply Mood/Optics -> Build Scenario -> Zero-Stall Warm-Up -> rAF
// ============================================================================
applyLightingMood(state.lightingMood, { resetIris: true });
applyOpticsMode(state.opticsMode);
rebuildScenario(true);
warmUpAllPipelines();
lastNow = performance.now();
requestAnimationFrame(animate);
