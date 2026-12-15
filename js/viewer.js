import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadManifest, CAT, fmt, banner } from './common.js';
import { initAssembly } from './assembly.js';
import { initIngress } from './ingress.js';
const frameHooks = [];
const modes = [];   // 조립 순서 / 승하차: 한 번에 하나만 켜짐

const $ = (id) => document.getElementById(id);
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.localClippingEnabled = true;
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const cssBg = () => getComputedStyle(document.body).getPropertyValue('--canvas').trim() || '#14181d';
scene.background = new THREE.Color(cssBg());
const refreshBg = () => scene.background.set(cssBg());
document.addEventListener('themechange', refreshBg);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refreshBg);
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const camera = new THREE.PerspectiveCamera(45, 1, 10, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.0));
const dl = new THREE.DirectionalLight(0xffffff, 1.4); dl.position.set(1500, -2000, 3000); scene.add(dl);
const dl2 = new THREE.DirectionalLight(0xffffff, 0.6); dl2.position.set(-2000, 1500, 1000); scene.add(dl2);
const grid = new THREE.GridHelper(6000, 60, 0x445566, 0x2a323b); grid.rotation.x = Math.PI / 2; grid.position.z = -30; scene.add(grid);
scene.add(new THREE.AxesHelper(500));

const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
const items = []; // {part, mesh, group, cat}
const seatGroups = new Map(); // 시트번호 -> Group
const world = new THREE.Group(); scene.add(world);
const bounds = new THREE.Box3();

function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

function setView(kind) {
  const c = bounds.getCenter(new THREE.Vector3()); const s = bounds.getSize(new THREE.Vector3());
  const d = Math.max(s.x, s.y, s.z) * 1.4 || 3000;
  const dir = { iso: [-0.8, -1, 0.8], top: [0, -0.001, 1], side: [0, -1, 0.15], front: [-1, 0, 0.15] }[kind];
  camera.position.copy(c).add(new THREE.Vector3(...dir).normalize().multiplyScalar(d));
  controls.target.copy(c); controls.update();
}
document.querySelectorAll('[data-v]').forEach(b => b.onclick = () => setView(b.dataset.v));

// ---------- 로드 ----------
const man = await loadManifest();
banner(man);
const stlLoader = new STLLoader();
const gltfLoader = new GLTFLoader(); gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const dracoLoader = new DRACOLoader(); dracoLoader.setDecoderPath('./vendor/three/libs/draco/gltf/'); gltfLoader.setDRACOLoader(dracoLoader);
const T0 = performance.now();
window.__loadStats = { firstMeshMs: null, defaultDoneMs: null, bytes: 0, parts: 0 };

function groupFor(p) {
  if (p.seat == null || !['seat', 'bracket'].includes(p.category)) return world;
  const k = p.seat;
  if (!seatGroups.has(k)) { const g = new THREE.Group(); g.userData.baseX = 0; world.add(g); seatGroups.set(k, g); }
  return seatGroups.get(k);
}

// ---- 진행률 ----
const prog = { need: 0, got: 0, active: 0 };
function showProg() {
  const el = $('loading');
  if (!prog.active) { el.innerHTML = ''; return; }
  const pct = prog.need ? Math.min(100, Math.round(prog.got / prog.need * 100)) : 0;
  el.innerHTML = `불러오는 중 ${(prog.got / 1e6).toFixed(1)} / ${(prog.need / 1e6).toFixed(1)} MB (${pct}%)<div class="bar"><i style="width:${pct}%"></i></div>`;
}
async function fetchBuf(url, expected) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status + ' ' + url);
  const reader = r.body && r.body.getReader ? r.body.getReader() : null;
  if (!reader) { const b = await r.arrayBuffer(); prog.got += b.byteLength; window.__loadStats.bytes += b.byteLength; showProg(); return b; }
  const chunks = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; prog.got += value.length; window.__loadStats.bytes += value.length; showProg(); }
  const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}
