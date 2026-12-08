import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, F, reset, d, expense } from './helpers.js';
import { runMigrations } from '../src/migrations.js';

beforeEach(reset);

test("qarz: ism kaliti bo'yicha bitta odam, mavjud yozilish saqlanadi", async () => {
  const a = await F.createDebt({ person: "Temur", direction: 'took', amount: 200000, reason: "Yo'l kira" });
  assert.equal(a.existed, false);
  const b = await F.createDebt({ person: '  temur ', direction: 'took', amount: 100000 });
  assert.equal(b.existed, true);
  assert.equal(b.debt.person, 'Temur');
  const c = await F.createDebt({ person: "G'ayrat", direction: 'gave', amount: 50000 });
  const c2 = await F.createDebt({ person: 'gʻayrat', direction: 'gave', amount: 10000 });
  assert.equal(c2.debt.person_key, c.debt.person_key);
  const ppl = await F.debtPeople();
  assert.equal(ppl.people.length, 2);
  assert.equal(ppl.took, 300000);
  assert.equal(ppl.gave, 60000);
  const t = await F.debtPerson(a.debt.person_key);
  assert.equal(t.items.length, 2);
  assert.equal(t.items.find((x) => x.amount === 200000).reason, "Yo'l kira");
});

test("qarz: to'lov, to'lovni o'chirish, tahrirlash", async () => {
  const { debt } = await F.createDebt({ person: 'Aziz', direction: 'took', amount: 300000 });
  const r = await F.payDebt({ id: debt.id, amount: 300000 });
  assert.equal(r.debt.remaining, 0);
  assert.equal((await F.getDebt(debt.id)).closed, 1);
  const p = await F.debtPerson(debt.person_key);
  const payId = p.items[0].pays[0].id;
  const back = await F.deleteDebtPay(debt.id, payId);
  assert.equal(back.remaining, 300000);
  assert.equal((await F.getDebt(debt.id)).closed, 0);
  const u = await F.updateDebt(debt.id, { amount: 250000, reason: 'Telefon', due_date: '2027-01-10' });
  assert.equal(u.amount, 250000);
  assert.equal(u.reason, 'Telefon');
  assert.equal(u.due_date, '2027-01-10');
  const tx = await db.get("SELECT amount_uzs FROM transactions WHERE debt_id=? AND type='debt_take'", debt.id);
  assert.equal(tx.amount_uzs, 250000);
});

test("kategoriya: qo'shish, o'zgartirish, o'chirishda yozuvlar fallback'ga o'tadi", async () => {
  const c = await F.createCategory({ name: 'Sport', icon: '🏋', kind: 'expense' });
  await expense(50000, '2026-12-01 10:00', { category_id: c.id });
  await expense(70000, '2026-12-02 10:00', { category_id: c.id });
  const u = await F.updateCategory(c.id, { name: 'Sport zal', icon: '💪' });
  assert.equal(u.name, 'Sport zal');
  const fb = await F.fallbackCategory('expense');
  await assert.rejects(F.deleteCategory(fb.id), /asosiy/);
  const r = await F.deleteCategory(c.id);
  assert.equal(r.moved, 2);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions WHERE category_id=?', fb.id)).n, 2);
});

test('yozuvlar: qidiruv, filtr, tahrirlash', async () => {
  const food = (await F.listCategories()).find((c) => c.name === 'Ovqat');
  await expense(25000, '2026-12-01 10:00', { category_id: food.id, note: 'tushlik' });
  await expense(30000, '2026-12-05 10:00', { note: "do'kon" });
  await F.addTx({ type: 'income', amount: 500000, category_id: (await F.fallbackCategory('income')).id, note: 'freelance', created_at: '2026-12-06 10:00:00' });
  assert.equal((await F.searchTx({})).length, 3);
  assert.equal((await F.searchTx({ type: 'income' })).length, 1);
  assert.equal((await F.searchTx({ q: 'tush' })).length, 1);
  assert.equal((await F.searchTx({ q: 'ovqat' })).length, 1); // kategoriya nomi
  assert.equal((await F.searchTx({ q: 'dokon' })).length, 1); // apostrofsiz
  assert.equal((await F.searchTx({ q: '30000' })).length, 1);
  assert.equal((await F.searchTx({ category_id: food.id })).length, 1);
  assert.equal((await F.searchTx({ from: '2026-12-02', to: '2026-12-05' })).length, 1);
  const t = (await F.searchTx({ q: 'tush' }))[0];
  const u = await F.updateTx(t.id, { amount: 27000, note: 'kechki ovqat', date: '2026-12-03' });
  assert.equal(u.amount_uzs, 27000);
  assert.equal(u.created_at, '2026-12-03 10:00:00');
  const inc = await F.fallbackCategory('income');
  const u2 = await F.updateTx(t.id, { category_id: inc.id });
  assert.equal(u2.type, 'income');
});

test('oyliklar: kiritish, almashtirish, firstForCurrent', async () => {
  const now = d('2026-12-10 09:00');
  const a = await F.setSalary('2026-12', 3500000, '', now);
  assert.equal(a.firstForCurrent, true);
  const b = await F.setSalary('2026-12', 3350000, 'jarima bor', now);
  assert.equal(b.firstForCurrent, false);
  assert.equal(b.salary.amount, 3350000);
  await F.setSalary('2026-11', 3000000, '', now);
  const l = await F.listSalaries(now);
  assert.equal(l.currentEntered, true);
  assert.equal(l.last.month, '2026-11');
  assert.equal(l.items.length, 2);
  await assert.rejects(F.setSalary('2026-13', 1, '', now), /Oy/);
});

