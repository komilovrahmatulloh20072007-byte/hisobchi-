import crypto from 'node:crypto';
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import { config } from './config.js';
import { parse, parseAmount, splitPersonReason } from './parse.js';
import { db, getSetting } from './db.js';
import { refreshRate, usdRate } from './rate.js';
import { exportXlsx } from './export.js';
import { aiEnabled, transcribe, understand, toParsed } from './ai.js';
import { COMMANDS } from './commands.js';
import {
  resolveTx, addTx, deleteTx, lastTx, lastEntry, getTx, updateTx, setTxCategory, listCategories, getCategory, matchCategory,
  monthPlan, listDebts, createDebt, payDebt, findOpenDebt, knownPerson,
  report, payRecurring, goalInfo, goalSuggestions, addGoalMove, deleteGoalMove,
  getSalary, lastSalaryBefore, setSalary, hasEntriesToday, getClosing, createClosing, setClosingAction,
} from './finance.js';
import { fmt, money, esc, humanDate, dayStr, ymOf, ymAdd, monthName } from './util.js';

// ---------- Sinov rejimi: BOT_DRY_RUN=1 — Telegram'ga hech narsa yuborilmaydi, chaqiriqlar dryLog'ga yoziladi ----------
const DRY = process.env.BOT_DRY_RUN === '1';
export const dryLog = [];
const FAKE_BOT = {
  id: 1, is_bot: true, first_name: 'Hisobchi', username: 'hisobchi_dry_bot', can_join_groups: false,
  can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false,
};
export const bot = config.botToken ? new Bot(config.botToken, DRY ? { botInfo: FAKE_BOT } : undefined) : null;
if (bot && DRY) {
  let mid = 5000;
  bot.api.config.use(async (prev, method, payload) => {
    dryLog.push({ method, payload });
    const msg = () => ({ message_id: payload.message_id || ++mid, date: Math.floor(Date.now() / 1000), chat: { id: payload.chat_id, type: 'private' }, text: payload.text || '' });
    const result = ['sendMessage', 'sendDocument', 'editMessageText'].includes(method) ? msg()
      : method === 'getFile' ? { file_id: 'x', file_unique_id: 'x', file_path: 'voice/x.oga' } : true;
    return { ok: true, result };
  });
}

const HELP = `📒 <b>Hisobchi</b> — shunchaki yozing yoki 🎙 ayting. Har bir yozuvni saqlashdan oldin so'rayman.

<code>25k taksi</code> — chiqim
<code>+1.2mln freelance</code> — kirim
<code>oylik 3500000</code> — shu oy oyligi

<code>qarz oldim Temur 200000, yo'l kira</code>
<code>qarz berdim Sardor 300k 20-dek</code>
<code>qaytardim Temur 100000</code> — qarzimni qaytardim
<code>qaytdi Sardor 100000</code> — qarz qaytib keldi

<code>maqsad 200000</code> — maqsadga qo'shish
<code>maqsaddan 100000</code> — maqsaddan olish

<code>/edit 30000</code> yoki <i>oxirgisini 30000 qil</i> — oxirgi yozuvni tuzatish

/bugun — bugungi holat
/limit — limit qanday hisoblandi
/oy — oylik hisobot
/maqsad — maqsad holati
/qarzlar — qarzlar
/kurs — dollar kursi
/undo — oxirgi yozuvni bekor qilish
/export — Excel fayl`;

export async function sendToOwner(text, extra = {}) {
  if (!bot) return null;
  try { return await bot.api.sendMessage(config.ownerId, text, { parse_mode: 'HTML', ...extra }); }
  catch (e) { console.warn('Xabar yuborilmadi:', e.message); return null; }
}
export async function sendExport() {
  if (!bot) throw new Error('Bot ishlamayapti');
  const buf = await exportXlsx();
  await bot.api.sendDocument(config.ownerId, new InputFile(buf, `hisobchi-${dayStr()}.xlsx`), { caption: '📊 Hisobchi eksport' });
}

const appKb = () => (config.webappUrl?.startsWith('https://') ? new InlineKeyboard().webApp('📱 Ilovani ochish', config.webappUrl) : undefined);
const toUzs = async (amount, currency) => (currency === 'USD' ? Math.round(amount * await usdRate()) : Math.round(amount));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ================= Matnlar =================
async function txText(tx) {
  const p = await monthPlan();
  const sign = tx.type === 'income' ? '+' : '−';
  let s = `✅ <b>${sign}${money(tx.amount, tx.currency)}</b> · ${tx.cat_icon} ${esc(tx.cat_name)}${tx.note ? ' · ' + esc(tx.note) : ''}`;
  if (tx.type === 'expense' && !tx.recurring_id) {
    s += p.todayLeft >= 0
      ? `\n\nBugun yana ishlatish mumkin: <b>${fmt(p.todayLeft)}</b> so'm`
      : `\n\n⚠️ Bugun limitdan <b>${fmt(-p.todayLeft)}</b> so'm oshdingiz. Ertaga: ${fmt(p.tomorrow)} so'm/kun`;
  }
  return s;
}

function salaryNote(p) {
  if (!p.salary) return `\nℹ️ Limit hisoblanishi uchun oylikni kiriting: <code>oylik 3500000</code>`;
  if (p.estimated) return `\nℹ️ ${monthName(p.month)} oyligi hali kiritilmagan — o'tgan oydagi (${fmt(p.salary)}) bo'yicha taxminiy.`;
  return '';
}

