// ================= Asosiy =================
const tg = window.Telegram?.WebApp;
if (tg) { try { tg.ready(); tg.expand(); } catch {} }

const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const f = (n) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const fu = (n) => (Math.round((Number(n) || 0) * 100) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const money = (n, cur = 'UZS') => (cur === 'USD' ? '$' + fu(n) : f(n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const haptic = (t = 'light') => { try { tg?.HapticFeedback?.impactOccurred(t); } catch {} };
const hapticOk = () => { try { tg?.HapticFeedback?.notificationOccurred('success'); } catch {} };
const normKey = (s) => String(s || '').trim().toLowerCase().replace(/[ʻ’'`‘]/g, '');

const MON = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const MONC = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const dObj = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const hd = (s) => { if (!s) return ''; const d = dObj(s); return `${d.getDate()}-${MON[d.getMonth()]}`; };
const hds = (s) => { if (!s) return ''; const d = dObj(s); return `${d.getDate()}-${MON[d.getMonth()].slice(0, 3)}`; };
const monthName = (k) => { const [y, m] = String(k).split('-').map(Number); return `${MONC[m - 1]} ${y}`; };

const state = { screen: 'home', meta: null, debtF: 'all', per: 'month', goal: null, names: [], person: null, rec: [] };
const today = () => state.meta?.today || new Date().toISOString().slice(0, 10);
const diff = (s) => Math.round((dObj(s) - dObj(today())) / 864e5);
const cats = (kind) => (state.meta?.categories || []).filter((c) => !kind || c.kind === kind);
const catById = (id) => (state.meta?.categories || []).find((c) => c.id === Number(id));
const fallbackCat = (kind) => cats(kind).find((c) => c.is_fallback) || cats(kind)[cats(kind).length - 1];

// "500k", "1.2mln", "3 500 000", "300$" → {amount, currency}
function parseAmt(v) {
  const s = String(v ?? '').toLowerCase().replace(/(\d)[\s ](?=\d{3}(?:\D|$))/g, '$1');
  const m = s.match(/(\$)?\s*(\d+(?:[.,]\d+)?)\s*(\$|usd|dollar|mlrd|mln|million|ming|k|к)?/);
  if (!m) return null;
  let n = parseFloat(m[2].replace(',', '.'));
  const u = m[3] || '';
  let currency = 'UZS';
  if (m[1] || ['$', 'usd', 'dollar'].includes(u)) currency = 'USD';
  else if (u === 'k' || u === 'к' || u === 'ming') n *= 1e3;
  else if (u === 'mln' || u === 'million') n *= 1e6;
  else if (u === 'mlrd') n *= 1e9;
  if (!(n > 0)) return null;
  return { amount: currency === 'USD' ? Math.round(n * 100) / 100 : Math.round(n), currency };
}
// Qarz, maqsad, oylik — faqat so'm (dollar kurs bo'yicha)
const somOf = (v) => { const a = parseAmt(v); if (!a) return null; return a.currency === 'USD' ? Math.round(a.amount * (state.meta?.rate || 12800)) : a.amount; };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Init-Data': tg?.initData || '' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Xato ' + r.status); e.status = r.status; throw e; }
  return j;
}

let tt;
function toast(m, err = false) {
  const t = $('#toast');
  t.textContent = m; t.classList.toggle('err', !!err); t.classList.add('on');
  clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2400);
  if (err) { try { tg?.HapticFeedback?.notificationOccurred('error'); } catch {} }
}

// ================= Tema =================
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  const bg = t === 'dark' ? '#05080a' : '#e9f0e7';
  $('meta[name=theme-color]').content = bg;
  try { tg?.setHeaderColor?.(bg); tg?.setBackgroundColor?.(bg); } catch {}
  try { localStorage.setItem('hb-theme', t); } catch {}
  const b = $('#thBtn'); if (b) b.textContent = t === 'dark' ? '☀️' : '🌙';
}
let savedTheme = null; try { savedTheme = localStorage.getItem('hb-theme'); } catch {}
setTheme(savedTheme || (tg?.colorScheme === 'light' ? 'light' : 'dark'));

const user = tg?.initDataUnsafe?.user;

// ================= Sheet / picker =================
let pickerDone = null;
function syncBack() {
  const open = $('#sheet').classList.contains('on') || $('#picker').classList.contains('on');
  try { open ? tg?.BackButton?.show() : tg?.BackButton?.hide(); } catch {}
}
function openSheet(html, mount) {
  $('#sb').innerHTML = html;
  $('#sheet').classList.add('on'); $('#scrim').classList.add('on');
  $('#sheet').scrollTop = 0;
  syncBack();
  mount?.($('#sb'));
}
function closeSheet() {
  $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on');
  stopMic?.();
  syncBack();
}
function closePicker(v = null) {
  $('#picker').classList.remove('on'); $('#scrim2').classList.remove('on');
  const d = pickerDone; pickerDone = null; d?.(v);
  syncBack();
}
function pick(title, opts, cur) {
  return new Promise((res) => {
    pickerDone?.(null);
    pickerDone = res;
    $('#pb').innerHTML = `<h3>${title}</h3>${opts.map((o) => `<div class="opt ${String(o.v) === String(cur) ? 'on' : ''}" data-v="${esc(o.v)}"><span class="oi">${o.i || '•'}</span>${esc(o.t)}<span class="rd"></span></div>`).join('')}`;
    $('#picker').classList.add('on'); $('#scrim2').classList.add('on');
    $('#picker').scrollTop = 0;
    syncBack();
    $$('.opt', $('#pb')).forEach((o) => o.onclick = () => {
      haptic();
      $$('.opt', $('#pb')).forEach((x) => x.classList.remove('on')); o.classList.add('on');
      setTimeout(() => closePicker(o.dataset.v), 180);
    });
  });
}
$('#scrim').onclick = closeSheet;
$('#xc').onclick = closeSheet;
$('#scrim2').onclick = () => closePicker(null);
$('#xc2').onclick = () => closePicker(null);
try { tg?.BackButton?.onClick?.(() => { if ($('#picker').classList.contains('on')) closePicker(null); else closeSheet(); }); } catch {}

const selBtn = (id, ic, t) => `<button type="button" class="sel" id="${id}"><span class="si">${ic}</span><span>${esc(t)}</span><span class="ch">›</span></button>`;
const setSel = (id, ic, t) => { const b = $('#' + id); if (b) b.innerHTML = `<span class="si">${ic}</span><span>${esc(t)}</span><span class="ch">›</span>`; };
const catOpts = (kind) => cats(kind).map((c) => ({ v: c.id, i: c.icon, t: c.name }));

// Tasdiq oynasi (hamma yangi yozuvlar uchun). lines: [[label, html]]
function confirmSheet({ icon, amt, amtCls, lines, q = "To'g'rimi?", ok = '✅ Saqlash', back, onOk, after, danger }) {
  openSheet(`<h3>Tasdiqlang</h3><div class="confirm">
    <div class="cic" style="${danger ? 'background:var(--rs)' : ''}">${icon}</div>
    ${amt ? `<div class="camt num ${amtCls || ''}">${amt}</div>` : ''}
    <div style="margin-top:10px">${lines.map(([a, b]) => `<div class="cl"><span>${a}</span><b>${b}</b></div>`).join('')}</div></div>
    <div class="q">${q}</div>
    <div class="btns"><button class="btn gh" id="cBack">${back ? "✏️ O'zgartirish" : 'Bekor'}</button><button class="btn ${danger ? 'rd' : 'g'}" id="cOk" style="${danger ? 'background:linear-gradient(135deg,#e11d48,#fb7185);color:#fff' : ''}">${ok}</button></div>`,
  () => {
    $('#cOk').onclick = async () => {
      const b = $('#cOk'); b.disabled = true;
      try {
        const msg = await onOk();
        closeSheet(); hapticOk();
        if (msg) toast(msg);
        refresh();
        if (after) setTimeout(after, 450);
      } catch (e) { toast(e.message, true); b.disabled = false; }
    };
    $('#cBack').onclick = () => (back ? back() : closeSheet());
  });
}
const askDelete = (what, fn, after) => confirmSheet({
  icon: '🗑', lines: [["O'chiriladi", what]], q: "Rostdan o'chirilsinmi?", ok: "O'chirish", danger: true,
  onOk: async () => { const m = await fn(); return m || "O'chirildi"; }, after,
});

// Tahrir oynalari: to'g'ridan-to'g'ri saqlash
async function saveDirect(btn, fn, after) {
  btn.disabled = true;
  try {
    const msg = await fn();
    closeSheet(); hapticOk(); toast(msg || 'Saqlandi ✓');
    refresh();
    if (after) setTimeout(after, 450);
  } catch (e) { toast(e.message, true); btn.disabled = false; }
}

