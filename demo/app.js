import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  Type,
  TYPE_META,
  WarheadKind,
  clusterAirDrag,
  dragTravelTime,
  clusterFallSeconds,
  nuclearYieldForTier,
  nuclearPressureFront,
  isAirDefense,
  defaultVariation,
  profile,
  duration,
  position,
  guide,
  kalibrLaunchAxis,
  kalibrLaunchDuration,
  kalibrPivotStart,
  kalibrEjectionDuration,
  kalibrLaunchJetActive,
  kalibrLaunchJetBraking,
  buildGeometryBuffers,
  exportOBJ,
  noseTip,
  tailTip,
  bodyRadius,
  outerRadius,
  sub,
  mag,
} from './missile_math.js';
import {
  buildPatriotVisualBuffers,
  patriotVisualSpec,
  simulatePatriotIntercept,
  exportPatriotOBJ,
} from './patriot_sim.js';

const state = {
  type: Type.Kinzhal,
  range: 3500,
  targetX: 0,
  targetZ: 3500,
  targetY: 0,
  targetNormal: { x: 0, y: 1, z: 0 },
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
  camMode: 'overview',
  showIslands: true,
  manualAim: false,
  paused: false,
  wireframe: false,
  autoRotate: true,
  elapsed: 0,
  flightDuration: 1,
  missiles: [],
  chartAltData: [],
  chartSpdData: [],
};

// --- Atmosphere & Color Constants (Twilight Storm Aerospace Palette — Single Linear Source of Truth) ---
const HORIZON_HEX = 0x162438;
const FOG_COLOR = new THREE.Color(HORIZON_HEX); // THREE.Color converts sRGB hex -> linear automatically!
const SUN_DIR = new THREE.Vector3(0.46, 0.145, -0.875).normalize();
const MAX_PLUME_LIGHTS = 4;

// --- Renderer & Post-Processing ---
const container = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setClearColor(0x08111e, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const flightFog = new THREE.FogExp2(HORIZON_HEX, 0.000145);
scene.fog = flightFog;

const camera = new THREE.PerspectiveCamera(46, container.clientWidth / container.clientHeight, 4, 48000);
camera.position.set(1700, 920, 1950);

const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(container.clientWidth, container.clientHeight),
  0.46, // strength: crisp HDR core glow without muddying airframe edges
  0.42, // radius
  0.86  // threshold
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.492;
controls.minDistance = 8;

let camGoalPos = null;
let camGoalTarget = null;
let hasFramedOnce = false;
controls.addEventListener('start', () => {
  camGoalPos = null;
  camGoalTarget = null;
});

// --- Procedural Seeded Helpers ---
function hash01(seed, salt) {
  let x = (seed ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function hash3(x, y, z, seed) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise3(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  return lerp(
    lerp(lerp(n000, n100, ux), lerp(n010, n110, ux), uy),
    lerp(lerp(n001, n101, ux), lerp(n011, n111, ux), uy),
    uz
  );
}

function ridgedFbm3(x, y, z, seed, octaves = 4) {
  let sum = 0, amp = 0.55, freq = 1.0, norm = 0;
  for (let i = 0; i < octaves; ++i) {
    const n = smoothNoise3(x * freq, y * freq, z * freq, seed + i * 31) * 2 - 1;
    const ridge = 1 - Math.abs(n);
    sum += ridge * ridge * amp;
    norm += amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum / Math.max(1e-4, norm);
}

// --- Procedural PMREM Studio + Twilight Sky Environment Map ---
function buildEnvironmentMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0a1422);

  // Sky hemisphere dome gradient
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 zenith = vec3(0.06, 0.13, 0.26);
        vec3 mid = vec3(0.18, 0.30, 0.44);
        vec3 horizon = vec3(0.36, 0.46, 0.58);
        vec3 sea = vec3(0.04, 0.08, 0.13);
        vec3 col = h >= 0.0
          ? mix(horizon, mix(mid, zenith, smoothstep(0.12, 0.78, h)), smoothstep(0.0, 0.32, h))
          : mix(horizon * 0.45, sea, smoothstep(0.0, -0.45, h));
        // Warm key horizon band for crisp titanium bevel reflections
        vec3 sunDir = normalize(vec3(0.55, 0.28, 0.78));
        float s = pow(max(dot(vDir, sunDir), 0.0), 18.0);
        col += vec3(1.9, 1.35, 0.92) * s * 1.4;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), domeMat));

  // Crisp studio softbox strips for anodized metallic specular streaks
  const addSoftbox = (color, intensity, pos, rot, sx, sy) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(sx, sy),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
    );
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    envScene.add(m);
  };
  addSoftbox(0xfff1dc, 3.6, [8, 6, 9], [-0.45, 0.65, 0], 10, 3.5);
  addSoftbox(0x9bd6ff, 2.8, [-9, 4, -7], [0.35, -2.2, 0], 12, 3.0);
  addSoftbox(0xe2f0ff, 2.4, [0, 12, 0], [Math.PI / 2, 0, 0], 10, 1.6);
  addSoftbox(0xffa968, 1.2, [0, -7, 6], [-Math.PI / 2, 0, 0], 14, 4.0);

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}

scene.environment = buildEnvironmentMap();

// --- Scene Lights (Warm Key + Cool Rim + Subtle Sky/Sea Hemisphere) ---
const hemiLight = new THREE.HemisphereLight(0x6c96c2, 0x0d1724, 0.52);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffddb8, 2.05);
keyLight.position.set(1600, 1400, -1600);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x62b4f2, 1.35);
rimLight.position.set(-1400, 760, 1600);
scene.add(rimLight);

const underFill = new THREE.DirectionalLight(0x1f3b58, 0.30);
underFill.position.set(0, -500, 300);
scene.add(underFill);

// Dedicated inspect studio rig (enabled only in Model 3D mode)
const inspectRig = new THREE.Group();
inspectRig.visible = false;
const inspectKey = new THREE.DirectionalLight(0xfff0d8, 3.2);
inspectKey.position.set(12, 14, 16);
const inspectRim = new THREE.DirectionalLight(0x6ecbff, 2.6);
inspectRim.position.set(-14, 6, -12);
const inspectBack = new THREE.DirectionalLight(0xffb370, 1.25);
inspectBack.position.set(6, -6, -15);
inspectRig.add(inspectKey, inspectRim, inspectBack);
scene.add(inspectRig);

// --- Procedural Brushed Titanium / Anodized Stealth Metal Maps ---
function createBrushedMetalMaps() {
  const w = 512, h = 512;
  const rCanvas = document.createElement('canvas');
  rCanvas.width = w; rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d');

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w; bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d');

  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Fine circumferential lathe / brushed titanium streaks
  for (let y = 0; y < h; ++y) {
    const n1 = hash01(1337, y * 17 + 1);
    const n2 = hash01(4242, y * 7 + 5);
    const rough = Math.floor(54 + n1 * 48 + n2 * 18); // ~0.21 .. 0.47
    const bump = Math.floor(110 + n1 * 36);
    rCtx.fillStyle = `rgb(${rough},${rough},${rough})`;
    rCtx.fillRect(0, y, w, 1);
    bCtx.fillStyle = `rgb(${bump},${bump},${bump})`;
    bCtx.fillRect(0, y, w, 1);
  }

  // Subtle machined axial grain & aerospace panel bands
  for (let i = 0; i < 650; ++i) {
    const x = hash01(7711, i * 11) * w;
    const y = hash01(8821, i * 13) * h;
    const len = 18 + hash01(9931, i * 17) * 90;
    const a = 0.04 + hash01(1231, i * 23) * 0.07;
    rCtx.fillStyle = hash01(551, i) > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    rCtx.fillRect(x, y, len, 1);
  }

  // Crisp aerospace bulkhead panel seam rings along length (V axis)
  const seams = [0.14, 0.28, 0.52, 0.72, 0.84];
  seams.forEach((sv) => {
    const sy = Math.floor(sv * h);
    bCtx.fillStyle = 'rgba(20,20,20,0.65)';
    bCtx.fillRect(0, sy, w, 2);
    bCtx.fillStyle = 'rgba(220,220,220,0.28)';
    bCtx.fillRect(0, sy + 2, w, 1);
    rCtx.fillStyle = 'rgba(20,20,20,0.4)';
    rCtx.fillRect(0, sy - 2, w, 6);
  });

  // Axial panel seam lines
  for (let k = 0; k < 4; ++k) {
    const sx = Math.floor((k / 4) * w);
    bCtx.fillStyle = 'rgba(25,25,25,0.45)';
    bCtx.fillRect(sx, 0, 1, h);
  }

  // Subtle fastener rivets along bulkhead seams
  seams.forEach((sv) => {
    const sy = Math.floor(sv * h);
    for (let x = 8; x < w; x += 24) {
      bCtx.fillStyle = 'rgba(35,35,35,0.55)';
      bCtx.beginPath();
      bCtx.arc(x, sy - 5, 1.4, 0, Math.PI * 2);
      bCtx.arc(x, sy + 6, 1.4, 0, Math.PI * 2);
      bCtx.fill();
    }
  });

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { roughnessMap, bumpMap };
}
const metalMaps = createBrushedMetalMaps();

