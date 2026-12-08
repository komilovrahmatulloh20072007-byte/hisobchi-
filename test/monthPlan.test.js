import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, F, reset, d, expense, income } from './helpers.js';

const NOW = d('2026-12-08 15:00'); // dekabr: 31 kun → daysLeft = 24
beforeEach(reset);

const salary = (ym, amount) => db.run('INSERT INTO salaries(month, amount, note, created_at, updated_at) VALUES (?,?,?,?,?)', ym, amount, '', 'x', 'x');

test("oylik kiritilgan: asosiy formula", async () => {
  await salary('2026-12', 2400000);
  await expense(200000, '2026-12-03 10:00');
  await expense(30000, '2026-12-08 09:00');
  await expense(99000, '2026-11-30 10:00'); // o'tgan oy — hisobga kirmaydi
  const p = await F.monthPlan(NOW);
  assert.equal(p.salary, 2400000);
  assert.equal(p.estimated, false);
  assert.equal(p.salaryMonth, '2026-12');
  assert.equal(p.free, 2400000);
  assert.equal(p.spentMonth, 230000);
  assert.equal(p.spentToday, 30000);
  assert.equal(p.daysLeft, 24);
  assert.equal(p.daily, Math.floor((2400000 - 200000) / 24)); // 91 666
  assert.equal(p.todayLeft, p.daily - 30000);
  assert.equal(p.monthLeft, 2170000);
  assert.equal(p.tomorrow, Math.floor(2170000 / 23));
});

test("oylik kiritilmagan: o'tgan oydagisi (taxminiy)", async () => {
  await salary('2026-10', 2800000);
  await salary('2026-11', 3000000);
  const p = await F.monthPlan(NOW);
  assert.equal(p.estimated, true);
  assert.equal(p.salary, 3000000);
  assert.equal(p.salaryMonth, '2026-11');
  assert.equal(p.daily, Math.floor(3000000 / 24));
});

test("umuman oylik yo'q: 0, limit 0", async () => {
  const p = await F.monthPlan(NOW);
  assert.equal(p.salary, 0);
  assert.equal(p.estimated, true);
  assert.equal(p.salaryMonth, null);
  assert.equal(p.daily, 0);
});

test("qo'shimcha kirim va majburiy to'lovlar", async () => {
  await salary('2026-12', 3000000);
  await income(500000, '2026-12-02 10:00');
  const rid = await F.addRecurring({ name: 'Internet', amount: 100000, day: 5 });
  await F.addRecurring({ name: 'Ijara', amount: 1000000, day: 1 });
  // takroriy to'lov to'langan — kundalik chiqimga kirmaydi
  await expense(100000, '2026-12-05 10:00', { recurring_id: rid });
  const p = await F.monthPlan(NOW);
  assert.equal(p.extra, 500000);
  assert.equal(p.mandatory, 1100000);
  assert.equal(p.spentMonth, 0);
  assert.equal(p.free, 3000000 + 500000 - 1100000);
});

