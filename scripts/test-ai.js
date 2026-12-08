// AI (Groq) jonli sinovi: gap → tuzilma. Vaqtinchalik lokal baza ishlatiladi (kategoriyalar uchun).
// Ishlatish: node scripts/test-ai.js
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hisobchi-ai-')), 'ai.db');
process.env.USE_TURSO = '0';
const { ready } = await import('../src/db.js');
const { aiEnabled, understand } = await import('../src/ai.js');
await ready();
if (!aiEnabled()) { console.error("GROQ_API_KEY yo'q"); process.exit(1); }

const CASES = [
  ["Temurdan ikki yuz ming qarz oldim, yo'l kira uchun", (u) => u.kind === 'debt' && u.action === 'take' && /temur/i.test(u.person) && u.amount === 200000 && /yo.?l/i.test(u.reason || '')],
  ["Sardorga telefon ta'miri uchun uch yuz ming qarz berdim", (u) => u.kind === 'debt' && u.action === 'give' && /sardor/i.test(u.person) && u.amount === 300000 && /telefon/i.test(u.reason || '')],
  ['oxirgisini o\'ttiz ming qil', (u) => u.kind === 'edit_last' && u.amount === 30000],
  ['oxirgisini ovqat qil', (u) => u.kind === 'edit_last' && u.category === 'Ovqat'],
  ['maqsadga ikki yuz ming qo\'ydim', (u) => u.kind === 'goal' && u.dir === 'in' && u.amount === 200000],
  ['jamg\'armadan yuz ming oldim', (u) => u.kind === 'goal' && u.dir === 'out' && u.amount === 100000],
  ['xaznaga besh yuz ming', (u) => u.kind === 'goal' && u.dir === 'in' && u.amount === 500000],
  ['oylik tushdi uch million uch yuz ellik ming, jarima bor ekan', (u) => u.kind === 'salary' && u.amount === 3350000],
  ['maosh oldim uch yarim million', (u) => u.kind === 'salary' && u.amount === 3500000],
  ['tushlikka o\'ttiz ming ketdi', (u) => u.kind === 'tx' && u.type === 'expense' && u.amount === 30000 && u.category === 'Ovqat'],
  ['freelance dan to\'rt yuz ming tushdi', (u) => u.kind === 'tx' && u.type === 'income' && u.amount === 400000],
];

let ok = 0;
for (const [text, check] of CASES) {
  let u, pass = false, err = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try { u = await understand(text); pass = check(u); err = ''; break; }
    catch (e) { err = e.message; if (/429/.test(err)) await new Promise((r) => setTimeout(r, 20000)); else break; }
  }
  if (pass) ok++;
  const short = u ? JSON.stringify(Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null && v !== ''))) : err;
  console.log(`${pass ? '✔' : '✖'} «${text}»\n   ${short}`);
}
console.log(`\n${ok}/${CASES.length} o'tdi`);
process.exit(ok === CASES.length ? 0 : 1);
