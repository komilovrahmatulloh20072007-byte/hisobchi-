import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webhookCallback } from 'grammy';
import { config } from './config.js';
import { db, ready, getSettings, setSetting } from './db.js';
import { parse, toAmount } from './parse.js';
import { usdRate, refreshRate } from './rate.js';
import { bot, sendExport } from './bot.js';
import { morning, evening } from './cron.js';
import * as F from './finance.js';
import { aiEnabled, transcribe, understand, toParsed } from './ai.js';
import { ts, dayStr, ymOf, monthLabel, monthName } from './util.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Telegram WebApp initData tekshiruvi
export function verifyInitData(initData) {
  if (!initData || !config.botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(config.botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(params.get('auth_date')) > 86400 * 7) return null;
  try { return JSON.parse(params.get('user')); } catch { return null; }
}

function auth(req, res, next) {
  if (config.devBypass) return next();
  const u = verifyInitData(req.get('X-Init-Data'));
  if (!u || u.id !== config.ownerId) return res.status(401).json({ error: "Ruxsat yo'q. Ilovani Telegram ichidan oching." });
  next();
}

// Sirli kalitni vaqtga bog'liq bo'lmagan usulda solishtirish
const safeEq = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
function cronAuth(req, res, next) {
  const s = process.env.CRON_SECRET;
  if (!s || !safeEq(req.get('authorization'), `Bearer ${s}`)) return res.status(401).json({ error: 'unauthorized' });
  next();
}

const h = (fn) => async (req, res) => {
  try { res.json((await fn(req, res)) ?? { ok: true }); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
};
const amt = (v) => { const a = toAmount(v); if (!a) throw new Error('Summani to\'g\'ri yozing'); return a; };
const id = (req) => Number(req.params.id);

// Webhook: Telegram javob ololmasa update'ni qayta yuboradi — bir xil update_id ni ikki marta bajarmaymiz
async function dedupeUpdate(req, res, next) {
  const uid = Number(req.body?.update_id);
  if (!Number.isFinite(uid)) return next();
  try {
    const r = await db.run('INSERT OR IGNORE INTO tg_updates(update_id, at) VALUES (?, ?)', uid, Date.now());
    if (!r.changes) return res.status(200).json({ ok: true, duplicate: true });
    if (uid % 50 === 0) db.run('DELETE FROM tg_updates WHERE at < ?', Date.now() - 3 * 86400000).catch(() => {});
  } catch (e) { console.warn('dedupe:', e.message); }
  next();
}

// Ovozli xabar ~5-15 s; Vercel maxDuration 300 s. 55 s dan oshsa Telegram'ga 200 qaytariladi (qayta yubormasin)
const WEBHOOK_TIMEOUT = Number(process.env.WEBHOOK_TIMEOUT_MS) || 55000;

export function createServer() {
  const app = express();
  app.disable('x-powered-by');
  // Schema/seed: har jarayonda bir marta (serverless'da ham)
  app.use((req, res, next) => { ready().then(() => next(), next); });
  app.use(express.json({ limit: '200kb' }));
  app.use(express.static(path.join(root, 'public'), { maxAge: '1h' }));

  // Holat (maxfiy ma'lumotsiz): vaqt zonasi tekshiruvi uchun
  app.get('/api/health', (req, res) => {
    const now = new Date();
    res.json({ ok: true, tz: process.env.TZ, offset_min: -now.getTimezoneOffset(), local_now: ts(now), utc_now: now.toISOString() });
  });

  // Telegram webhook (faqat WEBHOOK_SECRET o'rnatilgan bo'lsa)
  if (bot && process.env.WEBHOOK_SECRET) {
    // Avval secret tekshiriladi — begona so'rov update_id'ni "band qilib" qo'ya olmasin
    const botAuth = (req, res, next) => (safeEq(req.get('X-Telegram-Bot-Api-Secret-Token'), process.env.WEBHOOK_SECRET) ? next() : res.status(401).json({ error: 'unauthorized' }));
    app.post('/api/bot', botAuth, dedupeUpdate, webhookCallback(bot, 'express', {
      secretToken: process.env.WEBHOOK_SECRET,
      timeoutMilliseconds: WEBHOOK_TIMEOUT,
      onTimeout: 'return',
    }));
  } else {
    app.post('/api/bot', (req, res) => res.status(503).json({ error: 'webhook sozlanmagan' }));
  }

  // Vercel Cron (Authorization: Bearer CRON_SECRET)
  app.get('/api/cron/morning', cronAuth, h(async () => {
    const rate = await refreshRate();
    const r = await morning();
    return { ok: true, job: 'morning', rate, ...r };
  }));
  // ?h=20..23 — Vercel'da bir nechta kechki cron; faqat sozlamadagi soatga mos kelgani ishlaydi
  app.get('/api/cron/evening', cronAuth, h(async (req) => {
    const r = await evening({ hour: req.query.h != null ? Number(req.query.h) : null });
    return { ok: true, job: 'evening', ...r };
  }));

  const api = express.Router();
  api.use(auth);
  const ym = (req) => { const m = String(req.params.ym || ''); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error("Oy noto'g'ri"); return m; };
  const optAmt = (v) => (v == null || v === '' ? null : amt(v));
  const uzs = async (v) => { const a = amt(v); return a.currency === 'USD' ? Math.round(a.amount * await usdRate()) : Math.round(a.amount); };

  api.get('/meta', h(async () => {
    const [categories, settings, rate] = await Promise.all([F.listCategories(), getSettings(), usdRate()]);
    const now = new Date(), month = ymOf(now);
    return { categories, settings, rate, today: dayStr(now), month, monthLabel: monthLabel(month), monthName: monthName(month) };
  }));
  api.get('/dashboard', h(() => F.dashboard()));

  // ---- Yozuvlar ----
  api.post('/parse', h(async (req) => {
    const p = parse(req.body.text || '');
    if (!p || p.kind !== 'tx') return { ok: false };
    const r = await F.resolveTx(p, { type: req.body.type });
    return { ok: true, ...r, category: await F.getCategory(r.category_id) };
  }));
  // Ovozli yozuv: audio → matn → tuzilma (saqlamaydi, faqat formani to'ldirish uchun)
  api.post('/voice', express.raw({ type: 'audio/*', limit: '10mb' }), h(async (req) => {
    if (!aiEnabled()) throw new Error('Ovozli rejim yoqilmagan');
    if (!Buffer.isBuffer(req.body) || req.body.length < 500) throw new Error('Audio yozilmadi. Bosib turib gapiring.');
    const ct = String(req.get('Content-Type') || '');
    const ext = /ogg/.test(ct) ? 'ogg' : /mp4|m4a|aac/.test(ct) ? 'm4a' : /mpeg|mp3/.test(ct) ? 'mp3' : /wav/.test(ct) ? 'wav' : 'webm';
    const text = await transcribe(req.body, `voice.${ext}`);
    if (!text) return { text: '', parsed: null };
    const parsed = await understand(text);
    if (parsed.kind === 'tx') {
      const r = await F.resolveTx(toParsed(parsed), { category_id: parsed.category_id });
      parsed.type = r.type; parsed.category_id = r.category_id;
    }
    return { text, parsed };
  }));
  api.get('/tx', h((req) => F.searchTx(req.query)));
  api.get('/tx/:id', h(async (req) => { const t = await F.getTx(id(req)); if (!t) throw new Error('Yozuv topilmadi'); return t; }));
  api.post('/tx', h(async (req) => {
    const b = req.body;
    let data;
    if (b.text && b.amount == null) { // eski format: erkin matn
      const p = parse(b.text);
      if (!p || p.kind !== 'tx') throw new Error('Summani tushunmadim. Masalan: 25000 ovqat');
      data = await F.resolveTx(p, { type: b.type, category_id: b.category_id });
    } else {
      const a = amt(b.currency === 'USD' && typeof b.amount === 'number' ? `${b.amount}$` : b.amount);
      data = await F.resolveTx({ type: b.type === 'income' || b.type === 'expense' ? b.type : null, amount: a.amount, currency: a.currency, note: String(b.note || '').trim() },
        { type: b.type, category_id: Number(b.category_id) || null });
    }
    if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date) && b.date !== dayStr()) {
      if (b.date > dayStr()) throw new Error("Kelajakdagi sanaga yozib bo'lmaydi");
      data.created_at = `${b.date} ${ts().slice(11)}`;
    }
    return { tx: await F.addTx(data) };
  }));
  api.put('/tx/:id', h(async (req) => {
    const b = req.body;
    const a = optAmt(b.currency === 'USD' && typeof b.amount === 'number' ? `${b.amount}$` : b.amount);
    return F.updateTx(id(req), { amount: a?.amount, currency: a?.currency, category_id: b.category_id, note: b.note, date: b.date });
  }));
  api.delete('/tx/:id', h((req) => F.deleteTx(id(req))));

  // ---- Oyliklar ----
  api.get('/salaries', h(() => F.listSalaries()));
  api.put('/salaries/:ym', h(async (req) => F.setSalary(ym(req), await uzs(req.body.amount), req.body.note || '')));
  api.delete('/salaries/:ym', h((req) => F.deleteSalary(ym(req))));

  // ---- Maqsad ----
  api.get('/goal', h(async () => {
    const [goal, moves, suggestions] = await Promise.all([F.goalInfo(), F.goalMoves(), F.goalSuggestions()]);
    return { goal, moves, suggestions };
  }));
  api.put('/goal', h(async (req) => F.saveGoal({ name: req.body.name, icon: req.body.icon, target: req.body.target == null || req.body.target === '' ? null : await uzs(req.body.target) })));
  api.delete('/goal', h(() => F.deleteGoal()));
  api.post('/goal/moves', h(async (req) => F.addGoalMove({ dir: req.body.dir, amount: await uzs(req.body.amount), note: req.body.note, date: req.body.date })));
  api.put('/goal/moves/:id', h(async (req) => F.updateGoalMove(id(req), { amount: req.body.amount == null || req.body.amount === '' ? null : await uzs(req.body.amount), note: req.body.note, date: req.body.date })));
  api.delete('/goal/moves/:id', h((req) => F.deleteGoalMove(id(req))));

  // ---- Qarzlar ----
  api.get('/debts', h(() => F.listDebts()));
  api.get('/debts/people', h(() => F.debtPeople()));
  api.get('/debts/people/:key', h((req) => F.debtPerson(String(req.params.key))));
  api.post('/debts', h((req) => {
    const a = amt(req.body.amount);
    return F.createDebt({
      person: req.body.person, direction: req.body.direction, amount: a.amount, currency: a.currency,
      due_date: req.body.due_date || null, reason: req.body.reason ?? req.body.note ?? '',
      affect: req.body.affect !== false && req.body.affect !== '0',
    });
  }));
  api.put('/debts/:id', h(async (req) => F.updateDebt(id(req), {
    person: req.body.person, amount: req.body.amount == null || req.body.amount === '' ? null : await uzs(req.body.amount),
    reason: req.body.reason, due_date: req.body.due_date,
  })));
  api.delete('/debts/:id', h((req) => F.deleteDebt(id(req))));
  api.post('/debts/:id/pay', h(async (req) => F.payDebt({ id: id(req), amount: req.body.amount ? await uzs(req.body.amount) : null })));
  api.delete('/debts/:id/pay/:payId', h((req) => F.deleteDebtPay(id(req), Number(req.params.payId))));

  // ---- Takroriy to'lovlar ----
  api.get('/recurring', h(() => F.listRecurring()));
  api.post('/recurring', h(async (req) => ({ id: await F.addRecurring({ ...req.body, amount: await uzs(req.body.amount), category_id: Number(req.body.category_id) || null }) })));
  api.put('/recurring/:id', h(async (req) => F.updateRecurring(id(req), {
    ...req.body, amount: req.body.amount == null || req.body.amount === '' ? null : await uzs(req.body.amount), category_id: Number(req.body.category_id) || null,
  })));
  api.post('/recurring/:id/pay', h((req) => F.payRecurring(id(req))));
  api.delete('/recurring/:id', h((req) => F.deleteRecurring(id(req))));

  // ---- Kategoriyalar ----
  api.get('/categories', h(() => F.listCategories()));
  api.post('/categories', h((req) => F.createCategory(req.body)));
  api.put('/categories/:id', h((req) => F.updateCategory(id(req), req.body)));
  api.delete('/categories/:id', h((req) => F.deleteCategory(id(req))));

  // ---- Oylar arxivi, hisobot ----
  api.get('/months', h(() => F.listMonths()));
  api.get('/months/:ym', h((req) => F.monthDetail(ym(req))));
  api.get('/report', h((req) => F.report(req.query.period || 'month')));

  // ---- Eski: loyihalar (UI'da yo'q, API saqlanadi) ----
  api.get('/projects', h(() => F.listProjects()));
  api.post('/projects', h((req) => F.addProject({ ...req.body, price: amt(req.body.price).amount })));
  api.post('/projects/:id/pay', h((req) => {
    const a = amt(req.body.amount);
    return F.payProject({ id: id(req), amount: a.amount, currency: a.currency });
  }));
  api.delete('/projects/:id', h((req) => F.deleteProject(id(req))));

  // ---- Sozlamalar ----
  api.get('/settings', h(() => getSettings()));
  api.put('/settings', h(async (req) => {
    const b = req.body;
    if (b.salary_day !== undefined) {
      const d = Number(b.salary_day);
      if (!Number.isInteger(d) || d < 1 || d > 28) throw new Error("Oylik kuni 1 dan 28 gacha bo'lishi kerak");
      await setSetting('salary_day', String(d));
    }
    if (b.evening_hour !== undefined) {
      const hr = Number(String(b.evening_hour).slice(0, 2));
      if (!Number.isInteger(hr) || hr < 20 || hr > 23) throw new Error("Kechki eslatma 20:00 dan 23:00 gacha bo'lishi kerak");
      await setSetting('evening_hour', String(hr));
    }
    return getSettings();
  }));
  api.post('/rate/refresh', h(async () => ({ rate: await refreshRate() })));
  api.post('/export', h(async () => { await sendExport(); return { ok: true }; }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Topilmadi' }));
  app.get('*', (req, res) => res.sendFile(path.join(root, 'public', 'index.html')));
  return app;
}
