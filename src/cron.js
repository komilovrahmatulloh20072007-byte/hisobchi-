import cron from 'node-cron';
import { InlineKeyboard } from 'grammy';
import { config } from './config.js';
import { getSetting } from './db.js';
import { refreshRate } from './rate.js';
import { listRecurring, listDebts, listProjects, getSalary, monthPlan } from './finance.js';
import { sendToOwner, askSalary, eveningMessage, monthEnd } from './bot.js';
import { fmt, esc, daysInMonth, ymOf, ymAdd, ymStart, addDays } from './util.js';

// O'tgan oyning yakuniy qoldig'i (oy oxirgi kuni 23:59 holatida)
export async function monthLeftover(ym) {
  const end = addDays(ymStart(ymAdd(ym, 1)), -1);
  end.setHours(23, 59, 0, 0);
  const p = await monthPlan(end);
  return { leftover: p.monthLeft, hasData: !!(p.salary || p.extra || p.spentMonth) };
}

export async function morning(now = new Date()) {
  const done = {};
  // 0) Oy yakuni: 1-sanada o'tgan oy uchun (bir marta)
  if (now.getDate() === 1) {
    const prev = ymAdd(ymOf(now), -1);
    const { leftover, hasData } = await monthLeftover(prev);
    done.monthEnd = hasData && leftover !== 0 ? await monthEnd(prev, leftover) : 'skip';
  }

  // 1) Takroriy to'lovlar: bugun va ertaga
  for (const r of (await listRecurring(now)).filter((x) => !x.paid && (x.days === 0 || x.days === 1))) {
    await sendToOwner(`🔁 <b>${esc(r.name)}</b> — ${fmt(r.amount)} so'm\n${r.days === 0 ? "Bugun to'lov kuni" : "Ertaga to'lov kuni"}`, {
      reply_markup: new InlineKeyboard().text("✅ To'landi", `rec:${r.id}`),
    });
  }

  // 2) Qarz muddatlari
  const lines = [];
  for (const d of (await listDebts()).filter((x) => x.remaining > 0 && x.days != null)) {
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
  // 3) Freelance to'lovlari kechikkanmi (eski loyihalar)
  for (const p of (await listProjects()).filter((x) => x.status === 'active' && x.days != null && x.days < 0 && x.remaining > 0)) {
    lines.push(`💻 ${esc(p.name)}: to'lov ${-p.days} kun kechikdi — <b>${fmt(p.remaining)}</b>`);
  }
  if (lines.length) await sendToOwner(`🤝 <b>Eslatmalar</b>\n\n${lines.join('\n')}`);
  done.reminders = lines.length;

  // 4) Oylik kuni: shu oy oyligi hali kiritilmagan bo'lsa so'raymiz
  const sd = Math.min(Number(await getSetting('salary_day')) || 10, daysInMonth(now));
  if (sd === now.getDate()) {
    const ym = ymOf(now);
    if (!await getSalary(ym)) { await askSalary(ym); done.salary = 'asked'; } else done.salary = 'entered';
  }
  return done;
}

// hour: Vercel cron qaysi soat uchun chaqirgani (20..23). Sozlamadagi soatga mos kelmasa — hech narsa qilmaydi
export async function evening({ hour = null, now = new Date() } = {}) {
  const want = Number(await getSetting('evening_hour')) || config.summaryHour;
  if (hour != null && Number.isFinite(hour) && hour !== want) return { skipped: true, want };
  return { sent: await eveningMessage(now), want };
}

// Faqat lokal (polling) rejimda. Vercel'da /api/cron/* endpointlari ishlatiladi
export function startCron() {
  const tz = { timezone: config.tz };
  cron.schedule('0 9 * * *', () => morning().catch((e) => console.error('morning:', e)), tz);
  cron.schedule('0 20-23 * * *', () => evening({ hour: new Date().getHours() }).catch((e) => console.error('evening:', e)), tz);
  cron.schedule('5 */6 * * *', () => refreshRate(), tz);
}