async function todayText() {
  const p = await monthPlan();
  return [
    `📅 <b>Bugun</b>`,
    `Sarflandi: <b>${fmt(p.spentToday)}</b> so'm`,
    `Kunlik limit: <b>${fmt(p.daily)}</b> so'm`,
    p.todayLeft >= 0 ? `Qoldi: <b>${fmt(p.todayLeft)}</b> so'm ✅` : `Oshib ketdi: <b>${fmt(-p.todayLeft)}</b> so'm ⚠️`,
    `Oy oxirigacha: <b>${fmt(p.monthLeft)}</b> so'm · ${p.daysLeft} kun`,
    p.daysLeft > 1 ? `Ertaga: ~${fmt(p.tomorrow)} so'm/kun` : '',
    salaryNote(p),
  ].filter(Boolean).join('\n');
}

async function limitText() {
  const p = await monthPlan();
  return [
    `🧮 <b>Limit hisobi</b>`,
    ``,
    `💼 Oylik${p.estimated ? ' (taxminiy)' : ''}: <b>${fmt(p.salary)}</b>`,
    `➕ Qo'shimcha kirim: +${fmt(p.extra)}`,
    p.carry ? `➡️ O'tgan oydan: +${fmt(p.carry)}` : '',
    `🎯 Maqsadga o'tkazildi: −${fmt(p.goalIn)}`,
    `🔁 Majburiy to'lovlar: −${fmt(p.mandatory)}`,
    `🤝 Shu oy qaytariladigan qarz: −${fmt(p.debtPlan)}`,
    `= Erkin pul: <b>${fmt(p.free)}</b>`,
    ``,
    `🛒 Sarflandi: −${fmt(p.spentMonth)}`,
    `Qoldi ÷ ${p.daysLeft} kun = <b>${fmt(p.daily)}</b> so'm/kun`,
    salaryNote(p),
  ].filter((x) => x !== '').join('\n').replace('\n=', '\n\n=').replace(/\n\n\n/g, '\n\n');
}

async function goalText() {
  const g = await goalInfo();
  if (!g) return "🎯 Maqsad hali yo'q. Ilovada Reja → Maqsad, yoki yozing: <code>maqsad 200000</code>";
  let s = `${g.icon} <b>${esc(g.name)}</b>\nYig'ildi: <b>${fmt(g.balance)}</b>${g.target ? ` / ${fmt(g.target)} (${g.pct}%)` : ''} so'm`;
  if (g.monthIn) s += `\nBu oy: +${fmt(g.monthIn)}`;
  if (g.eta) s += `\nShu sur'atda ~${g.eta} oyda yig'iladi`;
  return s;
}

async function debtsText() {
  const open = (await listDebts()).filter((d) => d.remaining > 0);
  if (!open.length) return "🤝 Ochiq qarzlar yo'q 🎉";
  const took = open.filter((d) => d.direction === 'took'), gave = open.filter((d) => d.direction === 'gave');
  const line = (d) => {
    let due = '';
    if (d.days != null) due = d.days < 0 ? ` · ⏰ ${-d.days} kun o'tdi` : d.days === 0 ? ' · ⏰ bugun' : ` · ${humanDate(d.due_date)}`;
    return `• ${esc(d.person)}: <b>${fmt(d.remaining)}</b>${d.paid ? ` (${fmt(d.amount)} dan)` : ''}${d.reason ? ` · ${esc(d.reason)}` : ''}${due}`;
  };
  let s = '';
  if (took.length) s += `↙️ <b>Men qarzdorman: ${fmt(took.reduce((a, d) => a + d.remaining, 0))}</b>\n${took.map(line).join('\n')}\n\n`;
  if (gave.length) s += `↗️ <b>Menga qarzdor: ${fmt(gave.reduce((a, d) => a + d.remaining, 0))}</b>\n${gave.map(line).join('\n')}`;
  return s.trim();
}

async function monthText() {
  const r = await report('month');
  const top = r.byCat.slice(0, 6).map((c) => `${c.icon} ${esc(c.name)}: ${fmt(c.total)} (${c.pct}%)`).join('\n');
  const net = r.income - r.expense;
  return `📊 <b>Bu oy</b>\nKirim: <b>${fmt(r.income)}</b>${r.salary ? ` (oylik ${fmt(r.salary)})` : ''}\nChiqim: <b>${fmt(r.expense)}</b>\nFarq: ${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))}\n\n${top || "Hali chiqim yo'q"}`;
}

export async function eveningText() {
  return `🌙 <b>Kun yakuni</b>\n\n${(await todayText()).split('\n').slice(1).join('\n')}`;
}

