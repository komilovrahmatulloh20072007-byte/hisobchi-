// Migratsiyani Turso NUSXASIDA sinash: Turso'dan faqat O'QIYDI → vaqtinchalik lokal faylga ko'chiradi →
// v2 migratsiyasini shu nusxada bajaradi → oldin/keyin qatorlar sonini ko'rsatadi. Turso'ga hech narsa yozmaydi.
//   node scripts/test-migration.js            — nusxada sinov
//   node scripts/test-migration.js --counts   — Turso'dagi joriy holat (faqat sonlar)
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

const url = (process.env.TURSO_DATABASE_URL || '').trim();
if (!url) { console.error("❌ .env da TURSO_DATABASE_URL yo'q"); process.exit(1); }
const remote = createClient({ url, authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined });

const TABLES = ['settings', 'wallets', 'categories', 'transactions', 'debts', 'recurring', 'projects', 'budgets',
  'salaries', 'goals', 'goal_moves', 'month_closings', 'pending', 'tg_updates', 'schema_migrations'];
async function counts(c) {
  const have = new Set((await c.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map((r) => r.name));
  const out = {};
  for (const t of TABLES) out[t] = have.has(t) ? Number((await c.execute(`SELECT COUNT(*) n FROM "${t}"`)).rows[0].n) : '—';
  const tx = have.has('transactions') ? (await c.execute("SELECT type, COUNT(*) n FROM transactions GROUP BY type")).rows.map((r) => `${r.type}:${r.n}`).join(' ') : '';
  return { out, tx };
}

if (process.argv.includes('--counts')) {
  const { out, tx } = await counts(remote);
  console.table(out);
  console.log('transactions turlari:', tx || "yo'q");
  const m = await remote.execute("SELECT version, name, applied_at FROM schema_migrations").catch(() => ({ rows: [] }));
  console.log('schema_migrations:', m.rows.map((r) => `v${r.version} (${r.applied_at})`).join(', ') || "yo'q");
  process.exit(0);
}

// 1) Turso → lokal nusxa
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hisobchi-mig-'));
const file = path.join(dir, 'copy.db');
const local = createClient({ url: 'file:' + file });
const objs = (await remote.execute("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_litestream%' ORDER BY type='index'")).rows;
for (const o of objs) await local.execute(o.sql);
for (const o of objs.filter((x) => x.type === 'table')) {
  const rows = (await remote.execute(`SELECT * FROM "${o.name}"`));
  if (!rows.rows.length) continue;
  const cols = rows.columns;
  const sql = `INSERT INTO "${o.name}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
  await local.batch(rows.rows.map((r) => ({ sql, args: cols.map((_, i) => r[i]) })), 'write');
}
const before = await counts(local);
local.close();

// 2) Shu nusxada ilovaning o'z ishga tushirish yo'li (schema + seed + migratsiyalar)
process.env.DB_PATH = file;
process.env.USE_TURSO = '0';
delete process.env.VERCEL;
const { ready, client } = await import('../src/db.js');
await ready();
const after = await counts(client);

const rows = TABLES.map((t) => ({ jadval: t, oldin: before.out[t], keyin: after.out[t] }));
console.table(rows);
console.log('tx turlari oldin:', before.tx || "yo'q");
console.log('tx turlari keyin:', after.tx || "yo'q");
const mig = (await client.execute('SELECT version, name FROM schema_migrations')).rows;
console.log('Bajarilgan migratsiyalar:', mig.map((r) => `v${r.version}: ${r.name}`).join(' | '));
console.log('Nusxa:', file);
