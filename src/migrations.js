// Versiyalangan migratsiyalar. Har biri bitta yozish tranzaksiyasida bajariladi va schema_migrations'ga yoziladi.
// Qayta ishga tushirilsa — bajarilganlari o'tkazib yuboriladi (idempotent). Mavjud ma'lumot saqlanadi.
import { personKey } from './util.js';

const hasColumn = async (db, table, col) => (await db.all(`PRAGMA table_info(${table})`)).some((c) => c.name === col);
const hasTable = async (db, table) => !!(await db.get("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", table));
const nowTs = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

export const MIGRATIONS = [
  {
    version: 1,
    name: 'v2: oyliklar, maqsad, qarz sababi, oy yakuni; budjet va xazna olib tashlandi',
    async up(db) {
      const now = nowTs();
      // --- yangi jadvallar ---
      await db.run(`CREATE TABLE IF NOT EXISTS salaries (
        month TEXT PRIMARY KEY, amount INTEGER NOT NULL, note TEXT DEFAULT '', created_at TEXT, updated_at TEXT)`);
      await db.run(`CREATE TABLE IF NOT EXISTS goals (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, icon TEXT DEFAULT '🎯', target INTEGER NOT NULL DEFAULT 0,
        active INTEGER DEFAULT 1, created_at TEXT)`);
      await db.run(`CREATE TABLE IF NOT EXISTS goal_moves (
        id INTEGER PRIMARY KEY, goal_id INTEGER NOT NULL, dir TEXT NOT NULL, amount INTEGER NOT NULL,
        note TEXT DEFAULT '', date TEXT NOT NULL, created_at TEXT)`);
      await db.run('CREATE INDEX IF NOT EXISTS idx_goal_moves_goal ON goal_moves(goal_id, date)');
      await db.run(`CREATE TABLE IF NOT EXISTS month_closings (
        month TEXT PRIMARY KEY, leftover INTEGER NOT NULL, action TEXT, created_at TEXT)`);

      // --- qarzlar: reason + person_key ---
      if (!await hasColumn(db, 'debts', 'reason')) await db.run("ALTER TABLE debts ADD COLUMN reason TEXT DEFAULT ''");
      if (!await hasColumn(db, 'debts', 'person_key')) await db.run("ALTER TABLE debts ADD COLUMN person_key TEXT DEFAULT ''");
      await db.run("UPDATE debts SET reason = COALESCE(note, '') WHERE (reason IS NULL OR reason = '') AND COALESCE(note, '') <> ''");
      for (const d of await db.all('SELECT id, person FROM debts')) {
        await db.run('UPDATE debts SET person_key=? WHERE id=?', personKey(d.person), d.id);
      }
      await db.run('CREATE INDEX IF NOT EXISTS idx_debts_person_key ON debts(person_key)');

      // --- oylik: "Oylik" kategoriyali kirimlar → salaries (oy bo'yicha yig'indi) ---
      const salCats = (await db.all("SELECT id FROM categories WHERE kind='income' AND lower(name) IN ('oylik','maosh')")).map((c) => c.id);
      if (salCats.length) {
        const ph = salCats.map(() => '?').join(',');
        const rows = await db.all(`SELECT substr(created_at,1,7) m, SUM(amount_uzs) s FROM transactions
          WHERE type='income' AND category_id IN (${ph}) GROUP BY m`, ...salCats);
        for (const r of rows) {
          await db.run(`INSERT INTO salaries(month, amount, note, created_at, updated_at) VALUES (?,?,?,?,?)
            ON CONFLICT(month) DO UPDATE SET amount = salaries.amount + excluded.amount, updated_at = excluded.updated_at`,
          r.m, Math.round(r.s), 'Eski yozuvlardan', now, now);
        }
        await db.run(`DELETE FROM transactions WHERE type='income' AND category_id IN (${ph})`, ...salCats);
        // Oylik endi kategoriya emas: unga bog'langan takroriy to'lovlar bo'lsa — fallback'ga
        const fb = await db.get("SELECT id FROM categories WHERE kind='income' AND is_fallback=1 ORDER BY id LIMIT 1");
        if (fb) await db.run(`UPDATE recurring SET category_id=? WHERE category_id IN (${ph})`, fb.id, ...salCats);
        await db.run(`DELETE FROM categories WHERE id IN (${ph}) AND is_fallback=0`, ...salCats);
      }

      // --- xazna → maqsad ---
      const set = Object.fromEntries((await db.all("SELECT key, value FROM settings WHERE key IN ('xazna_start','goal_name','goal_amount')")).map((r) => [r.key, r.value]));
      const start = Math.round(Number(set.xazna_start) || 0);
      const goalName = (set.goal_name || '').trim();
      const goalAmount = Math.round(Number(set.goal_amount) || 0);
      const xtx = await db.all("SELECT type, amount_uzs, note, created_at FROM transactions WHERE type IN ('xazna_in','xazna_out') ORDER BY created_at, id");
      const existingGoal = await db.get('SELECT id FROM goals WHERE active=1 ORDER BY id LIMIT 1');
      if (!existingGoal && (start > 0 || xtx.length || goalName || goalAmount > 0)) {
        const { lastInsertRowid: gid } = await db.run('INSERT INTO goals(name, icon, target, active, created_at) VALUES (?,?,?,1,?)',
          goalName || 'Maqsad', '🎯', goalAmount, now);
        if (start > 0) {
          await db.run('INSERT INTO goal_moves(goal_id, dir, amount, note, date, created_at) VALUES (?,?,?,?,?,?)',
            gid, 'in', start, "Boshlang'ich qoldiq (xazna)", (xtx[0]?.created_at || now).slice(0, 10), now);
        }
        for (const t of xtx) {
          await db.run('INSERT INTO goal_moves(goal_id, dir, amount, note, date, created_at) VALUES (?,?,?,?,?,?)',
            gid, t.type === 'xazna_in' ? 'in' : 'out', Math.round(t.amount_uzs), t.note || '', t.created_at.slice(0, 10), t.created_at);
        }
      }
      await db.run("DELETE FROM transactions WHERE type IN ('xazna_in','xazna_out')");

      // --- budjetlar olib tashlanadi ---
      if (await hasTable(db, 'budgets')) await db.run('DROP TABLE budgets');

      // --- eski sozlamalar ---
      await db.run("DELETE FROM settings WHERE key IN ('expected_income','xazna_percent','xazna_start','goal_name','goal_amount')");
      await db.run("INSERT OR IGNORE INTO settings(key, value) VALUES ('evening_hour', '21')");
      await db.run("INSERT OR IGNORE INTO settings(key, value) VALUES ('salary_day', '10')");
    },
  },
];

export async function runMigrations(db) {
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  const applied = [];
  for (const m of MIGRATIONS) {
    const done = await db.get('SELECT 1 x FROM schema_migrations WHERE version=?', m.version);
    if (done) continue;
    // Bitta tranzaksiyada: yarim bajarilgan migratsiya qolmaydi. Parallel ishga tushsa — ikkinchisi qayta tekshiradi.
    await db.transaction(async () => {
      if (await db.get('SELECT 1 x FROM schema_migrations WHERE version=?', m.version)) return;
      await m.up(db);
      await db.run('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?,?,?)', m.version, m.name, nowTs());
      applied.push(m.version);
    })();
  }
  return applied;
}
