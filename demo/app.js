import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Type,
  TYPE_META,
  defaultVariation,
  duration,
  position,
  kalibrLaunchAxis,
  kalibrLaunchDuration,
  kalibrPivotStart,
  kalibrEjectionDuration,
  buildGeometryBuffers,
  exportOBJ,
  sub,
  mag,
} from './missile_math.js';

const state = {
  type: Type.Kinzhal,
  range: 3500,
  targetY: 0,
  configuredSpeed: 1.0,
  configuredAcceleration: 1.0,
  arcScale: 1.0,
  arcPattern: 0,
  salvoCount: 3,
  timeScale: 1.0,
  camMode: 'overview',
  paused: false,
  elapsed: 0,
  flightDuration: 1,
  missiles: [],
};

// --- Three.js Scene ---
const container = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setClearColor(0x070b12, 1);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x070b12, 0.000045);

const camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.5, 60000);
camera.position.set(1600, 950, 1750);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

scene.add(new THREE.AmbientLight(0xffffff, 0.75));
const dirLight = new THREE.DirectionalLight(0xe0f2fe, 1.35);
dirLight.position.set(1200, 2400, 800);
scene.add(dirLight);

// Ocean / Ground grid
const grid = new THREE.GridHelper(24000, 60, 0x1e293b, 0x0f172a);
scene.add(grid);

const seaGeo = new THREE.PlaneGeometry(24000, 24000);
seaGeo.rotateX(-Math.PI / 2);
const seaMat = new THREE.MeshBasicMaterial({ color: 0x091322, transparent: true, opacity: 0.75 });
const seaMesh = new THREE.Mesh(seaGeo, seaMat);
seaMesh.position.y = -0.2;
scene.add(seaMesh);

// Launch & Target markers
const launchMarker = new THREE.Mesh(
  new THREE.CylinderGeometry(16, 22, 14, 16),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0369a1, emissiveIntensity: 0.5 })
);
scene.add(launchMarker);

const targetRing = new THREE.Mesh(
  new THREE.RingGeometry(18, 28, 32),
  new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide })
);
targetRing.rotation.x = -Math.PI / 2;
scene.add(targetRing);

const targetPillar = new THREE.Mesh(
  new THREE.CylinderGeometry(5, 5, 1, 12),
  new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.55 })
);
scene.add(targetPillar);

const salvoGroup = new THREE.Group();
scene.add(salvoGroup);

// Dedicated 3D model inspector mesh
const inspectGroup = new THREE.Group();
inspectGroup.visible = false;
scene.add(inspectGroup);

function createMissileMesh(type, scaleMultiplier = 1) {
  const { positions, colors } = buildGeometryBuffers(type);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.35,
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

function getStart() {
  return { x: 0, y: 12, z: 0 };
}

function getTarget() {
  return { x: 0, y: state.targetY, z: state.range };
}

function rebuildScenario() {
  salvoGroup.clear();
  inspectGroup.clear();
  state.missiles = [];
  state.elapsed = 0;

  const start = getStart();
  const target = getTarget();
  launchMarker.position.set(start.x, 7, start.z);
  targetRing.position.set(target.x, Math.max(0.5, target.y + 0.5), target.z);
  targetPillar.scale.set(1, Math.max(1, target.y), 1);
  targetPillar.position.set(target.x, target.y * 0.5, target.z);

  const meta = TYPE_META.find((m) => m.id === state.type);
  const { mesh: inspMesh, triCount } = createMissileMesh(state.type, 1.0);
  inspectGroup.add(inspMesh);
  document.getElementById('hud-mesh').textContent = `${triCount} tris`;

  let maxDur = 0;
  for (let i = 0; i < state.salvoCount; ++i) {
    const variation = makeVariation(i);
    const dur = duration(state.type, start, target, variation);
    maxDur = Math.max(maxDur, dur);

    // Predicted trajectory line
    const pts = [];
    const samples = 140;
    for (let s = 0; s <= samples; ++s) {
      const p = position(state.type, start, target, s / samples, dur, variation);
      pts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const lineMat = new THREE.LineBasicMaterial({
      color: meta.color,
      transparent: true,
      opacity: i === 0 ? 0.55 : 0.25,
    });
    salvoGroup.add(new THREE.Line(lineGeo, lineMat));

    // Visual scale up slightly at long range so missiles remain visible in Overview
    const visScale = state.camMode === 'follow' ? 2.5 : Math.max(2.0, state.range / 900);
    const { mesh } = createMissileMesh(state.type, visScale);
    salvoGroup.add(mesh);

    // Exhaust glow
    const flame = new THREE.Mesh(
      new THREE.SphereGeometry(1.1 * visScale, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xfdba74 })
    );
    salvoGroup.add(flame);

    // Trail ribbon
    const trailGeo = new THREE.BufferGeometry();
    const trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.85 })
    );
    salvoGroup.add(trailLine);

    state.missiles.push({ variation, dur, mesh, flame, trailLine, trailPts: [] });
  }
  state.flightDuration = maxDur;

  drawCharts();
  applyCameraMode();
}