// --- Procedural FBM Smoke Puff Texture (Organic Wispy Clouds, Zero Flat Circles) ---
function createSmokePuffTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; ++y) {
    for (let x = 0; x < size; ++x) {
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const radial = Math.max(0, 1 - r);
      const falloff = radial * radial * (3 - 2 * radial);
      // Multi-octave organic cloud breakup
      const f =
        smoothNoise3(nx * 2.8 + 4, ny * 2.8 + 1, 0.5, 11) * 0.52 +
        smoothNoise3(nx * 5.7 + 9, ny * 5.7 + 2, 1.7, 29) * 0.30 +
        smoothNoise3(nx * 11.4, ny * 11.4, 3.1, 47) * 0.18;
      const edgeNoise = Math.max(0, Math.min(1, falloff * (0.48 + f * 1.15)));
      const shade = Math.floor(205 + 50 * (f * 0.7 + (1 - ny * 0.5) * 0.3));
      const idx = (y * size + x) * 4;
      d[idx] = shade;
      d[idx + 1] = shade;
      d[idx + 2] = shade;
      d[idx + 3] = Math.floor(edgeNoise * edgeNoise * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
const smokePuffTex = createSmokePuffTexture();

function createFlashCoreTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.14, 'rgba(255, 248, 224, 0.96)');
  g.addColorStop(0.32, 'rgba(255, 196, 110, 0.52)');
  g.addColorStop(0.62, 'rgba(255, 112, 32, 0.14)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
const flashCoreTex = createFlashCoreTexture();

// --- Custom GLSL Twilight Storm Sky Dome ---
const skyUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR.clone() },
  uHorizonColor: { value: FOG_COLOR.clone() },
};
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(36000, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          v += a * noise2(p);
          p = rot * p * 2.03;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float up = max(d.y, 0.0);

        // Deep moody twilight storm sky gradient — linear colors locked to uHorizonColor
        vec3 zenithCol = uHorizonColor * vec3(0.24, 0.30, 0.42);
        vec3 midCol = uHorizonColor * vec3(0.62, 0.72, 0.86);
        vec3 horizonCol = uHorizonColor;

        vec3 col = mix(horizonCol, midCol, smoothstep(0.0, 0.28, up));
        col = mix(col, zenithCol, smoothstep(0.20, 0.82, up));

        // Subtle warm amber twilight horizon scatter toward low sun azimuth
        float sunDot = max(dot(d, uSunDir), 0.0);
        float horizonBand = exp(-abs(d.y) * 10.5);
        float wideAz = pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 3.2);
        float aboveH = smoothstep(-0.02, 0.045, d.y);
        col += vec3(0.42, 0.16, 0.07) * wideAz * horizonBand * 0.55 * aboveH;
        col += vec3(0.95, 0.42, 0.18) * pow(sunDot, 14.0) * (0.35 + 0.65 * horizonBand) * 0.62 * aboveH;
        col += vec3(1.6, 0.92, 0.48) * smoothstep(0.9968, 0.9994, sunDot) * smoothstep(0.0, 0.05, d.y) * 0.9;

        // Dramatic layered storm cloud deck overhead
        if (d.y > 0.015) {
          vec2 uv = d.xz / (d.y + 0.20);
          float drift = uTime * 0.006;
          float c1 = fbm(uv * 1.1 + vec2(drift, -drift * 0.6));
          float c2 = fbm(uv * 2.5 - vec2(drift * 1.4, drift * 0.4));
          float density = smoothstep(0.36, 0.84, c1 * 0.72 + c2 * 0.36);
          float cloudFade = smoothstep(0.025, 0.22, d.y) * (1.0 - smoothstep(0.76, 1.0, d.y) * 0.3);
          vec3 cloudDark = horizonCol * vec3(0.30, 0.34, 0.40);
          vec3 cloudLit = mix(horizonCol * 1.55, vec3(0.46, 0.20, 0.10), pow(sunDot, 2.2) * 0.78);
          float rim = smoothstep(0.30, 0.80, c2) * (0.28 + 0.72 * pow(sunDot, 1.6));
          vec3 cloudCol = mix(cloudDark, cloudLit, clamp(rim * 0.85, 0.0, 1.0));
          col = mix(col, cloudCol, density * cloudFade * 0.82);

          // Faint high-altitude stars peeking between storm breaks
          vec2 starUv = floor(d.xz / (d.y + 0.26) * 240.0);
          float starRnd = hash21(starUv);
          if (starRnd > 0.9968) {
            float tw = 0.55 + 0.45 * sin(uTime * 1.8 + starRnd * 140.0);
            float vis = (1.0 - density) * smoothstep(0.18, 0.55, d.y);
            col += vec3(0.55, 0.68, 0.92) * tw * vis * 0.55;
          }
        }

        // Exact seamless horizon lock with ocean fog below eye line
        col = mix(horizonCol, col, smoothstep(-0.008, 0.032, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
skyDome.renderOrder = -10;
scene.add(skyDome);

// --- Studio Backdrop Dome (Model 3D Inspect Mode) ---
const studioDome = new THREE.Mesh(
  new THREE.SphereGeometry(220, 40, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float y = clamp(vDir.y, -1.0, 1.0);
        // Sleek moody obsidian aerospace studio vignette (linear calibrated for ACES + sRGB)
        vec3 base = vec3(0.004, 0.007, 0.014);
        vec3 mid = vec3(0.014, 0.023, 0.036);
        vec3 glow = vec3(0.036, 0.056, 0.088);
        float band = exp(-pow((y + 0.02) * 3.4, 2.0));
        vec3 col = mix(base, mid, smoothstep(-0.7, 0.25, y));
        col += glow * band * 0.62;
        float center = pow(max(0.0, 1.0 - abs(y + 0.01)), 3.2);
        col += vec3(0.012, 0.026, 0.048) * center;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
studioDome.visible = false;
scene.add(studioDome);

// Subtle aerospace turntable disc for Model 3D mode
const inspectFloor = new THREE.Mesh(
  new THREE.CircleGeometry(18, 96),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {},
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        float disc = smoothstep(1.0, 0.05, r);
        vec3 col = vec3(0.014, 0.022, 0.034) * disc * 0.68;
        // Crisp etched concentric calibration rings
        float ring1 = smoothstep(0.006, 0.0012, abs(r - 0.35));
        float ring2 = smoothstep(0.006, 0.0012, abs(r - 0.62));
        float ring3 = smoothstep(0.005, 0.0012, abs(r - 0.88));
        float ang = atan(vUv.y, vUv.x);
        float ticks = step(0.94, abs(cos(ang * 18.0))) * smoothstep(0.014, 0.002, abs(r - 0.62));
        float lines = (ring1 * 0.42 + ring2 * 0.72 + ring3 * 0.30 + ticks * 0.65) * disc;
        float axisX = smoothstep(0.0025, 0.0005, abs(vUv.x)) * smoothstep(0.92, 0.12, r) * 0.26;
        float axisY = smoothstep(0.0025, 0.0005, abs(vUv.y)) * smoothstep(0.92, 0.12, r) * 0.26;
        col += vec3(0.24, 0.56, 0.84) * (lines + axisX + axisY) * 0.52;
        float alpha = clamp(disc * 0.62 + lines * 0.52, 0.0, 0.88);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
);
inspectFloor.rotation.x = -Math.PI / 2;
inspectFloor.position.y = -2.8;
inspectFloor.visible = false;
scene.add(inspectFloor);

// --- Island Definitions (Framing Kalibr Fjord Channel & Clearing Zircon Sprint) ---
const ISLAND_SPECS = [
  { x: 300,  z: 1600, rx: 215, height: 325, rz: 185, seed: 101 }, // East basalt spire
  { x: -860, z: 1490, rx: 245, height: 285, rz: 205, seed: 202 }, // West fjord peak
  { x: 430,  z: 2560, rx: 265, height: 295, rz: 215, seed: 303 }, // Mid-east headland
  { x: -620, z: 3180, rx: 235, height: 255, rz: 195, seed: 404 }, // West terminal stack
  { x: -410, z: 4380, rx: 415, height: 435, rz: 295, seed: 505 }, // Far north ridge
  { x: 820,  z: 4780, rx: 350, height: 345, rz: 260, seed: 606 }, // Distant horizon crag
  { x: -940, z: 2380, rx: 205, height: 215, rz: 180, seed: 707 }, // Outer west crag
];
const MAX_ISLANDS = 8;

// --- Custom GLSL Twilight Storm-Ocean Shader ---
const plumeLightPositions = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, -9999, 0));
const plumeLightColors = Array.from({ length: MAX_PLUME_LIGHTS }, () => new THREE.Vector3(0, 0, 0));
const islandPosRadii = Array.from({ length: MAX_ISLANDS }, (_, i) => {
  const s = ISLAND_SPECS[i];
  return s ? new THREE.Vector4(s.x, s.z, (s.rx + s.rz) * 0.44, 1.0) : new THREE.Vector4(0, 0, 1, 0);
});

const oceanUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR.clone() },
  uFogColor: { value: FOG_COLOR.clone() },
  uFogDensity: { value: flightFog.density },
  uPlumePos: { value: plumeLightPositions },
  uPlumeCol: { value: plumeLightColors },
  uIslands: { value: islandPosRadii },
  uShowIslands: { value: 1.0 },
  uShowTactical: { value: 1.0 },
  uTargetPos: { value: new THREE.Vector2(0, 3500) },
};

const seaGeo = new THREE.PlaneGeometry(54000, 54000, 128, 128);
seaGeo.rotateX(-Math.PI / 2);
const seaMesh = new THREE.Mesh(
  seaGeo,
  new THREE.ShaderMaterial({
    depthWrite: true,
    fog: false, // handled analytically for seamless sky-horizon blend
    uniforms: oceanUniforms,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        // Gentle long-wavelength ocean swell displacement
        float dist = length(wp.xz - cameraPosition.xz);
        float swellAtten = exp(-dist * 0.00018);
        wp.y += (sin(wp.x * 0.011 + uTime * 0.72) * 1.45 +
                 cos(wp.z * 0.0085 - wp.x * 0.005 + uTime * 0.54) * 1.75 +
                 sin((wp.x + wp.z) * 0.022 + uTime * 1.1) * 0.65) * swellAtten;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uPlumePos[${MAX_PLUME_LIGHTS}];
      uniform vec3 uPlumeCol[${MAX_PLUME_LIGHTS}];
      uniform vec4 uIslands[${MAX_ISLANDS}];
      uniform float uShowIslands;
      uniform float uShowTactical;
      uniform vec2 uTargetPos;
      varying vec3 vWorldPos;

      // Domain-warped FBM storm wave normal (organic choppy ocean, zero repetitive sine stripes!)
      float hash21w(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      float noise2w(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21w(i), hash21w(i + vec2(1.0, 0.0)), u.x),
          mix(hash21w(i + vec2(0.0, 1.0)), hash21w(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float oceanHeight(vec2 p, float fadeMid, float fadeFine) {
        float t = uTime;
        float h = 0.0;
        mat2 r1 = mat2(0.84, -0.54, 0.54, 0.84);
        mat2 r2 = mat2(0.51, 0.86, -0.86, 0.51);

        // Broad irregular directional swells (domain-warped)
        vec2 q = p * 0.0046;
        h += (noise2w(q + vec2(t * 0.14, -t * 0.09)) - 0.5) * 1.10;
        q = r1 * q * 1.93 + vec2(-t * 0.19, t * 0.11);
        h += (noise2w(q) - 0.5) * 0.58 * (0.45 + 0.55 * fadeMid);

        // Medium choppy cross-seas
        q = r2 * q * 2.11 + vec2(t * 0.25, t * 0.16);
        h += (noise2w(q) - 0.5) * 0.30 * fadeMid;

        // Sharp fine wind ripples close to camera
        q = r1 * q * 2.35 + vec2(-t * 0.31, t * 0.22);
        h += (noise2w(q) - 0.5) * 0.14 * fadeFine;
        q = r2 * q * 2.27 + vec2(t * 0.42, -t * 0.29);
        h += (noise2w(q) - 0.5) * 0.075 * fadeFine;
        return h;
      }

      vec3 oceanNormal(vec2 p, float dist) {
        float fadeMid = 1.0 - smoothstep(1200.0, 9500.0, dist);
        float fadeFine = 1.0 - smoothstep(260.0, 2600.0, dist);
        float eps = 2.8 + dist * 0.0035;
        float hL = oceanHeight(p - vec2(eps, 0.0), fadeMid, fadeFine);
        float hR = oceanHeight(p + vec2(eps, 0.0), fadeMid, fadeFine);
        float hD = oceanHeight(p - vec2(0.0, eps), fadeMid, fadeFine);
        float hU = oceanHeight(p + vec2(0.0, eps), fadeMid, fadeFine);
        float amp = 11.5 * (0.35 + 0.65 * fadeMid);
        return normalize(vec3((hL - hR) * amp / eps, 1.0, (hD - hU) * amp / eps));
      }

      vec3 skyReflect(vec3 r) {
        float up = max(r.y, 0.0);
        vec3 zenithCol = uFogColor * vec3(0.24, 0.30, 0.42);
        vec3 midCol = uFogColor * vec3(0.62, 0.72, 0.86);
        vec3 horizonCol = uFogColor;
        vec3 col = mix(horizonCol, midCol, smoothstep(0.0, 0.26, up));
        col = mix(col, zenithCol, smoothstep(0.20, 0.78, up));

        float sunDot = max(dot(r, uSunDir), 0.0);
        float hBand = exp(-abs(r.y) * 9.0);
        col += vec3(0.55, 0.22, 0.09) * pow(sunDot, 4.0) * hBand * 0.52;
        col += vec3(1.35, 0.68, 0.30) * pow(sunDot, 20.0) * 0.62;
        return col;
      }

      void main() {
        vec3 viewVec = cameraPosition - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.001);
        vec2 p = vWorldPos.xz;

        vec3 N = oceanNormal(p, dist);
        float NdotV = max(dot(N, V), 0.001);

        // Schlick Fresnel reflection of twilight storm sky
        float fresnel = 0.028 + (1.0 - 0.028) * pow(max(1.0 - NdotV, 0.0), 5.0);
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.01);
        vec3 reflCol = skyReflect(normalize(R));

        // Deep storm abyss + subtle cold-teal subsurface wave scatter
        float scatter = pow(max(dot(V, -uSunDir + N * 0.35), 0.0), 3.0);
        vec3 deepCol = uFogColor * vec3(0.14, 0.22, 0.30);
        vec3 shallowCol = uFogColor * vec3(0.32, 0.58, 0.66);
        vec3 waterCol = mix(deepCol, shallowCol, clamp(scatter * 0.45 + (1.0 - N.y) * 2.8, 0.0, 0.75));

        vec3 col = mix(waterCol, reflCol, clamp(fresnel * 1.15, 0.0, 0.94));

        // Crisp twilight sun glint across storm ripples
        vec3 H = normalize(V + uSunDir);
        float spec = pow(max(dot(N, H), 0.0), 180.0);
        float specBroad = pow(max(dot(N, H), 0.0), 26.0);
        col += vec3(1.75, 0.96, 0.46) * spec * 0.85;
        col += vec3(0.42, 0.22, 0.12) * specBroad * 0.18;

        // Subtle wind-driven crest whitecaps
        float crest = smoothstep(0.065, 0.14, 1.0 - N.y);
        float foamNoise = noise2w(p * 0.042 + vec2(uTime * 0.22, -uTime * 0.15));
        col = mix(col, uFogColor * 2.1, crest * foamNoise * 0.22 * (1.0 - smoothstep(1200.0, 6200.0, dist)));

        // Shoreline lapping foam around coastal basalt islands
        if (uShowIslands > 0.5) {
          for (int i = 0; i < ${MAX_ISLANDS}; i++) {
            vec4 isl = uIslands[i];
            if (isl.w > 0.5) {
              float dIsl = length(p - isl.xy) - isl.z;
              float ring = smoothstep(68.0, 4.0, abs(dIsl - 6.0));
              float wave = 0.55 + 0.45 * sin(dIsl * 0.18 - uTime * 2.1 + p.x * 0.03);
              float edge = smoothstep(95.0, 0.0, dIsl) * smoothstep(-40.0, 4.0, dIsl);
              col = mix(col, vec3(0.32, 0.44, 0.54), ring * wave * edge * 0.34);
            }
          }
        }

        // Dynamic flickering warm reflections from active rocket plumes & detonations (rich amber, controlled spread)
        for (int i = 0; i < ${MAX_PLUME_LIGHTS}; i++) {
          vec3 lCol = uPlumeCol[i];
          if (dot(lCol, lCol) > 0.001) {
            vec3 toL = uPlumePos[i] - vWorldPos;
            float lDist2 = dot(toL, toL) + 1200.0;
            float lDist = sqrt(lDist2);
            vec3 L = toL / lDist;
            float atten = 1.0 / (1.0 + lDist2 * 0.000018);
            float ndl = max(dot(N, L), 0.0);
            vec3 Hl = normalize(L + V);
            float lSpec = pow(max(dot(N, Hl), 0.0), 58.0);
            col += lCol * atten * (ndl * 0.12 + lSpec * 1.15);
          }
        }

        // Subtle integrated tactical range rings (soft anti-aliased, zero loud neon grid!)
        if (uShowTactical > 0.5) {
          float rOrigin = length(p);
          float fw = max(fwidth(rOrigin), 1.5);
          float fadeTac = exp(-rOrigin * 0.00018);

          // Major tactical range rings at 1000, 3000, 5000 m + subtle minor rings at 2000, 4000, 6000 m
          float ringMaj = 0.0;
          ringMaj += 1.0 - smoothstep(fw * 0.8, fw * 2.4, abs(rOrigin - 1000.0));
          ringMaj += 1.0 - smoothstep(fw * 0.8, fw * 2.4, abs(rOrigin - 3000.0));
          ringMaj += 1.0 - smoothstep(fw * 0.8, fw * 2.4, abs(rOrigin - 5000.0));

          float ringMin = 0.0;
          ringMin += 1.0 - smoothstep(fw * 0.6, fw * 1.9, abs(rOrigin - 2000.0));
          ringMin += 1.0 - smoothstep(fw * 0.6, fw * 1.9, abs(rOrigin - 4000.0));
          ringMin += 1.0 - smoothstep(fw * 0.6, fw * 1.9, abs(rOrigin - 6000.0));

          // Whisper-faint bearing crosshairs (0/90/180/270 deg)
          float ax = 1.0 - smoothstep(fw * 0.7, fw * 2.2, abs(p.x));
          float az = 1.0 - smoothstep(fw * 0.7, fw * 2.2, abs(p.y));
          float axisMask = max(ax, az) * smoothstep(85.0, 220.0, rOrigin) * (1.0 - smoothstep(5200.0, 6400.0, rOrigin));

          // Faint launch-deck wake ripple ring
          float wake = (1.0 - smoothstep(10.0, 28.0, abs(rOrigin - 52.0 - mod(uTime * 14.0, 36.0)))) * smoothstep(120.0, 42.0, rOrigin);

          vec3 tacCol = vec3(0.24, 0.56, 0.78);
          col += tacCol * (ringMaj * 0.135 + ringMin * 0.055 + axisMask * 0.045) * fadeTac;
          col += vec3(0.32, 0.45, 0.56) * wake * 0.16;

          // Very soft halo on sea directly beneath primary target
          float dT = length(p - uTargetPos);
          col += vec3(0.95, 0.25, 0.36) * exp(-dT * 0.022) * 0.16;
        }

        // Seamless exponential twilight fog + soft horizon blend right into sky dome
        float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        float farFade = smoothstep(5500.0, 18500.0, dist);
        vec3 horizonTint = uFogColor;
        // Include subtle matching horizon sun glow when looking into twilight horizon
        vec3 viewDirH = normalize(vec3(-V.x, 0.0, -V.z));
        float sunAz = pow(max(dot(viewDirH, normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 3.2);
        horizonTint += vec3(0.42, 0.16, 0.07) * sunAz * 0.35;
        col = mix(col, horizonTint, clamp(max(fogAmt, farFade), 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
seaMesh.renderOrder = -2;
scene.add(seaMesh);

// --- Real Naval Launch Frigate (Project 22350 Admiral Gorshkov GLB, CC-BY 4.0 by 42manako) ---
const launchDeck = new THREE.Group();
const deckLight = new THREE.PointLight(0x38bdf8, 45, 160, 1.5);
deckLight.position.set(0, 22, 0);
launchDeck.add(deckLight);

const fallbackDeck = new THREE.Group();
const deckMat = new THREE.MeshStandardMaterial({
  color: 0x222c3a,
  roughness: 0.42,
  metalness: 0.72,
  envMapIntensity: 1.25,
});
const deckHull = new THREE.Mesh(new THREE.BoxGeometry(26, 12, 82), deckMat);
deckHull.position.y = 5.5;
const deckBow = new THREE.Mesh(new THREE.ConeGeometry(18.5, 28, 4), deckMat);
deckBow.rotation.x = Math.PI / 2;
deckBow.rotation.y = Math.PI / 4;
deckBow.scale.set(1, 0.65, 1);
deckBow.position.set(0, 5.5, 55);
const deckBridge = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 24), deckMat);
deckBridge.position.set(0, 16, -12);
const deckMast = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.6, 16, 6), deckMat);
deckMast.position.set(0, 29, -12);
fallbackDeck.add(deckHull, deckBow, deckBridge, deckMast);
launchDeck.add(fallbackDeck);

new GLTFLoader().load(
  './assets/models/warship-cruiser.glb',
  (gltf) => {
    const ship = gltf.scene;
    const shipScale = 0.92; // 135 m * 0.92 = 124.2 m; shifts UKSK Kalibr VLS (0, 9.16, +28) right onto local (0, 8.4, 0)
    ship.scale.setScalar(shipScale);
    ship.position.set(0, 0, -28.0 * shipScale);
    ship.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        mat.depthWrite = true;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 1.05;
        if (mat.color) mat.color.multiplyScalar(0.84);
        mat.needsUpdate = true;
      }
    });
    fallbackDeck.visible = false;
    launchDeck.add(ship);
  },
  undefined,
  () => { /* keep procedural fallbackDeck if offline file:// load fails */ }
);
scene.add(launchDeck);

// --- Sleek Animated Tactical Target Reticle ---
const targetGroup = new THREE.Group();
const targetRingOuter = new THREE.Mesh(
  new THREE.RingGeometry(24, 30, 64),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4262).multiplyScalar(1.5), side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false })
);
const targetRingInner = new THREE.Mesh(
  new THREE.RingGeometry(8, 12, 48),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa0ad).multiplyScalar(1.4), side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false })
);
targetRingOuter.rotation.x = -Math.PI / 2;
targetRingInner.rotation.x = -Math.PI / 2;
targetGroup.add(targetRingOuter, targetRingInner);
scene.add(targetGroup);

const nuclearWaveRing = new THREE.Mesh(
  new THREE.RingGeometry(0.92, 1.0, 72),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe6a0).multiplyScalar(1.8), side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
);
nuclearWaveRing.rotation.x = -Math.PI / 2;
nuclearWaveRing.visible = false;
scene.add(nuclearWaveRing);

const clusterGroup = new THREE.Group();
scene.add(clusterGroup);

// Manual Aim Reticle + Live Predicted Arc
const aimReticle = new THREE.Mesh(
  new THREE.RingGeometry(18, 25, 48),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9038).multiplyScalar(1.5), side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
);
aimReticle.visible = false;
scene.add(aimReticle);

const aimPreviewLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.62 })
);
aimPreviewLine.visible = false;
scene.add(aimPreviewLine);

function alignObjectToNormal(obj, normalVec) {
  const n = new THREE.Vector3(normalVec.x, normalVec.y, normalVec.z).normalize();
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
}

// --- Sculpted Rugged Dark Basalt Mountain / Coastal Islands ---
const islandsGroup = new THREE.Group();
const islandMeshes = [];

function buildBasaltIsland(spec) {
  const { x, z, rx, height, rz, seed } = spec;
  const geo = new THREE.SphereGeometry(1, 52, 34);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; ++i) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    if (vy < 0) {
      // Anchor broad submerged basalt skirt firmly below ocean surface
      vy = vy * 0.22 - 0.04;
      const skirt = 1.18 + 0.16 * ridgedFbm3(vx * 2.2, 0.2, vz * 2.2, seed, 3);
      vx *= skirt;
      vz *= skirt;
    } else {
      // Sharp multi-ridged volcanic pinnacle profile
      const rHoriz = Math.hypot(vx, vz);
      const ridge1 = ridgedFbm3(vx * 1.9 + 1.2, vy * 1.4, vz * 1.9 - 0.8, seed, 4);
      const ridge2 = ridgedFbm3(vx * 4.2, vy * 3.1, vz * 4.2, seed + 97, 3);
      const spire = Math.pow(Math.max(0, 1 - rHoriz * 0.92), 0.72);
      const crag = 0.72 + ridge1 * 0.52 + ridge2 * 0.20;
      // Slight secondary shoulder ridge for natural mountain silhouette
      const shoulder = 0.28 * Math.exp(-Math.pow((vx - 0.42) * 2.5, 2) - Math.pow((vz + 0.22) * 2.5, 2));
      vx *= 0.86 + ridge1 * 0.34;
      vz *= 0.86 + ridge1 * 0.34;
      vy = (vy * 0.62 + spire * 0.48 + shoulder) * crag;
    }
    pos.setXYZ(i, vx, vy, vz);
  }

  geo.scale(rx, height, rz);
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;

  for (let i = 0; i < pos.count; ++i) {
    const py = pos.getY(i);
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    const ny = nrm.getY(i);
    const hNorm = Math.max(0, Math.min(1, py / Math.max(1, height)));
    const rockNoise = smoothNoise3(px * 0.015, py * 0.02, pz * 0.015, seed + 19);

    // True dark wet volcanic basalt shading (linear RGB calibrated for ACES + twilight key/rim lights)
    if (py < 26) {
      tmpColor.setRGB(0.011 + rockNoise * 0.008, 0.014 + rockNoise * 0.009, 0.019 + rockNoise * 0.011);
    } else if (hNorm < 0.72) {
      const m = 0.016 + rockNoise * 0.022 + Math.max(0, ny) * 0.012;
      tmpColor.setRGB(m * 0.86, m * 0.94, m * 1.12);
    } else {
      const ridgeLift = ((hNorm - 0.72) / 0.28) * Math.max(0, ny - 0.28);
      const m = 0.022 + rockNoise * 0.024 + ridgeLift * 0.036;
      tmpColor.setRGB(m * 0.88, m * 0.96, m * 1.16);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.10,
    flatShading: true,
    envMapIntensity: 0.28,
  });
  // Wet glossy sheen near waterline + twilight rim lift on craggy crests
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying float vRockH;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRockH = position.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vRockH;`)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float wetMask = 1.0 - smoothstep(4.0, 34.0, vRockH);
        roughnessFactor = mix(roughnessFactor, 0.24, wetMask);
      `);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, -8, z);
  islandsGroup.add(mesh);
  islandMeshes.push(mesh);
}

ISLAND_SPECS.forEach(buildBasaltIsland);
scene.add(islandsGroup);

// --- 4-Layer HDR Air-Defense & Impact Detonation System (ZERO Flat Grey Cubes!) ---
const explosionsGroup = new THREE.Group();
scene.add(explosionsGroup);
const activeExplosions = [];
const splashesGroup = new THREE.Group();
scene.add(splashesGroup);
const activeSplashes = [];

