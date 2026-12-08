import { db, getSetting } from './db.js';
import { usdRate } from './rate.js';
import {
  ts, dayStr, startOfDay, addDays, monthStart, nextMonthStart, daysInMonth, daysUntil, fmt,
} from './util.js';

// Har bir yozuv turining hamyonga ta'siri
export const SIGN = {
  income: 1, expense: -1,
  debt_take: 1, debt_give: -1, debt_repay: -1, debt_return: 1,
  xazna_in: -1, xazna_out: 1,
  transfer_in: 1, transfer_out: -1,
  adjust_plus: 1, adjust_minus: -1,
};
export const TYPE_META = {
  income: ['Kirim', '➕'], expense: ['Chiqim', '➖'],
  debt_take: ['Qarz oldim', '🤝'], debt_give: ['Qarz berdim', '🤝'],
  debt_repay: ['Qarz qaytardim', '🤝'], debt_return: ['Qarz qaytdi', '🤝'],
  xazna_in: ['Xaznaga', '🏦'], xazna_out: ['Xaznadan', '🏦'],
  transfer_in: ["O'tkazma", '🔄'], transfer_out: ["O'tkazma", '🔄'],
  adjust_plus: ["Qoldiq to'g'rilandi", '⚖️'], adjust_minus: ["Qoldiq to'g'rilandi", '⚖️'],
};
const WALLET_CASE = `CASE t.type ${Object.entries(SIGN).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')} ELSE 0 END`;
const FLEX = "type='expense' AND recurring_id IS NULL"; // kundalik (majburiy bo'lmagan) chiqim