// ================= Navigatsiya =================
$$('.nb').forEach((b) => b.onclick = () => { haptic(); show(b.dataset.s); });
async function show(s) {
  state.screen = s;
  $$('.nb').forEach((x) => x.classList.toggle('on', x.dataset.s === s));
  $$('.scr').forEach((x) => x.classList.toggle('on', x.id === 's-' + s));
  window.scrollTo({ top: 0 });
  await render(s);
}
async function render(s = state.screen) {
  try {
    if (s === 'home') await renderHome();
    if (s === 'debt') await renderDebts();
    if (s === 'rep') await renderRep();
    if (s === 'plan') await renderPlan();
  } catch (e) {
    $('#s-' + s).innerHTML = errCard(e);
  }
}
const errCard = (e) => `<div class="glass empty" style="margin-top:40px"><div class="e">${e.status === 401 ? '🔒' : '⚠️'}</div>${e.status === 401 ? 'Ilovani Telegram ichidan oching' : esc(e.message)}</div>`;
async function loadMeta() { state.meta = await api('/meta'); }
async function refresh() { await loadMeta().catch(() => {}); await render(); }

// ================= Bosh sahifa =================
let dash = null;
async function renderHome() {
  dash = await api('/dashboard');
  const c = dash.plan, neg = c.todayLeft < 0;
  const hr = new Date().getHours();
  const greet = (hr < 12 ? 'Xayrli tong' : hr < 18 ? 'Xayrli kun' : 'Xayrli kech') + (user?.first_name ? `, ${user.first_name}` : '') + ' 👋';
  let lastD = '', tl = '';
  (dash.timeline || []).forEach((e) => {
    if (e.date !== lastD) { tl += `<div class="daysep">${esc(e.when)}</div>`; lastD = e.date; }
    const a = e.sign === '~' ? '~' + f(e.amount) : `${e.sign}${f(e.amount)}`;
    tl += `<div class="ti ${e.cls || ''}" data-act="${esc(e.act)}"><div class="what"><span>${esc(e.icon)} ${esc(e.title)}<small>${esc(e.sub || '')}</small></span><span style="display:flex;align-items:center"><span class="${e.tone || ''}">${a}</span>${e.btn ? `<span class="act">${esc(e.btn)}</span>` : ''}</span></div></div>`;
  });
  const barW = c.daily ? Math.min(100, (c.spentToday / c.daily) * 100) : c.spentToday ? 100 : 0;
  const B = (n) => `<b style="color:var(--text)">${f(n)}</b>`;
  $('#s-home').innerHTML = `
  <div class="hdr"><div class="ava">${esc((user?.first_name || 'H')[0].toUpperCase())}</div><div><small>${esc(greet)}</small><b>Hisobchi</b></div>
    <button class="ib sp" data-act="settings" aria-label="Sozlamalar">⚙️</button><button class="ib" id="thBtn" data-act="theme" aria-label="Tema">${document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙'}</button></div>
  <div class="hero">
    ${c.estimated ? `<span class="pill o est" data-act="salary">⚠ Taxminiy · ${esc(state.meta?.monthName || '')} oyligi kiritilmagan</span>` : ''}
    <div class="lbl">${neg ? 'Bugun limitdan oshdingiz' : 'Bugun ishlatishingiz mumkin'}</div>
    <div class="big num ${neg ? 'neg' : ''}">${neg ? '−' : ''}${f(Math.abs(c.todayLeft))}<span> so'm</span></div>
    <div class="lbl">${f(c.spentToday)} sarfladingiz · kunlik limit ${f(c.daily)}</div>
    <div class="bar ${neg ? 'o' : ''} mt2"><i style="width:${Math.max(2, barW)}%"></i></div>
    <div class="kv mt2"><span class="lbl">Bugun boshqa sarflamasangiz, ertaga</span><span class="num">~${f(c.tomorrow)}</span></div>
    <div class="kv"><span class="lbl">Oy oxirigacha (${c.daysLeft} kun)</span><span class="num">${f(c.monthLeft)}</span></div>
  </div>
  <div class="btns mt"><button class="btn o" data-act="entry:expense">− Chiqim</button><button class="btn g" data-act="entry:income">+ Kirim</button></div>
  <div class="h3">Bugun va keyingi kunlar <a data-act="alltx">Barcha yozuvlar</a></div>
  <div class="glass pad"><div class="tl">${tl || '<div class="empty">Hozircha hech narsa yo\'q</div>'}</div></div>
  <div class="h3">Limit qanday hisoblandi <a data-act="how">Batafsil</a></div>
  <div class="glass pad" style="font-size:13px;font-weight:700;color:var(--muted);line-height:1.6">
    Oylik ${B(c.salary)}${c.extra ? ` + qo'shimcha ${B(c.extra)}` : ''}${c.carry ? ` + o'tgan oydan ${B(c.carry)}` : ''} − maqsadga ${B(c.goalIn)} − majburiy ${B(c.mandatory)} − qarz ${B(c.debtPlan)} − sarflangan ${B(c.spentMonth)} = <b class="${c.monthLeft >= 0 ? 'pos' : 'neg'}">${f(c.monthLeft)}</b> ÷ ${c.daysLeft} kun
  </div>`;
}