function spawnWaterSplash(pos, entryDir, scale = 1.8) {
  const s = Math.max(0.6, Math.min(10.0, scale));
  const dir = new THREE.Vector3(entryDir.x, entryDir.y, entryDir.z);
  if (dir.lengthSq() < 1e-4) dir.set(0, -1, 0);
  dir.normalize();
  const blastPlume = dir.y > 0.25;
  const fwd = new THREE.Vector3(dir.x, 0, dir.z);
  if (fwd.lengthSq() < 1e-4) fwd.set(1, 0, 0);
  fwd.normalize();
  const sinTheta = blastPlume ? 1.0 : Math.max(0.02, Math.min(1.0, -dir.y));
  const steep = blastPlume ? 1.0 : Math.max(0.0, Math.min(1.0, (sinTheta - 0.08) / 0.64));
  const steepSmooth = steep * steep * (3.0 - 2.0 * steep);
  const velScale = Math.pow(s, 0.62);
  const life = 1.75 * Math.min(2.0, Math.pow(s, 0.28));

  // Crisp Fresnel spray crown skirt (translucent conical sheet, zero blocky rings)
  const crownGeo = new THREE.CylinderGeometry(s * 12.5, s * 2.8, s * 14.5, 36, 1, true);
  crownGeo.translate(0, s * 7.25, 0);
  const crownMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uOpacity: { value: 0.85 }, uProgress: { value: 0.0 } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uProgress;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float fresnel = 0.34 + 1.45 * pow(max(1.0 - ndv, 0.0), 2.1);
        float ridges = 0.62 + 0.38 * sin(vUv.x * 75.398 + uProgress * 6.0) * cos(vUv.y * 14.0 - uProgress * 9.0);
        float topFade = pow(max(1.0 - vUv.y, 0.0), 0.70);
        float baseFade = smoothstep(0.0, 0.10, vUv.y);
        float a = clamp(fresnel * ridges * topFade * baseFade * uOpacity, 0.0, 0.90);
        vec3 col = mix(vec3(0.76, 0.90, 1.0), vec3(1.18, 1.22, 1.28), smoothstep(0.20, 0.90, vUv.y));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const crown = new THREE.Mesh(crownGeo, crownMat);
  crown.position.set(pos.x, 1.5, pos.z);
  splashesGroup.add(crown);

  // Expanding sea-surface base surge ring (soft radial Gaussian crest, clears max 3.85m ocean swell)
  const surgeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(0xdcf2ff) }, uOpacity: { value: 0.70 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float r = length(vUv * 2.0 - 1.0);
        float ring = exp(-pow((r - 0.76) / 0.12, 2.0));
        float mist = exp(-pow((r - 0.56) / 0.24, 2.0)) * 0.28;
        float a = (ring + mist) * (1.0 - smoothstep(0.88, 1.0, r)) * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * (0.95 + ring * 0.35), clamp(a, 0.0, 0.85));
      }
    `,
  });
  const surge = new THREE.Mesh(blastRingQuadGeo, surgeMat);
  surge.position.set(pos.x, 4.2, pos.z);
  surge.rotation.x = -Math.PI / 2;
  splashesGroup.add(surge);

  // Geyser column + crown mist sprites
  const puffs = [];
  const colCount = 9;
  for (let i = 0; i < colCount; ++i) {
    const f = i / (colCount - 1);
    const ang = (i * 2.39996) % (Math.PI * 2);
    const radial = (0.12 + 0.55 * (1.0 - f)) * s * 2.2;
    const mat = new THREE.SpriteMaterial({
      map: smokePuffTex,
      color: new THREE.Color(i % 2 === 0 ? 0xeaf5ff : 0xcbe3f7),
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      rotation: ang,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(pos.x + Math.cos(ang) * radial, 1.0 + f * s * 6.5, pos.z + Math.sin(ang) * radial);
    splashesGroup.add(sp);
    const colAxis = new THREE.Vector3(0, 1, 0).addScaledVector(fwd, (1.0 - steepSmooth) * 0.45).normalize();
    puffs.push({
      mesh: sp,
      vel: colAxis.multiplyScalar((26 + 38 * f) * velScale).add(new THREE.Vector3(Math.cos(ang) * 7 * velScale, 0, Math.sin(ang) * 7 * velScale)),
      startScale: s * (7.5 + 4.5 * (1.0 - f * 0.3)),
      endScale: s * (22.0 + 10.0 * f),
      peakOpacity: 0.58,
      isSurge: false,
    });
  }
  const crownCount = 10;
  for (let i = 0; i < crownCount; ++i) {
    const ang = (i / crownCount) * Math.PI * 2;
    const out = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const mat = new THREE.SpriteMaterial({
      map: smokePuffTex,
      color: new THREE.Color(0xf0f8ff),
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      rotation: ang * 1.7,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(pos.x + out.x * s * 4.0, 1.2, pos.z + out.z * s * 4.0);
    splashesGroup.add(sp);
    puffs.push({
      mesh: sp,
      vel: out.clone().multiplyScalar(22 * velScale).addScaledVector(fwd, (1.0 - steepSmooth) * 14 * velScale).add(new THREE.Vector3(0, (12 + 12 * steepSmooth) * velScale, 0)),
      startScale: s * 6.5,
      endScale: s * 24.0,
      peakOpacity: 0.48,
      isSurge: true,
    });
  }

  activeSplashes.push({ age: 0, life, s, crown, surge, puffs });
}

function updateWaterSplashes(dt) {
  for (let i = activeSplashes.length - 1; i >= 0; --i) {
    const sp = activeSplashes[i];
    sp.age += dt;
    const u = Math.min(1, sp.age / sp.life);
    if (u >= 1) {
      splashesGroup.remove(sp.crown); sp.crown.geometry.dispose(); sp.crown.material.dispose();
      splashesGroup.remove(sp.surge); sp.surge.material.dispose();
      sp.puffs.forEach((p) => { splashesGroup.remove(p.mesh); p.mesh.material.dispose(); });
      activeSplashes.splice(i, 1);
      continue;
    }
    const rise = 1.0 - Math.pow(1.0 - u, 2.6);
    sp.crown.scale.set(0.55 + rise * 2.1, Math.max(0.15, Math.sin(u * Math.PI * 0.85) * 1.65), 0.55 + rise * 2.1);
    sp.crown.material.uniforms.uProgress.value = u;
    sp.crown.material.uniforms.uOpacity.value = Math.pow(1.0 - u, 1.35) * 0.78;
    sp.surge.scale.setScalar(sp.s * 3.5 + rise * sp.s * 28.0);
    sp.surge.material.uniforms.uOpacity.value = Math.pow(1.0 - u, 1.65) * 0.68;
    sp.puffs.forEach((p) => {
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.y -= (p.isSurge ? 18 : 34) * dt;
      p.vel.multiplyScalar(Math.pow(0.42, dt));
      if (p.mesh.position.y < 1.0) p.mesh.position.y = 1.0;
      p.mesh.scale.setScalar(p.startScale + (p.endScale - p.startScale) * Math.pow(u, 0.55));
      p.mesh.material.opacity = Math.min(1, u * 8.0) * Math.pow(Math.max(0, 1 - u), 1.35) * p.peakOpacity;
    });
  }
}
const shockSphereGeo = new THREE.SphereGeometry(1, 36, 24);
const blastRingGeo = new THREE.RingGeometry(0.76, 1.0, 64);
const blastRingQuadGeo = new THREE.PlaneGeometry(2.0, 2.0);

function createShockSphereMaterial(colorHex) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 1.0 },
      uProgress: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uProgress;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec3 nW = normalize(vNormalW);
        float ndv = abs(dot(nW, normalize(vViewDirW)));
        float ripple = 0.82 + 0.18 * sin(nW.x * 16.0 + uProgress * 12.0) * cos(nW.y * 19.0 - uProgress * 9.0);
        // Razor-thin translucent Mach condensation shell (not a solid glass orb!)
        float rim = pow(max(1.0 - ndv, 0.0), 5.2);
        float shell = rim * 1.85 * ripple;
        float innerMist = (1.0 - smoothstep(0.0, 0.22, uProgress)) * 0.22;
        vec3 col = mix(uColor, vec3(1.0, 0.94, 0.84), clamp(rim * 0.55, 0.0, 1.0)) * (shell + innerMist);
        gl_FragColor = vec4(col, clamp((rim * 0.82 + innerMist * 0.35) * uOpacity, 0.0, 0.95));
      }
    `,
  });
}

