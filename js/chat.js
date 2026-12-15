// 설계 상담 대화창: ntfy.sh 중계. 웹 → in토픽, 브리지(총괄 PC) → out토픽.
import { CHAT } from './chat-config.js';

const LS = 'staria_chat_v1';
const load = () => { try { return JSON.parse(localStorage.getItem(LS) || '[]'); } catch (e) { return []; } };
const save = (a) => { try { localStorage.setItem(LS, JSON.stringify(a.slice(-100))); } catch (e) { /* 저장 불가 환경 */ } };
let msgs = load();           // {id, text, ts, reply?, status}
const parts = {};            // id -> {n, got:{}}
let lastHb = 0, es = null, open = false;

const esc = (s) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function inline(s) {
  s = esc(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|models\/[^\s)]+)\)/g, (m, t, u) => link(u, t));
  s = s.replace(/(^|[\s(])((?:https?:\/\/[^\s<)]+)|(?:models\/[^\s<)，,]+))/g, (m, p, u) => p + link(u, u));
  return s;
}
function link(u, t) {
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
btn.id = 'chatBtn'; btn.textContent = '💬 설계 상담';
const panel = document.createElement('section');
panel.id = 'chatPanel'; panel.hidden = true;
panel.innerHTML = `<div class="ch-head"><b>설계 상담</b><span id="chStat" class="dim">연결 확인 중…</span><button id="chClose" aria-label="닫기">✕</button></div>
<div id="chLog" class="ch-log"></div>
<div class="ch-note dim">이 대화는 외부 중계(ntfy.sh)를 거칩니다. 비밀번호·개인정보를 쓰지 마세요.</div>
<form id="chForm"><textarea id="chIn" rows="2" maxlength="${CHAT.maxLen}" placeholder="질문을 입력하세요 (Enter 전송, Shift+Enter 줄바꿈)"></textarea><button type="submit" id="chSend">전송</button></form>`;
document.body.append(btn, panel);
const $ = (id) => document.getElementById(id);

function render() {
  const log = $('chLog');
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
  log.innerHTML = msgs.length ? '' : '<p class="dim">설계 관련 질문을 남겨 주세요. 치수·도면·다운로드 위치를 안내해 드립니다.</p>';
  for (const m of msgs) {
    log.insertAdjacentHTML('beforeend', `<div class="ch-me">${esc(m.text).replace(/\n/g, '<br>')}</div>`);
    if (m.reply) log.insertAdjacentHTML('beforeend', `<div class="ch-bot">${md(m.reply)}</div>`);
    else if (m.status === 'offline') log.insertAdjacentHTML('beforeend', '<div class="ch-sys">총괄 PC 오프라인 — 메시지는 접수되었고, PC가 켜지면 답변이 도착합니다 (12시간 이내).</div>');
    else log.insertAdjacentHTML('beforeend', `<div class="ch-sys">${m.status === 'ack' ? '답변 작성 중…' : '전송됨, 접수 확인 중…'}</div>`);
  }
  if (atBottom || open) log.scrollTop = log.scrollHeight;
}
function setStat() {
  const on = Date.now() - lastHb < 100000;
  $('chStat').textContent = on ? '● 응답 가능' : '○ 확인 중 / 오프라인일 수 있음';
  $('chStat').style.color = on ? '#2e9e5b' : '';
}

function onOut(d) {
  if (d.type === 'hb') { lastHb = Date.now(); setStat(); return; }
  const m = msgs.find(x => x.id === d.id); if (!m) return;
  if (d.type === 'ack') { if (!m.reply) m.status = 'ack'; lastHb = Date.now(); setStat(); }
  else if (typeof d.reply === 'string') {
    const p = parts[d.id] ||= { n: d.n || 1, got: {} };
    p.n = d.n || 1; p.got[d.part || 1] = d.reply;
    if (Object.keys(p.got).length >= p.n) {
      m.reply = Object.keys(p.got).sort((a, b) => a - b).map(k => p.got[k]).join(''); m.status = 'done';
    }
  } else return;
  save(msgs); render();
}
function parseEv(data) { try { const e = JSON.parse(data); if (e.event && e.event !== 'message') return null; return JSON.parse(e.message); } catch (x) { return null; } }

async function history() {
  try {
    const r = await fetch(`${CHAT.server}/${CHAT.outTopic}/json?poll=1&since=12h`);
    const t = await r.text();
    for (const l of t.split('\n')) { if (!l.trim()) continue; const d = parseEv(l); if (d) onOut(d); }
  } catch (e) { /* 오프라인 */ }
}
function connect() {
  if (es) return;
  es = new EventSource(`${CHAT.server}/${CHAT.outTopic}/sse`);
  es.onmessage = (ev) => { const d = parseEv(ev.data); if (d) onOut(d); };
}
function sweepOffline() {
  const now = Date.now(); let ch = false;
  for (const m of msgs) if (!m.reply && m.status !== 'ack' && m.status !== 'offline' && now - m.ts > 25000) { m.status = 'offline'; ch = true; }
  if (ch) { save(msgs); render(); }
  setStat();
}

async function send(text) {
  const m = { id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), text, ts: Date.now(), status: 'sent' };
  msgs.push(m); save(msgs); render();
  try {
    const r = await fetch(`${CHAT.server}/${CHAT.inTopic}`, { method: 'POST', body: JSON.stringify({ id: m.id, text, ts: m.ts }) });
    if (!r.ok) throw new Error(r.status);
  } catch (e) { m.status = 'offline'; m.reply = '⚠ 전송 실패: 네트워크 또는 중계 서비스를 확인하세요.'; save(msgs); render(); }
}
function toggle(v) {
  open = v; panel.hidden = !v; btn.hidden = v && matchMedia('(max-width:760px)').matches;
  if (v) { connect(); history().then(render); render(); setStat(); $('chIn').focus(); }
}
btn.onclick = () => toggle(true);
$('chClose').onclick = () => toggle(false);
$('chForm').onsubmit = (e) => {
  e.preventDefault(); const t = $('chIn').value.trim();
  if (!t) return; if (t.length > CHAT.maxLen) return;
  $('chIn').value = ''; send(t);
};
$('chIn').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chForm').requestSubmit(); } };
setInterval(sweepOffline, 5000);
