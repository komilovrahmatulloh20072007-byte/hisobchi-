import { getSetting, setSetting } from './db.js';

export const usdRate = () => Number(getSetting('usd_rate')) || 12800;

// Markaziy bank kursi
export async function refreshRate() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch('https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/', { signal: ctrl.signal });
    clearTimeout(t);
    const j = await r.json();
    const rate = parseFloat(j?.[0]?.Rate);
    if (rate > 0) {
      setSetting('usd_rate', rate);
      setSetting('usd_rate_date', j[0].Date || '');
    }
  } catch (e) {
    console.warn('⚠️ Kurs olinmadi:', e.message);
  }
  return usdRate();
}