function howSheet() {
  const c = dash?.plan; if (!c) return;
  openSheet(`<h3>Limit hisobi</h3><div class="confirm" style="text-align:left">
    <div class="cl"><span>💼 Oylik ${c.estimated ? '(taxminiy)' : ''}</span><b>${f(c.salary)}</b></div>
    <div class="cl"><span>➕ Qo'shimcha kirim</span><b class="pos">+${f(c.extra)}</b></div>
    ${c.carry ? `<div class="cl"><span>↪ O'tgan oydan</span><b class="pos">+${f(c.carry)}</b></div>` : ''}
    <div class="cl"><span>🎯 Maqsadga o'tkazildi</span><b>−${f(c.goalIn)}</b></div>
    <div class="cl"><span>🔁 Majburiy to'lovlar</span><b class="neg">−${f(c.mandatory)}</b></div>
    <div class="cl"><span>🤝 Shu oy qaytariladigan qarz</span><b class="neg">−${f(c.debtPlan)}</b></div>
    <div class="cl"><span><b style="color:var(--text)">Erkin pul</b></span><b>${f(c.free)}</b></div>
    <div class="cl"><span>🛒 Sarflandi</span><b class="neg">−${f(c.spentMonth)}</b></div>
    <div class="cl"><span><b style="color:var(--text)">Qoldi ÷ ${c.daysLeft} kun</b></span><b class="pos">${f(c.daily)} / kun</b></div></div>`);
}

// ================= Qarzlar =================
const COL = ['#f97316,#fbbf24', '#16a34a,#22c55e', '#0f9f6e,#34d399', '#ea580c,#fb923c', '#e11d48,#fb7185'];
async function renderDebts() {
  const d = await api('/debts/people');
  state.names = d.names || [];
  const f0 = state.debtF;
  const shown = d.people.filter((p) => (f0 === 'all' ? !p.closed : f0 === 'closed' ? p.closed : f0 === 'took' ? p.took > 0 : p.gave > 0));
  $('#s-debt').innerHTML = `
  <div class="title">Qarzlar <button class="btn g sm" data-act="entry:debt">+ Qarz</button></div>
  <div class="two"><div class="glass sum"><span class="lbl">↙ Men qarzdorman</span><b class="num neg">${f(d.took)}</b></div><div class="glass sum"><span class="lbl">↗ Menga qarzdor</span><b class="num pos">${f(d.gave)}</b></div></div>
  <div class="seg mt">${[['all', 'Ochiq'], ['took', 'Olganlarim'], ['gave', 'Berganlarim'], ['closed', 'Yopilgan']].map(([v, t]) => `<button class="${f0 === v ? 'on' : ''}" data-act="dfilter:${v}">${t}</button>`).join('')}</div>
  <div class="mt">${shown.map((p, i) => {
    const tag = p.closed ? '<span class="pill gr">Yopilgan ✓</span>' : p.due ? (diff(p.due) < 0 ? `<span class="pill r">${-diff(p.due)} kun o'tdi</span>` : `<span class="pill o">${hds(p.due)}</span>`) : '';
    return `<div class="glass person" data-act="person:${esc(p.key)}">
      <div class="pt"><div class="dav" style="background:linear-gradient(135deg,${COL[i % COL.length]})">${esc((p.name[0] || '?').toUpperCase())}</div>
      <div class="rt"><b>${esc(p.name)}</b><small>${p.count} ta qarz${p.open ? ` · ${p.open} ta ochiq` : ''}</small></div>${tag}</div>
      <div class="pline">${p.took ? `<span>Men qarzdorman: <b class="neg">${f(p.took)}</b></span>` : ''}${p.gave ? `<span>U qarzdor: <b class="pos">${f(p.gave)}</b></span>` : ''}${p.closed ? `<span>Jami: <b>${f(p.total)}</b> — to'liq yopilgan</span>` : ''}</div>
      <div class="bar ${p.took ? 'o' : ''}"><i style="width:${Math.max(2, p.total ? (p.paid / p.total) * 100 : 0)}%"></i></div></div>`;
  }).join('') || '<div class="glass empty">Bu yerda qarz yo\'q 🎉</div>'}</div>`;
}

async function personSheet(key) {
  let p;
  try { p = await api('/debts/people/' + encodeURIComponent(key)); } catch (e) { if (e.status === 404) { closeSheet(); return; } return toast(e.message, true); }
  if (!p?.items?.length) { closeSheet(); return; }
  state.person = p;
  openSheet(`<h3>${esc(p.name)} <small>${p.items.length} ta qarz</small></h3>
  <div class="two">${p.took ? `<div class="glass sum"><span class="lbl">Men qarzdorman</span><b class="num neg">${f(p.took)}</b></div>` : ''}${p.gave ? `<div class="glass sum"><span class="lbl">U menga qarzdor</span><b class="num pos">${f(p.gave)}</b></div>` : ''}${p.closed ? `<div class="glass sum" style="grid-column:span 2"><span class="lbl">Holat</span><b class="pos">Hammasi yopilgan ✓</b></div>` : ''}</div>
  <div class="h3" style="margin-top:18px">Tarix</div>
  ${p.items.map((d) => {
    const left = d.remaining, took = d.direction === 'took';
    return `<div class="dcard">
    <div class="top"><div><div class="reason">${took ? '↙ Oldim' : '↗ Berdim'} · ${f(d.amount)}</div><div class="sub">📝 ${esc(d.reason || 'Sabab yozilmagan')}</div><div class="sub">📅 ${hd(d.created_at)}${d.due_date ? ` · muddat ${hd(d.due_date)}` : ''}</div></div>
    ${left ? `<span class="pill ${took ? 'o' : ''}">Qoldi ${f(left)}</span>` : '<span class="pill gr">Yopilgan</span>'}</div>
    ${(d.pays || []).map((x) => `<div class="pay"><span>${took ? 'Qaytardim' : 'Qaytdi'} · ${hd(x.created_at)}</span><span style="display:flex;gap:8px;align-items:center"><b class="pos">${f(x.amount)}</b><button class="ic-btn" style="width:26px;height:26px" data-act="paydel:${d.id}:${x.id}">✕</button></span></div>`).join('')}
    <div class="btns mt" style="grid-template-columns:${left ? '2fr 1fr 1fr' : '1fr 1fr'}">${left ? `<button class="btn ${took ? 'o' : 'g'} sm" data-act="debtpay:${d.id}">${took ? 'Qaytardim' : 'Pul qaytdi'}</button>` : ''}<button class="btn gh sm" data-act="debtedit:${d.id}">✏️</button><button class="btn rd sm" data-act="debtdel:${d.id}">🗑</button></div>
  </div>`;
  }).join('')}
  <button class="btn g wide mt" id="pNew">+ ${esc(p.name)} bilan yangi qarz</button>`, () => {
    $('#pNew').onclick = () => entry('debt', null, { name: p.name });
  });
}
const debtOf = (id) => state.person?.items.find((d) => d.id === Number(id));

function debtEdit(id) {
  const d = debtOf(id); if (!d) return;
  const key = state.person.key;
  openSheet(`<h3>Qarzni tahrirlash</h3>
  <div class="field"><label>Kim</label><input class="in" id="pn" value="${esc(state.person.name)}" autocomplete="off"></div>
  <div class="field"><label>Summa</label><input class="in" id="am" value="${d.amount}" inputmode="decimal"></div>
  <div class="field"><label>Sabab</label><input class="in" id="rs" value="${esc(d.reason || '')}"></div>
  <div class="field"><label>Muddat</label><input class="in" type="date" id="du" value="${esc(d.due_date || '')}"></div>
  <button class="btn g wide" id="sv">Saqlash</button>`, () => {
    $('#sv').onclick = () => {
      const amount = somOf($('#am').value);
      if (!amount) return toast('Summani yozing', true);
      const person = $('#pn').value.trim() || state.person.name;
      saveDirect($('#sv'), async () => {
        await api('/debts/' + d.id, { method: 'PUT', body: { person, amount, reason: $('#rs').value.trim(), due_date: $('#du').value || null } });
      }, () => personSheet(normKey(person) || key));
    };
  });
}

function debtPay(id) {
  const d = debtOf(id); if (!d) return;
  const left = d.remaining, name = state.person.name, key = state.person.key, took = d.direction === 'took';
  const form = (val = left) => openSheet(`<h3>${took ? 'Qarzni qaytarish' : 'Qarz qaytdi'}</h3>
  <div class="note">${esc(name)} · ${esc(d.reason || '—')} · qoldi <b>${f(left)}</b></div>
  <div class="field"><label>Summa</label><input class="in" id="am" value="${esc(val)}" inputmode="decimal"></div>
  <div class="sugg" style="margin:-6px 0 14px"><button data-p="${left}">Hammasi</button><button data-p="${Math.round(left / 2)}">Yarmi</button></div>
  <button class="btn g wide" id="go">Davom etish →</button>`, () => {
    $$('.sugg button').forEach((b) => b.onclick = () => { haptic(); $('#am').value = b.dataset.p; });
    $('#go').onclick = () => {
      const typed = $('#am').value;
      const a = somOf(typed); if (!a) return toast('Summani yozing', true);
      const amt = Math.min(a, left);
      confirmSheet({
        icon: '🤝', amt: f(amt), amtCls: took ? 'neg' : 'pos',
        lines: [['Kim', esc(name)], ['Qarz', esc(d.reason || '—')], ['Keyin qoladi', f(left - amt)]],
        back: () => form(typed),
        onOk: async () => { await api(`/debts/${d.id}/pay`, { method: 'POST', body: { amount: amt } }); return left - amt ? 'Yozildi ✓' : 'Qarz yopildi 🎉'; },
        after: () => personSheet(key),
      });
    };
  });
  form();
}

// ================= Hisobot =================
const PAL = ['var(--g)', 'var(--o)', '#fbbf24', 'var(--g2)', '#a3e635', '#fb7185', '#38bdf8', 'var(--soft)'];
async function renderRep() {
  const [r, months] = await Promise.all([api('/report?period=' + state.per), api('/months')]);
  const E = r.expense || 0, I = r.income || 0;
  let acc = 0;
  const arr = r.byCat || [];
  const stops = arr.map((x, i) => { const a = acc; acc += (x.total / (E || 1)) * 100; return `${PAL[i % 8]} ${a}% ${acc}%`; }).join(',');
  $('#s-rep').innerHTML = `
  <div class="title">Hisobot</div>
  <div class="chips">${[['day', 'Bugun'], ['week', 'Hafta'], ['month', 'Bu oy']].map(([v, t]) => `<button class="chip ${state.per === v ? 'on' : ''}" data-act="per:${v}">${t}</button>`).join('')}</div>
  <div class="two mt"><div class="glass sum"><span class="lbl">Kirim</span><b class="num pos">${f(I)}</b></div><div class="glass sum"><span class="lbl">Chiqim</span><b class="num neg">${f(E)}</b></div></div>
  <div class="h3">Pul nimaga ketdi</div>
  ${E ? `<div class="glass donutwrap"><div class="donut" style="background:conic-gradient(${stops})"><div class="dc"><div><b class="num">${E >= 1e6 ? (Math.round(E / 1e5) / 10) + ' mln' : f(E)}</b>chiqim</div></div></div>
  <div class="legend">${arr.slice(0, 6).map((x, i) => `<div class="lg"><i style="background:${PAL[i % 8]}"></i>${esc(x.icon || '🏷')} ${esc(x.name || 'Boshqa')}<span>${x.pct}%</span></div>`).join('')}</div></div>` : '<div class="glass empty">Chiqim yo\'q</div>'}
  <div class="h3">Oylar arxivi</div>
  ${months.map((m) => {
    const pill = m.current ? '<span class="pill o">Joriy oy</span>' : m.result >= 0 ? `<span class="pill">+${f(m.result)} ortdi</span>` : `<span class="pill r">−${f(-m.result)}</span>`;
    return `<div class="glass mcard" data-act="month:${esc(m.ym)}"><div class="mh"><b>${esc(m.label || monthName(m.ym))}</b>${pill}</div>
    <div class="mgrid"><div>Oylik<b>${m.estimated ? '~' : ''}${f(m.salary)}</b></div><div>Sarflandi<b class="neg">${f((m.spent || 0) + (m.mand || 0))}</b></div><div>Maqsadga<b>${f(m.goal)}</b></div></div></div>`;
  }).join('') || '<div class="glass empty">Hali oylar yo\'q</div>'}`;
}
async function monthSheet(k) {
  let a;
  try { a = await api('/months/' + encodeURIComponent(k)); } catch (e) { return toast(e.message, true); }
  const left = a.result ?? (a.salary + a.extra - a.goal - a.mand - a.spent);
  openSheet(`<h3>${esc(a.label || monthName(k))}</h3>
  <div class="confirm" style="text-align:left">
    <div class="cl"><span>💼 Oylik${a.estimated ? ' (taxminiy)' : ''}</span><b>${f(a.salary)}</b></div>
    <div class="cl"><span>➕ Qo'shimcha kirim</span><b class="pos">${f(a.extra)}</b></div>
    <div class="cl"><span>🎯 Maqsadga</span><b>−${f(a.goal)}</b></div>
    <div class="cl"><span>🔁 Majburiy to'lovlar</span><b class="neg">−${f(a.mand)}</b></div>
    <div class="cl"><span>🛒 Kundalik sarf</span><b class="neg">−${f(a.spent)}</b></div>
    <div class="cl"><span><b style="color:var(--text)">Natija</b></span><b class="${left >= 0 ? 'pos' : 'red'}">${left >= 0 ? '+' : '−'}${f(Math.abs(left))}</b></div>
  </div>
  ${a.top?.length ? `<div class="h3">Eng ko'p xarajat</div><div class="glass list">${a.top.map((x) => `<div class="row" style="cursor:default"><div class="rt"><b>${esc(x.icon || '🏷')} ${esc(x.name || 'Boshqa')}</b></div><div class="amt">${f(x.total)}</div></div>`).join('')}</div>` : ''}`);
}

// ================= Reja =================
async function loadGoal() { state.goal = await api('/goal'); return state.goal; }
async function renderPlan() {
  const [gd, sal, rec] = await Promise.all([loadGoal(), api('/salaries'), api('/recurring')]);
  state.rec = rec;
  const g = gd.goal;
  const goalHtml = g ? `<div class="glass goal">
    <div class="g-top"><div class="g-ic">${esc(g.icon || '🎯')}</div><div style="flex:1;min-width:0"><span class="lbl">Maqsad</span><b>${esc(g.name)}</b></div><button class="ic-btn" data-act="goaledit">✏️</button></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin:16px 0 8px"><b class="num" style="font-size:26px">${f(g.balance)}</b><span class="lbl">${f(g.target)} dan · ${Math.round(g.pct || 0)}%</span></div>
    <div class="bar o"><i style="width:${Math.max(2, Math.min(100, g.pct || 0))}%"></i></div>
    <div class="lbl mt">Bu oy o'tkazildi: <b style="color:var(--text)">${f(g.monthIn)}</b>${g.eta ? ` · shu tempda ~${esc(g.eta)} oyda` : ''}</div>
    <div class="btns mt2"><button class="btn o" data-act="entry:goal:in">+ O'tkazish</button><button class="btn gh" data-act="entry:goal:out">− Ishlatish</button></div>
  </div>
  <div class="h3">Maqsad tarixi</div>
  <div class="glass list">${gd.moves.length ? gd.moves.map((m) => `<div class="row" data-act="moveedit:${m.id}"><div class="ri">${m.dir === 'in' ? '🏦' : '🛍'}</div><div class="rt"><b>${m.dir === 'in' ? "O'tkazildi" : 'Ishlatildi'}</b><small>${esc(m.note || '')}${m.note ? ' · ' : ''}${hd(m.date)}</small></div><div class="amt ${m.dir === 'in' ? 'pos' : 'neg'}">${m.dir === 'in' ? '+' : '−'}${f(m.amount)}</div></div>`).join('') : '<div class="empty">Hali o\'tkazma yo\'q</div>'}</div>`
    : `<div class="glass goal"><div class="g-top"><div class="g-ic">🎯</div><div style="flex:1"><span class="lbl">Maqsad</span><b>Maqsad qo'ying</b></div></div>
    <div class="note mt">Masalan, kompyuter yoki safar uchun pul yig'ing. Oylikdan o'tkazilgan summa kunlik limitdan ayiriladi.</div>
    <button class="btn o wide" data-act="goaledit">🎯 Maqsad qo'yish</button></div>`;
  $('#s-plan').innerHTML = `
  <div class="title">Reja</div>
  ${goalHtml}
  <div class="h3">Oyliklar <a data-act="salary">+ Kiritish</a></div>
  <div class="glass list">
    ${!sal.currentEntered ? `<div class="row" data-act="salary"><div class="ri">⏳</div><div class="rt"><b>${esc(sal.currentLabel)}</b><small>Kiritilmagan · limit taxminiy</small></div><span class="pill o">Kiritish</span></div>` : ''}
    ${sal.items.map((s) => `<div class="row" data-act="saledit:${esc(s.month)}"><div class="ri">💼</div><div class="rt"><b>${esc(s.label || monthName(s.month))}</b><small>${esc(s.note || 'Tahrirlash uchun bosing')}</small></div><div class="amt num">${f(s.amount)}</div></div>`).join('')}
    ${!sal.items.length && sal.currentEntered ? '<div class="empty">Oyliklar yo\'q</div>' : ''}
  </div>
  <div class="h3">Takroriy to'lovlar <a data-act="recadd">+ Qo'shish</a></div>
  <div class="glass list">${rec.length ? rec.map((r) => `<div class="row" data-act="recedit:${r.id}"><div class="ri">${esc(r.icon || r.cat_icon || '🔁')}</div><div class="rt"><b>${esc(r.name)} · ${f(r.amount)}</b><small>Har oy · ${r.day}-sana</small></div>${r.paid ? '<span class="pill">✓ To\'landi</span>' : `<button class="btn g sm" style="padding:8px 11px" data-act="recpay:${r.id}">To'landi</button>`}</div>`).join('') : '<div class="empty">Internet, ijara, obunalar... To\'lov kunini eslataman.</div>'}</div>
  <div class="h3">Kategoriyalar <a data-act="catadd">+ Yangi</a></div>
  <div class="glass pad"><div class="chips">${cats().map((k) => `<button class="chip" data-act="catedit:${k.id}">${esc(k.icon)} ${esc(k.name)}${k.kind === 'income' ? ' <span class="pos">↑</span>' : ''}</button>`).join('')}</div></div>`;
}

// ================= Yangi yozuv =================
const TABS = [['expense', 'Chiqim'], ['income', 'Kirim'], ['debt', 'Qarz'], ['goal', 'Maqsad']];
function entry(type = 'expense', arg, pre = {}) {
  openSheet(`<h3>Yangi yozuv</h3><div class="seg" id="eseg">${TABS.map(([v, t]) => `<button class="${v === type ? 'on' : ''}" data-t="${v}">${t}</button>`).join('')}</div><div id="eb" class="mt"></div>`, () => {
    $$('#eseg button').forEach((b) => b.onclick = () => { haptic(); $$('#eseg button').forEach((x) => x.classList.toggle('on', x === b)); body(b.dataset.t); });
    body(type, arg, pre);
  });
}
function body(t, arg, pre = {}) {
  stopMic?.();
  if (t === 'expense' || t === 'income') return bodyTx(t, pre);
  if (t === 'debt') return bodyDebt(arg, pre);
  return bodyGoal(arg, pre);
}

function bodyTx(t, pre) {
  const eb = $('#eb');
  let selCat = pre.cat || null, manual = !!pre.manual, last = null, timer, seq = 0;
  eb.innerHTML = `<div class="field"><div class="inrow"><input class="in" id="q" placeholder="${t === 'expense' ? '25k taksi' : '400000 freelance'}" autocomplete="off" value="${esc(pre.text || '')}"><button type="button" class="mic" id="mic" aria-label="Ovoz bilan yozish">🎙</button></div><div class="parse" id="pv">Summa va izoh yozing yoki 🎙 bosib gapiring</div></div>
    <div class="field"><label>Kategoriya</label>${selBtn('catSel', '🏷', 'Avtomatik aniqlanadi')}</div>
    <div class="field"><label>Sana</label><input class="in" type="date" id="dt" value="${esc(pre.date || today())}"></div>
    <button class="btn g wide" id="go">Davom etish →</button>`;
  const catOf = () => catById(selCat) || fallbackCat(t);
  const paint = () => {
    const k = catOf();
    if (selCat || last) setSel('catSel', k.icon, k.name);
    if (!last) { $('#pv').textContent = 'Summa va izoh yozing yoki 🎙 bosib gapiring'; return; }
    const neg = t === 'expense';
    $('#pv').innerHTML = `${neg ? 'Chiqim' : 'Kirim'}: <b class="${neg ? 'neg' : 'pos'}">${neg ? '−' : '+'}${money(last.amount, last.currency)}${last.currency === 'USD' ? '' : " so'm"}</b> · ${esc(k.icon)} ${esc(k.name)}`;
  };
  const doParse = async () => {
    const v = $('#q').value.trim(), my = ++seq;
    if (!v) { last = null; paint(); return null; }
    try {
      const r = await api('/parse', { method: 'POST', body: { text: v, type: t } });
      if (my !== seq) return last;
      last = r.ok ? r : null;
      if (last && !manual && last.category_id && catById(last.category_id)?.kind === t) selCat = last.category_id;
      paint();
      return last;
    } catch { return null; }
  };
  $('#q').oninput = () => { clearTimeout(timer); timer = setTimeout(doParse, 250); };
  $('#q').onkeydown = (e) => { if (e.key === 'Enter') $('#go').click(); };
  if (pre.text) doParse(); else paint();
  if (selCat) { const k = catById(selCat); if (k) setSel('catSel', k.icon, k.name); }
  if (!pre.text) setTimeout(() => $('#q')?.focus(), 350);
  $('#catSel').onclick = async () => {
    const v = await pick('Kategoriya', catOpts(t), selCat);
    if (v) { selCat = Number(v); manual = true; const k = catById(selCat); setSel('catSel', k.icon, k.name); paint(); }
  };
  bindMic($('#mic'));
  $('#go').onclick = async () => {
    clearTimeout(timer);
    const text = $('#q').value;
    const p = await doParse();
    if (!p) return toast('Summani yozing', true);
    const k = catOf(), d = $('#dt').value || today();
    const neg = t === 'expense';
    confirmSheet({
      icon: esc(k.icon), amt: (neg ? '−' : '+') + money(p.amount, p.currency), amtCls: neg ? 'neg' : 'pos',
      lines: [['Turi', neg ? 'Chiqim' : 'Kirim'], ['Kategoriya', `${esc(k.icon)} ${esc(k.name)}`], ['Izoh', esc(p.note || '—')], ['Sana', d === today() ? 'Bugun' : hd(d)]],
      back: () => entry(t, null, { text, cat: selCat, manual, date: d }),
      onOk: async () => {
        await api('/tx', { method: 'POST', body: { type: t, amount: p.amount, currency: p.currency, category_id: k.id, note: p.note || '', date: d } });
        return neg ? 'Chiqim yozildi ✓' : 'Kirim yozildi ✓';
      },
    });
  };
}

async function bodyDebt(arg, pre) {
  const eb = $('#eb');
  if (!state.names.length) { try { state.names = (await api('/debts/people')).names || []; } catch {} }
  const names = state.names;
  let dir = pre.dir || 'took';
  eb.innerHTML = `<div class="field"><label>Turi</label><div class="seg" id="dseg"><button class="${dir === 'took' ? 'on' : ''}" data-d="took">↙ Qarz oldim</button><button class="${dir === 'gave' ? 'on' : ''}" data-d="gave">↗ Qarz berdim</button></div></div>
    <div class="field"><label>Kim</label><input class="in" id="pn" placeholder="Ism" value="${esc(pre.name || arg || '')}" autocomplete="off"><div class="sugg" id="sg"></div></div>
    <div class="field"><label>Summa</label><input class="in" id="am" placeholder="500000 yoki 500k" inputmode="decimal" value="${esc(pre.amount || '')}"></div>
    <div class="field"><label>Nimaga? (sabab)</label><input class="in" id="rs" placeholder="Telefon ta'miri" value="${esc(pre.reason || '')}"></div>
    <div class="field"><label>Qaytarish muddati</label><input class="in" type="date" id="du" value="${esc(pre.due || '')}"></div>
    <button class="btn g wide" id="go">Davom etish →</button>`;
  $$('#dseg button').forEach((b) => b.onclick = () => { haptic(); dir = b.dataset.d; $$('#dseg button').forEach((x) => x.classList.toggle('on', x === b)); });
  const sg = () => {
    const v = normKey($('#pn').value);
    $('#sg').innerHTML = names.filter((n) => !v || normKey(n).startsWith(v)).filter((n) => normKey(n) !== v).slice(0, 8).map((n) => `<button type="button" data-n="${esc(n)}">👤 ${esc(n)}</button>`).join('');
    $$('#sg button').forEach((b) => b.onclick = () => { haptic(); $('#pn').value = b.dataset.n; sg(); });
  };
  $('#pn').oninput = sg; sg();
  $('#go').onclick = () => {
    let name = $('#pn').value.trim();
    const typedAmt = $('#am').value;
    const amt = somOf(typedAmt);
    if (!name) return toast('Ismni yozing', true);
    if (!amt) return toast('Summani yozing', true);
    const ex = names.find((n) => normKey(n) === normKey(name));
    if (ex) name = ex;
    const reason = $('#rs').value.trim(), due = $('#du').value;
    confirmSheet({
      icon: '🤝', amt: f(amt), amtCls: dir === 'took' ? 'neg' : 'pos',
      lines: [['Turi', dir === 'took' ? '↙ Qarz oldim' : '↗ Qarz berdim'], ['Kim', esc(name) + (ex ? ' <span class="pill" style="padding:3px 7px">mavjud</span>' : '')], ['Sabab', esc(reason || '—')], ['Muddat', due ? hd(due) : '—']],
      back: () => entry('debt', null, { dir, name, amount: typedAmt, reason, due }),
      onOk: async () => {
        const r = await api('/debts', { method: 'POST', body: { person: name, direction: dir, amount: amt, reason, due_date: due || null } });
        state.names = [];
        return r.existed ? `${name}ga qo'shildi ✓` : 'Qarz yozildi ✓';
      },
    });
  };
}

async function bodyGoal(arg, pre) {
  const eb = $('#eb');
  let gd = state.goal;
  if (!gd) { try { gd = await loadGoal(); } catch (e) { eb.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; } }
  const g = gd.goal;
  if (!g) {
    eb.innerHTML = `<div class="glass empty"><div class="e">🎯</div>Avval maqsad qo'ying</div><button class="btn o wide mt" id="gnew">🎯 Maqsad qo'yish</button>`;
    $('#gnew').onclick = () => goalEdit();
    return;
  }
  let dir = arg || pre.dir || 'in';
  const sugg = (gd.suggestions || []).slice(0, 3);
  eb.innerHTML = `<div class="field"><label>Amal</label><div class="seg" id="gseg"><button class="${dir === 'in' ? 'on' : ''}" data-d="in">🏦 O'tkazish</button><button class="${dir === 'out' ? 'on' : ''}" data-d="out">🛍 Ishlatish</button></div></div>
    <div class="note" id="gn"></div>
    <div class="field"><label>Summa</label><input class="in" id="am" placeholder="500000" inputmode="decimal" value="${esc(pre.amount || '')}">${sugg.length ? `<div class="sugg" id="gs">${sugg.map((s) => `<button type="button" data-p="${s}">${f(s)}</button>`).join('')}</div>` : ''}</div>
    <div class="field"><label>Izoh</label><input class="in" id="nt" placeholder="${esc((state.meta?.monthName || 'Dekabr') + ' oyligidan')}" value="${esc(pre.note || '')}"></div>
    <button class="btn o wide" id="go">Davom etish →</button>`;
  const gn = () => { $('#gn').textContent = dir === 'in' ? "O'tkazilgan summa shu oyning kunlik limitidan ayiriladi." : "Maqsaddan ishlatilgan pul maqsad summasidan ayiriladi, kunlik limitga ta'sir qilmaydi."; $('#gs') && ($('#gs').style.display = dir === 'in' ? '' : 'none'); };
  gn();
  $$('#gseg button').forEach((b) => b.onclick = () => { haptic(); dir = b.dataset.d; $$('#gseg button').forEach((x) => x.classList.toggle('on', x === b)); gn(); });
  $$('#gs button').forEach((b) => b.onclick = () => { haptic(); $('#am').value = b.dataset.p; });
  $('#go').onclick = () => {
    const typed = $('#am').value;
    const amt = somOf(typed);
    if (!amt) return toast('Summani yozing', true);
    if (dir === 'out' && amt > g.balance) return toast("Maqsadda buncha pul yo'q", true);
    const note = $('#nt').value.trim();
    confirmSheet({
      icon: dir === 'in' ? '🏦' : '🛍', amt: (dir === 'in' ? '+' : '−') + f(amt), amtCls: dir === 'in' ? 'pos' : 'neg',
      lines: [['Maqsad', `${esc(g.icon || '🎯')} ${esc(g.name)}`], ['Amal', dir === 'in' ? "O'tkazish" : 'Ishlatish'], ['Keyin maqsadda', f(g.balance + (dir === 'in' ? amt : -amt))], ['Izoh', esc(note || '—')]],
      back: () => entry('goal', dir, { amount: typed, note }),
      onOk: async () => {
        await api('/goal/moves', { method: 'POST', body: { dir, amount: amt, note, date: today() } });
        state.goal = null;
        return 'Maqsad yangilandi ✓';
      },
    });
  };
}

// ================= Tahrirlash oynalari =================
async function txEdit(id) {
  let t;
  try { t = await api('/tx/' + id); } catch (e) { return toast(e.message, true); }
  let k = catById(t.category_id) || fallbackCat(t.type);
  openSheet(`<h3>Yozuvni tahrirlash</h3>
  <div class="field"><label>Summa</label><input class="in" id="am" value="${t.currency === 'USD' ? esc(t.amount + '$') : esc(t.amount)}" inputmode="decimal"></div>
  <div class="field"><label>Kategoriya</label>${selBtn('cs', k.icon, k.name)}</div>
  <div class="field"><label>Izoh</label><input class="in" id="nt" value="${esc(t.note || '')}"></div>
  <div class="field"><label>Sana</label><input class="in" type="date" id="dt" value="${esc(String(t.created_at).slice(0, 10))}"></div>
  <div class="btns" style="grid-template-columns:1fr 2fr"><button class="btn rd" id="del">🗑 O'chirish</button><button class="btn g" id="sv">Saqlash</button></div>`, () => {
    $('#cs').onclick = async () => {
      const v = await pick('Kategoriya', catOpts(t.type), k.id);
      if (v) { k = catById(v); setSel('cs', k.icon, k.name); }
    };
    $('#sv').onclick = () => {
      const a = parseAmt($('#am').value);
      if (!a) return toast("Summa noto'g'ri", true);
      saveDirect($('#sv'), () => api('/tx/' + t.id, { method: 'PUT', body: { amount: a.amount, currency: a.currency, category_id: k.id, note: $('#nt').value.trim(), date: $('#dt').value || String(t.created_at).slice(0, 10) } }).then(() => 'Saqlandi ✓'));
    };
    $('#del').onclick = () => askDelete(`${esc(k.icon)} ${esc(k.name)} · ${money(t.amount, t.currency)}`, () => api('/tx/' + t.id, { method: 'DELETE' }).then(() => "O'chirildi"));
  });
}

function allTx() {
  let q = '', type = 'all', cid = 'all', timer;
  openSheet(`<h3>Barcha yozuvlar</h3>
  <input class="in" id="sq" placeholder="🔍 Qidirish: izoh, kategoriya, summa..." autocomplete="off">
  <div class="chips sc mt" id="tf"></div>
  <div class="glass list mt" id="tl"><div class="empty">Yuklanmoqda…</div></div>`, () => {
    let seq = 0;
    const load = async () => {
      const my = ++seq;
      const qs = new URLSearchParams({ q, type, limit: '200' });
      if (cid !== 'all') qs.set('category_id', cid);
      try {
        const list = await api('/tx?' + qs);
        if (my !== seq || !$('#tl')) return;
        $('#tl').innerHTML = list.map((t) => `<div class="row" data-id="${t.id}"><div class="ri">${esc(t.cat_icon || '🏷')}</div><div class="rt"><b>${esc(t.cat_name || 'Boshqa')}</b><small>${esc(t.note || '')}${t.note ? ' · ' : ''}${hds(t.created_at)}</small></div><div class="amt ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${money(t.amount, t.currency)}</div></div>`).join('') || '<div class="empty">Topilmadi</div>';
        $$('#tl .row').forEach((r) => r.onclick = () => txEdit(Number(r.dataset.id)));
      } catch (e) { if ($('#tl')) $('#tl').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    };
    const draw = () => {
      const k = cid === 'all' ? null : catById(cid);
      $('#tf').innerHTML = [['all', 'Hammasi'], ['expense', 'Chiqim'], ['income', 'Kirim']].map(([v, t]) => `<button class="chip ${type === v ? 'on' : ''}" data-t="${v}">${t}</button>`).join('')
        + `<button class="chip ${k ? 'on' : ''}" id="cf">${k ? esc(k.icon) + ' ' + esc(k.name) : '🏷 Kategoriya'} ▾</button>`;
      $$('#tf [data-t]').forEach((b) => b.onclick = () => { haptic(); type = b.dataset.t; draw(); load(); });
      $('#cf').onclick = async () => {
        const v = await pick("Kategoriya bo'yicha", [{ v: 'all', i: '✨', t: 'Hammasi' }, ...catOpts(type === 'all' ? null : type)], cid);
        if (v) { cid = v; draw(); load(); }
      };
    };
    $('#sq').oninput = (e) => { q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 250); };
    draw(); load();
  });
}

async function salarySheet(k, preAmount) {
  k = k || state.meta?.month;
  let s;
  try { s = await api('/salaries'); } catch (e) { return toast(e.message, true); }
  const cur = s.items.find((x) => x.month === k);
  const prev = s.items.filter((x) => x.month < k).sort((a, b) => b.month.localeCompare(a.month))[0];
  const label = cur?.label || (k === s.current ? s.currentLabel : monthName(k));
  const form = (val) => openSheet(`<h3>${esc(label)} oyligi</h3>
  <div class="note">Qo'lingizga qancha tushgan bo'lsa, shuni yozing. Jarima bo'lsa, kamaytirilgan summani kiriting.</div>
  <div class="field"><label>Summa</label><input class="in" id="sa" value="${esc(val ?? cur?.amount ?? '')}" placeholder="${prev ? f(prev.amount) : '3 500 000'}" inputmode="decimal"></div>
  ${prev && !cur ? `<div class="sugg" style="margin:-6px 0 14px"><button type="button" id="same">↺ O'tgan oydagidek: ${f(prev.amount)}</button></div>` : ''}
  <div class="btns" style="grid-template-columns:${cur ? '1fr 2fr' : '1fr'}">${cur ? '<button class="btn rd" id="del">🗑</button>' : ''}<button class="btn g" id="go">Davom etish →</button></div>`, () => {
    $('#same') && ($('#same').onclick = () => { haptic(); $('#sa').value = prev.amount; });
    $('#del') && ($('#del').onclick = () => askDelete(`${esc(label)} oyligi`, () => api('/salaries/' + k, { method: 'DELETE' }).then(() => "O'chirildi")));
    $('#go').onclick = () => {
      const typed = $('#sa').value;
      const amt = somOf(typed);
      if (!amt) return toast('Summani yozing', true);
      let first = false;
      confirmSheet({
        icon: '💼', amt: '+' + f(amt), amtCls: 'pos',
        lines: [['Oy', esc(label)], ['Avvalgi', cur ? f(cur.amount) : 'kiritilmagan']],
        back: () => form(typed),
        onOk: async () => {
          const r = await api('/salaries/' + k, { method: 'PUT', body: { amount: amt, note: '' } });
          first = !!r.firstForCurrent;
          return 'Oylik saqlandi ✓';
        },
        after: async () => {
          if (!first) return;
          try { const gd = await loadGoal(); if (gd.goal) { entry('goal', 'in'); toast("Maqsadga qancha o'tkazdingiz?"); } } catch {}
        },
      });
    };
  });
  form(preAmount);
}

async function recSheet(id) {
  if (id && !state.rec.length) { try { state.rec = await api('/recurring'); } catch {} }
  const r = id ? state.rec.find((x) => x.id === Number(id)) : { name: '', amount: '', day: 10, category_id: fallbackCat('expense')?.id };
  if (!r) return;
  let k = catById(r.category_id) || fallbackCat('expense'), day = r.day;
  openSheet(`<h3>${id ? "To'lovni tahrirlash" : "Yangi takroriy to'lov"}</h3>
  <div class="field"><label>Nomi</label><input class="in" id="rn" value="${esc(r.name)}" placeholder="Internet"></div>
  <div class="two"><div class="field"><label>Summa</label><input class="in" id="ra" value="${esc(r.amount)}" inputmode="decimal" placeholder="90000"></div><div class="field"><label>Har oy, sana</label>${selBtn('rdy', '📅', day + '-sana')}</div></div>
  <div class="field"><label>Kategoriya</label>${selBtn('rc', k.icon, k.name)}</div>
  <div class="btns" style="grid-template-columns:${id ? '1fr 2fr' : '1fr'}">${id ? '<button class="btn rd" id="del">🗑 O\'chirish</button>' : ''}<button class="btn g" id="sv">Saqlash</button></div>`, () => {
    $('#rdy').onclick = async () => {
      const v = await pick('Har oyning qaysi kuni?', Array.from({ length: 28 }, (_, i) => ({ v: i + 1, i: '📅', t: `${i + 1}-sana` })), day);
      if (v) { day = Number(v); setSel('rdy', '📅', day + '-sana'); }
    };
    $('#rc').onclick = async () => {
      const v = await pick('Kategoriya', catOpts('expense'), k.id);
      if (v) { k = catById(v); setSel('rc', k.icon, k.name); }
    };
    $('#sv').onclick = () => {
      const name = $('#rn').value.trim(), amount = somOf($('#ra').value);
      if (!name || !amount) return toast('Nom va summani yozing', true);
      const body = { name, amount, day, category_id: k.id, icon: k.icon };
      saveDirect($('#sv'), () => api(id ? '/recurring/' + id : '/recurring', { method: id ? 'PUT' : 'POST', body }).then(() => 'Saqlandi ✓'));
    };
    $('#del') && ($('#del').onclick = () => askDelete(esc(r.name), () => api('/recurring/' + id, { method: 'DELETE' }).then(() => "O'chirildi")));
  });
}

async function recPay(id) {
  let r = state.rec.find((x) => x.id === Number(id));
  if (!r) { try { state.rec = await api('/recurring'); r = state.rec.find((x) => x.id === Number(id)); } catch (e) { return toast(e.message, true); } }
  if (!r) return;
  confirmSheet({
    icon: esc(r.icon || r.cat_icon || '🔁'), amt: '−' + f(r.amount), amtCls: 'neg',
    lines: [["To'lov", esc(r.name)], ['Oy', esc(state.meta?.monthName || '')]], ok: "✅ To'landi",
    onOk: async () => { await api(`/recurring/${r.id}/pay`, { method: 'POST', body: {} }); return "To'landi ✓"; },
  });
}

const EM = ['🍔', '🚇', '📱', '🎮', '👕', '🏠', '💊', '📚', '🎁', '🎧', '🏋️', '☕', '🚗', '✈️', '🐱', '💄', '🧾', '🏷', '💼', '💻', '➕'];
function catSheet(id) {
  const c = id ? catById(id) : { name: '', icon: '🏷', kind: 'expense', is_fallback: 0 };
  if (!c) return;
  let em = c.icon, kind = c.kind;
  const list = EM.includes(em) ? EM : [em, ...EM];
  const canDel = id && !c.is_fallback;
  openSheet(`<h3>${id ? 'Kategoriyani tahrirlash' : 'Yangi kategoriya'}</h3>
  <div class="field"><label>Nomi</label><input class="in" id="cn" value="${esc(c.name)}" placeholder="Masalan: Kofe"></div>
  <div class="field"><label>Turi</label><div class="seg" id="ks"><button class="${kind === 'expense' ? 'on' : ''}" data-k="expense">Chiqim</button><button class="${kind === 'income' ? 'on' : ''}" data-k="income">Kirim</button></div></div>
  <div class="field"><label>Belgi</label><div class="chips" id="em">${list.map((e) => `<button type="button" class="chip ${e === em ? 'on' : ''}" data-e="${esc(e)}" style="font-size:18px;padding:6px 10px">${esc(e)}</button>`).join('')}</div></div>
  <div class="btns" style="grid-template-columns:${canDel ? '1fr 2fr' : '1fr'}">${canDel ? '<button class="btn rd" id="del">🗑</button>' : ''}<button class="btn g" id="sv">Saqlash</button></div>`, () => {
    $$('#ks button').forEach((b) => b.onclick = () => { haptic(); kind = b.dataset.k; $$('#ks button').forEach((x) => x.classList.toggle('on', x === b)); });
    $$('#em button').forEach((b) => b.onclick = () => { haptic(); em = b.dataset.e; $$('#em button').forEach((x) => x.classList.toggle('on', x === b)); });
    $('#sv').onclick = () => {
      const name = $('#cn').value.trim();
      if (!name) return toast('Nomini yozing', true);
      saveDirect($('#sv'), () => api(id ? '/categories/' + id : '/categories', { method: id ? 'PUT' : 'POST', body: { name, icon: em, kind } }).then(() => 'Saqlandi ✓'));
    };
    $('#del') && ($('#del').onclick = () => askDelete(`${esc(c.icon)} ${esc(c.name)}<br><small style="color:var(--muted)">Yozuvlari "${kind === 'income' ? 'Boshqa kirim' : 'Boshqa'}"ga o'tadi</small>`,
      () => api('/categories/' + id, { method: 'DELETE' }).then((r) => (r?.moved ? `O'chirildi · ${r.moved} ta yozuv ko'chdi` : "O'chirildi"))));
  });
}

async function goalEdit() {
  let gd = state.goal;
  if (!gd) { try { gd = await loadGoal(); } catch (e) { return toast(e.message, true); } }
  const g = gd.goal || { name: '', icon: '🎯', target: '' };
  const isNew = !gd.goal;
  let ic = g.icon || '🎯';
  const ICONS = ['🎯', '🖥️', '📱', '🚗', '🏠', '✈️', '💍', '🎓', '💻', '🏍'];
  openSheet(`<h3>${isNew ? 'Yangi maqsad' : 'Maqsadni tahrirlash'}</h3>
  <div class="field"><label>Nomi</label><input class="in" id="gn2" value="${esc(g.name)}" placeholder="PC kompyuter"></div>
  <div class="field"><label>Kerakli summa</label><input class="in" id="gt" value="${esc(g.target)}" inputmode="decimal" placeholder="8 000 000"></div>
  <div class="field"><label>Belgi</label><div class="chips" id="gi">${ICONS.map((e) => `<button type="button" class="chip ${e === ic ? 'on' : ''}" data-e="${e}" style="font-size:18px;padding:6px 10px">${e}</button>`).join('')}</div></div>
  <div class="btns" style="grid-template-columns:${isNew ? '1fr' : '1fr 2fr'}">${isNew ? '' : '<button class="btn rd" id="del">🗑</button>'}<button class="btn g" id="sv">Saqlash</button></div>`, () => {
    $$('#gi button').forEach((b) => b.onclick = () => { haptic(); ic = b.dataset.e; $$('#gi button').forEach((x) => x.classList.toggle('on', x === b)); });
    $('#sv').onclick = () => {
      const name = $('#gn2').value.trim(), target = somOf($('#gt').value);
      if (!name) return toast('Nomini yozing', true);
      if (!target) return toast('Summani yozing', true);
      saveDirect($('#sv'), () => api('/goal', { method: 'PUT', body: { name, icon: ic, target } }).then(() => { state.goal = null; return 'Saqlandi ✓'; }));
    };
    $('#del') && ($('#del').onclick = () => askDelete(`${esc(g.name)} maqsadi va tarixi`, () => api('/goal', { method: 'DELETE' }).then(() => { state.goal = null; return "O'chirildi"; })));
  });
}

function moveEdit(id) {
  const m = state.goal?.moves?.find((x) => x.id === Number(id));
  if (!m) return;
  openSheet(`<h3>${m.dir === 'in' ? "O'tkazmani" : 'Ishlatishni'} tahrirlash</h3>
  <div class="field"><label>Summa</label><input class="in" id="am" value="${esc(m.amount)}" inputmode="decimal"></div>
  <div class="field"><label>Izoh</label><input class="in" id="nt" value="${esc(m.note || '')}"></div>
  <div class="field"><label>Sana</label><input class="in" type="date" id="dt" value="${esc(String(m.date || '').slice(0, 10))}"></div>
  <div class="btns" style="grid-template-columns:1fr 2fr"><button class="btn rd" id="del">🗑</button><button class="btn g" id="sv">Saqlash</button></div>`, () => {
    $('#sv').onclick = () => {
      const amount = somOf($('#am').value);
      if (!amount) return toast('Summani yozing', true);
      saveDirect($('#sv'), () => api('/goal/moves/' + m.id, { method: 'PUT', body: { amount, note: $('#nt').value.trim(), date: $('#dt').value || m.date } }).then(() => { state.goal = null; return 'Saqlandi ✓'; }));
    };
    $('#del').onclick = () => askDelete(`${f(m.amount)}${m.note ? ' · ' + esc(m.note) : ''}`, () => api('/goal/moves/' + m.id, { method: 'DELETE' }).then(() => { state.goal = null; return "O'chirildi"; }));
  });
}

function settingsSheet() {
  const s = state.meta?.settings || {};
  let sd = Number(s.salary_day) || 10, ev = String(s.evening_hour || '21');
  const save = async (body, msg) => {
    try { await api('/settings', { method: 'PUT', body }); hapticOk(); toast(msg); loadMeta().then(() => render()).catch(() => {}); }
    catch (e) { toast(e.message, true); }
  };
  openSheet(`<h3>Sozlamalar</h3>
  <div class="field"><label>Oylik kuni</label>${selBtn('sd', '📅', sd + '-sana')}</div>
  <div class="note">Shu kuni bot "Oylik qancha tushdi?" deb so'raydi, keyin maqsadga qancha o'tkazganingizni so'raydi.</div>
  <div class="field"><label>Kechki eslatma</label>${selBtn('ev', '🌙', ev.padStart(2, '0') + ':00')}</div>
  <div class="note">Agar kun davomida hech narsa yozmagan bo'lsangiz, "Rostdan ham xarajat bo'lmadimi?" deb so'raydi.</div>
  <button class="btn gh wide" id="ex">📊 Excel'ni botga yuborish</button>`, () => {
    $('#sd').onclick = async () => {
      const v = await pick('Oylik kuni', Array.from({ length: 28 }, (_, i) => ({ v: i + 1, i: '📅', t: `${i + 1}-sana` })), sd);
      if (v) { sd = Number(v); setSel('sd', '📅', sd + '-sana'); save({ salary_day: String(sd) }, 'Oylik kuni saqlandi ✓'); }
    };
    $('#ev').onclick = async () => {
      const v = await pick('Kechki eslatma', ['20', '21', '22', '23'].map((x) => ({ v: x, i: '🌙', t: x + ':00' })), ev);
      if (v) { ev = v; setSel('ev', '🌙', v + ':00'); save({ evening_hour: v }, 'Eslatma vaqti saqlandi ✓'); }
    };
    $('#ex').onclick = async () => {
      const b = $('#ex'); b.disabled = true; toast('Tayyorlanmoqda...');
      try { await api('/export', { method: 'POST' }); hapticOk(); toast('Excel botga yuborildi ✓'); } catch (e) { toast(e.message, true); }
      b.disabled = false;
    };
  });
}

// ================= Ovoz bilan yozish =================
const NO_MIC = 'Botga ovozli xabar yuboring 🎙';
let stopMic = null;
function pickMime() {
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4'];
  return list.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}
function bindMic(btn) {
  if (!btn) return;
  let rec = null, stream = null, chunks = [], held = false, started = 0, busy = false, maxT, cancelled = false;
  const pv = () => $('#pv');
  const setHint = (h) => { if (pv()) pv().innerHTML = h; };
  const cleanup = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; rec = null; btn.classList.remove('rec'); clearTimeout(maxT); };
  stopMic = () => { cancelled = true; held = false; try { if (rec?.state === 'recording') rec.stop(); } catch {} cleanup(); };

  const start = async (e) => {
    e.preventDefault();
    if (busy || rec) return;
    held = true; cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { held = false; return toast(NO_MIC, true); }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { held = false; cleanup(); return toast(NO_MIC, true); }
    if (!held) { cleanup(); return setHint("🎙 Tugmani <b>bosib turing</b>, gapirib bo'lgach qo'yib yuboring"); }
    try { const mime = pickMime(); rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
    catch { cleanup(); return toast(NO_MIC, true); }
    chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
    rec.onstop = () => { if (!cancelled) send(rec?.mimeType || 'audio/webm'); };
    rec.start();
    started = Date.now();
    btn.classList.add('rec'); haptic('medium');
    setHint("🔴 Yozilmoqda... qo'yib yuborsangiz yuboriladi");
    maxT = setTimeout(stop, 60000);
  };
  const stop = () => { held = false; if (!rec || rec.state !== 'recording') return; rec.stop(); };
  const send = async (mime) => {
    const dur = Date.now() - started;
    const blob = new Blob(chunks, { type: (mime || 'audio/webm').split(';')[0] });
    cleanup();
    if (dur < 600 || blob.size < 1000) return setHint('🎙 Juda qisqa. <b>Bosib turing</b> va gapiring');
    busy = true; btn.classList.add('busy'); setHint('⏳ Tushunyapman...');
    try {
      const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm', 'X-Init-Data': tg?.initData || '' }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Xato ' + r.status);
      if (!j.text) return setHint("🎙 Hech narsa eshitilmadi. Qayta urinib ko'ring");
      toast(`🎙 «${j.text}»`);
      applyVoice(j.parsed, j.text);
    } catch (err) {
      setHint('Summa va izoh yozing yoki 🎙 bosib gapiring'); toast(err.message, true);
    } finally { busy = false; btn.classList.remove('busy'); }
  };
  btn.addEventListener('pointerdown', start);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

async function applyVoice(p) {
  if (!p || p.kind === 'unknown') return toast("Tushunmadim 🤔 Summa va nimaga ekanini ayting", true);
  haptic('medium');
  const amtStr = p.amount ? (p.currency === 'USD' ? `${p.amount}$` : String(p.amount)) : '';
  if (p.kind === 'tx') {
    const t = p.type === 'income' ? 'income' : 'expense';
    return entry(t, null, { text: `${amtStr}${p.note ? ' ' + p.note : ''}`.trim(), cat: p.category_id || null, manual: !!p.category_id });
  }
  if (p.kind === 'debt') {
    if (p.action === 'repay' || p.action === 'return') {
      try {
        const d = await api('/debts/people');
        const key = normKey(p.person);
        const hit = d.people.find((x) => x.key === key) || d.people.find((x) => key && x.key.includes(key));
        if (hit) return personSheet(hit.key);
      } catch {}
      return toast(`"${p.person || '?'}" bo'yicha qarz topilmadi`, true);
    }
    return entry('debt', null, { dir: p.action === 'give' ? 'gave' : 'took', name: p.person || '', amount: amtStr, reason: p.reason || p.note || '', due: p.due || '' });
  }
  if (p.kind === 'goal') return entry('goal', p.dir === 'out' ? 'out' : 'in', { amount: amtStr, note: p.note || '' });
  if (p.kind === 'salary') return salarySheet(state.meta?.month, amtStr);
  if (p.kind === 'edit_last') return toast('Oxirgi yozuvni tahrirlash uchun botda /edit ishlating');
  return toast('Tushunmadim 🤔', true);
}

// ================= Harakatlar =================
const ACT = {
  entry: (t, a) => entry(t || 'expense', a),
  alltx: () => allTx(),
  salary: () => salarySheet(state.meta?.month),
  saledit: (k) => salarySheet(k),
  settings: () => settingsSheet(),
  theme: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  how: () => howSheet(),
  tx: (id) => txEdit(Number(id)),
  recpay: (id) => recPay(id),
  recedit: (id) => recSheet(Number(id)),
  recadd: () => recSheet(),
  catedit: (id) => catSheet(Number(id)),
  catadd: () => catSheet(),
  person: (...k) => personSheet(k.join(':')),
  debtpay: (id) => debtPay(id),
  debtedit: (id) => debtEdit(id),
  debtdel: (id) => {
    const d = debtOf(id); if (!d) return;
    const key = state.person.key;
    askDelete(`${esc(state.person.name)} · ${f(d.amount)}${d.reason ? ' · ' + esc(d.reason) : ''}`, () => api('/debts/' + d.id, { method: 'DELETE' }).then(() => "O'chirildi"), () => personSheet(key));
  },
  paydel: (id, pid) => {
    const d = debtOf(id); if (!d) return;
    const x = d.pays.find((y) => y.id === Number(pid));
    const key = state.person.key;
    askDelete(`${d.direction === 'took' ? 'Qaytardim' : 'Qaytdi'} · ${f(x?.amount)} · ${hd(x?.created_at)}`, () => api(`/debts/${d.id}/pay/${pid}`, { method: 'DELETE' }).then(() => "To'lov o'chirildi"), () => personSheet(key));
  },
  dfilter: (v) => { state.debtF = v; renderDebts().catch((e) => toast(e.message, true)); },
  per: (v) => { state.per = v; renderRep().catch((e) => toast(e.message, true)); },
  month: (k) => monthSheet(k),
  goaledit: () => goalEdit(),
  moveedit: (id) => moveEdit(id),
};
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const [a, ...args] = el.dataset.act.split(':');
  if (!ACT[a]) return;
  e.preventDefault(); e.stopPropagation(); haptic();
  try { await ACT[a](...args); } catch (err) { toast(err.message, true); }
}, true);

// ================= Start =================
(async () => {
  try { await loadMeta(); await render('home'); }
  catch (e) { $('#s-home').innerHTML = errCard(e); }
})();