function bake(root) {   // GLB(양자화) → 월드 좌표 float32 지오메트리
  root.updateMatrixWorld(true);
  let mesh = null; root.traverse(o => { if (!mesh && o.isMesh) mesh = o; });
  const g = mesh.geometry, pa = g.attributes.position, n = pa.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = pa.getX(i); arr[i * 3 + 1] = pa.getY(i); arr[i * 3 + 2] = pa.getZ(i); }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.BufferAttribute(arr, 3)); ng.setIndex(g.index);
  ng.applyMatrix4(mesh.matrixWorld);
  return ng;
}
async function fetchGeometry(p) {
  if (p.glb) {
    const buf = await fetchBuf(man.base + p.glb, p.glb_size);
    const gltf = await new Promise((res, rej) => gltfLoader.parse(buf, '', res, rej));
    if (p.rich) return gltf;    // 고정밀 GLB: 재질·노드 그대로
    const g = bake(gltf.scene);
    return p.category === 'seat' ? toCreasedNormals(g, Math.PI / 5) : g;   // 시트는 곡면이라 30° 이하 모서리만 부드럽게
  }
  const buf = await fetchBuf(man.base + p.file, p.size_bytes);
  return stlLoader.parse(buf);
}
const sizeOf = (p) => p.glb_size || p.size_bytes || 0;

// ---- 부품(Item) 생성: 지오메트리는 필요할 때 로드 ----
for (const p of man.parts) {
  const cat = CAT[p.category] ? p.category : 'other';
  const mat = new THREE.MeshStandardMaterial({
    color: CAT[cat].color, metalness: cat === 'seat' ? 0.05 : 0.1, roughness: CAT[cat].rough ?? 0.75, side: THREE.DoubleSide, flatShading: cat !== 'seat' && !p.rich,
    transparent: true, opacity: CAT[cat].opacity ?? 1, clippingPlanes: [], depthWrite: (CAT[cat].opacity ?? 1) >= 1,
  });
  const mesh = p.rich ? new THREE.Group() : new THREE.Mesh(new THREE.BufferGeometry(), mat);
  if (p.rich) mesh.material = mat;   // UI 코드 호환용(투명도 슬라이더는 고정밀 GLB 에는 적용 안 됨)
  mesh.visible = false;
  groupFor(p).add(mesh);
  const it = { part: p, mesh, cat, loaded: false, want: !p.hidden, promise: null };
  it.load = () => it.promise ||= (async () => {
    prog.need += sizeOf(p); prog.active++; showProg();
    try {
      const res = await fetchGeometry(p);
      if (p.rich) { it.mesh.add(res.scene); it.gltf = res; it.nodes = {}; res.scene.traverse(o => { if (o.name) it.nodes[o.name] = o; }); buildNodeUI(it); }
      else it.mesh.geometry = res;
      it.loaded = true;
      window.__loadStats.parts++;
      if (window.__loadStats.firstMeshMs == null) window.__loadStats.firstMeshMs = Math.round(performance.now() - T0);
      if (it.want) it.mesh.visible = true;
    } catch (e) { console.error('load', p.id, e); $('loading').textContent = '불러오기 실패: ' + p.name; }
    finally { prog.active--; showProg(); }
  })();
  items.push(it);
  if (!p.hidden) bounds.union(new THREE.Box3(new THREE.Vector3(...p.bbox_min), new THREE.Vector3(...p.bbox_max)));
}
// 고정밀 GLB 노드 피벗 조작 UI (이름에 pivot/tilt/head/swivel/recline/arm/rotate 가 들어간 노드)
function buildNodeUI(it) {
  const names = Object.keys(it.nodes).filter(n => /pivot|tilt|head|swivel|recline|arm|rotate|seat_back|back/i.test(n));
  if (!names.length) return;
  const box = document.createElement('div'); box.className = 'node-ui';
  box.innerHTML = `<b>${it.part.name} 노드 조작</b>` + names.map((n, i) => `<div class="row"><span class="n" title="${n}">${n}</span><select data-i="${i}"><option>X</option><option>Y</option><option selected>Z</option></select><input type="range" min="-180" max="180" value="0" data-i="${i}"><span class="dim" data-v="${i}">0°</span></div>`).join('');
  box.querySelectorAll('input[type=range]').forEach(r => {
    const node = it.nodes[names[+r.dataset.i]], base = node.rotation.clone(), sel = box.querySelector(`select[data-i="${r.dataset.i}"]`);
    r.oninput = () => { node.rotation.copy(base); node.rotation[sel.value.toLowerCase()] += r.value * Math.PI / 180; box.querySelector(`[data-v="${r.dataset.i}"]`).textContent = r.value + '°'; };
    sel.onchange = r.oninput;
  });
  $('parts').prepend(box);
}
function setShow(it, v) {
  it.want = v;
  if (v && !it.loaded) { it.mesh.visible = false; it.load(); } else it.mesh.visible = v && it.loaded;
}
const ensure = (ids) => Promise.all(ids.map(id => items.find(i => i.part.id === id)?.load()));
if (bounds.isEmpty()) bounds.set(new THREE.Vector3(0, -750, 0), new THREE.Vector3(3000, 750, 1200));
setView('iso');
// 기본 표시 그룹만 먼저(작은 것부터) 6개씩 병렬 로드
(async () => {
  const q = items.filter(i => !i.part.hidden).sort((a, b) => sizeOf(a.part) - sizeOf(b.part));
  let k = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (k < q.length) await q[k++].load(); }));
  window.__loadStats.defaultDoneMs = Math.round(performance.now() - T0); window.__loadDone = true;
})();

