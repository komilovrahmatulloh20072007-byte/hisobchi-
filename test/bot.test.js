// Bot oqimlari: soxta Telegram update'lari, BOT_DRY_RUN=1 (hech narsa yuborilmaydi), vaqtinchalik baza
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, F, reset } from './helpers.js';
import { ymOf, ymAdd, monthName } from '../src/util.js';

const { config } = await import('../src/config.js');
const B = await import('../src/bot.js');
const { createServer } = await import('../src/api.js');
const { bot, dryLog } = B;
const OWNER = config.ownerId;

let uid = Math.floor(Date.now() / 1000);
const from = { id: OWNER, is_bot: false, first_name: 'Test' };
const chat = { id: OWNER, type: 'private' };
const msgU = (text) => {
  const cmd = text.match(/^\/\w+/);
  return { update_id: ++uid, message: { message_id: uid, date: Math.floor(Date.now() / 1000), chat, from, text, ...(cmd ? { entities: [{ type: 'bot_command', offset: 0, length: cmd[0].length }] } : {}) } };
};
const cbU = (data) => ({ update_id: ++uid, callback_query: { id: String(uid), from, chat_instance: 'x', data, message: { message_id: 777, date: 1, chat, text: 'x' } } });

async function run(u) { dryLog.length = 0; await bot.handleUpdate(u); return [...dryLog]; }
const say = (text) => run(msgU(text));
const press = (data) => run(cbU(data));
const out = (log) => log.filter((c) => ['sendMessage', 'editMessageText'].includes(c.method)).at(-1)?.payload || {};
const btns = (p) => (p.reply_markup?.inline_keyboard || []).flat();
const btn = (p, label) => btns(p).find((b) => b.text.includes(label))?.callback_data;
const answer = (log) => log.find((c) => c.method === 'answerCallbackQuery')?.payload.text;

before(() => assert.ok(bot, 'BOT_TOKEN kerak (.env)'));
beforeEach(reset);

