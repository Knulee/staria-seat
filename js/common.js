// 매니페스트 로드: 게시본은 ./models, 개발 중엔 shared/stl 또는 sample 로 대체
const SOURCES = [
  { base: './models/', label: '실제 모델', sample: false },
];

export async function loadManifest() {
  for (const s of SOURCES) {
    try {
      const r = await fetch(s.base + 'manifest.json', { cache: 'no-cache' });
      if (!r.ok) continue;
      const m = await r.json();
      if (m.parts && m.parts.length) return { ...m, ...s };
    } catch (e) { /* 다음 후보 */ }
  }
  return { parts: [], base: '', label: '없음', sample: false };
}

export const BRACKET_WARN = '⚠ Rev G6.3 시제작 — 강도 미달, 탑승·주행 금지';
export const CAT = {
  interior: { name: '차량 실내', color: 0x9aa7b4 },
  rail: { name: '큰 레일', color: 0xe0a030 },
  rail_small: { name: '작은 레일', color: 0xd9822b },
  fixed_used: { name: '고정 브라켓 (사용)', color: 0xc8503c },
  fixed_unused: { name: '고정 브라켓 (미사용)', color: 0x8a8f94, opacity: 0.35 },
  sweep: { name: '2열 회전 범위 (Rev C1, 단순화·반투명)', color: 0xb05fd0, opacity: 0.25 },
  seatlow: { name: '시트 하부 (05 · 회전원판·띠판)', color: 0x4fb286 },
  seat: { name: '시트 (검정 가죽)', color: 0x2a2a2f, rough: 0.45 },
  bracket: { name: '시트 하부·브라켓 (Rev C · 검토용)', color: 0x4fb286 },
  fastener: { name: 'KS 체결부품 (09, 조립 순서용)', color: 0xb8bcc2 },
  wire: { name: '배선 경로 (Rev E)', color: 0xff2fa0 },
  manikin: { name: '착석 마네킹 (05, 정지 착석용)', color: 0xe0b090 },
  doorref: { name: '슬라이딩도어 (참고, 반투명)', color: 0x5aa0ff, opacity: 0.22 },
  other: { name: '기타', color: 0x8bbf6a },
};
export const fmt = (v) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
export function banner(m) {
  const el = document.getElementById('banner');
  if (!el) return;
  if (!m.parts.length) { el.textContent = 'STL 목록(manifest.json)을 찾지 못했습니다. 로컬 서버로 실행했는지 확인하세요.'; el.hidden = false; }
  else if (m.sample) { el.textContent = '※ 아직 실제 STL이 없어 샘플 박스를 표시 중입니다.'; el.hidden = false; }
}

// ---- 공통 화면 요소: 안내 문구 + 테마 전환 ----
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
function applyTheme(t) { if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
applyTheme(store('theme'));
export function initChrome() {
  const h = document.querySelector('header');
  if (!h || document.getElementById('notice')) return;
  const b = document.createElement('button'); b.id = 'theme'; b.textContent = '◐ 테마'; b.title = '라이트/다크 전환';
  b.onclick = () => {
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const t = dark ? 'light' : 'dark'; applyTheme(t); store('theme', t);
    document.dispatchEvent(new Event('themechange'));
  };
  h.appendChild(b);
  const n = document.createElement('div'); n.id = 'notice';
  n.textContent = '※ 치수는 실측 전 가정값을 포함합니다.';
  h.after(n);
  const w = document.createElement('div'); w.id = 'bracketWarn'; w.textContent = BRACKET_WARN; n.after(w);
}
initChrome();
import('./chat.js').catch(() => { /* 서버 없이 열었을 때 등: 대화창 생략 */ });
