// 도면 탭: 리비전별 목록(manifest 자동), PDF 뷰어(pdf.js 3.11.174 고정), DXF 뷰어(dxf-parser 1.1.2 고정 + canvas), 이전 리비전 나란히 비교.
import { loadManifest, fmt } from './common.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const man = await loadManifest();
const sets = man.drawing_sets || [];
const STD = (man.drawing_std && man.drawing_std.layers) || {};
const allFiles = sets.flatMap(s => s.files);
const byUrl = (u) => allFiles.find(f => man.base + f.file === u || f.file === u || ('models/' + f.file) === u || u.endsWith(f.file));

// ---------- 목록 ----------
function renderTree(filter = '') {
  const q = filter.trim().toLowerCase();
  const t = $('dTree'); t.innerHTML = '';
  for (const s of sets.slice().reverse()) {
    if (s.compare_only) continue;   // 직전 리비전은 비교 전용(목록에 표시하지 않음)
    const fs = s.files.filter(f => !q || (f.name + ' ' + f.part + ' ' + f.variant).toLowerCase().includes(q));
    if (!fs.length) continue;
    const hd = document.createElement('div'); hd.className = 'd-rev'; hd.innerHTML = `<b>${esc(s.label)}</b> <span class="dim">현재 리비전 · ${fs.length}개</span>`; t.appendChild(hd);
    for (const c of (s.cats || [{ id: 'all', label: '도면' }])) {
      const cf = fs.filter(f => (f.cat || 'all') === c.id); if (!cf.length) continue;
      const d = document.createElement('details'); d.open = c.id !== 'ref' || !!q;
      d.innerHTML = `<summary><b>${esc(c.label)}</b> <span class="dim">${cf.length}</span></summary>`;
      const box = document.createElement('div'); box.className = 'd-files';
      for (const f of cf) {
        const a = document.createElement('a'); a.href = '#'; a.className = 'd-file'; a.dataset.f = f.file;
        a.innerHTML = `<span class="d-k dk-${f.kind}">${f.kind.toUpperCase()}</span> ${esc(f.name)} <span class="dim">${(f.size_bytes / 1024).toFixed(0)} KB</span>`;
        a.onclick = (e) => { e.preventDefault(); openFile(f); };
        box.appendChild(a);
      }
      d.appendChild(box); t.appendChild(d);
    }
  }
  if (!t.children.length) t.innerHTML = '<p class="dim">도면이 없습니다.</p>';
}
$('dSearch').oninput = () => renderTree($('dSearch').value);
if (man.drawing_std) $('dStd').innerHTML = `레이어명은 도면 그대로 표시합니다. KS 기준: <a href="${man.base + man.drawing_std.file}" target="_blank" rel="noopener">STANDARD.md</a> (등록 레이어 ${Object.keys(STD).length}개와 대조해 'KS' 표시)`;

// ---------- 뷰어 공통 ----------
const panes = [];
function clearPanes() { panes.forEach(p => p.destroy && p.destroy()); panes.length = 0; $('dPanes').innerHTML = ''; }
function addPane(f, label) {
  const el = document.createElement('section'); el.className = 'd-pane';
  el.innerHTML = `<div class="d-pane-h"><b>${esc(label || f.name)}</b> <span class="dim">${esc(f.rev.replace('Rev', 'Rev '))}</span></div><div class="d-pane-b"></div>`;
  $('dPanes').appendChild(el);
  const body = el.querySelector('.d-pane-b');
  const pane = f.kind === 'pdf' ? new PdfPane(body, man.base + f.file) : new DxfPane(body, man.base + f.file);
  pane.file = f; panes.push(pane); return pane;
}

let current = null, cmpFile = null;
function candidates(f) {
  const sameKind = allFiles.filter(x => x.rev !== f.rev && x.kind === f.kind && x.part === f.part && (x.cat === f.cat || !x.cat));
  const exact = sameKind.filter(x => x.variant === f.variant);
  const ordered = (exact.length ? exact : sameKind).slice().sort((a, b) => (a.rev < b.rev ? 1 : -1));
  const older = ordered.filter(x => revIndex(x.rev) < revIndex(f.rev));
  return { all: ordered, def: older[0] || ordered[0] || null };
}
const revIndex = (r) => sets.findIndex(s => s.rev === r);

