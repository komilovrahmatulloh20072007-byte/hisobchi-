// WebApp walkthrough (Playwright): lokal server + vaqtinchalik baza + DEV_BYPASS + BOT_DRY_RUN.
// Ishlatish: node test/ui/walkthrough.mjs <playwright-papka> <skrinshot-papka>
//   playwright loyihaga qo'shilmagan — alohida papkaga o'rnatiladi (npm i playwright && npx playwright install chromium)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [pwDir, outDir = path.join(os.tmpdir(), 'hisobchi-shots')] = process.argv.slice(2);
if (!pwDir) { console.error('playwright papkasini bering'); process.exit(1); }
const { chromium } = createRequire(path.join(pwDir, 'package.json'))('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
fs.mkdirSync(outDir, { recursive: true });

// ---------- server ----------
const PORT = 3107;
const base = `http://127.0.0.1:${PORT}`;
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hisobchi-ui-'));
const srv = spawn(process.execPath, ['src/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DB_PATH: path.join(dbDir, 'ui.db'), USE_TURSO: '0', VERCEL: '', DEV_BYPASS: '1', BOT_DRY_RUN: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
const stopAll = () => { try { srv.kill(); } catch {} };
process.on('exit', stopAll);
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(base + '/api/health')).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const api = async (p, method = 'GET', body) => {
  const r = await fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${p}: ${j.error}`);
  return j;
};

// ---------- demo ma'lumotlar (prototipga o'xshash) ----------
const meta = await api('/meta');
const T = meta.today, ym = meta.month;
const shift = (n) => { const [y, m, d] = T.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const prevYm = shift(-35).slice(0, 7);
const cat = (n) => meta.categories.find((c) => c.name === n)?.id || meta.categories.find((c) => c.kind === 'expense').id;
await api(`/salaries/${prevYm}`, 'PUT', { amount: 3500000 });
await api('/goal', 'PUT', { name: 'PC kompyuter', icon: '🖥️', target: 12000000 });
await api('/goal/moves', 'POST', { dir: 'in', amount: 1000000, note: 'Boshlang\'ich', date: `${prevYm}-12` });
await api('/goal/moves', 'POST', { dir: 'in', amount: 700000, note: `${meta.monthName} oyligidan`, date: shift(-1) });
const rec = await api('/recurring', 'POST', { name: 'Telefon', amount: 50000, day: 1, category_id: cat('Aloqa') });
await api(`/recurring/${rec.id}/pay`, 'POST', {});
await api('/recurring', 'POST', { name: 'Internet', amount: 100000, day: 25, category_id: cat('Aloqa') });
await api('/recurring', 'POST', { name: 'Ijara', amount: 1200000, day: 2, category_id: cat('Uy') });
await api('/debts', 'POST', { person: 'Temur', direction: 'took', amount: 200000, reason: "Yo'l kira", due_date: shift(4) });
await api('/debts', 'POST', { person: 'Sardor', direction: 'gave', amount: 300000, reason: "Telefon ta'miri", due_date: shift(-3) });
const az = await api('/debts', 'POST', { person: 'Aziz', direction: 'took', amount: 500000, reason: 'Kitoblar' });
await api(`/debts/${az.debt.id}/pay`, 'POST', { amount: 500000 });
for (const [a, c, n, d] of [[25000, "Yo'l", 'taksi', T], [45000, 'Ovqat', 'tushlik', T], [120000, 'Ovqat', 'bozor', shift(-1)], [60000, "Ko'ngilochar", 'kino', shift(-2)], [35000, "Yo'l", 'metro karta', shift(-3)]]) {
  await api('/tx', 'POST', { type: 'expense', amount: a, currency: 'UZS', category_id: cat(c), note: n, date: d });
}
await api('/tx', 'POST', { type: 'income', amount: 400000, currency: 'UZS', category_id: meta.categories.find((c) => c.kind === 'income' && !c.is_fallback)?.id, note: 'freelance', date: shift(-2) });

// ---------- brauzer ----------
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, colorScheme: 'dark' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/telegram\.org|fonts|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });

const shots = [];
const wait = (ms = 550) => page.waitForTimeout(ms);
const shot = async (name) => { const f = path.join(outDir, `${name}.png`); await page.screenshot({ path: f }); shots.push(path.basename(f)); };
const click = async (sel) => { await page.locator(sel).first().click(); await wait(); };
const toast = async () => (await page.locator('#toast').textContent()).trim();
const steps = [];
const step = async (name, fn) => {
  try { await fn(); steps.push(['✔', name]); }
  catch (e) { steps.push(['✖', `${name}: ${e.message.split('\n')[0]}`]); await shot('FAIL-' + name.replace(/\W+/g, '_')).catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const closeSheet = async () => { if (await page.locator('#sheet.on').count()) { await click('#xc'); } };

async function screensFor(theme) {
  await page.goto(base);
  await page.evaluate((t) => localStorage.setItem('hb-theme', t), theme);
  await page.reload(); await page.waitForSelector('.hero'); await wait(700);
  await shot(`${theme}-01-home`);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await wait(300);
  await shot(`${theme}-02-home-bottom`);
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const [s, n] of [['debt', '03-debts'], ['rep', '04-report'], ['plan', '05-plan']]) {
    await click(`.nb[data-s=${s}]`); await wait(400); await shot(`${theme}-${n}`);
  }
  await click('.nb[data-s=home]');
  await click('[data-act="entry:expense"]'); await shot(`${theme}-06-entry`); await closeSheet();
  await click('.nb[data-s=debt]');
  await click('.person'); await shot(`${theme}-07-person`); await closeSheet();
  await click('.nb[data-s=home]');
}

await screensFor('dark');

// ---------- funksional tekshiruvlar (dark) ----------
await step('Bosh sahifa: taxminiy belgisi, lenta, formula', async () => {
  assert(await page.locator('.est').count() === 1, 'taxminiy pill yo\'q');
  const tl = await page.locator('.tl').innerText();
  for (const w of ['Yo\'l', 'Ovqat', 'Ijara', 'Internet', 'Temur', 'Sardor', 'oyligi']) assert(tl.includes(w), `lentada "${w}" yo'q`);
  assert(await page.locator('.ti.r').count() >= 2, 'muddati o\'tgan (qizil) yo\'q');
});
await step('Limit hisobi (Batafsil)', async () => {
  await click('[data-act=how]'); assert((await page.locator('#sb').innerText()).includes('Erkin pul'), 'Erkin pul yo\'q'); await shot('dark-08-how'); await closeSheet();
});
await step('Yangi chiqim: matn → tasdiq → O\'zgartirish → Saqlash', async () => {
  await click('[data-act="entry:expense"]');
  await page.fill('#q', '32k taksi'); await wait(700);
  assert((await page.locator('#pv').innerText()).includes('32 000'), 'parse preview yo\'q');
  await click('#go'); assert((await page.locator('.confirm').innerText()).includes('32 000'), 'tasdiq yo\'q');
  await shot('dark-09-confirm');
  await click('#cBack'); assert(await page.inputValue('#q') === '32k taksi', "O'zgartirish matnni saqlamadi");
  await page.fill('#q', '33k taksi'); await wait(700);
  await click('#go'); await click('#cOk'); await wait(300);
  assert((await toast()).includes('Chiqim yozildi'), 'toast: ' + await toast());
});
await step('Kategoriya picker (select o\'rniga)', async () => {
  await click('[data-act="entry:expense"]');
  await click('#catSel'); assert(await page.locator('#picker.on .opt').count() > 3, 'picker ochilmadi'); await shot('dark-10-picker');
  await page.locator('#picker .opt').nth(1).click(); await wait(500);
  assert(!(await page.locator('#picker.on').count()), 'picker yopilmadi');
  await closeSheet();
});
await step('Scrim bosilsa sheet yopiladi', async () => {
  await click('[data-act="entry:income"]'); await page.mouse.click(200, 40); await wait();
  assert(!(await page.locator('#sheet.on').count()), 'scrim yopmadi');
});
await step('Barcha yozuvlar: qidiruv va filtr', async () => {
  await click('[data-act=alltx]'); await wait(500);
  const all = await page.locator('#tl .row').count();
  await page.fill('#sq', 'taksi'); await wait(800);
  const n = await page.locator('#tl .row').count();
  assert(n >= 1 && n < all, `qidiruv: ${n}/${all}`);
  await shot('dark-11-alltx');
  await page.fill('#sq', ''); await wait(600);
  await click('#tf [data-t=income]'); await wait(500);
  assert(await page.locator('#tl .row').count() === 1, 'kirim filtri');
  await click('#tf [data-t=all]'); await wait(500);
});
await step('Yozuvni tahrirlash (tasdiqsiz) va o\'chirish (qizil karta)', async () => {
  await page.locator('#tl .row').first().click(); await wait();
  await page.fill('#am', '34000'); await click('#sv');
  assert((await toast()).includes('Saqlandi'), 'tahrir toast');
  await click('[data-act=alltx]'); await wait(500);
  await page.locator('#tl .row').first().click(); await wait();
  await click('#del'); await shot('dark-12-delete');
  assert(await page.locator('#cOk.rd, #cOk[style*="e11d48"]').count() === 1, 'qizil tugma yo\'q');
  await click('#cOk'); assert((await toast()).includes("O'chirildi"), 'o\'chirish toast');
});
await step("Takroriy to'lov: lentadan To'landi", async () => {
  await page.locator('.ti[data-act^="recpay:"]').first().click(); await wait();
  await click('#cOk'); assert((await toast()).includes("To'landi"), 'to\'landi');
});
await step('Oylik kiritish → maqsad taklifi', async () => {
  await click('.est'); await wait();
  await click('#same'); await click('#go');
  await shot('dark-13-salary-confirm');
  await click('#cOk'); await wait(900);
  assert(await page.locator('#gseg').count() === 1, 'maqsad oynasi ochilmadi');
  await click('#gs button'); await click('#go'); await click('#cOk');
  assert((await toast()).includes('Maqsad'), 'maqsad toast');
  assert(!(await page.locator('.est').count()), 'taxminiy belgisi qoldi');
});
await step('Qarzlar: filtrlar, odam, to\'lov (Yarmi), tahrir, to\'lovni o\'chirish', async () => {
  await click('.nb[data-s=debt]');
  for (const f of ['took', 'gave', 'closed', 'all']) { await click(`[data-act="dfilter:${f}"]`); }
  await click('[data-act="dfilter:closed"]'); assert((await page.locator('#s-debt').innerText()).includes('Aziz'), 'yopilgan: Aziz');
  await click('[data-act="dfilter:all"]');
  await page.locator('.person', { hasText: 'Temur' }).click(); await wait();
  await click('[data-act^="debtpay:"]'); await page.locator('.sugg button', { hasText: 'Yarmi' }).click(); await wait(200);
  assert(await page.inputValue('#am') === '100000', 'Yarmi');
  await click('#go'); await click('#cOk'); await wait(900);
  assert((await page.locator('#sb').innerText()).includes('Qaytardim'), "to'lov tarixda yo'q");
  await shot('dark-14-person-pay');
  await click('[data-act^="paydel:"]'); await click('#cOk'); await wait(900);
  await click('[data-act^="debtedit:"]'); await page.fill('#rs', "Yo'l kira (taksi)"); await click('#sv'); await wait(900);
  assert((await page.locator('#sb').innerText()).includes('taksi'), 'tahrir sabab');
  await closeSheet();
});
await step('Yangi qarz: ism taklifi, mavjud odam', async () => {
  await click('[data-act="entry:debt"]');
  await page.fill('#pn', 'tem'); await wait(200);
  await page.locator('#sg button', { hasText: 'Temur' }).click();
  await page.fill('#am', '50k'); await page.fill('#rs', 'tushlik');
  await click('#go'); assert((await page.locator('.confirm').innerText()).includes('mavjud'), 'mavjud belgisi');
  await click('#cOk'); assert((await toast()).includes('qo\'shildi'), 'toast: ' + await toast());
});
await step('Hisobot: davrlar, oylar arxivi, oy tafsiloti', async () => {
  await click('.nb[data-s=rep]');
  for (const p of ['day', 'week', 'month']) await click(`[data-act="per:${p}"]`);
  await click('.mcard'); assert((await page.locator('#sb').innerText()).includes('Natija'), 'oy oynasi'); await shot('dark-15-month'); await closeSheet();
});
await step("Reja: maqsad tahrir, o'tkazma tahrir, takroriy, kategoriya CRUD", async () => {
  await click('.nb[data-s=plan]');
  await click('[data-act=goaledit]'); await page.fill('#gt', '13000000'); await click('#sv');
  await page.locator('[data-act^="moveedit:"]').first().click(); await wait(); await click('#sv');
  await click('[data-act=recadd]'); await page.fill('#rn', 'Sport zal'); await page.fill('#ra', '150k');
  await click('#rdy'); await page.locator('#picker .opt').nth(19).click(); await wait(500); await click('#sv');
  assert((await page.locator('#s-plan').innerText()).includes('Sport zal'), 'takroriy qo\'shilmadi');
  await click('[data-act=catadd]'); await page.fill('#cn', 'Kofe'); await click('#sv');
  await page.locator('[data-act^="catedit:"]', { hasText: 'Kofe' }).click(); await wait();
  await click('#del'); await click('#cOk'); assert((await toast()).includes("O'chirildi"), 'kategoriya o\'chmadi');
});
await step('Sozlamalar: picker, oylik kuni, kechki soat', async () => {
  await click('.nb[data-s=home]');
  await click('[data-act=settings]'); await shot('dark-16-settings');
  await click('#ev'); await page.locator('#picker .opt[data-v="22"]').click(); await wait(800);
  assert((await toast()).includes('saqlandi'), 'kechki soat');
  await click('#sd'); await page.locator('#picker .opt[data-v="5"]').click(); await wait(800);
  const s = await api('/settings');
  assert(s.evening_hour === '22' && s.salary_day === '5', 'sozlama saqlanmadi');
  await closeSheet();
});
await step('Sana maydonlari color-scheme', async () => {
  await click('[data-act="entry:expense"]');
  const cs = await page.$eval('#dt', (e) => getComputedStyle(e).colorScheme);
  assert(/dark/.test(cs), 'color-scheme: ' + cs); await closeSheet();
});

await screensFor('light');
await step('Light: date color-scheme', async () => {
  await click('[data-act="entry:expense"]');
  const cs = await page.$eval('#dt', (e) => getComputedStyle(e).colorScheme);
  assert(/light/.test(cs), 'color-scheme: ' + cs); await closeSheet();
});

// ---------- prototip skrinshotlari (taqqoslash uchun) ----------
const proto = await ctx.newPage();
await proto.goto(pathToFileURL(path.join(root, 'hisobchi-v2-prototype.html')).href);
await proto.waitForTimeout(800);
for (const theme of ['dark', 'light']) {
  const cur = await proto.evaluate(() => document.documentElement.dataset.theme);
  if (cur !== theme) { await proto.click('#thBtn'); await proto.waitForTimeout(300); }
  for (const s of ['home', 'debt', 'rep', 'plan']) {
    await proto.locator(`.nb[data-s=${s}]`).first().click().catch(() => {});
    await proto.waitForTimeout(350);
    const f = path.join(outDir, `proto-${theme}-${s}.png`);
    await proto.screenshot({ path: f }); shots.push(path.basename(f));
  }
}

await browser.close();
stopAll();
console.log('\nQadamlar:');
for (const [s, n] of steps) console.log(` ${s} ${n}`);
console.log(`\nXatolar (console/pageerror/5xx): ${errors.length ? '\n  ' + [...new Set(errors)].join('\n  ') : "yo'q"}`);
console.log(`\nSkrinshotlar (${shots.length}): ${outDir}`);
console.log('  ' + shots.join(', '));
if (/Error|xato/i.test(srvLog)) console.log('\nServer logida xato:\n' + srvLog.split('\n').filter((l) => /error|xato/i.test(l)).slice(0, 10).join('\n'));
process.exit(steps.some(([s]) => s === '✖') ? 1 : 0);