// ---------- 부품 패널 ----------
const partsEl = $('parts');
for (const c of Object.keys(CAT)) {
  const its = items.filter(i => i.cat === c); if (!its.length) continue;
  const head = document.createElement('div');
  head.innerHTML = `<div class="row" style="margin-top:6px"><label style="margin:0;flex:1"><input type="checkbox" ${its.every(i => i.part.hidden) ? '' : 'checked'}> <span class="sw" style="background:#${CAT[c].color.toString(16)}"></span> <b>${CAT[c].name}</b></label>
    <input type="range" min="5" max="100" value="${Math.round((CAT[c].opacity ?? 1) * 100)}" title="투명도"></div>`;
  const [chk, rng] = [head.querySelector('input[type=checkbox]'), head.querySelector('input[type=range]')];
  partsEl.appendChild(head);
  const subs = [];
  for (const it of its) {
    const hideDef = !!it.part.hidden;
    const row = document.createElement('div'); row.className = 'part-row';
    row.innerHTML = `<input type="checkbox" ${hideDef ? '' : 'checked'}><span class="n" title="${it.part.name}">${it.part.name}${hideDef ? ' (원본/단품, 켜서 보기)' : ''}</span><input type="range" min="5" max="100" value="${Math.round((CAT[it.cat].opacity ?? 1) * 100)}" style="width:70px" title="투명도">`;
    const [c1, r1] = row.querySelectorAll('input');
    c1.onchange = () => setShow(it, c1.checked);
    r1.oninput = () => it.mesh.material.opacity = r1.value / 100;
    row.ondblclick = () => { const q = it.part; controls.target.set(...q.bbox_min.map((x, i) => (x + q.bbox_max[i]) / 2)); };
    partsEl.appendChild(row); subs.push([c1, r1, it]);
  }
  chk.onchange = () => subs.forEach(([c1, , it]) => { c1.checked = chk.checked; setShow(it, chk.checked); });
  rng.oninput = () => subs.forEach(([, r1, it]) => { r1.value = rng.value; it.mesh.material.opacity = rng.value / 100; });
}
if (!items.length) partsEl.innerHTML = '<p class="dim">표시할 부품이 없습니다.</p>';

// ---------- 시트 슬라이드 ----------
const seatsEl = $('seats');
const keys = [...seatGroups.keys()].sort();
if (!keys.length) seatsEl.innerHTML = '<p class="dim">시트 부품이 없습니다.</p>';
for (const k of keys) {
  const g = seatGroups.get(k);
  const row = document.createElement('div');
  row.innerHTML = `<div class="row"><b style="width:56px">${k ? '시트 ' + k : '시트'}</b><input type="range" min="-1000" max="1000" step="5" value="0"><input type="number" value="0" step="5" style="width:70px" title="mm"></div>`;
  const [r, n] = row.querySelectorAll('input');
  const set = (v) => { v = Math.max(-1000, Math.min(1000, +v || 0)); r.value = n.value = v; g.position.x = v; };
  r.oninput = () => set(r.value); n.onchange = () => set(n.value);
  seatsEl.appendChild(row);
}
if (keys.length) { const b = document.createElement('button'); b.textContent = '모두 0으로'; b.onclick = () => seatsEl.querySelectorAll('input[type=number]').forEach(n => { n.value = 0; n.onchange(); }); seatsEl.appendChild(b); }
seatsEl.insertAdjacentHTML('beforeend', '<p class="dim">+X = 차량 앞쪽 방향(mm). 시트 상·하부가 함께 이동합니다.</p>');

