import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Type,
  TYPE_META,
  WarheadKind,
  clusterAirDrag,
  dragTravelTime,
  clusterFallSeconds,
  clusterFallTravel,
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
  buildGeometryBuffers,
  exportOBJ,
  noseTip,
  tailTip,
  bodyRadius,
  outerRadius,
  sub,
  mag,
} from './missile_math.js';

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

// --- Three.js Scene ---
const container = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setClearColor(0x0d1422, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x0d1422, 10000, 28000);

const camera = new THREE.PerspectiveCamera(46, container.clientWidth / container.clientHeight, 4, 32000);
camera.position.set(1700, 920, 1950);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 8;

let camGoalPos = null;
let camGoalTarget = null;
let hasFramedOnce = false;
controls.addEventListener('start', () => {
  camGoalPos = null;
  camGoalTarget = null;
});

scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x334155, 1.3));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(1400, 2600, 900);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.9);
rimLight.position.set(-1200, 600, -1400);
scene.add(rimLight);

const seaGeo = new THREE.PlaneGeometry(40000, 40000);
seaGeo.rotateX(-Math.PI / 2);
const seaMesh = new THREE.Mesh(
  seaGeo,
  new THREE.MeshBasicMaterial({ color: 0x10192b, depthWrite: false, dithering: true })
);
seaMesh.renderOrder = -2;
scene.add(seaMesh);

const grid = new THREE.GridHelper(20000, 20, 0x263b5e, 0x18263f);
grid.material.transparent = true;
grid.material.opacity = 0.65;
grid.material.depthWrite = false;
grid.renderOrder = -1;
scene.add(grid);

const ringsGroup = new THREE.Group();
[1000, 3000, 5000].forEach((r) => {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(r - 3, r + 3, 96),
    new THREE.MeshBasicMaterial({ color: 0x335582, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 0;
  ringsGroup.add(ring);
});
scene.add(ringsGroup);

const launchDeck = new THREE.Group();
const deckHull = new THREE.Mesh(
  new THREE.BoxGeometry(22, 12, 68),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.3 })
);
deckHull.position.y = 6;
const deckPad = new THREE.Mesh(
  new THREE.CylinderGeometry(7, 9, 3, 16),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.6 })
);
deckPad.position.y = 12.5;
launchDeck.add(deckHull, deckPad);
scene.add(launchDeck);

const targetGroup = new THREE.Group();
const targetRingOuter = new THREE.Mesh(
  new THREE.RingGeometry(24, 30, 48),
  new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false })
);
targetRingOuter.rotation.x = -Math.PI / 2;
targetGroup.add(targetRingOuter);
scene.add(targetGroup);

const nuclearWaveRing = new THREE.Mesh(
  new THREE.RingGeometry(0.94, 1.0, 64),
  new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false })
);
nuclearWaveRing.rotation.x = -Math.PI / 2;
nuclearWaveRing.visible = false;
scene.add(nuclearWaveRing);

const clusterGroup = new THREE.Group();
scene.add(clusterGroup);

// Manual Aim Reticle + Live Predicted Arc
const aimReticle = new THREE.Mesh(
  new THREE.RingGeometry(18, 26, 48),
  new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
);
aimReticle.visible = false;
scene.add(aimReticle);

const aimPreviewLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.7 })
);
aimPreviewLine.visible = false;
scene.add(aimPreviewLine);

// 3D Particle + Volumetric Billboard Puff + Shockwave Explosion System
const explosionsGroup = new THREE.Group();
scene.add(explosionsGroup);
const activeExplosions = [];
const sparkGeo = new THREE.BoxGeometry(1, 1, 1);
const ringGeo = new THREE.RingGeometry(0.84, 1.0, 48);

function createSoftGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 235, 200, 0.78)');
  g.addColorStop(0.64, 'rgba(255, 200, 140, 0.24)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
const softGlowTex = createSoftGlowTexture();

function alignObjectToNormal(obj, normalVec) {
  const n = new THREE.Vector3(normalVec.x, normalVec.y, normalVec.z).normalize();
  // RingGeometry / PlaneGeometry default normal is +Z; rotate +Z -> n
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
}

function spawnExplosion(pos, normal, warhead, tier = 1, scaleBoost = 1.0) {
  const n = new THREE.Vector3(normal.x, normal.y, normal.z).normalize();
  const isNuke = warhead === WarheadKind.Nuclear;
  const isThermo = warhead === WarheadKind.Thermobaric;
  const isFocused = warhead === WarheadKind.Focused;
  const isAir = warhead === 'airburst';

  const baseScale = isNuke
    ? (18 + tier * 4.5)
    : isThermo ? 20 : isFocused ? 8 : isAir ? 14 : 13 * scaleBoost;
  const life = isNuke ? 2.4 : isThermo ? 1.5 : 1.1;

  // Shockwave ring aligned to surface normal (or camera for airburst)
  const ringMat = new THREE.MeshBasicMaterial({
    color: isNuke ? 0xfde68a : isFocused ? 0x38bdf8 : isAir ? 0xfef08a : 0xfb923c,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(pos.x + n.x * 0.8, pos.y + n.y * 0.8, pos.z + n.z * 0.8);
  if (!isAir) alignObjectToNormal(ring, n);
  explosionsGroup.add(ring);

  // Soft billboard fireball & soot sprites (replaces faceted icosahedrons)
  const puffs = [];
  const puffCount = isNuke ? 14 : isFocused ? 5 : 9;
  for (let i = 0; i < puffCount; ++i) {
    const isSmoke = i >= Math.ceil(puffCount * 0.52);
    const mat = new THREE.SpriteMaterial({
      map: softGlowTex,
      color: isSmoke ? 0x334155 : (isNuke ? 0xfde047 : isFocused ? 0x7dd3fc : 0xf97316),
      transparent: true,
      opacity: isSmoke ? 0.58 : 0.92,
      blending: isSmoke ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Sprite(mat);
    const ox = (Math.random() - 0.5) * baseScale * 0.75;
    const oy = Math.random() * baseScale * 0.55;
    const oz = (Math.random() - 0.5) * baseScale * 0.75;
    mesh.position.set(pos.x + ox, pos.y + oy, pos.z + oz);
    explosionsGroup.add(mesh);
    puffs.push({
      mesh,
      vel: new THREE.Vector3(
        n.x * baseScale * 0.8 + (Math.random() - 0.5) * baseScale * 0.7,
        n.y * baseScale * 1.1 + Math.random() * baseScale * 1.2 + (isNuke ? 22 : 6),
        n.z * baseScale * 0.8 + (Math.random() - 0.5) * baseScale * 0.7
      ),
      startScale: baseScale * (0.95 + Math.random() * 0.55),
      endScale: baseScale * (2.4 + Math.random() * 1.4),
      isSmoke,
    });
  }

  // Hot glowing sparks
  const sparks = [];
  const sparkCount = isNuke ? 28 : isFocused ? 14 : 18;
  for (let i = 0; i < sparkCount; ++i) {
    const mat = new THREE.MeshBasicMaterial({
      color: isFocused ? 0x38bdf8 : 0xfef08a,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(sparkGeo, mat);
    mesh.scale.setScalar(Math.max(1.2, baseScale * 0.14));
    mesh.position.set(pos.x + n.x * 1.5, pos.y + n.y * 1.5, pos.z + n.z * 1.5);
    explosionsGroup.add(mesh);
    const spd = baseScale * (3.0 + Math.random() * 4.5);
    const dir = new THREE.Vector3(
      n.x + (Math.random() - 0.5) * 1.6,
      Math.abs(n.y) + 0.3 + Math.random() * 1.1,
      n.z + (Math.random() - 0.5) * 1.6
    ).normalize();
    sparks.push({ mesh, vel: dir.multiplyScalar(spd) });
  }

  activeExplosions.push({ age: 0, life, isAir, baseScale, maxRing: isNuke ? (120 + tier * 35) : baseScale * 4.2, ring, puffs, sparks });
}

function updateExplosions(dt) {
  for (let i = activeExplosions.length - 1; i >= 0; --i) {
    const ex = activeExplosions[i];
    ex.age += dt;
    const u = Math.min(1, ex.age / ex.life);
    if (u >= 1) {
      explosionsGroup.remove(ex.ring);
      ex.ring.material.dispose();
      ex.puffs.forEach((p) => { explosionsGroup.remove(p.mesh); p.mesh.material.dispose(); });
      ex.sparks.forEach((s) => { explosionsGroup.remove(s.mesh); s.mesh.material.dispose(); });
      activeExplosions.splice(i, 1);
      continue;
    }
    if (ex.isAir) ex.ring.lookAt(camera.position);
    ex.ring.scale.setScalar(4 + u * ex.maxRing);
    ex.ring.material.opacity = (1 - u) * 0.85;

    ex.puffs.forEach((p) => {
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(0.96);
      const s = p.startScale + (p.endScale - p.startScale) * Math.sqrt(u);
      p.mesh.scale.setScalar(s);
      p.mesh.material.opacity = (1 - u) * (p.isSmoke ? 0.5 : 0.85);
    });

    ex.sparks.forEach((s) => {
      s.vel.y -= 48 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.material.opacity = 1 - u;
    });
  }
}

const salvoGroup = new THREE.Group();
scene.add(salvoGroup);

// 3D Sea Cliffs / Island Obstacles
const islandsGroup = new THREE.Group();
const islandMeshes = [];
function buildCliffMesh(x, z, rx, height, rz, seed) {
  const geo = new THREE.ConeGeometry(1, 1, 9, 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; ++i) {
    const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
    if (vy < 0.45) {
      const n = 0.78 + 0.36 * hash01(seed, i * 13 + 7);
      pos.setXYZ(i, vx * n, vy, vz * n);
    }
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.9,
    metalness: 0.08,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(rx, height, rz);
  mesh.position.set(x, height * 0.45, z);
  islandsGroup.add(mesh);
  islandMeshes.push(mesh);
}
buildCliffMesh(-75, 1750, 210, 220, 150, 101);
buildCliffMesh(290, 2450, 165, 165, 140, 202);
buildCliffMesh(-340, 4200, 260, 250, 210, 303);
scene.add(islandsGroup);

const inspectGroup = new THREE.Group();
inspectGroup.visible = false;
scene.add(inspectGroup);

function createMissileMesh(type, scaleMultiplier = 1, wireframe = false) {
  const { positions, colors } = buildGeometryBuffers(type);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.42,
    wireframe,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(scaleMultiplier);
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

function createExhaustPlume(type, colorHex = 0xf97316) {
  // Built in model-local units (parent missile mesh already applies visScale).
  const r = bodyRadius(type) * 0.62;
  const len = Math.max(2.4, bodyRadius(type) * 5.2);
  const tail = tailTip(type);
  const group = new THREE.Group();

  const outerGeo = new THREE.ConeGeometry(r, len, 10, 1, true);
  outerGeo.rotateX(-Math.PI / 2);
  outerGeo.translate(0, 0, tail - len * 0.5);
  const outer = new THREE.Mesh(outerGeo, new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const innerGeo = new THREE.ConeGeometry(r * 0.52, len * 0.62, 8, 1, true);
  innerGeo.rotateX(-Math.PI / 2);
  innerGeo.translate(0, 0, tail - len * 0.31);
  const inner = new THREE.Mesh(innerGeo, new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  group.add(outer, inner);
  return group;
}

function hash01(seed, salt) {
  let x = (seed ^ Math.imul(salt >>> 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function solveIntercept(samType, defensePos, threatStart, threatVar, samVar, forceMiss) {
  const threatType = Type.Kinzhal;
  const threatDur = duration(threatType, threatStart, defensePos, threatVar);
  const launchDelay = samType === Type.Patriot ? 0.25 : 0.30;
  const samSpeed = profile(samType).speed * samVar.configuredSpeed;

  // Pantsir is radio-command line-of-sight (direct lead-point intercept).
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

  // Patriot uses vertical/angled launch + guide() homing pursuit.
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
      if (!forceMiss && hitDist < 34) {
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

function rebuildScenario(reframeCamera = false) {
  salvoGroup.clear();
  clusterGroup.clear();
  explosionsGroup.clear();
  activeExplosions.length = 0;
  inspectGroup.clear();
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

  const meta = TYPE_META.find((m) => m.id === state.type);
  const { mesh: inspMesh, triCount } = createMissileMesh(state.type, 1.0, state.wireframe);
  inspectGroup.add(inspMesh);

  document.getElementById('spec-tris').textContent = `${triCount}`;
  document.getElementById('spec-len').textContent = `${(noseTip(state.type) - tailTip(state.type)).toFixed(1)} u`;
  document.getElementById('spec-body').textContent = `${bodyRadius(state.type).toFixed(2)} u`;
  document.getElementById('spec-span').textContent = `${outerRadius(state.type).toFixed(2)} u`;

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

      // Threat trajectory (red) — stops at intercept if hit, continues to deck if missed
      const tPts = [];
      const maxFrac = ic.intercepted ? (ic.samEndTime / ic.threatDur) : 1.0;
      for (let s = 0; s <= 100; ++s) {
        const u = (s / 100) * maxFrac;
        const p = position(ic.threatType, threatStart, start, u, ic.threatDur, threatVar);
        tPts.push(new THREE.Vector3(p.x, p.y, p.z));
      }
      salvoGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(tPts),
        new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: i === 0 ? 0.6 : 0.25 })
      ));

      // SAM trajectory (curved guide() or LOS path)
      const sPts = ic.samPath.map((pt) => new THREE.Vector3(pt.pos.x, pt.pos.y, pt.pos.z));
      salvoGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(sPts),
        new THREE.LineBasicMaterial({ color: meta.color, transparent: true, opacity: i === 0 ? 0.78 : 0.35 })
      ));

      const visScale = state.camMode === 'follow' ? 2.4 : Math.max(2.2, state.range / 850);
      const { mesh: samMesh } = createMissileMesh(state.type, visScale, false);
      const { mesh: threatMesh } = createMissileMesh(ic.threatType, visScale, false);
      salvoGroup.add(samMesh, threatMesh);

      const flame = createExhaustPlume(state.type, 0xf97316);
      const threatFlame = createExhaustPlume(ic.threatType, 0xf43f5e);
      samMesh.add(flame);
      threatMesh.add(threatFlame);

      const trailLine = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: meta.color, transparent: true, opacity: 0.9 })
      );
      const threatTrailLine = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.75 })
      );
      salvoGroup.add(trailLine, threatTrailLine);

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
        trailLine,
        threatTrailLine,
        trailPts: [],
        threatTrailPts: [],
      });
      continue;
    }

    // Strike salvo dispersion + miss offset
    const ang = hash01(state.salvoSeed, i * 31 + 7) * Math.PI * 2;
    const rad = Math.sqrt(hash01(state.salvoSeed, i * 37 + 11)) * state.dispersion;
    const missDist = isMiss ? (220 + hash01(state.salvoSeed, i * 43 + 13) * 260) : 0;
    const missileTarget = {
      x: target.x + Math.cos(ang) * (rad + missDist),
      y: target.y,
      z: target.z + Math.sin(ang) * (rad + missDist),
    };

    const dur = duration(state.type, start, missileTarget, variation);
    // Check if trajectory intersects any 3D island cliff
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
      opacity: i === 0 ? 0.6 : 0.24,
    });
    salvoGroup.add(new THREE.Line(lineGeo, lineMat));

    const visScale = state.camMode === 'follow' ? 2.4 : Math.max(2.2, state.range / 850);
    const { mesh } = createMissileMesh(state.type, visScale, false);
    salvoGroup.add(mesh);

    const flame = createExhaustPlume(state.type, 0xf97316);
    mesh.add(flame);

    const trailGeo = new THREE.BufferGeometry();
    const trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 })
    );
    salvoGroup.add(trailLine);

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
          new THREE.SphereGeometry(Math.max(2.4, state.range / 1000), 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xfb923c })
        );
        subMesh.visible = false;
        clusterGroup.add(subMesh);
        submunitions.push({ splitSec, pSplit, vel, mesh: subMesh, exploded: false });
      }
    }

    state.missiles.push({ airDef: false, missileTarget, impactPoint, impactNormal, hitTerrain, isMiss, exploded: false, variation, dur, effectiveDur, mesh, flame, trailLine, trailPts: [], submunitions });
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
  ringsGroup.visible = !inspect;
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
    camera.far = 400;
    camera.updateProjectionMatrix();
    const len = Math.max(6, noseTip(state.type) - tailTip(state.type));
    const midZ = (noseTip(state.type) + tailTip(state.type)) * 0.5;
    const dist = len * Math.max(1.38, 1.15 / Math.max(0.35, camera.aspect));
    const goalT = new THREE.Vector3(0, 0, midZ);
    const goalP = new THREE.Vector3(dist * 0.72, dist * 0.32, midZ + dist * 0.72);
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
    camera.far = 32000;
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
      ) * 1.14;

      const goalT = new THREE.Vector3(center.x, Math.max(18, center.y * 0.72), center.z);
      const goalP = new THREE.Vector3(
        center.x + (sx * 0.94 - fx * 0.14) * fitDist,
        Math.max(120, center.y + Math.max(spanVert * 0.60, fitDist * 0.34)),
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
  const meta = TYPE_META.find((m) => m.id === state.type);
  drawSparkline('chart-alt', state.chartAltData, meta.color, progress);
  drawSparkline('chart-spd', state.chartSpdData, '#facc15', progress);
}

