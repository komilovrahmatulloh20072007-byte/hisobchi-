# Hisobchi v2 — vazifa

Sen `hisobchi` loyihasidasan. Stack: Node.js, Express, grammY (webhook), Turso (`@libsql/client`, async), Vercel (Hobby), Groq (Whisper + LLM), WebApp — `public/` (vanilla JS).

**Dizayn va xatti-harakat manbasi:** `design/hisobchi-v2-prototype.html`. Bu fayl interaktiv prototip: barcha ekranlar, oynalar, tasdiq oqimi va bot dialoglari shu yerda. UI'ni shu faylga **imkon qadar aynan o'xshatib** qur: ranglar, glass, radiuslar, shriftlar, animatsiyalar, matnlar. Prototipdagi `S` demo ma'lumotlari o'rniga haqiqiy API'dan kelgan ma'lumot ishlatiladi.

Avval prototipni to'liq o'qib chiq, keyin ish rejasini qisqa ko'rsat va boshla.

---

## 0. Umumiy qoidalar

- Mavjud ishlayotgan narsalarni buzma: webhook, cron, ovoz, auth (initData), Excel eksport.
- Barcha DB o'zgarishlari **migratsiya** orqali bo'lsin (idempotent, Turso'dagi mavjud ma'lumot saqlanadi).
- Kalit/token qiymatlarini ekranga, logga, commit'ga chiqarma.
- Til: barcha matnlar o'zbekcha (lotin), prototipdagidek.
- Vaqt zonasi: Asia/Tashkent.
- Pul: so'm butun son. Dollar bo'lsa — kurs bo'yicha so'mga.

---

## 1. Ma'lumotlar modeli (migratsiya)

### 1.1 Oyliklar — yangi jadval `salaries`
```
salaries(month TEXT PRIMARY KEY,   -- 'YYYY-MM'
         amount INTEGER NOT NULL,   -- qo'lga tushgan summa (jarima bo'lsa kamaytirilgani)
         note TEXT DEFAULT '',
         created_at TEXT, updated_at TEXT)
```
- Oylik endi `transactions`ga **income** bo'lib yozilmaydi — faqat shu jadvalda. (Mavjud "Oylik" kategoriyali income yozuvlarini migratsiyada `salaries`ga ko'chir: oy bo'yicha yig'indi; keyin o'sha tx'larni o'chir.)
- `settings.expected_income` endi ishlatilmaydi (o'chir yoki e'tiborsiz qoldir).
- `settings.salary_day` qoladi.

### 1.2 Maqsad — jadvallar `goals`, `goal_moves`
```
goals(id INTEGER PK, name TEXT, icon TEXT DEFAULT '🎯', target INTEGER, active INTEGER DEFAULT 1, created_at TEXT)
goal_moves(id INTEGER PK, goal_id INTEGER, dir TEXT,  -- 'in' (o'tkazish) | 'out' (ishlatish)
           amount INTEGER, note TEXT DEFAULT '', date TEXT, created_at TEXT)
```
- Hozircha **bitta faol maqsad** (UI bittasini ko'rsatadi), lekin jadval ko'pini ko'tara oladi.
- Migratsiya: eski xazna (`xazna_in/xazna_out` tx'lari + `xazna_start`, `goal_name`, `goal_amount`) → bitta `goals` + `goal_moves`. Eski xazna tx'larini o'chir.
- `xazna_percent` ishlatilmaydi.

### 1.3 Qarzlar
- `debts`ga `reason TEXT DEFAULT ''` qo'sh (eski `note` → `reason`).
- Ism bo'yicha guruhlash: `person_key` = `lower(trim(person))` + apostroflarni (`ʻ ’ ' \``) olib tashlash. Index qo'y.
- Yangi qarz yaratilayotganda shu `person_key` bilan odam bor bo'lsa — mavjud yozilishdagi ismni ishlat (masalan "temur" → "Temur").

### 1.4 Budjetlar
- `budgets` jadvali va u bilan bog'liq UI/kod (`budgetAlert`, "Oylik budjet" bo'limi) **olib tashlanadi**.