function openFile(f, cmp) {
  current = f; cmpFile = null; clearPanes();
  $('dTitle').textContent = f.name;
  const dl = $('dDl'); dl.hidden = false; dl.href = man.base + f.file; dl.download = f.name;
  history.replaceState(null, '', '?f=' + encodeURIComponent(man.base + f.file) + (cmp ? '&cmp=' + encodeURIComponent(man.base + cmp.file) : ''));
  document.querySelectorAll('.d-file').forEach(a => a.classList.toggle('on', a.dataset.f === f.file));
  const c = candidates(f);
  $('dCmpWrap').hidden = !c.all.length;
  const sel = $('dCmpSel'); sel.innerHTML = c.all.map(x => `<option value="${esc(x.file)}">${esc(x.rev.replace('Rev', 'Rev '))} · ${esc(x.name)}</option>`).join(''); sel.hidden = true;
  $('dSyncWrap').hidden = true; $('dCmp').checked = false;
  addPane(f);
  if (cmp) { $('dCmp').checked = true; sel.value = cmp.file; enableCompare(cmp); }
  if (innerWidth < 760) document.getElementById('dList').classList.add('collapsed');
}
function enableCompare(g) {
  cmpFile = g; $('dCmpSel').hidden = false; $('dSyncWrap').hidden = !(current.kind === 'pdf');
  while (panes.length > 1) { const p = panes.pop(); p.destroy && p.destroy(); }
  [...$('dPanes').children].slice(1).forEach(n => n.remove());
  $('dPanes').classList.add('cmp'); addPane(g, '비교: ' + g.name);
  link();
}
$('dCmp').onchange = () => {
  if ($('dCmp').checked) { const f = byUrl($('dCmpSel').value) || candidates(current).def; if (f) enableCompare(f); }
  else { cmpFile = null; $('dCmpSel').hidden = true; $('dSyncWrap').hidden = true; $('dPanes').classList.remove('cmp'); while (panes.length > 1) { const p = panes.pop(); p.destroy && p.destroy(); } [...$('dPanes').children].slice(1).forEach(n => n.remove()); }
};
$('dCmpSel').onchange = () => { const f = allFiles.find(x => x.file === $('dCmpSel').value); if (f) enableCompare(f); };
// PDF 동기화(페이지·확대)
function link() { if (panes.length === 2 && panes[0] instanceof PdfPane && panes[1] instanceof PdfPane) { panes[0].peer = panes[1]; panes[1].peer = panes[0]; } }

