import crypto from 'node:crypto';
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import { config } from './config.js';
import { parse } from './parse.js';
import { db, getSetting } from './db.js';
import { refreshRate, usdRate } from './rate.js';
import { exportXlsx } from './export.js';
import { aiEnabled, transcribe, understand, toParsed } from './ai.js';
import { COMMANDS } from './commands.js';
import {
  resolveTx, addTx, deleteTx, lastTx, getTx, setTxCategory, listCategories, getCategory, budgetAlert,
  monthPlan, xaznaInfo, xaznaMove, listDebts, createDebt, payDebt, findOpenDebt,
  report, tips, payRecurring, walletBalances, defaultWallet,
} from './finance.js';
import { fmt, money, esc, humanDate, dayStr } from './util.js';

export const bot = config.botToken ? new Bot(config.botToken) : null;

const HELP = `📒 <b>Hisobchi</b> — shunchaki yozing:

<code>-25000 ovqat</code> — chiqim
<code>25k taksi</code> — chiqim (belgisiz ham bo'ladi)
<code>+300$ oylik</code> — kirim
<code>+1.2mln freelance landing</code>

<code>qarz oldim Aziz 500000 15.12</code>
<code>qarz berdim Sardor 300k 20-dek</code>
<code>qaytardim Aziz 200000</code> — qarzimni qaytardim
<code>qaytdi Sardor 100000</code> — qarz qaytib keldi

<code>xazna 200000</code> — xaznaga qo'shish
<code>xaznadan 100000</code> — xaznadan olish

🎙 Ovozli xabar ham yuborishingiz mumkin: <i>"tushlikka o'ttiz ming ketdi"</i>

/bugun — bugungi holat
/oy — oylik hisobot
/limit — qancha ishlatsam bo'ladi
/xazna — xazna holati
/qarzlar — qarzlar ro'yxati
/kurs — dollar kursi
/undo — oxirgi yozuvni bekor qilish
/export — Excel fayl`;

export async function sendToOwner(text, extra = {}) {
  if (!bot) return;
  try { await bot.api.sendMessage(config.ownerId, text, { parse_mode: 'HTML', ...extra }); }
  catch (e) { console.warn('Xabar yuborilmadi:', e.message); }
}
export async function sendExport() {
  if (!bot) throw new Error('Bot ishlamayapti');
  const buf = await exportXlsx();
  await bot.api.sendDocument(config.ownerId, new InputFile(buf, `hisobchi-${dayStr()}.xlsx`), { caption: '📊 Hisobchi eksport' });
}

const appKb = () => (config.webappUrl?.startsWith('https://') ? new InlineKeyboard().webApp('📱 Ilovani ochish', config.webappUrl) : undefined);

async function catKeyboard(tx) {
  const kb = new InlineKeyboard();
  (await listCategories()).filter((c) => c.kind === tx.type && c.id !== tx.category_id).slice(0, 6)
    .forEach((c, i) => { kb.text(`${c.icon} ${c.name}`, `cat:${tx.id}:${c.id}`); if (i % 3 === 2) kb.row(); });
  return kb.row().text('↩️ Bekor qilish', `undo:${tx.id}`);
}

async function txText(tx) {
  const p = await monthPlan();
  const sign = tx.type === 'income' ? '+' : '−';
  let s = `✅ <b>${sign}${money(tx.amount, tx.currency)}</b> · ${tx.cat_icon} ${esc(tx.cat_name)}\n${tx.wallet_icon} ${esc(tx.wallet_name)}${tx.note ? ' · ' + esc(tx.note) : ''}`;
  if (tx.type === 'expense' && !tx.recurring_id) {
    s += p.todayLeft >= 0
      ? `\n\nBugun yana ishlatish mumkin: <b>${fmt(p.todayLeft)}</b> so'm`
      : `\n\n⚠️ Bugun limitdan <b>${fmt(-p.todayLeft)}</b> so'm oshding`;
  }
  return s;
}

