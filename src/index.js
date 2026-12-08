import './tz.js';
import { config } from './config.js';
import './db.js';
import { createServer } from './api.js';
import { bot, setupBot } from './bot.js';
import { startCron } from './cron.js';
import { refreshRate } from './rate.js';

const app = createServer();
app.listen(config.port, () => {
  console.log(`🌐 WebApp: http://localhost:${config.port}`);
  if (config.devBypass) console.warn('⚠️  DEV_BYPASS=1 — API himoyasiz! Faqat lokal sinov uchun.');
});

refreshRate();

if (bot) {
  await setupBot().catch((e) => console.warn('Bot sozlamasi:', e.message));
  startCron();
  bot.start({ drop_pending_updates: true, onStart: (me) => console.log(`🤖 Bot ishga tushdi: @${me.username}`) });
  const stop = () => { bot.stop(); process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} else {
  console.warn('ℹ️  BOT_TOKEN yo\'q — faqat WebApp ishlayapti.');
}