// ================= Kutilayotgan tasdiqlar (DB: pending) =================
const PENDING_TTL = 15 * 60 * 1000;
const AWAIT_TTL = 30 * 60 * 1000;
async function getPending(id) {
  const r = await db.get('SELECT data FROM pending WHERE id=? AND expires_at>?', id, Date.now());
  return r ? JSON.parse(r.data) : null;
}
async function savePending(id, pend, ttl = PENDING_TTL) {
  await db.run('INSERT INTO pending(id, data, expires_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, expires_at=excluded.expires_at',
    id, JSON.stringify(pend), Date.now() + ttl);
}
// Atomar "egallash": faqat bitta so'rov o'chira oladi (ikki marta bosilsa ikki marta saqlanmaydi)
const takePending = async (id) => (await db.run('DELETE FROM pending WHERE id=? AND expires_at>?', id, Date.now())).changes > 0;
const cleanPending = () => db.run('DELETE FROM pending WHERE expires_at<=?', Date.now()).catch(() => {});
// Keyingi matnli xabar nimaga javob ekanini eslab qolish (oylik summasi, maqsad summasi, o'zgartirish)
const AWAIT_ID = 'await';
const setAwait = (data) => savePending(AWAIT_ID, { ...data, created: Date.now() }, AWAIT_TTL);
const getAwait = () => getPending(AWAIT_ID);
const clearAwait = () => db.run('DELETE FROM pending WHERE id=?', AWAIT_ID);

const KIND_ICON = { tx: '', debt: '🤝', goal: '🎯', salary: '💼', edit: '✏️' };

// [matn, extra] — tasdiqlash xabari
async function previewMsg(id, pend) {
  const { p } = pend;
  let body, canSave = true, ask = "To'g'rimi?";
  if (p.kind === 'tx') {
    const r = await resolveTx(p, { category_id: pend.category_id });
    pend.category_id = r.category_id; p.type = r.type;
    const c = await getCategory(r.category_id);
    body = `<b>${r.type === 'income' ? '+' : '−'}${money(p.amount, p.currency)}</b> · ${c.icon} ${esc(c.name)}${p.note ? ' · ' + esc(p.note) : ''}`;
  } else if (p.kind === 'debt') {
    const who = p.person ? esc(p.person) : '❓ <i>(ism aytilmadi)</i>';
    if (p.action === 'take' || p.action === 'give') {
      const known = p.person ? await knownPerson(p.person) : null;
      body = `🤝 <b>${p.action === 'take' ? 'Qarz oldim' : 'Qarz berdim'} · ${money(p.amount, p.currency)}</b>\n👤 ${known ? `${esc(known)} <i>(mavjud — shu odamga qo'shiladi)</i>` : who}`;
      if (p.reason) body += `\n📝 ${esc(cap(p.reason))}`;
      if (p.due) body += `\n⏰ Muddat: ${humanDate(p.due)}`;
    } else {
      body = `🤝 <b>${p.action === 'repay' ? 'Qarzimni qaytardim' : 'Qarz qaytdi'} · ${money(p.amount, p.currency)}</b>\n👤 ${who}`;
      if (p.person) {
        const d = await findOpenDebt(p.person, p.action === 'repay' ? 'took' : 'gave');
        if (d) body += ` · qoldiq ${fmt(d.remaining)} so'm${d.reason ? ` (${esc(d.reason)})` : ''}`;
        else { body += `\n⚠️ "${esc(p.person)}" bo'yicha ochiq qarz topilmadi`; canSave = false; }
      }
    }
    if (!p.person) canSave = false;
    if (!(p.amount > 0)) { body += '\n⚠️ Summa aytilmadi'; canSave = false; }
  } else if (p.kind === 'goal') {
    const g = await goalInfo();
    body = `🎯 <b>${p.dir === 'out' ? 'Maqsaddan olish' : "Maqsadga qo'shish"} · ${money(p.amount, p.currency)}</b>\n${g ? `${g.icon} ${esc(g.name)} · hozir ${fmt(g.balance)} so'm` : '🎯 Yangi «Maqsad» ochiladi'}`;
    if (p.dir === 'out' && (!g || await toUzs(p.amount, p.currency) > g.balance)) { body += "\n⚠️ Maqsadda buncha pul yo'q"; canSave = false; }
  } else if (p.kind === 'salary') {
    const old = await getSalary(p.ym);
    body = `💼 ${monthName(p.ym)} oyligi: <b>${money(p.amount, p.currency)}</b>${p.note ? ` (${esc(p.note)})` : ''}`;
    if (old) body += `\n<i>Avval ${fmt(old.amount)} yozilgan edi — almashtiriladi</i>`;
  } else if (p.kind === 'edit') {
    const tx = await getTx(p.txId);
    if (!tx) { body = '⚠️ Oxirgi yozuv topilmadi'; canSave = false; } else {
      const nc = p.category_id ? await getCategory(p.category_id) : null;
      const oldCat = `${tx.cat_icon} ${esc(tx.cat_name)}`;
      const catPart = nc && nc.id !== tx.category_id ? `<s>${oldCat}</s> → <b>${nc.icon} ${esc(nc.name)}</b>` : oldCat;
      const amtPart = p.amount ? `<s>${money(tx.amount, tx.currency).replace(" so'm", '')}</s> → <b>${money(p.amount, p.currency).replace(" so'm", '')}</b>` : money(tx.amount, tx.currency).replace(" so'm", '');
      body = `✏️ Oxirgi yozuv: ${catPart} ${amtPart}${tx.note ? ` · ${esc(tx.note)}` : ''}`;
    }
  }
  const kb = new InlineKeyboard();
  if (p.kind === 'tx') {
    kb.text('✅ Saqlash', `ai:ok:${id}`).text('🔄 Kategoriya', `ai:cat:${id}`).text('❌ Bekor', `ai:no:${id}`);
  } else if (p.kind === 'edit') {
    if (canSave) kb.text('✅ Ha', `ai:ok:${id}`);
    kb.text("❌ Yo'q", `ai:no:${id}`);
  } else {
    if (canSave) kb.text('✅ Saqlash', `ai:ok:${id}`);
    kb.text("✏️ O'zgartirish", `ai:fix:${id}`).row().text('❌ Bekor', `ai:no:${id}`);
  }
  if (!canSave) ask = "Saqlab bo'lmaydi — ✏️ O'zgartirish bosing yoki aniqroq qilib qayta yozing.";
  const head = pend.heard ? `${pend.icon} «${esc(pend.heard)}»\n\n` : '';
  const sep = p.kind === 'tx' || p.kind === 'edit' ? '\n' : '\n\n';
  return [`${head}${body}${sep}${ask}`, { parse_mode: 'HTML', reply_markup: kb }];
}

// Tasdiqlangan yozuvni saqlash → { text, extra, after? }
async function commitPending(pend) {
  const { p } = pend;
  const undoKb = (tx) => new InlineKeyboard().text('↩️ Bekor qilish', `undo:${tx.id}`);
  if (p.kind === 'tx') {
    const tx = await addTx(await resolveTx(p, { category_id: pend.category_id }));
    return { text: await txText(tx), extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) } };
  }
  if (p.kind === 'debt') {
    if (p.action === 'take' || p.action === 'give') {
      const { debt, tx, existed } = await createDebt({ person: p.person, direction: p.action === 'take' ? 'took' : 'gave', amount: p.amount, currency: p.currency, due_date: p.due, reason: p.reason || '' });
      const verb = debt.direction === 'took' ? `${esc(debt.person)}dan qarz oldingiz` : `${esc(debt.person)}ga qarz berdingiz`;
      return {
        text: `🤝 ${verb}: <b>${fmt(debt.amount)}</b> so'm${debt.reason ? `\n📝 ${esc(cap(debt.reason))}` : ''}${debt.due_date ? `\n⏰ Muddat: ${humanDate(debt.due_date)}` : ''}${existed ? `\n👤 ${esc(debt.person)} — mavjud odamga qo'shildi` : ''}`,
        extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) },
      };
    }
    const dir = p.action === 'repay' ? 'took' : 'gave';
    const d = await findOpenDebt(p.person, dir);
    if (!d) throw new Error(`"${p.person}" bo'yicha ochiq qarz topilmadi`);
    const { debt, tx } = await payDebt({ id: d.id, amount: await toUzs(p.amount, p.currency) });
    const done = debt.remaining <= 0 ? "\n🎉 Qarz to'liq yopildi!" : `\nQoldi: <b>${fmt(debt.remaining)}</b> so'm`;
    return { text: `🤝 ${esc(debt.person)}: ${fmt(tx.amount)} so'm ${dir === 'took' ? 'qaytardingiz' : 'qaytdi'}${done}`, extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) } };
  }
  if (p.kind === 'goal') {
    const m = await addGoalMove({ dir: p.dir, amount: await toUzs(p.amount, p.currency), note: p.note || '' });
    return {
      text: `🎯 ${p.dir === 'out' ? 'Maqsaddan olindi' : "Maqsadga qo'shildi"}: <b>${fmt(m.amount)}</b> so'm\n\n${await goalText()}`,
      extra: { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('↩️ Bekor qilish', `gu:${m.id}`) },
    };
  }
  if (p.kind === 'salary') {
    const { salary, firstForCurrent } = await setSalary(p.ym, await toUzs(p.amount, p.currency), p.note || '');
    const plan = await monthPlan();
    return {
      text: `💼 ${monthName(p.ym)} oyligi saqlandi: <b>${fmt(salary.amount)}</b> so'm\nKunlik limit: <b>${fmt(plan.daily)}</b> so'm`,
      extra: { parse_mode: 'HTML' },
      after: firstForCurrent ? askGoal : null,
    };
  }
  if (p.kind === 'edit') {
    const amount = p.amount ? p.amount : null;
    const tx = await updateTx(p.txId, { amount, currency: amount ? p.currency : undefined, category_id: p.category_id || undefined });
    return { text: `✅ O'zgartirildi: ${tx.cat_icon} ${esc(tx.cat_name)} · <b>${money(tx.amount, tx.currency)}</b>`, extra: { parse_mode: 'HTML' } };
  }
  throw new Error("Noma'lum yozuv");
}

