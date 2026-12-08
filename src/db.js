import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(path.resolve(config.dbPath)), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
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

CREATE TABLE IF NOT EXISTS budgets (
  category_id INTEGER PRIMARY KEY REFERENCES categories(id) ON DELETE CASCADE,
  monthly_limit INTEGER NOT NULL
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
`);

// ---------- boshlang'ich ma'lumotlar ----------
const seedCount = db.prepare('SELECT COUNT(*) c FROM categories').get().c;
if (!seedCount) {
  const ins = db.prepare('INSERT INTO categories(name, icon, kind, keywords, is_fallback) VALUES (?,?,?,?,?)');
  const seed = db.transaction(() => {
    [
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
    ].forEach(([n, i, k, kw, fb]) => ins.run(n, i, k, kw, fb || 0));

    const w = db.prepare('INSERT INTO wallets(name, icon, currency, is_default) VALUES (?,?,?,?)');
    w.run('Naqd', '💵', 'UZS', 0);
    w.run('Karta', '💳', 'UZS', 1);
    w.run('Dollar', '🇺🇸', 'USD', 0);
  });
  seed();
}

const DEFAULT_SETTINGS = {
  expected_income: '0',   // kutilayotgan oylik kirim (so'm)
  xazna_percent: '20',    // kirimdan necha % xaznaga
  xazna_start: '0',       // xaznada boshida bor pul
  goal_name: '',
  goal_amount: '0',
  salary_day: '10',
  usd_rate: '12800',
  usd_rate_date: '',
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

export const getSetting = (key) => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? null;
export const setSetting = (key, value) =>
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
export const getSettings = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => !k.startsWith('usd_'));