test('matn → tasdiq → saqlash; ikki marta bosilsa bir marta saqlanadi', async () => {
  const p = out(await say('25k taksi'));
  assert.match(p.text, /−25 000 so'm<\/b> · .* · taksi\nTo'g'rimi\?/);
  assert.deepEqual(btns(p).map((b) => b.text), ['✅ Saqlash', '🔄 Kategoriya', '❌ Bekor']);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0, 'tasdiqsiz saqlanmaydi');
  const ok = btn(p, 'Saqlash');
  const r = out(await press(ok));
  assert.match(r.text, /✅ <b>−25 000 so'm/);
  const again = await press(ok);
  assert.match(answer(again), /Muddati o'tdi|Allaqachon/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 1);
});

test("kategoriya almashtirish va bekor qilish", async () => {
  const p = out(await say('40000 nimadir'));
  const kb = (await press(btn(p, 'Kategoriya'))).find((c) => c.method === 'editMessageReplyMarkup').payload;
  const pick = btns(kb).find((b) => b.text.includes('Ovqat')).callback_data;
  const p2 = out(await press(pick));
  assert.match(p2.text, /Ovqat/);
  const no = out(await press(btn(p2, 'Bekor')));
  assert.match(no.text, /Bekor qilindi/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
});

test("qarz: mavjud odam belgisi, O'zgartirish → yangi summa → saqlash", async () => {
  await F.createDebt({ person: 'Temur', direction: 'took', amount: 100000 });
  const p = out(await say("qarz oldim temur 200000, yo'l kira"));
  assert.match(p.text, /🤝 <b>Qarz oldim · 200 000 so'm<\/b>\n👤 Temur <i>\(mavjud — shu odamga qo'shiladi\)<\/i>\n📝 Yo'l kira/);
  assert.deepEqual(btns(p).map((b) => b.text), ['✅ Saqlash', "✏️ O'zgartirish", '❌ Bekor']);
  const f = out(await press(btn(p, "O'zgartirish")));
  assert.match(f.text, /✏️ To'g'ri summani/);
  const p2 = out(await say('250000'));
  assert.match(p2.text, /250 000/);
  await press(btn(p2, 'Saqlash'));
  const ds = await F.listDebts();
  assert.equal(ds.length, 2);
  const nd = ds.find((x) => x.amount === 250000);
  assert.equal(nd.person, 'Temur');
  assert.equal(nd.reason, "yo'l kira");
});

test('qarz qaytarish: ochiq qarz topilmasa saqlash tugmasi yo\'q', async () => {
  const p = out(await say('qaytardim Nodir 50000'));
  assert.match(p.text, /ochiq qarz topilmadi/);
  assert.equal(btn(p, 'Saqlash'), undefined);
});

test('/edit 30000 va "oxirgisini ovqat qil"', async () => {
  const yol = (await F.listCategories()).find((c) => c.name === "Yo'l") || (await F.fallbackCategory('expense'));
  await F.addTx({ type: 'expense', amount: 25000, category_id: yol.id, note: 'taksi' });
  const p = out(await say('/edit 30000'));
  assert.match(p.text, /✏️ Oxirgi yozuv: .* <s>25 000<\/s> → <b>30 000<\/b>/);
  assert.deepEqual(btns(p).map((b) => b.text), ['✅ Ha', "❌ Yo'q"]);
  await press(btn(p, 'Ha'));
  assert.equal((await F.lastEntry()).amount, 30000);
  const p2 = out(await say('oxirgisini ovqat qil'));
  assert.match(p2.text, /→ <b>🍔 Ovqat<\/b>|→ <b>.*Ovqat<\/b>/);
  await press(btn(p2, 'Ha'));
  assert.equal((await F.lastEntry()).cat_name, 'Ovqat');
});

test('maqsad 200000 → tasdiq → saqlash; maqsaddan ortiqcha olib bo\'lmaydi', async () => {
  await F.saveGoal({ name: 'PC kompyuter', target: 12000000 });
  const p = out(await say('maqsad 200000'));
  assert.match(p.text, /Maqsadga qo'shish · 200 000/);
  await press(btn(p, 'Saqlash'));
  assert.equal((await F.goalInfo()).balance, 200000);
  const p2 = out(await say('maqsaddan 500000'));
  assert.match(p2.text, /buncha pul yo'q/);
  assert.equal(btn(p2, 'Saqlash'), undefined);
});

test("oylik kuni: so'rov → boshqa summa → tasdiq → maqsad savoli → o'tkazma", async () => {
  const ym = ymOf();
  await F.setSalary(ymAdd(ym, -1), 3500000, '');
  await F.saveGoal({ name: 'PC kompyuter', target: 12000000 });
  dryLog.length = 0;
  await B.askSalary(ym);
  const q = out(dryLog);
  assert.match(q.text, new RegExp(`💼 Bugun oylik kuni!\\n<b>${monthName(ym)} oyligi qancha tushdi\\?</b>`));
  assert.ok(btn(q, "3 500 000 (o'tgan oydagidek)"));
  await press(btn(q, 'Boshqa summa'));
  const p = out(await say('3 350 000 (jarima bor)'));
  assert.match(p.text, new RegExp(`${monthName(ym)} oyligi: <b>3 350 000 so'm</b> \\(jarima bor\\)`));
  const log = await press(btn(p, 'Saqlash'));
  assert.equal((await F.getSalary(ym)).amount, 3350000);
  const g = log.filter((c) => c.method === 'sendMessage').at(-1).payload;
  assert.match(g.text, /🎯 <b>PC kompyuter<\/b> maqsadiga qancha o'tkazdingiz\?/);
  assert.deepEqual(btns(g).map((b) => b.text), ['500 000', '700 000', '1 000 000', '✏️ Boshqa', "Bu oy yo'q"]);
  const gp = out(await press(btn(g, '700 000')));
  await press(btn(gp, 'Saqlash'));
  assert.equal((await F.goalInfo()).monthIn, 700000);
});

test("oylik kuni: o'tgan oydagidek tugmasi", async () => {
  const ym = ymOf();
  await F.setSalary(ymAdd(ym, -1), 3500000, '');
  dryLog.length = 0;
  await B.askSalary(ym);
  const p = out(await press(btn(out(dryLog), "o'tgan oydagidek")));
  assert.match(p.text, /3 500 000/);
  await press(btn(p, 'Saqlash'));
  assert.equal((await F.getSalary(ym)).amount, 3500000);
});

test("kechki: yozuv yo'q bo'lsa so'raydi, bor bo'lsa kun yakuni", async () => {
  dryLog.length = 0;
  assert.equal(await B.eveningMessage(), 'asked');
  const q = out(dryLog);
  assert.match(q.text, /Bugun hech narsa yozmadingiz\.\nRostdan ham xarajat bo'lmadimi\?/);
  assert.deepEqual(btns(q).map((b) => b.text), ["✅ Ha, bo'lmadi", '✏️ Yozaman']);
  assert.match(out(await press('ev:none')).text, /xarajatsiz/);
  await F.addTx({ type: 'expense', amount: 10000, category_id: (await F.fallbackCategory('expense')).id });
  dryLog.length = 0;
  assert.equal(await B.eveningMessage(), 'summary');
  assert.match(out(dryLog).text, /Kun yakuni/);
});

test('oy yakuni: musbat qoldiq → tugmalar → keyingi oyga; ikkinchi marta bosilmaydi', async () => {
  dryLog.length = 0;
  assert.equal(await B.monthEnd('2026-11', 340000), 'asked');
  const q = out(dryLog);
  assert.match(q.text, /📅 <b>Noyabr tugadi\.<\/b>\nOylikdan <b>340 000 so'm<\/b> ortib qoldi 👏\nNima qilamiz\?/);
  assert.deepEqual(btns(q).map((b) => b.text), ["🎯 Maqsadga o'tkazish", "➡️ Dekabrga o'tsin"]);
  assert.equal(await B.monthEnd('2026-11', 340000), 'exists');
  assert.match(out(await press('mc:carry:2026-11')).text, /Dekabr oyiga o'tdi/);
  assert.match(answer(await press('mc:goal:2026-11')), /Allaqachon/);
  assert.equal((await F.getClosing('2026-11')).action, 'carry');
  dryLog.length = 0;
  assert.equal(await B.monthEnd('2026-10', -120000), 'negative');
  assert.match(out(dryLog).text, /120 000 so'm<\/b> ortiq sarflandi/);
});

test('buyruqlar: /limit, /maqsad, /xazna, /hamyon olib tashlangan, eski tugma', async () => {
  assert.match(out(await say('/limit')).text, /Limit hisobi[\s\S]*Erkin pul/);
  assert.match(out(await say('/maqsad')).text, /Maqsad hali yo'q/);
  assert.match(out(await say('/xazna')).text, /Maqsad hali yo'q/);
  assert.match(out(await say('/hamyon')).text, /Noma'lum buyruq/);
  assert.match(answer(await press('xz:1000')), /eskirgan/);
  assert.match(out(await say('/bugun')).text, /Kunlik limit/);
});

// ---- HTTP: webhook (secret), dedupe, cron (CRON_SECRET) ----
let server, base;
before(async () => {
  server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('webhook: secret, dedupe', { skip: !process.env.WEBHOOK_SECRET && 'WEBHOOK_SECRET yo\'q' }, async () => {
  const u = msgU('/bugun');
  const post = (secret) => fetch(`${base}/api/bot`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(u) });
  assert.equal((await post('notogri')).status, 401);
  // noto'g'ri secret bilan kelgan so'rov update_id'ni band qilmaydi — o'sha id bilan haqiqiy update o'tadi
  const r1 = await post(process.env.WEBHOOK_SECRET);
  assert.equal(r1.status, 200);
  const r2 = await post(process.env.WEBHOOK_SECRET);
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).duplicate, true);
});

test('cron: auth, kechki soat filtri, ertalab', { skip: !process.env.CRON_SECRET && 'CRON_SECRET yo\'q' }, async () => {
  const get = (p, auth = true) => fetch(base + p, { headers: auth ? { Authorization: `Bearer ${process.env.CRON_SECRET}` } : {} });
  assert.equal((await get('/api/cron/evening?h=21', false)).status, 401);
  await db.run("INSERT INTO settings(key, value) VALUES ('evening_hour','22') ON CONFLICT(key) DO UPDATE SET value='22'");
  const s = await (await get('/api/cron/evening?h=21')).json();
  assert.equal(s.skipped, true);
  const e = await (await get('/api/cron/evening?h=22')).json();
  assert.equal(e.sent, 'asked');
  const m = await get('/api/cron/morning');
  assert.equal(m.status, 200);
  assert.equal((await m.json()).ok, true);
});

test('API: auth (DEV_BYPASS) va asosiy endpointlar', async () => {
  const j = async (p, opt = {}) => { const r = await fetch(base + '/api' + p, { ...opt, headers: { 'Content-Type': 'application/json' }, body: opt.body && JSON.stringify(opt.body) }); return [r.status, await r.json()]; };
  let [s, b] = await j('/meta');
  assert.equal(s, 200);
  assert.ok(b.categories.length && b.monthLabel && b.today);
  [s, b] = await j('/tx', { method: 'POST', body: { type: 'expense', amount: 25000, currency: 'UZS', category_id: b.categories[0].id, note: 'test', date: b.today } });
  assert.equal(s, 200);
  const id = b.tx.id;
  [s, b] = await j(`/tx/${id}`, { method: 'PUT', body: { amount: 30000 } });
  assert.equal(b.amount, 30000);
  [s, b] = await j('/tx?q=test');
  assert.equal(b.length, 1);
  [s, b] = await j('/salaries/2026-12', { method: 'PUT', body: { amount: '3.5mln' } });
  assert.equal(b.salary.amount, 3500000);
  [s, b] = await j('/settings', { method: 'PUT', body: { salary_day: 31 } });
  assert.equal(s, 400);
  assert.match(b.error, /1 dan 28/);
  [s, b] = await j('/settings', { method: 'PUT', body: { evening_hour: '22:00', salary_day: 5 } });
  assert.equal(b.evening_hour, '22');
  [s, b] = await j('/debts', { method: 'POST', body: { person: 'Ali', direction: 'took', amount: 100000, reason: 'kitob' } });
  [s, b] = await j(`/debts/people/${encodeURIComponent(b.debt.person_key)}`);
  assert.equal(b.items[0].reason, 'kitob');
  for (const p of ['/dashboard', '/months', '/months/2026-12', '/report?period=week', '/goal', '/recurring', '/categories', '/debts/people']) {
    [s] = await j(p);
    assert.equal(s, 200, p);
  }
  [s, b] = await j('/yoq-narsa');
  assert.equal(s, 404);
});