function createEmberStreaksGeometry(count) {
  // Each ember is a line segment (tail -> bright head) with per-vertex HDR color
  const positions = new Float32Array(count * 2 * 3);
  const colors = new Float32Array(count * 2 * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

let explosionSeq = 1;
function spawnExplosion(pos, normal, warhead, tier = 1, scaleBoost = 1.0) {
  const exSeed = ((explosionSeq++ * 0x9e3779b9) ^ ((Math.round(pos.x * 10) * 73856093) ^ (Math.round(pos.z * 10) * 19349663))) >>> 0;
  const n = new THREE.Vector3(normal.x, normal.y, normal.z).normalize();
  const isNuke = warhead === WarheadKind.Nuclear;
  const isThermo = warhead === WarheadKind.Thermobaric;
  const isFocused = warhead === WarheadKind.Focused;
  const isAir = warhead === 'airburst';

  const baseScale = isNuke
    ? (28 + tier * 6.5)
    : isThermo ? 28 : isFocused ? 14 : isAir ? 36 : 20 * scaleBoost;
  const life = isNuke ? 2.8 : isThermo ? 1.85 : isAir ? 1.75 : 1.45;

  // 1) Blinding HDR White-Gold Flash Core + Temporary Dynamic PointLight
  const flashMat = new THREE.SpriteMaterial({
    map: flashCoreTex,
    color: new THREE.Color(isFocused ? 0xb4ecff : 0xfff3d0).multiplyScalar(isAir ? 4.8 : isNuke ? 6.0 : 3.8),
    transparent: true,
    opacity: 1.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.position.set(pos.x + n.x * 2, pos.y + n.y * 2, pos.z + n.z * 2);
  flashSprite.scale.setScalar(baseScale * 2.2);
  explosionsGroup.add(flashSprite);

  const flashLight = new THREE.PointLight(isFocused ? 0x7dd3fc : 0xffc978, isAir ? 1200 : isNuke ? 2400 : 800, baseScale * 18, 1.35);
  flashLight.position.set(pos.x + n.x * 3, pos.y + n.y * 3, pos.z + n.z * 3);
  explosionsGroup.add(flashLight);

  // 2) Crisp Expanding Translucent Fresnel Shock Sphere
  const shockColor = isNuke ? 0xffe49e : isFocused ? 0x67e8f9 : isAir ? 0xcfe9ff : 0xffb36b;
  const shockSphereMat = createShockSphereMaterial(shockColor);
  const shockSphere = new THREE.Mesh(shockSphereGeo, shockSphereMat);
  shockSphere.position.set(pos.x, pos.y, pos.z);
  shockSphere.scale.setScalar(baseScale * 0.35);
  explosionsGroup.add(shockSphere);

  // Surface-aligned soft radial Gaussian shock ring (clears ocean swells so waves never slice arcs!)
  let ring = null;
  if (!isAir) {
    const ringCol = new THREE.Color(isNuke ? 0xffe8a3 : isFocused ? 0x38bdf8 : 0xffaa55);
    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uColor: { value: ringCol }, uOpacity: { value: 0.72 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float crest = exp(-pow((r - 0.80) / 0.085, 2.0));
          float halo = exp(-pow((r - 0.68) / 0.20, 2.0)) * 0.24;
          float a = (crest + halo) * (1.0 - smoothstep(0.90, 1.0, r)) * uOpacity;
          if (a < 0.008) discard;
          gl_FragColor = vec4(uColor * (1.1 + crest * 1.4), clamp(a, 0.0, 1.0));
        }
      `,
    });
    ring = new THREE.Mesh(blastRingQuadGeo, ringMat);
    const liftY = (n.y > 0.9 && pos.y <= 1.5) ? 4.2 : pos.y + n.y * 1.2;
    ring.position.set(pos.x + n.x * 0.6, liftY, pos.z + n.z * 0.6);
    alignObjectToNormal(ring, n);
    explosionsGroup.add(ring);
  }

  // 3) Billowing Expanding Soft Radial FBM Smoke & Fireball Puffs
  const puffs = [];
  const puffCount = isNuke ? 26 : isAir ? 22 : isFocused ? 11 : 16;
  for (let i = 0; i < puffCount; ++i) {
    const isFire = i < Math.ceil(puffCount * 0.44);
    const seed = (exSeed + i * 131 + 17) >>> 0;
    const baseCol = isFire
      ? new THREE.Color(isFocused ? 0x7dd3fc : i % 2 === 0 ? 0xff9924 : 0xffe092).multiplyScalar(isFire ? 2.1 : 1.0)
      : new THREE.Color(i % 2 === 0 ? 0x161b22 : 0x262f3b);
    const mat = new THREE.SpriteMaterial({
      map: smokePuffTex,
      color: baseCol,
      transparent: true,
      opacity: isFire ? 0.88 : 0.76,
      blending: isFire ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      rotation: hash01(seed, 3) * Math.PI * 2,
    });
    const sprite = new THREE.Sprite(mat);
    const phi = hash01(seed, 7) * Math.PI * 2;
    const theta = isAir ? Math.acos(2 * hash01(seed, 11) - 1) : hash01(seed, 11) * Math.PI * 0.48;
    const dir = new THREE.Vector3(
      Math.sin(theta) * Math.cos(phi),
      Math.cos(theta),
      Math.sin(theta) * Math.sin(phi)
    );
    const offset = baseScale * (isFire ? 0.16 : 0.42 + hash01(seed, 17) * 0.45);
    sprite.position.set(pos.x + dir.x * offset, pos.y + dir.y * offset, pos.z + dir.z * offset);
    explosionsGroup.add(sprite);
    const speed = baseScale * (isFire ? 0.78 + hash01(seed, 23) * 1.15 : 0.82 + hash01(seed, 23) * 1.45);
    puffs.push({
      mesh: sprite,
      vel: dir.multiplyScalar(speed).add(new THREE.Vector3(0, isAir ? 10 : (isNuke ? 28 : 14), 0)),
      rotSpeed: (hash01(seed, 29) - 0.5) * 0.55,
      startScale: baseScale * (isFire ? 0.92 : 1.55) * (0.78 + hash01(seed, 31) * 0.55),
      endScale: baseScale * (isFire ? 2.25 : 4.1) * (0.85 + hash01(seed, 37) * 0.55),
      isFire,
      baseColor: baseCol.clone(),
      peakOpacity: isFire ? 0.88 : 0.78,
    });
  }

  // 4) Thin Glowing Ballistic Ember Streaks (Zero Grey Squares!)
  const emberCount = isNuke ? 64 : isAir ? 54 : isFocused ? 28 : 36;
  const emberGeo = createEmberStreaksGeometry(emberCount);
  const emberMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 1.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const emberLines = new THREE.LineSegments(emberGeo, emberMat);
  explosionsGroup.add(emberLines);

  const embers = [];
  for (let i = 0; i < emberCount; ++i) {
    const eSeed = (exSeed + i * 257 + 99) >>> 0;
    const phi = hash01(eSeed, 3) * Math.PI * 2;
    const costh = isAir ? (hash01(eSeed, 7) * 2 - 1) : (0.15 + hash01(eSeed, 7) * 0.85);
    const sinth = Math.sqrt(Math.max(0, 1 - costh * costh));
    const dir = new THREE.Vector3(sinth * Math.cos(phi), costh, sinth * Math.sin(phi)).normalize();
    const spd = baseScale * (3.2 + hash01(eSeed, 13) * 6.8);
    embers.push({
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
      vel: dir.multiplyScalar(spd),
      streakLen: 0.055 + hash01(eSeed, 19) * 0.065,
      isHot: i % 3 !== 0,
    });
  }

  activeExplosions.push({
    age: 0,
    life,
    isAir,
    pos: new THREE.Vector3(pos.x, pos.y, pos.z),
    baseScale,
    maxShock: isNuke ? (145 + tier * 38) : isAir ? baseScale * 4.5 : baseScale * 3.8,
    flashSprite,
    flashLight,
    flashBaseIntensity: flashLight.intensity,
    shockSphere,
    ring,
    puffs,
    emberLines,
    embers,
    isFocused,
  });
}

function updateExplosions(dt) {
  for (let i = activeExplosions.length - 1; i >= 0; --i) {
    const ex = activeExplosions[i];
    ex.age += dt;
    const u = Math.min(1, ex.age / ex.life);
    if (u >= 1) {
      explosionsGroup.remove(ex.flashSprite); ex.flashSprite.material.dispose();
      explosionsGroup.remove(ex.flashLight);
      explosionsGroup.remove(ex.shockSphere); ex.shockSphere.material.dispose();
      if (ex.ring) { explosionsGroup.remove(ex.ring); ex.ring.material.dispose(); }
      ex.puffs.forEach((p) => { explosionsGroup.remove(p.mesh); p.mesh.material.dispose(); });
      explosionsGroup.remove(ex.emberLines); ex.emberLines.geometry.dispose(); ex.emberLines.material.dispose();
      activeExplosions.splice(i, 1);
      continue;
    }

    // 1) Blinding flash core decays sharply then leaves soft afterglow
    const flashFade = Math.exp(-u * 6.5);
    ex.flashSprite.scale.setScalar(ex.baseScale * (2.0 + Math.sqrt(u) * 3.4));
    ex.flashSprite.material.opacity = flashFade;
    ex.flashLight.intensity = ex.flashBaseIntensity * Math.exp(-u * 7.0);

    // 2) Translucent Fresnel shock sphere expands rapidly
    const shockEase = 1 - Math.pow(1 - u, 3.0);
    ex.shockSphere.scale.setScalar(ex.baseScale * 0.35 + shockEase * ex.maxShock);
    ex.shockSphere.material.uniforms.uProgress.value = u;
    ex.shockSphere.material.uniforms.uOpacity.value = Math.pow(1 - u, 1.8);

    if (ex.ring) {
      ex.ring.scale.setScalar(ex.baseScale * 0.5 + shockEase * ex.maxShock * 1.25);
      ex.ring.material.uniforms.uOpacity.value = Math.pow(1 - u, 1.6) * 0.78;
    }

    // 3) Billowing smoke & cooling fireball puffs
    ex.puffs.forEach((p) => {
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.pow(0.28, dt));
      if (!ex.isAir) p.vel.y += 14 * dt; // buoyancy rise
      const s = p.startScale + (p.endScale - p.startScale) * Math.pow(u, 0.55);
      p.mesh.scale.setScalar(s);
      p.mesh.material.rotation += p.rotSpeed * dt;
      if (p.isFire) {
        const fireFade = Math.pow(Math.max(0, 1 - u * 1.45), 1.6);
        p.mesh.material.opacity = fireFade * p.peakOpacity;
      } else {
        const smokeIn = Math.min(1, u * 9.0);
        const smokeOut = Math.pow(Math.max(0, 1 - Math.max(0, (u - 0.22) / 0.78)), 1.25);
        p.mesh.material.opacity = smokeIn * smokeOut * p.peakOpacity;
      }
    });

    // 4) Glowing ballistic ember streaks (velocity-aligned head-to-tail segments)
    const ePos = ex.emberLines.geometry.attributes.position.array;
    const eCol = ex.emberLines.geometry.attributes.color.array;
    const emberFade = Math.pow(1 - u, 1.15);
    const drag = Math.pow(0.45, dt);
    for (let j = 0; j < ex.embers.length; ++j) {
      const em = ex.embers[j];
      em.vel.multiplyScalar(drag);
      em.vel.y -= 52 * dt;
      em.pos.addScaledVector(em.vel, dt);
      const tailX = em.pos.x - em.vel.x * em.streakLen;
      const tailY = em.pos.y - em.vel.y * em.streakLen;
      const tailZ = em.pos.z - em.vel.z * em.streakLen;

      const bi = j * 6;
      ePos[bi] = em.pos.x; ePos[bi + 1] = em.pos.y; ePos[bi + 2] = em.pos.z;
      ePos[bi + 3] = tailX; ePos[bi + 4] = tailY; ePos[bi + 5] = tailZ;

      const r = ex.isFocused ? 0.85 : (em.isHot ? 3.2 : 2.1);
      const g = ex.isFocused ? 2.4 : (em.isHot ? 2.3 : 0.95);
      const b = ex.isFocused ? 3.4 : (em.isHot ? 1.1 : 0.25);
      eCol[bi] = r * emberFade; eCol[bi + 1] = g * emberFade; eCol[bi + 2] = b * emberFade;
      eCol[bi + 3] = r * emberFade * 0.08; eCol[bi + 4] = g * emberFade * 0.04; eCol[bi + 5] = 0;
    }
    ex.emberLines.geometry.attributes.position.needsUpdate = true;
    ex.emberLines.geometry.attributes.color.needsUpdate = true;
  }
}

// --- Multi-Layered Volumetric Rocket Exhaust Plume (Custom GLSL) ---
function createExhaustPlume(type, colorHex = 0xff7a1a) {
  const isPatriotVis = type === Type.Patriot;
  const r = (isPatriotVis ? patriotVisualSpec.bodyRadius : bodyRadius(type)) * 0.82;
  const len = Math.max(4.5, (isPatriotVis ? patriotVisualSpec.bodyRadius : bodyRadius(type)) * 11.5);
  const tail = isPatriotVis ? patriotVisualSpec.tailZ : tailTip(type);
  const group = new THREE.Group();

  const uTime = { value: 0 };
  const uIntensity = { value: 1.0 };

  // Layer A: Tapered Outer Plasma Sheath (Open cone: tight at nozzle +Z, vanishes cleanly before ax=0.88!)
  const outerGeo = new THREE.CylinderGeometry(r * 0.86, r * 0.02, len, 18, 8, true);
  outerGeo.rotateX(Math.PI / 2); // +Y (radiusTop, uv.y=1) -> +Z (nozzle); -Y (radiusBottom, uv.y=0) -> -Z (tip)
  outerGeo.translate(0, 0, tail - len * 0.48);

  const outerMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime,
      uIntensity,
      uColorOuter: { value: new THREE.Color(colorHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        float t = 1.0 - uv.y; // 0 at nozzle -> 1 at tip
        float wobble = sin(t * 14.0 - uTime * 38.0) * 0.06 * t;
        p.x += wobble * p.x;
        p.y += wobble * p.y;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColorOuter;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        float ax = 1.0 - vUv.y; // 0 near nozzle (+Z), 1 at exhaust tip (-Z)
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewW)));
        float edge = pow(max(ndv, 0.0), 1.55);

        float flicker = 0.78 + 0.22 * sin(ax * 26.0 - uTime * 52.0) * cos(vUv.x * 18.849 + uTime * 29.0);
        float noise = 0.85 + 0.15 * sin(ax * 48.0 - uTime * 74.0 + vUv.x * 6.283);

        // Axial color gradient: blinding white-gold -> vibrant amber -> deep ember -> vanish
        vec3 whiteHot = vec3(2.8, 2.55, 1.95);
        vec3 amber = uColorOuter * 2.1;
        vec3 crimson = vec3(0.55, 0.12, 0.04);
        vec3 col = mix(whiteHot, amber, smoothstep(0.0, 0.28, ax));
        col = mix(col, crimson, smoothstep(0.32, 0.84, ax));

        float fadeIn = smoothstep(0.0, 0.05, ax);
        float fadeOut = pow(smoothstep(0.88, 0.08, ax), 1.85);
        float alpha = edge * fadeIn * fadeOut * flicker * noise * uIntensity * 0.92;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
  const outer = new THREE.Mesh(outerGeo, outerMat);
  outer.renderOrder = 4;

  // Layer B: Inner Bright White-Hot Mach Diamond Shock Core (tight at nozzle, tapered sharp tail)
  const innerLen = len * 0.68;
  const innerGeo = new THREE.CylinderGeometry(r * 0.56, r * 0.02, innerLen, 14, 10, true);
  innerGeo.rotateX(Math.PI / 2);
  innerGeo.translate(0, 0, tail - innerLen * 0.48);

  const innerMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime,
      uIntensity,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        float ax = 1.0 - vUv.y;
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewW)));
        float edge = pow(max(ndv, 0.0), 1.25);

        // Real oblique-shock X-diamond lattice (crossing shock cones, zero polka-dots)
        float machCells = 6.0;
        float cellFrac = fract(ax * machCells);
        float triWave = abs(cellFrac * 2.0 - 1.0);
        float radialNorm = 1.0 - ndv;
        float obliqueWave = exp(-pow(abs(radialNorm * 1.12 - triWave * 0.62) / 0.12, 2.0));
        float nodeDiamond = max(0.0, 1.0 - (abs(cellFrac - 0.5) * 3.4 + radialNorm * 2.6));
        float xDiamonds = clamp(obliqueWave * 0.68 + pow(nodeDiamond, 1.8) * 1.15, 0.0, 1.35);
        float pulse = 0.88 + 0.12 * sin(uTime * 64.0);
        float env = smoothstep(0.0, 0.05, ax) * pow(smoothstep(0.88, 0.08, ax), 1.55);
        vec3 col = mix(vec3(2.8, 1.85, 0.85), vec3(3.8, 3.65, 3.30), clamp(xDiamonds, 0.0, 1.0));
        float alpha = edge * env * (0.38 + 0.92 * xDiamonds) * pulse * uIntensity;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
  const inner = new THREE.Mesh(innerGeo, innerMat);
  inner.renderOrder = 5;

  // Layer C: Nozzle Throat Core Halo Sprite
  const throatMat = new THREE.SpriteMaterial({
    map: flashCoreTex,
    color: new THREE.Color(0xfff0c8).multiplyScalar(3.4),
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const throat = new THREE.Sprite(throatMat);
  throat.position.set(0, 0, tail - r * 0.2);
  throat.scale.setScalar(r * 3.8);
  throat.renderOrder = 6;

  group.add(outer, inner, throat);
  group.userData = { uTime, uIntensity, throat, baseThroatScale: r * 3.8, colorHex };
  return group;
}

// --- Crisp Fresnel Thin Conical Prandtl-Glauert Mach Vapor Ring (Mach 0.88..1.38) ---
function createMachVaporCone(type) {
  const isPatriotVis = type === Type.Patriot;
  const br = isPatriotVis ? patriotVisualSpec.bodyRadius : bodyRadius(type);
  const zNose = isPatriotVis ? patriotVisualSpec.noseZ : noseTip(type);
  const zTail = isPatriotVis ? patriotVisualSpec.tailZ : tailTip(type);
  const coneLen = Math.max(4.8, br * 10.5);
  const mouthR = br * 4.6;
  const geo = new THREE.CylinderGeometry(br * 0.92, mouthR, coneLen, 36, 1, true);
  geo.rotateX(Math.PI / 2); // +Y (tip) -> +Z (forward)
  const uOpacity = { value: 0.0 };
  const uTime = { value: 0.0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uOpacity, uTime },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float d = 1.0 - vUv.y; // 0 at leading shock lip, 1 at trailing rim
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        // Thin conical Fresnel rim brightening (razor-crisp ring, zero blurry airbrush orb!)
        float fresnel = 0.24 + 1.85 * pow(max(1.0 - ndv, 0.0), 2.8);
        float lip = smoothstep(0.0, 0.06, d);
        float lipHighlight = exp(-pow((d - 0.08) / 0.09, 2.0));
        float tail = pow(max(1.0 - d, 0.0), 1.45);
        float wisp = 0.78 + 0.22 * sin(vUv.x * 37.699 + d * 18.0 - uTime * 16.0);
        float a = clamp(fresnel * lip * (tail * wisp + lipHighlight * 1.15) * uOpacity, 0.0, 0.82);
        vec3 col = mix(vec3(0.84, 0.93, 1.0), vec3(1.12, 1.16, 1.24), lipHighlight);
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, zNose - (zNose - zTail) * 0.48 - coneLen * 0.35);
  mesh.visible = false;
  mesh.renderOrder = 6;
  mesh.userData = { uOpacity, uTime };
  return mesh;
}

function updateMachVaporCone(cone, speed, alt, t) {
  if (!cone) return;
  const speedOfSound = Math.max(295, 340 - 4.1 * Math.min(11, Math.max(0, alt) / 1000));
  const mach = speed / speedOfSound;
  const airDensity = Math.exp(-Math.max(0, alt) / 8500);
  if (mach < 0.88 || mach > 1.38 || airDensity < 0.18) {
    cone.visible = false;
    return;
  }
  const onset = Math.min(1, Math.max(0, (mach - 0.88) / 0.08));
  const dissolve = Math.min(1, Math.max(0, (1.38 - mach) / 0.14));
  const sOn = onset * onset * (3 - 2 * onset);
  const sDis = dissolve * dissolve * (3 - 2 * dissolve);
  const peak = Math.exp(-Math.pow((mach - 1.02) / 0.14, 2));
  const vis = peak * sOn * sDis * airDensity;
  cone.visible = vis > 0.03;
  if (cone.visible) {
    cone.userData.uOpacity.value = Math.min(0.95, vis * 1.05);
    cone.userData.uTime.value = t;
    const sweep = Math.min(1, Math.max(0, (mach - 0.90) / 0.38));
    cone.scale.set(1.08 - 0.22 * sweep, 1.08 - 0.22 * sweep, 0.92 + 0.22 * peak);
  }
}

// --- Kalibr Cold-Launch Gas-Generator Steam Plume (Pure White Steam, ZERO Orange Fire) ---
function createColdSteamPlume(type) {
  const r = bodyRadius(type) * 1.15;
  const len = Math.max(5.5, bodyRadius(type) * 9.5);
  const tail = tailTip(type);
  const geo = new THREE.CylinderGeometry(r * 0.72, r * 1.85, len, 16, 1, true);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, tail - len * 0.48);
  const uTime = { value: 0.0 };
  const uIntensity = { value: 0.0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime, uIntensity },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float ax = 1.0 - vUv.y;
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float soft = pow(max(ndv, 0.0), 1.15);
        float wisp = 0.65 + 0.35 * sin(ax * 18.0 - uTime * 22.0 + vUv.x * 12.566);
        float env = smoothstep(0.0, 0.08, ax) * pow(max(1.0 - ax, 0.0), 1.15);
        vec3 col = mix(vec3(0.95, 0.97, 1.0), vec3(0.76, 0.83, 0.90), ax);
        float a = clamp(soft * env * wisp * uIntensity * 0.78, 0.0, 0.86);
        if (a < 0.008) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.renderOrder = 4;
  mesh.userData = { uTime, uIntensity };
  return mesh;
}

// --- Kalibr Noseover Side Divert Gas Jet (Crisp White Cold-Gas Puff) ---
function createKalibrDivertJet() {
  const len = 4.4;
  const geo = new THREE.CylinderGeometry(0.14, 0.78, len, 14, 1, true);
  geo.translate(0, len * 0.5, 0);
  const uTime = { value: 0.0 };
  const uIntensity = { value: 0.0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime, uIntensity },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float ax = vUv.y;
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float core = pow(max(ndv, 0.0), 1.1);
        float wisp = 0.72 + 0.28 * sin(ax * 22.0 - uTime * 36.0 + vUv.x * 12.566);
        float fade = smoothstep(0.0, 0.06, ax) * pow(max(1.0 - ax, 0.0), 1.35);
        vec3 col = mix(vec3(1.15, 1.18, 1.24), vec3(0.78, 0.85, 0.92), ax);
        float a = clamp(core * fade * wisp * uIntensity * 0.88, 0.0, 0.92);
        if (a < 0.008) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.renderOrder = 7;
  mesh.userData = { uTime, uIntensity };
  return mesh;
}

// --- PAC-3 MSE Lateral Attitude-Control Motor (ACM) Divert Thruster Jet ---
function createDivertJet() {
  const len = 3.6;
  const geo = new THREE.CylinderGeometry(0.16, 0.62, len, 14, 1, true);
  geo.translate(0, len * 0.5, 0); // origin at port, jet points along +Y
  const uIntensity = { value: 0.0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uIntensity },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float ax = vUv.y;
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float core = pow(max(ndv, 0.0), 1.35);
        float cell = 0.5 + 0.5 * cos(ax * 18.849);
        float fade = smoothstep(0.0, 0.08, ax) * pow(max(1.0 - ax, 0.0), 1.55);
        vec3 col = mix(vec3(1.8, 0.95, 0.36), vec3(2.8, 2.55, 2.15), (1.0 - ax) * 0.65 + cell * 0.35);
        float a = clamp(core * fade * (0.65 + 0.55 * cell) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.renderOrder = 7;
  mesh.userData = { uIntensity };
  return mesh;
}

// --- Smooth Volumetric Camera-Facing Contrail / Smoke Ribbon ---
const MAX_TRAIL_PTS = 88;
function createContrailRibbon(hotTintHex = 0xff9b45, smokeColorHex = 0xb8cadc) {
  const vertCount = MAX_TRAIL_PTS * 2;
  const positions = new Float32Array(vertCount * 3);
  const ages = new Float32Array(vertCount);
  const sides = new Float32Array(vertCount);
  const fracs = new Float32Array(vertCount);
  const indices = [];
  for (let i = 0; i < MAX_TRAIL_PTS - 1; ++i) {
    const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aAge', new THREE.BufferAttribute(ages, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geo.setAttribute('aFrac', new THREE.BufferAttribute(fracs, 1));
  geo.setIndex(indices);
  geo.setDrawRange(0, 0);

  const uTime = { value: 0 };
  const uHotMix = { value: 1.0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime,
      uHotMix,
      uHotColor: { value: new THREE.Color(hotTintHex).multiplyScalar(1.9) },
      uSmokeColor: { value: new THREE.Color(smokeColorHex) },
    },
    vertexShader: `
      attribute float aAge;
      attribute float aSide;
      attribute float aFrac;
      varying float vAge;
      varying float vSide;
      varying float vFrac;
      void main() {
        vAge = aAge;
        vSide = aSide;
        vFrac = aFrac;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uHotMix;
      uniform vec3 uHotColor;
      uniform vec3 uSmokeColor;
      varying float vAge;
      varying float vSide;
      varying float vFrac;
      void main() {
        // Soft Gaussian cross-section with organic billow noise
        float edgeDist = abs(vSide);
        float turb = sin(vAge * 28.0 - uTime * 3.8 + vSide * 4.2) * 0.16 +
                     cos(vAge * 53.0 + uTime * 2.1 - vSide * 6.5) * 0.10;
        float core = exp(-pow(edgeDist * (1.85 + turb * 0.45), 2.0));
        float softTail = pow(max(1.0 - vAge, 0.0), 1.45);
        float endFade = pow(smoothstep(0.0, 0.34, vFrac), 1.45) * smoothstep(1.0, 0.96, vFrac);

        // Hot incandescent exhaust near nozzle cools smoothly into luminous twilight smoke
        float hotMask = exp(-vAge * 7.5) * uHotMix * smoothstep(0.08, 0.45, vFrac);
        vec3 col = mix(uSmokeColor, uHotColor, hotMask);
        float alpha = core * softTail * endFade * (0.44 + 0.58 * hotMask);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.userData = { uTime, uHotMix, positions, ages, sides, fracs };
  return mesh;
}

const _camDir = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _side = new THREE.Vector3();

function updateContrailRibbon(trailPts, ribbonMesh, baseWidth, maxAge) {
  const n = trailPts.length;
  if (n < 2) {
    ribbonMesh.geometry.setDrawRange(0, 0);
    return;
  }
  const { positions, ages, sides, fracs } = ribbonMesh.userData;
  const newestT = trailPts[n - 1].t;
  const camPos = camera.position;
  let hasPrevSide = false;
  let prevSX = 1, prevSY = 0, prevSZ = 0;
  for (let i = 0; i < n; ++i) {
    const pt = trailPts[i].pos;
    const prev = trailPts[Math.max(0, i - 1)].pos;
    const next = trailPts[Math.min(n - 1, i + 1)].pos;
    _tan.subVectors(next, prev);
    if (_tan.lengthSq() < 1e-6) _tan.set(0, 0, 1);
    _tan.normalize();
    _camDir.subVectors(camPos, pt);
    if (_camDir.lengthSq() < 1e-6) _camDir.set(0, 1, 0);
    _camDir.normalize();
    _side.crossVectors(_tan, _camDir);
    if (_side.lengthSq() < 1e-4) {
      if (hasPrevSide) _side.set(prevSX, prevSY, prevSZ);
      else _side.set(1, 0, 0);
    } else {
      _side.normalize();
      if (hasPrevSide && (_side.x * prevSX + _side.y * prevSY + _side.z * prevSZ) < 0) {
        _side.negate();
      }
    }
    prevSX = _side.x; prevSY = _side.y; prevSZ = _side.z;
    hasPrevSide = true;

    const age = Math.max(0, Math.min(1, (newestT - trailPts[i].t) / Math.max(0.05, maxAge)));
    const halfW = baseWidth * (0.85 + Math.pow(age, 0.72) * 6.4);

    const vi = i * 2;
    positions[vi * 3] = pt.x + _side.x * halfW;
    positions[vi * 3 + 1] = pt.y + _side.y * halfW;
    positions[vi * 3 + 2] = pt.z + _side.z * halfW;
    positions[(vi + 1) * 3] = pt.x - _side.x * halfW;
    positions[(vi + 1) * 3 + 1] = pt.y - _side.y * halfW;
    positions[(vi + 1) * 3 + 2] = pt.z - _side.z * halfW;

    const frac = i / Math.max(1, n - 1);
    ages[vi] = age; ages[vi + 1] = age;
    sides[vi] = 1.0; sides[vi + 1] = -1.0;
    fracs[vi] = frac; fracs[vi + 1] = frac;
  }
  ribbonMesh.geometry.attributes.position.needsUpdate = true;
  ribbonMesh.geometry.attributes.aAge.needsUpdate = true;
  ribbonMesh.geometry.attributes.aSide.needsUpdate = true;
  ribbonMesh.geometry.attributes.aFrac.needsUpdate = true;
  ribbonMesh.geometry.setDrawRange(0, (n - 1) * 6);
}

function pushTrailPoint(trailPts, ribbonMesh, pos, elapsed, maxAge, maxMeters, baseWidth) {
  const v = new THREE.Vector3(pos.x, pos.y, pos.z);
  const n = trailPts.length;
  if (n > 0 && trailPts[n - 1].pos.distanceToSquared(v) < 2.2) return;
  trailPts.push({ pos: v, t: elapsed });
  while (trailPts.length > MAX_TRAIL_PTS) trailPts.shift();
  while (trailPts.length > 2 && elapsed - trailPts[0].t > maxAge) trailPts.shift();
  while (trailPts.length > 2 && trailPts[0].pos.distanceTo(v) > maxMeters) trailPts.shift();
  updateContrailRibbon(trailPts, ribbonMesh, baseWidth, maxAge);
}

// --- Procedural 12-Sided Aerospace PBR Missile Material (Titanium/Stealth + Thermal Nose Glow) ---
const salvoGroup = new THREE.Group();
scene.add(salvoGroup);
const inspectGroup = new THREE.Group();
inspectGroup.visible = false;
scene.add(inspectGroup);

function getAirframePaletteTint(type) {
  switch (type) {
    case Type.Kinzhal:  return new THREE.Color(0x8899aa); // anodized dark titanium-slate
    case Type.Oreshnik: return new THREE.Color(0x7c8478); // heavy gunmetal-olive carbon-metal
    case Type.Zircon:   return new THREE.Color(0x6e83a0); // stealth blue-charcoal titanium
    case Type.Kalibr:   return new THREE.Color(0x8b9588); // tactical brushed olive-titanium
    case Type.Shtorm:   return new THREE.Color(0x6b7c90); // deep maritime stealth steel
    case Type.Patriot:  return new THREE.Color(0xb2b9bf); // satin tactical defense alloy
    case Type.Pantsir:  return new THREE.Color(0x909a96); // point-defense matte titanium
    default:            return new THREE.Color(0x8f9aa4);
  }
}

function createMissileMesh(type, scaleMultiplier = 1, wireframe = false, initialHeat = 0.25) {
  const isPatriotVis = type === Type.Patriot;
  const built = isPatriotVis ? buildPatriotVisualBuffers() : buildGeometryBuffers(type);
  const { positions, colors } = built;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  // Cylindrical UVs for crisp brushed-titanium & bulkhead panel seam textures
  const zMin = isPatriotVis ? patriotVisualSpec.tailZ : tailTip(type);
  const zMax = isPatriotVis ? patriotVisualSpec.noseZ : noseTip(type);
  const zSpan = Math.max(0.01, zMax - zMin);
  const vertCount = positions.length / 3;
  const uvs = new Float32Array(vertCount * 2);
  const tintedColors = new Float32Array(colors.length);
  const tint = getAirframePaletteTint(type);

  for (let i = 0; i < vertCount; ++i) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const u = Math.atan2(py, px) / (Math.PI * 2) + 0.5;
    const v = Math.max(0, Math.min(1, (pz - zMin) / zSpan));
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;

    // Normalize vertex colors into sleek anodized metallic reflectance range
    const lum = colors[i * 3] * 0.299 + colors[i * 3 + 1] * 0.587 + colors[i * 3 + 2] * 0.114;
    const metallic = 0.42 + lum * 0.72;
    tintedColors[i * 3] = Math.min(1, tint.r * metallic * 1.15);
    tintedColors[i * 3 + 1] = Math.min(1, tint.g * metallic * 1.15);
    tintedColors[i * 3 + 2] = Math.min(1, tint.b * metallic * 1.15);
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(tintedColors, 3));
  geo.computeVertexNormals();

  const uHeat = { value: initialHeat };
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.84,
    roughness: 0.28,
    roughnessMap: metalMaps.roughnessMap,
    bumpMap: metalMaps.bumpMap,
    bumpScale: 0.015,
    envMapIntensity: 1.48,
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
        .replace('#include <color_fragment>', `
          #include <color_fragment>
          // Heat-scorch darkening right behind the nozzle collar
          float soot = smoothstep(0.14, 0.0, vAxialT);
          diffuseColor.rgb *= mix(1.0, 0.38, soot);
          // Crisp anodized dark nose radome band contrast
          float noseBand = smoothstep(0.76, 0.81, vAxialT) * (1.0 - smoothstep(0.84, 0.86, vAxialT));
          diffuseColor.rgb *= mix(1.0, 0.42, noseBand);
        `)
        .replace('#include <emissivemap_fragment>', `
          #include <emissivemap_fragment>
          // Aerothermal nose-cone incandescent glow (Mach heating)
          float noseMask = smoothstep(0.70, 0.995, vAxialT);
          float hotCore = pow(max(noseMask, 0.0), 2.1);
          vec3 heatCol = mix(vec3(0.95, 0.24, 0.04), vec3(2.4, 1.35, 0.48), pow(max(noseMask, 0.0), 4.0));
          totalEmissiveRadiance += heatCol * hotCore * uHeat;
          // Subtle warm internal glow peeking inside aft nozzle rim
          float aftRim = smoothstep(0.06, 0.0, vAxialT);
          totalEmissiveRadiance += vec3(0.85, 0.28, 0.06) * aftRim * clamp(uHeat * 1.1, 0.12, 0.95);
        `);
    };
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(scaleMultiplier);
  mesh.userData = { uHeat };
  return { mesh, triCount: positions.length / 9 };
}

function makeVariation(index) {
  const v = defaultVariation();
  v.configuredSpeed = state.configuredSpeed;
  v.configuredAcceleration = state.configuredAcceleration;
  v.arcScale = state.arcScale;
  v.arcPattern = state.arcPattern;
  v.approachSeed = index === 0 ? 0x2468ace1 : ((0x9e3779b9 * (index + 1)) >>> 0);
  v.speedScale = 0.96 + (index % 3) * 0.03;
  v.rampScale = 0.98 + ((index + 1) % 3) * 0.02;
  return v;
}

function getStart() { return { x: 0, y: 12, z: 0 }; }
function getTarget() { return { x: state.targetX, y: state.targetY, z: state.targetZ }; }

function solveIntercept(samType, defensePos, threatStart, threatVar, samVar, forceMiss) {
  const threatType = Type.Kinzhal;
  const threatDur = duration(threatType, threatStart, defensePos, threatVar);
  const launchDelay = samType === Type.Patriot ? 0.25 : 0.30;
  const samSpeed = profile(samType).speed * samVar.configuredSpeed;

  if (samType === Type.Pantsir) {
    let bestT = 0.55;
    for (let s = 25; s <= 85; ++s) {
      const t = s / 100;
      const p = position(threatType, threatStart, defensePos, t, threatDur, threatVar);
      const samDur = duration(samType, defensePos, p, samVar);
      if (samDur <= t * threatDur - launchDelay) {
        bestT = t;
        break;
      }
    }
    const truePt = position(threatType, threatStart, defensePos, bestT, threatDur, threatVar);
    const missOffset = forceMiss ? { x: 145, y: 70, z: -60 } : { x: 0, y: 0, z: 0 };
    const samTargetPt = { x: truePt.x + missOffset.x, y: truePt.y + missOffset.y, z: truePt.z + missOffset.z };
    const samDur = duration(samType, defensePos, samTargetPt, samVar);
    const samEndTime = bestT * threatDur;
    const actualDelay = Math.max(0.1, samEndTime - samDur);
    const samPath = [];
    for (let s = 0; s <= 60; ++s) {
      const u = s / 60;
      const tSec = actualDelay + u * samDur;
      const pos = position(samType, defensePos, samTargetPt, u, samDur, samVar);
      const posNext = position(samType, defensePos, samTargetPt, Math.min(1, u + 0.01), samDur, samVar);
      const dtStep = Math.max(1e-4, 0.01 * samDur);
      samPath.push({
        t: tSec,
        pos,
        vel: { x: (posNext.x - pos.x) / dtStep, y: (posNext.y - pos.y) / dtStep, z: (posNext.z - pos.z) / dtStep },
      });
    }
    return {
      threatType,
      threatDur,
      intercepted: !forceMiss,
      samEndPt: samTargetPt,
      samEndTime,
      samDur,
      launchDelay: actualDelay,
      samPath,
    };
  }

  if (samType === Type.Patriot) {
    return simulatePatriotIntercept(defensePos, threatStart, threatType, threatDur, threatVar, samVar, forceMiss, 7);
  }

  const samAccel = 1600 * samVar.configuredAcceleration;
  let samPos = { ...defensePos };
  let samVel = { x: 0, y: 580, z: 60 };
  const missBias = forceMiss ? { x: 165, y: 95, z: -85 } : { x: 0, y: 0, z: 0 };

  const dt = 1 / 60;
  const samPath = [];
  let samEndTime = threatDur;
  let samEndPt = { ...defensePos };
  let intercepted = false;

  for (let step = 0; step <= 600; ++step) {
    const tSec = step * dt;
    const tThreat = Math.min(1, tSec / Math.max(0.01, threatDur));
    const pThreat = position(threatType, threatStart, defensePos, tThreat, threatDur, threatVar);

    if (tSec >= launchDelay) {
      const dist = mag({ x: pThreat.x - samPos.x, y: pThreat.y - samPos.y, z: pThreat.z - samPos.z });
      const leadSec = Math.min(0.45, dist / Math.max(200, samSpeed + 1200));
      const tLead = Math.min(1, (tSec + leadSec) / Math.max(0.01, threatDur));
      const rawAim = position(threatType, threatStart, defensePos, tLead, threatDur, threatVar);
      const aimPt = { x: rawAim.x + missBias.x, y: rawAim.y + missBias.y, z: rawAim.z + missBias.z };

      const stepped = guide(aimPt, dt, samSpeed, samPos, samVel, samAccel);
      samPos = stepped.pos;
      samVel = stepped.vel;
      samPath.push({ t: tSec, pos: { ...samPos }, vel: { ...samVel } });

      const hitDist = mag({ x: pThreat.x - samPos.x, y: pThreat.y - samPos.y, z: pThreat.z - samPos.z });
      if (!forceMiss && hitDist < 62) {
        intercepted = true;
        samEndTime = tSec;
        samEndPt = { ...samPos };
        break;
      }
      if (forceMiss && (mag({ x: aimPt.x - samPos.x, y: aimPt.y - samPos.y, z: aimPt.z - samPos.z }) < 40 || tThreat >= 0.85)) {
        samEndTime = tSec;
        samEndPt = { ...samPos };
        break;
      }
      if (tThreat >= 0.98) {
        samEndTime = tSec;
        samEndPt = { ...samPos };
        break;
      }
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
  };
}

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry && obj.geometry !== shockSphereGeo && obj.geometry !== blastRingGeo && obj.geometry !== blastRingQuadGeo) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m && m.dispose && m.dispose());
    }
  });
  group.clear();
}

