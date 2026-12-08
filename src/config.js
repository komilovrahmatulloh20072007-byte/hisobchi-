import './tz.js';

export const config = {
  botToken: process.env.BOT_TOKEN || '',
  ownerId: Number(process.env.OWNER_ID || 0),
  webappUrl: process.env.WEBAPP_URL || '',
  port: Number(process.env.PORT || 3000),
  tz: process.env.TZ_NAME || 'Asia/Tashkent',
  dbPath: process.env.DB_PATH || './data/hisobchi.db',
  summaryHour: Math.min(23, Math.max(0, Number(process.env.SUMMARY_HOUR ?? 21))),
  devBypass: process.env.DEV_BYPASS === '1',
};

if (!config.botToken && !config.devBypass) {
  console.error('❌ BOT_TOKEN topilmadi. .env faylini to\'ldiring (.env.example dan nusxa oling).');
  process.exit(1);
}
if (config.botToken && !config.ownerId) {
  console.error('❌ OWNER_ID topilmadi. Telegram ID\'ingizni .env ga yozing.');
  process.exit(1);
}
