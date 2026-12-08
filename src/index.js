// Lokal server. Vercel'da api/index.js ishlatiladi (bu fayl ham Vercel'da xavfsiz: listen/polling/cron qilmaydi)
import './tz.js';
import { config } from './config.js';
import { ready, isRemote } from './db.js';
import { createServer } from './api.js';
import { bot, setupBot } from './bot.js';
import { startCron } from './cron.js';
import { refreshRate } from './rate.js';

const app = createServer();
export default app;

if (!process.env.VERCEL) {
  await ready();
  app.listen(config.port, () => {
    console.log(`🌐 WebApp: http://localhost:${config.port}`);
    console.log(`🗄  Baza: ${isRemote ? 'Turso' : 'lokal fayl'}`);
    if (config.devBypass) console.warn('⚠️  DEV_BYPASS=1 — API himoyasiz! Faqat lokal sinov uchun.');
  });

  refreshRate();

  // BOT_DRY_RUN=1 — sinov: Telegram'ga ulanmaydi, update'lar faqat /api/bot orqali
  const mode = process.env.BOT_DRY_RUN === '1' ? 'webhook' : (process.env.BOT_MODE || 'polling').toLowerCase();
  if (!bot) {
    console.warn('ℹ️  BOT_TOKEN yo\'q — faqat WebApp ishlayapti.');
  } else if (mode !== 'polling') {
    console.log('ℹ️  BOT_MODE=webhook — lokal polling o\'chiq (update\'lar /api/bot ga keladi).');
  } else {
    const wh = await bot.api.getWebhookInfo().catch(() => null);
    if (wh?.url) {
      console.warn('⚠️  Production webhook o\'rnatilgan edi — polling uni o\'chiradi.');
      console.warn('   Lokal ishni tugatgach, qayta yoqing: node scripts/set-webhook.js https://<loyiha>.vercel.app');
    }
    await setupBot().catch((e) => console.warn('Bot sozlamasi:', e.message));
    startCron();
    bot.start({ drop_pending_updates: true, onStart: (me) => console.log(`🤖 Bot ishga tushdi: @${me.username}`) });
    const stop = () => { bot.stop(); process.exit(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
}