function rebuildScenario(reframeCamera = false) {
  disposeGroup(salvoGroup);
  disposeGroup(clusterGroup);
  disposeGroup(explosionsGroup);
  disposeGroup(splashesGroup);
  disposeGroup(inspectGroup);
  activeExplosions.length = 0;
  activeSplashes.length = 0;
  state.missiles = [];
  state.elapsed = 0;
  nuclearWaveRing.visible = false;
  nuclearWaveRing.material.opacity = 0;

  const start = getStart();
  const target = getTarget();
  const airDef = isAirDefense(state.type);

  launchDeck.position.set(start.x, 0, start.z);
  const tn = state.targetNormal || { x: 0, y: 1, z: 0 };
  targetGroup.position.set(target.x + tn.x * 0.5, Math.max(0.4, target.y) + tn.y * 0.5, target.z + tn.z * 0.5);
  alignObjectToNormal(targetRingOuter, tn);
  alignObjectToNormal(targetRingInner, tn);
  oceanUniforms.uTargetPos.value.set(target.x, target.z);

  const meta = TYPE_META.find((m) => m.id === state.type);
  const inspectHeat = state.type === Type.Kinzhal || state.type === Type.Zircon || state.type === Type.Oreshnik ? 0.36 : 0.14;
  const { mesh: inspMesh, triCount } = createMissileMesh(state.type, 1.0, state.wireframe, inspectHeat);
  inspectGroup.add(inspMesh);

  document.getElementById('spec-tris').textContent = `${triCount}`;
  if (state.type === Type.Patriot) {
    document.getElementById('spec-len').textContent = `${(patriotVisualSpec.noseZ - patriotVisualSpec.tailZ).toFixed(1)} u`;
    document.getElementById('spec-body').textContent = `${patriotVisualSpec.bodyRadius.toFixed(2)} u`;
    document.getElementById('spec-span').textContent = `${patriotVisualSpec.outerRadius.toFixed(2)} u`;
  } else {
    document.getElementById('spec-len').textContent = `${(noseTip(state.type) - tailTip(state.type)).toFixed(1)} u`;
    document.getElementById('spec-body').textContent = `${bodyRadius(state.type).toFixed(2)} u`;
    document.getElementById('spec-span').textContent = `${outerRadius(state.type).toFixed(2)} u`;
  }

  let maxDur = 0;
  for (let i = 0; i < state.salvoCount; ++i) {
    const variation = makeVariation(i);
    const missRoll = hash01(state.salvoSeed, i * 17 + 3);
    const isMiss = missRoll < (state.missChance / 100);

    if (airDef) {
      const threatVar = defaultVariation();
      threatVar.approachSeed = (0x55aa0011 * (i + 1)) >>> 0;
      const spreadX = (hash01(state.salvoSeed, i * 29 + 5) - 0.5) * state.dispersion * 2.0;
      const threatStart = { x: target.x + spreadX + (i - (state.salvoCount - 1) * 0.5) * 140, y: Math.max(18, state.targetY), z: target.z };
      const ic = solveIntercept(state.type, start, threatStart, threatVar, variation, isMiss);
      const activeDur = ic.intercepted ? ic.samEndTime : ic.threatDur;
      maxDur = Math.max(maxDur, activeDur);

      // Subtle tactical predicted curves
      const tPts = [];
      const maxFrac = ic.intercepted ? (ic.samEndTime / ic.threatDur) : 1.0;
      for (let s = 0; s <= 100; ++s) {
        const u = (s / 100) * maxFrac;
        const p = position(ic.threatType, threatStart, start, u, ic.threatDur, threatVar);
        tPts.push(new THREE.Vector3(p.x, p.y, p.z));
      }
      salvoGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(tPts),
        new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: i === 0 ? 0.34 : 0.14 })
      ));

      const sPts = ic.samPath.map((pt) => new THREE.Vector3(pt.pos.x, pt.pos.y, pt.pos.z));
      salvoGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(sPts),
        new THREE.LineBasicMaterial({ color: meta.color, transparent: true, opacity: i === 0 ? 0.44 : 0.18 })
      ));

      const visScale = state.camMode === 'follow' ? 2.5 : Math.max(2.6, state.range / 760);
      const { mesh: samMesh } = createMissileMesh(state.type, visScale, false, 0.25);
      const { mesh: threatMesh } = createMissileMesh(ic.threatType, visScale, false, 0.52);
      salvoGroup.add(samMesh, threatMesh);

      const flame = createExhaustPlume(state.type, 0xff9b38);
      const threatFlame = createExhaustPlume(ic.threatType, 0xff5a36);
      const machCone = createMachVaporCone(state.type);
      const threatMachCone = createMachVaporCone(ic.threatType);
      const divertJet = state.type === Type.Patriot ? createDivertJet() : null;
      samMesh.add(flame, machCone);
      if (divertJet) salvoGroup.add(divertJet);
      threatMesh.add(threatFlame, threatMachCone);

      let plumeLight = null;
      if (i === 0) {
        plumeLight = new THREE.PointLight(0xffa44a, 240, 420, 1.4);
        samMesh.add(plumeLight);
      }

      const trailRibbon = createContrailRibbon(0xffba5c, 0xcad8e8);
      const threatTrailRibbon = createContrailRibbon(0xff6b42, 0xa8b6c6);
      salvoGroup.add(trailRibbon, threatTrailRibbon);

      state.missiles.push({
        airDef: true,
        intercepted: ic.intercepted,
        variation,
        dur: ic.samDur,
        launchDelay: ic.launchDelay,
        samEndTime: ic.samEndTime,
        samEndPt: ic.samEndPt,
        samPath: ic.samPath,
        threatType: ic.threatType,
        threatStart,
        threatDur: ic.threatDur,
        threatVar,
        mesh: samMesh,
        threatMesh,
        flame,
        threatFlame,
        machCone,
        threatMachCone,
        divertJet,
        plumeLight,
        trailRibbon,
        threatTrailRibbon,
        trailPts: [],
        threatTrailPts: [],
      });
      continue;
    }

    const ang = hash01(state.salvoSeed, i * 31 + 7) * Math.PI * 2;
    const rad = Math.sqrt(hash01(state.salvoSeed, i * 37 + 11)) * state.dispersion;
    const missDist = isMiss ? (220 + hash01(state.salvoSeed, i * 43 + 13) * 260) : 0;
    const missileTarget = {
      x: target.x + Math.cos(ang) * (rad + missDist),
      y: target.y,
      z: target.z + Math.sin(ang) * (rad + missDist),
    };

    const dur = duration(state.type, start, missileTarget, variation);
    let effectiveDur = dur;
    let impactPoint = missileTarget;
    let impactNormal = state.targetNormal || { x: 0, y: 1, z: 0 };
    let hitTerrain = false;
    if (state.showIslands && islandMeshes.length) {
      const segRay = new THREE.Raycaster();
      let prevPt = new THREE.Vector3(start.x, start.y, start.z);
      for (let s = 1; s <= 100; ++s) {
        const u = s / 100;
        const p = position(state.type, start, missileTarget, u, dur, variation);
        const curPt = new THREE.Vector3(p.x, p.y, p.z);
        const seg = curPt.clone().sub(prevPt);
        const segLen = seg.length();
        if (segLen > 1e-3) {
          segRay.set(prevPt, seg.divideScalar(segLen));
          segRay.far = segLen;
          const hits = segRay.intersectObjects(islandMeshes, false);
          if (hits.length) {
            const frac = ((s - 1) + hits[0].distance / segLen) / 100;
            effectiveDur = Math.max(0.1, frac * dur);
            impactPoint = { x: hits[0].point.x, y: hits[0].point.y, z: hits[0].point.z };
            if (hits[0].face) {
              const wn = hits[0].face.normal.clone().transformDirection(hits[0].object.matrixWorld).normalize();
              impactNormal = { x: wn.x, y: wn.y, z: wn.z };
            }
            hitTerrain = true;
            break;
          }
        }
        prevPt = curPt;
      }
    }

    maxDur = Math.max(maxDur, effectiveDur);

    const pts = [];
    const samples = 150;
    const maxSampleT = effectiveDur / Math.max(0.01, dur);
    for (let s = 0; s <= samples; ++s) {
      const p = position(state.type, start, missileTarget, (s / samples) * maxSampleT, dur, variation);
      pts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const lineMat = new THREE.LineBasicMaterial({
      color: hitTerrain ? 0xf59e0b : isMiss ? 0x94a3b8 : meta.color,
      transparent: true,
      opacity: i === 0 ? 0.30 : 0.13,
    });
    salvoGroup.add(new THREE.Line(lineGeo, lineMat));

    const visScale = state.camMode === 'follow' ? 2.5 : Math.max(2.6, state.range / 760);
    const { mesh } = createMissileMesh(state.type, visScale, false, 0.25);
    salvoGroup.add(mesh);

    const flame = createExhaustPlume(state.type, 0xff7b20);
    const machCone = createMachVaporCone(state.type);
    const coldSteam = state.type === Type.Kalibr ? createColdSteamPlume(state.type) : null;
    const kalibrDivertJet = state.type === Type.Kalibr ? createKalibrDivertJet() : null;
    mesh.add(flame, machCone);
    if (coldSteam) mesh.add(coldSteam);
    if (kalibrDivertJet) salvoGroup.add(kalibrDivertJet);

    let plumeLight = null;
    if (i < 2) {
      plumeLight = new THREE.PointLight(0xff9b38, 260, 460, 1.4);
      plumeLight.position.set(0, 0, tailTip(state.type) - bodyRadius(state.type) * 1.4);
      mesh.add(plumeLight);
    }

    const trailRibbon = createContrailRibbon(0xff9e3c, 0xc3d2e0);
    salvoGroup.add(trailRibbon);

    const submunitions = [];
    if (state.warhead === WarheadKind.Cluster) {
      const splitT = 0.72;
      const splitSec = splitT * dur;
      const pSplit = position(state.type, start, missileTarget, splitT, dur, variation);
      const pSplitPrev = position(state.type, start, missileTarget, splitT - 0.01, dur, variation);
      const vy = (pSplit.y - pSplitPrev.y) / (0.01 * dur);
      const height = Math.max(5, pSplit.y - missileTarget.y);
      const fallSec = clusterFallSeconds(height, vy);
      const travel = Math.max(0.05, dragTravelTime(clusterAirDrag, fallSec));
      maxDur = Math.max(maxDur, splitSec + fallSec);
      for (let k = 0; k < 8; ++k) {
        const subAng = (Math.PI * 2 * k) / 8;
        const aimRadius = 45 + (k % 2) * 35;
        const aimX = missileTarget.x + Math.cos(subAng) * aimRadius;
        const aimZ = missileTarget.z + Math.sin(subAng) * aimRadius;
        const vel = {
          x: (aimX - pSplit.x) / travel,
          y: vy,
          z: (aimZ - pSplit.z) / travel,
        };
        const subMesh = new THREE.Mesh(
          new THREE.SphereGeometry(Math.max(2.6, state.range / 950), 10, 10),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9638).multiplyScalar(2.1) })
        );
        subMesh.visible = false;
        clusterGroup.add(subMesh);
        submunitions.push({ splitSec, pSplit, vel, mesh: subMesh, exploded: false });
      }
    }

    state.missiles.push({
      airDef: false,
      missileTarget,
      impactPoint,
      impactNormal,
      hitTerrain,
      isMiss,
      exploded: false,
      variation,
      dur,
      effectiveDur,
      mesh,
      flame,
      machCone,
      coldSteam,
      kalibrDivertJet,
      plumeLight,
      trailRibbon,
      trailPts: [],
      submunitions,
    });
  }
  state.flightDuration = maxDur;

  precomputeCharts();
  drawCharts(0);
  applyCameraMode(reframeCamera);
}