async function aiCatKeyboard(id, pend) {
  const kb = new InlineKeyboard();
  (await listCategories()).filter((c) => c.kind === pend.p.type)
    .forEach((c, i) => { kb.text(`${c.id === pend.category_id ? '• ' : ''}${c.icon} ${c.name}`, `ai:sc:${id}:${c.id}`); if (i % 3 === 2) kb.row(); });
  return kb.row().text(pend.p.type === 'income' ? '↔️ Chiqim qilish' : '↔️ Kirim qilish', `ai:tt:${id}`).text('⬅️ Orqaga', `ai:bk:${id}`);
}

// Xabar yuborish yoki mavjudini tahrirlash
const sender = (ctx, statusId) => (text, extra = {}) => (statusId
  ? ctx.api.editMessageText(ctx.chat.id, statusId, text, extra).catch(() => ctx.reply(text, extra))
  : ctx.reply(text, extra));

// Har qanday yozuv: tasdiq so'rash (saqlamaydi)
async function propose(ctx, p, { heard = null, icon = '', category_id = null, statusId = null, id = null } = {}) {
  const send = sender(ctx, statusId);
  if (p.kind === 'edit' && !p.txId) {
    const last = await lastEntry();
    if (!last) return send("Hali kirim/chiqim yozuvi yo'q.");
    let catId = p.category_id || null;
    if (!catId && p.category) {
      const c = (await matchCategory(p.category, last.type)) || (await matchCategory(p.category));
      if (!c) return send(`"${esc(p.category)}" kategoriyasi topilmadi. Masalan: <code>/edit ovqat</code>`, { parse_mode: 'HTML' });
      catId = c.id;
    }
    if (!p.amount && !catId) return send('Nimani o\'zgartiramiz? Masalan: <code>/edit 30000</code> yoki <code>/edit ovqat</code>', { parse_mode: 'HTML' });
    p = { kind: 'edit', txId: last.id, amount: p.amount || null, currency: p.currency || 'UZS', category_id: catId };
  }
  if (p.kind === 'salary' && !p.ym) p.ym = ymOf();
  if (p.kind === 'debt' && p.person) p.person = (await knownPerson(p.person)) || p.person;
  id = id || crypto.randomBytes(5).toString('hex');
  const pend = { p, heard, icon, category_id, created: Date.now() };
  const msg = await previewMsg(id, pend);
  await cleanPending();
  await savePending(id, pend);
  return send(...msg);
}