async function todayText() {
  const p = await monthPlan();
  const lines = [
    `📅 <b>Bugun</b>`,
    `Sarflandi: <b>${fmt(p.spentToday)}</b> so'm`,
    `Kunlik limit: <b>${fmt(p.dailyLimit)}</b> so'm`,
    p.todayLeft >= 0 ? `Qoldi: <b>${fmt(p.todayLeft)}</b> so'm ✅` : `Oshib ketdi: <b>${fmt(-p.todayLeft)}</b> so'm ⚠️`,
    `Oy oxirigacha erkin: <b>${fmt(p.monthLeft)}</b> so'm · ${p.daysLeft} kun`,
  ];
  if (p.streak) lines.push(`🔥 Seriya: ${p.streak} kun`);
  if (!p.incomeBase) lines.push(`\nℹ️ Limit hisoblanishi uchun ilovada Sozlamalar → oylik summani kiriting.`);
  return lines.join('\n');
}

async function limitText() {
  const p = await monthPlan();
  return [
    `🧮 <b>Qancha ishlatsam bo'ladi?</b>`,
    ``,
    `Kirim: <b>${fmt(p.incomeBase)}</b>`,
    `− Xaznaga (${p.xaznaPct}%): ${fmt(p.xaznaPlan)}`,
    `− Majburiy to'lovlar: ${fmt(p.mandatory)}`,
    `− Qarz qaytarish: ${fmt(p.debtPlan)}`,
    `= Oylik erkin pul: <b>${fmt(p.free)}</b>`,
    ``,
    `Sarflandi: ${fmt(p.spentMonth)} · qoldi ${fmt(p.monthLeft)}`,
    `÷ ${p.daysLeft} kun = <b>${fmt(p.dailyLimit)}</b> so'm/kun`,
  ].join('\n');
}

async function xaznaText() {
  const [x, p] = await Promise.all([xaznaInfo(), monthPlan()]);
  let s = `🏦 <b>Xazna: ${fmt(x.balance)} so'm</b>\nBu oy: ${x.monthIn >= 0 ? '+' : ''}${fmt(x.monthIn)} / reja ${fmt(p.xaznaPlan)} (${x.percent}%)`;
  if (x.goal_amount) s += `\n🎯 ${esc(x.goal_name || 'Maqsad')}: ${x.goal_pct}% · ${fmt(x.balance)} / ${fmt(x.goal_amount)}`;
  return s;
}

async function debtsText() {
  const open = (await listDebts()).filter((d) => !d.closed);
  if (!open.length) return '🤝 Ochiq qarzlar yo\'q 🎉';
  const took = open.filter((d) => d.direction === 'took'), gave = open.filter((d) => d.direction === 'gave');
  const line = (d) => {
    let due = '';
    if (d.days != null) due = d.days < 0 ? ` · ⏰ ${-d.days} kun o'tdi` : d.days === 0 ? ' · ⏰ bugun' : ` · ${humanDate(d.due_date)}`;
    return `• ${esc(d.person)}: <b>${fmt(d.remaining)}</b>${d.paid ? ` (${fmt(d.amount)} dan)` : ''}${due}`;
  };
  let s = '';
  if (took.length) s += `↙️ <b>Men qarzdorman: ${fmt(took.reduce((a, d) => a + d.remaining, 0))}</b>\n${took.map(line).join('\n')}\n\n`;
  if (gave.length) s += `↗️ <b>Menga qarzdor: ${fmt(gave.reduce((a, d) => a + d.remaining, 0))}</b>\n${gave.map(line).join('\n')}`;
  return s.trim();
}