function applyCameraMode(reframe = true) {
  const inspect = state.camMode === 'inspect';
  const airDef = isAirDefense(state.type);

  salvoGroup.visible = !inspect;
  islandsGroup.visible = !inspect && state.showIslands;
  launchDeck.visible = !inspect;
  targetGroup.visible = !inspect && !airDef;
  seaMesh.visible = !inspect;
  skyDome.visible = !inspect;
  oceanUniforms.uShowIslands.value = state.showIslands ? 1.0 : 0.0;
  oceanUniforms.uShowTactical.value = inspect ? 0.0 : 1.0;

  studioDome.visible = inspect;
  inspectFloor.visible = inspect;
  inspectRig.visible = inspect;
  keyLight.visible = !inspect;
  rimLight.visible = !inspect;
  underFill.visible = !inspect;
  hemiLight.intensity = inspect ? 0.45 : 0.72;
  scene.fog = inspect ? null : flightFog;

  nuclearWaveRing.visible = false;
  clusterGroup.visible = !inspect && !airDef && state.warhead === WarheadKind.Cluster;
  inspectGroup.visible = inspect;

  document.getElementById('warhead-group').hidden = airDef;
  document.getElementById('nuclear-tier-row').hidden = airDef || state.warhead !== WarheadKind.Nuclear;

  document.getElementById('flight-controls').hidden = inspect;
  document.getElementById('inspect-controls').hidden = !inspect;
  document.getElementById('telemetry-card').hidden = inspect;
  document.getElementById('fire-bar').hidden = inspect;
  btnMobileAim.hidden = inspect;
  mobileLiveHud.hidden = inspect;

  if (!reframe) return;

  if (inspect) {
    const wasFar = camera.position.length() > 80;
    camera.near = 0.2;
    camera.far = 420;
    camera.updateProjectionMatrix();
    const len = Math.max(6, noseTip(state.type) - tailTip(state.type));
    const midZ = (noseTip(state.type) + tailTip(state.type)) * 0.5;
    const dist = len * Math.max(1.22, 1.08 / Math.max(0.35, camera.aspect));
    const goalT = new THREE.Vector3(0, 0, midZ);
    const goalP = new THREE.Vector3(dist * 0.76, dist * 0.28, midZ + dist * 0.62);
    if (wasFar) {
      controls.target.copy(goalT);
      camera.position.copy(goalP);
      camGoalTarget = null;
      camGoalPos = null;
      controls.update();
    } else {
      camGoalTarget = goalT;
      camGoalPos = goalP;
    }
  } else {
    const wasInspect = camera.position.length() < 80;
    camera.near = 4;
    camera.far = 48000;
    camera.updateProjectionMatrix();
    if (state.camMode === 'overview') {
      const box = new THREE.Box3();
      const start = getStart();
      const target = getTarget();
      box.expandByPoint(new THREE.Vector3(start.x, start.y, start.z));
      box.expandByPoint(new THREE.Vector3(target.x, Math.max(0, target.y), target.z));
      salvoGroup.children.forEach((child) => {
        if (child.isLine && child.geometry && child.geometry.attributes.position && child.geometry.attributes.position.count > 0) {
          child.geometry.computeBoundingBox();
          if (child.geometry.boundingBox) box.union(child.geometry.boundingBox);
        }
      });
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);

      const dx = target.x - start.x;
      const dz = target.z - start.z;
      const horiz = Math.max(1, Math.hypot(dx, dz));
      const fx = dx / horiz, fz = dz / horiz;
      const sx = -fz, sz = fx;
      const fovRad = (camera.fov * Math.PI) / 180;
      const aspect = Math.max(0.35, camera.aspect);
      const spanHoriz = Math.max(400, Math.hypot(size.x, size.z));
      const spanVert = Math.max(120, size.y);
      const fitDist = Math.max(
        (spanVert * 0.65) / Math.tan(fovRad * 0.5),
        (spanHoriz * 0.68) / (Math.tan(fovRad * 0.5) * aspect)
      ) * 1.12;

      const goalT = new THREE.Vector3(center.x, Math.max(22, center.y * 0.68), center.z);
      const goalP = new THREE.Vector3(
        center.x + (sx * 0.94 - fx * 0.14) * fitDist,
        Math.max(120, center.y + Math.max(spanVert * 0.42, fitDist * 0.25)),
        center.z + (sz * 0.94 - fz * 0.14) * fitDist
      );
      if (wasInspect || !hasFramedOnce) {
        hasFramedOnce = true;
        controls.target.copy(goalT);
        camera.position.copy(goalP);
        camGoalTarget = null;
        camGoalPos = null;
        controls.update();
      } else {
        camGoalTarget = goalT;
        camGoalPos = goalP;
      }
    }
  }
}

function getPhaseLabel(type, elapsed, dur, variation) {
  if (elapsed >= dur) return 'IMPACT';
  if (type === Type.Kalibr) {
    if (elapsed < kalibrEjectionDuration(variation)) return 'VLS EJECT';
    if (elapsed < kalibrPivotStart(variation)) return 'COAST';
    if (elapsed < kalibrLaunchDuration(variation)) return 'PIVOT';
    if (elapsed < dur * 0.85) return 'SEA-SKIM';
    return 'TERMINAL';
  }
  const u = elapsed / Math.max(0.01, dur);
  if (u < 0.22) return 'BOOST';
  if (u > 0.78) return 'DIVE';
  return 'CRUISE';
}

function sampleSamPath(samPath, tSec) {
  if (!samPath || !samPath.length) return { pos: getStart(), vel: { x: 0, y: 1, z: 0 } };
  if (tSec <= samPath[0].t) return samPath[0];
  const last = samPath[samPath.length - 1];
  if (tSec >= last.t) return last;
  let lo = 0, hi = samPath.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samPath[mid].t <= tSec) lo = mid; else hi = mid;
  }
  const a = samPath[lo], b = samPath[hi];
  const u = (tSec - a.t) / Math.max(1e-5, b.t - a.t);
  return {
    pos: { x: a.pos.x + (b.pos.x - a.pos.x) * u, y: a.pos.y + (b.pos.y - a.pos.y) * u, z: a.pos.z + (b.pos.z - a.pos.z) * u },
    vel: { x: a.vel.x + (b.vel.x - a.vel.x) * u, y: a.vel.y + (b.vel.y - a.vel.y) * u, z: a.vel.z + (b.vel.z - a.vel.z) * u },
    motorOn: a.motorOn !== false,
    diverting: Boolean(a.diverting || b.diverting),
    divertExhaust: a.diverting ? a.divertExhaust : (b.diverting ? b.divertExhaust : { x: 0, y: 0, z: 0 }),
  };
}

function precomputeCharts() {
  if (!state.missiles.length) return;
  const lead = state.missiles[0];
  const start = getStart();
  const N = 80;
  const alts = [];
  const spds = [];
  if (lead.airDef && lead.samPath && lead.samPath.length) {
    for (let i = 0; i <= N; ++i) {
      const tSec = lead.launchDelay + (i / N) * lead.dur;
      const sample = sampleSamPath(lead.samPath, tSec);
      alts.push(Math.max(0, sample.pos.y));
      spds.push(mag(sample.vel));
    }
  } else {
    const target = getTarget();
    const dt = lead.dur / N;
    let prev = start;
    for (let i = 0; i <= N; ++i) {
      const p = position(state.type, start, target, i / N, lead.dur, lead.variation);
      alts.push(Math.max(0, p.y));
      spds.push(i === 0 ? 0 : mag(sub(p, prev)) / Math.max(1e-4, dt));
      prev = p;
    }
  }
  state.chartAltData = alts;
  state.chartSpdData = spds;
  document.getElementById('chart-alt-max').textContent = `${Math.round(Math.max(...alts))} m`;
  document.getElementById('chart-spd-max').textContent = `${Math.round(Math.max(...spds))} m/s`;
}

function drawSparkline(canvasId, values, color, progress) {
  if (!values.length) return;
  const canvas = document.getElementById(canvasId);
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const maxV = Math.max(1e-3, ...values);
  const padY = 6;
  const plotH = h - padY * 2;

  ctx.beginPath();
  values.forEach((v, idx) => {
    const x = (idx / (values.length - 1)) * w;
    const y = h - padY - (v / maxV) * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });

  ctx.save();
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  const fIdx = Math.min(values.length - 1, Math.max(0, progress * (values.length - 1)));
  const i0 = Math.floor(fIdx);
  const px = progress * w;
  const py = h - padY - (values[i0] / maxV) * plotH;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(px, py, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawCharts(progress) {
  drawSparkline('chart-alt', state.chartAltData, '#f2f2f2', progress);
  drawSparkline('chart-spd', state.chartSpdData, '#a3a3a3', progress);
}

function formatPhaseLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Cruise';
  return s.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

// --- UI Binding ---
const pickerBtn = document.getElementById('type-picker-btn');
const pickerDot = document.getElementById('type-picker-dot');
const pickerName = document.getElementById('type-picker-name');
const typePortalMenu = document.getElementById('type-portal-menu');
const linksMenuBtn = document.getElementById('links-menu-btn');
const linksPortalMenu = document.getElementById('links-portal-menu');

const inspectorEl = document.getElementById('inspector');
const btnParams = document.getElementById('btn-params');
const btnMobileAim = document.getElementById('btn-mobile-aim');
const btnCollapse = document.getElementById('btn-collapse');
const btnPause = document.getElementById('btn-pause');
const mobileLiveHud = document.getElementById('mobile-live-hud');
const mobHudPhase = document.getElementById('mob-hud-phase');
const mobHudMetrics = document.getElementById('mob-hud-metrics');
const mobHudTime = document.getElementById('mob-hud-time');
const mobHudAlt = document.getElementById('mob-hud-alt');
const mobHudSpd = document.getElementById('mob-hud-spd');
const isMobileViewport = () => window.matchMedia('(max-width: 900px)').matches;

let lastMobMetrics = { time: '0.0s', alt: '0 m', spd: '0 m/s' };

function syncPauseButton() {
  if (!btnPause) return;
  btnPause.dataset.paused = state.paused ? 'true' : 'false';
  btnPause.setAttribute('aria-label', state.paused ? 'Resume simulation' : 'Pause simulation');
}

function setInspectorOpen(open) {
  inspectorEl.classList.toggle('is-open', open);
  document.body.classList.toggle('mobile-sheet-open', open && isMobileViewport());
  btnParams.classList.toggle('active', open);
  btnParams.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function setMobileParamsOpen(open) {
  setInspectorOpen(open);
}

function syncCollapseLabel() {
  document.body.classList.toggle('mobile-sheet-open', inspectorEl.classList.contains('is-open') && isMobileViewport());
}

function renderMobileMetrics() {
  if (!mobHudMetrics) return;
  if (state.manualAim) {
    mobHudTime.textContent = 'Tap sea to fire';
    mobHudAlt.textContent = '';
    mobHudSpd.textContent = '';
  } else {
    mobHudTime.textContent = lastMobMetrics.time;
    mobHudAlt.textContent = lastMobMetrics.alt;
    mobHudSpd.textContent = lastMobMetrics.spd;
  }
}

function positionTypeMenu() {
  const rect = pickerBtn.getBoundingClientRect();
  const pad = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const menuW = Math.min(344, vw - pad * 2);
  typePortalMenu.style.width = `${menuW}px`;
  const left = Math.max(pad, Math.min(rect.left, vw - menuW - pad));
  const top = Math.round(rect.bottom + 8);
  typePortalMenu.style.left = `${Math.round(left)}px`;
  typePortalMenu.style.top = `${top}px`;
  typePortalMenu.style.maxHeight = `${Math.max(160, vh - top - pad)}px`;
}

function closeTypeMenu() {
  typePortalMenu.hidden = true;
  pickerBtn.setAttribute('aria-expanded', 'false');
}

function positionLinksMenu() {
  if (!linksMenuBtn || !linksPortalMenu) return;
  const rect = linksMenuBtn.getBoundingClientRect();
  const pad = 12;
  const vw = window.innerWidth;
  const menuW = Math.min(214, vw - pad * 2);
  linksPortalMenu.style.width = `${menuW}px`;
  const left = Math.max(pad, Math.min(rect.right - menuW, vw - menuW - pad));
  const top = Math.round(rect.bottom + 8);
  linksPortalMenu.style.left = `${Math.round(left)}px`;
  linksPortalMenu.style.top = `${top}px`;
}

function closeLinksMenu() {
  if (!linksPortalMenu || !linksMenuBtn) return;
  linksPortalMenu.hidden = true;
  linksMenuBtn.setAttribute('aria-expanded', 'false');
}

function renderTypeButtons() {
  const current = TYPE_META.find((m) => m.id === state.type);
  pickerDot.style.background = current.color;
  pickerName.textContent = current.name;

  typePortalMenu.innerHTML = '';
  const groups = [
    { label: 'Strike Missiles', items: TYPE_META.filter((m) => !isAirDefense(m.id)) },
    { label: 'Air Defense', items: TYPE_META.filter((m) => isAirDefense(m.id)) },
  ];
  groups.forEach((g) => {
    const grp = document.createElement('div');
    grp.className = 'portal-menu-group';
    const lbl = document.createElement('div');
    lbl.className = 'portal-menu-label';
    lbl.textContent = g.label;
    grp.appendChild(lbl);
    g.items.forEach((m) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.dataset.type = String(m.id);
      btn.ariaSelected = m.id === state.type ? 'true' : 'false';
      btn.className = `portal-menu-item${m.id === state.type ? ' active' : ''}`;
      btn.innerHTML = `<span class="portal-item-main"><span class="dot" style="background:${m.color}"></span>${m.name}</span><span class="portal-item-role">${m.role}</span>`;
      btn.onclick = () => {
        state.type = m.id;
        closeTypeMenu();
        renderTypeButtons();
        rebuildScenario(true);
      };
      grp.appendChild(btn);
    });
    typePortalMenu.appendChild(grp);
  });
}

pickerBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = typePortalMenu.hidden;
  if (willOpen) {
    closeLinksMenu();
    setMobileParamsOpen(false);
    positionTypeMenu();
    typePortalMenu.hidden = false;
    pickerBtn.setAttribute('aria-expanded', 'true');
  } else {
    closeTypeMenu();
  }
});
if (linksMenuBtn && linksPortalMenu) {
  linksMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = linksPortalMenu.hidden;
    if (willOpen) {
      closeTypeMenu();
      setMobileParamsOpen(false);
      positionLinksMenu();
      linksPortalMenu.hidden = false;
      linksMenuBtn.setAttribute('aria-expanded', 'true');
    } else {
      closeLinksMenu();
    }
  });
  linksPortalMenu.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      window.setTimeout(closeLinksMenu, 0);
    });
  });
}
document.addEventListener('pointerdown', (e) => {
  if (!typePortalMenu.hidden && !typePortalMenu.contains(e.target) && !pickerBtn.contains(e.target)) {
    closeTypeMenu();
  }
  if (linksPortalMenu && !linksPortalMenu.hidden && !linksPortalMenu.contains(e.target) && !linksMenuBtn.contains(e.target)) {
    closeLinksMenu();
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!typePortalMenu.hidden) closeTypeMenu();
    if (linksPortalMenu && !linksPortalMenu.hidden) closeLinksMenu();
  }
});
window.addEventListener('resize', () => {
  if (linksPortalMenu && !linksPortalMenu.hidden) positionLinksMenu();
});
window.addEventListener('resize', () => {
  if (!typePortalMenu.hidden) positionTypeMenu();
});

function bindSlider(id, valId, key, fmt, rebuild = true) {
  const el = document.getElementById(id);
  const valEl = document.getElementById(valId);
  el.oninput = () => {
    state[key] = parseFloat(el.value);
    valEl.textContent = fmt(state[key]);
    if (rebuild) rebuildScenario();
  };
}

document.getElementById('ctrl-range').oninput = (e) => {
  state.range = parseFloat(e.target.value);
  state.targetX = 0;
  state.targetZ = state.range;
  document.getElementById('val-range').textContent = `${Math.round(state.range)} m`;
  rebuildScenario(true);
};
bindSlider('ctrl-targetY', 'val-targetY', 'targetY', (v) => `${Math.round(v)} m`);
bindSlider('ctrl-speed', 'val-speed', 'configuredSpeed', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-accel', 'val-accel', 'configuredAcceleration', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-arc', 'val-arc', 'arcScale', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-pattern', 'val-pattern', 'arcPattern', (v) => `${Math.round(v)}`);
bindSlider('ctrl-salvo', 'val-salvo', 'salvoCount', (v) => `${Math.round(v)}`);
bindSlider('ctrl-disp', 'val-disp', 'dispersion', (v) => `${Math.round(v)} m`);
bindSlider('ctrl-miss', 'val-miss', 'missChance', (v) => `${Math.round(v)}%`);

const setTimeScale = (v) => {
  state.timeScale = v;
  const label = `${v.toFixed(1)}×`;
  document.getElementById('ctrl-quick-speed').value = v;
  document.getElementById('val-quick-speed').textContent = label;
  const mobCtrl = document.getElementById('ctrl-mobile-speed');
  const mobVal = document.getElementById('val-mobile-speed');
  if (mobCtrl) mobCtrl.value = v;
  if (mobVal) mobVal.textContent = label;
};
document.getElementById('ctrl-quick-speed').oninput = (e) => setTimeScale(parseFloat(e.target.value));
document.getElementById('ctrl-mobile-speed').oninput = (e) => setTimeScale(parseFloat(e.target.value));

bindSlider('ctrl-tier', 'val-tier', 'nuclearTier', (v) => `${Math.round(v)}×`);

document.querySelectorAll('.wh-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.wh-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.warhead = parseInt(btn.dataset.wh, 10);
    rebuildScenario();
  };
});

