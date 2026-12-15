// 체결부품(볼트·와셔·너트) 상시 표시 + 호버/탭 라벨 + 3D 라벨(리더선) + 체결부품 표 패널. 데이터: assembly_sequence.json(09 bom.yaml 에서 생성)
import * as THREE from 'three';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function initFasteners(ctx) {
  const { scene, camera, renderer, items, man, frameHooks, ensure, modes } = ctx;
  let seq;
  try { const r = await fetch(man.base + 'assembly_sequence.json', { cache: 'no-cache' }); if (!r.ok) return; seq = await r.json(); } catch (e) { return; }
  if (!seq.fastener_ui) return;
  const ui = seq.fastener_ui, buy = ui.buy || {}, byId = new Map(items.map(i => [i.part.id, i]));
  const geo = (id) => { const it = id && byId.get(id); return it && it.loaded ? it.mesh.geometry : null; };
  const zext = (g) => { g.computeBoundingBox(); return g.boundingBox; };

  const root = new THREE.Group(); root.renderOrder = 5; scene.add(root);
  const leaders = new THREE.Group(); scene.add(leaders);
  let plan = 'A', hot = false, showLabels = false, showFx = true, built = false;
  const mats = {
    bolt: new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.6, roughness: 0.4, flatShading: true }),
    washer: new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.6, roughness: 0.35, flatShading: true }),
    nut: new THREE.MeshStandardMaterial({ color: 0xc9b25a, metalness: 0.5, roughness: 0.5, flatShading: true }),
  };
  const hotCol = { bolt: 0xff6a00, washer: 0xffd400, nut: 0x00d0ff };
  function restyle() {
    for (const k of Object.keys(mats)) {
      const m = mats[k]; m.color.setHex(hot ? hotCol[k] : { bolt: 0x9aa3ad, washer: 0xcfd3d8, nut: 0xc9b25a }[k]);
      m.emissive.setHex(hot ? new THREE.Color(hotCol[k]).multiplyScalar(0.35).getHex() : 0); m.depthTest = true;
    }
    root.children.forEach(g => g.scale.set(hot ? 1.6 : 1, hot ? 1.6 : 1, 1));   // 강조 시 굵기만 키움(길이 방향 Z 는 1 — 키우면 볼트 머리가 시트 위로 떠 보임)
    root.traverse(o => { if (o.isMesh) o.renderOrder = hot ? 20 : 0; });
  }

  const insts = [];   // {g, info, seat, key, pos}
  function build() {
    root.clear(); insts.length = 0; leaders.clear();
    const labelBox = $('fxLabels'); labelBox.innerHTML = '';
    for (const st of seq.steps) for (const bs of st.bolts) {
      const F = seq.fasteners[bs.fastener]; if (!F) continue;
      const alt = plan === 'B' && F.vehicle && F.alt;
      const lensMap = alt ? F.alt.bolt_lens : F.bolt_lens;
      const boltId = alt ? F.alt.bolt : F.bolt, boltGeoDefault = geo(boltId); if (!boltGeoDefault) continue;
      const gw = geo(F.washer), gn = geo(F.nut), gw2 = geo(F.washer2) || gw;
      const wt = gw ? zext(gw).max.z : 0, wt2 = gw2 ? zext(gw2).max.z : 0;
      bs.at.forEach((at, idx) => {
        const g = new THREE.Group(); g.position.set(at[0], at[1], at[2]);
        if (bs.tilts) g.rotation.y = bs.tilts[idx] * Math.PI / 180;
        const hg = new THREE.Group(); hg.position.z = bs.inner_dz || 0; g.add(hg);
        const blen = bs.bolt_len && bs.bolt_len[idx], boltGeo = (blen && lensMap && geo(lensMap[String(blen)])) || boltGeoDefault;
        const gsp = geo(F.spacer);   // 스페이서 칼라(차량 링너트와 브래킷 탭 사이): 칼라 T6/T10
        if (gsp) { const sc = ((bs.spacer_t && bs.spacer_t[idx]) || zext(gsp).max.z) / zext(gsp).max.z, sm = new THREE.Mesh(gsp, mats.washer); sm.scale.z = sc; sm.position.z = -zext(gsp).max.z * sc; g.add(sm); }
        const zb = (bs.stack_bottom_z ?? 0) - at[2];
        const add = (geom, mat, z, flip) => { const m = new THREE.Mesh(geom, mat); if (flip) m.rotation.x = Math.PI; m.position.z = z; hg.add(m); return m; };
        if (gw) add(gw, mats.washer, 0);
        add(boltGeo, mats.bolt, wt);
        if (gw && gn) { add(gw2, mats.washer, zb - wt2); add(gn, mats.nut, zb - wt2, true); }
        const info = { key: bs.fastener, seat: bs.seat, count: bs.at.length, alt: !!alt, short: (alt ? F.alt.short : F.short).replace(/×\d+(?= )/, blen ? '×' + blen : '$&') + (bs.spacer_t ? ` · 칼라 T${bs.spacer_t[idx]}` : '') };
        g.traverse(o => { o.userData.fx = info; });
        root.add(g); insts.push({ g, info, pos: new THREE.Vector3(at[0], at[1], at[2]) });
      });
    }
    // 라벨 + 리더선
    for (const it of insts) {
      const p0 = it.pos.clone(), p1 = p0.clone().add(new THREE.Vector3(0, 0, 150));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p0, p1]), new THREE.LineBasicMaterial({ color: 0xff2fa0, depthTest: false }));
      line.renderOrder = 30; leaders.add(line);
      const d = document.createElement('div'); d.className = 'fx-label'; d.textContent = it.info.short + (it.info.alt ? ' (B)' : '') + (seq.fasteners[it.info.key].vehicle ? ' · 추정' : '');
      labelBox.appendChild(d); it.label = d; it.anchor = p1;
    }
    restyle(); built = true;
  }

  // ---------- UI ----------
  const sec = document.createElement('details'); sec.open = true; sec.id = 'fxSec';
  sec.innerHTML = `<summary>🔩 체결부품 (볼트·와셔·너트)</summary><div>
    <label><input type="checkbox" id="fxShow" checked> 체결부품 표시 (실제 체결 위치)</label>
    <label><input type="checkbox" id="fxHot"> 체결부품 강조 (색·굵기 ×1.6, 제자리 표시)</label>
    <label><input type="checkbox" id="fxLab"> 3D 라벨·리더선 (규격·강도)</label>
    <div class="row"><span class="dim" style="width:48px">차량쪽</span><select id="fxPlan"><option value="A">A안 M10×1.25 (추정)</option><option value="B">B안 M12×1.25 (대안)</option></select></div>
    <p class="dim">볼트에 마우스를 올리거나 탭하면 규격·강도·표준·토크·구매 링크가 나옵니다. <b>차량 쪽 M10 은 추정(대안 M12)</b>이며 실물 확인이 필요합니다. 볼트 머리·너트 강도 각인(10.9 등)은 09 모델입니다.</p>
    <button id="fxTblBtn">체결부품 표 보기</button>
    <div id="fxTable" hidden></div></div>`;
  $('side').prepend(sec);
  const view = $('view');
  const labelBox = document.createElement('div'); labelBox.id = 'fxLabels'; labelBox.hidden = true; view.appendChild(labelBox);
  const tip = document.createElement('div'); tip.id = 'fxTip'; tip.hidden = true; view.appendChild(tip);

  const buyHtml = (id) => {
    const code = String(id).replace('09_fasteners/', ''), l = buy[code];
    if (!l || !l.length) return `<div class="fx-buy dim">${esc(code)}: 구매처 미확인</div>`;
    return l.map(x => `<div class="fx-buy"><b>${esc(code)}</b> <a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.shop)} · ${esc(String(x.product_name).slice(0, 40))}</a> ${esc(x.price || '')}${x.unit ? ' · ' + esc(x.unit) : ''}`
      + (x.spec_match === false ? `<div class="fx-alt">대체품: ${esc(String(x.note || '').replace(/^차이:\s*/, '차이 '))}</div>` : (x.note ? `<div class="dim">${esc(x.note)}</div>` : '')) + `<span class="dim"> (확인 ${esc(x.checked_date || '')})</span></div>`).join('');
  };
  function tableHtml() {
    const A = ui.rows.map(r => {
      const parts = r.parts.map(p => `${esc(p.id)} ×${p.qty}`).join('<br>');
      const alt = r.alt ? `<br><span class="dim">B안: ${esc(r.alt.short)} · ${esc(r.alt.torque)}</span>` : '';
      return `<tr class="${r.optional ? 'dim' : ''}"><td>${esc(r.name)}</td><td>${esc(r.side)}</td><td>${parts}</td><td class="num">${r.qty}</td><td>${esc(r.short)}${r.assumed ? ' <b class="warn-t">추정(대안 M12)</b>' : ''}${alt}</td><td>${esc(r.torque)}</td></tr>`;
    }).join('');
    const ids = [...new Set(ui.rows.flatMap(r => r.parts.map(p => p.id)).concat(ui.rows.map(r => r.alt && r.alt.bolt.replace('09_fasteners/', '')).filter(Boolean)))];
    const links = ids.map(buyHtml).join('');
    return `<table class="fx-t"><thead><tr><th>자리</th><th>구분</th><th>조합·수량</th><th>볼트 수</th><th>규격·강도</th><th>토크</th></tr></thead><tbody>${A}</tbody></table>
      <p class="dim">${esc(ui.plans.A)} / ${esc(ui.plans.B)}. 출처: ${esc(ui.readme)} (${esc(ui.bom_status)}). 와셔·너트는 볼트 1개당 수량 × 볼트 수. 3열 Φ8 소구멍 M6은 선택품이라 3D에는 표시하지 않았습니다.</p>
      <details open><summary>구매 링크 (09 bom.yaml buy · spec_match)</summary>${links}</details>`;
  }
  $('fxTblBtn').onclick = () => { const t = $('fxTable'); if (t.hidden) { t.innerHTML = tableHtml(); t.hidden = false; $('fxTblBtn').textContent = '체결부품 표 닫기'; } else { t.hidden = true; $('fxTblBtn').textContent = '체결부품 표 보기'; } };
  $('fxShow').onchange = () => { showFx = $('fxShow').checked; };
  $('fxHot').onchange = () => { hot = $('fxHot').checked; restyle(); };
  $('fxLab').onchange = () => { showLabels = $('fxLab').checked; };
  $('fxPlan').onchange = () => { plan = $('fxPlan').value; build(); };

  // ---------- 호버 / 탭 라벨 ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let pinned = null;
  function tipHtml(info, linksOn) {
    const F = seq.fasteners[info.key], a = info.alt ? F.alt : null;
    const total = ui.rows.filter(r => r.set === info.key).reduce((s, r) => s + r.qty, 0);
    const bolt = a ? { ...F.bolt_info, label: a.label, desc: a.desc, standard: a.standard, grade: a.grade, finish: a.finish } : F.bolt_info;
    const torque = a ? a.torque : F.torque;
    const parts = F.items.filter(i => !/^(HB|FB)_/.test(i.id)).map(i => `${esc(i.label || i.desc)} ×${i.qty_per}/볼트`).join('<br>');
    const buyIds = [a ? F.alt.bolt : F.bolt, F.spacer, F.washer, F.washer2, F.nut].filter(Boolean);
    return `<b>${esc(info.short)}</b>${info.alt ? ' <span class="dim">(B안 대안)</span>' : ''}<br>
      ${esc(bolt.label || '')}<br>${esc(bolt.desc)}<br>강도 <b>${esc(bolt.grade)}</b> · 표준 ${esc(bolt.standard)}<br>표면처리 ${esc(bolt.finish || '—')}<br>
      수량 이 자리 ${info.count}개 · 전체 ${total}개 (${esc(F.label)})<br>체결 토크 <b>${esc(torque)}</b>
      ${F.assumed ? `<br><b class="warn-t">⚠ ${esc(F.assumed_text)}</b>` : ''}${parts ? '<br><span class="dim">동반: </span>' + parts : ''}
      ${linksOn ? '<br>구매:' + buyIds.map(buyHtml).join('') : '<br><span class="dim">탭하면 구매 링크</span>'}`;
  }
  const hit = (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(root.children, true)[0]; return h && h.object.userData.fx;
  };
  const place = (e) => { const r = view.getBoundingClientRect(); tip.style.left = Math.min(e.clientX - r.left + 14, r.width - 300) + 'px'; tip.style.top = Math.max(4, e.clientY - r.top - 10) + 'px'; };
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (pinned || !root.visible || e.pointerType === 'touch') return;
    const info = hit(e); if (!info) { tip.hidden = true; return; }
    tip.innerHTML = tipHtml(info, false); tip.classList.remove('pin'); tip.hidden = false; place(e);
  });
  let down = null; renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!root.visible || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    if ($('measureBtn') && $('measureBtn').classList.contains('on')) return;
    const info = hit(e);
    if (info) { pinned = info; tip.innerHTML = tipHtml(info, true) + '<br><a href="#" id="fxClose">닫기</a>'; tip.classList.add('pin'); tip.hidden = false; place(e); const c = $('fxClose'); if (c) c.onclick = (ev) => { ev.preventDefault(); pinned = null; tip.hidden = true; }; }
    else if (pinned) { pinned = null; tip.hidden = true; }
  });

  // ---------- 프레임 ----------
  const v = new THREE.Vector3();
  frameHooks.push(() => {
    const any = modes.some(m => m.on());
    root.visible = built && showFx && !any; leaders.visible = root.visible && showLabels; labelBox.hidden = !(leaders.visible);
    if (!root.visible) { tip.hidden = true; return; }
    if (showLabels) {
      const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
      for (const it of insts) { v.copy(it.anchor).project(camera); const ok = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05; it.label.style.display = ok ? '' : 'none'; if (ok) { it.label.style.left = ((v.x + 1) / 2 * w) + 'px'; it.label.style.top = ((1 - v.y) / 2 * h) + 'px'; } }
    }
  });

  // 체결부품 지오메트리 로드 후 생성 (기본 로딩 이후)
  while (!window.__loadDone) await new Promise(r => setTimeout(r, 100));   // 첫 화면 로딩 뒤에 불러옴
  await ensure(seq.fastener_ids);
  build();
  window.__fx = { insts, get built() { return built; }, rebuild: build, root };
}