### 1.5 Kategoriyalar
- Foydalanuvchi qo'sha/tahrirlay/o'chira oladi. O'chirilganda shu kategoriyadagi yozuvlar `is_fallback` kategoriyaga (Boshqa / Boshqa kirim) o'tadi. Fallback kategoriyani o'chirib bo'lmaydi.

### 1.6 Kutilayotgan tasdiqlar
- Mavjud `pending` jadvali hamma turdagi yozuvlar uchun ishlatiladi (2-bo'limga qara).

### 1.7 Oy yakuni
```
month_closings(month TEXT PK, leftover INTEGER, action TEXT, -- 'goal' | 'carry' | NULL
               created_at TEXT)
```
- `carry` bo'lsa — leftover keyingi oy erkin puliga qo'shiladi.

---

## 2. Kunlik limit — yangi hisob

`monthPlan(month)`:

```
salary      = salaries[month].amount
              yo'q bo'lsa → oxirgi kiritilgan oylik (estimated = true)
extra       = shu oydagi income tx'lar (oylik emas: freelance, sovg'a va h.k.)
carry       = o'tgan oy 'carry' qilingan leftover (bo'lsa)
goalIn      = shu oyda goal_moves dir='in' yig'indisi
mandatory   = faol takroriy to'lovlar yig'indisi
debtPlan    = men olgan (took) va qolgani > 0, muddati shu oy oxirigacha (yoki o'tib ketgan) qarzlar qoldig'i
free        = salary + extra + carry − goalIn − mandatory − debtPlan
spentMonth  = shu oydagi kundalik chiqimlar (recurring_id IS NULL)
spentToday  = bugungi kundalik chiqimlar
daysLeft    = oy kunlari − bugun + 1
daily       = max(0, floor((free − (spentMonth − spentToday)) / daysLeft))
todayLeft   = daily − spentToday            (manfiy bo'lishi mumkin)
monthLeft   = free − spentMonth
tomorrow    = floor(monthLeft / (daysLeft − 1))   // "bugun boshqa sarflamasangiz, ertaga"
```
- `goal_moves dir='out'` (maqsaddan ishlatish) limitga **ta'sir qilmaydi**, faqat maqsad balansidan ayiriladi.
- Qarz qaytarish (`debt_repay`) kundalik chiqimga kirmaydi (debtPlan'da hisobga olingan).
- API javobida `estimated` va `salaryMonth` bo'lsin — UI "⚠ Taxminiy · Dekabr oyligi kiritilmagan" belgisini ko'rsatadi.
- Hamyonlar (wallets) UI'dan olib tashlanadi. Backend'da `wallet_id` qoladi (default hamyon), lekin foydalanuvchi tanlamaydi.

---

## 3. Tasdiqlash — HAMMA yozuv uchun

Qoidasi: **matn yoki ovoz orqali kiritilgan har qanday yozuv darhol saqlanmaydi** — avval tasdiq so'raladi.

### Bot
- Turlari: chiqim, kirim, qarz (olish/berish/qaytarish/qaytdi), maqsad (o'tkazish/ishlatish), oylik, tahrir (`/edit`).
- Oqim: parse/AI → `pending`ga yoz → tasdiq xabari + tugmalar:
  - chiqim/kirim: `[✅ Saqlash] [🔄 Kategoriya] [❌ Bekor]`
  - boshqalar: `[✅ Saqlash] [✏️ O'zgartirish] [❌ Bekor]`
- Qarzda ism mavjud odamga mos kelsa, tasdiqda "(mavjud — shu odamga qo'shiladi)" deb yoz.
- "Saqlash" ikki marta bosilsa ham bitta yozuv (mavjud himoya saqlansin).
- Matnlar prototipning **🤖 Bot** tab'idagidek.

### WebApp
- Har bir forma: "Davom etish →" → **Tasdiqlang** kartasi (prototipdagi `confirmSheet`) → `[✏️ O'zgartirish] [✅ Saqlash]`.
- O'chirish ham tasdiq so'raydi (qizil karta).
- Tahrirlash oynalari (mavjud yozuvni o'zgartirish) tasdiqsiz saqlanadi.

---

## 4. Bot — yangi oqimlar

1. **Oylik kuni** (cron, `salary_day`): "💼 Bugun oylik kuni! **Dekabr oyligi qancha tushdi?**"
   `[✅ <o'tgan oy summasi> (o'tgan oydagidek)] [✏️ Boshqa summa]` → tasdiq → saqlash.
   Agar oy oyligi allaqachon kiritilgan bo'lsa — so'rama.
2. **Maqsadga o'tkazish**: oylik saqlangandan keyin darhol:
   "🎯 **<maqsad nomi>** maqsadiga qancha o'tkazdingiz?"
   `[500 000] [700 000] [1 000 000]` (o'tgan oylardagi summalardan taklif) `[✏️ Boshqa] [Bu oy yo'q]` → tasdiq.
3. **Kechki eslatma** (mavjud kechki cron): agar bugun bitta ham yozuv bo'lmasa —
   "🌙 Bugun hech narsa yozmadingiz. Rostdan ham xarajat bo'lmadimi?" `[✅ Ha, bo'lmadi] [✏️ Yozaman]`.
   Yozuv bo'lsa — eski kun yakuni xabari.
4. **Oy yakuni** (oyning oxirgi kuni kechki cron'da yoki keyingi oyning 1-kuni ertalab): leftover = o'sha oy `monthLeft` > 0 bo'lsa:
   "📅 **Dekabr tugadi.** Oylikdan **340 000 so'm** ortib qoldi 👏 Nima qilamiz?"
   `[🎯 Maqsadga o'tkazish] [➡️ Yanvarga o'tsin]` → `month_closings`ga yoz (+ goal_moves 'in' yoki carry).
   Manfiy bo'lsa — faqat xabar, tugmasiz.
5. **/edit — oxirgi yozuvni tahrirlash**: `/edit 30000`, "oxirgisini 30000 qil", "oxirgisini ovqat qil" (summa yoki kategoriya). AI/parse bilan tushun → "✏️ Oxirgi yozuv: 🚇 Yo'l ~~25 000~~ → **30 000**. To'g'rimi?" → tasdiq.
6. Eski `xazna ...` buyruqlari → maqsadga o'tkazish/ishlatish (`maqsad 200000`, `maqsaddan 100000`, `xaznaga ...` ham ishlasin).
7. `/xazna` → `/maqsad` (eskisi ham ishlasin). `/limit` yangi hisobni ko'rsatsin. `/hamyon` olib tashlanadi.
8. AI `understand()` sxemasiga yangi turlar: `salary`, `goal` (dir in/out), `edit_last`. Qarzda `reason` maydoni ("nimaga") ajratib olinsin.

---

## 5. WebApp — ekranlar (prototip bo'yicha)

### 5.1 Asosiy
- Header: avatar, salom, ⚙️ (Sozlamalar).
- **Hero** (prototipdagidek, markazda katta raqam):
  - `estimated` bo'lsa tepada "⚠ Taxminiy · <Oy> oyligi kiritilmagan" pill (bosilsa oylik kiritish oynasi).
  - "Bugun ishlatishingiz mumkin" / manfiy bo'lsa "Bugun limitdan oshdingiz" (to'q sariq).
  - Pastida: "X sarfladingiz · kunlik limit Y", progress bar, "Bugun boshqa sarflamasangiz, ertaga ~Z", "Oy oxirigacha (N kun) — M".
- `[− Chiqim] [+ Kirim]` tugmalari.
- **"Bugun va keyingi kunlar" lentasi** — sana bo'yicha guruhlangan (Bugun / Ertaga / "12-dek · 4 kundan keyin" / "… kun o'tdi"):
  - bugungi yozuvlar (bosilsa → tahrirlash);
  - oylik kuni (kiritilmagan bo'lsa "Kiritish" tugmasi);
  - shu oyning to'lanmagan takroriy to'lovlari ("To'landi" → tasdiq);
  - qarz muddatlari (men qaytaraman / menga qaytarishi kerak) — bosilsa odam oynasi.
  - O'tib ketganlar qizil nuqta.
- "Barcha yozuvlar" havolasi.
- "Limit qanday hisoblandi" — bitta qator formula + "Batafsil" (to'liq jadval oynasi).
- **Hamyonlar bo'limi va eski "Qancha ishlatasan — hisob" kartasi yo'q.**

### 5.2 Qarzlar
- Ikki summa kartasi (Men qarzdorman / Menga qarzdor), filtr: Ochiq / Olganlarim / Berganlarim / Yopilgan.
- **Odam kartalari** (ism bo'yicha guruh): "N ta qarz · M ta ochiq", qoldiqlar, eng yaqin muddat tegi, progress.
- Odam oynasi: jami, **tarix** — har bir qarz: yo'nalish, summa, 📝 sabab, 📅 sana, muddat, qolgani; ostida qaytarilgan to'lovlar (har biri ✕ bilan o'chiriladi); `[Qaytardim/Pul qaytdi] [✏️] [🗑]`; pastda "+ <Ism> bilan yangi qarz".
- Qaytarish oynasi: summa + "Hammasi"/"Yarmi" tezkor tugmalar → tasdiq.
- Yangi qarz formasi: Turi (seg), Kim (+ mavjud ismlar taklifi chiplari), Summa, Nimaga (sabab), Muddat → tasdiq.

### 5.3 Hisobot
- Davr chiplari: Bugun / Hafta / Bu oy. Kirim/Chiqim kartalari (oylik ham kirimga kiradi), donut + legend.
- **Oylar arxivi**: joriy oy (pill "Joriy oy") + o'tgan oylar kartalari (Oylik / Sarflandi / Maqsadga, "+X ortdi").
  Bosilsa — oy oynasi: Oylik, Qo'shimcha kirim, Maqsadga, Majburiy, Kundalik sarf, Natija, Eng ko'p xarajat (top kategoriyalar).
  Backend: `GET /api/months` va `GET /api/months/:ym`.

### 5.4 Reja
- **Maqsad kartasi**: ikonka, nom, balans / target, %, progress, "Bu oy o'tkazildi: X · shu tempda ~N oyda", `[+ O'tkazish] [− Ishlatish]`, ✏️ (nom, summa, ikonka, 🗑).
- **Maqsad tarixi**: har bir o'tkazish/ishlatish — bosilsa tahrirlash/o'chirish.
- **Oyliklar**: kiritilmagan joriy oy (pill "Kiritish") + oylar ro'yxati, bosilsa tahrirlash/o'chirish. Oylik oynasida "↺ O'tgan oydagidek: X" tugmasi va izoh "jarima bo'lsa kamaytirilgan summani kiriting". Joriy oy oyligi birinchi marta kiritilgach → maqsadga o'tkazish oynasi ochiladi.
- **Takroriy to'lovlar**: ro'yxat, "To'landi", bosilsa tahrirlash (nom, summa, sana — picker, kategoriya — picker, 🗑).
- **Kategoriyalar**: chiplar, bosilsa tahrirlash (nom, Chiqim/Kirim, emoji tanlash, 🗑), "+ Yangi".

### 5.5 Umumiy komponentlar
- **Chiroyli select (picker)**: brauzer `<select>`i HECH QAYERDA qolmasin. Prototipdagi `pick()` — pastdan chiqadigan ro'yxat (ikonka + nom + radio), ikkinchi qatlam sheet.
- Sheet'larda yuqori o'ngda ✕ yopish tugmasi, scrim bosilsa yopiladi, Telegram BackButton ham yopsin.
- `input[type=date]` tema rangiga mos (`color-scheme`).
- **Barcha yozuvlar** oynasi: qidiruv (izoh, kategoriya, summa), filtr chiplari (Hammasi/Chiqim/Kirim + Kategoriya picker). Server tomonda: `GET /api/tx?q=&type=&category_id=&from=&to=&limit=`.
- **Tahrirlash hamma joyda**: yozuv (summa, kategoriya, izoh, sana), qarz (ism, summa, sabab, muddat), qarz to'lovi (o'chirish), maqsad, maqsad harakati, oylik, takroriy to'lov, kategoriya. Hammasida o'chirish (tasdiq bilan).
- Yangi yozuv oynasi: tab'lar Chiqim / Kirim / Qarz / Maqsad; tezkor matn maydoni + 🎙 (mavjud `/api/voice`), kategoriya picker (avtomatik aniqlanadi, qo'lda o'zgartirsa ustun), sana → "Davom etish →" → tasdiq.
- Toast'lar, haptic, dark/light — mavjudidek.

### 5.6 Sozlamalar
- Oylik kuni (picker 1–28), kechki eslatma soati (picker 20:00–23:00 → cron uni hisobga olsin yoki DB'dagi soatni tekshirib yuborsin), "📊 Excel'ni botga yuborish".
- Eski xazna foizi, kutilgan oylik, maqsad maydonlari sozlamalardan olib tashlanadi.

---

## 6. API (taxminiy ro'yxat)

```
GET    /api/dashboard            → plan (2-bo'lim), timeline, goal, estimated
GET    /api/tx?q&type&category_id&from&to&limit
POST   /api/tx | PUT /api/tx/:id | DELETE /api/tx/:id
GET    /api/salaries | PUT /api/salaries/:ym | DELETE /api/salaries/:ym
GET    /api/goal | PUT /api/goal | DELETE /api/goal
POST   /api/goal/moves | PUT /api/goal/moves/:id | DELETE /api/goal/moves/:id
GET    /api/debts/people | GET /api/debts/people/:key
POST   /api/debts | PUT /api/debts/:id | DELETE /api/debts/:id
POST   /api/debts/:id/pay | DELETE /api/debts/:id/pay/:txId
GET    /api/recurring | POST | PUT /:id | DELETE /:id | POST /:id/pay
GET    /api/categories | POST | PUT /:id | DELETE /:id
GET    /api/months | GET /api/months/:ym
GET    /api/report?period=day|week|month
PUT    /api/settings
```
- Validatsiya va o'zbekcha xato matnlari. Hammasi auth'dan o'tadi.
- Timeline (`dashboard.timeline`) serverda yig'iladi — UI faqat chizadi.

---

## 7. Tekshiruv (majburiy)

1. Migratsiyani **Turso nusxasida** (yoki lokal file DB'da Turso'dan olingan dump bilan) sinab ko'r, keyin productionga. Oldin va keyin jadvallar bo'yicha qatorlar sonini ko'rsat.
2. `monthPlan` uchun unit-testlar (node:test): oylik bor/yo'q (taxminiy), maqsad in/out, qarz muddatlari, carry, manfiy todayLeft, oyning oxirgi kuni.
3. Parse/AI testlari: qarzda sabab ajratilishi, `/edit`, `maqsad 200000`, oylik.
4. Playwright bilan WebApp'ni (DEV_BYPASS bilan lokal) bosib chiq: har bir ekran, har bir sheet, tasdiq oqimi, tahrir, o'chirish, picker, qidiruv. Dark va light skrinshotlarni prototip bilan solishtir.
5. Bot oqimlarini webhook'ga soxta update yuborib sina (oylik so'rash, maqsad, kechki eslatma, oy yakuni, /edit) — cron endpointlarini CRON_SECRET bilan qo'lda chaqir.
6. `node --check` barcha fayllar uchun.

## 8. Deploy

- Commit (kalitlar skaneri bilan), push → Vercel avtomatik deploy.
- Deploydan keyin: `/api/health`, getWebhookInfo, migratsiya natijasi, WebApp ochilishi.
- Lokal `start-dev` production bazaga yozmasin (USE_TURSO=1 bo'lmasa lokal file DB) va oxirida webhook'ni qayta o'rnatsin.

## 9. Hisobot (oxirida menga)

Qisqa: nima qilindi, o'zgargan fayllar, migratsiya jadvali, testlar natijasi, skrinshotlar ro'yxati, nima sinalmadi, mendan nima kerak.