btnParams.onclick = (e) => {
  e.stopPropagation();
  closeTypeMenu();
  setInspectorOpen(!inspectorEl.classList.contains('is-open'));
};

btnCollapse.onclick = () => {
  setInspectorOpen(false);
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && inspectorEl.classList.contains('is-open')) setInspectorOpen(false);
});
syncCollapseLabel();

document.getElementById('btn-reset').onclick = () => {
  state.range = 3500;
  state.targetX = 0;
  state.targetZ = 3500;
  state.targetY = 0;
  state.configuredSpeed = 1.0;
  state.configuredAcceleration = 1.0;
  state.arcScale = 1.0;
  state.arcPattern = 0;
  state.salvoCount = 3;
  state.dispersion = 40;
  state.missChance = 0;
  state.salvoSeed = 1;
  setTimeScale(1.0);
  document.getElementById('ctrl-range').value = 3500; document.getElementById('val-range').textContent = '3500 m';
  document.getElementById('ctrl-targetY').value = 0; document.getElementById('val-targetY').textContent = '0 m';
  document.getElementById('ctrl-speed').value = 1; document.getElementById('val-speed').textContent = '1.00×';
  document.getElementById('ctrl-accel').value = 1; document.getElementById('val-accel').textContent = '1.00×';
  document.getElementById('ctrl-arc').value = 1; document.getElementById('val-arc').textContent = '1.00×';
  document.getElementById('ctrl-pattern').value = 0; document.getElementById('val-pattern').textContent = '0';
  document.getElementById('ctrl-salvo').value = 3; document.getElementById('val-salvo').textContent = '3';
  document.getElementById('ctrl-disp').value = 40; document.getElementById('val-disp').textContent = '40 m';
  document.getElementById('ctrl-miss').value = 0; document.getElementById('val-miss').textContent = '0%';
  rebuildScenario(true);
};

document.getElementById('ctrl-islands').onchange = (e) => {
  state.showIslands = e.target.checked;
  oceanUniforms.uShowIslands.value = state.showIslands ? 1.0 : 0.0;
  rebuildScenario(false);
};

document.getElementById('ctrl-wireframe').onchange = (e) => {
  state.wireframe = e.target.checked;
  rebuildScenario(false);
};
document.getElementById('ctrl-autorotate').onchange = (e) => {
  state.autoRotate = e.target.checked;
};

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.camMode = btn.dataset.cam;
    followNeedsSnap = true;
    applyCameraMode(true);
    if (!isMobileViewport()) {
      setInspectorOpen(state.camMode === 'inspect');
    }
  };
});

document.getElementById('btn-replay').onclick = () => {
  state.salvoSeed = (state.salvoSeed + 1) >>> 0;
  state.paused = false;
  followNeedsSnap = true;
  syncPauseButton();
  rebuildScenario(false);
};

btnPause.onclick = () => {
  state.paused = !state.paused;
  syncPauseButton();
};

// --- Manual Aim & Fire Overlay ---
const raycaster = new THREE.Raycaster();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const pointerNDC = new THREE.Vector2();
const hitVec = new THREE.Vector3();

function updateManualAimBtn() {
  const btn = document.getElementById('btn-manual');
  const lbl = document.getElementById('fire-label');
  const readout = document.getElementById('aim-readout');
  btn.classList.toggle('active', state.manualAim);
  btnMobileAim.classList.toggle('active', state.manualAim);
  container.classList.toggle('aiming', state.manualAim);
  lbl.textContent = state.manualAim ? 'Aim: On' : 'Aim: Off';
  renderMobileMetrics();
  if (!state.manualAim) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
    readout.textContent = 'Shift + Click sea';
  } else {
    readout.textContent = 'Click sea or cliff';
  }
}

document.getElementById('btn-manual').onclick = () => {
  state.manualAim = !state.manualAim;
  updateManualAimBtn();
};
btnMobileAim.onclick = () => {
  state.manualAim = !state.manualAim;
  setMobileParamsOpen(false);
  updateManualAimBtn();
};

function raycastAimPoint(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  if (state.showIslands && islandMeshes.length) {
    const cliffHits = raycaster.intersectObjects(islandMeshes, false);
    if (cliffHits.length) {
      const p = cliffHits[0].point;
      const r = Math.hypot(p.x, p.z);
      let normal = { x: 0, y: 1, z: 0 };
      if (cliffHits[0].face) {
        const wn = cliffHits[0].face.normal.clone().transformDirection(cliffHits[0].object.matrixWorld).normalize();
        normal = { x: wn.x, y: wn.y, z: wn.z };
      }
      if (r >= 250 && r <= 12000) return { x: p.x, y: Math.max(0, p.y), z: p.z, range: r, normal, onCliff: true };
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
    return;
  }
  const pt = raycastAimPoint(e.clientX, e.clientY);
  if (!pt) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
    return;
  }
  const n = pt.normal || { x: 0, y: 1, z: 0 };
  aimReticle.position.set(pt.x + n.x * 0.9, Math.max(0.8, pt.y) + n.y * 0.9, pt.z + n.z * 0.9);
  alignObjectToNormal(aimReticle, n);
  aimReticle.visible = true;
  const bearing = ((Math.atan2(pt.x, pt.z) * 180) / Math.PI + 360) % 360;
  document.getElementById('aim-readout').textContent = `Target: ${Math.round(pt.range)} m Bearing ${Math.round(bearing)}° Click to Fire`;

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
    document.getElementById('ctrl-targetY').value = state.targetY;
    document.getElementById('val-targetY').textContent = `${state.targetY} m`;
  }
  state.range = Math.min(10000, Math.max(250, pt.range));
  document.getElementById('ctrl-range').value = Math.round(state.range);
  document.getElementById('val-range').textContent = `${Math.round(state.range)} m`;
  state.paused = false;
  syncPauseButton();
  rebuildScenario(false);
});

