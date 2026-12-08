#!/usr/bin/env bash
# Hisobchi: cloudflared quick tunnel + .env WEBAPP_URL yangilash + npm start
# Ishga tushirish:  ./start-dev.sh
set -euo pipefail
cd "$(dirname "$0")"

PORT=3000
mkdir -p logs
LOG=logs/cloudflared.log
: > "$LOG"

command -v cloudflared >/dev/null || { echo "cloudflared topilmadi (brew install cloudflared yoki rasmiy .deb)"; exit 1; }

# a) Tunnel fonda
cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" >"$LOG" 2>&1 &
CF_PID=$!
cleanup() {
  echo "Cloudflared to'xtatilmoqda..."; kill "$CF_PID" 2>/dev/null || true
  # Polling production webhook'ni o'chiradi — qayta o'rnatamiz (.env dagi PROD_URL)
  echo "Production webhook qayta o'rnatilmoqda..."; node scripts/set-webhook.js || true
}
trap cleanup EXIT INT TERM

# b) Manzilni 30 soniyagacha kutish
URL=""
for _ in $(seq 1 60); do
  sleep 0.5
  URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | grep -v '^https://api\.' | head -n1 || true)
  [ -n "$URL" ] && break
  kill -0 "$CF_PID" 2>/dev/null || break
done
if [ -z "$URL" ]; then echo "Tunnel manzili topilmadi. Log: $LOG"; tail -n 20 "$LOG"; exit 1; fi
echo "Tunnel: $URL"

# c) Faqat WEBAPP_URL= qatorini almashtirish
if grep -qE '^[[:space:]]*WEBAPP_URL[[:space:]]*=' .env; then
  tmp=$(mktemp)
  awk -v u="$URL" '/^[[:space:]]*WEBAPP_URL[[:space:]]*=/{print "WEBAPP_URL=" u; next} {print}' .env > "$tmp"
  cat "$tmp" > .env && rm -f "$tmp"
else
  printf '\nWEBAPP_URL=%s\n' "$URL" >> .env
fi
echo ".env yangilandi (WEBAPP_URL)."

# d) Ilova: LOKAL baza (data/hisobchi.db). Production (Turso) faqat USE_TURSO=1 bo'lsa.
[ "${USE_TURSO:-}" = "1" ] && echo "⚠️  USE_TURSO=1 — PRODUCTION bazasi ishlatiladi!"
BOT_MODE=polling npm start