// Matnni AI orqali tushunib, tasdiq so'rash. statusId bo'lsa — o'sha xabarni tahrirlaydi
async function aiConfirm(ctx, heard, icon, statusId) {
  const send = sender(ctx, statusId);
  if (!statusId) statusId = (await ctx.reply('🧠 Tushunyapman...')).message_id;
  try {
    const u = await understand(heard);
    const p = toParsed(u);
    if (!p) return sender(ctx, statusId)(`${icon} «${esc(heard)}»\n\nTushunmadim 🤔 Summa va nimaga ekanini ayting. Masalan: <i>yigirma besh ming taksiga</i>`, { parse_mode: 'HTML' });
    return propose(ctx, p, { heard, icon, category_id: u.category_id, statusId });
  } catch (e) {
    return (statusId ? sender(ctx, statusId) : send)('⚠️ ' + e.message);
  }
}

// "O'zgartirish"dan keyingi xabar: summa, ism/sabab yoki butunlay yangi yozuv
function applyFix(p, text) {
  const full = parse(text);
  if (full && ['debt', 'goal', 'salary'].includes(full.kind) && full.kind !== p.kind) return full;
  if (full?.kind === 'debt') return { ...p, ...full, person: full.person || p.person, reason: full.reason || p.reason, due: full.due || p.due };
  const a = parseAmount(text);
  if (p.kind === 'debt') {
    const out = { ...p };
    if (a) { out.amount = a.amount; out.currency = a.currency; }
    const { person, reason } = splitPersonReason(a ? a.rest : text);
    if (person) out.person = person;
    if (reason || person) out.reason = reason || (a ? p.reason : '');
    return out;
  }
  if (!a) return null;
  const note = a.rest.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  return { ...p, amount: a.amount, currency: a.currency, note: note || p.note };
}