function applyCameraMode() {
  const inspect = state.camMode === 'inspect';
  salvoGroup.visible = !inspect;
  launchMarker.visible = !inspect;
  targetRing.visible = !inspect;
  targetPillar.visible = !inspect;
  inspectGroup.visible = inspect;

  if (inspect) {
    controls.target.set(0, 0, 1);
    camera.position.set(14, 7, 16);
  } else if (state.camMode === 'overview') {
    const midZ = state.range * 0.5;
    controls.target.set(0, Math.max(80, state.range * 0.08), midZ);
    camera.position.set(state.range * 0.55, Math.max(320, state.range * 0.35), midZ + state.range * 0.35);
  }
  controls.update();
}

function getPhaseLabel(type, elapsed, dur, variation) {
  if (elapsed >= dur) return 'IMPACT';
  if (type === Type.Kalibr) {
    if (elapsed < kalibrEjectionDuration(variation)) return 'VLS EJECTION';
    if (elapsed < kalibrPivotStart(variation)) return 'COAST';
    if (elapsed < kalibrLaunchDuration(variation)) return 'THRUSTER PIVOT';
    if (elapsed < dur * 0.85) return 'SEA-SKIM CRUISE';
    return 'TERMINAL';
  }
  const u = elapsed / Math.max(0.01, dur);
  if (u < 0.22) return 'BOOST';
  if (u > 0.78) return 'TERMINAL DIVE';
  return 'CRUISE';
}

function drawChart(canvasId, values, color, unit) {
  const canvas = document.getElementById(canvasId);
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const maxV = Math.max(1e-3, ...values);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h - 14); ctx.lineTo(w, h - 14);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((v, idx) => {
    const x = (idx / (values.length - 1)) * (w - 8) + 4;
    const y = (h - 16) - (v / maxV) * (h - 28);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px ui-sans-serif, sans-serif';
  ctx.fillText(`max ${Math.round(maxV)} ${unit}`, 6, 12);
}

function drawCharts() {
  if (!state.missiles.length) return;
  const lead = state.missiles[0];
  const start = getStart();
  const target = getTarget();
  const N = 80;
  const alts = [];
  const spds = [];
  const dt = lead.dur / N;
  let prev = start;
  for (let i = 0; i <= N; ++i) {
    const p = position(state.type, start, target, i / N, lead.dur, lead.variation);
    alts.push(Math.max(0, p.y));
    spds.push(i === 0 ? 0 : mag(sub(p, prev)) / Math.max(1e-4, dt));
    prev = p;
  }
  const meta = TYPE_META.find((m) => m.id === state.type);
  drawChart('chart-alt', alts, meta.color, 'm');
  drawChart('chart-spd', spds, '#facc15', 'm/s');
}

// --- UI Binding ---
const typeGrid = document.getElementById('type-grid');
const typeRole = document.getElementById('type-role');

function renderTypeButtons() {
  typeGrid.innerHTML = '';
  TYPE_META.forEach((m) => {
    const btn = document.createElement('button');
    btn.className = `type-btn${m.id === state.type ? ' active' : ''}`;
    btn.innerHTML = `<span class="dot" style="background:${m.color}"></span>${m.name}`;
    btn.onclick = () => {
      state.type = m.id;
      renderTypeButtons();
      rebuildScenario();
    };
    typeGrid.appendChild(btn);
  });
  typeRole.textContent = TYPE_META.find((m) => m.id === state.type).role;
}

function bindSlider(id, valId, key, fmt, rebuild = true) {
  const el = document.getElementById(id);
  const valEl = document.getElementById(valId);
  el.oninput = () => {
    state[key] = parseFloat(el.value);
    valEl.textContent = fmt(state[key]);
    if (rebuild) rebuildScenario();
  };
}

bindSlider('ctrl-range', 'val-range', 'range', (v) => `${Math.round(v)} m`);
bindSlider('ctrl-targetY', 'val-targetY', 'targetY', (v) => `${Math.round(v)} m`);
bindSlider('ctrl-speed', 'val-speed', 'configuredSpeed', (v) => `${v.toFixed(2)}x`);
bindSlider('ctrl-accel', 'val-accel', 'configuredAcceleration', (v) => `${v.toFixed(2)}x`);
bindSlider('ctrl-arc', 'val-arc', 'arcScale', (v) => `${v.toFixed(2)}x`);
bindSlider('ctrl-pattern', 'val-pattern', 'arcPattern', (v) => `${Math.round(v)}`);
bindSlider('ctrl-salvo', 'val-salvo', 'salvoCount', (v) => `${Math.round(v)}`);
bindSlider('ctrl-timescale', 'val-timescale', 'timeScale', (v) => `${v.toFixed(2)}x`, false);

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.camMode = btn.dataset.cam;
    rebuildScenario();
  };
});