async function monthText() {
  const r = await report('month');
  const top = r.byCat.slice(0, 6).map((c) => `${c.icon || '🏷'} ${esc(c.name || 'Boshqa')}: ${fmt(c.total)} (${c.pct}%)`).join('\n');
  const ch = r.expenseChange == null ? '' : r.expenseChange <= 0 ? ` · ▼ ${-r.expenseChange}%` : ` · ▲ ${r.expenseChange}%`;
  return `📊 <b>Bu oy</b>\nKirim: <b>${fmt(r.income)}</b>\nChiqim: <b>${fmt(r.expense)}</b>${ch}\nFarq: ${r.net >= 0 ? '+' : ''}${fmt(r.net)}\n\n${top || 'Hali chiqim yo\'q'}`;
}

export async function eveningText() {
  const t = await tips();
  return `🌙 <b>Kun yakuni</b>\n\n${(await todayText()).split('\n').slice(1).join('\n')}${t.length ? '\n\n✨ ' + t[0] : ''}`;
}

// Tushunilgan yozuvni saqlash (matnli xabar va AI tasdiqlash uchun umumiy)
async function commitParsed(p, { category_id = null } = {}) {
  const undoKb = (tx) => new InlineKeyboard().text('↩️ Bekor qilish', `undo:${tx.id}`);
  if (p.kind === 'xazna') {
    const tx = await xaznaMove({ dir: p.dir, amount: p.amount, currency: p.currency, note: p.note });
    return {
      text: `🏦 ${p.dir === 'in' ? 'Xaznaga qo\'shildi' : 'Xaznadan olindi'}: <b>${money(tx.amount, tx.currency)}</b>\n\n${await xaznaText()}`,
      extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) },
    };
  }

  if (p.kind === 'debt') {
    if (!p.amount) return { text: 'Summani yozing. Masalan: <code>qarz oldim Aziz 500000</code>', extra: { parse_mode: 'HTML' } };
    if (!p.person) return { text: 'Kimligini yozing. Masalan: <code>qarz oldim Aziz 500000</code>', extra: { parse_mode: 'HTML' } };
    if (p.action === 'take' || p.action === 'give') {
      const { debt, tx } = await createDebt({ person: p.person, direction: p.action === 'take' ? 'took' : 'gave', amount: p.amount, currency: p.currency, due_date: p.due });
      const verb = debt.direction === 'took' ? `${esc(debt.person)}dan qarz oldingiz` : `${esc(debt.person)}ga qarz berdingiz`;
      return {
        text: `🤝 ${verb}: <b>${fmt(debt.amount)}</b> so'm${debt.due_date ? `\n⏰ Muddat: ${humanDate(debt.due_date)}` : ''}`,
        extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) },
      };
    }
    const dir = p.action === 'repay' ? 'took' : 'gave';
    const d = await findOpenDebt(p.person, dir);
    if (!d) return { text: `"${esc(p.person)}" bo'yicha ochiq qarz topilmadi. /qarzlar`, extra: { parse_mode: 'HTML' } };
    const amt = p.currency === 'USD' ? Math.round(p.amount * await usdRate()) : p.amount;
    const { debt, tx } = await payDebt({ id: d.id, amount: amt });
    const done = debt.closed ? '\n🎉 Qarz to\'liq yopildi!' : `\nQoldi: <b>${fmt(debt.remaining)}</b> so'm`;
    return {
      text: `🤝 ${esc(debt.person)}: ${fmt(tx.amount)} so'm ${dir === 'took' ? 'qaytardingiz' : 'qaytdi'}${done}`,
      extra: { parse_mode: 'HTML', reply_markup: undoKb(tx) },
    };
  }

  const tx = await addTx(await resolveTx(p, { category_id }));
  let msg = await txText(tx);
  const kb = await catKeyboard(tx);
  if (tx.type === 'expense') { const a = await budgetAlert(tx.category_id); if (a) msg += `\n\n${a}`; }
  if (tx.type === 'income') {
    const pct = Number(await getSetting('xazna_percent')) || 0;
    const part = Math.round((tx.amount_uzs * pct) / 100);
    if (part > 0) { kb.row().text(`🏦 Xaznaga ${pct}% (${fmt(part)})`, `xz:${part}`); }
  }
  return { text: msg, extra: { parse_mode: 'HTML', reply_markup: kb } };
}