// --- UI Binding ---
const pickerBtn = document.getElementById('type-picker-btn');
const pickerDot = document.getElementById('type-picker-dot');
const pickerName = document.getElementById('type-picker-name');
const typePortalMenu = document.getElementById('type-portal-menu');

const inspectorEl = document.getElementById('inspector');
const btnParams = document.getElementById('btn-params');
const btnMobileAim = document.getElementById('btn-mobile-aim');
const btnCollapse = document.getElementById('btn-collapse');
const mobileLiveHud = document.getElementById('mobile-live-hud');
const mobHudPhase = document.getElementById('mob-hud-phase');
const mobHudMetrics = document.getElementById('mob-hud-metrics');
const isMobileViewport = () => window.matchMedia('(max-width: 900px)').matches;

let lastMobHudMetrics = '0.0s · 0m · 0 m/s';

function setMobileParamsOpen(open) {
  inspectorEl.classList.toggle('mobile-open', open);
  document.body.classList.toggle('mobile-sheet-open', open);
  btnParams.classList.toggle('active', open);
  btnParams.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function syncCollapseLabel() {
  if (isMobileViewport()) {
    btnCollapse.textContent = '✕ Done';
    btnCollapse.title = 'Close parameters';
  } else {
    btnCollapse.textContent = inspectorEl.classList.contains('collapsed') ? '+' : '−';
    btnCollapse.title = 'Collapse / Expand';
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
    setMobileParamsOpen(false);
    positionTypeMenu();
    typePortalMenu.hidden = false;
    pickerBtn.setAttribute('aria-expanded', 'true');
  } else {
    closeTypeMenu();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!typePortalMenu.hidden && !typePortalMenu.contains(e.target) && !pickerBtn.contains(e.target)) {
    closeTypeMenu();
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !typePortalMenu.hidden) closeTypeMenu();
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
  setMobileParamsOpen(!inspectorEl.classList.contains('mobile-open'));
};

btnCollapse.onclick = () => {
  if (isMobileViewport()) {
    setMobileParamsOpen(false);
    return;
  }
  inspectorEl.classList.toggle('collapsed');
  syncCollapseLabel();
};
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
  };
});

