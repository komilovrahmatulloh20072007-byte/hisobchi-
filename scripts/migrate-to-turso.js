// Lokal data/hisobchi.db → Turso. ID'lar saqlanadi; qayta ishga tushirilsa dublikat bo'lmaydi (UPSERT).
// Ishlatish: node scripts/migrate-to-turso.js
import 'dotenv/config';
import { createClient } from '@libsql/client';

if (!process.env.TURSO_DATABASE_URL) { console.error('❌ .env da TURSO_DATABASE_URL yo\'q'); process.exit(1); }
process.env.USE_TURSO = '1'; // db.js lokal rejimda Turso'ga ulanmaydi — bu skript ataylab ulanadi
const { client: dst, ready } = await import('../src/db.js'); // Turso client + schema/seed
const srcPath = process.env.DB_PATH || './data/hisobchi.db';
const src = createClient({ url: 'file:' + srcPath });

const TABLES = ['settings', 'wallets', 'categories', 'debts', 'projects', 'recurring', 'transactions', 'salaries', 'goals', 'goal_moves', 'month_closings'];
const q = (n) => `"${n}"`;

await ready();
const existing = new Set((await src.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map((r) => r.name));
const report = [];

for (const t of TABLES) {
  if (!existing.has(t)) { report.push({ table: t, local: 0, turso: Number((await dst.execute(`SELECT COUNT(*) c FROM ${t}`)).rows[0].c), note: 'lokalda yo\'q' }); continue; }
  const info = (await src.execute(`PRAGMA table_info(${t})`)).rows;
  const cols = info.map((c) => c.name);
  const pk = info.filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map((c) => c.name);
  const upd = cols.filter((c) => !pk.includes(c));
  const sql = `INSERT INTO ${t} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')}) `
    + (upd.length ? `ON CONFLICT(${pk.map(q).join(',')}) DO UPDATE SET ${upd.map((c) => `${q(c)}=excluded.${q(c)}`).join(',')}` : `ON CONFLICT(${pk.map(q).join(',')}) DO NOTHING`);
  const rows = (await src.execute(`SELECT ${cols.map(q).join(',')} FROM ${t}`)).rows;
  for (let i = 0; i < rows.length; i += 200) {
    await dst.batch(rows.slice(i, i + 200).map((r) => ({ sql, args: cols.map((_, k) => r[k]) })), 'write');
  }
  const localN = Number((await src.execute(`SELECT COUNT(*) c FROM ${t}`)).rows[0].c);
  const remoteN = Number((await dst.execute(`SELECT COUNT(*) c FROM ${t}`)).rows[0].c);
  // ID'lar to'liq ko'chganini tekshirish: lokal har bir PK Turso'da bormi
  let missing = 0;
  if (rows.length) {
    const keyCols = pk.length ? pk : ['rowid'];
    const keys = (await src.execute(`SELECT ${keyCols.map(q).join(',')} FROM ${t}`)).rows;
    for (let i = 0; i < keys.length; i += 200) {
      const part = keys.slice(i, i + 200);
      const where = part.map(() => `(${keyCols.map((c) => `${q(c)}=?`).join(' AND ')})`).join(' OR ');
      const { c } = (await dst.execute({ sql: `SELECT COUNT(*) c FROM ${t} WHERE ${where}`, args: part.flatMap((r) => keyCols.map((_, k) => r[k])) })).rows[0];
      missing += part.length - Number(c);
    }
  }
  report.push({ table: t, local: localN, turso: remoteN, missing_ids: missing, note: missing ? '❌' : remoteN === localN ? '✅ teng' : '✅ (Turso\'da qo\'shimcha qatorlar bor)' });
}
console.table(report);
src.close(); dst.close();