test("oylar arxivi va hisobot (oylik kirimga qo'shiladi)", async () => {
  const now = d('2026-12-08 15:00');
  await F.setSalary('2026-11', 3000000, '', now);
  await F.setSalary('2026-12', 3200000, '', now);
  await expense(100000, '2026-11-15 10:00');
  await expense(40000, '2026-12-08 10:00');
  const months = await F.listMonths(now);
  assert.deepEqual(months.map((m) => m.ym), ['2026-12', '2026-11']);
  assert.equal(months[1].result, 2900000);
  const det = await F.monthDetail('2026-11', now);
  assert.equal(det.top[0].total, 100000);
  const r = await F.report('month', now);
  assert.equal(r.income, 3200000);
  assert.equal(r.expense, 40000);
  assert.equal(r.byCat[0].pct, 100);
});

test("timeline: bugungi yozuvlar, oylik, to'lanmagan to'lov, qarz muddati", async () => {
  const now = d('2026-12-08 15:00');
  await expense(25000, '2026-12-08 10:00', { note: 'taksi' });
  await F.addRecurring({ name: 'Internet', amount: 100000, day: 15 });
  await F.createDebt({ person: 'Temur', direction: 'took', amount: 200000, due_date: '2026-12-05' });
  const tl = await F.timeline(now);
  const acts = tl.map((e) => e.act.split(':')[0]);
  assert.ok(acts.includes('tx'));
  assert.ok(acts.includes('salary'));
  assert.ok(acts.includes('recpay'));
  assert.ok(acts.includes('person'));
  const overdue = tl.find((e) => e.act.startsWith('person:'));
  assert.equal(overdue.cls, 'r');
  assert.deepEqual(tl.map((e) => e.date), [...tl.map((e) => e.date)].sort());
});

test('migratsiya v1: Oylik tx → salaries, xazna → maqsad, budjet o\'chadi, qarz sababi', async () => {
  // Eski (v1) holatni qayta yaratamiz
  await db.run('DELETE FROM schema_migrations');
  await db.run('CREATE TABLE IF NOT EXISTS budgets (category_id INTEGER PRIMARY KEY, monthly_limit INTEGER)');
  const { lastInsertRowid: oylik } = await db.run("INSERT INTO categories(name, icon, kind, keywords, is_fallback) VALUES ('Oylik','💼','income','oylik,maosh',0)");
  const w = (await db.get('SELECT id FROM wallets ORDER BY id LIMIT 1')).id;
  const tx = (type, amt, at, extra = {}) => db.run('INSERT INTO transactions(type, amount, currency, amount_uzs, wallet_id, category_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)',
    type, amt, 'UZS', amt, w, extra.cat ?? null, extra.note ?? '', at);
  await tx('income', 3000000, '2026-10-10 10:00:00', { cat: oylik });
  await tx('income', 3200000, '2026-11-10 10:00:00', { cat: oylik });
  await tx('income', 100000, '2026-11-12 10:00:00', { cat: oylik }); // bonus — shu oyga qo'shiladi
  await tx('xazna_in', 500000, '2026-11-11 10:00:00');
  await tx('xazna_out', 100000, '2026-11-20 10:00:00', { note: 'dori' });
  await db.run("INSERT INTO debts(person, direction, amount, note, created_at) VALUES ('Temur','took',200000,'Yo''l kira','2026-11-01 10:00:00')");
  for (const [k, v] of [['xazna_start', '1000000'], ['goal_name', 'PC kompyuter'], ['goal_amount', '12000000'], ['xazna_percent', '10'], ['expected_income', '3000000']]) {
    await db.run('INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  }
  const applied = await runMigrations(db);
  assert.deepEqual(applied, [1]);
  assert.deepEqual(await db.all('SELECT month, amount FROM salaries ORDER BY month'), [{ month: '2026-10', amount: 3000000 }, { month: '2026-11', amount: 3300000 }]);
  assert.equal((await db.get("SELECT COUNT(*) n FROM transactions WHERE type IN ('xazna_in','xazna_out') OR category_id=?", oylik)).n, 0);
  assert.equal(await db.get("SELECT 1 FROM categories WHERE name='Oylik'"), undefined);
  const g = await F.goalInfo(d('2026-12-08 10:00'));
  assert.equal(g.name, 'PC kompyuter');
  assert.equal(g.target, 12000000);
  assert.equal(g.balance, 1400000);
  const debt = (await F.listDebts())[0];
  assert.equal(debt.reason, "Yo'l kira");
  assert.equal(debt.person_key, 'temur');
  assert.equal(await db.get("SELECT 1 FROM sqlite_master WHERE name='budgets'"), undefined);
  assert.equal(await db.get("SELECT 1 FROM settings WHERE key IN ('xazna_percent','expected_income','xazna_start')"), undefined);
  // qayta ishga tushirish — hech narsa qilmaydi
  assert.deepEqual(await runMigrations(db), []);
});