// ---------- AI: kutilayotgan natijalar (DB'dagi pending jadvali, 10 daqiqa) ----------
const PENDING_TTL = 10 * 60 * 1000;
async function getPending(id) {
  const r = await db.get('SELECT data FROM pending WHERE id=? AND expires_at>?', id, Date.now());
  return r ? JSON.parse(r.data) : null;
}
async function savePending(id, pend) {
  await db.run('INSERT INTO pending(id, data, expires_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
    id, JSON.stringify(pend), pend.created + PENDING_TTL);
}
// Atomar "egallash": faqat bitta so'rov o'chira oladi (ikki marta bosilsa ikki marta saqlanmaydi)
const takePending = async (id) => (await db.run('DELETE FROM pending WHERE id=? AND expires_at>?', id, Date.now())).changes > 0;
const cleanPending = () => db.run('DELETE FROM pending WHERE expires_at<=?', Date.now()).catch(() => {});

const previewWallet = async (currency) =>
  (currency === 'USD' && await db.get("SELECT * FROM wallets WHERE currency='USD' AND archived=0 ORDER BY id LIMIT 1")) || defaultWallet();

// [matn, extra] — tasdiqlash xabari
async function previewMsg(id, pend) {
  const { p } = pend;
  let line, canSave = true, canCat = false;
  if (p.kind === 'tx') {
    const r = await resolveTx(p, { category_id: pend.category_id });
    pend.category_id = r.category_id;
    const [c, w] = await Promise.all([getCategory(r.category_id), previewWallet(p.currency)]);
    line = `→ <b>${r.type === 'income' ? '+' : '−'}${money(p.amount, p.currency)}</b> · ${c.icon} ${esc(c.name)} · ${w ? `${w.icon} ${esc(w.name)}` : ''}`;
    if (p.note) line += `\n📝 ${esc(p.note)}`;
    canCat = true;
  } else if (p.kind === 'xazna') {
    line = `→ 🏦 ${p.dir === 'out' ? 'Xaznadan olish' : 'Xaznaga qo\'shish'}: <b>${money(p.amount, p.currency)}</b>`;
  } else {
    const who = p.person ? esc(p.person) : '❓ (ism aytilmadi)';
    const label = { take: `${who}dan qarz oldim`, give: `${who}ga qarz berdim`, repay: `${who}ga qarzimni qaytardim`, return: `${who} qarzini qaytardi` }[p.action];
    line = `→ 🤝 ${label}: <b>${money(p.amount, p.currency)}</b>${p.due ? ` · ⏰ ${humanDate(p.due)}` : ''}`;
    if (!p.person) canSave = false;
    if (p.person && (p.action === 'repay' || p.action === 'return')) {
      const d = await findOpenDebt(p.person, p.action === 'repay' ? 'took' : 'gave');
      if (d) line += `\nOchiq qarz: ${esc(d.person)} · qoldiq ${fmt(d.remaining)} so'm`;
      else { line += `\n⚠️ "${esc(p.person)}" bo'yicha ochiq qarz topilmadi`; canSave = false; }
    }
  }
  const kb = new InlineKeyboard();
  if (canSave) kb.text('✅ Saqlash', `ai:ok:${id}`);
  if (canCat) kb.text('🔄 Kategoriya', `ai:cat:${id}`);
  kb.text('❌ Bekor', `ai:no:${id}`);
  return [`${pend.icon} «${esc(pend.heard)}»\n${line}\n\n${canSave ? "To'g'rimi?" : "Saqlab bo'lmaydi — aniqroq qilib qayta yuboring."}`, { parse_mode: 'HTML', reply_markup: kb }];
}

