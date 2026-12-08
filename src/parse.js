// Erkin matnni tushunish: "-25000 ovqat", "oylik 3500000", "qarz oldim Aziz 500k 15.12, telefon uchun",
// "maqsad 200000", "/edit 30000"
import { dayStr, startOfDay } from './util.js';

const UNIT = { k: 1e3, 'к': 1e3, ming: 1e3, mln: 1e6, million: 1e6, mlrd: 1e9 };
const USD_UNITS = ['$', 'usd', 'dollar', 'dollor'];
const MONTH_KEYS = [['yan', 0], ['fev', 1], ['mar', 2], ['apr', 3], ['may', 4], ['iyun', 5], ['iyul', 6], ['avg', 7], ['sen', 8], ['okt', 9], ['noy', 10], ['dek', 11]];

const clean = (s) => s.replace(/\s+/g, ' ').replace(/^[\s+\-−–,.]+|[\s,.]+$/g, '').trim();

export function parseAmount(input) {
  if (input == null) return null;
  // "25 000" -> "25000"
  const t = String(input).replace(/(\d)[\s ](?=\d{3}(?:\D|$))/g, '$1');
  const re = /(\$)?\s*(\d+(?:[.,]\d+)?)(?:\s*(\$|usd|dollar|dollor|mlrd|mln|million|ming|k|к)(?![a-zа-яʻ'’]))?/i;
  const m = t.match(re);
  if (!m) return null;
  let n = parseFloat(m[2].replace(',', '.'));
  const unit = (m[3] || '').toLowerCase();
  let currency = 'UZS';
  if (m[1] || USD_UNITS.includes(unit)) currency = 'USD';
  else if (UNIT[unit]) n *= UNIT[unit];
  if (!(n > 0)) return null;
  const rest = clean(t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length));
  return { amount: currency === 'USD' ? Math.round(n * 100) / 100 : Math.round(n), currency, rest };
}

export function extractDate(text) {
  const today = startOfDay();
  let day, month, year, m;
  m = text.match(/(\d{1,2})\s*-?\s*(yan|fev|mar|apr|may|iyun|iyul|avg|sen|okt|noy|dek)[a-zʻ'’]*/i);
  if (m) {
    day = +m[1];
    const low = m[2].toLowerCase();
    month = MONTH_KEYS.find(([k]) => low.startsWith(k))[1];
  } else {
    m = text.match(/(?:^|\s)(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?=\s|$)/);
    if (m) { day = +m[1]; month = +m[2] - 1; if (m[3]) year = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  }
  if (!m || day < 1 || day > 31 || month < 0 || month > 11) return { date: null, rest: text };
  if (!year) {
    year = today.getFullYear();
    if (new Date(year, month, day) < today) year += 1;
  }
  return { date: dayStr(new Date(year, month, day)), rest: clean(text.replace(m[0], ' ')) };
}

// "Temurdan" → "Temur", "Sardorga" → "Sardor" (qisqa ismlarga tegmaymiz: "Olga")
const stripCase = (w) => w.replace(/(dan|ga|ka|qa)$/i, (m, s) => (w.length - s.length >= 3 ? '' : m));
const KIN = /^(aka|opa|uka|singil|ota|ona|bro|amaki|tog'a|xola|amma)$/i;

// Qarz matnidan ism va sabab: "Temur yo'l kira uchun", "Aziz aka, telefon"
export function splitPersonReason(s) {
  const txt = clean(String(s || ''));
  if (!txt) return { person: '', reason: '' };
  const comma = txt.indexOf(',');
  if (comma > 0) {
    return { person: clean(txt.slice(0, comma)).split(' ').map((w, i) => (i === 0 ? stripCase(w) : w)).join(' '), reason: clean(txt.slice(comma + 1).replace(/\buchun\b/gi, ' ')) };
  }
  const words = txt.split(' ');
  if (/\buchun\b/i.test(txt) && words.length > 1) {
    const n = KIN.test(words[1] || '') ? 2 : 1;
    return { person: [stripCase(words[0]), ...words.slice(1, n)].join(' '), reason: clean(words.slice(n).join(' ').replace(/\buchun\b/gi, ' ')) };
  }
  return { person: words.map((w, i) => (i === 0 ? stripCase(w) : w)).join(' '), reason: '' };
}

export function parse(input) {
  const text = String(input || '').trim();
  if (!text) return null;
  const low = text.toLowerCase();

  // Oxirgi yozuvni tahrirlash: "/edit 30000", "/edit ovqat", "oxirgisini 30000 qil"
  const em = text.match(/^\/edit(?:@\w+)?(?:\s+([\s\S]*))?$/i) || text.match(/^oxirgi(?:sini|si|ni)?\s+(.+?)\s+(?:qil|qiling|ga o'zgartir|ga ozgartir)$/i);
  if (em) {
    const arg = clean(em[1] || '');
    if (!arg) return { kind: 'edit', amount: null, currency: 'UZS', category: null };
    const a = /^\D*\d/.test(arg) ? parseAmount(arg) : null;
    return { kind: 'edit', amount: a?.amount ?? null, currency: a?.currency || 'UZS', category: a ? (a.rest || null) : arg };
  }

  // Maqsad (eski "xazna" buyruqlari ham): "maqsad 200000", "maqsaddan 100000", "xaznaga 200k"
  const gm = low.match(/^(maqsad|xazna)(ga|dan)?(?=\s|$|\d)/);
  if (gm) {
    const a = parseAmount(text.slice(gm[0].length));
    if (!a) return { kind: 'error', error: 'Summani yozing: maqsad 200000' };
    return { kind: 'goal', dir: gm[2] === 'dan' ? 'out' : 'in', amount: a.amount, currency: a.currency, note: a.rest };
  }

  // Oylik: "oylik 3500000", "+3.5mln oylik", "oylik tushdi 3 350 000 (jarima bor)"
  if (/(^|[\s+])(oylik|maosh|ojlik)(\b|$)/i.test(low) && !/^[-−–]/.test(text)) {
    const a = parseAmount(text.replace(/^\+/, ''));
    if (a) {
      const note = clean(a.rest.replace(/\b(oylik\w*|maosh\w*|tushdi|keldi|oldim|berildi|so'm|som)\b/gi, ' ').replace(/[()]/g, ' '));
      return { kind: 'salary', amount: a.amount, currency: a.currency, note };
    }
  }

  // Qarz
  let action = null;
  if (/qaytardim/.test(low)) action = 'repay';
  else if (/qaytdi|qaytardi|qaytarib berdi/.test(low)) action = 'return';
  else if (/qarz/.test(low) && /oldim|olindi/.test(low)) action = 'take';
  else if (/qarz/.test(low) && /berdim|berildi/.test(low)) action = 'give';
  if (action) {
    const { date, rest } = extractDate(text);
    const a = parseAmount(rest);
    const left = clean(
      (a ? a.rest : rest)
        .replace(/(^|\s)(qarz\S*|oldim|olindi|berdim|berildi|qaytardim|qaytdi|qaytardi|qaytarib|berdi|dan|ga|so'm|som)(?=\s|,|$)/gi, ' ')
    );
    const { person, reason } = splitPersonReason(left);
    return { kind: 'debt', action, person, reason, amount: a?.amount ?? null, currency: a?.currency || 'UZS', due: date };
  }

  // Oddiy kirim/chiqim
  const a = parseAmount(text);
  if (!a) return null;
  const first = text[0];
  const type = first === '+' ? 'income' : (first === '-' || first === '−' || first === '–') ? 'expense' : null;
  return { kind: 'tx', type, amount: a.amount, currency: a.currency, note: a.rest };
}

// Forma maydonidan kelgan summa ("500k", "1.2mln", 25000)
export function toAmount(v) {
  if (typeof v === 'number') return v > 0 ? { amount: v, currency: 'UZS' } : null;
  const a = parseAmount(v);
  return a ? { amount: a.amount, currency: a.currency } : null;
}