document.getElementById('btn-replay').onclick = () => {
  state.elapsed = 0;
  state.paused = false;
  document.getElementById('btn-pause').textContent = 'Pause';
  state.missiles.forEach((m) => { m.trailPts = []; });
};

document.getElementById('btn-pause').onclick = (e) => {
  state.paused = !state.paused;
  e.target.textContent = state.paused ? 'Resume' : 'Pause';
};

document.getElementById('btn-obj').onclick = () => {
  const meta = TYPE_META.find((m) => m.id === state.type);
  const obj = exportOBJ(state.type, meta.name);
  const blob = new Blob([obj], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${meta.name.toLowerCase()}.obj`;
  a.click();
};

document.getElementById('btn-cpp').onclick = async () => {
  const meta = TYPE_META.find((m) => m.id === state.type);
  const snippet =
`ballistic_missiles::FlightVariation var{};
var.configuredSpeed = ${state.configuredSpeed.toFixed(2)}f;
var.configuredAcceleration = ${state.configuredAcceleration.toFixed(2)}f;
var.arcScale = ${state.arcScale.toFixed(2)}f;
var.arcPattern = ${state.arcPattern}u;
const float dur = ballistic_missiles::duration(ballistic_missiles::Type::${meta.name}, start, target, var);`;
  try {
    await navigator.clipboard.writeText(snippet);
    const toast = document.getElementById('copy-toast');
    toast.hidden = false;
    setTimeout(() => { toast.hidden = true; }, 1800);
  } catch {}
};

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

// --- Animation Loop ---
let lastTime = performance.now();
const upVec = new THREE.Vector3(0, 1, 0);

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (state.camMode === 'inspect') {
    inspectGroup.rotation.y += rawDt * 0.5;
    controls.update();
    renderer.render(scene, camera);
    return;
  }

  if (!state.paused) {
    state.elapsed += rawDt * state.timeScale;
    if (state.elapsed > state.flightDuration + 1.2) {
      state.elapsed = 0;
      state.missiles.forEach((m) => { m.trailPts = []; });
    }
  }

  const start = getStart();
  const target = getTarget();

  state.missiles.forEach((m, idx) => {
    const t = Math.min(1, state.elapsed / Math.max(0.01, m.dur));
    const p = position(state.type, start, target, t, m.dur, m.variation);
    const tNext = Math.min(1, t + 0.005);
    const pNext = position(state.type, start, target, tNext, m.dur, m.variation);
    const tPrev = Math.max(0, t - 0.005);
    const pPrev = position(state.type, start, target, tPrev, m.dur, m.variation);

    m.mesh.position.set(p.x, p.y, p.z);

    let forward;
    if (state.type === Type.Kalibr && state.elapsed < kalibrLaunchDuration(m.variation)) {
      const axis = kalibrLaunchAxis(start, target, state.elapsed, m.variation);
      forward = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
    } else {
      const dir = sub(pNext, pPrev);
      const len = mag(dir);
      forward = len > 1e-4 ? new THREE.Vector3(dir.x / len, dir.y / len, dir.z / len) : new THREE.Vector3(0, 0, 1);
    }

    const lookTarget = new THREE.Vector3(p.x + forward.x, p.y + forward.y, p.z + forward.z);
    m.mesh.up.copy(upVec);
    m.mesh.lookAt(lookTarget);

    const active = state.elapsed < m.dur;
    m.mesh.visible = active;
    m.flame.visible = active && !(state.type === Type.Kalibr && state.elapsed < kalibrPivotStart(m.variation));
    m.flame.position.set(p.x - forward.x * 5, p.y - forward.y * 5, p.z - forward.z * 5);

    if (active && !state.paused) {
      m.trailPts.push(new THREE.Vector3(p.x, p.y, p.z));
      if (m.trailPts.length > 90) m.trailPts.shift();
      m.trailLine.geometry.setFromPoints(m.trailPts);
    }

    if (idx === 0) {
      const dtSample = Math.max(1e-4, (tNext - tPrev) * m.dur);
      const spd = mag(sub(pNext, pPrev)) / dtSample;
      document.getElementById('hud-phase').textContent = getPhaseLabel(state.type, state.elapsed, m.dur, m.variation);
      document.getElementById('hud-time').textContent = `${Math.min(state.elapsed, m.dur).toFixed(2)} / ${m.dur.toFixed(2)} s`;
      document.getElementById('hud-alt').textContent = `${Math.max(0, p.y).toFixed(1)} m`;
      document.getElementById('hud-speed').textContent = `${Math.round(spd)} m/s`;

      if (state.camMode === 'follow' && active) {
        controls.target.set(p.x, p.y, p.z);
        camera.position.lerp(new THREE.Vector3(p.x + 65, p.y + 35, p.z - 90), 0.12);
      }
    }
  });

  controls.update();
  renderer.render(scene, camera);
}

renderTypeButtons();
rebuildScenario();
requestAnimationFrame(animate);
