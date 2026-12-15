// 설계 변경 요청 창: ntfy.sh 중계. 웹 → in토픽(요청·질문·ping), 브리지(총괄 PC) → out토픽(답변·ack·요청 카드 상태·하트비트).
import { CHAT } from './chat-config.js';

const LS = 'staria_chat_v2', LS1 = 'staria_chat_v1';
const ST = { received: '접수됨', assigned: '총괄 배정', in_progress: '진행 중', done: '완료', hold: '보류', note: '메모' };
const load = () => { try { const a = JSON.parse(localStorage.getItem(LS) || 'null'); if (a) return a; return JSON.parse(localStorage.getItem(LS1) || '[]').map(m => ({ ...m, kind: 'question' })); } catch (e) { return []; } };
const save = (a) => { try { localStorage.setItem(LS, JSON.stringify(a.slice(-150))); } catch (e) { /* 저장 불가 환경 */ } };
let msgs = load();
const parts = {};            // id -> {n, got:{}}
let lastHb = 0, es = null, open = false, tab = 'chat', pingTimer = null;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function inline(s) {
  s = esc(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|models\/[^\s)]+)\)/g, (m, t, u) => link(u, t));
  s = s.replace(/(^|[\s(])((?:https?:\/\/[^\s<)]+)|(?:models\/[^\s<)，,]+))/g, (m, p, u) => p + link(u, u));
  return s;
}
const isDwg = (u) => /^models\/.*\.(pdf|dxf)(\?|$)/i.test(u);
const dwgUrl = (u, cmp) => 'drawings.html?f=' + encodeURIComponent(u) + (cmp ? '&cmp=' + encodeURIComponent(cmp) : '');
function link(u, t) {
  if (isDwg(u)) return `<a href="${dwgUrl(u)}">${t}</a>`;   // 도면은 도면 탭에서 열기
  const dl = /^models\//.test(u) ? ` download="${u.split('/').pop()}"` : ' target="_blank" rel="noopener noreferrer"';
  return `<a href="${u}"${dl}>${t}</a>`;
}
export function md(text) {
  const out = []; let list = false, tbl = false;
  for (const line of text.split('\n')) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      if (list) { out.push('</ul>'); list = false; }
      if (!tbl) { out.push('<table class="ch-t">'); tbl = true; }
      out.push('<tr>' + line.trim().replace(/^\||\|$/g, '').split('|').map(c => '<td>' + inline(c.trim()) + '</td>').join('') + '</tr>');
      continue;
    }
    if (tbl) { out.push('</table>'); tbl = false; }
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (li) { if (!list) { out.push('<ul>'); list = true; } out.push('<li>' + inline(li[1]) + '</li>'); continue; }
    if (list) { out.push('</ul>'); list = false; }
    out.push(line.trim() ? '<p>' + inline(line.replace(/^#+\s*/, '')) + '</p>' : '');
  }
  if (list) out.push('</ul>');
  if (tbl) out.push('</table>');
  return out.join('');
}

// ---------- UI ----------
const btn = document.createElement('button');
btn.id = 'chatBtn'; btn.textContent = '📝 설계 변경 요청';
const panel = document.createElement('section');
panel.id = 'chatPanel'; panel.hidden = true;
panel.innerHTML = `<div class="ch-head"><b>설계 변경 요청</b><span id="chStat" class="dim">연결 확인 중…</span><button id="chClose" aria-label="닫기">✕</button></div>
<div class="ch-tabs"><button id="chTabChat" class="on">요청·대화</button><button id="chTabList">요청 목록</button></div>
<div class="ch-guide dim">치수 수정·형상 변경·파일 요청 등을 지시하세요. 총괄(Claude)이 담당 부서에 배정해 처리하고 결과를 이 창과 사이트에 반영합니다.</div>
<div id="chLog" class="ch-log"></div><div id="chList" class="ch-log" hidden></div>
<div class="ch-note dim">외부 중계(ntfy.sh) 경유 · 비밀번호·개인정보 금지</div>
<form id="chForm"><div class="ch-kind"><label><input type="radio" name="chKind" value="request" checked> 변경 요청</label><label><input type="radio" name="chKind" value="question"> 질문</label></div>
<div class="ch-row"><textarea id="chIn" rows="2" maxlength="${CHAT.maxLen}" placeholder="예: 2열 좌석 축을 X+20mm 이동하고 도어 간격을 다시 계산해 줘 (Enter 전송, Shift+Enter 줄바꿈)"></textarea><button type="submit" id="chSend">전송</button></div></form>`;
document.body.append(btn, panel);
const $ = (id) => document.getElementById(id);

const chip = (st) => `<span class="ch-chip ch-${st}">${ST[st] || st}</span>`;
const kindOf = (m) => m.kind === 'request' || m.cr ? 'request' : 'question';
function cardHtml(m) {
  const st = m.crStatus || (m.cr ? 'received' : null);
  let h = `<div class="ch-card"><div class="ch-card-h"><b>${esc(m.cr || '요청')}</b> ${st ? chip(st) : '<span class="ch-chip ch-wait">접수 확인 중</span>'}${m.dept ? ` <span class="dim">· ${esc(m.dept)}</span>` : ''}</div>`;
  h += `<div class="ch-card-b">${esc(m.text).replace(/\n/g, '<br>')}</div>`;
  if (m.history && m.history.length) h += '<ul class="ch-tl">' + m.history.map(x => `<li>${chip(x.status)} ${x.msg ? esc(x.msg) : ''}${(x.links || []).map(l => isDwg(l.url) ? ` <a href="${dwgUrl(l.url)}">${esc(l.title)}</a>` : ` <a href="${esc(l.url)}"${/^models\//.test(l.url) ? ` download="${esc(l.url.split('/').pop())}"` : ' target="_blank" rel="noopener noreferrer"'}>${esc(l.title)}</a>`).join('')}${x.drawing ? ` <a class="ch-dwg" href="${dwgUrl(x.drawing)}">📐 변경된 도면</a>` : ''}${x.drawing && x.prev_drawing ? ` <a class="ch-dwg" href="${dwgUrl(x.drawing, x.prev_drawing)}">↔ 이전 리비전과 비교</a>` : ''}<span class="dim"> ${new Date(x.ts * 1000 || x.t || Date.now()).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}</span></li>`).join('') + '</ul>';
  return h + '</div>';
}
function render() {
  const log = $('chLog');
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
  log.innerHTML = msgs.length ? '' : '<p class="dim">변경 요청을 지시하거나 질문을 남겨 주세요. 요청은 번호(CR-001…)가 붙은 카드로 상태가 갱신됩니다.</p>';
  for (const m of msgs) {
    if (kindOf(m) === 'request') log.insertAdjacentHTML('beforeend', cardHtml(m));
    else log.insertAdjacentHTML('beforeend', `<div class="ch-me">${esc(m.text).replace(/\n/g, '<br>')}</div>`);
    if (m.reply) log.insertAdjacentHTML('beforeend', `<div class="ch-bot">${md(m.reply)}</div>`);
    else if (m.stub) { /* 상태 카드만 */ }
    else if (m.status === 'offline') log.insertAdjacentHTML('beforeend', '<div class="ch-sys">총괄 PC 오프라인 — 메시지는 접수되어 켜지면 처리됩니다(12시간 이내).</div>');
    else if (!(kindOf(m) === 'request' && m.cr)) log.insertAdjacentHTML('beforeend', `<div class="ch-sys">${m.status === 'ack' ? '답변 작성 중…' : '전송됨, 접수 확인 중…'}</div>`);
    else log.insertAdjacentHTML('beforeend', '<div class="ch-sys">설계상담(08) 답변 대기 중…</div>');
  }
  if (atBottom || open) log.scrollTop = log.scrollHeight;
  const L = $('chList');
  const reqs = msgs.filter(m => kindOf(m) === 'request').slice().reverse();
  L.innerHTML = reqs.length ? reqs.map(m => `<div class="ch-li"><b>${esc(m.cr || '접수 대기')}</b> ${chip(m.crStatus || (m.cr ? 'received' : 'note'))} <span class="dim">${esc(m.dept || '')}</span><div>${esc(String(m.text).slice(0, 80))}</div><div class="dim">${m.ts ? new Date(m.ts).toLocaleString('ko-KR') : ''}</div></div>`).join('') : '<p class="dim">아직 요청이 없습니다. 최근 12시간 상태는 서버에서 다시 불러옵니다.</p>';
}
function setStat() {
  const on = Date.now() - lastHb < 150000;
  $('chStat').textContent = on ? '● 응답 가능' : (open && Date.now() - openAt < 12000 ? '○ 연결 확인 중…' : '○ 오프라인일 수 있음');
  $('chStat').style.color = on ? '#2e9e5b' : '';
}
let openAt = 0;

function onOut(d) {
  if (d.type === 'hb') { lastHb = Date.now(); setStat(); return; }
  if (d.type === 'cr') {
    let m = msgs.find(x => (d.id && x.id === d.id) || x.cr === d.cr);
    if (!m) { m = { id: d.id || 'stub_' + d.cr, kind: 'request', text: '(이 기기에 요청문 없음 — 다른 기기/브라우저에서 보낸 요청)', ts: (d.ts || 0) * 1000, status: 'ack', stub: true }; msgs.push(m); }
    m.cr = d.cr; m.kind = 'request'; if (d.dept) m.dept = d.dept; if (d.status !== 'note') m.crStatus = d.status;
    m.history ||= [];
    if (!m.history.some(x => x.ts === d.ts && x.status === d.status && x.msg === d.msg)) m.history.push({ status: d.status, msg: d.msg || '', links: d.links || [], drawing: d.drawing || '', prev_drawing: d.prev_drawing || '', ts: d.ts || 0 });
    lastHb = Math.max(lastHb, Date.now() - 1000); save(msgs); render(); setStat(); return;
  }
  const m = msgs.find(x => x.id === d.id); if (!m) return;
  if (d.type === 'ack') { if (!m.reply) m.status = 'ack'; lastHb = Date.now(); setStat(); }
  else if (typeof d.reply === 'string') {
    const p = parts[d.id] ||= { n: d.n || 1, got: {} };
    p.n = d.n || 1; p.got[d.part || 1] = d.reply;
    if (Object.keys(p.got).length >= p.n) { m.reply = Object.keys(p.got).sort((a, b) => a - b).map(k => p.got[k]).join(''); m.status = 'done'; }
  } else return;
  save(msgs); render();
}
function parseEv(data) { try { const e = JSON.parse(data); if (e.event && e.event !== 'message') return null; return JSON.parse(e.message); } catch (x) { return null; } }

const SERVERS = CHAT.servers || [CHAT.server];
async function history() {
  await Promise.all(SERVERS.map(async (s) => {
    try {
      const r = await fetch(`${s}/${CHAT.outTopic}/json?poll=1&since=12h`);
      const t = await r.text();
      for (const l of t.split('\n')) { if (!l.trim()) continue; const d = parseEv(l); if (d) onOut(d); }
    } catch (e) { /* 이 서버 오프라인 */ }
  }));
}
function connect() {
  if (es) return;
  es = SERVERS.map(s => { const e = new EventSource(`${s}/${CHAT.outTopic}/sse`); e.onmessage = (ev) => { const d = parseEv(ev.data); if (d) onOut(d); }; return e; });
}
function sweepOffline() {
  const now = Date.now(); let ch = false;
  for (const m of msgs) if (!m.reply && !m.cr && m.status !== 'ack' && m.status !== 'offline' && !m.stub && now - m.ts > 25000) { m.status = 'offline'; ch = true; }
  if (ch) { save(msgs); render(); }
  setStat();
}
async function post(obj) {   // 첫 서버가 한도(429)·장애면 다음 서버로
  let last = null;
  for (const s of SERVERS) {
    try { const r = await fetch(`${s}/${CHAT.inTopic}`, { method: 'POST', body: JSON.stringify(obj) }); if (r.ok) return; last = new Error(r.status); } catch (e) { last = e; }
  }
  throw last || new Error('no server');
}
const ping = () => post({ type: 'ping', ts: Date.now() }).catch(() => { /* 무시 */ });

async function send(text, kind) {
  const m = { id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), kind, text, ts: Date.now(), status: 'sent' };
  msgs.push(m); save(msgs); render();
  try { await post({ id: m.id, text, ts: m.ts, kind }); }
  catch (e) { m.status = 'offline'; m.reply = '⚠ 전송 실패: 네트워크 또는 중계 서비스(한도 초과 가능)를 확인하세요.'; save(msgs); render(); }
}
function toggle(v) {
  open = v; panel.hidden = !v; btn.hidden = v && matchMedia('(max-width:760px)').matches;
  if (v) { openAt = Date.now(); connect(); history().then(render); ping(); clearInterval(pingTimer); pingTimer = setInterval(ping, 90000); render(); setStat(); $('chIn').focus(); }
  else clearInterval(pingTimer);
}
function setTab(t) { tab = t; $('chLog').hidden = t !== 'chat'; $('chList').hidden = t !== 'list'; $('chForm').hidden = t !== 'chat'; $('chTabChat').classList.toggle('on', t === 'chat'); $('chTabList').classList.toggle('on', t === 'list'); }
btn.onclick = () => toggle(true);
$('chClose').onclick = () => toggle(false);
$('chTabChat').onclick = () => setTab('chat'); $('chTabList').onclick = () => setTab('list');
$('chForm').onsubmit = (e) => {
  e.preventDefault(); const t = $('chIn').value.trim();
  if (!t || t.length > CHAT.maxLen) return;
  const kind = document.querySelector('input[name=chKind]:checked').value;
  $('chIn').value = ''; send(t, kind);
};
$('chIn').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chForm').requestSubmit(); } };
setInterval(sweepOffline, 5000);