async function handleAwait(ctx, aw, text) {
  if (aw.what === 'salary' || aw.what === 'goal') {
    const a = parseAmount(text);
    if (!a) return false;
    await clearAwait();
    const note = a.rest.replace(/[()]/g, ' ').replace(/\b(oylik\w*|maosh\w*|so'm|som)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (aw.what === 'salary') await propose(ctx, { kind: 'salary', ym: aw.ym || ymOf(), amount: a.amount, currency: a.currency, note });
    else await propose(ctx, { kind: 'goal', dir: 'in', amount: a.amount, currency: a.currency, note });
    return true;
  }
  if (aw.what === 'fix') {
    const pend = await getPending(aw.id);
    if (!pend) { await clearAwait(); return false; }
    const np = applyFix(pend.p, text);
    if (!np) { await ctx.reply('Tushunmadim 🤔 To\'g\'ri summani yozing, masalan: <code>250000</code>', { parse_mode: 'HTML' }); return true; }
    await clearAwait();
    if (aw.mid) await ctx.api.editMessageReplyMarkup(ctx.chat.id, aw.mid, { reply_markup: { inline_keyboard: [] } }).catch(() => {});
    await propose(ctx, np, { heard: pend.heard, icon: pend.icon, category_id: np.kind === pend.p.kind ? pend.category_id : null, id: aw.id });
    return true;
  }
  return false;
}

async function handleText(ctx, text) {
  const aw = !text.startsWith('/') ? await getAwait() : null;
  if (aw && await handleAwait(ctx, aw, text)) return;
  const p = parse(text);
  if (!p) {
    if (aiEnabled()) return aiConfirm(ctx, text, '💬', null);
    return ctx.reply('Tushunmadim 🤔 Masalan: <code>25000 ovqat</code>\n/yordam', { parse_mode: 'HTML' });
  }
  if (p.kind === 'error') return ctx.reply(p.error);
  try { return await propose(ctx, p); } catch (e) { return ctx.reply('⚠️ ' + e.message); }
}

// ================= Bot tashabbusidagi savollar (cron) =================
export async function askSalary(ym = ymOf()) {
  const last = await lastSalaryBefore(ym);
  const kb = new InlineKeyboard();
  if (last) kb.text(`✅ ${fmt(last.amount)} (o'tgan oydagidek)`, `sal:last:${ym}`).row();
  kb.text('✏️ Boshqa summa', `sal:other:${ym}`);
  return sendToOwner(`💼 Bugun oylik kuni!\n<b>${monthName(ym)} oyligi qancha tushdi?</b>`, { reply_markup: kb });
}
export async function askGoal() {
  const g = await goalInfo();
  if (!g) return null;
  const kb = new InlineKeyboard();
  for (const a of await goalSuggestions()) kb.text(fmt(a), `gl:in:${a}`);
  kb.row().text('✏️ Boshqa', 'gl:other').text("Bu oy yo'q", 'gl:none');
  return sendToOwner(`🎯 <b>${esc(g.name)}</b> maqsadiga qancha o'tkazdingiz?`, { reply_markup: kb });
}
// Kechki: bugun hech narsa yozilmagan bo'lsa — so'raydi, aks holda kun yakuni
export async function eveningMessage(now = new Date()) {
  if (!await hasEntriesToday(now)) {
    await sendToOwner("🌙 Bugun hech narsa yozmadingiz.\nRostdan ham xarajat bo'lmadimi?", {
      reply_markup: new InlineKeyboard().text("✅ Ha, bo'lmadi", 'ev:none').text('✏️ Yozaman', 'ev:write'),
    });
    return 'asked';
  }
  await sendToOwner(await eveningText());
  return 'summary';
}
// Oy yakuni: o'tgan oy uchun bir marta
export async function monthEnd(ym, leftover) {
  if (await getClosing(ym)) return 'exists';
  await createClosing(ym, leftover);
  if (leftover > 0) {
    await sendToOwner(`📅 <b>${monthName(ym)} tugadi.</b>\nOylikdan <b>${fmt(leftover)} so'm</b> ortib qoldi 👏\nNima qilamiz?`, {
      reply_markup: new InlineKeyboard().text("🎯 Maqsadga o'tkazish", `mc:goal:${ym}`).row().text(`➡️ ${monthName(ymAdd(ym, 1))}ga o'tsin`, `mc:carry:${ym}`),
    });
    return 'asked';
  }
  await sendToOwner(`📅 <b>${monthName(ym)} tugadi.</b>\nOylikdan <b>${fmt(-leftover)} so'm</b> ortiq sarflandi. Bu oy biroz tejaymiz 💪`);
  return 'negative';
}

// ================= Handlerlar =================
if (bot) {
  // Faqat egasi
  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== config.ownerId) {
      if (ctx.chat?.type === 'private') await ctx.reply('⛔ Bu shaxsiy bot.');
      return;
    }
    await next();
  });

  bot.command('start', (ctx) => ctx.reply(HELP, { parse_mode: 'HTML', reply_markup: appKb() }));
  bot.command(['yordam', 'help'], (ctx) => ctx.reply(HELP, { parse_mode: 'HTML' }));
  bot.command('bugun', async (ctx) => ctx.reply(await todayText(), { parse_mode: 'HTML' }));
  bot.command('limit', async (ctx) => ctx.reply(await limitText(), { parse_mode: 'HTML' }));
  bot.command('oy', async (ctx) => ctx.reply(await monthText(), { parse_mode: 'HTML', reply_markup: appKb() }));
  bot.command(['maqsad', 'xazna'], async (ctx) => ctx.reply(await goalText(), { parse_mode: 'HTML' }));
  bot.command('qarzlar', async (ctx) => ctx.reply(await debtsText(), { parse_mode: 'HTML' }));
  bot.command('kurs', async (ctx) => {
    const r = await refreshRate();
    const rd = await getSetting('usd_rate_date');
    return ctx.reply(`💱 CBU: 1$ = <b>${fmt(r)}</b> so'm${rd ? ` (${rd})` : ''}`, { parse_mode: 'HTML' });
  });
  bot.command('edit', (ctx) => handleText(ctx, ctx.message.text));
  bot.command('undo', async (ctx) => {
    const t = await lastTx();
    if (!t) return ctx.reply("Yozuv yo'q.");
    await deleteTx(t.id);
    return ctx.reply(`↩️ Bekor qilindi: ${t.icon} ${esc(t.title)} ${money(t.amount, t.currency)}`, { parse_mode: 'HTML' });
  });
  bot.command('export', async (ctx) => {
    await ctx.reply('⏳ Tayyorlanmoqda...');
    try { await sendExport(); } catch (e) { await ctx.reply('Xato: ' + e.message); }
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) return ctx.reply("Noma'lum buyruq. /yordam");
    return handleText(ctx, text);
  });

  // ---------- Ovozli xabar ----------
  bot.on(['message:voice', 'message:audio'], async (ctx) => {
    if (!aiEnabled()) return ctx.reply('🎙 Ovozli rejim yoqilmagan. Matn bilan yozing: <code>25000 taksi</code>', { parse_mode: 'HTML' });
    const m = ctx.message.voice || ctx.message.audio;
    if ((m.duration || 0) > 120) return ctx.reply('🎙 Ovozli xabar 2 daqiqadan oshmasin.');
    if ((m.file_size || 0) > 20 * 1024 * 1024) return ctx.reply('🎙 Fayl juda katta (20 MB dan oshmasin).');
    const status = await ctx.reply('🎙 Eshityapman...');
    const edit = (t, extra = {}) => ctx.api.editMessageText(ctx.chat.id, status.message_id, t, extra).catch(() => {});
    try {
      const f = await ctx.getFile();
      if (!f.file_path) throw new Error("Faylni yuklab bo'lmadi");
      let res;
      try {
        res = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${f.file_path}`, { signal: AbortSignal.timeout(20000) });
      } catch { throw new Error("Faylni Telegram'dan yuklab bo'lmadi"); }
      if (!res.ok) throw new Error("Faylni Telegram'dan yuklab bo'lmadi");
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = (f.file_path.split('.').pop() || '').toLowerCase();
      const name = ctx.message.voice ? 'voice.ogg' : (m.file_name || `audio.${ext || 'mp3'}`);
      const heard = await transcribe(buf, name);
      if (!heard) return edit('🎙 Hech narsa eshitilmadi. Qayta yuboring.');
      await edit(`🎙 «${heard}»\n\n🧠 Tushunyapman...`);
      return aiConfirm(ctx, heard, '🎙', status.message_id);
    } catch (e) {
      return edit('⚠️ ' + e.message);
    }
  });

  // ---------- Tasdiqlash tugmalari ----------
  bot.callbackQuery(/^ai:(ok|no|cat|bk|tt|fix):([0-9a-f]+)$/, async (ctx) => {
    const [, act, id] = ctx.match;
    const pend = await getPending(id);
    if (!pend) {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => {});
      return ctx.answerCallbackQuery("Muddati o'tdi, qaytadan yuboring");
    }
    try {
      if (act === 'no') {
        await takePending(id);
        const aw = await getAwait();
        if (aw?.id === id) await clearAwait();
        await ctx.editMessageText(`${pend.heard ? `${pend.icon} «${esc(pend.heard)}»\n\n` : ''}❌ Bekor qilindi`, { parse_mode: 'HTML' });
        return ctx.answerCallbackQuery('Bekor qilindi');
      }
      if (act === 'ok') {
        if (!await takePending(id)) return ctx.answerCallbackQuery('Allaqachon bajarilgan');
        let r;
        try { r = await commitPending(pend); } catch (e) {
          await savePending(id, pend); // saqlanmadi — qayta urinish mumkin bo'lsin
          throw e;
        }
        await ctx.editMessageText(r.text, r.extra);
        await ctx.answerCallbackQuery('Saqlandi');
        if (r.after) await r.after();
        return;
      }
      if (act === 'fix') {
        await setAwait({ what: 'fix', id, mid: ctx.callbackQuery.message?.message_id });
        await savePending(id, pend, AWAIT_TTL);
        const hint = pend.p.kind === 'debt' ? "To'g'ri summani yoki ism, sababni yozing (masalan: <code>250000</code> yoki <code>Temur, telefon</code>)"
          : "To'g'ri summani yozing (masalan: <code>3 350 000 jarima bor</code>)";
        const [text] = await previewMsg(id, pend);
        await ctx.editMessageText(`${text.replace(/\n+[^\n]*$/, '')}\n\n✏️ ${hint}`, {
          parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('❌ Bekor', `ai:no:${id}`),
        });
        return ctx.answerCallbackQuery('Yozing');
      }
      if (act === 'cat') {
        await ctx.editMessageReplyMarkup({ reply_markup: await aiCatKeyboard(id, pend) });
        return ctx.answerCallbackQuery();
      }
      if (act === 'tt') {
        pend.p.type = pend.p.type === 'income' ? 'expense' : 'income';
        pend.category_id = null;
        await ctx.editMessageText(...await previewMsg(id, pend));
        await savePending(id, pend);
        await ctx.editMessageReplyMarkup({ reply_markup: await aiCatKeyboard(id, pend) }).catch(() => {});
        return ctx.answerCallbackQuery(pend.p.type === 'income' ? 'Kirim' : 'Chiqim');
      }
      // bk — orqaga
      await ctx.editMessageText(...await previewMsg(id, pend));
      return ctx.answerCallbackQuery();
    } catch (e) {
      return ctx.answerCallbackQuery(e.message.slice(0, 190));
    }
  });

  bot.callbackQuery(/^ai:sc:([0-9a-f]+):(\d+)$/, async (ctx) => {
    const pend = await getPending(ctx.match[1]);
    if (!pend) return ctx.answerCallbackQuery("Muddati o'tdi, qaytadan yuboring");
    const c = await getCategory(Number(ctx.match[2]));
    if (!c) return ctx.answerCallbackQuery('Topilmadi');
    pend.category_id = c.id;
    pend.p.type = c.kind;
    const msg = await previewMsg(ctx.match[1], pend);
    await savePending(ctx.match[1], pend);
    await ctx.editMessageText(...msg).catch(() => {});
    return ctx.answerCallbackQuery(`${c.icon} ${c.name}`);
  });

  bot.callbackQuery(/^undo:(\d+)$/, async (ctx) => {
    try {
      const t = await deleteTx(Number(ctx.match[1]));
      await ctx.editMessageText(`↩️ Bekor qilindi: ${t.icon} ${esc(t.title)} ${money(t.amount, t.currency)}`, { parse_mode: 'HTML' });
      await ctx.answerCallbackQuery('Bekor qilindi');
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });
  bot.callbackQuery(/^gu:(\d+)$/, async (ctx) => {
    try {
      await deleteGoalMove(Number(ctx.match[1]));
      await ctx.editMessageText(`↩️ Bekor qilindi\n\n${await goalText()}`, { parse_mode: 'HTML' });
      await ctx.answerCallbackQuery('Bekor qilindi');
    } catch (e) { await ctx.answerCallbackQuery(e.message.slice(0, 190)); }
  });

  // Eski xabarlardagi kategoriya tugmalari
  bot.callbackQuery(/^cat:(\d+):(\d+)$/, async (ctx) => {
    try {
      const tx = await setTxCategory(Number(ctx.match[1]), Number(ctx.match[2]));
      await ctx.editMessageText(await txText(tx), { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('↩️ Bekor qilish', `undo:${tx.id}`) });
      await ctx.answerCallbackQuery(`${tx.cat_icon} ${tx.cat_name}`);
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });

  // Takroriy to'lov (ertalabki eslatmadan) — tugmaning o'zi tasdiq
  bot.callbackQuery(/^rec:(\d+)$/, async (ctx) => {
    try {
      const tx = await payRecurring(Number(ctx.match[1]));
      await ctx.editMessageText(`✅ To'landi: ${esc(tx.note)} — ${fmt(tx.amount)} so'm`, { parse_mode: 'HTML' });
      await ctx.answerCallbackQuery('Yozildi');
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });

  // Oylik kuni
  bot.callbackQuery(/^sal:last:(\d{4}-\d{2})$/, async (ctx) => {
    const ym = ctx.match[1];
    const last = await lastSalaryBefore(ym);
    if (!last) return ctx.answerCallbackQuery("O'tgan oylik topilmadi");
    await propose(ctx, { kind: 'salary', ym, amount: last.amount, currency: 'UZS', note: '' }, { statusId: ctx.callbackQuery.message?.message_id });
    return ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^sal:other:(\d{4}-\d{2})$/, async (ctx) => {
    await setAwait({ what: 'salary', ym: ctx.match[1] });
    await ctx.editMessageText(`💼 <b>${monthName(ctx.match[1])} oyligi</b> qancha tushdi?\nSummani yozing, masalan: <code>3 350 000 jarima bor</code>`, { parse_mode: 'HTML' });
    return ctx.answerCallbackQuery();
  });

  // Maqsadga o'tkazish
  bot.callbackQuery(/^gl:in:(\d+)$/, async (ctx) => {
    await propose(ctx, { kind: 'goal', dir: 'in', amount: Number(ctx.match[1]), currency: 'UZS', note: '' }, { statusId: ctx.callbackQuery.message?.message_id });
    return ctx.answerCallbackQuery();
  });
  bot.callbackQuery('gl:other', async (ctx) => {
    await setAwait({ what: 'goal' });
    await ctx.editMessageText("🎯 Maqsadga qancha o'tkazdingiz? Summani yozing, masalan: <code>600000</code>", { parse_mode: 'HTML' });
    return ctx.answerCallbackQuery();
  });
  bot.callbackQuery('gl:none', async (ctx) => {
    await ctx.editMessageText("👌 Bu oy maqsadga o'tkazilmadi.");
    return ctx.answerCallbackQuery();
  });

  // Kechki savol
  bot.callbackQuery('ev:none', async (ctx) => {
    await ctx.editMessageText("👍 Zo'r! Bugun xarajatsiz kun bo'ldi.");
    return ctx.answerCallbackQuery();
  });
  bot.callbackQuery('ev:write', async (ctx) => {
    await ctx.editMessageText("✏️ Yozing, masalan: <code>25k taksi</code> — yoki 🎙 ovozli xabar yuboring.", { parse_mode: 'HTML' });
    return ctx.answerCallbackQuery();
  });

  // Oy yakuni
  bot.callbackQuery(/^mc:(goal|carry):(\d{4}-\d{2})$/, async (ctx) => {
    const [, action, ym] = ctx.match;
    try {
      const c = await setClosingAction(ym, action);
      const g = action === 'goal' ? await goalInfo() : null;
      await ctx.editMessageText(action === 'goal'
        ? `🎯 ${monthName(ym)} qoldig'i <b>${fmt(c.leftover)} so'm</b> «${esc(g?.name || 'Maqsad')}» maqsadiga o'tkazildi ✓`
        : `➡️ <b>${fmt(c.leftover)} so'm</b> ${monthName(ymAdd(ym, 1))} oyiga o'tdi ✓ — kunlik limitga qo'shiladi`, { parse_mode: 'HTML' });
      return ctx.answerCallbackQuery('Bajarildi');
    } catch (e) {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => {});
      return ctx.answerCallbackQuery(e.message.slice(0, 190));
    }
  });

  // Eski versiyadagi tugmalar (xazna %, oylik "ha")
  bot.on('callback_query:data', (ctx) => ctx.answerCallbackQuery('Bu tugma eskirgan. Qaytadan yozing.'));

  bot.catch((err) => console.error('Bot xatosi:', err.error?.message || err.message));
}

export async function setupBot() {
  if (!bot) return;
  await bot.api.setMyCommands(COMMANDS);
  if (config.webappUrl?.startsWith('https://')) {
    await bot.api.setChatMenuButton({ chat_id: config.ownerId, menu_button: { type: 'web_app', text: 'Hisobchi', web_app: { url: config.webappUrl } } });
  }
}

export { todayText, usdRate };
