export const pad = (n) => String(n).padStart(2, '0');

export function ts(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export const dayStr = (d = new Date()) => ts(d).slice(0, 10);
export function startOfDay(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
export const monthStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);
export const nextMonthStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth() + 1, 1);
export const daysInMonth = (d = new Date()) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

export function parseDay(s) {
  if (!s) return null;
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}
export function daysUntil(dateStr, from = new Date()) {
  const d = parseDay(dateStr);
  if (!d) return null;
  return Math.round((d - startOfDay(from)) / 86400000);
}

export const fmt = (n) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const fmtUsd = (n) => '$' + (Math.round((Number(n) || 0) * 100) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const money = (n, cur = 'UZS') => (cur === 'USD' ? fmtUsd(n) : `${fmt(n)} so'm`);

export const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
export const humanDate = (s) => { const d = parseDay(s); return d ? `${d.getDate()}-${MONTHS[d.getMonth()]}` : ''; };

// ---------- v2 yordamchilari ----------
export const MONTHS_C = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
// Ism bo'yicha guruhlash kaliti: "Temur", " temur ", "Tеmur'" → "temur"
export const personKey = (s) => String(s || '').trim().toLowerCase().replace(/[ʻ’'`‘ʼ]/g, '').replace(/\s+/g, ' ');
export const ymOf = (d = new Date()) => dayStr(d).slice(0, 7);
export const ymStart = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1); };
export const ymAdd = (ym, n) => { const d = ymStart(ym); d.setMonth(d.getMonth() + n); return ymOf(d); };
export const monthName = (ym) => MONTHS_C[Number(ym.slice(5, 7)) - 1];
export const monthLabel = (ym) => `${monthName(ym)} ${ym.slice(0, 4)}`;
export const shortDate = (s) => { const d = parseDay(s); return d ? `${d.getDate()}-${MONTHS[d.getMonth()].slice(0, 3)}` : ''; };
// "Bugun" / "Ertaga" / "Kecha" / "12-dek · 4 kundan keyin" / "5-dek · 3 kun o'tdi"
export function whenLabel(s, from = new Date()) {
  const x = daysUntil(s, from);
  if (x === 0) return 'Bugun';
  if (x === 1) return 'Ertaga';
  if (x === -1) return 'Kecha';
  return x < 0 ? `${shortDate(s)} · ${-x} kun o'tdi` : `${shortDate(s)} · ${x} kundan keyin`;
}
