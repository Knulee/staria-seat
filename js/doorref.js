// 슬라이딩도어(참고, 반투명) 토글 + 2열 시트 바깥 끝과의 최소 거리. 기본 꺼짐.
import * as THREE from 'three';
const $ = (id) => document.getElementById(id);

export async function initDoorRef(ctx) {
  const { scene, items, ensure } = ctx;
  const doors = { L: items.find(i => i.part.id.endsWith('ref_doors/door_closed_L')), R: items.find(i => i.part.id.endsWith('ref_doors/door_closed_R')) };
  if (!doors.L && !doors.R) return;
  const sec = document.createElement('details'); sec.open = true; sec.id = 'doorSec';
  sec.innerHTML = `<summary>🚪 슬라이딩도어 (참고, 반투명)</summary><div>
    <label><input type="checkbox" id="doorOn"> 도어 윤곽 표시 (기본 꺼짐)</label>
    <div id="doorRes" class="dim" style="font-size:12px"></div>
    <button id="doorRe" hidden>다시 계산</button>
    <p class="dim">사용자 지시로 화면에서 제거된 도어를 판단 근거용으로만 보여 줍니다. 거리는 2열 시트(하부·상부 경량 형상, 틸트·회전 슬라이더 미반영)의 꼭짓점과 도어 꼭짓점 사이 값이며 공칭 형상 검토입니다.</p></div>`;
  document.getElementById('side').prepend(sec);
  const line = new THREE.Group(); scene.add(line);
  const geoms = (it) => { const out = []; it.mesh.updateWorldMatrix(true, true); it.mesh.traverse(o => { if (o.isMesh && o.geometry && o.geometry.attributes.position && o.visible !== false && !(o.parent === it.mesh && it.hifi && o !== it.lite && false)) out.push(o); }); return out; };
  const lay = ctx.man.seat_layout && ctx.man.seat_layout.seats, lay5 = ctx.man.seat_layout && ctx.man.seat_layout.swivel_env_radius_05;
  function seatPts(side) {   // 시트 상부(고정밀 GLB 우선, 없으면 경량 STL) 꼭짓점 — 브라켓·하부는 G4 전 위치라 제외
    const pts = [], v = new THREE.Vector3(), want = side === 'L' ? 1 : 2;
    for (const it of items) {
      if (it.part.seat !== want || it.part.category !== 'seat' || it.part.hidden || !it.loaded) continue;
      const metas = [];
      if (it.hifi) { it.hifi.updateWorldMatrix(true, true); it.hifi.traverse(o => { if (o.isMesh && o.geometry.attributes.position) metas.push(o); }); }
      else if (it.lite) { it.lite.updateWorldMatrix(true, false); metas.push(it.lite); }
      for (const m of metas) {
        const pa = m.geometry.attributes.position, st = Math.max(1, Math.floor(pa.count / 60));
        for (let i = 0; i < pa.count; i += st) { v.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld); pts.push(v.clone()); }
      }
    }
    return pts;
  }
  // 도어 삼각형을 25mm 이하로 쪼개 표면 점으로 샘플링(큰 평면은 꼭짓점이 드물어 꼭짓점만으론 거리가 과대평가됨). 시트 주변 박스 안만 사용
  function doorPts(it, box) {
    const g = it.mesh.geometry, pa = g.attributes.position, ix = g.index, out = [];
    const n = ix ? ix.count : pa.count, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    const vtx = (k, v) => v.fromBufferAttribute(pa, ix ? ix.getX(k) : k);
    const stack = [];
    for (let t = 0; t < n; t += 3) {
      vtx(t, A); vtx(t + 1, B); vtx(t + 2, C);
      const tb = new THREE.Box3().setFromPoints([A, B, C]); if (!tb.intersectsBox(box)) continue;
      stack.push([A.clone(), B.clone(), C.clone()]);
      while (stack.length) {
        const [a, b, c] = stack.pop();
        const m = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
        if (m <= 40 || out.length > 12000) { out.push(a, b, c, a.clone().add(b).add(c).multiplyScalar(1 / 3)); continue; }
        const ab = a.clone().add(b).multiplyScalar(0.5), bc = b.clone().add(c).multiplyScalar(0.5), ca = c.clone().add(a).multiplyScalar(0.5);
        stack.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
      }
    }
    return out;
  }
  function envInfo() {
    const L = seatPts('L'), R = seatPts('R'); if (!L.length || !R.length) return null;
    let lMinY = 1e9, rMaxY = -1e9, lOut = -1e9, rOut = -1e9, envL = 0, envR = 0;
    const ax = (n) => lay && lay[n] ? lay[n] : null, aL = ax('1'), aR = ax('2');
    for (const p of L) { lMinY = Math.min(lMinY, p.y); lOut = Math.max(lOut, p.y); if (aL) envL = Math.max(envL, Math.hypot(p.x - aL.x, p.y - aL.y)); }
    for (const p of R) { rMaxY = Math.max(rMaxY, p.y); rOut = Math.max(rOut, -p.y); if (aR) envR = Math.max(envR, Math.hypot(p.x - aR.x, p.y - aR.y)); }
    return { L, R, gap: lMinY - rMaxY, lOut, rOut, envL, envR, aL, aR };
  }
  function compute() {
    line.clear(); const E = envInfo(); let html = '';
    if (!E) { $('doorRes').innerHTML = '고정밀 시트 불러오는 중… 잠시 후 다시 계산'; return; }
    html += `<div><b>2열 사이 틈</b> ${E.gap.toFixed(1)} mm <span class="dim">(좌석 안쪽 끝 ↔ 반대편 안쪽 끝, 정적 형상)</span></div>`;
    if (lay) html += `<div class="dim">05 확정 배치: 2열 축 (${lay['1'].x}, ±${lay['1'].y}) · 3열 (${lay['3'].x}, ±${lay['3'].y}) · 브라켓은 G4 전 G1 위치</div>`;
    for (const side of ['L', 'R']) {
      const it = doors[side]; if (!it || !it.loaded || !$('doorOn').checked) continue;
      const sp = side === 'L' ? E.L : E.R, sg = side === 'L' ? 1 : -1;
      const sbox = new THREE.Box3().setFromPoints(sp).expandByScalar(400), dp = doorPts(it, sbox);
      let best = 1e9, a = null, b = null;
      for (const d of dp) for (const s of sp) { const dd = d.distanceToSquared(s); if (dd < best) { best = dd; a = d; b = s; } }
      const dist = Math.sqrt(best);
      let doorIn = null; for (const p of dp) { const yy = p.y * sg; if (yy > 0 && (doorIn == null || yy < doorIn)) doorIn = yy; }
      const axis = side === 'L' ? E.aL : E.aR, env = side === 'L' ? E.envL : E.envR, out = side === 'L' ? E.lOut : E.rOut;
      const rot = doorIn != null && axis ? doorIn - (Math.abs(axis.y) + env) : null;
      html += `<div class="${(rot != null && rot < 60) || dist < 40 ? 'warn-t' : ''}"><b>2열 ${side === 'L' ? '좌' : '우'} ↔ 도어 ${side}</b>: 정적 최소 거리 <b>${dist.toFixed(1)} mm</b>`
        + (doorIn != null ? ` · 측방 ${ (doorIn - out).toFixed(1)} mm (시트 끝 |Y| ${out.toFixed(0)} / 도어 안쪽 |Y| ${doorIn.toFixed(0)})` : '')
        + (rot != null ? `<br>회전 포락 기준 도어 간격 <b>${rot.toFixed(1)} mm</b> <span class="dim">(축 |Y| ${Math.abs(axis.y)} + 최대 반경 ${env.toFixed(1)} mm)</span>` : '')
        + (rot != null && lay5 ? `<br><span class="dim">05 중립 회전 반경 ${lay5} 기준: ${(doorIn - (Math.abs(axis.y) + lay5)).toFixed(1)} mm</span>` : '')
        + (rot != null && rot < 60 ? ' ⚠ 근접' : '') + '</div>';
      const g = new THREE.BufferGeometry().setFromPoints([a, b]);
      const ln = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false })); ln.renderOrder = 40; line.add(ln);
      const sp2 = new THREE.Mesh(new THREE.SphereGeometry(14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2020, depthTest: false })); sp2.position.copy(a); sp2.renderOrder = 40; line.add(sp2);
    }
    $('doorRes').innerHTML = html;
  }
  $('doorOn').onchange = async () => {
    const on = $('doorOn').checked;
    if (on) {
      $('doorRes').textContent = '불러오는 중…';
      await ensure(Object.values(doors).filter(Boolean).map(i => i.part.id));
      for (const it of Object.values(doors)) if (it) { it.want = true; it.mesh.visible = true; if (it.mesh.material) { it.mesh.material.opacity = 0.22; it.mesh.material.depthWrite = false; } }
      $('doorRe').hidden = false; compute();
    } else { for (const it of Object.values(doors)) if (it) { it.want = false; it.mesh.visible = false; } compute(); }
  };
  $('doorRe').hidden = false; $('doorRe').onclick = compute;
  (async () => { for (let i = 0; i < 100 && !(ctx.man.hifi_seat ? items.some(it => it.hifi) : true); i++) await new Promise(r => setTimeout(r, 300)); await new Promise(r => setTimeout(r, 500)); compute(); })();
  window.__door = { compute, doors };
}
