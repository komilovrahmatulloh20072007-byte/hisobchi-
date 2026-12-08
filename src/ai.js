// Groq orqali ovozni matnga aylantirish (Whisper) va erkin gapni tushunish (Llama)
// Kalit faqat Authorization sarlavhasida ishlatiladi — hech qachon logga yoki xatoga yozilmaydi.
import { listCategories } from './finance.js';
import { dayStr } from './util.js';

const BASE = 'https://api.groq.com/openai/v1';
const TIMEOUT = 20000;
const key = () => (process.env.GROQ_API_KEY || '').trim();
export const aiEnabled = () => !!key();

const STT_PROMPT = "so'm, ming, million, dollar, qarz, oldim, berdim, qaytardim, maqsad, oylik, oxirgisini, taksi, ovqat";
const PREFERRED = [
  'llama-3.3-70b-versatile',
  'llama-3.1-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama3-70b-8192',
];
// Llama chat modeli bo'lmasa (ba'zi akkauntlarda yo'q) — eng kuchli muqobillar
const FALLBACK = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const NOT_CHAT = /guard|whisper|orpheus|tts|distil|allam/i;

class AiError extends Error {}

async function groq(path, init = {}) {
  if (!aiEnabled()) throw new AiError('Ovozli rejim yoqilmagan (GROQ_API_KEY yo\'q)');
  let res;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${key()}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new AiError('AI xizmati 20 soniyada javob bermadi. Qayta urinib ko\'ring.');
    throw new AiError('AI xizmatiga ulanib bo\'lmadi. Internetni tekshiring.');
  }
  if (res.ok) return res.json();
  let detail = '';
  try { detail = (await res.json())?.error?.message || ''; } catch {}
  const s = res.status;
  if (s === 429) throw new AiError('AI limiti vaqtincha tugadi (429). Bir oz kutib, qayta urinib ko\'ring.');
  if (s === 401 || s === 403) throw new AiError('GROQ_API_KEY noto\'g\'ri yoki ruxsat yo\'q.');
  if (s === 413) throw new AiError('Audio fayl juda katta.');
  if (s === 404) throw new AiError('AI modeli topilmadi. .env dagi GROQ_MODEL ni tekshiring yoki bo\'sh qoldiring.');
  if (s === 400 && /audio|file|media/i.test(detail)) throw new AiError('Audio faylni o\'qib bo\'lmadi. Boshqa formatda yuboring.');
  if (s >= 500) throw new AiError(`AI xizmatida nosozlik (${s}). Keyinroq urinib ko'ring.`);
  throw new AiError(`AI so'rovi bajarilmadi (${s}).`);
}

// ================= Ovoz → matn =================
export async function transcribe(buffer, filename = 'voice.ogg') {
  const fd = new FormData();
  fd.append('file', new Blob([buffer]), filename);
  fd.append('model', 'whisper-large-v3');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  fd.append('prompt', STT_PROMPT);
  if (process.env.GROQ_STT_LANG) fd.append('language', process.env.GROQ_STT_LANG);
  const j = await groq('/audio/transcriptions', { method: 'POST', body: fd });
  return String(j.text || '').trim();
}

// ================= Model tanlash =================
let modelCache = null;
export async function pickModel() {
  const forced = (process.env.GROQ_MODEL || '').trim();
  if (forced) return forced;
  if (modelCache) return modelCache;
  try {
    const j = await groq('/models');
    const ids = (j.data || []).filter((m) => m.active !== false).map((m) => m.id).filter((id) => !NOT_CHAT.test(id));
    modelCache = PREFERRED.find((m) => ids.includes(m))
      || ids.find((id) => /llama/i.test(id) && /70b/i.test(id))
      || ids.find((id) => /llama/i.test(id))
      || FALLBACK.find((m) => ids.includes(m))
      || ids[0]
      || PREFERRED[0];
    return modelCache;
  } catch {
    return PREFERRED[0]; // ro'yxat olinmasa — keshlamaymiz, keyingi safar qayta tekshiramiz
  }
}

// ================= Matn → tuzilma =================
const WEEKDAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

