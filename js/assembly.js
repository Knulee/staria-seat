// 조립 순서 시뮬레이션: assembly_sequence.json 을 읽어 시간축(t) 기반으로 장면 상태를 계산한다.
import * as THREE from 'three';
import { fmt } from './common.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeIO = (x) => x * x * (3 - 2 * x);
const $ = (id) => document.getElementById(id);

export async function initAssembly(ctx) {
  const { scene, camera, controls, items, seatGroups, man, frameHooks, ensure, modes } = ctx;
  let seq;
  try {
    const r = await fetch(man.base + 'assembly_sequence.json', { cache: 'no-cache' });
    if (!r.ok) return;
    seq = await r.json();
  } catch (e) { return; }

  const byId = new Map(items.map(i => [i.part.id, i]));
  const baseSet = new Set(seq.base_parts);
  const stepParts = new Set(seq.steps.flatMap(s => s.parts.map(p => p.id)));
  const sweepIds = new Set(Object.values(seq.rotation.sweeps || {}).flatMap(o => Object.values(o)));
  const centerOf = (id) => { const p = byId.get(id).part; return new THREE.Vector3(...p.bbox_min.map((v, i) => (v + p.bbox_max[i]) / 2)); };

  // ---------- 타임라인 ----------
  let T = 0;
  for (const s of seq.steps) {
    s.nb = s.bolts.reduce((a, b) => a + b.at.length, 0);
    s.partDur = s.parts.length ? 1.6 : 0.2;
    s.boltDur = 1.0; s.stag = 0.16;
    s.boltPhase = s.nb ? s.boltDur + (s.nb - 1) * s.stag : 0;
    s.dur = s.duration || (s.partDur + s.boltPhase + 0.7);
    s.s = T; T += s.dur; s.e = T;
  }

  // ---------- 볼트 모델(임시: 원통 + 육각 머리) ----------
  const boltRoot = new THREE.Group(); boltRoot.visible = false; scene.add(boltRoot);
  const mBolt = () => new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.6, roughness: 0.4, flatShading: true });
  const mNut = () => new THREE.MeshStandardMaterial({ color: 0xc9b25a, metalness: 0.5, roughness: 0.5, flatShading: true });
  const mWash = () => new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.6, roughness: 0.35, flatShading: true });
  const zcyl = (rt, h, seg, y0) => { const g = new THREE.CylinderGeometry(rt, rt, h, seg); g.rotateX(Math.PI / 2); g.translate(0, 0, y0 + h / 2); return g; };
  const hexR = (af) => af / Math.sqrt(3);
  const bolts = [];
  let order = 0;
  let built = false;
  function buildBolts() {
    if (built) return; built = true;
    const geo = (id) => { const it = id && byId.get(id); return it ? it.mesh.geometry : null; };
    const zext = (g) => { g.computeBoundingBox(); return g.boundingBox; };
    const mk = (g, mat) => new THREE.Mesh(g, mat);
    seq.steps.forEach((s, si) => {
      let k = 0;
      for (const bs of s.bolts) {
        const F = seq.fasteners[bs.fastener];
        if (seq.real_fasteners && F.bolt && geo(F.bolt)) {
          for (const [idx, at] of bs.at.entries()) {
            const g = new THREE.Group(); g.position.set(at[0], at[1], at[2]);
            if (bs.tilts) g.rotation.y = bs.tilts[idx] * Math.PI / 180;   // 링너트 경사(51°)
            const hg = new THREE.Group(); hg.position.z = bs.inner_dz || 0; g.add(hg);
            const gsp = geo(F.spacer); if (gsp) { const sc = ((bs.spacer_t && bs.spacer_t[idx]) || zext(gsp).max.z) / zext(gsp).max.z, sm = mk(gsp, mWash()); sm.scale.z = sc; sm.position.z = -zext(gsp).max.z * sc; g.add(sm); }
            const gw = geo(F.washer), gn = geo(F.nut), gw2 = geo(F.washer2) || gw;
            const wt = gw ? zext(gw).max.z : 0, nh = gn ? zext(gn).max.z : 0, wt2 = gw2 ? zext(gw2).max.z : 0;
            const washer = gw ? mk(gw, mWash()) : null;
            const blen = bs.bolt_len && bs.bolt_len[idx], bg = (blen && F.bolt_lens && geo(F.bolt_lens[String(blen)])) || geo(F.bolt);
            const bolt = new THREE.Group(); bolt.add(mk(bg, mBolt())); bolt.userData.baseZ = wt;
            const zb = (bs.stack_bottom_z ?? 0) - at[2];
            const washer2 = gw2 && gn ? mk(gw2, mWash()) : null;
            let nut = null;
            if (gn) { nut = new THREE.Group(); const nm = mk(gn, mNut()); nm.rotation.x = Math.PI; nut.add(nm); }   // 뒤집어 아래에서 체결
            if (washer2) { washer2.userData.baseZ = zb - wt2; }
            if (nut) { nut.userData.baseZ = zb - wt2; }
            bolt.position.z = wt;
            [washer, bolt, washer2, nut].forEach(o => { if (o) hg.add(o); });
            boltRoot.add(g);
            bolts.push({ g, washer, bolt, washer2, nut, si, k: k++, wt, real: true, zb, spec: bs, F });
          }
          continue;
        }
        const f = F.model;
        const L = bs.length || f.length;
        for (const at of bs.at) {
          const g = new THREE.Group(); g.position.set(at[0], at[1], at[2]);
          const wt = bs.washer ? f.washer_t : 0;
          const washer = bs.washer ? new THREE.Mesh(zcyl(f.washer_od / 2, f.washer_t, 24, 0), mWash()) : null;
          const bolt = new THREE.Group();
          const head = new THREE.Mesh(zcyl(hexR(f.head_af), f.head_h, 6, wt), mBolt());
          const shank = new THREE.Mesh(zcyl(f.d / 2, L, 16, wt - L), mBolt());
          bolt.add(head, shank);
          let nut = null;
          if (bs.nut) { nut = new THREE.Mesh(zcyl(hexR(f.nut_af), f.nut_h, 6, wt - L + 4), mNut()); }
          [washer, bolt, nut].forEach(o => { if (o) g.add(o); });
          boltRoot.add(g);
          bolts.push({ g, washer, bolt, nut, si, k: k++, wt, nutZ: nut ? nut.position.z : 0, spec: bs });
        }
      }
    });
  }
  // 배선 마커
  const markers = (seq.markers || []).map(m => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(22, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff2fa0, depthTest: false, transparent: true, opacity: 0.9 }));
    mesh.position.set(...m.at); mesh.renderOrder = 20; mesh.visible = false; scene.add(mesh); return { id: m.id, mesh };
  });

  // ---------- UI ----------
  const side = $('side');
  const sec = document.createElement('details'); sec.open = true; sec.id = 'asmSec';
  sec.innerHTML = `<summary>🔧 조립 순서 시뮬레이션</summary><div>
    <button id="asmMode">▶ 조립 순서 모드 켜기</button>
    <p class="dim" id="asmNotice"></p>
    <div id="asmOpts" hidden>
      <label><input type="checkbox" id="asmCam" checked> 단계마다 카메라 자동 이동</label>
      <label><input type="checkbox" id="asmInt" checked> 차량 실내 반투명(안쪽 보기)</label>
      <label><input type="checkbox" id="asmGhost"> 이후 부품 반투명으로 보기</label>
      <label><input type="checkbox" id="asmBig" checked> 볼트 크게 보기 (×3)</label>
      <label><input type="checkbox" id="asmExp"> 분해도 (전부 분해 상태)</label>
      <ol id="asmList"></ol>
      <b>2열 시트 회전</b>
      <div class="row"><input type="range" id="asmRot" min="0" max="360" step="1" value="0"><span id="asmRotV" class="dim">0°</span></div>
      <div class="row"><span class="dim">슬라이드</span>
        <select id="asmSlide"><option value="rear">뒤 −100mm</option><option value="neutral" selected>중립 0</option><option value="front">앞 +100mm</option></select></div>
      <div id="asmGap" class="dim"></div>
    </div></div>`;
  side.prepend(sec);
  $('asmNotice').textContent = seq.notice;
  const dock = document.createElement('div'); dock.id = 'asmDock'; dock.hidden = true;
  dock.innerHTML = `<div class="asm-text"><b id="asmTitle"></b><div id="asmDesc"></div><div id="asmSpec"></div></div>
    <div class="asm-ctl"><button id="asmPrev" title="이전 단계">⏮</button><button id="asmPlay" title="재생/일시정지">▶</button><button id="asmNext" title="다음 단계">⏭</button>
      <input type="range" id="asmScrub" min="0" max="1000" value="0" aria-label="타임라인">
      <select id="asmSpeed" aria-label="속도"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></div>`;
  $('view').appendChild(dock);
  const list = $('asmList');
  seq.steps.forEach((s, i) => { const li = document.createElement('li'); li.textContent = s.title.replace(/^[①-⑨]\s*/, ''); li.onclick = () => { setPlaying(false); seekEnd(i); }; list.appendChild(li); });

  // ---------- 상태 ----------
  let on = false, t = 0, playing = false, saved = null, manualRot = null, lastCur = -2, camTween = null;
  const ui = () => ({ cam: $('asmCam').checked, ghost: $('asmGhost').checked, int: $('asmInt').checked, big: $('asmBig').checked, exp: $('asmExp').checked });
  controls.addEventListener('start', () => { camTween = null; });

  function setPlaying(v) { playing = v; $('asmPlay').textContent = v ? '⏸' : '▶'; }
  function seek(v) { t = clamp(v, 0, T); manualRot = null; render(); }
  function seekEnd(i) { seek(seq.steps[i].e - 0.001); }
  const curIndex = () => { let c = 0; seq.steps.forEach((s, i) => { if (t >= s.s) c = i; }); return c; };

  async function enter() {
    modes.forEach(m => m.on() && m.name !== 'assembly' && m.leave());
    const mb = $('asmMode'); mb.textContent = '부품 불러오는 중…'; mb.disabled = true;
    const need = [...seq.base_parts, ...seq.steps.flatMap(s => s.parts.map(p => p.id)), ...Object.values(seq.rotation.sweeps || {}).flatMap(o => Object.values(o)), ...(seq.fastener_ids || []), ...(seq.wire_parts || [])];
    try { await ensure(need); } finally { mb.disabled = false; }
    buildBolts();
    saved = items.map(it => ({ it, vis: it.mesh.visible, op: it.mesh.material.opacity, em: it.mesh.material.emissive.getHex(), dw: it.mesh.material.depthWrite, col: it.mesh.material.color.getHex() }));
    saved.groups = [...seatGroups.values()].map(g => [g, g.position.x]);
    seatGroups.forEach(g => { g.position.x = 0; });
    on = true; boltRoot.visible = true; dock.hidden = false; $('asmOpts').hidden = false;
    $('asmMode').textContent = '■ 조립 순서 모드 끄기'; $('asmMode').classList.add('on');
    lastCur = -2; t = 0; manualRot = null; render();
  }
  function leave() {
    setPlaying(false); on = false; boltRoot.visible = false; dock.hidden = true; $('asmOpts').hidden = true;
    markers.forEach(m => { m.mesh.visible = false; });
    for (const s of saved) {
      const m = s.it.mesh; m.matrixAutoUpdate = true; m.position.set(...(s.it.part.layout_shift || [0, 0, 0])); m.rotation.set(0, 0, 0); m.updateMatrix();
      m.visible = s.vis; m.material.opacity = s.op; m.material.emissive.setHex(s.em); m.material.depthWrite = s.dw; m.material.color.setHex(s.col);
    }
    saved.groups.forEach(([g, x]) => { g.position.x = x; });
    $('asmMode').textContent = '▶ 조립 순서 모드 켜기'; $('asmMode').classList.remove('on');
    $('hud').textContent = '';
  }
  modes.push({ name: 'assembly', on: () => on, leave });
  $('asmMode').onclick = () => on ? leave() : enter();
  $('asmPlay').onclick = () => { if (t >= T - 0.01) { seek(0); } manualRot = null; setPlaying(!playing); };
  $('asmPrev').onclick = () => { setPlaying(false); const c = curIndex(); if (c === 0) seek(0); else seekEnd(c - 1); };
  $('asmNext').onclick = () => { setPlaying(false); const c = curIndex(); seekEnd(t < seq.steps[c].e - 0.01 ? c : Math.min(c + 1, seq.steps.length - 1)); };
  $('asmScrub').oninput = () => { setPlaying(false); seek($('asmScrub').value / 1000 * T); };
  ['asmGhost', 'asmBig', 'asmExp', 'asmInt'].forEach(id => $(id).onchange = () => render());
  $('asmRot').oninput = () => { setPlaying(false); manualRot = +$('asmRot').value; render(); };
  $('asmSlide').onchange = () => render();

  // ---------- 행렬 ----------
  const _m = new THREE.Matrix4(), _a = new THREE.Matrix4(), _b = new THREE.Matrix4(), _c = new THREE.Matrix4();
  function partMatrix(spec, e, ctr, rotDeg, pivot) {
    const ex = spec.explode || [0, 0, 0];
    const tr = new THREE.Matrix4().makeTranslation(spec.place[0] + ex[0] * (1 - e), spec.place[1] + ex[1] * (1 - e), spec.place[2] + ex[2] * (1 - e));
    const rz = (spec.rotz || 0) * (1 - e) * Math.PI / 180;
    let m = tr;
    if (rz) { _a.makeTranslation(ctr.x, ctr.y, ctr.z); _b.makeRotationZ(rz); _c.makeTranslation(-ctr.x, -ctr.y, -ctr.z); m = tr.multiply(_a).multiply(_b).multiply(_c); }
    if (rotDeg && pivot) {
      const R = new THREE.Matrix4().makeTranslation(pivot[0], pivot[1], 0).multiply(new THREE.Matrix4().makeRotationZ(rotDeg * Math.PI / 180)).multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], 0));
      m = R.multiply(m);
    }
    return m;
  }

  // ---------- 렌더 (t → 장면) ----------
  function render() {
    if (!on) return;
    const o = ui(), cur = curIndex(), S = seq.steps[cur];
    const lastStepActive = t < S.e;   // 현재 단계 진행 중이면 강조
    // 회전각
    const rotStep = seq.steps.find(s => s.rotate);
    let theta = 0;
    if (rotStep && t >= rotStep.s) theta = clamp((t - rotStep.s) / (rotStep.dur - 0.6)) * 360;
    if (manualRot != null) theta = manualRot;
    $('asmRot').value = Math.round(theta); $('asmRotV').textContent = Math.round(theta) + '°';
    const seatSets = { L: new Set(seq.rotation.left), R: new Set(seq.rotation.right) };

    for (const it of items) {
      const id = it.part.id;
      if (baseSet.has(id)) { it.mesh.visible = true; setMat(it, o.int && it.part.category === 'interior' ? 0.18 : 1, false); it.mesh.matrixAutoUpdate = false; it.mesh.matrix.identity(); continue; }
      if (!stepParts.has(id) && !sweepIds.has(id)) { it.mesh.visible = false; continue; }
    }
    seq.steps.forEach((s, si) => {
      const u = t - s.s;
      for (const spec of s.parts) {
        const it = byId.get(spec.id); if (!it) continue;
        const shown = o.exp || u >= 0;
        const p = o.exp ? 0 : clamp(u / s.partDur), e = easeOut(p);
        it.mesh.matrixAutoUpdate = false;
        const side = seatSets.L.has(spec.id) ? 'L' : seatSets.R.has(spec.id) ? 'R' : null;
        const rotOn = side && (o.exp ? false : t >= s.s + s.partDur);
        const th = side && (u >= 0) ? theta : 0;
        it.mesh.matrix.copy(partMatrix(spec, e, centerOf(spec.id), th, side ? (((spec.id.endsWith('_upper_trial') || /seat\d_lower$/.test(spec.id)) && seq.rotation.pivots_upper && seq.rotation.pivots_upper[side]) || seq.rotation.pivots[side]) : null));
        const ghost = !shown && o.ghost;
        it.mesh.visible = shown || ghost;
        const xr = s.xray && !o.exp && u >= s.partDur && t < s.e;
        setMat(it, ghost ? 0.12 : xr ? 0.3 : 1, shown && si === cur && lastStepActive && !o.exp);
        if (ghost) it.mesh.matrix.copy(partMatrix({ ...spec, explode: [0, 0, 0] }, 1, centerOf(spec.id), 0, null));
      }
    });
    // 이후 단계에서 다른 부품에 포함되는 부품 숨김(예: G1 하부 시제 모델은 판을 포함)
    seq.steps.forEach(s => { if (s.hide_parts && t >= s.s + s.partDur && !o.exp) s.hide_parts.forEach(id => { const it = byId.get(id); if (it) it.mesh.visible = false; }); });
    // 회전 범위(스윕)
    const showSw = (rotStep && t >= rotStep.s) || o.exp && false;
    const slide = $('asmSlide').value;
    for (const side of ['L', 'R']) {
      for (const [k, id] of Object.entries(seq.rotation.sweeps[side] || {})) {
        const it = byId.get(id); if (!it) continue;
        it.mesh.visible = !!showSw && k === slide; it.mesh.matrixAutoUpdate = true;
        if (it.mesh.visible) { const r = seq.rotation.results[side]?.[k]; it.mesh.material.color.setHex(r && r.intersection_mm3 > 0 ? 0xe03030 : 0xb05fd0); it.mesh.material.opacity = 0.25; it.mesh.material.depthWrite = false; }
      }
    }
    const rs = seq.rotation.results.L?.[slide];
    $('asmGap').textContent = rs ? `회전 반경 ${fmt(rs.radius_mm)} mm · 교차 부피 ${fmt(rs.intersection_mm3)} mm³ (${rs.intersection_mm3 > 0 ? '간섭' : '간섭 없음'})${rs.min_gap_mm != null ? ' · 근접 검사 ' + (rs.min_gap_mm >= 60 ? '상한 60 mm 안에서 접촉 없음' : '최소 간격 ' + fmt(rs.min_gap_mm) + ' mm') : ''}. 공칭 형상 검토이며 실차 확인 필요.` : '';
    // 볼트
    const big = o.big ? 3 : 1;
    for (const b of bolts) {
      const s = seq.steps[b.si], u = t - s.s - s.partDur - b.k * s.stag;
      const q = o.exp ? 0 : clamp(u / s.boltDur);
      const seen = o.exp || u >= 0 || (b.si < cur) || (b.si === cur && u >= 0);
      b.g.visible = seen || (o.ghost && false);
      b.g.scale.setScalar(big);
      if (!b.g.visible) continue;
      if (b.real) {
        const wq = easeOut(clamp(q / 0.25)), be = easeOut(clamp((q - 0.2) / 0.8)), nq = easeOut(clamp((q - 0.55) / 0.45));
        if (b.washer) { b.washer.position.z = 90 * (1 - wq); b.washer.visible = o.exp || q > 0.02 || b.si < cur; }
        b.bolt.position.z = b.wt + 110 * (1 - be); b.bolt.rotation.z = -(1 - be) * Math.PI * 8; b.bolt.visible = o.exp || q > 0.15 || b.si < cur;
        if (b.washer2) { b.washer2.position.z = b.washer2.userData.baseZ - 90 * (1 - nq); b.washer2.visible = o.exp || q > 0.5 || b.si < cur; }
        if (b.nut) { b.nut.position.z = b.nut.userData.baseZ - 90 * (1 - nq); b.nut.rotation.z = (1 - nq) * Math.PI * 6; b.nut.visible = o.exp || q > 0.5 || b.si < cur; }
        const hotR = b.si === cur && lastStepActive && !o.exp;
        b.bolt.children[0].material.emissive.setHex(hotR ? 0xff7a00 : 0x000000);
        continue;
      }
      const wq = easeOut(clamp(q / 0.3)), bq = clamp((q - 0.2) / 0.8), be = easeOut(bq), nq = easeOut(clamp((q - 0.55) / 0.45));
      if (b.washer) b.washer.position.z = 90 * (1 - wq);
      b.bolt.position.z = 110 * (1 - be) + (b.washer ? 0 : 0);
      b.bolt.rotation.z = -(1 - be) * Math.PI * 8;
      if (b.nut) { b.nut.position.z = -90 * (1 - nq); b.nut.rotation.z = (1 - nq) * Math.PI * 6; b.nut.visible = o.exp || q > 0.5 || b.si < cur; }
      if (b.washer) b.washer.visible = o.exp || q > 0.02 || b.si < cur;
      b.bolt.visible = o.exp || q > 0.15 || b.si < cur;
      const hot = b.si === cur && lastStepActive && !o.exp;
      [b.bolt.children[0], b.bolt.children[1]].forEach(m => m.material.emissive.setHex(hot ? 0xff7a00 : 0x000000));
    }
    // 마커
    const wireStep = seq.steps.find(s => s.markers);
    markers.forEach(m => { m.mesh.visible = !!wireStep && (t >= wireStep.s || o.exp); const sc = 1 + 0.25 * Math.sin(t * 6); m.mesh.scale.setScalar(sc); });
    // UI 갱신
    $('asmTitle').textContent = S.title; $('asmDesc').textContent = S.desc;
    const specs = [...new Set(S.bolts.map(b => b.fastener))].map(k => {
      const f = seq.fasteners[k];
      if (f.items) {
        const n = S.bolts.filter(b => b.fastener === k).reduce((a, b) => a + b.at.length, 0);
        const its = f.items.map(i => `${i.desc} [${i.standard}${i.grade ? ' · ' + i.grade : ''}]${i.qty_per > 1 ? ' ×' + i.qty_per : ''}`).join(' + ');
        return `${f.label} ×${n}자리: ${its} · 체결 토크 ${f.torque}${f.assumed ? ' · ⚠ ' + f.assumed_text : ''}`;
      }
      const bl = S.bolts.filter(b => b.fastener === k), n = bl.reduce((a, b) => a + b.at.length, 0);
      const size = f.size.replace('{L}', bl[0].length);
      return `${f.bolt} ${size} ${f.grade} (${f.std}) ×${n} · ${f.washer ? f.washer + ' · ' : ''}${f.nut ? f.nut + ' · ' : ''}체결 토크 ${f.torque}${f.tentative ? ' · KS 부품 확정 전(임시)' : ''}`;
    });
    $('asmSpec').textContent = specs.join(' / ');
    $('asmScrub').value = Math.round(t / T * 1000);
    [...list.children].forEach((li, i) => li.classList.toggle('cur', i === cur));
    if (cur !== lastCur) { lastCur = cur; if (o.cam && S.camera) tweenTo(S.camera); }
  }
  function setMat(it, op, hot) {
    const m = it.mesh.material;
    m.opacity = op; m.depthWrite = op >= 1 && !(it.part.category === 'fixed_unused');
    if (it.part.category === 'fixed_unused') m.opacity = op >= 1 ? 0.35 : op;
    m.emissive.setHex(hot ? 0x2a55c8 : 0x000000);
  }
  function tweenTo(c) {
    camTween = { t0: performance.now(), p0: camera.position.clone(), g0: controls.target.clone(), p1: new THREE.Vector3(...c.pos), g1: new THREE.Vector3(...c.target) };
  }

  // ---------- 프레임 훅 ----------
  let last = performance.now();
  frameHooks.push((now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (camTween) {
      const a = easeIO(clamp((now - camTween.t0) / 1200));
      camera.position.lerpVectors(camTween.p0, camTween.p1, a); controls.target.lerpVectors(camTween.g0, camTween.g1, a);
      if (a >= 1) camTween = null;
    }
    if (!on) return;
    if (playing) { t += dt * +$('asmSpeed').value; manualRot = null; if (t >= T) { t = T; setPlaying(false); } render(); }
    else if (markers.length && markers[0].mesh.visible) { render(); }
  });
  window.__asm = { seq, get t() { return t; }, seek, T, enter, bolts, get on() { return on; }, play: () => setPlaying(true) };
}
