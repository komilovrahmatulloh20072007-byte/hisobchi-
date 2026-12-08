import cron from 'node-cron';
import { InlineKeyboard } from 'grammy';
import { config } from './config.js';
import { getSetting } from './db.js';
import { refreshRate } from './rate.js';
import { listRecurring, listDebts, listProjects } from './finance.js';
import { sendToOwner, eveningText } from './bot.js';
import { fmt, esc, daysInMonth } from './util.js';

export async function morning(now = new Date()) {
  // 1) Takroriy to'lovlar: bugun va ertaga
  for (const r of (await listRecurring(now)).filter((x) => !x.paid && (x.days === 0 || x.days === 1))) {
    await sendToOwner(`🔁 <b>${esc(r.name)}</b> — ${fmt(r.amount)} so'm\n${r.days === 0 ? "Bugun to'lov kuni" : "Ertaga to'lov kuni"}`, {
      reply_markup: new InlineKeyboard().text("✅ To'landi", `rec:${r.id}`),
    });
  }

  // 2) Qarz muddatlari
  const lines = [];
  for (const d of (await listDebts()).filter((x) => !x.closed && x.days != null)) {
    if (d.direction === 'took' && d.days <= 3) {
      lines.push(d.days < 0 ? `⛔ ${esc(d.person)}ga qarzingiz muddati ${-d.days} kun o'tdi: <b>${fmt(d.remaining)}</b>`
        : d.days === 0 ? `⏰ Bugun ${esc(d.person)}ga <b>${fmt(d.remaining)}</b> qaytarish kerak`
          : `⏰ ${d.days} kundan keyin ${esc(d.person)}ga <b>${fmt(d.remaining)}</b> qaytarasiz`);
    }
    if (d.direction === 'gave' && d.days <= 0) {
      lines.push(d.days < 0 ? `📣 ${esc(d.person)} qarzni ${-d.days} kun kechiktirdi: <b>${fmt(d.remaining)}</b>`
        : `📣 Bugun ${esc(d.person)} <b>${fmt(d.remaining)}</b> qaytarishi kerak`);
    }
  }
  // 3) Freelance to'lovlari kechikkanmi
  for (const p of (await listProjects()).filter((x) => x.status === 'active' && x.days != null && x.days < 0 && x.remaining > 0)) {
    lines.push(`💻 ${esc(p.name)}: to'lov ${-p.days} kun kechikdi — <b>${fmt(p.remaining)}</b>`);
  }
  if (lines.length) await sendToOwner(`🤝 <b>Eslatmalar</b>\n\n${lines.join('\n')}`);

  // 4) Oylik kuni
  const sd = Math.min(Number(await getSetting('salary_day')) || 0, daysInMonth(now));
  const expected = Number(await getSetting('expected_income')) || 0;
  if (sd && sd === now.getDate()) {
    const kb = new InlineKeyboard();
    if (expected) kb.text(`✅ Ha, ${fmt(expected)}`, 'sal:yes');
    kb.text('✏️ Boshqa summa', 'sal:other');
    await sendToOwner('💼 Bugun oylik kuni. Oylik tushdimi?', { reply_markup: kb });
  }
}

export async function evening() {
  await sendToOwner(await eveningText());
}

// Faqat lokal (polling) rejimda. Vercel'da /api/cron/* endpointlari ishlatiladi
export function startCron() {
  const tz = { timezone: config.tz };
  cron.schedule('0 9 * * *', () => morning().catch((e) => console.error('morning:', e)), tz);
  cron.schedule(`0 ${config.summaryHour} * * *`, () => evening().catch((e) => console.error('evening:', e)), tz);
  cron.schedule('5 */6 * * *', () => refreshRate(), tz);
}