// ---------- 단면 ----------
const AX = { x: 0, y: 1, z: 2 };
function updClip() {
  const on = $('clipOn').checked, a = $('clipAxis').value, i = AX[a];
  const w = new THREE.Box3().copy(bounds);
  $('clipPos').min = Math.floor(w.min.getComponent(i)); $('clipPos').max = Math.ceil(w.max.getComponent(i));
  const n = new THREE.Vector3(); n.setComponent(i, $('clipFlip').checked ? 1 : -1);
  clipPlane.normal.copy(n);
  const v = +$('clipPos').value;
  // plane: n·p + c = 0 → p_i = v  → c = -n_i * v
  clipPlane.constant = -n.getComponent(i) * v;
  $('clipVal').textContent = `${a.toUpperCase()}=${fmt(v)} mm`;
  items.forEach(it => it.mesh.material.clippingPlanes = on ? [clipPlane] : []);
}
$('clipAxis').onchange = () => { const i = AX[$('clipAxis').value]; $('clipPos').min = Math.floor(bounds.min.getComponent(i)); $('clipPos').max = Math.ceil(bounds.max.getComponent(i)); $('clipPos').value = Math.round((+$('clipPos').min + +$('clipPos').max) / 2); updClip(); };
$('clipOn').onchange = $('clipFlip').onchange = $('clipPos').oninput = updClip;
$('clipAxis').onchange();

// ---------- 측정 ----------
let measuring = false, pts = [];
const mGroup = new THREE.Group(); scene.add(mGroup);
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
$('measureBtn').onclick = () => { measuring = !measuring; $('measureBtn').classList.toggle('on', measuring); $('measureBtn').textContent = measuring ? '측정 모드 끄기' : '측정 모드 켜기'; renderer.domElement.style.cursor = measuring ? 'crosshair' : ''; if (!measuring) hud(''); else hud('첫 번째 점을 클릭하세요'); };
$('measureClr').onclick = clearM;
function hud(t) { $('hud').textContent = t; }
function clearM() { pts = []; mGroup.clear(); hud(measuring ? '첫 번째 점을 클릭하세요' : ''); }
function dot(p) {
  const r = Math.max(bounds.getSize(new THREE.Vector3()).length() / 400, 4);
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff3366, depthTest: false }));
  m.position.copy(p); m.renderOrder = 10; mGroup.add(m);
}
let down = null;
renderer.domElement.addEventListener('pointerdown', e => down = [e.clientX, e.clientY]);
renderer.domElement.addEventListener('pointerup', e => {
  if (!measuring || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const clipOn = $('clipOn').checked;
  const hits = ray.intersectObjects(items.filter(i => i.mesh.visible).map(i => i.mesh), false)
    .filter(h => !clipOn || clipPlane.distanceToPoint(h.point) >= 0);
  if (!hits.length) return;
  if (pts.length >= 2) clearM();
  pts.push(hits[0].point.clone()); dot(hits[0].point);
  if (pts.length === 1) hud('두 번째 점을 클릭하세요');
  else {
    const [a, b] = pts; const d = b.clone().sub(a);
    mGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xff3366, depthTest: false })));
    hud(`거리 ${fmt(a.distanceTo(b))} mm  (ΔX ${fmt(d.x)}, ΔY ${fmt(d.y)}, ΔZ ${fmt(d.z)})`);
  }
});

(function loop(now) { requestAnimationFrame(loop); frameHooks.forEach(f => f(now || performance.now())); controls.update(); renderer.render(scene, camera); })();
initAssembly({ scene, camera, controls, items, seatGroups, man, frameHooks, ensure, modes }).then(() => initIngress({ scene, camera, controls, items, seatGroups, man, frameHooks, ensure, modes })).catch(e => console.error('assembly/ingress', e));
window.__viewer = { scene, camera, controls, items, seatGroups, THREE };