// ---------- PDF ----------
class PdfPane {
  constructor(root, url) {
    this.root = root; this.page = 1; this.scale = 0; this.doc = null;
    root.innerHTML = `<div class="d-tool"><button data-a="prev">◀</button><span class="pg">1 / –</span><button data-a="next">▶</button><button data-a="out">−</button><button data-a="in">＋</button><button data-a="fit">폭 맞춤</button></div><div class="d-scroll"><canvas></canvas></div>`;
    this.cv = root.querySelector('canvas'); this.pg = root.querySelector('.pg'); this.sc = root.querySelector('.d-scroll');
    root.querySelector('.d-tool').onclick = (e) => { const a = e.target.dataset.a; if (!a) return; if (a === 'prev') this.go(this.page - 1); else if (a === 'next') this.go(this.page + 1); else if (a === 'in') this.zoom(1.25); else if (a === 'out') this.zoom(0.8); else this.fit(); };
    this.sc.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.zoom(e.deltaY < 0 ? 1.1 : 0.9); } }, { passive: false });
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    window.pdfjsLib.getDocument(url).promise.then(d => { this.doc = d; this.fit(); }).catch(e => { root.querySelector('.d-scroll').innerHTML = `<p class="warn-t">PDF 를 열 수 없습니다: ${esc(e.message)}</p>`; });
  }
  async draw() {
    if (!this.doc) return;
    const pg = await this.doc.getPage(this.page), dpr = window.devicePixelRatio || 1;
    const vp = pg.getViewport({ scale: this.scale * dpr });
    this.cv.width = vp.width; this.cv.height = vp.height; this.cv.style.width = vp.width / dpr + 'px'; this.cv.style.height = vp.height / dpr + 'px';
    if (this.task) { try { this.task.cancel(); } catch (e) { /* 무시 */ } }
    this.task = pg.render({ canvasContext: this.cv.getContext('2d'), viewport: vp });
    try { await this.task.promise; } catch (e) { /* 취소 */ }
    this.pg.textContent = `${this.page} / ${this.doc.numPages}`;
  }
  go(n, fromPeer) { if (!this.doc) return; this.page = Math.min(this.doc.numPages, Math.max(1, n)); this.draw(); if (!fromPeer && this.peer && $('dSync').checked) this.peer.go(this.page, true); }
  zoom(k, fromPeer) { this.scale = Math.min(8, Math.max(0.2, this.scale * k)); this.draw(); if (!fromPeer && this.peer && $('dSync').checked) this.peer.zoom(k, true); }
  async fit(fromPeer) { if (!this.doc) return; const pg = await this.doc.getPage(this.page); this.scale = (this.sc.clientWidth - 16) / pg.getViewport({ scale: 1 }).width; this.draw(); if (!fromPeer && this.peer && $('dSync').checked) this.peer.fit(true); }
}

// ---------- DXF ----------
const ACI = (() => {   // AutoCAD Color Index → RGB (1~9 표준색, 10~249 색상환 근사, 250~255 회색)
  const base = { 1: '#ff0000', 2: '#ffff00', 3: '#00c000', 4: '#00e5e5', 5: '#2060ff', 6: '#ff00ff', 7: null, 8: '#808080', 9: '#c0c0c0' };
  return (i) => {
    if (i in base) return base[i];
    if (i >= 250 && i <= 255) { const g = [51, 91, 132, 173, 214, 255][i - 250]; return `rgb(${g},${g},${g})`; }
    if (i >= 10 && i <= 249) {
      const h = ((Math.floor((i - 10) / 10)) * 15) % 360, v = [1, 1, 0.65, 0.65, 0.5, 0.5, 0.3, 0.3, 0.15, 0.15][(i - 10) % 10], s = (i - 10) % 2 ? 0.5 : 1;
      return `hsl(${h} ${Math.round(s * 100)}% ${Math.round(v * 50)}%)`;
    }
    return null;
  };
})();
const DASH = { HIDDEN: [6, 3], HIDDEN2: [3, 1.5], DASHED: [8, 4], DASHED2: [4, 2], CENTER: [14, 3, 3, 3], CENTER2: [7, 1.5, 1.5, 1.5], PHANTOM: [14, 3, 3, 3, 3, 3], DASHDOT: [8, 3, 1.5, 3], DOT: [1.5, 3], DOTX2: [1, 1.5] };