async function systemPrompt() {
  const cats = await listCategories();
  const names = (k) => cats.filter((c) => c.kind === k).map((c) => c.name).join(', ');
  const now = new Date();
  return `Sen shaxsiy moliya botining tahlilchisisan. Foydalanuvchi o'zbekcha, ruscha yoki aralash gap yozadi/aytadi. Faqat bitta JSON obyekt qaytar, boshqa hech narsa yozma.

Bugun: ${dayStr(now)} (${WEEKDAYS[now.getDay()]}).

JSON sxemasi:
{"kind":"tx"|"debt"|"goal"|"salary"|"edit_last"|"unknown","type":"expense"|"income"|null,"amount":number,"currency":"UZS"|"USD","category":string|null,"note":string,"action":"take"|"give"|"repay"|"return"|null,"person":string|null,"reason":string|null,"due":"YYYY-MM-DD"|null,"dir":"in"|"out"|null}

Chiqim kategoriyalari: ${names('expense')}
Kirim kategoriyalari: ${names('income')}

Qoidalar:
- kind="tx": oddiy chiqim yoki kirim. type="expense" (ketdi, to'ladim, sarfladim, xarid, berdim do'konga...) yoki "income" (tushdi, keldi, ishlab topdim, freelance, sovg'a). category — yuqoridagi ro'yxatdan AYNAN bitta nom (type ga mos), mos kelmasa null.
- kind="debt": qarz. action: "take" = men kimdandir qarz oldim; "give" = men kimgadir qarz berdim; "repay" = men o'z qarzimni qaytardim; "return" = kimdir menga qarzini qaytardi ("Sardor qaytardi", "qaytib keldi"). person — ism bosh kelishikda, qo'shimchalarsiz ("Azizdan" → "Aziz", "Sardorga" → "Sardor"). type=null, category=null. reason — qarz sababi qisqa ("yo'l kira uchun" → "Yo'l kira"), aytilmasa null.
- kind="salary": ish haqi/oylik/maosh tushdi ("oylik tushdi uch yarim million", "maosh oldim"). amount — oylik summasi, note — izoh (masalan "jarima bor"). type=null, category=null.
- kind="goal": jamg'arma/maqsad/xazna. dir="in" maqsadga (jamg'armaga, xaznaga) pul qo'yish, "out" maqsaddan olish. type=null, category=null.
- kind="edit_last": oxirgi yozuvni o'zgartirish ("oxirgisini o'ttiz ming qil", "oxirgisini ovqat qil", "oxirgi yozuv xato, 30000 edi"). amount — yangi summa (o'zgarmasa 0), category — yangi kategoriya nomi (o'zgarmasa null).
- Tushunarsiz yoki summa yo'q bo'lsa kind="unknown", amount=0.
- amount — oddiy son. So'z bilan aytilgan sonlarni hisobla: bir 1, ikki 2, uch 3, to'rt 4, besh 5, olti 6, yetti 7, sakkiz 8, to'qqiz 9, o'n 10, yigirma 20, o'ttiz 30, qirq 40, ellik 50, oltmish 60, yetmish 70, sakson 80, to'qson 90, yuz 100, ming 1000, million 1000000, yarim 0.5. Misollar: "yigirma besh ming" → 25000; "bir yarim million" → 1500000; "uch yarim million" → 3500000; "besh yuz ming" → 500000; "yuz ming" → 100000; "25k" → 25000; "1.2 mln" → 1200000; ruscha "двадцать тысяч" → 20000, "полтора миллиона" → 1500000.
- currency: dollar, $, usd, доллар bo'lsa "USD" va amount dollarda (masalan "uch yuz dollar" → 300, "USD"). Aks holda "UZS".
- due: faqat qarz muddati aytilsa. "ertaga" → bugun+1, "indinga" → bugun+2, "15-dekabr"/"o'n beshinchi dekabrgacha" → shu sana; o'tib ketgan sana bo'lsa keyingi yil. Format YYYY-MM-DD, aks holda null.
- note — qisqa izoh, summasiz va fe'lsiz (masalan "taksi", "tushlik", "freelance"). Bo'sh bo'lishi mumkin.
- Ishlatilmagan maydonlar null bo'lsin.`;
}

