// Sinov muhiti: vaqtinchalik lokal baza (Turso'ga hech qachon ulanmaydi), Telegram'ga hech narsa yuborilmaydi
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hisobchi-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.USE_TURSO = '0';
delete process.env.VERCEL;
process.env.BOT_DRY_RUN = '1';
process.env.DEV_BYPASS = '1';

export const { db, ready } = await import('../src/db.js');
export const F = await import('../src/finance.js');
await ready();

export async function reset() {
  for (const t of ['transactions', 'debts', 'salaries', 'goal_moves', 'goals', 'recurring', 'month_closings', 'pending']) {
    await db.run(`DELETE FROM ${t}`);
  }
}
// Mahalliy vaqt: d('2026-12-08 15:00')
export const d = (s) => { const [a, b = '12:00'] = s.split(' '); const [y, m, dd] = a.split('-').map(Number); const [h, mi] = b.split(':').map(Number); return new Date(y, m - 1, dd, h, mi); };
export const cat = async (kind) => (await F.fallbackCategory(kind)).id;
export const expense = async (amount, at, extra = {}) => F.addTx({ type: 'expense', amount, category_id: await cat('expense'), created_at: `${at}:00`, ...extra });
export const income = async (amount, at) => F.addTx({ type: 'income', amount, category_id: await cat('income'), created_at: `${at}:00` });
