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
  function seatPts(side) {
    const sgn = side === 'L' ? 1 : -1, pts = [];
    for (const it of items) {
      const sn = it.part.seat; if (sn !== (side === 'L' ? 1 : 2) || it.part.hidden || !it.loaded || !['seat', 'bracket'].includes(it.cat)) continue;
      const m = it.lite || it.mesh; if (!m.geometry || !m.geometry.attributes.position) continue;
      m.updateWorldMatrix(true, false);
      const pa = m.geometry.attributes.position, step = Math.max(1, Math.floor(pa.count / 3000)), v = new THREE.Vector3();
      for (let i = 0; i < pa.count; i += step) { v.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld); pts.push(v.clone()); }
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
        if (m <= 25 || out.length > 60000) { out.push(a, b, c, a.clone().add(b).add(c).multiplyScalar(1 / 3)); continue; }
        const ab = a.clone().add(b).multiplyScalar(0.5), bc = b.clone().add(c).multiplyScalar(0.5), ca = c.clone().add(a).multiplyScalar(0.5);
        stack.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
      }
    }
    return out;
  }
  function compute() {
    line.clear(); let html = '';
    for (const side of ['L', 'R']) {
      const it = doors[side]; if (!it || !it.loaded) continue;
      const sp = seatPts(side);
      if (!sp.length) { html += `<div>2열 ${side === 'L' ? '좌' : '우'}: 시트 데이터 없음</div>`; continue; }
      const sbox = new THREE.Box3().setFromPoints(sp).expandByScalar(400), dp = doorPts(it, sbox);
      let best = 1e9, a = null, b = null;
      for (const d of dp) for (const s of sp) { const dd = d.distanceToSquared(s); if (dd < best) { best = dd; a = d; b = s; } }
      const dist = Math.sqrt(best), sg = side === 'L' ? 1 : -1;
      let seatOut = -1e9, sx0 = 1e9, sx1 = -1e9; for (const p of sp) { seatOut = Math.max(seatOut, p.y * sg); sx0 = Math.min(sx0, p.x); sx1 = Math.max(sx1, p.x); }
      const near = dp.filter(p => p.x >= sx0 && p.x <= sx1 && p.y * sg > 0);
      let doorIn = null; for (const p of near) { const yy = p.y * sg; if (doorIn == null || yy < doorIn) doorIn = yy; }
      const lat = doorIn == null ? null : doorIn - seatOut;
      (window.__door.last ||= {})[side] = { sx0, sx1, seatOut, doorIn, near: near.length, sp: sp.length, dp: dp.length };
      const cls = dist < 0.5 ? 'bad' : dist < 40 ? 'warn' : '';
      html += `<div class="${cls === 'bad' ? 'warn-t' : ''}"><b>2열 ${side === 'L' ? '좌' : '우'} ↔ 도어 ${side}</b>: 최소 거리 <b>${dist.toFixed(1)} mm</b>${lat != null ? ` · 측방(Y) 간극 ${lat.toFixed(1)} mm(전 높이 기준) (시트 바깥 끝 |Y| ${seatOut.toFixed(0)} / 도어 안쪽 |Y| ${doorIn.toFixed(0)})` : ''}${dist < 40 ? ' ⚠ 근접' : ''}</div>`;
      const g = new THREE.BufferGeometry().setFromPoints([a, b]);
      const ln = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false })); ln.renderOrder = 40; line.add(ln);
      const sp2 = new THREE.Mesh(new THREE.SphereGeometry(14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2020, depthTest: false })); sp2.position.copy(a); sp2.renderOrder = 40; line.add(sp2);
    }
    $('doorRes').innerHTML = html || '계산할 데이터가 없습니다.';
  }
  $('doorOn').onchange = async () => {
    const on = $('doorOn').checked;
    if (on) {
      $('doorRes').textContent = '불러오는 중…';
      await ensure(Object.values(doors).filter(Boolean).map(i => i.part.id));
      for (const it of Object.values(doors)) if (it) { it.want = true; it.mesh.visible = true; if (it.mesh.material) { it.mesh.material.opacity = 0.22; it.mesh.material.depthWrite = false; } }
      $('doorRe').hidden = false; compute();
    } else { for (const it of Object.values(doors)) if (it) { it.want = false; it.mesh.visible = false; } line.clear(); $('doorRes').textContent = ''; $('doorRe').hidden = true; }
  };
  $('doorRe').onclick = compute;
  window.__door = { compute, doors };
}