const downloadObj = () => {
  const meta = TYPE_META.find((m) => m.id === state.type);
  const obj = state.type === Type.Patriot ? exportPatriotOBJ(meta.name) : exportOBJ(state.type, meta.name);
  const blob = new Blob([obj], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${meta.name.toLowerCase()}.obj`;
  a.click();
};
document.getElementById('btn-obj').onclick = downloadObj;
document.getElementById('btn-mobile-obj').onclick = downloadObj;

function buildApogeeCppSnippet() {
  const meta = TYPE_META.find((m) => m.id === state.type);
  return `#include <apogee/apogee.hpp>

apogee::FlightVariation var{};
var.configuredSpeed = ${state.configuredSpeed.toFixed(2)}f;
var.configuredAcceleration = ${state.configuredAcceleration.toFixed(2)}f;
var.arcScale = ${state.arcScale.toFixed(2)}f;
var.arcPattern = ${state.arcPattern}u;

const float dur = apogee::duration(
    apogee::Type::${meta.name}, start, target, var);
const apogee::Vec3 pos = apogee::position(
    apogee::Type::${meta.name}, start, target, /*t=*/0.5f, dur, var);`;
}

async function copyApogeeText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

function showApogeeToast(msg) {
  const toast = document.getElementById('copy-toast');
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(showApogeeToast._timer);
  showApogeeToast._timer = setTimeout(() => { toast.hidden = true; }, 2000);
}

const cppBackdrop = document.getElementById('cpp-modal-backdrop');
const cppTitle = document.getElementById('cpp-modal-title');
const cppCode = document.getElementById('cpp-modal-code');

document.getElementById('btn-cpp').onclick = () => {
  closeTypeMenu();
  setMobileParamsOpen(false);
  const meta = TYPE_META.find((m) => m.id === state.type);
  cppTitle.textContent = `C++20 FlightVariation ${meta.name}`;
  cppCode.textContent = buildApogeeCppSnippet();
  cppBackdrop.hidden = false;
};
document.getElementById('btn-cpp-close').onclick = () => { cppBackdrop.hidden = true; };
cppBackdrop.addEventListener('click', (e) => {
  if (e.target === cppBackdrop) cppBackdrop.hidden = true;
});
document.getElementById('btn-cpp-copy').onclick = async () => {
  const ok = await copyApogeeText(cppCode.textContent || '');
  showApogeeToast(ok ? 'Copied C++20 snippet' : 'Select code to copy');
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !cppBackdrop.hidden) cppBackdrop.hidden = true;
});

window.addEventListener('resize', () => {
  if (!isMobileViewport()) setMobileParamsOpen(false);
  syncCollapseLabel();
  if (!typePortalMenu.hidden) positionTypeMenu();
  const w = container.clientWidth, h = container.clientHeight;
  if (w > 0 && h > 0) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  }
});

// --- Animation Loop ---
let lastTime = performance.now();
let simWallTime = 0;
const upVec = new THREE.Vector3(0, 1, 0);
let followNeedsSnap = true;

function updateFollowCamera(pos, fwd, missileScale, rawDt, fallbackDir) {
  const len = Math.max(12, (noseTip(state.type) - tailTip(state.type)) * missileScale);
  let hx = fwd.x, hz = fwd.z;
  const hLen = Math.hypot(hx, hz);
  if (hLen > 0.15) {
    hx /= hLen; hz /= hLen;
  } else if (fallbackDir) {
    hx = fallbackDir.x; hz = fallbackDir.z;
  } else {
    hx = 0; hz = 1;
  }
  const rightX = -hz, rightZ = hx;
  const backDist = len * 2.45;
  const sideDist = len * 0.92;
  const upDist = len * 0.56;

  const targetVec = new THREE.Vector3(pos.x + fwd.x * len * 0.35, pos.y + fwd.y * len * 0.35, pos.z + fwd.z * len * 0.35);
  const desiredPos = new THREE.Vector3(
    pos.x - fwd.x * backDist + rightX * sideDist,
    Math.max(8, pos.y - fwd.y * backDist * 0.5 + upDist),
    pos.z - fwd.z * backDist + rightZ * sideDist
  );

  if (followNeedsSnap) {
    controls.target.copy(targetVec);
    camera.position.copy(desiredPos);
    followNeedsSnap = false;
  } else {
    const tAlpha = 1 - Math.exp(-22 * rawDt);
    const pAlpha = 1 - Math.exp(-12 * rawDt);
    controls.target.lerp(targetVec, tAlpha);
    camera.position.lerp(desiredPos, pAlpha);
  }
}

function updatePlumeVisual(flame, t, visible, intensity = 1.0) {
  flame.visible = visible;
  if (!visible) return;
  const flicker = 0.88 + 0.12 * Math.sin(t * 47.0) * Math.cos(t * 23.0);
  flame.userData.uTime.value = t;
  flame.userData.uIntensity.value = intensity * flicker;
  const s = flame.userData.baseThroatScale * (0.9 + 0.2 * flicker) * Math.max(0.45, intensity);
  flame.userData.throat.scale.setScalar(s);
}

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  simWallTime += rawDt;

  skyUniforms.uTime.value = simWallTime;
  oceanUniforms.uTime.value = simWallTime;

  // Reset dynamic ocean plume lights each frame
  for (let i = 0; i < MAX_PLUME_LIGHTS; ++i) {
    plumeLightColors[i].set(0, 0, 0);
  }
  let pLightIdx = 0;

  if (camGoalPos && camGoalTarget) {
    camera.position.lerp(camGoalPos, 0.08);
    controls.target.lerp(camGoalTarget, 0.08);
    if (camera.position.distanceTo(camGoalPos) < 1.5 && controls.target.distanceTo(camGoalTarget) < 1.5) {
      camGoalPos = null;
      camGoalTarget = null;
    }
  }

  // Subtle breathing pulse on target reticle
  const pulse = 1.0 + 0.08 * Math.sin(simWallTime * 4.2);
  targetRingOuter.scale.setScalar(pulse);
  targetRingInner.scale.setScalar(0.9 + 0.14 * Math.sin(simWallTime * 6.0 + 1.0));

  if (state.camMode === 'inspect') {
    if (state.autoRotate) inspectGroup.rotation.y += rawDt * 0.48;
    controls.update();
    composer.render();
    return;
  }

  if (!state.paused) {
    updateExplosions(rawDt * state.timeScale);
    updateWaterSplashes(rawDt * state.timeScale);
    state.elapsed += rawDt * state.timeScale;
    if (state.elapsed > state.flightDuration + 1.65) {
      state.elapsed = 0;
      followNeedsSnap = true;
      state.missiles.forEach((m) => {
        m.trailPts = [];
        m.exploded = false;
        if (m.trailRibbon) m.trailRibbon.geometry.setDrawRange(0, 0);
        if (m.threatTrailRibbon) m.threatTrailRibbon.geometry.setDrawRange(0, 0);
        if (m.threatTrailPts) m.threatTrailPts = [];
        if (m.submunitions) m.submunitions.forEach((s) => { s.exploded = false; s.mesh.visible = false; });
      });
    }
  }

  const start = getStart();
  const target = getTarget();

  state.missiles.forEach((m, idx) => {
    const ribbonW = Math.max(2.6, m.mesh.scale.x * bodyRadius(state.type) * 1.45);
    if (m.airDef) {
      const threatStopTime = m.intercepted ? m.samEndTime : m.threatDur;
      const threatAlive = state.elapsed < threatStopTime;
      const samAlive = state.elapsed < m.samEndTime;
      const tThreat = Math.min(1, state.elapsed / Math.max(0.01, m.threatDur));
      const pThreat = position(m.threatType, m.threatStart, start, tThreat, m.threatDur, m.threatVar);
      const pThreatPrev = position(m.threatType, m.threatStart, start, Math.max(0, tThreat - 0.005), m.threatDur, m.threatVar);
      const pThreatNext = position(m.threatType, m.threatStart, start, Math.min(1, tThreat + 0.005), m.threatDur, m.threatVar);
      const tDir = sub(pThreatNext, pThreatPrev);
      const tLen = mag(tDir);
      const tFwd = tLen > 1e-4 ? new THREE.Vector3(tDir.x / tLen, tDir.y / tLen, tDir.z / tLen) : new THREE.Vector3(0, 0, -1);
      m.threatMesh.position.set(pThreat.x, pThreat.y, pThreat.z);
      m.threatMesh.up.copy(upVec);
      m.threatMesh.lookAt(pThreat.x + tFwd.x, pThreat.y + tFwd.y, pThreat.z + tFwd.z);
      m.threatMesh.visible = threatAlive;
      const tSpd = mag(sub(pThreatNext, pThreatPrev)) / Math.max(1e-4, 0.01 * m.threatDur);
      updatePlumeVisual(m.threatFlame, simWallTime + idx * 1.7, threatAlive, 1.0);
      updateMachVaporCone(m.threatMachCone, threatAlive ? tSpd : 0, pThreat.y, simWallTime);

      const samElapsed = Math.max(0, state.elapsed - m.launchDelay);
      const samLaunched = state.elapsed >= m.launchDelay && samAlive;
      const tSam = Math.min(1, samElapsed / Math.max(0.01, m.dur));
      const samSample = sampleSamPath(m.samPath, state.elapsed);
      const pSam = samSample.pos;
      const sLen = mag(samSample.vel);
      const sFwd = sLen > 1e-4
        ? new THREE.Vector3(samSample.vel.x / sLen, samSample.vel.y / sLen, samSample.vel.z / sLen)
        : new THREE.Vector3(0, 1, 0);
      m.mesh.position.set(pSam.x, pSam.y, pSam.z);
      m.mesh.up.copy(upVec);
      m.mesh.lookAt(pSam.x + sFwd.x, pSam.y + sFwd.y, pSam.z + sFwd.z);
      m.mesh.visible = samLaunched;
      const motorBurning = samLaunched && samSample.motorOn !== false;
      updatePlumeVisual(m.flame, simWallTime + idx * 0.9, motorBurning, 1.15);
      updateMachVaporCone(m.machCone, samLaunched ? sLen : 0, pSam.y, simWallTime + 0.5);
      if (m.divertJet) {
        const showDivert = samLaunched && samSample.diverting && mag(samSample.divertExhaust) > 0.01;
        m.divertJet.visible = showDivert;
        if (showDivert) {
          const exDir = new THREE.Vector3(samSample.divertExhaust.x, samSample.divertExhaust.y, samSample.divertExhaust.z).normalize();
          m.divertJet.position.set(pSam.x - sFwd.x * m.mesh.scale.x * 1.1, pSam.y - sFwd.y * m.mesh.scale.x * 1.1, pSam.z - sFwd.z * m.mesh.scale.x * 1.1);
          m.divertJet.quaternion.setFromUnitVectors(upVec, exDir);
          m.divertJet.scale.setScalar(m.mesh.scale.x * 0.9);
          m.divertJet.userData.uIntensity.value = 0.85 + 0.25 * Math.sin(simWallTime * 80.0);
        }
      }
      if (m.mesh.userData && m.mesh.userData.uHeat) {
        m.mesh.userData.uHeat.value = Math.min(1.0, 0.16 + (sLen / 1800) * 0.72);
      }
      if (m.plumeLight) {
        const fl = 0.85 + 0.3 * Math.sin(simWallTime * 52.0);
        m.plumeLight.intensity = samLaunched ? 280 * fl : 0;
      }

      if (samLaunched && pLightIdx < MAX_PLUME_LIGHTS) {
        plumeLightPositions[pLightIdx].set(pSam.x, pSam.y, pSam.z);
        plumeLightColors[pLightIdx].set(2.4, 1.25, 0.45);
        pLightIdx++;
      }

      m.trailRibbon.userData.uTime.value = simWallTime;
      m.threatTrailRibbon.userData.uTime.value = simWallTime;
      if (!state.paused) {
        if (threatAlive) {
          pushTrailPoint(m.threatTrailPts, m.threatTrailRibbon, pThreat, state.elapsed, 1.45, 950, ribbonW);
        }
        if (samLaunched) {
          pushTrailPoint(m.trailPts, m.trailRibbon, pSam, state.elapsed, 1.45, 900, ribbonW * 0.92);
        }
      }

      if (!samAlive && !m.exploded) {
        m.exploded = true;
        spawnExplosion(m.samEndPt, { x: 0, y: 1, z: 0 }, 'airburst');
      }

      if (idx === 0) {
        const spd = samLaunched ? sLen : 0;
        const phase = formatPhaseLabel(!samAlive ? (m.intercepted ? 'INTERCEPTED' : (threatAlive ? 'MISSED' : 'DECK HIT')) : samLaunched ? 'INTERCEPTING' : 'TRACKING');
        document.getElementById('hud-phase').textContent = phase;
        document.getElementById('hud-time').textContent = `${Math.min(state.elapsed, threatStopTime).toFixed(2)} / ${threatStopTime.toFixed(2)} s`;
        document.getElementById('hud-alt').textContent = `${Math.max(0, pSam.y).toFixed(1)} m`;
        document.getElementById('hud-speed').textContent = `${Math.round(spd)} m/s`;
        mobHudPhase.textContent = phase;
        lastMobMetrics = {
          time: `${Math.min(state.elapsed, threatStopTime).toFixed(1)}s`,
          alt: `${Math.round(Math.max(0, pSam.y))} m`,
          spd: `${Math.round(spd)} m/s`,
        };
        renderMobileMetrics();
        drawCharts(tSam);

        if (state.camMode === 'follow' && samLaunched) {
          updateFollowCamera(pSam, sFwd, m.mesh.scale.x, rawDt, { x: 0, z: 1 });
        }
      }
      return;
    }

    const mTarget = m.missileTarget || target;
    const effDur = m.effectiveDur || m.dur;
    const t = Math.min(effDur / Math.max(0.01, m.dur), state.elapsed / Math.max(0.01, m.dur));
    const p = position(state.type, start, mTarget, t, m.dur, m.variation);
    const tNext = Math.min(1, t + 0.005);
    const pNext = position(state.type, start, mTarget, tNext, m.dur, m.variation);
    const tPrev = Math.max(0, t - 0.005);
    const pPrev = position(state.type, start, mTarget, tPrev, m.dur, m.variation);
    const dtSample = Math.max(1e-4, (tNext - tPrev) * m.dur);
    const spd = mag(sub(pNext, pPrev)) / dtSample;

    m.mesh.position.set(p.x, p.y, p.z);

    let forward;
    const kalibrLaunchDurAxis = state.type === Type.Kalibr ? kalibrLaunchDuration(m.variation) : 0;
    if (state.type === Type.Kalibr && state.elapsed < kalibrLaunchDurAxis + 0.45) {
      const axis = kalibrLaunchAxis(start, mTarget, Math.min(state.elapsed, kalibrLaunchDurAxis), m.variation);
      const launchVec = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
      if (state.elapsed < kalibrLaunchDurAxis) {
        forward = launchVec;
      } else {
        const dir = sub(pNext, pPrev);
        const len = mag(dir);
        const velVec = len > 1e-4 ? new THREE.Vector3(dir.x / len, dir.y / len, dir.z / len) : launchVec;
        const bu = Math.min(1, Math.max(0, (state.elapsed - kalibrLaunchDurAxis) / 0.45));
        const bs = bu * bu * (3 - 2 * bu);
        forward = launchVec.lerp(velVec, bs).normalize();
      }
    } else {
      const dir = sub(pNext, pPrev);
      const len = mag(dir);
      forward = len > 1e-4 ? new THREE.Vector3(dir.x / len, dir.y / len, dir.z / len) : new THREE.Vector3(0, 0, 1);
    }

    m.mesh.up.copy(upVec);
    m.mesh.lookAt(p.x + forward.x, p.y + forward.y, p.z + forward.z);

    const active = state.elapsed < effDur;
    const isKalibr = state.type === Type.Kalibr;
    const kalibrLaunchDur = isKalibr ? kalibrLaunchDuration(m.variation) : 0;
    const kalibrEjectDur = isKalibr ? kalibrEjectionDuration(m.variation) : 0;
    const kalibrPivotStartT = isKalibr ? kalibrPivotStart(m.variation) : 0;
    // STRICT cold launch: ZERO main orange flame during Kalibr ejection, coast, or pivot!
    const plumeOn = active && (!isKalibr || state.elapsed >= kalibrLaunchDur);
    const ignitionRamp = isKalibr ? Math.min(1.0, Math.max(0.0, (state.elapsed - kalibrLaunchDur) / 0.14)) : 1.0;
    m.mesh.visible = active;
    updatePlumeVisual(m.flame, simWallTime + idx * 1.13, plumeOn, (1.0 + Math.min(0.45, spd / 2400)) * ignitionRamp);
    updateMachVaporCone(m.machCone, active ? spd : 0, p.y, simWallTime + idx * 0.7);

    // Kalibr white gas-generator ejection steam (ONLY during vertical cold eject, zero orange!)
    if (m.coldSteam) {
      const steamOn = active && isKalibr && state.elapsed <= kalibrEjectDur + 0.16;
      m.coldSteam.visible = steamOn;
      if (steamOn) {
        const sEnv = state.elapsed < kalibrEjectDur ? 1.0 : Math.max(0.0, 1.0 - (state.elapsed - kalibrEjectDur) / 0.16);
        m.coldSteam.userData.uTime.value = simWallTime + idx * 0.7;
        m.coldSteam.userData.uIntensity.value = sEnv;
      }
    }

    // Kalibr side noseover divert gas puffs (exact kalibrLaunchJetActive + braking nose/aft placement)
    if (m.kalibrDivertJet) {
      const inPivot = active && isKalibr && state.elapsed >= kalibrPivotStartT && state.elapsed < kalibrLaunchDur;
      const jetActive = inPivot && kalibrLaunchJetActive(state.elapsed, m.variation);
      m.kalibrDivertJet.visible = jetActive;
      if (jetActive) {
        const toTgt = new THREE.Vector3(mTarget.x - p.x, mTarget.y - p.y, mTarget.z - p.z);
        const exhaust = toTgt.clone().addScaledVector(forward, -toTgt.dot(forward));
        if (exhaust.lengthSq() > 1e-4) {
          exhaust.normalize().multiplyScalar(-1.0);
          const braking = kalibrLaunchJetBraking(state.elapsed, m.variation);
          const jetOffset = (braking ? 2.2 : -2.2) * m.mesh.scale.x;
          m.kalibrDivertJet.position.set(
            p.x + forward.x * jetOffset,
            p.y + forward.y * jetOffset,
            p.z + forward.z * jetOffset
          );
          m.kalibrDivertJet.quaternion.setFromUnitVectors(upVec, exhaust);
          m.kalibrDivertJet.scale.setScalar(m.mesh.scale.x * 0.85);
          m.kalibrDivertJet.userData.uTime.value = simWallTime + idx * 1.3;
          m.kalibrDivertJet.userData.uIntensity.value = 0.92;
        } else {
          m.kalibrDivertJet.visible = false;
        }
      }
    }

    if (m.mesh.userData && m.mesh.userData.uHeat) {
      let machHeat = Math.min(1.0, Math.max(0.10, (spd - 220) / 1600));
      if (state.type === Type.Oreshnik && t > 0.52 && forward.y < -0.10) {
        machHeat = Math.min(1.0, Math.max(machHeat, 0.45 + 0.55 * Math.min(1.0, (t - 0.52) / 0.32)));
      }
      if (isKalibr && !plumeOn) machHeat = 0.0;
      m.mesh.userData.uHeat.value = machHeat;
    }
    if (m.plumeLight) {
      const fl = 0.85 + 0.3 * Math.sin(simWallTime * 58.0 + idx);
      m.plumeLight.intensity = plumeOn ? 320 * fl * ignitionRamp : 0;
    }
    if (plumeOn && pLightIdx < MAX_PLUME_LIGHTS) {
      const fl = 0.82 + 0.34 * Math.sin(simWallTime * 49.0 + idx * 2.1);
      plumeLightPositions[pLightIdx].set(p.x - forward.x * 16, p.y - forward.y * 16, p.z - forward.z * 16);
      plumeLightColors[pLightIdx].set(2.8 * fl * ignitionRamp, 1.35 * fl * ignitionRamp, 0.42 * fl * ignitionRamp);
      pLightIdx++;
    }

    m.trailRibbon.userData.uTime.value = simWallTime;
    m.trailRibbon.userData.uHotMix.value = isKalibr ? ignitionRamp : 1.0;
    if (active && !state.paused) {
      const emitTrail = !isKalibr || state.elapsed <= kalibrEjectDur || state.elapsed >= kalibrLaunchDur;
      if (emitTrail) {
        const tailOff = tailTip(state.type) * m.mesh.scale.x;
        const tailPt = { x: p.x + forward.x * tailOff, y: p.y + forward.y * tailOff, z: p.z + forward.z * tailOff };
        pushTrailPoint(m.trailPts, m.trailRibbon, tailPt, state.elapsed, 1.85, 1350, ribbonW);
      }
    }

    if (!active && !m.exploded) {
      m.exploded = true;
      const impPt = m.impactPoint || mTarget;
      const impNrm = m.impactNormal || { x: 0, y: 1, z: 0 };
      spawnExplosion(impPt, impNrm, state.warhead, state.nuclearTier);
      if (state.warhead !== WarheadKind.Nuclear && impPt.y <= 1.5 && impNrm.y > 0.9) {
        spawnWaterSplash(impPt, { x: forward.x, y: forward.y, z: forward.z }, state.type === Type.Oreshnik ? 3.2 : (state.type === Type.Shtorm ? 2.4 : 1.7));
      }
    }

    if (m.submunitions && m.submunitions.length) {
      m.submunitions.forEach((subm) => {
        const subAge = state.elapsed - subm.splitSec;
        if (subAge <= 0) {
          subm.mesh.visible = false;
          subm.exploded = false;
          return;
        }
        const tr = dragTravelTime(clusterAirDrag, subAge);
        const px = subm.pSplit.x + subm.vel.x * tr;
        const py = subm.pSplit.y + subm.vel.y * tr - 9.81 * (subAge - tr) / clusterAirDrag;
        const pz = subm.pSplit.z + subm.vel.z * tr;
        if (py <= mTarget.y && !subm.exploded) {
          subm.exploded = true;
          spawnExplosion({ x: px, y: mTarget.y, z: pz }, { x: 0, y: 1, z: 0 }, WarheadKind.Conventional, 1, 0.55);
        }
        subm.mesh.visible = py > mTarget.y;
        subm.mesh.position.set(px, Math.max(mTarget.y, py), pz);
      });
    }

    if (idx === 0) {
      const hitPt = m.impactPoint || mTarget;
      const phase = formatPhaseLabel(!active ? (m.hitTerrain ? 'TERRAIN HIT' : 'IMPACT') : getPhaseLabel(state.type, state.elapsed, m.dur, m.variation));
      document.getElementById('hud-phase').textContent = phase;
      document.getElementById('hud-time').textContent = `${Math.min(state.elapsed, effDur).toFixed(2)} / ${effDur.toFixed(2)} s`;
      document.getElementById('hud-alt').textContent = `${Math.max(0, p.y).toFixed(1)} m`;
      document.getElementById('hud-speed').textContent = `${Math.round(spd)} m/s`;
      mobHudPhase.textContent = phase;
      lastMobMetrics = {
        time: `${Math.min(state.elapsed, effDur).toFixed(1)}s`,
        alt: `${Math.round(Math.max(0, p.y))} m`,
        spd: `${Math.round(spd)} m/s`,
      };
      renderMobileMetrics();
      drawCharts(t);

      if (state.elapsed >= effDur && state.warhead === WarheadKind.Nuclear) {
        const age = state.elapsed - effDur;
        const yld = nuclearYieldForTier(state.nuclearTier);
        const front = nuclearPressureFront(yld, age * 2.5);
        nuclearWaveRing.visible = age < 2.2;
        nuclearWaveRing.position.set(hitPt.x, Math.max(0.6, hitPt.y + 0.6), hitPt.z);
        nuclearWaveRing.scale.setScalar(Math.max(1, front));
        nuclearWaveRing.material.opacity = Math.max(0, 1 - age / 2.2) * 0.72;
      } else {
        nuclearWaveRing.visible = false;
      }

      if (state.camMode === 'follow' && active) {
        const dx = mTarget.x - start.x, dz = mTarget.z - start.z;
        const h = Math.max(1, Math.hypot(dx, dz));
        updateFollowCamera(p, forward, m.mesh.scale.x, rawDt, { x: dx / h, z: dz / h });
      }
    }
  });

  // Feed brightest active detonation flash directly into ocean shader specular reflections!
  for (let i = 0; i < activeExplosions.length && pLightIdx < MAX_PLUME_LIGHTS; ++i) {
    const ex = activeExplosions[i];
    const exFade = Math.exp(-ex.age / Math.max(0.05, ex.life) * 5.2);
    if (exFade > 0.04) {
      plumeLightPositions[pLightIdx].copy(ex.pos);
      if (ex.isFocused) {
        plumeLightColors[pLightIdx].set(3.2 * exFade, 5.2 * exFade, 6.8 * exFade);
      } else {
        plumeLightColors[pLightIdx].set(8.5 * exFade, 5.2 * exFade, 2.2 * exFade);
      }
      pLightIdx++;
    }
  }

  controls.update();
  composer.render();
}

// Lightweight inspection hook for automated screenshot capture (read-only state exposure + time/cam setters)
window.__apogeeDebug = {
  state,
  camera,
  controls,
  scene,
  setType(typeId) {
    state.type = typeId;
    renderTypeButtons();
    rebuildScenario(true);
  },
  setCamMode(mode) {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
    state.camMode = mode;
    followNeedsSnap = true;
    applyCameraMode(true);
  },
  stepTo(targetSec, dt = 0.03) {
    state.paused = false;
    state.elapsed = 0;
    activeExplosions.length = 0;
    activeSplashes.length = 0;
    disposeGroup(explosionsGroup);
    disposeGroup(splashesGroup);
    state.missiles.forEach((m) => {
      m.trailPts = [];
      m.exploded = false;
      if (m.trailRibbon) m.trailRibbon.geometry.setDrawRange(0, 0);
      if (m.threatTrailRibbon) m.threatTrailRibbon.geometry.setDrawRange(0, 0);
      if (m.threatTrailPts) m.threatTrailPts = [];
      if (m.submunitions) m.submunitions.forEach((s) => { s.exploded = false; s.mesh.visible = false; });
    });
    const steps = Math.max(1, Math.ceil(targetSec / dt));
    for (let i = 0; i < steps; ++i) {
      const tStep = Math.min(dt, targetSec - i * dt);
      if (tStep <= 0) break;
      state.elapsed += tStep;
      updateExplosions(tStep);
      updateWaterSplashes(tStep);
      const start = getStart();
      const target = getTarget();
      state.missiles.forEach((m) => {
        const ribbonW = Math.max(2.6, m.mesh.scale.x * bodyRadius(state.type) * 1.45);
        if (m.airDef) {
          const threatAlive = state.elapsed < (m.intercepted ? m.samEndTime : m.threatDur);
          const samAlive = state.elapsed < m.samEndTime;
          if (threatAlive) {
            const pT = position(m.threatType, m.threatStart, start, Math.min(1, state.elapsed / Math.max(0.01, m.threatDur)), m.threatDur, m.threatVar);
            m.threatMesh.position.set(pT.x, pT.y, pT.z);
            pushTrailPoint(m.threatTrailPts, m.threatTrailRibbon, pT, state.elapsed, 1.45, 950, ribbonW);
          }
          if (state.elapsed >= m.launchDelay && samAlive) {
            const samS = sampleSamPath(m.samPath, state.elapsed);
            const pS = samS.pos;
            const vS = samS.vel;
            const vl = Math.max(1e-4, mag(vS));
            const sFwd = new THREE.Vector3(vS.x / vl, vS.y / vl, vS.z / vl);
            m.mesh.position.set(pS.x, pS.y, pS.z);
            m.mesh.up.copy(upVec);
            m.mesh.lookAt(pS.x + sFwd.x, pS.y + sFwd.y, pS.z + sFwd.z);
            m.mesh.visible = true;
            updateMachVaporCone(m.machCone, vl, pS.y, state.elapsed);
            if (m.divertJet) {
              const showDiv = samS.diverting && mag(samS.divertExhaust) > 0.01;
              m.divertJet.visible = showDiv;
              if (showDiv) {
                const exD = new THREE.Vector3(samS.divertExhaust.x, samS.divertExhaust.y, samS.divertExhaust.z).normalize();
                m.divertJet.position.set(pS.x - sFwd.x * m.mesh.scale.x * 1.1, pS.y - sFwd.y * m.mesh.scale.x * 1.1, pS.z - sFwd.z * m.mesh.scale.x * 1.1);
                m.divertJet.quaternion.setFromUnitVectors(upVec, exD);
                m.divertJet.scale.setScalar(m.mesh.scale.x * 0.9);
                m.divertJet.userData.uIntensity.value = 0.95;
              }
            }
            pushTrailPoint(m.trailPts, m.trailRibbon, pS, state.elapsed, 1.45, 900, ribbonW * 0.92);
          }
          if (!samAlive && !m.exploded) {
            m.exploded = true;
            spawnExplosion(m.samEndPt, { x: 0, y: 1, z: 0 }, 'airburst');
          }
        } else {
          const effDur = m.effectiveDur || m.dur;
          const t = Math.min(effDur / Math.max(0.01, m.dur), state.elapsed / Math.max(0.01, m.dur));
          if (state.elapsed < effDur) {
            const p = position(state.type, start, m.missileTarget || target, t, m.dur, m.variation);
            m.mesh.position.set(p.x, p.y, p.z);
            const isKalibr = state.type === Type.Kalibr;
            const emitTrail = !isKalibr || state.elapsed <= kalibrEjectionDuration(m.variation) || state.elapsed >= kalibrLaunchDuration(m.variation);
            if (emitTrail) {
              pushTrailPoint(m.trailPts, m.trailRibbon, p, state.elapsed, 1.85, 1350, ribbonW);
            }
          } else if (!m.exploded) {
            m.exploded = true;
            const impPt = m.impactPoint || target;
            const impNrm = m.impactNormal || { x: 0, y: 1, z: 0 };
            spawnExplosion(impPt, impNrm, state.warhead, state.nuclearTier);
            if (state.warhead !== WarheadKind.Nuclear && impPt.y <= 1.5 && impNrm.y > 0.9) {
              const pPrev = position(state.type, start, m.missileTarget || target, Math.max(0, t - 0.02), m.dur, m.variation);
              const dV = sub(impPt, pPrev);
              spawnWaterSplash(impPt, dV, state.type === Type.Oreshnik ? 3.2 : (state.type === Type.Shtorm ? 2.4 : 1.7));
            }
          }
        }
      });
    }
    state.paused = true;
    syncPauseButton();
    composer.render();
  },
  setCamera(px, py, pz, tx, ty, tz) {
    camGoalPos = null;
    camGoalTarget = null;
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    controls.update();
    state.missiles.forEach((m) => {
      const rw = Math.max(2.6, m.mesh.scale.x * bodyRadius(state.type) * 1.45);
      if (m.trailPts && m.trailPts.length >= 2 && m.trailRibbon) {
        updateContrailRibbon(m.trailPts, m.trailRibbon, rw, m.airDef ? 1.45 : 1.85);
      }
      if (m.threatTrailPts && m.threatTrailPts.length >= 2 && m.threatTrailRibbon) {
        updateContrailRibbon(m.threatTrailPts, m.threatTrailRibbon, rw, 1.45);
      }
    });
    composer.render();
  },
  renderNow() {
    composer.render();
  },
};

renderTypeButtons();
rebuildScenario(true);
requestAnimationFrame(animate);