test("maqsad: 'in' limitni kamaytiradi, 'out' ta'sir qilmaydi", async () => {
  await salary('2026-12', 3000000);
  await F.addGoalMove({ dir: 'in', amount: 400000, date: '2026-11-20' }); // o'tgan oy
  await F.addGoalMove({ dir: 'in', amount: 500000, date: '2026-12-05' });
  await F.addGoalMove({ dir: 'out', amount: 200000, date: '2026-12-06' });
  const p = await F.monthPlan(NOW);
  assert.equal(p.goalIn, 500000);
  assert.equal(p.free, 2500000);
  const g = await F.goalInfo(NOW);
  assert.equal(g.balance, 700000);
  assert.equal(g.monthIn, 500000);
  await assert.rejects(F.addGoalMove({ dir: 'out', amount: 800000, date: '2026-12-07' }), /buncha pul yo'q/);
});

test('qarz rejasi: shu oy muddati bor yoki o\'tgan "took" qarzlar', async () => {
  await salary('2026-12', 3000000);
  await F.createDebt({ person: 'Temur', direction: 'took', amount: 300000, due_date: '2026-12-20' });
  await F.createDebt({ person: 'Aziz', direction: 'took', amount: 200000, due_date: '2026-11-01' }); // muddati o'tgan
  await F.createDebt({ person: 'Ali', direction: 'took', amount: 900000, due_date: '2027-01-15' }); // keyingi oy
  await F.createDebt({ person: 'Vali', direction: 'took', amount: 700000 }); // muddatsiz
  await F.createDebt({ person: 'Sardor', direction: 'gave', amount: 400000, due_date: '2026-12-10' }); // berilgan
  let p = await F.monthPlan(NOW);
  assert.equal(p.debtPlan, 500000);
  assert.equal(p.extra, 0, 'qarz olish kirim emas');
  // Temurga 100 000 qaytarildi — reja o'zgarmaydi (limit oshib ketmaydi), kundalik chiqimga ham kirmaydi
  const t = (await F.listDebts()).find((x) => x.person === 'Temur');
  await F.addTx({ type: 'debt_repay', amount: 100000, debt_id: t.id, created_at: '2026-12-07 10:00:00' });
  p = await F.monthPlan(NOW);
  assert.equal(p.debtPlan, 500000);
  assert.equal(p.spentMonth, 0);
});

test("o'tgan oydan o'tkazilgan qoldiq (carry)", async () => {
  await salary('2026-12', 2000000);
  await db.run("INSERT INTO month_closings(month, leftover, action, created_at) VALUES ('2026-11', 150000, 'carry', 'x')");
  assert.equal((await F.monthPlan(NOW)).carry, 150000);
  await db.run("UPDATE month_closings SET action='goal' WHERE month='2026-11'");
  assert.equal((await F.monthPlan(NOW)).carry, 0);
  await db.run("UPDATE month_closings SET action=NULL WHERE month='2026-11'");
  assert.equal((await F.monthPlan(NOW)).carry, 0);
});

test('bugun limitdan oshdi: todayLeft manfiy, daily ≥ 0', async () => {
  await salary('2026-12', 2400000);
  await expense(250000, '2026-12-08 11:00');
  let p = await F.monthPlan(NOW);
  assert.equal(p.daily, 100000);
  assert.equal(p.todayLeft, -150000);
  assert.equal(p.tomorrow, Math.floor((2400000 - 250000) / 23));
  // oy puli butunlay tugagan
  await expense(3000000, '2026-12-04 11:00');
  p = await F.monthPlan(NOW);
  assert.equal(p.daily, 0);
  assert.ok(p.monthLeft < 0);
  assert.ok(p.tomorrow < 0);
});

test('oyning oxirgi kuni: daysLeft=1, tomorrow=0', async () => {
  await salary('2026-12', 3100000);
  await expense(3000000, '2026-12-10 10:00');
  await expense(20000, '2026-12-31 10:00');
  const p = await F.monthPlan(d('2026-12-31 20:00'));
  assert.equal(p.daysLeft, 1);
  assert.equal(p.daily, 100000);
  assert.equal(p.todayLeft, 80000);
  assert.equal(p.tomorrow, 0);
  // fevral (28 kun) oxiri
  const f = await F.monthPlan(d('2027-02-28 09:00'));
  assert.equal(f.daysLeft, 1);
  assert.equal(f.estimated, true);
  assert.equal(f.salary, 3100000);
});

test('oy yakuni: maqsadga yoki keyingi oyga (atomar, bir marta)', async () => {
  await F.createClosing('2026-11', 340000);
  await F.setClosingAction('2026-11', 'goal');
  await assert.rejects(F.setClosingAction('2026-11', 'carry'), /Allaqachon/);
  const moves = await F.goalMoves();
  assert.equal(moves.length, 1);
  assert.equal(moves[0].amount, 340000);
  assert.equal(moves[0].date, '2026-11-30');
  // noyabr maqsad o'tkazmasi dekabr limitiga ta'sir qilmaydi
  assert.equal((await F.monthPlan(NOW)).goalIn, 0);
});