document.getElementById('btn-replay').onclick = () => {
  state.salvoSeed = (state.salvoSeed + 1) >>> 0;
  state.paused = false;
  followNeedsSnap = true;
  document.getElementById('btn-pause').textContent = '⏸';
  rebuildScenario(false);
};

document.getElementById('btn-pause').onclick = (e) => {
  state.paused = !state.paused;
  e.target.textContent = state.paused ? '▶' : '⏸';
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
  lbl.textContent = state.manualAim ? 'Click-to-Fire: On' : 'Click-to-Fire: Off';
  mobHudMetrics.textContent = state.manualAim ? 'Tap sea or cliff to fire' : lastMobHudMetrics;
  if (!state.manualAim) {
    aimReticle.visible = false;
    aimPreviewLine.visible = false;
    readout.textContent = 'Shift + Click sea to fire';
  } else {
    readout.textContent = 'Click sea or cliff to launch';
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
  document.getElementById('aim-readout').textContent = `Target: ${Math.round(pt.range)} m · Bearing ${Math.round(bearing)}° · Click to Fire`;

  // Live predicted trajectory preview to hovered cursor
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
  document.getElementById('btn-pause').textContent = '⏸';
  rebuildScenario(false);
});

const downloadObj = () => {
  const meta = TYPE_META.find((m) => m.id === state.type);
  const obj = exportOBJ(state.type, meta.name);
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
  cppTitle.textContent = `C++20 FlightVariation · ${meta.name}`;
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
  if (container.clientWidth > 0 && container.clientHeight > 0) {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  }
});

