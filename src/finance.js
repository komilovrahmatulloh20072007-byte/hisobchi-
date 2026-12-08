import { db, getSetting } from './db.js';
import { usdRate } from './rate.js';
import {
  ts, dayStr, startOfDay, addDays, monthStart, nextMonthStart, daysInMonth, daysUntil, parseDay,
  personKey, ymOf, ymStart, ymAdd, monthName, monthLabel, whenLabel,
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

export async function lastEntry() {
  return decorate(await db.get(`${TX_SELECT} WHERE t.type IN ('income','expense') ORDER BY t.id DESC LIMIT 1`));
}

// Barcha yozuvlar: qidiruv va filtrlar (faqat kirim/chiqim)
const APOS = (col) => `replace(replace(replace(replace(lower(${col}),'''',''),'ʻ',''),'’',''),'\`','')`;
export async function searchTx({ q, type, category_id, from, to, limit = 100 } = {}) {
  const w = ["t.type IN ('income','expense')"], a = [];
  if (type === 'income' || type === 'expense') { w.push('t.type=?'); a.push(type); }
  if (Number(category_id)) { w.push('t.category_id=?'); a.push(Number(category_id)); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) { w.push('t.created_at>=?'); a.push(from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) { w.push('t.created_at<?'); a.push(dayStr(addDays(parseDay(to), 1))); }
  const n = norm(String(q || '').trim());
  if (n) {
    const digits = n.replace(/\s/g, '');
    w.push(`(${APOS('t.note')} LIKE ? OR ${APOS('c.name')} LIKE ? OR CAST(t.amount_uzs AS TEXT) LIKE ? OR CAST(CAST(t.amount AS INTEGER) AS TEXT) LIKE ?)`);
    a.push(`%${n}%`, `%${n}%`, `%${digits}%`, `%${digits}%`);
  }
  return (await db.all(`${TX_SELECT} WHERE ${w.join(' AND ')} ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
    ...a, Math.min(500, Math.max(1, Number(limit) || 100)))).map(decorate);
}

// Yozuvni tahrirlash: summa, kategoriya (tur kategoriyaga ergashadi), izoh, sana (vaqt saqlanadi)
export async function updateTx(id, { amount, currency, category_id, note, date } = {}) {
  const tx = await getTx(Number(id));
  if (!tx || !['income', 'expense'].includes(tx.type)) throw new Error('Yozuv topilmadi');
  const set = {};
  if (amount != null && amount !== '') {
    const a = Number(amount);
    if (!(a > 0)) throw new Error("Summa noto'g'ri");
    const rate = await usdRate();
    const cur = currency === 'USD' ? 'USD' : currency === 'UZS' ? 'UZS' : tx.currency;
    let amt = a;
    if (cur !== tx.currency) amt = cur === 'USD' ? a * rate : a / rate;
    amt = tx.currency === 'USD' ? Math.round(amt * 100) / 100 : Math.round(amt);
    set.amount = amt;
    set.amount_uzs = tx.currency === 'USD' ? Math.round(amt * rate) : amt;
  }
  if (category_id != null && category_id !== '') {
    const c = await getCategory(Number(category_id));
    if (!c) throw new Error('Kategoriya topilmadi');
    set.category_id = c.id; set.type = c.kind;
  }
  if (note != null) set.note = String(note).trim().slice(0, 200);
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Sana noto'g'ri");
    set.created_at = `${date}${tx.created_at.slice(10)}`;
  }
  const keys = Object.keys(set);
  if (keys.length) await db.run(`UPDATE transactions SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...keys.map((k) => set[k]), tx.id);
  return getTx(tx.id);
}

// ================= Kategoriyalar (CRUD) =================
export async function createCategory({ name, icon, kind }) {
  const n = String(name || '').trim();
  if (!n) throw new Error('Nomini yozing');
  const k = kind === 'income' ? 'income' : 'expense';
  const { lastInsertRowid: id } = await db.run('INSERT INTO categories(name, icon, kind, keywords, is_fallback) VALUES (?,?,?,?,0)', n, icon || '🏷', k, norm(n));
  return getCategory(id);
}
export async function updateCategory(id, { name, icon, kind }) {
  const c = await getCategory(Number(id));
  if (!c) throw new Error('Kategoriya topilmadi');
  const n = name != null ? String(name).trim() : c.name;
  if (!n) throw new Error('Nomini yozing');
  const k = kind === 'income' || kind === 'expense' ? kind : c.kind;
  if (c.is_fallback && k !== c.kind) throw new Error("Asosiy kategoriyaning turini o'zgartirib bo'lmaydi");
  const kw = c.keywords ? c.keywords : norm(n);
  await db.transaction(async () => {
    await db.run('UPDATE categories SET name=?, icon=?, kind=?, keywords=? WHERE id=?', n, icon || c.icon, k, kw, c.id);
    if (k !== c.kind) await db.run("UPDATE transactions SET type=? WHERE category_id=? AND type IN ('income','expense')", k, c.id);
  })();
  return getCategory(c.id);
}
export const deleteCategory = db.transaction(async (id) => {
  const c = await getCategory(Number(id));
  if (!c) throw new Error('Kategoriya topilmadi');
  if (c.is_fallback) throw new Error("Bu asosiy kategoriya — uni o'chirib bo'lmaydi");
  const fb = await fallbackCategory(c.kind);
  const { changes: moved } = await db.run('UPDATE transactions SET category_id=? WHERE category_id=?', fb.id, c.id);
  if (c.kind === 'expense') await db.run('UPDATE recurring SET category_id=? WHERE category_id=?', fb.id, c.id);
  await db.run('DELETE FROM categories WHERE id=?', c.id);
  return { moved, fallback: fb };
});

// ================= Oyliklar =================
export const getSalary = (ym) => db.get('SELECT * FROM salaries WHERE month=?', ym);
export const lastSalaryBefore = (ym) => db.get('SELECT * FROM salaries WHERE month<? ORDER BY month DESC LIMIT 1', ym);
export async function listSalaries(now = new Date()) {
  const cur = ymOf(now);
  const items = (await db.all('SELECT * FROM salaries ORDER BY month DESC')).map((s) => ({ ...s, label: monthLabel(s.month) }));
  const last = items.find((s) => s.month < cur) || null;
  return { current: cur, currentLabel: monthLabel(cur), currentEntered: items.some((s) => s.month === cur), last: last && { month: last.month, amount: last.amount }, items };
}
export async function setSalary(ym, amount, note = '', now = new Date()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '')) throw new Error("Oy noto'g'ri");
  const a = Math.round(Number(amount));
  if (!(a > 0)) throw new Error('Oylik summasini yozing');
  const existed = await getSalary(ym);
  const t = ts(now);
  await db.run(`INSERT INTO salaries(month, amount, note, created_at, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(month) DO UPDATE SET amount=excluded.amount, note=excluded.note, updated_at=excluded.updated_at`, ym, a, String(note || '').slice(0, 200), t, t);
  return { salary: { ...(await getSalary(ym)), label: monthLabel(ym) }, firstForCurrent: !existed && ym === ymOf(now) };
}
export async function deleteSalary(ym) {
  const r = await db.run('DELETE FROM salaries WHERE month=?', ym);
  if (!r.changes) throw new Error('Oylik topilmadi');
}

// ================= Maqsad =================
export const activeGoal = () => db.get('SELECT * FROM goals WHERE active=1 ORDER BY id DESC LIMIT 1');
const goalBalance = async (gid) => (await db.get("SELECT COALESCE(SUM(CASE dir WHEN 'in' THEN amount ELSE -amount END),0) s FROM goal_moves WHERE goal_id=?", gid)).s;

export async function goalInfo(now = new Date()) {
  const g = await activeGoal();
  if (!g) return null;
  const ym = ymOf(now);
  const [balance, monthIn, perMonth] = await Promise.all([
    goalBalance(g.id),
    db.get("SELECT COALESCE(SUM(amount),0) s FROM goal_moves WHERE goal_id=? AND dir='in' AND substr(date,1,7)=?", g.id, ym).then((r) => r.s),
    db.get("SELECT COALESCE(SUM(amount),0) s, COUNT(DISTINCT substr(date,1,7)) m FROM goal_moves WHERE goal_id=? AND dir='in'", g.id).then((r) => (r.m ? r.s / r.m : 0)),
  ]);
  const left = g.target - balance;
  return {
    id: g.id, name: g.name, icon: g.icon, target: g.target, balance, monthIn,
    pct: g.target > 0 ? Math.min(100, Math.max(0, Math.round((balance / g.target) * 100))) : 0,
    eta: perMonth > 0 && left > 0 ? Math.ceil(left / perMonth) : null,
  };
}
export async function goalMoves() {
  const g = await activeGoal();
  if (!g) return [];
  return db.all('SELECT id, dir, amount, note, date, created_at FROM goal_moves WHERE goal_id=? ORDER BY date DESC, id DESC', g.id);
}
// O'tgan o'tkazmalardan 3 ta taklif (eng ko'p uchraganlari), bo'lmasa standart
export async function goalSuggestions() {
  const g = await activeGoal();
  const rows = g ? await db.all("SELECT amount, COUNT(*) n, MAX(date) d FROM goal_moves WHERE goal_id=? AND dir='in' GROUP BY amount ORDER BY n DESC, d DESC LIMIT 3", g.id) : [];
  const out = rows.map((r) => r.amount);
  for (const x of [500000, 700000, 1000000]) if (out.length < 3 && !out.includes(x)) out.push(x);
  return out.sort((a, b) => a - b);
}
export async function saveGoal({ name, icon, target }) {
  const g = await activeGoal();
  const n = String(name ?? g?.name ?? '').trim();
  if (!n) throw new Error('Maqsad nomini yozing');
  const t = target != null && target !== '' ? Math.round(Number(target)) : (g?.target ?? 0);
  if (!(t >= 0) || !Number.isFinite(t)) throw new Error("Summa noto'g'ri");
  if (g) await db.run('UPDATE goals SET name=?, icon=?, target=? WHERE id=?', n, icon || g.icon, t, g.id);
  else await db.run('INSERT INTO goals(name, icon, target, active, created_at) VALUES (?,?,?,1,?)', n, icon || '🎯', t, ts());
  return goalInfo();
}
export const deleteGoal = db.transaction(async () => {
  const g = await activeGoal();
  if (!g) throw new Error("Maqsad yo'q");
  await db.run('DELETE FROM goal_moves WHERE goal_id=?', g.id);
  await db.run('DELETE FROM goals WHERE id=?', g.id);
});
export const addGoalMove = db.transaction(async ({ dir, amount, note = '', date }) => {
  let g = await activeGoal();
  if (!g) {
    const { lastInsertRowid } = await db.run("INSERT INTO goals(name, icon, target, active, created_at) VALUES ('Maqsad','🎯',0,1,?)", ts());
    g = { id: lastInsertRowid };
  }
  const d = dir === 'out' ? 'out' : 'in';
  const a = Math.round(Number(amount));
  if (!(a > 0)) throw new Error('Summani yozing');
  if (d === 'out' && a > await goalBalance(g.id)) throw new Error("Maqsadda buncha pul yo'q");
  const dt = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : dayStr();
  const { lastInsertRowid: id } = await db.run('INSERT INTO goal_moves(goal_id, dir, amount, note, date, created_at) VALUES (?,?,?,?,?,?)',
    g.id, d, a, String(note || '').slice(0, 200), dt, ts());
  return db.get('SELECT * FROM goal_moves WHERE id=?', id);
});
export const updateGoalMove = db.transaction(async (id, { amount, note, date }) => {
  const m = await db.get('SELECT * FROM goal_moves WHERE id=?', Number(id));
  if (!m) throw new Error('Topilmadi');
  const a = amount != null && amount !== '' ? Math.round(Number(amount)) : m.amount;
  if (!(a > 0)) throw new Error("Summa noto'g'ri");
  const bal = await goalBalance(m.goal_id);
  const after = bal + (m.dir === 'in' ? a - m.amount : m.amount - a);
  if (after < 0) throw new Error("Maqsadda buncha pul yo'q");
  const dt = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : m.date;
  await db.run('UPDATE goal_moves SET amount=?, note=?, date=? WHERE id=?', a, note != null ? String(note).slice(0, 200) : m.note, dt, m.id);
  return db.get('SELECT * FROM goal_moves WHERE id=?', m.id);
});
export const deleteGoalMove = db.transaction(async (id) => {
  const m = await db.get('SELECT * FROM goal_moves WHERE id=?', Number(id));
  if (!m) throw new Error('Topilmadi');
  if (m.dir === 'in' && (await goalBalance(m.goal_id)) - m.amount < 0) throw new Error("Avval shu puldan ishlatilganini o'chiring");
  await db.run('DELETE FROM goal_moves WHERE id=?', m.id);
});

// ================= Qarzlar =================
const DEBT_SELECT = `SELECT d.*, (SELECT COALESCE(SUM(amount_uzs),0) FROM transactions WHERE debt_id=d.id AND type IN ('debt_repay','debt_return')) paid FROM debts d`;
const debtCalc = (d) => (d ? { ...d, reason: d.reason || d.note || '', person_key: d.person_key || personKey(d.person), remaining: Math.max(0, d.amount - d.paid), days: daysUntil(d.due_date) } : d);
export const getDebt = async (id) => debtCalc(await db.get(`${DEBT_SELECT} WHERE d.id=?`, id));
export const listDebts = async () => (await db.all(`${DEBT_SELECT} ORDER BY d.closed, d.due_date IS NULL, d.due_date, d.id DESC`)).map(debtCalc);
export const debtRow = async (d) => (d ? getDebt(d.id) : d);

export async function refreshDebtStatus(id) {
  const d = await getDebt(id);
  if (d) await db.run('UPDATE debts SET closed=? WHERE id=?', d.remaining <= 0 ? 1 : 0, d.id);
}
// Ism mavjud odamga mos kelsa — o'sha yozilishni qaytaradi ("temur" → "Temur")
export async function knownPerson(person) {
  const key = personKey(person);
  if (!key) return null;
  return (await db.get('SELECT person FROM debts WHERE person_key=? ORDER BY id LIMIT 1', key))?.person || null;
}

export const createDebt = db.transaction(async ({ person, direction, amount, currency = 'UZS', due_date = null, reason = '', note = '', wallet_id = null, affect = true }) => {
  const raw = String(person || '').trim();
  if (!raw) throw new Error('Kimdan/kimga ekanini yozing');
  if (!(Number(amount) > 0)) throw new Error('Summani yozing');
  const dir = direction === 'gave' ? 'gave' : 'took';
  const existing = await knownPerson(raw);
  const name = existing || raw;
  const why = String(reason || note || '').trim().slice(0, 200);
  const uzs = currency === 'USD' ? Math.round(amount * await usdRate()) : Math.round(amount);
  const due = /^\d{4}-\d{2}-\d{2}$/.test(due_date || '') ? due_date : null;
  const { lastInsertRowid: id } = await db.run('INSERT INTO debts(person, person_key, direction, amount, due_date, note, reason, created_at) VALUES (?,?,?,?,?,?,?,?)',
    name, personKey(name), dir, uzs, due, why, why, ts());
  let tx = null;
  if (affect) tx = await addTx({ type: dir === 'took' ? 'debt_take' : 'debt_give', amount, currency, wallet_id, debt_id: id, note: name });
  return { debt: await getDebt(id), tx, existed: !!existing };
});

export const updateDebt = db.transaction(async (id, { person, amount, reason, due_date } = {}) => {
  const d = await getDebt(Number(id));
  if (!d) throw new Error('Qarz topilmadi');
  let name = d.person;
  const p = person != null ? String(person).trim() : '';
  if (p) name = personKey(p) !== d.person_key ? ((await knownPerson(p)) || p) : p;
  const amt = amount != null && amount !== '' ? Math.round(Number(amount)) : d.amount;
  if (!(amt > 0)) throw new Error("Summa noto'g'ri");
  const due = due_date === '' || due_date === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(due_date || '') ? due_date : d.due_date;
  const why = reason != null ? String(reason).trim().slice(0, 200) : d.reason;
  await db.run('UPDATE debts SET person=?, person_key=?, amount=?, reason=?, note=?, due_date=? WHERE id=?', name, personKey(name), amt, why, why, due, d.id);
  // Bir odamning boshqa qarzlaridagi ism ham bir xil ko'rinsin
  if (name !== d.person && personKey(name) === d.person_key) await db.run('UPDATE debts SET person=? WHERE person_key=?', name, d.person_key);
  if (amt !== d.amount) {
    const t = await db.get("SELECT * FROM transactions WHERE debt_id=? AND type IN ('debt_take','debt_give') LIMIT 1", d.id);
    if (t) {
      const rate = await usdRate();
      const a2 = t.currency === 'USD' ? Math.round((amt / rate) * 100) / 100 : amt;
      await db.run('UPDATE transactions SET amount=?, amount_uzs=?, note=? WHERE id=?', a2, amt, name, t.id);
    }
  }
  await refreshDebtStatus(d.id);
  return getDebt(d.id);
});

export const payDebt = db.transaction(async ({ id, amount, wallet_id = null }) => {
  const d = await getDebt(Number(id));
  if (!d) throw new Error('Qarz topilmadi');
  const amt = Math.min(Math.round(Number(amount)) || d.remaining, d.remaining);
  if (!(amt > 0)) throw new Error('Bu qarz allaqachon yopilgan');
  const tx = await addTx({ type: d.direction === 'took' ? 'debt_repay' : 'debt_return', amount: amt, currency: 'UZS', wallet_id, debt_id: d.id, note: d.person });
  await refreshDebtStatus(d.id);
  return { debt: await getDebt(d.id), tx };
});
export const deleteDebtPay = db.transaction(async (debtId, txId) => {
  const t = await db.get("SELECT * FROM transactions WHERE id=? AND debt_id=? AND type IN ('debt_repay','debt_return')", Number(txId), Number(debtId));
  if (!t) throw new Error("To'lov topilmadi");
  await db.run('DELETE FROM transactions WHERE id=?', t.id);
  await refreshDebtStatus(t.debt_id);
  return getDebt(t.debt_id);
});

export async function findOpenDebt(person, direction) {
  const key = personKey(person);
  const exact = await db.get(`${DEBT_SELECT} WHERE d.closed=0 AND d.direction=? AND d.person_key=? ORDER BY d.due_date IS NULL, d.due_date, d.id LIMIT 1`, direction, key);
  if (exact) return debtCalc(exact);
  return debtCalc(await db.get(`${DEBT_SELECT} WHERE d.closed=0 AND d.direction=? AND (d.person_key LIKE ? OR d.person LIKE ?) ORDER BY d.due_date IS NULL, d.due_date, d.id LIMIT 1`,
    direction, `${key}%`, `%${String(person || '').trim()}%`));
}
export const deleteDebt = db.transaction(async (id) => {
  await db.run('DELETE FROM transactions WHERE debt_id=?', id);
  await db.run('DELETE FROM debts WHERE id=?', id);
});

// Odamlar bo'yicha guruh
export async function debtPeople() {
  const map = new Map();
  for (const d of await listDebts()) {
    if (!map.has(d.person_key)) map.set(d.person_key, { key: d.person_key, name: d.person, items: [] });
    map.get(d.person_key).items.push(d);
  }
  const people = [...map.values()].map((p) => {
    const open = p.items.filter((d) => d.remaining > 0);
    const dues = open.map((d) => d.due_date).filter(Boolean).sort();
    return {
      key: p.key, name: p.name, count: p.items.length, open: open.length,
      took: open.filter((d) => d.direction === 'took').reduce((s, d) => s + d.remaining, 0),
      gave: open.filter((d) => d.direction === 'gave').reduce((s, d) => s + d.remaining, 0),
      total: p.items.reduce((s, d) => s + d.amount, 0),
      paid: p.items.reduce((s, d) => s + d.paid, 0),
      due: dues[0] || null, closed: !open.length,
    };
  }).sort((a, b) => (a.closed - b.closed) || String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.name.localeCompare(b.name));
  return {
    took: people.reduce((s, p) => s + p.took, 0), gave: people.reduce((s, p) => s + p.gave, 0),
    names: people.map((p) => p.name), people,
  };
}
export async function debtPerson(key) {
  const items = (await db.all(`${DEBT_SELECT} WHERE d.person_key=? ORDER BY d.created_at DESC, d.id DESC`, key)).map(debtCalc);
  if (!items.length) throw Object.assign(new Error('Topilmadi'), { status: 404 });
  const ids = items.map((d) => d.id);
  const pays = await db.all(`SELECT id, debt_id, amount_uzs amount, created_at FROM transactions WHERE debt_id IN (${ids.map(() => '?').join(',')}) AND type IN ('debt_repay','debt_return') ORDER BY created_at, id`, ...ids);
  const open = items.filter((d) => d.remaining > 0);
  return {
    key, name: items[0].person,
    took: open.filter((d) => d.direction === 'took').reduce((s, d) => s + d.remaining, 0),
    gave: open.filter((d) => d.direction === 'gave').reduce((s, d) => s + d.remaining, 0),
    closed: !open.length,
    items: items.map((d) => ({
      id: d.id, direction: d.direction, amount: d.amount, reason: d.reason, created_at: d.created_at, due_date: d.due_date,
      paid: d.paid, remaining: d.remaining, closed: d.remaining <= 0,
      pays: pays.filter((p) => p.debt_id === d.id).map(({ id, amount, created_at }) => ({ id, amount, created_at })),
    })),
  };
}

// ================= Takroriy to'lovlar =================
export async function listRecurring(now = new Date()) {
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  const dim = daysInMonth(now);
  return (await db.all(`SELECT r.*, c.name cat_name, c.icon cat_icon,
      EXISTS(SELECT 1 FROM transactions t WHERE t.recurring_id=r.id AND t.created_at>=? AND t.created_at<?) paid_flag
    FROM recurring r LEFT JOIN categories c ON c.id=r.category_id WHERE r.active=1 ORDER BY r.day, r.id`, ms, me))
    .map(({ paid_flag, ...r }) => {
      const dueDay = Math.min(r.day, dim);
      return { ...r, due_day: dueDay, paid: !!paid_flag, days: dueDay - now.getDate() };
    });
}
async function recFields({ name, icon, amount, day, category_id }, cur = {}) {
  const n = name != null ? String(name).trim() : cur.name;
  if (!n) throw new Error('Nomini yozing');
  const a = amount != null && amount !== '' ? Math.round(Number(amount)) : cur.amount;
  if (!(a > 0)) throw new Error('Summani yozing');
  const d = Math.min(31, Math.max(1, Number(day ?? cur.day) || 1));
  const cat = category_id ? await getCategory(Number(category_id))
    : cur.category_id ? await getCategory(cur.category_id)
      : (await matchCategory(n, 'expense')) || await fallbackCategory('expense');
  if (!cat || cat.kind !== 'expense') throw new Error('Chiqim kategoriyasini tanlang');
  return { name: n, amount: a, day: d, category_id: cat.id, icon: icon || cat.icon || '🔁' };
}
export async function addRecurring(body) {
  const f = await recFields(body);
  return (await db.run('INSERT INTO recurring(name, icon, amount, day, category_id) VALUES (?,?,?,?,?)', f.name, f.icon, f.amount, f.day, f.category_id)).lastInsertRowid;
}
export async function updateRecurring(id, body) {
  const r = await db.get('SELECT * FROM recurring WHERE id=? AND active=1', Number(id));
  if (!r) throw new Error('Topilmadi');
  const f = await recFields(body, r);
  await db.run('UPDATE recurring SET name=?, icon=?, amount=?, day=?, category_id=? WHERE id=?', f.name, f.icon, f.amount, f.day, f.category_id, r.id);
  return db.get('SELECT * FROM recurring WHERE id=?', r.id);
}
export async function payRecurring(id, wallet_id = null) {
  const r = await db.get('SELECT * FROM recurring WHERE id=?', Number(id));
  if (!r) throw new Error('Topilmadi');
  if ((await listRecurring()).find((x) => x.id === r.id)?.paid) throw new Error("Bu oy allaqachon to'langan");
  return addTx({ type: 'expense', amount: r.amount, currency: 'UZS', wallet_id, category_id: r.category_id, recurring_id: r.id, note: r.name });
}
export const deleteRecurring = (id) => db.run('UPDATE recurring SET active=0 WHERE id=?', Number(id));

// ================= Freelance loyihalar (eski API) =================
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

// ================= Kunlik limit (v2) =================
// free = oylik + qo'shimcha kirim + o'tgan oydan o'tkazilgan − maqsadga − majburiy − qarz rejasi
export async function monthPlan(now = new Date()) {
  const ym = ymOf(now);
  const ms = ts(monthStart(now)), me = ts(nextMonthStart(now));
  const today = ts(startOfDay(now)), tomorrowTs = ts(startOfDay(addDays(now, 1)));
  const monthEnd = dayStr(addDays(nextMonthStart(now), -1));
  const [salRow, lastSal, extra, carryRow, goalInRow, mandRow, debts, repaid, spentMonth, spentToday] = await Promise.all([
    getSalary(ym),
    lastSalaryBefore(ym),
    sumUzs("type='income' AND created_at>=? AND created_at<?", ms, me),
    db.get("SELECT leftover FROM month_closings WHERE month=? AND action='carry'", ymAdd(ym, -1)),
    db.get("SELECT COALESCE(SUM(amount),0) s FROM goal_moves WHERE dir='in' AND date>=? AND date<=?", `${ym}-01`, monthEnd),
    db.get('SELECT COALESCE(SUM(amount),0) s FROM recurring WHERE active=1'),
    listDebts(),
    sumUzs("type='debt_repay' AND created_at>=? AND created_at<?", ms, me),
    sumUzs(`${FLEX} AND created_at>=? AND created_at<?`, ms, me),
    sumUzs(`${FLEX} AND created_at>=? AND created_at<?`, today, tomorrowTs),
  ]);
  const estimated = !salRow;
  const salary = salRow ? salRow.amount : lastSal ? lastSal.amount : 0;
  const salaryMonth = salRow ? ym : lastSal ? lastSal.month : null;
  const carry = Math.max(0, carryRow?.leftover || 0);
  const goalIn = goalInRow.s;
  const mandatory = mandRow.s;
  // Shu oy qaytarilishi kerak (yoki muddati o'tgan) qarz qoldig'i + shu oy allaqachon qaytarilgani
  // (qaytarilgan qarz limitni oshirib yubormasligi uchun)
  const debtPlan = debts
    .filter((d) => d.direction === 'took' && d.remaining > 0 && d.due_date && d.due_date <= monthEnd)
    .reduce((s, d) => s + d.remaining, 0) + repaid;
  const free = salary + extra + carry - goalIn - mandatory - debtPlan;
  const dim = daysInMonth(now);
  const daysLeft = dim - now.getDate() + 1;
  const daily = Math.max(0, Math.floor((free - (spentMonth - spentToday)) / daysLeft));
  const todayLeft = daily - spentToday;
  const monthLeft = free - spentMonth;
  const tomorrow = daysLeft > 1 ? Math.floor(monthLeft / (daysLeft - 1)) : 0;
  return {
    month: ym, salary, estimated, salaryMonth, extra, carry, goalIn, mandatory, debtPlan, repaid, free,
    spentMonth, spentToday, dim, daysLeft, daily, todayLeft, monthLeft, tomorrow,
    dailyLimit: daily, // eski nom
  };
}

// ================= Oy yakuni =================
export const getClosing = (ym) => db.get('SELECT * FROM month_closings WHERE month=?', ym);
export async function createClosing(ym, leftover) {
  await db.run('INSERT OR IGNORE INTO month_closings(month, leftover, action, created_at) VALUES (?,?,NULL,?)', ym, Math.round(leftover), ts());
  return getClosing(ym);
}
// Atomar: faqat bir marta tanlanadi
export const setClosingAction = db.transaction(async (ym, action) => {
  if (!['goal', 'carry'].includes(action)) throw new Error("Noto'g'ri amal");
  const c = await getClosing(ym);
  if (!c) throw new Error('Topilmadi');
  if (c.leftover <= 0) throw new Error("Ortib qolgan pul yo'q");
  const r = await db.run('UPDATE month_closings SET action=? WHERE month=? AND action IS NULL', action, ym);
  if (!r.changes) throw new Error('Allaqachon tanlangan');
  if (action === 'goal') {
    const last = dayStr(addDays(ymStart(ymAdd(ym, 1)), -1));
    await addGoalMove({ dir: 'in', amount: c.leftover, note: `${monthName(ym)} qoldig'i`, date: last });
  }
  return getClosing(ym);
});

// ================= Oylar arxivi =================
export async function listMonths(now = new Date()) {
  const cur = ymOf(now);
  const [sal, tx, gin, plan] = await Promise.all([
    db.all('SELECT month, amount FROM salaries'),
    db.all("SELECT substr(created_at,1,7) m, type, (recurring_id IS NOT NULL) r, SUM(amount_uzs) s FROM transactions WHERE type IN ('income','expense') GROUP BY m, type, r"),
    db.all("SELECT substr(date,1,7) m, SUM(amount) s FROM goal_moves WHERE dir='in' GROUP BY m"),
    monthPlan(now),
  ]);
  const months = new Set([cur, ...sal.map((s) => s.month), ...tx.map((t) => t.m), ...gin.map((g) => g.m)]);
  const salMap = new Map(sal.map((s) => [s.month, s.amount]));
  const sum = (m, type, r) => tx.filter((t) => t.m === m && t.type === type && (r == null || Number(t.r) === r)).reduce((s, t) => s + t.s, 0);
  return [...months].filter((m) => m <= cur).sort().reverse().slice(0, 24).map((m) => {
    if (m === cur) {
      // Joriy oy: oylik taxminiy bo'lishi mumkin; to'lovlar — haqiqatda to'langani (hisobotdagi "Chiqim" bilan bir xil)
      const mand = sum(m, 'expense', 1);
      return {
        ym: m, label: monthLabel(m), current: true, salary: plan.salary, estimated: plan.estimated, extra: plan.extra,
        goal: plan.goalIn, mand, spent: plan.spentMonth,
        result: plan.salary + plan.extra - plan.goalIn - mand - plan.spentMonth,
      };
    }
    const salary = salMap.get(m) || 0, extra = sum(m, 'income'), goal = gin.find((g) => g.m === m)?.s || 0;
    const mand = sum(m, 'expense', 1), spent = sum(m, 'expense', 0);
    return { ym: m, label: monthLabel(m), current: false, salary, estimated: false, extra, goal, mand, spent, result: salary + extra - goal - mand - spent };
  });
}
export async function monthDetail(ym, now = new Date()) {
  if (!/^\d{4}-\d{2}$/.test(ym || '')) throw new Error("Oy noto'g'ri");
  const m = (await listMonths(now)).find((x) => x.ym === ym) || {
    ym, label: monthLabel(ym), current: false, salary: 0, estimated: false, extra: 0, goal: 0, mand: 0, spent: 0, result: 0,
  };
  const top = await db.all(`SELECT c.icon, c.name, SUM(t.amount_uzs) total FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE t.type='expense' AND substr(t.created_at,1,7)=? GROUP BY t.category_id ORDER BY total DESC LIMIT 6`, ym);
  return { ...m, top: top.map((c) => ({ icon: c.icon || '🏷', name: c.name || 'Boshqa', total: c.total })) };
}

// ================= Hisobot =================
function periodRange(period, now = new Date()) {
  const today = startOfDay(now);
  if (period === 'day') return { from: today, to: addDays(today, 1) };
  if (period === 'week') return { from: addDays(today, -6), to: addDays(today, 1) };
  return { from: monthStart(now), to: nextMonthStart(now) };
}
export async function report(period = 'month', now = new Date()) {
  const p = ['day', 'week', 'month'].includes(period) ? period : 'month';
  const r = periodRange(p, now);
  const F = ts(r.from), T = ts(r.to);
  const [incomeTx, expense, cats, sal] = await Promise.all([
    sumUzs("type='income' AND created_at>=? AND created_at<?", F, T),
    sumUzs("type='expense' AND created_at>=? AND created_at<?", F, T),
    db.all(`SELECT c.id, c.name, c.icon, SUM(t.amount_uzs) total FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
      WHERE t.type='expense' AND t.created_at>=? AND t.created_at<? GROUP BY c.id ORDER BY total DESC`, F, T),
    p === 'month' ? getSalary(ymOf(now)) : null,
  ]);
  const income = incomeTx + (sal?.amount || 0); // oylik ham kirimga kiradi (shu oy kiritilgan bo'lsa)
  return {
    period: p, from: dayStr(r.from), to: dayStr(addDays(r.to, -1)), income, expense, salary: sal?.amount || 0,
    byCat: cats.map((c) => ({ id: c.id, name: c.name || 'Boshqa', icon: c.icon || '🏷', total: c.total, pct: expense ? Math.round((c.total / expense) * 100) : 0 })),
  };
}

// ================= Bosh sahifa lentasi =================
export async function timeline(now = new Date(), plan = null) {
  const todayStr = dayStr(now), ym = ymOf(now);
  const [todayTx, sal, salaryDay, rec, debts, p] = await Promise.all([
    db.all(`${TX_SELECT} WHERE t.type IN ('income','expense') AND t.created_at>=? AND t.created_at<? ORDER BY t.created_at DESC, t.id DESC`,
      ts(startOfDay(now)), ts(startOfDay(addDays(now, 1)))),
    getSalary(ym),
    getSetting('salary_day'),
    listRecurring(now),
    listDebts(),
    plan || monthPlan(now),
  ]);
  const ev = [];
  for (const t of todayTx.map(decorate)) {
    const inc = t.type === 'income';
    ev.push({ date: todayStr, cls: inc ? '' : 'o', icon: t.cat_icon || '🏷', title: t.cat_name || 'Boshqa',
      sub: [t.note, t.created_at.slice(11, 16)].filter(Boolean).join(' · '), amount: t.amount_uzs, sign: inc ? '+' : '−', tone: inc ? 'pos' : 'neg', act: `tx:${t.id}` });
  }
  if (!sal) {
    const sd = `${ym}-${String(Math.min(Number(salaryDay) || 10, daysInMonth(now))).padStart(2, '0')}`;
    ev.push({ date: sd < todayStr ? todayStr : sd, cls: '', icon: '💼', title: `${monthName(ym)} oyligi`, sub: 'Hali kiritilmagan · bosing',
      amount: p.salary, sign: '~', tone: 'pos', act: 'salary', btn: 'Kiritish' });
  }
  for (const r of rec.filter((x) => !x.paid)) {
    const d = `${ym}-${String(r.due_day).padStart(2, '0')}`;
    ev.push({ date: d, cls: d < todayStr ? 'r' : 'o', icon: r.icon || '🔁', title: r.name, sub: "Takroriy to'lov",
      amount: r.amount, sign: '−', tone: 'neg', act: `recpay:${r.id}`, btn: "To'landi" });
  }
  for (const d of debts.filter((x) => x.remaining > 0 && x.due_date)) {
    const took = d.direction === 'took';
    ev.push({ date: d.due_date, cls: d.due_date < todayStr ? 'r' : took ? 'o' : '', icon: '🤝',
      title: took ? `${d.person}ga qaytarish` : `${d.person} qaytarishi kerak`, sub: d.reason || '',
      amount: d.remaining, sign: took ? '−' : '+', tone: took ? 'neg' : 'pos', act: `person:${d.person_key}` });
  }
  // Barqaror saralash: bir kundagi bugungi yozuvlar vaqt bo'yicha (yangisi tepada) qoladi
  return ev.map((e, i) => ({ ...e, i })).sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i)
    .map(({ i, ...e }) => ({ ...e, when: whenLabel(e.date, now) }));
}

export async function dashboard(now = new Date()) {
  const plan = await monthPlan(now);
  const [tl, goal] = await Promise.all([timeline(now, plan), goalInfo(now)]);
  return { plan, timeline: tl, goal };
}

// Bugun (kirim/chiqim/qarz/maqsad) biror yozuv bormi — kechki eslatma uchun
export async function hasEntriesToday(now = new Date()) {
  const a = ts(startOfDay(now)), b = ts(startOfDay(addDays(now, 1)));
  const t = await db.get('SELECT COUNT(*) n FROM transactions WHERE created_at>=? AND created_at<?', a, b);
  const g = await db.get('SELECT COUNT(*) n FROM goal_moves WHERE created_at>=? AND created_at<?', a, b);
  return t.n + g.n > 0;
}
