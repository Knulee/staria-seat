// 절곡 순서 모드: 06 G3 bend_steps(평판 → 단계별 판·펀치·V다이·백게이지). 레이저 컷 후 절곡만 하는 공정 시뮬레이션. 지연 로드.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeIO = (x) => x * x * (3 - 2 * x);

export async function initBend(ctx) {
  const { scene, camera, controls, items, man, frameHooks, modes } = ctx;
  let data;
  try { const r = await fetch(man.base + 'bend_steps.json', { cache: 'no-cache' }); if (!r.ok) return; data = await r.json(); } catch (e) { return; }
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const cache = new Map();
  const geo = (f) => !f ? Promise.resolve(null) : cache.get(f) || (cache.set(f, (async () => {
    const buf = await (await fetch(man.base + f)).arrayBuffer();
    const gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
    gltf.scene.updateMatrixWorld(true); let mesh = null; gltf.scene.traverse(o => { if (!mesh && o.isMesh) mesh = o; });
    const g = mesh.geometry, pa = g.attributes.position, arr = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) { arr[i * 3] = pa.getX(i); arr[i * 3 + 1] = pa.getY(i); arr[i * 3 + 2] = pa.getZ(i); }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.BufferAttribute(arr, 3)); ng.setIndex(g.index); ng.applyMatrix4(mesh.matrixWorld);
    return ng;
  })()), cache.get(f));

  // ---------- UI ----------
  const sec = document.createElement('details'); sec.open = true; sec.id = 'bendSec';
  sec.innerHTML = `<summary>🛠 절곡 순서 (G5 · 레이저 → 절곡만)</summary><div>
    <button id="bendMode">▶ 절곡 순서 모드 켜기</button>
    <p class="dim" id="bendNote"></p>
    <div id="bendOpts" hidden>
      <div class="row"><span class="dim" style="width:48px">부품</span><select id="bendPart"></select></div>
      <ol id="bendList"></ol>
      <div id="bendInfo" style="font-size:12px"></div>
    </div></div>`;
  let internal = document.getElementById('internalSec');
  if (!internal) { internal = document.createElement('details'); internal.id = 'internalSec'; internal.innerHTML = '<summary>⚙ 내부 검증 (기본 숨김)</summary><div id="internalBody"></div>'; $('side').appendChild(internal); }
  sec.open = false; $('internalBody').appendChild(sec);   // 절곡 순서 시뮬레이션은 내부 검증 항목으로(메뉴 맨 뒤, 접힘)
  $('bendNote').textContent = data.process + ' · ' + [data.material, data.t && data.t + 'T', data.Ri != null && 'Ri' + data.Ri].filter(Boolean).join(' ') + ' · 06 ' + data.rev + ' 단계 데이터(시제작 위치 맞춤 전용 · 강도 미달)';
  const dock = document.createElement('div'); dock.id = 'bendDock'; dock.className = 'asmdock2'; dock.hidden = true;
  dock.innerHTML = `<div class="asm-ctl"><button id="bPrev" title="이전 단계">⏮</button><button id="bPlay" title="재생/일시정지">▶</button><button id="bNext" title="다음 단계">⏭</button>
    <input type="range" id="bScrub" min="0" max="1000" value="0" aria-label="타임라인"><select id="bSpeed" aria-label="속도"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div>`;
  $('view').appendChild(dock);
  $('bendPart').innerHTML = Object.entries(data.parts).map(([k, v]) => `<option value="${k}">${v.label} (${k})</option>`).join('');

  const mPlate = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, metalness: 0.55, roughness: 0.45, flatShading: true, side: THREE.DoubleSide, transparent: true });
  const mats = { prev: mPlate.clone(), cur: mPlate.clone(),
    punch: new THREE.MeshStandardMaterial({ color: 0xff8a00, metalness: 0.3, roughness: 0.5, flatShading: true, side: THREE.DoubleSide }),
    die: new THREE.MeshStandardMaterial({ color: 0x3b82f6, metalness: 0.3, roughness: 0.5, flatShading: true, side: THREE.DoubleSide }),
    gauge: new THREE.MeshStandardMaterial({ color: 0xe03030, metalness: 0.2, roughness: 0.5, flatShading: true, side: THREE.DoubleSide }) };
  const root = new THREE.Group(); root.visible = false; scene.add(root);
  const mesh = {}; for (const k of ['prev', 'cur', 'punch', 'die', 'gauge']) { mesh[k] = new THREE.Mesh(new THREE.BufferGeometry(), mats[k]); mesh[k].visible = false; root.add(mesh[k]); }

  let on = false, playing = false, t = 0, part = null, T = 0, starts = [], saved = null, lastIdx = -1, camTween = null, geoms = null;
  const D0 = 1.6, DS = 3.4;
  const baseCats = new Set(['rail', 'rail_small', 'fixed_used', 'fixed_unused']);

  async function loadPart(pid) {
    part = data.parts[pid]; T = D0 + part.steps.length * DS; starts = [0, ...part.steps.map((_, i) => D0 + i * DS)];
    const files = [part.plate0, ...part.steps.flatMap(s => Object.values(s.files))].filter(Boolean);
    const info = $('bendInfo'); info.textContent = '불러오는 중…';
    geoms = {}; await Promise.all(files.map(async f => { geoms[f] = await geo(f); }));
    $('bendList').innerHTML = `<li>평판 — 레이저 컷 상태 (00)</li>` + part.steps.map(s => `<li>절곡 ${s.order} · ${s.key} · ${s.ang}°</li>`).join('');
    [...$('bendList').children].forEach((li, i) => li.onclick = () => { playing = false; $('bPlay').textContent = '▶'; t = i === 0 ? 0 : D0 + i * DS - 0.001 - (DS * 0.0); seek(i === 0 ? 0 : D0 + (i - 1) * DS + DS * 0.99); });
  }
  const seek = (v) => { t = clamp(v, 0, T); render(); };
  async function enter() {
    modes.forEach(m => m.on() && m.leave());
    const mb = $('bendMode'); mb.textContent = '불러오는 중…'; mb.disabled = true;
    try { await loadPart($('bendPart').value); } finally { mb.disabled = false; }
    saved = items.map(it => ({ it, vis: it.mesh.visible, op: it.mesh.material.opacity, dw: it.mesh.material.depthWrite }));
    for (const it of items) { const ok = baseCats.has(it.cat); it.mesh.visible = ok && it.loaded; if (ok) { it.mesh.material.opacity = 0.3; it.mesh.material.depthWrite = false; } }
    on = true; root.visible = true; dock.hidden = false; $('bendOpts').hidden = false; $('bendMode').textContent = '■ 절곡 순서 모드 끄기'; $('bendMode').classList.add('on');
    t = 0; lastIdx = -1; render();
  }
  function leave() {
    playing = false; $('bPlay').textContent = '▶'; on = false; root.visible = false; dock.hidden = true; $('bendOpts').hidden = true;
    for (const s of saved) { s.it.mesh.visible = s.vis; s.it.mesh.material.opacity = s.op; s.it.mesh.material.depthWrite = s.dw; }
    $('bendMode').textContent = '▶ 절곡 순서 모드 켜기'; $('bendMode').classList.remove('on');
  }
  modes.push({ name: 'bend', on: () => on, leave });
  $('bendMode').onclick = () => on ? leave() : enter();
  $('bendPart').onchange = async () => { if (!on) return; playing = false; await loadPart($('bendPart').value); t = 0; lastIdx = -1; render(); };
  $('bPlay').onclick = () => { if (t >= T - 0.01) t = 0; playing = !playing; $('bPlay').textContent = playing ? '⏸' : '▶'; };
  const stepIndex = () => { let c = 0; starts.forEach((s, i) => { if (t >= s) c = i; }); return c; };
  $('bPrev').onclick = () => { playing = false; $('bPlay').textContent = '▶'; const c = stepIndex(); seek(c <= 1 ? 0 : D0 + (c - 2) * DS + DS * 0.99); };
  $('bNext').onclick = () => { playing = false; $('bPlay').textContent = '▶'; const c = stepIndex(); seek(c === 0 ? D0 + DS * 0.99 : Math.min(T, D0 + c * DS + DS * 0.99)); };
  $('bScrub').oninput = () => { playing = false; $('bPlay').textContent = '▶'; seek($('bScrub').value / 1000 * T); };

  const ds = (g, k) => { mesh[k].geometry = g || new THREE.BufferGeometry(); mesh[k].visible = !!g; };
  function render() {
    if (!on || !part) return;
    const c = stepIndex(), N = part.steps.length;
    const info = $('bendInfo');
    if (c === 0) {
      ds(geoms[part.plate0], 'cur'); mats.cur.opacity = 1; ['prev', 'punch', 'die', 'gauge'].forEach(k => { mesh[k].visible = false; });
      info.innerHTML = `<b>평판 — 레이저 컷 상태 (00_plate)</b><br>${data.material || ''} ${data.t || ''}T. 이후 ${N}회 절곡만 수행합니다(레이저 → 절곡만).`;
      if (lastIdx !== c) tween(plateCenter(part.plate0)); lastIdx = c; $('bScrub').value = Math.round(t / T * 1000); mark(c); return;
    }
    const s = part.steps[c - 1], u = clamp((t - starts[c]) / DS);
    const prevFile = c === 1 ? part.plate0 : part.steps[c - 2].files.plate;
    const dir = s.die_c && s.punch_c ? new THREE.Vector3(...s.punch_c).sub(new THREE.Vector3(...s.die_c)).normalize() : new THREE.Vector3(0, 0, -1);
    const off = u < 0.35 ? 90 : u < 0.65 ? 90 * (1 - easeIO((u - 0.35) / 0.3)) : u < 0.75 ? 0 : 90 * easeIO((u - 0.75) / 0.25);
    ds(geoms[prevFile], 'prev'); ds(geoms[s.files.plate], 'cur');
    const swap = clamp((u - 0.65) / 0.1);
    mats.prev.opacity = 1 - swap; mats.cur.opacity = swap; mesh.prev.visible = swap < 1; mesh.cur.visible = swap > 0;
    ds(geoms[s.files.die], 'die'); ds(geoms[s.files.punch], 'punch'); mesh.punch.position.copy(dir.clone().multiplyScalar(off));
    const touching = u < 0.25 && s.files.stop;
    ds(geoms[touching ? s.files.stop : s.files.gauge], 'gauge'); mesh.gauge.visible = !!(touching || (u < 0.7 && s.files.gauge));
    const bad = s.worst_max > 0;
    const phase = u < 0.25 ? '① 백게이지 접촉(판 위치 결정)' : u < 0.35 ? '② 백게이지 후퇴' : u < 0.65 ? '③ 펀치 하강(절곡 행정)' : u < 0.75 ? '④ 절곡 완료·유지' : '⑤ 펀치 복귀';
    info.innerHTML = `<b>절곡 ${s.order}/${N} · ${s.key} · ${s.ang}°</b> <span class="dim">${phase}</span><br>
      판 폭 ${s.width} mm · tf ${s.tf} mm <span class="dim">(steps.json)</span> · 백게이지 ${s.gauge} mm<br>
      ${data.tooling.punch} · ${data.tooling.die} · 내측 R ${data.Ri ?? '—'} · ${data.material || ''} ${data.t || ''}T<br>
      <span class="${bad ? 'warn-t' : ''}">${bad ? `⚠ 간섭 최대 ${s.worst_max} (각도 ${s.bad_angles.join(', ')}°)` : `공구·판 간섭 없음 (각도 ${s.samples.length}점 검사, 0~${s.samples[s.samples.length - 1]}°)`}</span><br>
      <span class="dim">공구는 ${data.tooling.source} 기준 · 전체 차량 좌표(mm)</span>`;
    if (lastIdx !== c) tween(s.die_c || plateCenter(prevFile));
    lastIdx = c; $('bScrub').value = Math.round(t / T * 1000); mark(c);
  }
  function plateCenter(f) { const g = geoms[f]; if (!g) return [1700, 400, 40]; g.computeBoundingBox(); return g.boundingBox.getCenter(new THREE.Vector3()).toArray(); }
  const mark = (c) => [...$('bendList').children].forEach((li, i) => li.classList.toggle('cur', i === c));
  function tween(tg) {
    const T3 = new THREE.Vector3(...tg);
    camTween = { t0: performance.now(), p0: camera.position.clone(), g0: controls.target.clone(), p1: T3.clone().add(new THREE.Vector3(-380, -520, 320)), g1: T3 };
  }
  controls.addEventListener('start', () => { camTween = null; });
  let last = performance.now();
  frameHooks.push((now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (camTween) { const a = easeIO(clamp((now - camTween.t0) / 1100)); camera.position.lerpVectors(camTween.p0, camTween.p1, a); controls.target.lerpVectors(camTween.g0, camTween.g1, a); if (a >= 1) camTween = null; }
    if (on && playing) { t += dt * +$('bSpeed').value; if (t >= T) { t = T; playing = false; $('bPlay').textContent = '▶'; } render(); }
  });
  window.__bend = { get on() { return on; }, enter, seek, get T() { return T; }, get part() { return part; }, render };
}
