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
  targetY: 0,
  configuredSpeed: 1.0,
  configuredAcceleration: 1.0,
  arcScale: 1.0,
  arcPattern: 0,
  salvoCount: 3,
  timeScale: 1.0,
  camMode: 'overview',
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
renderer.setClearColor(0x060911, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x060911, 0.000038);

const camera = new THREE.PerspectiveCamera(48, container.clientWidth / container.clientHeight, 0.5, 80000);
camera.position.set(1700, 920, 1950);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;

scene.add(new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 0.85));
const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.45);
keyLight.position.set(1400, 2600, 900);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
rimLight.position.set(-1200, 600, -1400);
scene.add(rimLight);

const seaGeo = new THREE.PlaneGeometry(36000, 36000);
seaGeo.rotateX(-Math.PI / 2);
const seaMesh = new THREE.Mesh(
  seaGeo,
  new THREE.MeshStandardMaterial({ color: 0x07101d, roughness: 0.85, metalness: 0.15 })
);
seaMesh.position.y = -0.3;
scene.add(seaMesh);

const grid = new THREE.GridHelper(24000, 48, 0x1e293b, 0x0d1626);
grid.position.y = -0.1;
scene.add(grid);

const ringsGroup = new THREE.Group();
[1000, 2500, 5000, 7500, 10000].forEach((r) => {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(r - 4, r + 4, 96),
    new THREE.MeshBasicMaterial({ color: 0x1e3a5f, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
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
  new THREE.RingGeometry(28, 34, 48),
  new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
targetRingOuter.rotation.x = -Math.PI / 2;
const targetCore = new THREE.Mesh(
  new THREE.CylinderGeometry(5, 5, 1, 16),
  new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.7 })
);
targetGroup.add(targetRingOuter, targetCore);
scene.add(targetGroup);

const impactPulse = new THREE.Mesh(
  new THREE.RingGeometry(1, 12, 48),
  new THREE.MeshBasicMaterial({ color: 0xfb923c, side: THREE.DoubleSide, transparent: true, opacity: 0 })
);
impactPulse.rotation.x = -Math.PI / 2;
scene.add(impactPulse);

const salvoGroup = new THREE.Group();
scene.add(salvoGroup);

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
function getTarget() { return { x: 0, y: state.targetY, z: state.range }; }

function rebuildScenario() {
  salvoGroup.clear();
  inspectGroup.clear();
  state.missiles = [];
  state.elapsed = 0;

  const start = getStart();
  const target = getTarget();
  launchDeck.position.set(start.x, 0, start.z);
  targetGroup.position.set(target.x, Math.max(0.4, target.y), target.z);
  targetCore.scale.set(1, Math.max(1, target.y), 1);
  targetCore.position.y = -target.y * 0.5;
  impactPulse.position.set(target.x, Math.max(0.6, target.y + 0.6), target.z);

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
    const dur = duration(state.type, start, target, variation);
    maxDur = Math.max(maxDur, dur);

    const pts = [];
    const samples = 150;
    for (let s = 0; s <= samples; ++s) {
      const p = position(state.type, start, target, s / samples, dur, variation);
      pts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const lineMat = new THREE.LineBasicMaterial({
      color: meta.color,
      transparent: true,
      opacity: i === 0 ? 0.5 : 0.2,
    });
    salvoGroup.add(new THREE.Line(lineGeo, lineMat));

    const visScale = state.camMode === 'follow' ? 2.4 : Math.max(2.2, state.range / 850);
    const { mesh } = createMissileMesh(state.type, visScale, false);
    salvoGroup.add(mesh);

    const flame = new THREE.Mesh(
      new THREE.SphereGeometry(0.95 * visScale, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfdba74 })
    );
    salvoGroup.add(flame);

    const trailGeo = new THREE.BufferGeometry();
    const trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 })
    );
    salvoGroup.add(trailLine);

    state.missiles.push({ variation, dur, mesh, flame, trailLine, trailPts: [] });
  }
  state.flightDuration = maxDur;

  precomputeCharts();
  drawCharts(0);
  applyCameraMode();
}

