import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webhookCallback } from 'grammy';
import { config } from './config.js';
import { db, ready, getSettings, setSetting, SETTING_KEYS, getSetting } from './db.js';
import { parse, toAmount } from './parse.js';
import { usdRate, refreshRate } from './rate.js';
import { bot, sendExport } from './bot.js';
import { morning, evening } from './cron.js';
import * as F from './finance.js';
import { aiEnabled, transcribe, understand, toParsed } from './ai.js';
import { ts } from './util.js';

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
  catch (e) { res.status(400).json({ error: e.message }); }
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
    app.post('/api/bot', dedupeUpdate, webhookCallback(bot, 'express', {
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
    await morning();
    return { ok: true, job: 'morning', rate };
  }));
  app.get('/api/cron/evening', cronAuth, h(async () => {
    await evening();
    return { ok: true, job: 'evening' };
  }));

  const api = express.Router();
  api.use(auth);

  api.get('/meta', h(async () => {
    const [categories, wallets, settings, rate] = await Promise.all([F.listCategories(), F.walletBalances(), getSettings(), usdRate()]);
    return { categories, wallets, settings, rate };
  }));
  api.get('/dashboard', h(() => F.dashboard()));

  // Yozuvlar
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
  api.get('/tx', h((req) => F.recentTx(Math.min(500, Number(req.query.limit) || 50))));
  api.post('/tx', h(async (req) => {
    const { text, type, category_id, wallet_id } = req.body;
    const p = parse(text || '');
    if (!p || p.kind !== 'tx') throw new Error('Summani tushunmadim. Masalan: 25000 ovqat');
    const tx = await F.addTx(await F.resolveTx(p, { type, category_id, wallet_id }));
    return { tx, alert: tx.type === 'expense' ? await F.budgetAlert(tx.category_id) : null };
  }));
  api.delete('/tx/:id', h((req) => F.deleteTx(id(req))));

  // Hamyonlar
  api.post('/wallets', h((req) => F.addWallet(req.body)));
  api.post('/wallets/:id/balance', h((req) => F.setWalletBalance(id(req), Number(String(req.body.balance).replace(/\s/g, '')))));
  api.post('/wallets/:id/default', h((req) => F.setDefaultWallet(id(req))));
  api.delete('/wallets/:id', h((req) => F.archiveWallet(id(req))));
  api.post('/transfer', h((req) => F.transfer({ from: Number(req.body.from), to: Number(req.body.to), amount: amt(req.body.amount).amount })));

  // Xazna
  api.post('/xazna', h((req) => {
    const a = amt(req.body.amount);
    return F.xaznaMove({ dir: req.body.dir, amount: a.amount, currency: a.currency, wallet_id: req.body.wallet_id || null, note: req.body.note });
  }));

  // Qarzlar
  api.get('/debts', h(() => F.listDebts()));
  api.post('/debts', h((req) => {
    const a = amt(req.body.amount);
    return F.createDebt({
      person: req.body.person, direction: req.body.direction, amount: a.amount, currency: a.currency,
      due_date: req.body.due_date || null, note: req.body.note, wallet_id: req.body.wallet_id || null,
      affect: req.body.affect !== false && req.body.affect !== '0',
    });
  }));
  api.post('/debts/:id/pay', h((req) => F.payDebt({ id: id(req), amount: req.body.amount ? amt(req.body.amount).amount : null, wallet_id: req.body.wallet_id || null })));
  api.delete('/debts/:id', h((req) => F.deleteDebt(id(req))));

  // Hisobot va reja
  api.get('/report', h((req) => F.report(req.query.period || 'month')));
  api.get('/plan', h(async () => {
    const [budgets, recurring, projects, plan, rate, rate_date] = await Promise.all([
      F.listBudgets(), F.listRecurring(), F.listProjects(), F.monthPlan(), usdRate(), getSetting('usd_rate_date'),
    ]);
    return { budgets, recurring, projects, plan, rate, rate_date };
  }));
  api.post('/budgets', h((req) => F.setBudget(Number(req.body.category_id), toAmount(req.body.limit)?.amount || 0)));
  api.delete('/budgets/:id', h((req) => F.setBudget(id(req), 0)));
  api.post('/recurring', h((req) => F.addRecurring({ ...req.body, amount: amt(req.body.amount).amount, category_id: Number(req.body.category_id) || null })));
  api.post('/recurring/:id/pay', h((req) => F.payRecurring(id(req), req.body.wallet_id || null)));
  api.delete('/recurring/:id', h((req) => F.deleteRecurring(id(req))));
  api.post('/projects', h((req) => F.addProject({ ...req.body, price: amt(req.body.price).amount })));
  api.post('/projects/:id/pay', h((req) => {
    const a = amt(req.body.amount);
    return F.payProject({ id: id(req), amount: a.amount, currency: a.currency, wallet_id: req.body.wallet_id || null });
  }));
  api.delete('/projects/:id', h((req) => F.deleteProject(id(req))));

  // Sozlamalar
  api.put('/settings', h(async (req) => {
    for (const k of SETTING_KEYS) {
      if (req.body[k] === undefined) continue;
      let v = String(req.body[k]).trim();
      if (k !== 'goal_name') v = String(Number(v.replace(/[\s,]/g, '')) || 0);
      if (k === 'xazna_percent') v = String(Math.min(90, Math.max(0, Number(v))));
      if (k === 'salary_day') v = String(Math.min(31, Math.max(1, Number(v) || 1)));
      await setSetting(k, v);
    }
    return getSettings();
  }));
  api.post('/rate/refresh', h(async () => ({ rate: await refreshRate() })));
  api.post('/export', h(async () => { await sendExport(); return { ok: true }; }));

  app.use('/api', api);
  app.get('*', (req, res) => res.sendFile(path.join(root, 'public', 'index.html')));
  return app;
}
