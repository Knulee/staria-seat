// 착석·승하차 시뮬레이션: 05 마네킹(관절 타원체 16개) 키프레임 재생 + 간섭 수치. 지연 로드(모드 진입 시 데이터·부품 로드).
import * as THREE from 'three';
import { fmt } from './common.js';

const $ = (id) => document.getElementById(id);
const esc2 = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const SEG_KO = { head: '머리', neck: '목', torso: '몸통', pelvis: '골반', thighL: '왼 허벅지', thighR: '오른 허벅지', shinL: '왼 정강이', shinR: '오른 정강이', kneeL: '왼 무릎', kneeR: '오른 무릎', footL: '왼발', footR: '오른발', upperArmL: '왼 위팔', upperArmR: '오른 위팔', forearmL: '왼 아래팔', forearmR: '오른 아래팔' };
const CLR_KO = { fixtures: '내장 손잡이·스위치', roof: '천장', header: '상부 보', B: 'B필러', C: 'C필러', front: '1열', opening: '문 개구부', seat: '시트(착석 접촉은 정상)' };
const STAGE_KO = { stand: '서 있음', duck: '머리 숙임', step: '발 들임', turn: '몸 돌림', sit: '앉음', legs: '다리 정리', settle: '자세 정리', swivel: '시트 회전' };
const PATH_KO = { forward: '정면 승차(문 쪽에서 앞으로)', door: '문 방향 승차(시트 −90°에서 회전)' };