const KINDS = ['tx', 'debt', 'goal', 'salary', 'edit_last', 'unknown'];
const ACTIONS = ['take', 'give', 'repay', 'return'];
const normName = (s) => String(s || '').toLowerCase().replace(/[ʻ’'`‘]/g, '').trim();

export async function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let kind = r.kind === 'xazna' ? 'goal' : KINDS.includes(r.kind) ? r.kind : 'unknown';
  let amount = Number(String(r.amount ?? '').replace(/[\s,]/g, ''));
  if (!Number.isFinite(amount) || amount < 0) amount = 0;
  const currency = String(r.currency).toUpperCase() === 'USD' ? 'USD' : 'UZS';
  amount = currency === 'USD' ? Math.round(amount * 100) / 100 : Math.round(amount);
  const note = typeof r.note === 'string' ? r.note.trim().slice(0, 120) : '';
  const out = {
    kind, type: null, amount, currency, category: null, category_id: null, note,
    action: null, person: null, reason: null, due: null, dir: null,
  };
  if (kind === 'tx') {
    out.type = r.type === 'income' ? 'income' : r.type === 'expense' ? 'expense' : null;
    const cats = await listCategories();
    const c = r.category ? cats.find((x) => normName(x.name) === normName(r.category)) : null;
    if (c) { out.category = c.name; out.category_id = c.id; if (!out.type) out.type = c.kind; }
    if (!out.type) out.type = 'expense';
    if (c && c.kind !== out.type) { out.category = null; out.category_id = null; }
  } else if (kind === 'debt') {
    out.action = ACTIONS.includes(r.action) ? r.action : null;
    out.person = typeof r.person === 'string' && r.person.trim() ? r.person.trim().slice(0, 60) : null;
    out.due = /^\d{4}-\d{2}-\d{2}$/.test(r.due || '') ? r.due : null;
    out.reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim().slice(0, 120) : null;
    if (!out.action) out.kind = 'unknown';
  } else if (kind === 'goal') {
    out.dir = r.dir === 'out' ? 'out' : 'in';
  } else if (kind === 'edit_last') {
    const cats = await listCategories();
    const c = r.category ? cats.find((x) => normName(x.name) === normName(r.category)) : null;
    if (c) { out.category = c.name; out.category_id = c.id; }
    if (!(amount > 0) && !c) out.kind = 'unknown';
    return out;
  }
  if (out.kind !== 'unknown' && !(amount > 0)) out.kind = 'unknown';
  return out;
}

export async function understand(text) {
  const t = String(text || '').trim();
  if (!t) return normalize(null);
  const model = await pickModel();
  const j = await groq('/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      // gpt-oss — "fikrlovchi" model: fikrlashni qisqa qilamiz, javobga joy qoldiramiz
      ...(/gpt-oss/i.test(model) ? { reasoning_effort: 'low', max_completion_tokens: 1500 } : { max_tokens: 400 }),
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: await systemPrompt() }, { role: 'user', content: t.slice(0, 1000) }],
    }),
  });
  let raw = null;
  try { raw = JSON.parse(j.choices?.[0]?.message?.content || 'null'); } catch {}
  if (!raw) throw new AiError('AI javobini tushunib bo\'lmadi. Qayta urinib ko\'ring.');
  return normalize(raw);
}

// Ilova / bot uchun: AI natijasini parse() formatiga o'tkazish
export function toParsed(u) {
  if (u.kind === 'tx') return { kind: 'tx', type: u.type, amount: u.amount, currency: u.currency, note: u.note };
  if (u.kind === 'debt') return { kind: 'debt', action: u.action, person: u.person, reason: u.reason || '', amount: u.amount, currency: u.currency, due: u.due };
  if (u.kind === 'goal') return { kind: 'goal', dir: u.dir, amount: u.amount, currency: u.currency, note: u.note };
  if (u.kind === 'salary') return { kind: 'salary', amount: u.amount, currency: u.currency, note: u.note };
  if (u.kind === 'edit_last') return { kind: 'edit', amount: u.amount > 0 ? u.amount : null, currency: u.currency, category_id: u.category_id, category: u.category };
  return null;
}