const sumUzs = async (where, ...p) => (await db.get(`SELECT COALESCE(SUM(amount_uzs),0) s FROM transactions WHERE ${where}`, ...p)).s;
const norm = (s) => String(s || '').toLowerCase().replace(/[ʻ’'`‘]/g, '');
const num = async (k) => Number(await getSetting(k)) || 0;

// ================= Kategoriyalar =================
export const listCategories = () => db.all("SELECT * FROM categories ORDER BY kind='income', is_fallback, id");
export const getCategory = (id) => db.get('SELECT * FROM categories WHERE id=?', id);
export const fallbackCategory = (kind) => db.get('SELECT * FROM categories WHERE kind=? ORDER BY is_fallback DESC, id LIMIT 1', kind);

export async function matchCategory(text, kind) {
  const toks = norm(text).split(/[^a-zа-яё0-9]+/i).filter(Boolean);
  if (!toks.length) return null;
  const cats = await db.all(`SELECT * FROM categories ${kind ? 'WHERE kind=?' : ''} ORDER BY kind='income', id`, ...(kind ? [kind] : []));
  for (const c of cats) {
    if (c.is_fallback) continue;
    const kws = [norm(c.name), ...c.keywords.split(',').map((s) => s.trim())].filter((k) => k.length >= 3);
    if (toks.some((t) => kws.some((k) => t.startsWith(k)))) return c;
  }
  return null;
}

// Parse natijasidan yozuv tayyorlash
export async function resolveTx(p, { type, category_id, wallet_id } = {}) {
  let t = p.type || (type === 'income' || type === 'expense' ? type : null);
  let cat = category_id ? await getCategory(category_id) : null;
  if (!cat) cat = await matchCategory(p.note, t);
  if (!t) t = cat?.kind === 'income' ? 'income' : 'expense';
  if (!cat || cat.kind !== t) cat = await fallbackCategory(t);
  return { type: t, amount: p.amount, currency: p.currency, category_id: cat.id, wallet_id: wallet_id || null, note: p.note || '' };
}

// ================= Hamyonlar =================
export const getWallet = (id) => db.get('SELECT * FROM wallets WHERE id=?', id);
export const defaultWallet = () => db.get('SELECT * FROM wallets WHERE archived=0 ORDER BY is_default DESC, id LIMIT 1');

export async function walletBalances() {
  const rate = await usdRate();
  return (await db.all(`
    SELECT w.*, COALESCE(SUM(t.amount * ${WALLET_CASE}), 0) balance
    FROM wallets w LEFT JOIN transactions t ON t.wallet_id = w.id
    WHERE w.archived = 0 GROUP BY w.id ORDER BY w.id`))
    .map((w) => {
      const b = w.currency === 'USD' ? Math.round(w.balance * 100) / 100 : Math.round(w.balance);
      return { ...w, balance: b, balance_uzs: w.currency === 'USD' ? Math.round(b * rate) : b };
    });
}

export async function addWallet({ name, icon, currency }) {
  if (!name?.trim()) throw new Error('Hamyon nomini yozing');
  const cur = currency === 'USD' ? 'USD' : 'UZS';
  const { lastInsertRowid: id } = await db.run('INSERT INTO wallets(name, icon, currency) VALUES (?,?,?)', name.trim(), icon || (cur === 'USD' ? '💵' : '👛'), cur);
  return getWallet(id);
}
export async function archiveWallet(id) {
  const w = (await walletBalances()).find((x) => x.id === Number(id));
  if (!w) throw new Error('Hamyon topilmadi');
  if (w.balance !== 0) throw new Error("Avval qoldiqni 0 qiling yoki boshqa hamyonga o'tkazing");
  await db.run('UPDATE wallets SET archived=1, is_default=0 WHERE id=?', id);
}
export async function setDefaultWallet(id) {
  await db.run('UPDATE wallets SET is_default = (id = ?)', Number(id));
}
export async function setWalletBalance(id, balance) {
  const w = (await walletBalances()).find((x) => x.id === Number(id));
  if (!w) throw new Error('Hamyon topilmadi');
  const target = Number(balance);
  if (!Number.isFinite(target)) throw new Error('Summa noto\'g\'ri');
  const diff = Math.round((target - w.balance) * 100) / 100;
  if (!diff) return w;
  await addTx({ type: diff > 0 ? 'adjust_plus' : 'adjust_minus', amount: Math.abs(diff), currency: w.currency, wallet_id: w.id, note: "Qoldiq to'g'rilandi" });
  return (await walletBalances()).find((x) => x.id === w.id);
}
export const transfer = db.transaction(async ({ from, to, amount }) => {
  const a = await getWallet(from), b = await getWallet(to);
  if (!a || !b || a.id === b.id) throw new Error('Hamyonlarni to\'g\'ri tanlang');
  await addTx({ type: 'transfer_out', amount, currency: a.currency, wallet_id: a.id, note: `→ ${b.name}` });
  await addTx({ type: 'transfer_in', amount, currency: a.currency, wallet_id: b.id, note: `← ${a.name}` });
});

// ================= Yozuvlar =================
const TX_SELECT = `
  SELECT t.*, c.name cat_name, c.icon cat_icon, w.name wallet_name, w.icon wallet_icon
  FROM transactions t
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN wallets w ON w.id = t.wallet_id`;

function decorate(t) {
  if (!t) return t;
  const [label, icon] = TYPE_META[t.type] || ['', '•'];
  return {
    ...t,
    sign: SIGN[t.type] || 0,
    title: t.type === 'income' || t.type === 'expense' ? t.cat_name : label,
    icon: t.type === 'income' || t.type === 'expense' ? t.cat_icon : icon,
  };
}
export const getTx = async (id) => decorate(await db.get(`${TX_SELECT} WHERE t.id=?`, id));
export const recentTx = async (limit = 20) => (await db.all(`${TX_SELECT} ORDER BY t.created_at DESC, t.id DESC LIMIT ?`, limit)).map(decorate);
export const lastTx = async () => decorate(await db.get(`${TX_SELECT} ORDER BY t.id DESC LIMIT 1`));

export async function addTx({ type, amount, currency = 'UZS', wallet_id, category_id = null, note = '', debt_id = null, project_id = null, recurring_id = null, created_at }) {
  if (!(type in SIGN)) throw new Error('Noma\'lum tur');
  amount = Number(amount);
  if (!(amount > 0)) throw new Error("Summa noto'g'ri");
  let w = wallet_id ? await getWallet(wallet_id) : null;
  if (!w && currency === 'USD') w = await db.get("SELECT * FROM wallets WHERE currency='USD' AND archived=0 ORDER BY id LIMIT 1");
  if (!w) w = await defaultWallet();
  if (!w) throw new Error('Hamyon yo\'q');
  const rate = await usdRate();
  let amt = amount;
  if (currency !== w.currency) amt = currency === 'USD' ? amount * rate : amount / rate;
  amt = w.currency === 'USD' ? Math.round(amt * 100) / 100 : Math.round(amt);
  const uzs = w.currency === 'USD' ? Math.round(amt * rate) : amt;
  const { lastInsertRowid: id } = await db.run(`
    INSERT INTO transactions(type, amount, currency, amount_uzs, wallet_id, category_id, note, debt_id, project_id, recurring_id, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  type, amt, w.currency, uzs, w.id, category_id, note || '', debt_id, project_id, recurring_id, created_at || ts());
  return getTx(id);
}

export const deleteTx = db.transaction(async (id) => {
  const tx = await getTx(Number(id));
  if (!tx) throw new Error('Yozuv topilmadi');
  if ((tx.type === 'debt_take' || tx.type === 'debt_give') && tx.debt_id) {
    await db.run('DELETE FROM transactions WHERE debt_id=?', tx.debt_id);
    await db.run('DELETE FROM debts WHERE id=?', tx.debt_id);
  } else {
    await db.run('DELETE FROM transactions WHERE id=?', tx.id);
    if (tx.debt_id) await refreshDebtStatus(tx.debt_id);
    if (tx.project_id) await refreshProjectStatus(tx.project_id);
  }
  return tx;
});

export async function setTxCategory(id, category_id) {
  const tx = await getTx(id), c = await getCategory(category_id);
  if (!tx || !c) throw new Error('Topilmadi');
  await db.run('UPDATE transactions SET category_id=?, type=? WHERE id=?', c.id, c.kind, tx.id);
  return getTx(tx.id);
}

// ================= Xazna =================
export async function xaznaBalance() {
  const { s } = await db.get("SELECT COALESCE(SUM(CASE type WHEN 'xazna_in' THEN amount_uzs WHEN 'xazna_out' THEN -amount_uzs END),0) s FROM transactions WHERE type IN ('xazna_in','xazna_out')");
  return (await num('xazna_start')) + s;
}
export async function xaznaMove({ dir, amount, currency = 'UZS', wallet_id, note }) {
  if (dir === 'out' && currency === 'UZS' && amount > await xaznaBalance()) throw new Error('Xaznada buncha pul yo\'q');
  return addTx({ type: dir === 'out' ? 'xazna_out' : 'xazna_in', amount, currency, wallet_id, note: note || '' });
}
export async function xaznaInfo(now = new Date()) {
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  const [inM, outM, balance, goal, goalName, percent] = await Promise.all([
    sumUzs("type='xazna_in' AND created_at>=? AND created_at<?", ms, me),
    sumUzs("type='xazna_out' AND created_at>=? AND created_at<?", ms, me),
    xaznaBalance(), num('goal_amount'), getSetting('goal_name'), num('xazna_percent'),
  ]);
  return {
    balance, monthIn: inM - outM, goal_name: goalName || '', goal_amount: goal,
    goal_pct: goal > 0 ? Math.min(100, Math.round((balance / goal) * 100)) : 0,
    percent,
  };
}

// ================= Qarzlar =================
// paid — bitta so'rovda (har qarz uchun alohida so'rov o'rniga)
const DEBT_SELECT = `SELECT d.*, (SELECT COALESCE(SUM(amount_uzs),0) FROM transactions WHERE debt_id=d.id AND type IN ('debt_repay','debt_return')) paid FROM debts d`;
const debtCalc = (d) => (d ? { ...d, remaining: Math.max(0, d.amount - d.paid), days: daysUntil(d.due_date) } : d);
export const debtRow = async (d) => (d ? getDebt(d.id) : d);
export const getDebt = async (id) => debtCalc(await db.get(`${DEBT_SELECT} WHERE d.id=?`, id));
export const listDebts = async () => (await db.all(`${DEBT_SELECT} ORDER BY d.closed, d.due_date IS NULL, d.due_date, d.id DESC`)).map(debtCalc);

export async function refreshDebtStatus(id) {
  const d = await getDebt(id);
  if (d) await db.run('UPDATE debts SET closed=? WHERE id=?', d.remaining <= 0 ? 1 : 0, d.id);
}

export const createDebt = db.transaction(async ({ person, direction, amount, currency = 'UZS', due_date = null, note = '', wallet_id = null, affect = true }) => {
  if (!person?.trim()) throw new Error('Kimdan/kimga ekanini yozing');
  if (!(amount > 0)) throw new Error('Summani yozing');
  const dir = direction === 'gave' ? 'gave' : 'took';
  const uzs = currency === 'USD' ? Math.round(amount * await usdRate()) : Math.round(amount);
  const { lastInsertRowid: id } = await db.run('INSERT INTO debts(person, direction, amount, due_date, note, created_at) VALUES (?,?,?,?,?,?)',
    person.trim(), dir, uzs, due_date || null, note || '', ts());
  let tx = null;
  if (affect) tx = await addTx({ type: dir === 'took' ? 'debt_take' : 'debt_give', amount, currency, wallet_id, debt_id: id, note: person.trim() });
  return { debt: await getDebt(id), tx };
});

export const payDebt = db.transaction(async ({ id, amount, wallet_id = null }) => {
  const d = await getDebt(Number(id));
  if (!d) throw new Error('Qarz topilmadi');
  const amt = Math.min(Number(amount) || d.remaining, d.remaining);
  if (!(amt > 0)) throw new Error('Bu qarz allaqachon yopilgan');
  const tx = await addTx({ type: d.direction === 'took' ? 'debt_repay' : 'debt_return', amount: amt, currency: 'UZS', wallet_id, debt_id: d.id, note: d.person });
  await refreshDebtStatus(d.id);
  return { debt: await getDebt(d.id), tx };
});

export async function findOpenDebt(person, direction) {
  const p = `%${String(person || '').trim()}%`;
  return debtCalc(await db.get(`${DEBT_SELECT} WHERE d.closed=0 AND d.direction=? AND d.person LIKE ? ORDER BY d.due_date IS NULL, d.due_date, d.id LIMIT 1`, direction, p));
}
export const deleteDebt = db.transaction(async (id) => {
  await db.run('DELETE FROM transactions WHERE debt_id=?', id);
  await db.run('DELETE FROM debts WHERE id=?', id);
});

// ================= Takroriy to'lovlar =================
export async function listRecurring(now = new Date()) {
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  const dim = daysInMonth(now);
  return (await db.all(`SELECT r.*, c.name cat_name,
      EXISTS(SELECT 1 FROM transactions t WHERE t.recurring_id=r.id AND t.created_at>=? AND t.created_at<?) paid_flag
    FROM recurring r LEFT JOIN categories c ON c.id=r.category_id WHERE r.active=1 ORDER BY r.day`, ms, me))
    .map(({ paid_flag, ...r }) => {
      const dueDay = Math.min(r.day, dim);
      return { ...r, due_day: dueDay, paid: !!paid_flag, days: dueDay - now.getDate() };
    });
}
export async function addRecurring({ name, icon, amount, day, category_id }) {
  if (!name?.trim()) throw new Error('Nomini yozing');
  if (!(amount > 0)) throw new Error('Summani yozing');
  const d = Math.min(31, Math.max(1, Number(day) || 1));
  const cat = category_id ? await getCategory(category_id) : (await matchCategory(name, 'expense')) || await fallbackCategory('expense');
  return (await db.run('INSERT INTO recurring(name, icon, amount, day, category_id) VALUES (?,?,?,?,?)',
    name.trim(), icon || cat?.icon || '🔁', Math.round(amount), d, cat?.id || null)).lastInsertRowid;
}
export async function payRecurring(id, wallet_id = null) {
  const r = await db.get('SELECT * FROM recurring WHERE id=?', id);
  if (!r) throw new Error('Topilmadi');
  if ((await listRecurring()).find((x) => x.id === r.id)?.paid) throw new Error("Bu oy allaqachon to'langan");
  return addTx({ type: 'expense', amount: r.amount, currency: 'UZS', wallet_id, category_id: r.category_id, recurring_id: r.id, note: r.name });
}
export const deleteRecurring = (id) => db.run('UPDATE recurring SET active=0 WHERE id=?', id);

// ================= Budjetlar =================
export async function listBudgets(now = new Date()) {
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  return (await db.all(`SELECT b.category_id, b.monthly_limit, c.name, c.icon,
      (SELECT COALESCE(SUM(amount_uzs),0) FROM transactions WHERE type='expense' AND category_id=b.category_id AND created_at>=? AND created_at<?) spent
    FROM budgets b JOIN categories c ON c.id=b.category_id ORDER BY c.id`, ms, me))
    .map((b) => ({ ...b, pct: b.monthly_limit ? Math.round((b.spent / b.monthly_limit) * 100) : 0 }));
}
export async function setBudget(category_id, limit) {
  const l = Math.round(Number(limit) || 0);
  if (!await getCategory(category_id)) throw new Error('Kategoriya topilmadi');
  if (l <= 0) await db.run('DELETE FROM budgets WHERE category_id=?', category_id);
  else await db.run('INSERT INTO budgets(category_id, monthly_limit) VALUES (?,?) ON CONFLICT(category_id) DO UPDATE SET monthly_limit=excluded.monthly_limit', category_id, l);
}
export async function budgetAlert(category_id) {
  const b = (await listBudgets()).find((x) => x.category_id === category_id);
  if (!b || b.pct < 80) return null;
  if (b.pct >= 100) return `🚨 ${b.icon} ${b.name} limiti oshdi: ${fmt(b.spent)} / ${fmt(b.monthly_limit)}`;
  return `⚠️ ${b.icon} ${b.name}: limitning ${b.pct}% ishlatildi`;
}

// ================= Freelance loyihalar =================
const PROJ_PAID = "(SELECT COALESCE(SUM(amount_uzs),0) FROM transactions WHERE type='income' AND project_id=p.id)";
export async function refreshProjectStatus(id) {
  const p = await db.get(`SELECT p.*, ${PROJ_PAID} paid FROM projects p WHERE p.id=?`, id);
  if (!p) return;
  await db.run('UPDATE projects SET status=? WHERE id=?', p.paid >= p.price ? 'done' : 'active', id);
}
export async function listProjects() {
  return (await db.all(`SELECT p.*, ${PROJ_PAID} paid FROM projects p ORDER BY p.status='done', p.due_date IS NULL, p.due_date, p.id DESC`))
    .map((p) => ({ ...p, remaining: Math.max(0, p.price - p.paid), days: daysUntil(p.due_date) }));
}
export async function addProject({ name, client, price, due_date }) {
  if (!name?.trim()) throw new Error('Loyiha nomini yozing');
  if (!(price > 0)) throw new Error('Narxni yozing');
  return (await db.run('INSERT INTO projects(name, client, price, due_date, created_at) VALUES (?,?,?,?,?)',
    name.trim(), client || '', Math.round(price), due_date || null, ts())).lastInsertRowid;
}
export async function payProject({ id, amount, currency = 'UZS', wallet_id = null }) {
  const p = await db.get('SELECT * FROM projects WHERE id=?', id);
  if (!p) throw new Error('Loyiha topilmadi');
  const cat = (await db.get("SELECT * FROM categories WHERE kind='income' AND name='Freelance'")) || await fallbackCategory('income');
  const tx = await addTx({ type: 'income', amount, currency, wallet_id, category_id: cat.id, project_id: p.id, note: p.name });
  await refreshProjectStatus(p.id);
  return tx;
}
export const deleteProject = db.transaction(async (id) => {
  await db.run('UPDATE transactions SET project_id=NULL WHERE project_id=?', id);
  await db.run('DELETE FROM projects WHERE id=?', id);
});

// ================= Oylik reja va kunlik limit =================
export async function monthPlan(now = new Date()) {
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  const today = ts(startOfDay(now)), tomorrow = ts(startOfDay(addDays(now, 1)));
  const [expected, actualIncome, xaznaPct, mandatoryRow, debts, spentMonth, spentToday, firstRow] = await Promise.all([
    num('expected_income'),
    sumUzs("type='income' AND created_at>=? AND created_at<?", ms, me),
    num('xazna_percent'),
    db.get('SELECT COALESCE(SUM(amount),0) s FROM recurring WHERE active=1'),
    listDebts(),
    sumUzs(`${FLEX} AND created_at>=? AND created_at<?`, ms, me),
    sumUzs(`${FLEX} AND created_at>=? AND created_at<?`, today, tomorrow),
    db.get('SELECT MIN(created_at) m FROM transactions'),
  ]);
  const incomeBase = Math.max(expected, actualIncome);
  const xaznaPlan = Math.round((incomeBase * xaznaPct) / 100);
  const mandatory = mandatoryRow.s;
  const debtPlan = debts
    .filter((d) => !d.closed && d.direction === 'took' && d.due_date && d.due_date < me.slice(0, 10))
    .reduce((s, d) => s + d.remaining, 0);
  const free = incomeBase - xaznaPlan - mandatory - debtPlan;

  const dim = daysInMonth(now);
  const daysLeft = dim - now.getDate() + 1;
  const dailyLimit = Math.max(0, Math.floor((free - (spentMonth - spentToday)) / daysLeft));
  const todayLeft = dailyLimit - spentToday;
  const monthLeft = free - spentMonth;
  const usedPct = dailyLimit > 0 ? Math.min(100, Math.round((spentToday / dailyLimit) * 100)) : spentToday > 0 ? 100 : 0;
  const baseline = free > 0 ? free / dim : 0;

  // Seriya: ketma-ket necha kun o'rtacha limitdan oshmagan (90 kunlik kunlik yig'indilar bitta so'rovda)
  let streak = 0;
  const first = firstRow.m;
  if (baseline > 0 && first) {
    const rows = await db.all(`SELECT substr(created_at,1,10) d, SUM(amount_uzs) s FROM transactions
      WHERE ${FLEX} AND created_at>=? AND created_at<? GROUP BY d`, ts(startOfDay(addDays(now, -90))), today);
    const byDay = new Map(rows.map((r) => [r.d, r.s]));
    for (let i = 1; i <= 90; i++) {
      const d = startOfDay(addDays(now, -i));
      if (ts(d) < first.slice(0, 10)) break;
      const s = byDay.get(dayStr(d)) || 0;
      if (s <= baseline) streak++; else break;
    }
  }
  return {
    expected, actualIncome, incomeBase, xaznaPct, xaznaPlan, mandatory, debtPlan, free,
    spentMonth, spentToday, dim, daysLeft, dailyLimit, todayLeft, monthLeft, usedPct,
    baseline: Math.round(baseline), streak,
  };
}

// ================= Hisobot =================
function periodRange(period, now = new Date()) {
  const today = startOfDay(now);
  switch (period) {
    case 'day': return { from: today, to: addDays(today, 1), pFrom: addDays(today, -1), pTo: today };
    case 'week': return { from: addDays(today, -6), to: addDays(today, 1), pFrom: addDays(today, -13), pTo: addDays(today, -6) };
    case 'year': {
      const y = now.getFullYear();
      return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), pFrom: new Date(y - 1, 0, 1), pTo: new Date(y, 0, 1) };
    }
    default: return { from: monthStart(now), to: nextMonthStart(now), pFrom: monthStart(addDays(monthStart(now), -1)), pTo: monthStart(now) };
  }
}
const SHORT_DAYS = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];
const SHORT_MONTHS = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];

export async function report(period = 'month', now = new Date()) {
  const r = periodRange(period, now);
  const F = ts(r.from), T = ts(r.to), PF = ts(r.pFrom), PT = ts(r.pTo);
  const [income, expense, pIncome, pExpense, cats] = await Promise.all([
    sumUzs("type='income' AND created_at>=? AND created_at<?", F, T),
    sumUzs("type='expense' AND created_at>=? AND created_at<?", F, T),
    sumUzs("type='income' AND created_at>=? AND created_at<?", PF, PT),
    sumUzs("type='expense' AND created_at>=? AND created_at<?", PF, PT),
    db.all(`
      SELECT c.id, c.name, c.icon, SUM(t.amount_uzs) total FROM transactions t
      LEFT JOIN categories c ON c.id=t.category_id
      WHERE t.type='expense' AND t.created_at>=? AND t.created_at<?
      GROUP BY c.id ORDER BY total DESC`, F, T),
  ]);
  const byCat = cats.map((c) => ({ ...c, pct: expense ? Math.round((c.total / expense) * 100) : 0 }));

  // Grafik: kun/oy bo'yicha yig'indilar bitta so'rovda
  let series = [];
  if (period === 'year') {
    const y = now.getFullYear();
    const rows = await db.all("SELECT substr(created_at,1,7) k, SUM(amount_uzs) s FROM transactions WHERE type='expense' AND created_at>=? AND created_at<? GROUP BY k",
      ts(new Date(y, 0, 1)), ts(new Date(y + 1, 0, 1)));
    const by = new Map(rows.map((x) => [x.k, x.s]));
    for (let m = 0; m < 12; m++) {
      series.push({ label: SHORT_MONTHS[m], value: by.get(dayStr(new Date(y, m, 1)).slice(0, 7)) || 0 });
    }
  } else {
    const start = period === 'month' ? r.from : addDays(startOfDay(now), -6);
    const end = period === 'month' ? r.to : addDays(startOfDay(now), 1);
    const rows = await db.all("SELECT substr(created_at,1,10) k, SUM(amount_uzs) s FROM transactions WHERE type='expense' AND created_at>=? AND created_at<? GROUP BY k",
      ts(start), ts(end));
    const by = new Map(rows.map((x) => [x.k, x.s]));
    for (let d = new Date(start); d < end; d = addDays(d, 1)) {
      series.push({
        label: period === 'month' ? String(d.getDate()) : SHORT_DAYS[d.getDay()],
        value: by.get(dayStr(d)) || 0,
        future: d > now,
      });
    }
  }
  const change = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
  return {
    period, from: dayStr(r.from), to: dayStr(addDays(r.to, -1)),
    income, expense, net: income - expense,
    incomeChange: change(income, pIncome), expenseChange: change(expense, pExpense),
    byCat, series, limitLine: period === 'year' ? null : (await monthPlan(now)).baseline,
  };
}

// ================= Aqlli maslahatlar =================
export async function tips(now = new Date(), plan = null) {
  const out = [];
  const today = startOfDay(now);
  const w1 = ts(addDays(today, -6)), w0 = ts(addDays(today, 1)), w2 = ts(addDays(today, -13));
  const [rows, p, budgets] = await Promise.all([
    db.all(`
      SELECT c.name, c.icon,
        SUM(CASE WHEN t.created_at>=? AND t.created_at<? THEN t.amount_uzs ELSE 0 END) cur,
        SUM(CASE WHEN t.created_at>=? AND t.created_at<? THEN t.amount_uzs ELSE 0 END) prev
      FROM transactions t JOIN categories c ON c.id=t.category_id
      WHERE t.type='expense' AND t.recurring_id IS NULL GROUP BY c.id`, w1, w0, w2, w1),
    plan || monthPlan(now),
    listBudgets(now),
  ]);
  const up = rows.filter((r) => r.prev > 0 && r.cur - r.prev > 20000).map((r) => ({ ...r, ch: Math.round(((r.cur - r.prev) / r.prev) * 100) }))
    .filter((r) => r.ch >= 20).sort((a, b) => b.ch - a.ch)[0];
  if (up) out.push(`Bu hafta ${up.icon} ${up.name}ga o'tgan haftadan <b>${up.ch}% ko'p</b> ketdi.`);

  const passed = now.getDate();
  if (p.free > 0 && passed >= 3) {
    const avg = p.spentMonth / passed;
    const projected = avg * (p.daysLeft - 1);
    const leftAtEnd = p.monthLeft - projected;
    if (leftAtEnd < 0) out.push(`Shu tempda oy oxirida <b>~${fmt(-leftAtEnd)}</b> so'm yetmay qoladi.`);
    else out.push(`Shu tempda oy oxirida <b>~${fmt(leftAtEnd)}</b> so'm ortib qoladi 👍`);
  }
  budgets.filter((b) => b.pct >= 80).slice(0, 2)
    .forEach((b) => out.push(`${b.icon} ${b.name} budjetining <b>${b.pct}%</b> ishlatildi.`));
  if (p.streak >= 3) out.push(`🔥 ${p.streak} kundan beri limitdan oshmayapsan. Zo'r!`);
  return out;
}

export async function dashboard() {
  const plan = await monthPlan();
  const [xazna, wallets, recent, t] = await Promise.all([xaznaInfo(), walletBalances(), recentTx(6), tips(new Date(), plan)]);
  return { plan, xazna, wallets, recent, tips: t };
}