function applyCameraMode() {
  const inspect = state.camMode === 'inspect';
  salvoGroup.visible = !inspect;
  launchDeck.visible = !inspect;
  targetGroup.visible = !inspect;
  ringsGroup.visible = !inspect;
  impactPulse.visible = !inspect;
  inspectGroup.visible = inspect;

  document.getElementById('flight-controls').hidden = inspect;
  document.getElementById('inspect-controls').hidden = !inspect;
  document.getElementById('telemetry-card').hidden = inspect;

  if (inspect) {
    controls.target.set(0, 0, (noseTip(state.type) + tailTip(state.type)) * 0.5);
    camera.position.set(13, 6.5, 15);
  } else if (state.camMode === 'overview') {
    const midZ = state.range * 0.5;
    controls.target.set(0, Math.max(60, state.range * 0.06), midZ);
    camera.position.set(state.range * 0.55, Math.max(300, state.range * 0.34), midZ + state.range * 0.38);
  }
  controls.update();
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

function precomputeCharts() {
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
bindSlider('ctrl-speed', 'val-speed', 'configuredSpeed', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-accel', 'val-accel', 'configuredAcceleration', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-arc', 'val-arc', 'arcScale', (v) => `${v.toFixed(2)}×`);
bindSlider('ctrl-pattern', 'val-pattern', 'arcPattern', (v) => `${Math.round(v)}`);
bindSlider('ctrl-salvo', 'val-salvo', 'salvoCount', (v) => `${Math.round(v)}`);
bindSlider('ctrl-timescale', 'val-timescale', 'timeScale', (v) => `${v.toFixed(2)}×`, false);

document.getElementById('btn-reset').onclick = () => {
  state.range = 3500;
  state.targetY = 0;
  state.configuredSpeed = 1.0;
  state.configuredAcceleration = 1.0;
  state.arcScale = 1.0;
  state.arcPattern = 0;
  state.salvoCount = 3;
  state.timeScale = 1.0;
  document.getElementById('ctrl-range').value = 3500; document.getElementById('val-range').textContent = '3500 m';
  document.getElementById('ctrl-targetY').value = 0; document.getElementById('val-targetY').textContent = '0 m';
  document.getElementById('ctrl-speed').value = 1; document.getElementById('val-speed').textContent = '1.00×';
  document.getElementById('ctrl-accel').value = 1; document.getElementById('val-accel').textContent = '1.00×';
  document.getElementById('ctrl-arc').value = 1; document.getElementById('val-arc').textContent = '1.00×';
  document.getElementById('ctrl-pattern').value = 0; document.getElementById('val-pattern').textContent = '0';
  document.getElementById('ctrl-salvo').value = 3; document.getElementById('val-salvo').textContent = '3';
  document.getElementById('ctrl-timescale').value = 1; document.getElementById('val-timescale').textContent = '1.00×';
  rebuildScenario();
};

document.getElementById('ctrl-wireframe').onchange = (e) => {
  state.wireframe = e.target.checked;
  rebuildScenario();
};
document.getElementById('ctrl-autorotate').onchange = (e) => {
  state.autoRotate = e.target.checked;
};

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
  document.getElementById('btn-pause').textContent = '⏸ Pause';
  state.missiles.forEach((m) => { m.trailPts = []; });
};

document.getElementById('btn-pause').onclick = (e) => {
  state.paused = !state.paused;
  e.target.textContent = state.paused ? '▶ Resume' : '⏸ Pause';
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
    if (state.autoRotate) inspectGroup.rotation.y += rawDt * 0.55;
    controls.update();
    renderer.render(scene, camera);
    return;
  }

  if (!state.paused) {
    state.elapsed += rawDt * state.timeScale;
    if (state.elapsed > state.flightDuration + 1.4) {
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
      drawCharts(t);

      if (state.elapsed >= m.dur) {
        const pulseAge = Math.min(1, (state.elapsed - m.dur) / 1.0);
        impactPulse.scale.setScalar(1 + pulseAge * 18);
        impactPulse.material.opacity = (1 - pulseAge) * 0.75;
      } else {
        impactPulse.material.opacity = 0;
      }

      if (state.camMode === 'follow' && active) {
        controls.target.set(p.x, p.y, p.z);
        camera.position.lerp(new THREE.Vector3(p.x + 65, p.y + 32, p.z - 88), 0.12);
      }
    }
  });

  controls.update();
  renderer.render(scene, camera);
}

renderTypeButtons();
rebuildScenario();
requestAnimationFrame(animate);
