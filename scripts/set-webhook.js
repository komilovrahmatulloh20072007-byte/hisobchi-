// Telegram webhook + buyruqlar + menyu tugmasini o'rnatish.
// Ishlatish: node scripts/set-webhook.js https://<loyiha>.vercel.app   (argumentsiz — PROD_URL yoki WEBAPP_URL)
import 'dotenv/config';
import { Api } from 'grammy';
import { COMMANDS } from '../src/commands.js';

const base = (process.argv[2] || process.env.PROD_URL || process.env.WEBAPP_URL || '').replace(/\/+$/, '');
const { BOT_TOKEN, WEBHOOK_SECRET, OWNER_ID } = process.env;
if (!BOT_TOKEN) { console.error('❌ BOT_TOKEN yo\'q'); process.exit(1); }
if (!WEBHOOK_SECRET) { console.error('❌ WEBHOOK_SECRET yo\'q (.env)'); process.exit(1); }
if (!/^https:\/\//.test(base)) { console.error('❌ HTTPS manzil kerak: node scripts/set-webhook.js https://<loyiha>.vercel.app'); process.exit(1); }

const api = new Api(BOT_TOKEN);
try {
  await api.setWebhook(`${base}/api/bot`, {
    secret_token: WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'],
    max_connections: 10,
    drop_pending_updates: false,
  });
  await api.setMyCommands(COMMANDS);
  if (OWNER_ID) {
    await api.setChatMenuButton({ chat_id: Number(OWNER_ID), menu_button: { type: 'web_app', text: 'Hisobchi', web_app: { url: base } } });
  }
  const info = await api.getWebhookInfo();
  console.log('✅ Webhook:', info.url);
  console.log('   pending_update_count:', info.pending_update_count, '| last_error:', info.last_error_message || 'yo\'q');
  console.log('✅ Buyruqlar:', COMMANDS.length, 'ta | menyu tugmasi →', base);
} catch (e) {
  console.error('❌ Xato:', e.description || e.message); // token URL'da — to'liq xatoni chiqarmaymiz
  process.exit(1);
}
