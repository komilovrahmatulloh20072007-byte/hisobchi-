// Ma'lumotlar bazasi: @libsql/client (Turso yoki lokal fayl). Barcha chaqiruvlar asinxron.
import { createClient } from '@libsql/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { runMigrations } from './migrations.js';

const remoteUrl = (process.env.TURSO_DATABASE_URL || '').trim();
// Turso faqat Vercel'da yoki USE_TURSO=1 bo'lsa. Lokal ishga tushirish production bazaga yozmasin.
export const isRemote = !!remoteUrl && (!!process.env.VERCEL || process.env.USE_TURSO === '1');
if (!isRemote) fs.mkdirSync(path.dirname(path.resolve(config.dbPath)), { recursive: true });

export const client = createClient(isRemote
  ? { url: remoteUrl, authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined }
  : { url: 'file:' + config.dbPath });

// Tranzaksiya ichida bo'lsak — o'sha tranzaksiya orqali, aks holda oddiy client orqali
const als = new AsyncLocalStorage();
const fix = (args) => args.map((a) => (a === undefined ? null : a));
const plain = (rs) => rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));
const exec = (sql, args) => (als.getStore() || client).execute({ sql, args: fix(args) });

export const db = {
  async all(sql, ...args) { return plain(await exec(sql, args)); },
  async get(sql, ...args) { return (await db.all(sql, ...args))[0]; },
  async run(sql, ...args) {
    const r = await exec(sql, args);
    return { changes: r.rowsAffected, lastInsertRowid: r.lastInsertRowid == null ? null : Number(r.lastInsertRowid) };
  },
  // better-sqlite3 dagi kabi: db.transaction(fn) => async (...args). Ichma-ich chaqiruv tashqi tranzaksiyaga qo'shiladi
  transaction(fn) {
    return async (...args) => {
      if (als.getStore()) return fn(...args);
      const tx = await client.transaction('write');
      try {
        const res = await als.run(tx, () => fn(...args));
        await tx.commit();
        return res;
      } catch (e) {
        await tx.rollback().catch(() => {});
        throw e;
      } finally {
        tx.close();
      }
    };
  },
};

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS wallets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '💳',
  currency TEXT NOT NULL DEFAULT 'UZS',
  is_default INTEGER DEFAULT 0,
  archived INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '🏷',
  kind TEXT NOT NULL,              -- expense | income
  keywords TEXT DEFAULT '',
  is_fallback INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  amount REAL NOT NULL,            -- hamyon valyutasida
  currency TEXT NOT NULL DEFAULT 'UZS',
  amount_uzs INTEGER NOT NULL,     -- so'mdagi qiymati (hisobotlar uchun)
  wallet_id INTEGER REFERENCES wallets(id),
  category_id INTEGER REFERENCES categories(id),
  debt_id INTEGER,
  project_id INTEGER,
  recurring_id INTEGER,
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);

CREATE TABLE IF NOT EXISTS debts (
  id INTEGER PRIMARY KEY,
  person TEXT NOT NULL,
  direction TEXT NOT NULL,         -- took (men oldim) | gave (men berdim)
  amount INTEGER NOT NULL,         -- so'mda
  due_date TEXT,
  note TEXT DEFAULT '',
  closed INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);


CREATE TABLE IF NOT EXISTS recurring (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '🔁',
  amount INTEGER NOT NULL,
  day INTEGER NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  client TEXT DEFAULT '',
  price INTEGER NOT NULL,
  due_date TEXT,
  status TEXT DEFAULT 'active',    -- active | done
  created_at TEXT NOT NULL
);