// --- Animation Loop ---
let lastTime = performance.now();
const upVec = new THREE.Vector3(0, 1, 0);

function pushTrailPoint(trailPts, trailLine, pos, elapsed, maxAge = 0.75, maxMeters = 650) {
  const v = new THREE.Vector3(pos.x, pos.y, pos.z);
  const n = trailPts.length;
  if (n > 0 && trailPts[n - 1].pos.distanceToSquared(v) < 1.0) return;
  trailPts.push({ pos: v, t: elapsed });
  while (trailPts.length > 2 && elapsed - trailPts[0].t > maxAge) {
    trailPts.shift();
  }
  while (trailPts.length > 2 && trailPts[0].pos.distanceTo(v) > maxMeters) {
    trailPts.shift();
  }
  trailLine.geometry.setFromPoints(trailPts.map((pt) => pt.pos));
}

let followNeedsSnap = true;

function updateFollowCamera(pos, fwd, missileScale, rawDt, fallbackDir) {
  const len = Math.max(12, (noseTip(state.type) - tailTip(state.type)) * missileScale);
  // Use horizontal heading for side axis so vertical climbs/dives never gimbal-flip.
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
  const backDist = len * 2.5;
  const sideDist = len * 0.95;
  const upDist = len * 0.65;

  const targetVec = new THREE.Vector3(pos.x + fwd.x * len * 0.45, pos.y + fwd.y * len * 0.45, pos.z + fwd.z * len * 0.45);
  const desiredPos = new THREE.Vector3(
    pos.x - fwd.x * backDist + rightX * sideDist,
    Math.max(8, pos.y - fwd.y * backDist * 0.55 + upDist),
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

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (camGoalPos && camGoalTarget) {
    camera.position.lerp(camGoalPos, 0.08);
    controls.target.lerp(camGoalTarget, 0.08);
    if (camera.position.distanceTo(camGoalPos) < 1.5 && controls.target.distanceTo(camGoalTarget) < 1.5) {
      camGoalPos = null;
      camGoalTarget = null;
    }
  }

  if (state.camMode === 'inspect') {
    if (state.autoRotate) inspectGroup.rotation.y += rawDt * 0.55;
    controls.update();
    renderer.render(scene, camera);
    return;
  }

  if (!state.paused) {
    updateExplosions(rawDt * state.timeScale);
    state.elapsed += rawDt * state.timeScale;
    if (state.elapsed > state.flightDuration + 1.4) {
      state.elapsed = 0;
      followNeedsSnap = true;
      state.missiles.forEach((m) => {
        m.trailPts = [];
        m.exploded = false;
        if (m.threatTrailPts) m.threatTrailPts = [];
        if (m.submunitions) m.submunitions.forEach((s) => { s.exploded = false; s.mesh.visible = false; });
      });
    }
  }

  const start = getStart();
  const target = getTarget();

  state.missiles.forEach((m, idx) => {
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
      m.threatFlame.visible = threatAlive;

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
      m.flame.visible = samLaunched;

      if (!state.paused) {
        if (threatAlive) {
          pushTrailPoint(m.threatTrailPts, m.threatTrailLine, pThreat, state.elapsed, 0.7, 550);
        }
        if (samLaunched) {
          pushTrailPoint(m.trailPts, m.trailLine, pSam, state.elapsed, 0.65, 450);
        }
      }

      if (!samAlive && !m.exploded) {
        m.exploded = true;
        spawnExplosion(m.samEndPt, { x: 0, y: 1, z: 0 }, 'airburst');
      }

      if (idx === 0) {
        const spd = samLaunched ? sLen : 0;
        const phase = !samAlive ? (m.intercepted ? 'INTERCEPTED' : (threatAlive ? 'MISSED' : 'DECK HIT')) : samLaunched ? 'INTERCEPTING' : 'TRACKING';
        document.getElementById('hud-phase').textContent = phase;
        document.getElementById('hud-time').textContent = `${Math.min(state.elapsed, threatStopTime).toFixed(2)} / ${threatStopTime.toFixed(2)} s`;
        document.getElementById('hud-alt').textContent = `${Math.max(0, pSam.y).toFixed(1)} m`;
        document.getElementById('hud-speed').textContent = `${Math.round(spd)} m/s`;
        mobHudPhase.textContent = phase;
        lastMobHudMetrics = `${Math.min(state.elapsed, threatStopTime).toFixed(1)}s · ${Math.round(Math.max(0, pSam.y))}m · ${Math.round(spd)} m/s`;
        mobHudMetrics.textContent = state.manualAim ? 'Tap sea or cliff to fire' : lastMobHudMetrics;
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

    m.mesh.position.set(p.x, p.y, p.z);

    let forward;
    if (state.type === Type.Kalibr && state.elapsed < kalibrLaunchDuration(m.variation)) {
      const axis = kalibrLaunchAxis(start, mTarget, state.elapsed, m.variation);
      forward = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
    } else {
      const dir = sub(pNext, pPrev);
      const len = mag(dir);
      forward = len > 1e-4 ? new THREE.Vector3(dir.x / len, dir.y / len, dir.z / len) : new THREE.Vector3(0, 0, 1);
    }

    const lookTarget = new THREE.Vector3(p.x + forward.x, p.y + forward.y, p.z + forward.z);
    m.mesh.up.copy(upVec);
    m.mesh.lookAt(lookTarget);

    const active = state.elapsed < effDur;
    m.mesh.visible = active;
    m.flame.visible = active && !(state.type === Type.Kalibr && state.elapsed < kalibrPivotStart(m.variation));

    if (active && !state.paused) {
      pushTrailPoint(m.trailPts, m.trailLine, p, state.elapsed, 0.75, 650);
    }

    if (!active && !m.exploded) {
      m.exploded = true;
      spawnExplosion(m.impactPoint || mTarget, m.impactNormal || { x: 0, y: 1, z: 0 }, state.warhead, state.nuclearTier);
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
          spawnExplosion({ x: px, y: mTarget.y, z: pz }, { x: 0, y: 1, z: 0 }, WarheadKind.Conventional, 1, 0.5);
        }
        subm.mesh.visible = py > mTarget.y;
        subm.mesh.position.set(px, Math.max(mTarget.y, py), pz);
      });
    }

    if (idx === 0) {
      const dtSample = Math.max(1e-4, (tNext - tPrev) * m.dur);
      const spd = mag(sub(pNext, pPrev)) / dtSample;
      const hitPt = m.impactPoint || mTarget;
      const phase = !active ? (m.hitTerrain ? 'TERRAIN HIT' : 'IMPACT') : getPhaseLabel(state.type, state.elapsed, m.dur, m.variation);
      document.getElementById('hud-phase').textContent = phase;
      document.getElementById('hud-time').textContent = `${Math.min(state.elapsed, effDur).toFixed(2)} / ${effDur.toFixed(2)} s`;
      document.getElementById('hud-alt').textContent = `${Math.max(0, p.y).toFixed(1)} m`;
      document.getElementById('hud-speed').textContent = `${Math.round(spd)} m/s`;
      mobHudPhase.textContent = phase;
      lastMobHudMetrics = `${Math.min(state.elapsed, effDur).toFixed(1)}s · ${Math.round(Math.max(0, p.y))}m · ${Math.round(spd)} m/s`;
      mobHudMetrics.textContent = state.manualAim
        ? 'Tap sea or cliff to fire'
        : lastMobHudMetrics;
      drawCharts(t);

      if (state.elapsed >= effDur && state.warhead === WarheadKind.Nuclear) {
        const age = state.elapsed - effDur;
        const yld = nuclearYieldForTier(state.nuclearTier);
        const front = nuclearPressureFront(yld, age * 2.5);
        nuclearWaveRing.visible = age < 2.0;
        nuclearWaveRing.position.set(hitPt.x, Math.max(0.6, hitPt.y + 0.6), hitPt.z);
        nuclearWaveRing.scale.setScalar(Math.max(1, front));
        nuclearWaveRing.material.opacity = Math.max(0, 1 - age / 2.0) * 0.65;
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

  controls.update();
  renderer.render(scene, camera);
}

renderTypeButtons();
rebuildScenario(true);
requestAnimationFrame(animate);
