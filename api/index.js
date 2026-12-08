// Vercel serverless funksiyasi: butun Express ilova (API + Telegram webhook + cron)
import '../src/tz.js';
import { createServer } from '../src/api.js';

export default createServer();