-- Ovozli/AI tasdiqlarini kutish (serverless uchun xotira o'rniga)
CREATE TABLE IF NOT EXISTS pending (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_exp ON pending(expires_at);

-- Webhook: Telegram qayta yuborgan update'ni ikki marta bajarmaslik uchun
CREATE TABLE IF NOT EXISTS tg_updates (
  update_id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL
);
`;

const SEED_CATEGORIES = [
  ['Ovqat', '🍔', 'expense', 'ovqat,tushlik,nonushta,kechki,kafe,choy,kofe,non,market,oziq,lavash,somsa,osh,burger,pitsa,shashlik,restoran,obed'],
  ["Yo'l", '🚇', 'expense', 'yol,metro,avtobus,taksi,taxi,benzin,yandex,mashina,proyezd,poezd'],
  ['Aloqa', '📱', 'expense', 'internet,telefon,aloqa,uzmobile,beeline,ucell,mobiuz,humans,tarif'],
  ["Ko'ngilochar", '🎮', 'expense', 'kino,oyin,dam,konsert,kongilochar,playstation,bowling,park'],
  ['Kiyim', '👕', 'expense', 'kiyim,oyoq,krossovka,futbolka,shim,kurtka,poyabzal'],
  ['Uy', '🏠', 'expense', 'ijara,kommunal,svet,gaz,suv,uy,kvartira'],
  ["Sog'liq", '💊', 'expense', 'dori,apteka,shifokor,doktor,klinika,sogliq'],
  ["Ta'lim", '📚', 'expense', 'kurs,kitob,talim,dars,oqish'],
  ["Sovg'a", '🎁', 'expense', 'sovga,gul,tort,tugilgan'],
  ['Obuna', '🎧', 'expense', 'obuna,spotify,netflix,youtube,claude,chatgpt,icloud,premium'],
  ['Sport', '🏋️', 'expense', 'sport,zal,fitnes,trener'],
  ['Boshqa', '🏷', 'expense', '', 1],
  ['Oylik', '💼', 'income', 'oylik,maosh,zp,zarplata,avans'],
  ['Bonus', '⭐', 'income', 'bonus,premiya,mukofot'],
  ['Freelance', '💻', 'income', 'freelance,frilans,loyiha,kwork,landing,buyurtma,mijoz'],
  ["Sovg'a (kirim)", '🎉', 'income', 'hadya'],
  ['Boshqa kirim', '➕', 'income', '', 1],
];

const DEFAULT_SETTINGS = {
  salary_day: '10',       // oylik kuni (bot shu kuni "Oylik qancha tushdi?" deb so'raydi)
  evening_hour: '21',     // kechki eslatma soati (20-23)
  usd_rate: '12800',
  usd_rate_date: '',
};

// Schema + seed: idempotent, har jarayonda bir marta (lazy)
async function init() {
  await client.executeMultiple(SCHEMA);
  const { c } = await db.get('SELECT COUNT(*) c FROM categories');
  const stmts = [];
  if (!c) {
    for (const [n, i, k, kw, fb] of SEED_CATEGORIES) {
      stmts.push({ sql: 'INSERT INTO categories(name, icon, kind, keywords, is_fallback) VALUES (?,?,?,?,?)', args: [n, i, k, kw, fb || 0] });
    }
    const w = 'INSERT INTO wallets(name, icon, currency, is_default) VALUES (?,?,?,?)';
    stmts.push({ sql: w, args: ['Naqd', '💵', 'UZS', 0] }, { sql: w, args: ['Karta', '💳', 'UZS', 1] }, { sql: w, args: ['Dollar', '🇺🇸', 'USD', 0] });
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) stmts.push({ sql: 'INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', args: [k, v] });
  await client.batch(stmts, 'write');
  const applied = await runMigrations(db);
  if (applied.length) console.log('🗄  Migratsiya bajarildi:', applied.join(', '));
}
let readyP = null;
export function ready() {
  if (!readyP) readyP = init().catch((e) => { readyP = null; throw e; });
  return readyP;
}

export const getSetting = async (key) => (await db.get('SELECT value FROM settings WHERE key=?', key))?.value ?? null;
export const setSetting = (key, value) =>
  db.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
export const getSettings = async () => Object.fromEntries((await db.all('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
export const SETTING_KEYS = ['salary_day', 'evening_hour'];