export async function initIngress(ctx) {
  const { scene, camera, controls, items, seatGroups, man, frameHooks, ensure, modes, seatCtl, loadHifiBase } = ctx;
  const side = $('side');
  const sec = document.createElement('details'); sec.open = true; sec.id = 'ingSec';
  sec.innerHTML = `<summary>🧍 착석·승하차 시뮬레이션</summary><div>
    <button id="ingMode">▶ 착석·승하차 모드 켜기</button>
    <p class="dim" id="ingNote"></p>
    <div id="ingOpts" hidden>
      <div class="row"><span class="dim" style="width:48px">체형</span><select id="ingSize"></select></div>
      <div class="row"><span class="dim" style="width:48px">보기</span><select id="ingKind"><option value="static" selected>정지 착석 (마네킹 STL)</option><option value="path">승차 동작 (재생)</option></select></div>
      <div class="row" id="ingPathRow" hidden><span class="dim" style="width:48px">경로</span><select id="ingPath"><option value="forward">${PATH_KO.forward}</option><option value="door">${PATH_KO.door}</option></select></div>
      <div class="row" id="ingTiltRow"><span class="dim" style="width:48px">틸트</span><select id="ingTilt"><option value="0">0° (직립)</option><option value="20">20°</option><option value="40">40° (최대 기댐)</option></select></div>
      <label><input type="checkbox" id="ingManual"> 시트 회전 직접 조절</label>
      <div class="row"><input type="range" id="ingYaw" min="-180" max="180" step="1" value="0"><span id="ingYawV" class="dim">0°</span></div>
      <div class="row"><span class="dim" style="width:48px">슬라이드</span><input type="range" id="ingSlide" min="-100" max="100" step="5" value="0"><span id="ingSlideV" class="dim">0</span></div>
      <label><input type="checkbox" id="ingInt" checked> 차량 실내 반투명</label>
      <div id="ingStage" style="font-weight:700;margin-top:6px"></div>
      <div id="ingTable"></div>
      <p class="dim" id="ingWarn"></p>
    </div></div>`;
  side.insertBefore(sec, $('asmSec') ? $('asmSec').nextSibling : side.firstChild);
  const dock = document.createElement('div'); dock.id = 'ingDock'; dock.className = 'asmdock2'; dock.hidden = true;
  dock.innerHTML = `<div class="asm-ctl"><button id="ingPrev" title="이전 키프레임">⏮</button><button id="ingPlay" title="재생/일시정지">▶</button><button id="ingNext" title="다음 키프레임">⏭</button>
      <input type="range" id="ingScrub" min="0" max="1000" value="0" aria-label="키프레임 타임라인"><select id="ingSpeed" aria-label="속도"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div>`;
  $('view').appendChild(dock);

  let data = null, on = false, playing = false, tPos = 0, saved = null, built = false, seq = null;
  const segMesh = {}; const root = new THREE.Group(); root.visible = false; scene.add(root);
  const mark = new THREE.Group(); root.add(mark);
  const byId = new Map(items.map(i => [i.part.id, i]));
  const mat = () => new THREE.MeshStandardMaterial({ color: 0xe0b090, roughness: 0.6, metalness: 0.0, transparent: true, opacity: 0.92 });
  const sphere = new THREE.SphereGeometry(1, 22, 14);
  const kfCache = new Map();

  function decomposed(kf) {
    if (kfCache.has(kf)) return kfCache.get(kf);
    const out = {};
    for (const [n, a] of Object.entries(kf.m)) {
      const M = new THREE.Matrix4().set(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], 0, 0, 0, 1);
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); M.decompose(p, q, s); out[n] = { p, q, s };
    }
    kfCache.set(kf, out); return out;
  }
  const track = () => data.tracks.find(t => t.size === $('ingSize').value && t.path === $('ingPath').value);
  const seat2 = () => ({ lower: 'seat2_lower', upper: 'seat2_upper' });
  const idOf = (suffix) => seq.rotation.right.find(i => i.endsWith(suffix));

  // 마네킹 정지 착석: STL
  const staticId = () => `05_seat_upper/manikin/${$('ingSize').value}_${String($('ingTilt').value).padStart(2, '0')}`;

  async function enter() {
    modes.forEach(m => m.on() && m.leave());
    const mb = $('ingMode'); mb.textContent = '불러오는 중…'; mb.disabled = true;
    try {
      if (!data) data = await (await fetch(man.base + 'ingress.json', { cache: 'no-cache' })).json();
      if (!seq) seq = await (await fetch(man.base + 'assembly_sequence.json', { cache: 'no-cache' })).json();
      if (!built) {
        for (const n of Object.keys(SEG_KO)) { const m = new THREE.Mesh(sphere, mat()); m.matrixAutoUpdate = false; m.visible = false; root.add(m); segMesh[n] = m; }
        const sel = $('ingSize'); sel.innerHTML = Object.keys(data.sizes).map(k => `<option>${k}</option>`).join('');
        sel.value = 'M95'; built = true;
        $('ingNote').textContent = data.note;
        const sr = man.seat_ref;
        if (sr) $('ingNote').innerHTML = `${esc2(data.note)}<br><b>${esc2(sr.source)} (${esc2(sr.posture)})</b>: 2열 머리 위 간격 좌 <b>${sr.row2_headroom.L > 0 ? '+' : ''}${sr.row2_headroom.L}</b> / 우 <b>${sr.row2_headroom.R > 0 ? '+' : ''}${sr.row2_headroom.R}</b> mm · 3열 최후방 좌 <b>+${sr.row3_rearmost.L}</b> / 우 <b>+${sr.row3_rearmost.R}</b> mm <span class="dim">(${esc2(sr.unit)})</span>`;
      }
      await loadHifiBase();
      const stepIds = seq.steps.flatMap(s => s.parts.map(p => p.id)).filter(i => !i.includes('wire_'));
      await ensure([...seq.base_parts, ...stepIds, ...['M50', 'M95', 'F05'].flatMap(c => ['00', '20', '40'].map(t => `05_seat_upper/manikin/${c}_${t}`)).filter(id => byId.has(id) && false)]);
    } finally { mb.disabled = false; }
    saved = items.map(it => ({ it, vis: it.mesh.visible, op: it.mesh.material.opacity, em: it.mesh.material.emissive.getHex() }));
    saved.groups = [...seatGroups.values()].map(g => [g, g.position.x]); seatGroups.forEach(g => { g.position.x = 0; });
    on = true; root.visible = true; dock.hidden = false; $('ingOpts').hidden = false;
    $('ingMode').textContent = '■ 착석·승하차 모드 끄기'; $('ingMode').classList.add('on');
    tPos = 0; kinds(); await ensure([staticId()]); render(true);
    camera.position.set(900, -2000, 1300); controls.target.set(1850, -450, 600); controls.update();
  }
  function leave() {
    seatCtl.set(2, { tilt: 0 });
    playing = false; $('ingPlay').textContent = '▶'; on = false; root.visible = false; dock.hidden = true; $('ingOpts').hidden = true;
    for (const s of saved) { const m = s.it.mesh; m.matrixAutoUpdate = true; m.position.set(...(s.it.part.layout_shift || [0, 0, 0])); m.rotation.set(0, 0, 0); m.updateMatrix(); m.visible = s.vis; m.material.opacity = s.op; m.material.emissive.setHex(s.em); }
    saved.groups.forEach(([g, x]) => { g.position.x = x; });
    $('ingMode').textContent = '▶ 착석·승하차 모드 켜기'; $('ingMode').classList.remove('on');
  }
  modes.push({ name: 'ingress', on: () => on, leave });
  $('ingMode').onclick = () => on ? leave() : enter();

  function kinds() {
    const st = $('ingKind').value === 'static';
    $('ingPathRow').hidden = st; $('ingTiltRow').hidden = !st; dock.hidden = st || !on;
    if (st) { const need = staticId(); ensure([need]).then(() => render(true)); }
  }
  ['ingKind'].forEach(id => $(id).onchange = () => { kinds(); render(true); });
  ['ingSize', 'ingPath', 'ingTilt', 'ingManual', 'ingYaw', 'ingSlide', 'ingInt'].forEach(id => $(id).oninput = $(id).onchange = () => { if (id === 'ingTilt' || id === 'ingSize') { kinds(); } if (id === 'ingPath' || id === 'ingSize') { tPos = 0; } render(true); });
  $('ingPlay').onclick = () => { const T = track().keyframes.length - 1; if (tPos >= T - 0.001) tPos = 0; playing = !playing; $('ingPlay').textContent = playing ? '⏸' : '▶'; };
  $('ingPrev').onclick = () => { playing = false; $('ingPlay').textContent = '▶'; tPos = Math.max(0, Math.ceil(tPos - 1.001)); render(true); };
  $('ingNext').onclick = () => { playing = false; $('ingPlay').textContent = '▶'; tPos = Math.min(track().keyframes.length - 1, Math.floor(tPos + 1.001)); render(true); };
  $('ingScrub').oninput = () => { playing = false; $('ingPlay').textContent = '▶'; tPos = $('ingScrub').value / 1000 * (track().keyframes.length - 1); render(true); };

  // 장면 상태: 실내·레일·고정 브라켓·절곡판·시트(조립 완료 상태). 2열 우 시트는 yaw·슬라이드 적용
  let ingShift = [0, 0, 0];
  const tmp = new THREE.Matrix4();
  function rotAbout(deg, px, py) { return new THREE.Matrix4().makeTranslation(px, py, 0).multiply(new THREE.Matrix4().makeRotationZ(deg * Math.PI / 180)).multiply(new THREE.Matrix4().makeTranslation(-px, -py, 0)); }
  function applyScene(yaw, slide, tilt, staticMode) {
    const piv = data.seat_pivot_mm;
    const baseSet = new Set(seq.base_parts), placed = new Map(seq.steps.flatMap(s => s.parts.map(p => [p.id, p])));
    const right = new Set(seq.rotation.right);
    const hp = man.hifi_seat && man.hifi_seat.places.T6['2'];
    const placedPiv = hp ? [hp[0], hp[1], hp[2] + 80] : piv;   // 현재 리비전 시트 결합 중심(G6: 2열 우 Z 95.5 등)
    ingShift = [placedPiv[0] - piv[0], placedPiv[1] - piv[1], placedPiv[2] - piv[2]];   // 마네킹을 시트 위치로 이동(05 데이터 좌표 → 현재 배치)
    const shift = [0, 0, 0];
    seatCtl.set(2, { tilt: staticMode ? tilt : 0 });
    for (const it of items) {
      const id = it.part.id, m = it.mesh;
      if (baseSet.has(id)) { m.visible = true; m.matrixAutoUpdate = false; m.matrix.identity(); const trans = $('ingInt').checked && it.part.category === 'interior'; m.material.opacity = trans ? 0.16 : (it.cat === 'fixed_unused' ? 0.35 : 1); m.material.depthWrite = !trans; m.material.emissive.setHex(0); continue; }
      if (placed.has(id) && !id.includes('wire_')) {
        const sp = placed.get(id); m.visible = true; m.matrixAutoUpdate = false;
        m.matrix.makeTranslation(sp.place[0], sp.place[1], sp.place[2]);
        if (right.has(id)) { m.matrix.premultiply(tmp.makeTranslation(shift[0], shift[1], shift[2])); m.matrix.premultiply(rotAbout(yaw, placedPiv[0], placedPiv[1])).premultiply(tmp.makeTranslation(slide, 0, 0)); }
        m.material.opacity = 1; m.material.emissive.setHex(0); continue;
      }
      if (id.startsWith('05_seat_upper/manikin/')) continue;
      m.visible = false;
    }
  }
  const redMat = new THREE.MeshBasicMaterial({ color: 0xff2020, depthTest: false });
  function table(rows, warn) {
    $('ingTable').innerHTML = '<table class="ing-t">' + rows.map(r => `<tr class="${r.cls}"><td>${r.name}</td><td class="num">${r.mm == null ? '–' : fmt(r.mm) + ' mm'}</td><td>${r.note || ''}</td></tr>`).join('') + '</table>';
    $('ingWarn').textContent = warn;
  }
  const cls = (mm, soft) => mm == null || soft ? '' : mm < 0 ? 'bad' : mm < 30 ? 'warn' : '';

  function render(force) {
    if (!on) return;
    const staticMode = $('ingKind').value === 'static';
    const slide = +$('ingSlide').value; $('ingSlideV').textContent = (slide > 0 ? '+' : '') + slide;
    mark.clear(); Object.values(segMesh).forEach(m => { m.visible = false; m.material.emissive.setHex(0); });
    if (staticMode) {
      const tilt = +$('ingTilt').value, code = $('ingSize').value, manual = $('ingManual').checked;
      const yaw = manual ? +$('ingYaw').value : 0; $('ingYawV').textContent = yaw + '°';
      applyScene(yaw, slide, tilt, true);
      const mid = staticId(), it = byId.get(mid);
      items.filter(i => i.part.category === 'manikin').forEach(i => { i.mesh.visible = false; });
      if (it && it.loaded) { it.mesh.visible = true; it.mesh.matrixAutoUpdate = false; it.mesh.matrix.copy(rotAbout(yaw, data.seat_pivot_mm[0], data.seat_pivot_mm[1]).premultiply(tmp.makeTranslation(ingShift[0] + slide, ingShift[1], ingShift[2]))); it.mesh.material.opacity = 0.95; }
      let e = data.seated.find(s => s.code === code && s.row === 2 && Math.round(s.tilt) === tilt);
      const refSr = man.seat_ref;
      if (e && refSr && code === 'M180' && tilt === 0) e = { ...e, headroom: refSr.row2_headroom.R, note_ref: true };   // 05 G6.1 확정 기준(2열 우)
      $('ingStage').textContent = `정지 착석 · ${code} · 틸트 ${tilt}° (고정밀 시트 등받이 회전)`;
      if (e) {
        const fg = e.fixture_gap;
        table([
          { name: '머리 위 간격 (천장)', mm: e.headroom, cls: cls(e.headroom), note: e.note_ref ? '05 G6.1 기준값 (180cm 직립, 2열 우)' : (e.headroom < 0 ? '간섭' : '') },
          { name: '머리-내장 손잡이', mm: fg && fg.mm, cls: cls(fg && fg.mm), note: fg ? `${SEG_KO[fg.part] || fg.part} · ${fg.id}` : '' },
          { name: '머리 위 격자(보)', mm: e.overhead_grid, cls: cls(e.overhead_grid) },
          { name: '무릎-1열', mm: e.knee_gap, cls: cls(e.knee_gap) },
          { name: '라이너', mm: e.liner, cls: cls(e.liner) },
        ], '05 seated.json 값(중립 슬라이드·정지 착석). 슬라이드·회전 슬라이더는 모습만 이동시키며 수치는 갱신되지 않습니다. 실제 승인 아님.');
      } else table([], '해당 조합의 착석 수치가 없습니다.');
      return;
    }
    const tr = track(), n = tr.keyframes.length, T = n - 1;
    tPos = clamp(tPos, 0, T);
    const i0 = Math.min(Math.floor(tPos), T - 1), a = tPos - i0, k0 = tr.keyframes[i0], k1 = tr.keyframes[i0 + 1] || k0;
    const near = a < 0.5 ? k0 : k1;
    const yawKf = k0.seat_yaw_deg + (k1.seat_yaw_deg - k0.seat_yaw_deg) * a;
    const manual = $('ingManual').checked, yaw = manual ? +$('ingYaw').value : yawKf;
    if (!manual) $('ingYaw').value = Math.round(yawKf);
    $('ingYawV').textContent = Math.round(yaw) + '°';
    applyScene(yaw, slide, 0, false);
    items.filter(i => i.part.category === 'manikin').forEach(i => { i.mesh.visible = false; });
    const d0 = decomposed(k0), d1 = decomposed(k1), extra = rotAbout(yaw - yawKf, data.seat_pivot_mm[0], data.seat_pivot_mm[1]).premultiply(tmp.makeTranslation(ingShift[0] + slide, ingShift[1], ingShift[2]));
    const hot = new Set(Object.entries(near.clearance).filter(([n2, v]) => n2 !== 'seat' && v.mm < 0).map(([, v]) => v.part));
    for (const [nm, m] of Object.entries(segMesh)) {
      const A = d0[nm], B = d1[nm]; if (!A) continue;
      const p = A.p.clone().lerp(B.p, a), q = A.q.clone().slerp(B.q, a), s = A.s.clone().lerp(B.s, a);
      m.matrix.compose(p, q, s).premultiply(extra); m.visible = true;
      m.material.emissive.setHex(hot.has(nm) ? 0xff0000 : 0); m.material.color.setHex(hot.has(nm) ? 0xff6a6a : 0xe0b090);
    }
    const rows = [];
    for (const [nm, v] of Object.entries(near.clearance)) {
      const soft = nm === 'seat';
      rows.push({ name: CLR_KO[nm] || nm, mm: v.mm, cls: cls(v.mm, soft), note: `${SEG_KO[v.part] || v.part}${v.id ? ' · ' + v.id : ''}${v.mm < 0 && !soft ? ' · 간섭' : ''}` });
      if (v.mm < 0 && !soft) { const sp = new THREE.Mesh(new THREE.SphereGeometry(28, 12, 10), redMat); sp.position.set(v.xyz[0], v.xyz[1], v.xyz[2]).applyMatrix4(extra); sp.renderOrder = 30; mark.add(sp); }
    }
    rows.sort((x, y) => (x.mm ?? 1e9) - (y.mm ?? 1e9));
    const idx = Math.round(tPos);
    $('ingStage').textContent = `${tr.id} · 키프레임 ${near.t + 1}/${n} · ${STAGE_KO[near.stage] || near.stage}`;
    table(rows, `간격 수치는 가장 가까운 키프레임의 05 계산값(05 계산 당시 배치 기준 — 현재 시트는 Δ ${ingShift.map(v => v.toFixed(1)).join(', ')} mm 이동, 재계산 대기)입니다. 음수 = 간섭, 빨간 구 = 간섭 지점. 공칭 형상 검토이며 실제 승인 아님.`);
    $('ingScrub').value = Math.round(tPos / T * 1000);
  }
  let last = performance.now();
  frameHooks.push((now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!on || !playing || $('ingKind').value === 'static') return;
    const T = track().keyframes.length - 1;
    tPos += dt * +$('ingSpeed').value * 0.8; if (tPos >= T) { tPos = T; playing = false; $('ingPlay').textContent = '▶'; }
    render();
  });
  window.__ing = { get on() { return on; }, enter, render, get tPos() { return tPos; }, set tPos(v) { tPos = v; } };
}