async function aiCatKeyboard(id, pend) {
  const kb = new InlineKeyboard();
  (await listCategories()).filter((c) => c.kind === pend.p.type)
    .forEach((c, i) => { kb.text(`${c.id === pend.category_id ? '• ' : ''}${c.icon} ${c.name}`, `ai:sc:${id}:${c.id}`); if (i % 3 === 2) kb.row(); });
  return kb.row().text(pend.p.type === 'income' ? '↔️ Chiqim qilish' : '↔️ Kirim qilish', `ai:tt:${id}`).text('⬅️ Orqaga', `ai:bk:${id}`);
}

// Matnni AI orqali tushunib, tasdiq so'rash. statusId bo'lsa — o'sha xabarni tahrirlaydi
async function aiConfirm(ctx, heard, icon, statusId) {
  const send = (text, extra = {}) => (statusId
    ? ctx.api.editMessageText(ctx.chat.id, statusId, text, extra).catch(() => ctx.reply(text, extra))
    : ctx.reply(text, extra));
  if (!statusId) {
    const s = await ctx.reply('🧠 Tushunyapman...');
    statusId = s.message_id;
  }
  try {
    const u = await understand(heard);
    const p = toParsed(u);
    if (!p) return send(`${icon} «${esc(heard)}»\n\nTushunmadim 🤔 Summa va nimaga ekanini ayting. Masalan: <i>yigirma besh ming taksiga</i>`, { parse_mode: 'HTML' });
    const id = crypto.randomBytes(5).toString('hex');
    const pend = { p, heard, icon, category_id: u.category_id, created: Date.now() };
    const msg = await previewMsg(id, pend);
    await cleanPending();
    await savePending(id, pend);
    return send(...msg);
  } catch (e) {
    return send('⚠️ ' + e.message);
  }
}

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
  bot.command('xazna', async (ctx) => ctx.reply(await xaznaText(), { parse_mode: 'HTML' }));
  bot.command('qarzlar', async (ctx) => ctx.reply(await debtsText(), { parse_mode: 'HTML' }));
  bot.command('kurs', async (ctx) => {
    const r = await refreshRate();
    const rd = await getSetting('usd_rate_date');
    ctx.reply(`💱 CBU: 1$ = <b>${fmt(r)}</b> so'm${rd ? ` (${rd})` : ''}`, { parse_mode: 'HTML' });
  });
  bot.command('hamyon', async (ctx) => ctx.reply((await walletBalances()).map((w) => `${w.icon} ${esc(w.name)}: <b>${money(w.balance, w.currency)}</b>`).join('\n'), { parse_mode: 'HTML' }));
  bot.command('undo', async (ctx) => {
    const t = await lastTx();
    if (!t) return ctx.reply('Yozuv yo\'q.');
    await deleteTx(t.id);
    ctx.reply(`↩️ Bekor qilindi: ${t.icon} ${esc(t.title)} ${money(t.amount, t.currency)}`, { parse_mode: 'HTML' });
  });
  bot.command('export', async (ctx) => {
    await ctx.reply('⏳ Tayyorlanmoqda...');
    try { await sendExport(); } catch (e) { ctx.reply('Xato: ' + e.message); }
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) return ctx.reply('Noma\'lum buyruq. /yordam');
    const p = parse(text);
    if (!p) {
      if (aiEnabled()) return aiConfirm(ctx, text, '💬', null);
      return ctx.reply('Tushunmadim 🤔 Masalan: <code>-25000 ovqat</code>\n/yordam', { parse_mode: 'HTML' });
    }
    if (p.kind === 'error') return ctx.reply(p.error);

    try {
      const r = await commitParsed(p);
      return ctx.reply(r.text, r.extra);
    } catch (e) {
      return ctx.reply('⚠️ ' + e.message);
    }
  });

  // ---------- Ovozli xabar ----------
  bot.on(['message:voice', 'message:audio'], async (ctx) => {
    if (!aiEnabled()) return ctx.reply('🎙 Ovozli rejim yoqilmagan. Matn bilan yozing: <code>-25000 taksi</code>', { parse_mode: 'HTML' });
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

  // ---------- AI natijasini tasdiqlash ----------
  bot.callbackQuery(/^ai:(ok|no|cat|bk|tt):([0-9a-f]+)$/, async (ctx) => {
    const [, act, id] = ctx.match;
    const pend = await getPending(id);
    if (!pend) {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => {});
      return ctx.answerCallbackQuery("Muddati o'tdi, qaytadan yuboring");
    }
    try {
      if (act === 'no') {
        await takePending(id);
        await ctx.editMessageText(`${pend.icon} «${esc(pend.heard)}»\n\n❌ Bekor qilindi`, { parse_mode: 'HTML' });
        return ctx.answerCallbackQuery('Bekor qilindi');
      }
      if (act === 'ok') {
        if (!await takePending(id)) return ctx.answerCallbackQuery('Allaqachon bajarilgan');
        const r = await commitParsed(pend.p, { category_id: pend.category_id });
        await ctx.editMessageText(r.text, r.extra);
        return ctx.answerCallbackQuery('Saqlandi');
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

  bot.callbackQuery(/^cat:(\d+):(\d+)$/, async (ctx) => {
    try {
      const tx = await setTxCategory(Number(ctx.match[1]), Number(ctx.match[2]));
      await ctx.editMessageText(await txText(tx), { parse_mode: 'HTML', reply_markup: await catKeyboard(tx) });
      await ctx.answerCallbackQuery(`${tx.cat_icon} ${tx.cat_name}`);
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });

  bot.callbackQuery(/^xz:(\d+)$/, async (ctx) => {
    try {
      const tx = await xaznaMove({ dir: 'in', amount: Number(ctx.match[1]) });
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
      await ctx.reply(`🏦 Xaznaga o'tkazildi: <b>${fmt(tx.amount)}</b>\n\n${await xaznaText()}`, { parse_mode: 'HTML' });
      await ctx.answerCallbackQuery('Xaznaga qo\'shildi');
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });

  bot.callbackQuery(/^rec:(\d+)$/, async (ctx) => {
    try {
      const tx = await payRecurring(Number(ctx.match[1]));
      await ctx.editMessageText(`✅ To'landi: ${esc(tx.note)} — ${fmt(tx.amount)} so'm`, { parse_mode: 'HTML' });
      await ctx.answerCallbackQuery('Yozildi');
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });

  bot.callbackQuery('sal:yes', async (ctx) => {
    try {
      const amount = Number(await getSetting('expected_income')) || 0;
      if (!amount) return ctx.answerCallbackQuery('Sozlamalarda oylik summasi yo\'q');
      const cat = await db.get("SELECT * FROM categories WHERE kind='income' AND name='Oylik'");
      const tx = await addTx({ type: 'income', amount, category_id: cat?.id, note: 'Oylik' });
      const pct = Number(await getSetting('xazna_percent')) || 0;
      const part = Math.round((amount * pct) / 100);
      const kb = new InlineKeyboard();
      if (part > 0) kb.text(`🏦 Xaznaga ${pct}% (${fmt(part)})`, `xz:${part}`);
      await ctx.editMessageText(`💼 Oylik yozildi: <b>+${fmt(tx.amount)}</b> so'm`, { parse_mode: 'HTML', reply_markup: kb });
      await ctx.answerCallbackQuery('Yozildi');
    } catch (e) { await ctx.answerCallbackQuery(e.message); }
  });
  bot.callbackQuery('sal:other', async (ctx) => {
    await ctx.editMessageText('Summani yozing, masalan: <code>+3500000 oylik</code>', { parse_mode: 'HTML' });
    await ctx.answerCallbackQuery();
  });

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