class DxfPane {
  constructor(root, url) {
    this.root = root; this.layers = {}; this.prims = []; this.texts = []; this.vis = {}; this.measure = false; this.pts = [];
    root.innerHTML = `<div class="d-tool"><button data-a="fit">전체 보기</button><button data-a="m" id="mBtn">📏 거리 측정</button><button data-a="all">레이어 전체 켜기</button><button data-a="none">전체 끄기</button><span class="dim d-stat">좌표 –</span></div>
      <div class="d-dxf"><div class="d-cv"><canvas></canvas></div><div class="d-layers"></div></div>`;
    this.cv = root.querySelector('canvas'); this.ctx = this.cv.getContext('2d'); this.stat = root.querySelector('.d-stat'); this.lbox = root.querySelector('.d-layers');
    root.querySelector('.d-tool').onclick = (e) => { const a = e.target.dataset.a; if (!a) return; if (a === 'fit') this.fit(); else if (a === 'm') { this.measure = !this.measure; this.pts = []; e.target.classList.toggle('on', this.measure); this.draw(); } else { Object.keys(this.layers).forEach(k => { this.vis[k] = a === 'all'; }); this.layerUi(); this.draw(); } };
    this.bind();
    fetch(url).then(r => r.text()).then(t => this.load(t)).catch(e => { root.querySelector('.d-cv').innerHTML = `<p class="warn-t">DXF 를 열 수 없습니다: ${esc(e.message)}</p>`; });
    this.ro = new ResizeObserver(() => { this.resize(); this.draw(); }); this.ro.observe(root.querySelector('.d-cv'));
  }
  destroy() { this.ro && this.ro.disconnect(); }
  load(text) {
    let dxf; try { dxf = new window.DxfParser().parseSync(text); } catch (e) { this.root.querySelector('.d-cv').innerHTML = `<p class="warn-t">DXF 해석 실패: ${esc(e.message)}</p>`; return; }
    this.dxf = dxf;
    const lt = (dxf.tables && dxf.tables.lineType && dxf.tables.lineType.lineTypes) || {};
    const ly = (dxf.tables && dxf.tables.layer && dxf.tables.layer.layers) || {};
    for (const [name, L] of Object.entries(ly)) this.layers[name] = { name, aci: L.colorIndex ?? L.color, rgb: L.color > 255 ? '#' + (L.color).toString(16).padStart(6, '0') : null, ltype: (L.lineTypeName || 'Continuous'), count: 0, hidden: L.visible === false || L.frozen };
    this.flatten(dxf.entities || [], null, 0);
    for (const n of Object.keys(this.layers)) this.vis[n] = !this.layers[n].hidden;
    for (const [n, l] of Object.entries(this.layers)) { l.pattern = (lt[l.ltype] && lt[l.ltype].pattern) ? lt[l.ltype].pattern.map(p => p.elementLength).join(' ') : ''; }
    this.layerUi(); this.resize(); this.fit();
  }
  layer(name) { return this.layers[name] || (this.layers[name] = { name, aci: 7, ltype: 'Continuous', count: 0 }); }
  flatten(ents, M, depth) {
    const tf = (p) => M ? { x: M.a * p.x + M.c * p.y + M.e, y: M.b * p.x + M.d * p.y + M.f } : { x: p.x, y: p.y };
    for (const e of ents) {
      const L = this.layer(e.layer || '0'); L.count++;
      const base = { layer: L.name, ci: e.colorIndex, rgb: e.color > 255 ? '#' + e.color.toString(16).padStart(6, '0') : null, lt: e.lineType };
      const pushLine = (pts, closed) => { if (pts.length > 1) this.prims.push({ ...base, pts: pts.map(tf), closed }); };
      switch (e.type) {
        case 'LINE': pushLine(e.vertices, false); break;
        case 'LWPOLYLINE': case 'POLYLINE': {
          const out = [], v = e.vertices || [];
          for (let i = 0; i < v.length; i++) {
            const a = v[i], b = v[(i + 1) % v.length];
            out.push({ x: a.x, y: a.y });
            if (a.bulge && (i < v.length - 1 || e.shape)) { const arc = bulgePts(a, b, a.bulge); out.push(...arc); }
          }
          pushLine(out, !!e.shape); break; }
        case 'ARC': pushLine(arcPts(e.center, e.radius, e.startAngle, e.endAngle), false); break;
        case 'CIRCLE': pushLine(arcPts(e.center, e.radius, 0, Math.PI * 2, 72), true); this.prims[this.prims.length - 1].center = tf(e.center); break;
        case 'ELLIPSE': { const c = e.center, mx = e.majorAxisEndPoint, ar = e.axisRatio, n = 72, pts = []; const a0 = e.startAngle ?? 0, a1 = e.endAngle ?? Math.PI * 2; for (let i = 0; i <= n; i++) { const t = a0 + (a1 - a0) * i / n; pts.push({ x: c.x + mx.x * Math.cos(t) - mx.y * ar * Math.sin(t), y: c.y + mx.y * Math.cos(t) + mx.x * ar * Math.sin(t) }); } pushLine(pts, false); break; }
        case 'SPLINE': pushLine((e.fitPoints && e.fitPoints.length ? e.fitPoints : e.controlPoints) || [], false); break;
        case 'SOLID': case '3DFACE': pushLine([...(e.points || e.vertices || [])], true); break;
        case 'POINT': { const p = tf(e.position); this.prims.push({ ...base, pts: [p, { x: p.x + 0.01, y: p.y }], closed: false }); break; }
        case 'TEXT': case 'MTEXT': { const p = tf(e.startPoint || e.position || { x: 0, y: 0 }); const rot = ((e.rotation || 0) * Math.PI / 180) + (M ? Math.atan2(M.b, M.a) : 0); this.texts.push({ ...base, x: p.x, y: p.y, h: (e.textHeight || e.height || 2.5) * (M ? Math.hypot(M.a, M.b) : 1), rot, str: String(e.text || '').replace(/\\P/g, '\n').replace(/\\[A-Za-z][^;]*;|[{}]/g, '') }); break; }
        case 'INSERT': case 'DIMENSION': {
          const name = e.name || e.block, blk = this.dxf.blocks && this.dxf.blocks[name]; if (!blk || depth > 4) break;
          const pos = e.position || { x: 0, y: 0 }, sx = e.xScale ?? 1, sy = e.yScale ?? 1, r = (e.rotation || 0) * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
          let m = e.type === 'DIMENSION' ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : { a: cs * sx, b: sn * sx, c: -sn * sy, d: cs * sy, e: pos.x, f: pos.y };
          if (M) m = { a: M.a * m.a + M.c * m.b, b: M.b * m.a + M.d * m.b, c: M.a * m.c + M.c * m.d, d: M.b * m.c + M.d * m.d, e: M.a * m.e + M.c * m.f + M.e, f: M.b * m.e + M.d * m.f + M.f };
          this.flatten(blk.entities || [], m, depth + 1); break; }
        default: break;
      }
    }
  }
  colorOf(p) {
    const L = this.layers[p.layer] || {}; let rgb = p.rgb;
    if (!rgb) { let ci = p.ci; if (ci === undefined || ci === 256 || ci === 0) ci = L.aci; rgb = L.rgb && (p.ci === undefined || p.ci === 256) ? L.rgb : ACI(ci); }
    const fg = getComputedStyle(document.body).color;
    if (!rgb) return fg;
    // 흰색(ACI 7/255 등)은 배경 대비를 위해 글자색으로 대체, 반대로 어두운 배경에서 검정도 동일
    const m = /^#([0-9a-f]{6})$/i.exec(rgb) || null; let lum = null;
    if (m) { const n = parseInt(m[1], 16); lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; }
    else { const r = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(rgb); if (r) lum = (0.299 * r[1] + 0.587 * r[2] + 0.114 * r[3]) / 255; }
    if (lum !== null) { const bg = getComputedStyle(document.body).getPropertyValue('--canvas').trim() || '#fff'; const bm = /^#([0-9a-f]{6})$/i.exec(bg); if (bm) { const n = parseInt(bm[1], 16); const bl = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; if (Math.abs(bl - lum) < 0.25) return fg; } }
    return rgb;
  }
  resize() { const b = this.root.querySelector('.d-cv'); const dpr = window.devicePixelRatio || 1; this.W = b.clientWidth; this.H = b.clientHeight; this.cv.width = this.W * dpr; this.cv.height = this.H * dpr; this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px'; this.dpr = dpr; }
  bounds() {
    let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
    for (const p of this.prims) { if (!this.vis[p.layer]) continue; for (const q of p.pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } }
    if (x0 > x1) return { x0: 0, y0: 0, x1: 420, y1: 297 };
    return { x0, y0, x1, y1 };
  }
  fit() { const b = this.bounds(), w = b.x1 - b.x0 || 1, h = b.y1 - b.y0 || 1; this.s = Math.min((this.W - 20) / w, (this.H - 20) / h); this.ox = 10 - b.x0 * this.s + ((this.W - 20) - w * this.s) / 2; this.oy = 10 - b.y0 * this.s + ((this.H - 20) - h * this.s) / 2; this.draw(); }
  sx(x) { return x * this.s + this.ox; } sy(y) { return this.H - (y * this.s + this.oy); }
  wx(px) { return (px - this.ox) / this.s; } wy(py) { return (this.H - py - this.oy) / this.s; }
  draw() {
    const c = this.ctx; if (!c || !this.s) return;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, this.W, this.H);
    const bg = getComputedStyle(document.body).getPropertyValue('--canvas').trim(); c.fillStyle = bg || '#fff'; c.fillRect(0, 0, this.W, this.H);
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (const p of this.prims) {
      if (!this.vis[p.layer]) continue;
      const ltn = String(p.lt && p.lt !== 'BYLAYER' ? p.lt : (this.layers[p.layer] || {}).ltype || '').toUpperCase(), d = DASH[ltn];
      c.setLineDash(d ? d.map(v => v * 1.2) : []); c.strokeStyle = this.colorOf(p); c.lineWidth = /FRAME|OUTLINE|CUT|PROFILE/.test(p.layer) ? 1.6 : 1;
      c.beginPath(); p.pts.forEach((q, i) => i ? c.lineTo(this.sx(q.x), this.sy(q.y)) : c.moveTo(this.sx(q.x), this.sy(q.y))); if (p.closed) c.closePath(); c.stroke();
    }
    c.setLineDash([]);
    for (const t of this.texts) {
      if (!this.vis[t.layer]) continue; const px = t.h * this.s; if (px < 3) continue;
      c.save(); c.translate(this.sx(t.x), this.sy(t.y)); c.rotate(-t.rot); c.fillStyle = this.colorOf(t); c.font = `${px}px sans-serif`; c.textBaseline = 'alphabetic';
      t.str.split('\n').forEach((ln, i) => c.fillText(ln, 0, i * px * 1.2)); c.restore();
    }
    if (this.pts.length) {
      c.fillStyle = '#ff2fa0'; c.strokeStyle = '#ff2fa0'; c.lineWidth = 1.5;
      this.pts.forEach(q => { c.beginPath(); c.arc(this.sx(q.x), this.sy(q.y), 4, 0, 7); c.fill(); });
      if (this.pts.length === 2) { const [a, b] = this.pts; c.beginPath(); c.moveTo(this.sx(a.x), this.sy(a.y)); c.lineTo(this.sx(b.x), this.sy(b.y)); c.stroke(); const L = Math.hypot(b.x - a.x, b.y - a.y); const lab = `${L.toFixed(2)} mm (Δx ${(b.x - a.x).toFixed(2)}, Δy ${(b.y - a.y).toFixed(2)})`; c.font = '12px sans-serif'; const w = c.measureText(lab).width; const mx = (this.sx(a.x) + this.sx(b.x)) / 2, my = (this.sy(a.y) + this.sy(b.y)) / 2; c.fillStyle = '#ff2fa0'; c.fillRect(mx - 3, my - 14, w + 6, 17); c.fillStyle = '#fff'; c.fillText(lab, mx, my - 1); }
    }
  }
  snap(px, py) {
    let best = null, bd = 10 * 10;
    for (const p of this.prims) { if (!this.vis[p.layer]) continue; const cand = p.center ? [p.center] : (p.pts.length > 200 ? [] : p.pts); for (const q of cand) { const dx = this.sx(q.x) - px, dy = this.sy(q.y) - py, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = q; } } }
    return best || { x: this.wx(px), y: this.wy(py) };
  }
  bind() {
    const cv = this.cv, ptr = new Map(); let pan = null, pinch = 0, moved = false;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, pos(e)); moved = false; if (ptr.size === 1) pan = { p: pos(e), ox: this.ox, oy: this.oy }; if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    cv.addEventListener('pointermove', (e) => {
      const p = pos(e); if (ptr.has(e.pointerId)) ptr.set(e.pointerId, p);
      this.stat.textContent = `X ${this.wx(p[0]).toFixed(1)}  Y ${this.wy(p[1]).toFixed(1)} mm`;
      if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch); pinch = d; moved = true; }
      else if (pan && ptr.size === 1) { const dx = p[0] - pan.p[0], dy = p[1] - pan.p[1]; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; this.ox = pan.ox + dx; this.oy = pan.oy - dy; this.draw(); }
    });
    const up = (e) => { const was = ptr.size === 1 && !moved; ptr.delete(e.pointerId); if (ptr.size < 2) pinch = 0; if (was && this.measure) { const p = pos(e), q = this.snap(p[0], p[1]); if (this.pts.length >= 2) this.pts = []; this.pts.push(q); this.draw(); } pan = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const p = pos(e); this.zoomAt(p[0], p[1], e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  }
  zoomAt(px, py, k) { const wx = this.wx(px), wy = this.wy(py); this.s *= k; this.ox = px - wx * this.s; this.oy = this.H - py - wy * this.s; this.draw(); }
  layerUi() {
    const rows = Object.values(this.layers).filter(l => l.count || true).sort((a, b) => a.name.localeCompare(b.name));
    this.lbox.innerHTML = '<div class="dim" style="font-size:11px">레이어 (이름 그대로)</div>' + rows.map(l => {
      const ks = STD[l.name], col = ACI(l.aci) || 'var(--fg)';
      return `<label class="d-ly" title="${esc(ks ? 'KS 기준: ' + ks.kind + ' · ' + ks.use + ' · ACI ' + ks.aci + ' · ' + ks.ltype : '기준서에 없는 레이어')}"><input type="checkbox" data-l="${esc(l.name)}" ${this.vis[l.name] ? 'checked' : ''}> <i style="background:${col}"></i><b>${esc(l.name)}</b> ${ks ? '<span class="d-ks">KS</span>' : ''}<span class="dim"> ${esc(l.ltype)}${l.pattern ? ' [' + esc(l.pattern) + ']' : ''} · ${l.count}</span></label>`;
    }).join('');
    this.lbox.querySelectorAll('input').forEach(i => i.onchange = () => { this.vis[i.dataset.l] = i.checked; this.draw(); });
  }
}
function arcPts(c, r, a0, a1, n) {
  while (a1 < a0) a1 += Math.PI * 2;
  const steps = n || Math.max(8, Math.ceil((a1 - a0) / (Math.PI / 36))), pts = [];
  for (let i = 0; i <= steps; i++) { const t = a0 + (a1 - a0) * i / steps; pts.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }); }
  return pts;
}
function bulgePts(a, b, bulge) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); if (!d) return [];
  const th = 4 * Math.atan(bulge), r = d / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2), cx = (a.x + b.x) / 2 - dy / d * h, cy = (a.y + b.y) / 2 + dx / d * h;
  const a0 = Math.atan2(a.y - cy, a.x - cx), pts = [], n = Math.max(4, Math.ceil(Math.abs(th) / (Math.PI / 36)));
  for (let i = 1; i < n; i++) { const t = a0 + th * i / n; pts.push({ x: cx + Math.abs(r) * Math.cos(t), y: cy + Math.abs(r) * Math.sin(t) }); }
  return pts;
}

// ---------- 시작 ----------
renderTree();
const qp = new URLSearchParams(location.search);
const want = qp.get('f'), wantCmp = qp.get('cmp');
if (want) {
  const f = byUrl(decodeURIComponent(want));
  if (f) { const c = wantCmp ? byUrl(decodeURIComponent(wantCmp)) : null; openFile(f, c || undefined); }
  else $('dTitle').textContent = '요청한 도면을 목록에서 찾을 수 없습니다: ' + want;
} else if (sets.length) {
  const latest = sets[sets.length - 1], first = latest.files.find(x => x.kind === 'pdf' && x.variant === '합본') || latest.files[0];
  if (first && innerWidth >= 760) openFile(first);
}
window.__dwg = { panes, openFile, allFiles };
