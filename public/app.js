// ================= Asosiy =================
const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); }

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = (n) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const money = (n, cur = 'UZS') => (cur === 'USD' ? '$' + (Math.round(n * 100) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : fmt(n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const haptic = (t = 'light') => { try { tg?.HapticFeedback?.impactOccurred(t); } catch {} };
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const hDate = (s) => { if (!s) return ''; const [, m, d] = s.slice(0, 10).split('-').map(Number); return `${d}-${MONTHS[m - 1]}`; };
const hTime = (s) => {
  const d = new Date(s.replace(' ', 'T')), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay) return s.slice(11, 16);
  if (d.toDateString() === y.toDateString()) return 'Kecha';
  return `${d.getDate()}-${MONTHS[d.getMonth()].slice(0, 3)}`;
};

const state = { screen: 'home', meta: null, period: 'month', debtFilter: 'all' };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Init-Data': tg?.initData || '' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Xato ' + r.status);
  return j;
}

let toastT;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.classList.toggle('err', err); t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
  if (err) { try { tg?.HapticFeedback?.notificationOccurred('error'); } catch {} }
}

// ================= Tema =================
const moon = '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
const sun = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $('#themeIc').innerHTML = t === 'dark' ? sun : moon;
  const bg = t === 'dark' ? '#05080a' : '#f3f7f1';
  $('meta[name=theme-color]').content = bg;
  try { tg?.setHeaderColor?.(bg); tg?.setBackgroundColor?.(bg); } catch {}
  try { localStorage.setItem('hb-theme', t); } catch {}
}
let saved = null; try { saved = localStorage.getItem('hb-theme'); } catch {}
setTheme(saved || (tg?.colorScheme === 'dark' ? 'dark' : 'light'));
$('#themeBtn').onclick = () => { haptic(); setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); };

const user = tg?.initDataUnsafe?.user;
if (user) { $('#ava').textContent = (user.first_name || 'H')[0].toUpperCase(); }
const hr = new Date().getHours();
$('#greet').textContent = (hr < 12 ? 'Xayrli tong' : hr < 18 ? 'Xayrli kun' : 'Xayrli kech') + (user?.first_name ? `, ${user.first_name}` : '') + ' 👋';

// ================= Navigatsiya =================
$$('.nb').forEach((b) => b.onclick = () => { haptic(); show(b.dataset.s); });
async function show(s) {
  state.screen = s;
  $$('.nb').forEach((x) => x.classList.toggle('on', x.dataset.s === s));
  $$('.screen').forEach((x) => x.classList.toggle('on', x.id === 's-' + s));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  await render(s);
}
async function render(s = state.screen) {
  try {
    if (s === 'home') await renderHome();
    if (s === 'debt') await renderDebts();
    if (s === 'rep') await renderReport();
    if (s === 'plan') await renderPlan();
  } catch (e) {
    $('#s-' + s).innerHTML = `<div class="glass empty"><div class="e">⚠️</div>${esc(e.message)}</div>`;
  }
}
async function loadMeta() { state.meta = await api('/meta'); }
async function refresh() { await loadMeta().catch(() => {}); await render(); }

const cats = (kind) => state.meta.categories.filter((c) => c.kind === kind);
const wallets = () => state.meta.wallets;
const defWallet = () => wallets().find((w) => w.is_default) || wallets()[0];

// ================= Asosiy sahifa =================
function txRow(t, del = false) {
  const plus = t.sign > 0;
  const neutral = ['transfer_in', 'transfer_out', 'adjust_plus', 'adjust_minus', 'xazna_in', 'xazna_out'].includes(t.type);
  return `<div class="row">
    <div class="ri">${esc(t.icon || '•')}</div>
    <div class="rt"><b>${esc(t.title || '')}</b><small>${esc([t.note, t.wallet_name].filter(Boolean).join(' · '))}</small></div>
    <div class="amt num ${plus ? 'p' : ''} ${neutral ? 'n' : ''}">${plus ? '+' : '−'}${money(t.amount, t.currency)}<small>${hTime(t.created_at)}</small></div>
    ${del ? `<button class="x" data-act="tx-del" data-id="${t.id}">✕</button>` : ''}
  </div>`;
}

async function renderHome() {
  const d = await api('/dashboard');
  const p = d.plan, x = d.xazna;
  const neg = p.todayLeft < 0;
  const ring = 238.8 * (1 - Math.min(100, p.usedPct) / 100);
  $('#s-home').innerHTML = `
  ${!p.incomeBase ? `<div class="glass tip setup" data-act="settings"><div class="ti">⚙️</div><p><b>Boshlash uchun</b> oylik summangiz va xazna foizini kiriting — kunlik limit shundan hisoblanadi. Bosing →</p></div>` : ''}
  <div class="hero ${neg ? 'neg' : ''}">
    <div class="hero-in">
      <div>
        <div class="lbl">${neg ? 'Bugun limitdan oshding' : 'Bugun ishlatishing mumkin'}</div>
        <div class="big num">${neg ? '−' : ''}${fmt(Math.abs(p.todayLeft))}<span>so'm</span></div>
        <div class="sub">Kunlik limit ${fmt(p.dailyLimit)} · qolgan ${p.daysLeft} kun</div>
      </div>
      <div class="ring">
        <svg width="92" height="92"><circle cx="46" cy="46" r="38" stroke="rgba(255,255,255,.2)" stroke-width="9" fill="none"/><circle cx="46" cy="46" r="38" stroke="#fdba74" stroke-width="9" fill="none" stroke-linecap="round" stroke-dasharray="238.8" stroke-dashoffset="${ring}" style="transition:stroke-dashoffset 1s"/></svg>
        <div class="c"><div><b>${p.usedPct}%</b>sarflandi</div></div>
      </div>
    </div>
    <div class="hero-foot">
      <div class="pill"><small>Oy oxirigacha erkin</small><b class="num">${fmt(p.monthLeft)}</b></div>
      <div class="pill"><small>Seriya</small><b>${p.streak ? '🔥 ' + p.streak + ' kun' : '—'}</b></div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-h"><h3>Xazna</h3><a data-act="settings">Sozlash</a></div>
    <div class="glass xazna">
      <div class="xz-top">
        <div class="xz-ic">🏦</div>
        <div><small>Yig'ilgan</small><b class="num">${fmt(x.balance)} so'm</b></div>
        <span class="badge">${x.monthIn >= 0 ? '+' : '−'}${fmt(Math.abs(x.monthIn))} bu oy</span>
      </div>
      ${x.goal_amount ? `<div class="goal">
        <div class="goal-row"><span>🎯 Maqsad: <b>${esc(x.goal_name || 'Maqsad')}</b></span><span><b>${x.goal_pct}%</b> · ${fmt(x.goal_amount)}</span></div>
        <div class="bar"><i style="width:${Math.max(2, x.goal_pct)}%"></i></div>
      </div>` : ''}
      <div class="calc">
        <h4>Qancha ishlatasan — hisob</h4>
        <div class="cl"><span class="m">Kirim ${p.actualIncome >= p.expected ? '(haqiqiy)' : '(kutilgan oylik)'}</span><span class="num pos">${fmt(p.incomeBase)}</span></div>
        <div class="cl"><span class="m">− Xaznaga (${p.xaznaPct}%)</span><span class="num neg">${fmt(p.xaznaPlan)}</span></div>
        <div class="cl"><span class="m">− Majburiy to'lovlar</span><span class="num neg">${fmt(p.mandatory)}</span></div>
        <div class="cl"><span class="m">− Qarz qaytarish</span><span class="num neg">${fmt(p.debtPlan)}</span></div>
        <div class="cl total"><span>Oylik erkin pul</span><span class="num">${fmt(p.free)}</span></div>
        <div class="cl"><span class="m">Sarflandi</span><span class="num neg">${fmt(p.spentMonth)}</span></div>
        <div class="cl daily"><span>Qolgan ${fmt(p.monthLeft)} ÷ ${p.daysLeft} kun</span><span class="num">≈ ${fmt(p.dailyLimit)}</span></div>
      </div>
      <div class="xz-btns">
        <button class="btn o" data-act="entry" data-type="xazna">+ Xaznaga</button>
        <button class="btn ghost" data-act="entry" data-type="xazna" data-dir="out">Xaznadan olish</button>
      </div>
    </div>
  </div>

  <div class="sec">
    <div class="quick">
      <div class="glass q" data-act="entry" data-type="income"><div class="qi g">＋</div><small>Kirim</small></div>
      <div class="glass q" data-act="entry" data-type="expense"><div class="qi o">−</div><small>Chiqim</small></div>
      <div class="glass q" data-act="entry" data-type="debt" data-dir="took"><div class="qi o">↙</div><small>Qarz oldim</small></div>
      <div class="glass q" data-act="entry" data-type="debt" data-dir="gave"><div class="qi g">↗</div><small>Qarz berdim</small></div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-h"><h3>Hamyonlar</h3><a data-act="transfer">O'tkazma</a></div>
    <div class="wallets">
      ${d.wallets.map((w) => `<div class="glass w" data-act="wallet" data-id="${w.id}">${w.is_default ? '<span class="def">asosiy</span>' : ''}<div class="wi">${esc(w.icon)}</div><small>${esc(w.name)}</small><b class="num">${money(w.balance, w.currency)}</b></div>`).join('')}
      <div class="glass w add" data-act="wallet-add">+</div>
    </div>
  </div>

  ${d.tips.length ? `<div class="sec tips">${d.tips.slice(0, 2).map((t) => `<div class="glass tip"><div class="ti">✨</div><p>${t}</p></div>`).join('')}</div>` : ''}

  <div class="sec">
    <div class="sec-h"><h3>Oxirgi yozuvlar</h3><a data-act="all-tx">Hammasi</a></div>
    <div class="glass list">
      ${d.recent.length ? d.recent.map((t) => txRow(t)).join('') : `<div class="empty"><div class="e">📝</div>Hali yozuv yo'q. Pastdagi <b>+</b> ni bosing yoki botga <b>-25000 ovqat</b> deb yozing.</div>`}
    </div>
  </div>`;
}

// ================= Qarzlar =================
async function renderDebts() {
  const list = await api('/debts');
  const open = list.filter((d) => !d.closed);
  const took = open.filter((d) => d.direction === 'took').reduce((s, d) => s + d.remaining, 0);
  const gave = open.filter((d) => d.direction === 'gave').reduce((s, d) => s + d.remaining, 0);
  const f = state.debtFilter;
  const shown = list.filter((d) => f === 'all' ? true : f === 'closed' ? d.closed : !d.closed && d.direction === f);
  const colors = ['#f97316,#fbbf24', '#16a34a,#22c55e', '#0f9f6e,#34d399', '#ea580c,#fb923c', '#15803d,#4ade80'];
  const card = (d, i) => {
    const pct = d.amount ? Math.round((d.paid / d.amount) * 100) : 0;
    let tag = '';
    if (d.closed) tag = '<span class="tag gr">Yopilgan</span>';
    else if (d.days != null) tag = d.days < 0 ? `<span class="tag r">${-d.days} kun o'tdi</span>` : d.days === 0 ? '<span class="tag r">Bugun</span>' : d.days <= 7 ? `<span class="tag o">${d.days} kun qoldi</span>` : `<span class="tag g">${hDate(d.due_date)}</span>`;
    const took = d.direction === 'took';
    return `<div class="glass debt ${d.closed ? 'closed' : ''}">
      <div class="dt"><div class="dav" style="background:linear-gradient(135deg,${colors[i % colors.length]})">${esc(d.person[0]?.toUpperCase() || '?')}</div>
        <div class="rt"><b>${esc(d.person)}</b><small>${took ? 'Qarz oldim' : 'Qarz berdim'} · ${fmt(d.amount)}</small></div>${tag}</div>
      <div class="dm"><span>${took ? 'Qaytardim' : 'Qaytdi'}: <b class="num">${fmt(d.paid)}</b></span><span>Qoldi: <b class="num">${fmt(d.remaining)}</b></span></div>
      <div class="bar ${took ? '' : 'g'}"><i style="width:${Math.max(2, pct)}%"></i></div>
      <div class="dbtns">
        ${!d.closed ? `<button class="btn ${took ? 'o' : 'g'}" data-act="debt-pay" data-id="${d.id}">${took ? 'Qaytardim' : 'Pul qaytdi'}</button>` : ''}
        <button class="btn ghost" data-act="debt-del" data-id="${d.id}">O'chirish</button>
      </div>
    </div>`;
  };
  $('#s-debt').innerHTML = `
    <div class="title">Qarzlar</div>
    <div class="two">
      <div class="glass sum o"><div class="ar">↙</div><small>Men qarzdorman</small><b class="num">${fmt(took)}</b></div>
      <div class="glass sum g"><div class="ar">↗</div><small>Menga qarzdor</small><b class="num">${fmt(gave)}</b></div>
    </div>
    <div class="glass seg" style="margin-top:14px">
      ${[['all', 'Hammasi'], ['took', 'Olganlarim'], ['gave', 'Berganlarim'], ['closed', 'Yopilgan']].map(([v, t]) => `<button data-act="dfilter" data-v="${v}" class="${f === v ? 'on' : ''}">${t}</button>`).join('')}
    </div>
    ${shown.length ? shown.map(card).join('') : `<div class="glass empty"><div class="e">🤝</div>Qarz yo'q</div>`}
    <div class="two mt">
      <button class="btn o" data-act="entry" data-type="debt" data-dir="took">+ Qarz oldim</button>
      <button class="btn g" data-act="entry" data-type="debt" data-dir="gave">+ Qarz berdim</button>
    </div>`;
}

// ================= Hisobot =================
const PALETTE = ['var(--green)', 'var(--orange)', '#fbbf24', 'var(--green2)', '#a3e635', '#fb7185', '#38bdf8', '#c084fc', 'var(--soft)'];
async function renderReport() {
  const r = await api('/report?period=' + state.period);
  let acc = 0;
  const top = r.byCat.slice(0, 8);
  const rest = r.byCat.slice(8).reduce((s, c) => s + c.total, 0);
  if (rest) top.push({ name: 'Boshqalar', icon: '…', total: rest, pct: Math.round((rest / r.expense) * 100) });
  const stops = top.map((c, i) => { const a = acc; acc += (c.total / (r.expense || 1)) * 100; return `${PALETTE[i % PALETTE.length]} ${a}% ${acc}%`; }).join(',');
  const max = Math.max(1, ...r.series.map((s) => s.value), r.limitLine || 0);
  const ch = (v, goodDown) => v == null ? '' : `<div class="tr" style="color:${(goodDown ? v <= 0 : v >= 0) ? 'var(--green)' : 'var(--orange)'}">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}% oldingi davrga</div>`;
  const big = (n) => n >= 1e6 ? (Math.round(n / 1e5) / 10) + ' mln' : fmt(n);
  $('#s-rep').innerHTML = `
    <div class="title">Hisobot</div>
    <div class="chips" style="margin-bottom:14px">
      ${[['day', 'Bugun'], ['week', 'Hafta'], ['month', 'Oy'], ['year', 'Yil']].map(([v, t]) => `<button class="chip ${state.period === v ? 'on' : ''}" data-act="period" data-v="${v}">${t}</button>`).join('')}
    </div>
    <div class="two">
      <div class="glass kv"><small>Kirim</small><b class="num" style="color:var(--green)">${fmt(r.income)}</b>${ch(r.incomeChange, false)}</div>
      <div class="glass kv"><small>Chiqim</small><b class="num" style="color:var(--orange)">${fmt(r.expense)}</b>${ch(r.expenseChange, true)}</div>
    </div>
    <div class="sec">
      <div class="sec-h"><h3>Pul nimaga ketdi</h3></div>
      ${r.expense ? `<div class="glass donutwrap">
        <div class="donut" style="background:conic-gradient(${stops})"><div class="dc"><div><b class="num">${big(r.expense)}</b>chiqim</div></div></div>
        <div class="legend">${top.map((c, i) => `<div class="lg"><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(c.icon || '')} ${esc(c.name || 'Boshqa')}<span>${c.pct}%</span></div>`).join('')}</div>
      </div>` : `<div class="glass empty"><div class="e">📊</div>Bu davrda chiqim yo'q</div>`}
    </div>
    <div class="sec">
      <div class="sec-h"><h3>${state.period === 'year' ? 'Oylar' : state.period === 'month' ? 'Kunlar' : 'Oxirgi 7 kun'}</h3>${r.limitLine ? `<a>O'rtacha limit ${big(r.limitLine)}</a>` : ''}</div>
      <div class="glass bars">
        <div class="bc ${r.series.length > 12 ? 'many' : ''}">
          ${r.limitLine ? `<div class="limit" style="bottom:calc(${(r.limitLine / max) * 100}% * .82 + 18px)"><span>limit</span></div>` : ''}
          ${r.series.map((s) => `<div class="b"><i class="${r.limitLine && s.value > r.limitLine ? 'over' : ''} ${s.future ? 'fut' : ''}" style="height:${(s.value / max) * 82}%"></i><small>${s.label}</small></div>`).join('')}
        </div>
      </div>
    </div>
    ${r.byCat.length ? `<div class="sec"><div class="glass list">${r.byCat.map((c) => `<div class="row"><div class="ri">${esc(c.icon || '🏷')}</div><div class="rt"><b>${esc(c.name || 'Boshqa')}</b><small>${c.pct}%</small></div><div class="amt num">${fmt(c.total)}</div></div>`).join('')}</div></div>` : ''}
    <div class="sec"><button class="btn ghost wide" data-act="export">📊 Excel faylni botga yuborish</button></div>`;
}

// ================= Reja =================
async function renderPlan() {
  const d = await api('/plan');
  $('#s-plan').innerHTML = `
    <div class="title">Reja</div>
    <div class="sec-h"><h3>Oylik budjet</h3><a data-act="budget-add">+ Limit</a></div>
    <div class="glass bud">
      ${d.budgets.length ? d.budgets.map((b) => `<div class="bu" data-act="budget-edit" data-id="${b.category_id}">
        <div class="bu-h"><span>${esc(b.icon)} ${esc(b.name)}</span><small class="num">${fmt(b.spent)} / ${fmt(b.monthly_limit)}</small></div>
        <div class="bar ${b.pct >= 80 ? '' : 'g'}"><i style="width:${Math.max(2, Math.min(100, b.pct))}%"></i></div>
        ${b.pct >= 100 ? `<div class="warn">🚨 Limit oshdi (${b.pct}%)</div>` : b.pct >= 80 ? `<div class="warn">⚠ ${b.pct}% ishlatildi</div>` : ''}
      </div>`).join('') : `<div class="empty">Kategoriyalarga oylik limit qo'ying — 80% dan oshsa ogohlantiraman.</div>`}
    </div>

    <div class="sec">
      <div class="sec-h"><h3>Takroriy to'lovlar</h3><a data-act="rec-add">+ Qo'shish</a></div>
      <div class="glass list">
        ${d.recurring.length ? d.recurring.map((r) => `<div class="row">
          <div class="ri">${esc(r.icon)}</div>
          <div class="rt"><b>${esc(r.name)} · ${fmt(r.amount)}</b><small>Har oy · ${r.due_day}-sana${!r.paid && r.days < 0 ? ' · ⚠ kechikdi' : ''}</small></div>
          ${r.paid ? `<button class="paybtn done">✓ To'landi</button>` : `<button class="paybtn" data-act="rec-pay" data-id="${r.id}">To'landi</button>`}
          <button class="x" data-act="rec-del" data-id="${r.id}">✕</button>
        </div>`).join('') : `<div class="empty">Internet, telefon, obunalar... To'lov kunida eslataman.</div>`}
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><h3>Freelance loyihalar</h3><a data-act="proj-add">+ Loyiha</a></div>
      ${d.projects.length ? d.projects.map((p) => {
        const pct = p.price ? Math.round((p.paid / p.price) * 100) : 0;
        const tag = p.status === 'done' ? '<span class="tag g">To\'langan ✓</span>' : p.days != null && p.days < 0 ? `<span class="tag r">To'lov ${-p.days} kun kechikdi</span>` : p.days != null ? `<span class="tag o">${hDate(p.due_date)}</span>` : '<span class="tag g">Jarayonda</span>';
        return `<div class="glass debt ${p.status === 'done' ? 'closed' : ''}">
          <div class="dt"><div class="ri">💻</div><div class="rt"><b>${esc(p.name)}</b><small>${p.client ? esc(p.client) + ' · ' : ''}Narx ${fmt(p.price)}</small></div>${tag}</div>
          <div class="dm"><span>To'langan: <b class="num">${fmt(p.paid)}</b></span><span>Qoldi: <b class="num">${fmt(p.remaining)}</b></span></div>
          <div class="bar g"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i></div>
          <div class="dbtns">
            ${p.status !== 'done' ? `<button class="btn g" data-act="proj-pay" data-id="${p.id}" data-rem="${p.remaining}">To'lov keldi</button>` : ''}
            <button class="btn ghost" data-act="proj-del" data-id="${p.id}">O'chirish</button>
          </div>
        </div>`;
      }).join('') : `<div class="glass empty"><div class="e">💻</div>Loyiha qo'shing: narx, oldindan to'lov, qolgan qism.</div>`}
    </div>
    <div class="glass fx" data-act="rate">💱 CBU kursi: <b>1$ = ${fmt(d.rate)} so'm</b>${d.rate_date ? ' · ' + esc(d.rate_date) : ''} · yangilash</div>`;
}

// ================= Pastki oyna (sheet) =================
function openSheet(html, mount) {
  $('#sheetBody').innerHTML = html;
  $('#sheet').classList.add('on'); $('#scrim').classList.add('on');
  mount?.($('#sheet'));
}
function closeSheet() { $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); }
$('#scrim').onclick = closeSheet;
tg?.BackButton?.onClick?.(closeSheet);

function chipsGroup(name, options, value, scroll = false) {
  return `<div class="chips ${scroll ? 'scroll' : ''}" data-name="${name}">${options.map((o) => `<button type="button" class="chip ${String(o.v) === String(value) ? 'on' : ''}" data-v="${esc(o.v)}">${esc(o.t)}</button>`).join('')}</div>`;
}
function bindChips(root, onChange) {
  $$('.chips[data-name]', root).forEach((g) => g.addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    haptic(); $$('.chip', g).forEach((x) => x.classList.remove('on')); b.classList.add('on');
    onChange?.(g.dataset.name, b.dataset.v);
  }));
}
const chipVal = (root, name) => $(`.chips[data-name="${name}"] .chip.on`, root)?.dataset.v ?? '';
const walletOpts = () => wallets().map((w) => ({ v: w.id, t: `${w.icon} ${w.name}` }));

function fieldHtml(f) {
  if (f.type === 'chips') return `<div class="field"><label>${f.label}</label>${chipsGroup(f.name, f.options, f.value, f.scroll)}</div>`;
  if (f.type === 'select') return `<div class="field"><label>${f.label}</label><select name="${f.name}">${f.options.map((o) => `<option value="${esc(o.v)}" ${String(o.v) === String(f.value) ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select></div>`;
  return `<div class="field"><label>${f.label}</label><input name="${f.name}" type="${f.type || 'text'}" ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} placeholder="${esc(f.placeholder || '')}" value="${esc(f.value ?? '')}" autocomplete="off"></div>`;
}

// Umumiy forma
function formSheet(title, fields, onSubmit, { submit = 'Saqlash', note = '' } = {}) {
  openSheet(`<h3>${title}</h3>${note ? `<div class="sub-note">${note}</div>` : ''}<form id="gf">${fields.map(fieldHtml).join('')}<button class="btn g wide" type="submit">${submit}</button></form>`, (sh) => {
    bindChips(sh);
    $('#gf').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', e.target); btn.disabled = true;
      const data = Object.fromEntries(new FormData(e.target));
      $$('.chips[data-name]', sh).forEach((g) => { data[g.dataset.name] = chipVal(sh, g.dataset.name); });
      try { const msg = await onSubmit(data); closeSheet(); toast(msg || 'Saqlandi ✓'); haptic('medium'); refresh(); }
      catch (err) { toast(err.message, true); btn.disabled = false; }
    };
  });
}

// ================= Yangi yozuv =================
const TYPES = [['expense', 'Chiqim'], ['income', 'Kirim'], ['debt', 'Qarz'], ['xazna', 'Xazna']];
function entrySheet(type = 'expense', dir) {
  openSheet(`<div class="sh-h"><h3>Yangi yozuv</h3><button type="button" class="mic" id="micBtn" aria-label="Ovoz bilan yozish" title="Bosib turing va gapiring"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button></div>
    <div class="mic-hint" id="micHint">🎙 Bosib turing va gapiring: <b>"tushlikka o'ttiz ming"</b></div>
    <div class="glass seg" id="tseg">${TYPES.map(([v, t]) => `<button type="button" data-t="${v}" class="${v === type ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div id="ebody"></div>`, () => {
    $$('#tseg button').forEach((b) => b.onclick = () => { haptic(); $$('#tseg button').forEach((x) => x.classList.toggle('on', x === b)); entryBody(b.dataset.t); });
    entryBody(type, dir);
    bindMic($('#micBtn'));
  });
}

// ================= Ovoz bilan yozish =================
const NO_MIC = 'Botga ovozli xabar yuboring 🎙';
function pickMime() {
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4'];
  return list.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}
function bindMic(btn) {
  if (!btn) return;
  let rec = null, stream = null, chunks = [], held = false, started = 0, busy = false, maxT;
  const hint = $('#micHint');
  const setHint = (h) => { if (hint) hint.innerHTML = h; };
  const cleanup = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; rec = null; btn.classList.remove('rec'); clearTimeout(maxT); };

  const start = async (e) => {
    e.preventDefault();
    if (busy || rec) return;
    held = true;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { held = false; return toast(NO_MIC, true); }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch { held = false; cleanup(); return toast(NO_MIC, true); }
    if (!held) { cleanup(); return setHint('🎙 Tugmani <b>bosib turing</b>, gapirib bo\'lgach qo\'yib yuboring'); }
    try {
      const mime = pickMime();
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch { cleanup(); return toast(NO_MIC, true); }
    chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
    rec.onstop = () => send(rec?.mimeType || 'audio/webm');
    rec.start();
    started = Date.now();
    btn.classList.add('rec'); haptic('medium');
    setHint('🔴 Yozilmoqda... qo\'yib yuborsangiz yuboriladi');
    maxT = setTimeout(stop, 60000);
  };
  const stop = () => {
    held = false;
    if (!rec || rec.state !== 'recording') return;
    rec.stop();
  };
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
      if (!j.text) { setHint('🎙 Hech narsa eshitilmadi. Qayta urinib ko\'ring'); return; }
      setHint(`🎙 «${esc(j.text)}»`);
      applyVoice(j.parsed);
    } catch (err) {
      setHint('🎙 Bosib turing va gapiring'); toast(err.message, true);
    } finally { busy = false; btn.classList.remove('busy'); }
  };

  btn.addEventListener('pointerdown', start);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

function selectChip(root, name, v) {
  const g = $(`.chips[data-name="${name}"]`, root);
  if (!g) return;
  $$('.chip', g).forEach((c) => c.classList.toggle('on', String(c.dataset.v) === String(v)));
}
function applyVoice(p) {
  if (!p || p.kind === 'unknown') return toast('Tushunmadim 🤔 Summa va nimaga ekanini ayting', true);
  const tab = p.kind === 'tx' ? p.type : p.kind;
  if (p.kind === 'debt' && (p.action === 'repay' || p.action === 'return')) return voiceDebtPay(p);
  $$('#tseg button').find((b) => b.dataset.t === tab)?.click();
  const body = $('#ebody');
  const amountStr = p.currency === 'USD' ? `${p.amount}$` : String(p.amount);
  if (p.kind === 'tx') {
    const q = $('#q', body);
    q.value = `${amountStr}${p.note ? ' ' + p.note : ''}`;
    // chip'ni "bosamiz" — qo'lda tanlangandek bo'ladi, avtomatik parse uni almashtirmaydi
    const chip = p.category_id && $(`.chips[data-name="cat"] .chip[data-v="${p.category_id}"]`, body);
    if (chip) { chip.click(); chip.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    const plus = p.type === 'income';
    const c = state.meta.categories.find((x) => x.id === p.category_id);
    $('#parse').innerHTML = `${plus ? 'Kirim' : 'Chiqim'}: <b class="${plus ? 'p' : 'm'}">${plus ? '+' : '−'}${money(p.amount, p.currency)}${p.currency === 'USD' ? '' : " so'm"}</b>${c ? ` · ${esc(c.icon)} ${esc(c.name)}` : ''} · <i>Saqlash</i>ni bosing`;
  } else if (p.kind === 'debt') {
    selectChip(body, 'direction', p.action === 'give' ? 'gave' : 'took');
    if (p.person) $('input[name=person]', body).value = p.person;
    $('input[name=amount]', body).value = amountStr;
    if (p.due) $('input[name=due_date]', body).value = p.due;
  } else if (p.kind === 'xazna') {
    selectChip(body, 'dir', p.dir === 'out' ? 'out' : 'in');
    $('input[name=amount]', body).value = amountStr;
    if (p.note) $('input[name=note]', body).value = p.note;
  }
  haptic('medium');
}

async function voiceDebtPay(p) {
  const dir = p.action === 'repay' ? 'took' : 'gave';
  const low = (s) => String(s || '').toLowerCase();
  const list = await api('/debts').catch(() => []);
  const d = list.find((x) => !x.closed && x.direction === dir && low(x.person).includes(low(p.person)));
  if (!d) return toast(`"${p.person || '?'}" bo'yicha ochiq qarz topilmadi`, true);
  formSheet(dir === 'took' ? `Qarzni qaytardim · ${esc(d.person)}` : `Qarz qaytdi · ${esc(d.person)}`, [
    { name: 'amount', label: `Summa (qoldiq ${fmt(d.remaining)})`, value: p.currency === 'USD' ? `${p.amount}$` : p.amount, inputmode: 'decimal' },
    { type: 'chips', name: 'wallet_id', label: 'Hamyon', value: defWallet()?.id, options: walletOpts(), scroll: true },
  ], async (f) => {
    const r = await api(`/debts/${d.id}/pay`, { method: 'POST', body: { amount: f.amount || null, wallet_id: Number(f.wallet_id) || null } });
    return r.debt.closed ? 'Qarz to\'liq yopildi 🎉' : `Qoldi: ${fmt(r.debt.remaining)} so'm`;
  });
}

function entryBody(type, dir) {
  const body = $('#ebody');
  const dw = defWallet()?.id;
  if (type === 'expense' || type === 'income') {
    const ph = type === 'expense' ? '25000 ovqat' : '3 500 000 oylik';
    body.innerHTML = `
      <div class="inp"><input id="q" placeholder="${ph}" autocomplete="off" inputmode="text"></div>
      <div class="parse" id="parse">Summa + izoh yozing: <b>25k taksi</b>, <b>300$ oylik</b></div>
      <div class="field"><label>Kategoriya</label>${chipsGroup('cat', cats(type).map((c) => ({ v: c.id, t: `${c.icon} ${c.name}` })), '', true)}</div>
      <div class="field"><label>Hamyon</label>${chipsGroup('wallet', walletOpts(), dw, true)}</div>
      <button class="btn g wide" id="save">Saqlash</button>`;
    let manualCat = false, timer;
    bindChips(body, (n) => { if (n === 'cat') manualCat = true; });
    const q = $('#q', body);
    setTimeout(() => q.focus(), 300);
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!q.value.trim()) { $('#parse').innerHTML = 'Summa + izoh yozing'; return; }
        try {
          const r = await api('/parse', { method: 'POST', body: { text: q.value, type } });
          if (!r.ok) { $('#parse').textContent = 'Summani tushunmadim…'; return; }
          const plus = r.type === 'income';
          $('#parse').innerHTML = `${plus ? 'Kirim' : 'Chiqim'}: <b class="${plus ? 'p' : 'm'}">${plus ? '+' : '−'}${money(r.amount, r.currency)}${r.currency === 'USD' ? '' : " so'm"}</b> · ${esc(r.category.icon)} ${esc(r.category.name)}`;
          if (!manualCat && r.type === type) {
            $$('.chips[data-name="cat"] .chip', body).forEach((c) => c.classList.toggle('on', Number(c.dataset.v) === r.category_id));
          }
        } catch {}
      }, 250);
    };
    const save = async () => {
      if (!q.value.trim()) return toast('Summani yozing', true);
      $('#save').disabled = true;
      try {
        const r = await api('/tx', { method: 'POST', body: { text: q.value, type, category_id: Number(chipVal(body, 'cat')) || null, wallet_id: Number(chipVal(body, 'wallet')) || null } });
        closeSheet(); haptic('medium');
        toast(r.alert || (r.tx.type === 'income' ? 'Kirim yozildi ✓' : 'Chiqim yozildi ✓'), false);
        refresh();
      } catch (e) { toast(e.message, true); $('#save').disabled = false; }
    };
    $('#save').onclick = save;
    q.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    return;
  }

  if (type === 'debt') {
    body.innerHTML = `<form id="ef">
      ${fieldHtml({ type: 'chips', name: 'direction', label: 'Turi', value: dir || 'took', options: [{ v: 'took', t: '↙ Qarz oldim' }, { v: 'gave', t: '↗ Qarz berdim' }] })}
      ${fieldHtml({ name: 'person', label: 'Kim', placeholder: 'Ism' })}
      ${fieldHtml({ name: 'amount', label: 'Summa', placeholder: '500000 yoki 500k', inputmode: 'decimal' })}
      ${fieldHtml({ name: 'due_date', label: 'Qaytarish muddati (ixtiyoriy)', type: 'date' })}
      ${fieldHtml({ type: 'chips', name: 'wallet_id', label: 'Hamyon', value: dw, options: walletOpts(), scroll: true })}
      ${fieldHtml({ type: 'chips', name: 'affect', label: "Hamyon qoldig'iga ta'sir qilsinmi?", value: '1', options: [{ v: '1', t: 'Ha' }, { v: '0', t: "Yo'q, faqat yozib qo'y" }] })}
      <button class="btn g wide" type="submit">Saqlash</button></form>`;
  } else {
    body.innerHTML = `<form id="ef">
      ${fieldHtml({ type: 'chips', name: 'dir', label: 'Amal', value: dir || 'in', options: [{ v: 'in', t: '🏦 Xaznaga qo\'shish' }, { v: 'out', t: '↩ Xaznadan olish' }] })}
      ${fieldHtml({ name: 'amount', label: 'Summa', placeholder: '200000', inputmode: 'decimal' })}
      ${fieldHtml({ type: 'chips', name: 'wallet_id', label: 'Qaysi hamyondan / hamyonga', value: dw, options: walletOpts(), scroll: true })}
      ${fieldHtml({ name: 'note', label: 'Izoh (ixtiyoriy)', placeholder: 'Noutbuk uchun' })}
      <button class="btn o wide" type="submit">Saqlash</button></form>`;
  }
  bindChips(body);
  $('#ef').onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    $$('.chips[data-name]', body).forEach((g) => { data[g.dataset.name] = chipVal(body, g.dataset.name); });
    data.wallet_id = Number(data.wallet_id) || null;
    try {
      if (type === 'debt') await api('/debts', { method: 'POST', body: { ...data, affect: data.affect !== '0' } });
      else await api('/xazna', { method: 'POST', body: data });
      closeSheet(); haptic('medium'); toast('Saqlandi ✓'); refresh();
    } catch (err) { toast(err.message, true); }
  };
}

// ================= Sozlamalar =================
function settingsSheet() {
  const s = state.meta.settings;
  formSheet('Sozlamalar', [
    { name: 'expected_income', label: "Oylik kirim (kutilgan, so'm)", value: s.expected_income !== '0' ? s.expected_income : '', placeholder: '3 500 000', inputmode: 'numeric' },
    { name: 'salary_day', label: 'Oylik kuni (oyning nechanchi kuni)', value: s.salary_day, type: 'number', inputmode: 'numeric' },
    { name: 'xazna_percent', label: 'Kirimdan xaznaga (%)', value: s.xazna_percent, type: 'number', inputmode: 'numeric' },
    { name: 'xazna_start', label: "Xaznada hozir bor (boshlang'ich)", value: s.xazna_start !== '0' ? s.xazna_start : '', placeholder: '0', inputmode: 'numeric' },
    { name: 'goal_name', label: 'Maqsad nomi', value: s.goal_name, placeholder: 'Noutbuk' },
    { name: 'goal_amount', label: 'Maqsad summasi', value: s.goal_amount !== '0' ? s.goal_amount : '', placeholder: '8 000 000', inputmode: 'numeric' },
  ], async (d) => { await api('/settings', { method: 'PUT', body: d }); return 'Sozlamalar saqlandi ✓'; },
  { note: "Kunlik limit = (kirim − xazna − majburiy to'lovlar − qarz qaytarish − sarflangan) ÷ qolgan kunlar" });
}

// ================= Harakatlar =================
const ACTIONS = {
  settings: () => settingsSheet(),
  entry: (el) => entrySheet(el.dataset.type, el.dataset.dir),
  'all-tx': async () => {
    const list = await api('/tx?limit=100');
    openSheet(`<h3>Barcha yozuvlar</h3><div class="glass list" id="allList">${list.length ? list.map((t) => txRow(t, true)).join('') : '<div class="empty">Yozuv yo\'q</div>'}</div>`);
  },
  'tx-del': async (el) => {
    if (!(await confirm2("Yozuv o'chirilsinmi?"))) return;
    await api('/tx/' + el.dataset.id, { method: 'DELETE' });
    el.closest('.row')?.remove(); toast("O'chirildi"); refresh();
  },
  'wallet-add': () => formSheet('Yangi hamyon', [
    { name: 'name', label: 'Nomi', placeholder: 'Humo karta' },
    { name: 'icon', label: 'Emoji', placeholder: '💳', value: '💳' },
    { type: 'chips', name: 'currency', label: 'Valyuta', value: 'UZS', options: [{ v: 'UZS', t: "So'm" }, { v: 'USD', t: 'Dollar' }] },
  ], async (d) => { await api('/wallets', { method: 'POST', body: d }); return 'Hamyon qo\'shildi ✓'; }),
  wallet: (el) => {
    const w = wallets().find((x) => x.id === Number(el.dataset.id));
    formSheet(`${w.icon} ${esc(w.name)}`, [
      { name: 'balance', label: `Hozirgi qoldiq (${w.currency === 'USD' ? 'dollar' : "so'm"})`, value: w.balance, inputmode: 'decimal' },
      { type: 'chips', name: 'action', label: 'Qo\'shimcha', value: 'none', options: [{ v: 'none', t: '—' }, { v: 'default', t: '⭐ Asosiy qilish' }, { v: 'archive', t: "🗑 O'chirish" }] },
    ], async (d) => {
      if (d.action === 'archive') { await api('/wallets/' + w.id, { method: 'DELETE' }); return "Hamyon o'chirildi"; }
      await api(`/wallets/${w.id}/balance`, { method: 'POST', body: { balance: d.balance } });
      if (d.action === 'default') await api(`/wallets/${w.id}/default`, { method: 'POST' });
      return 'Saqlandi ✓';
    }, { note: "Qoldiqni o'zgartirsangiz, farq \"qoldiq to'g'rilandi\" deb yoziladi (hisobotga kirmaydi)." });
  },
  transfer: () => formSheet("Hamyonlar orasida o'tkazma", [
    { type: 'select', name: 'from', label: 'Qayerdan', value: defWallet()?.id, options: walletOpts() },
    { type: 'select', name: 'to', label: 'Qayerga', value: wallets().find((w) => w.id !== defWallet()?.id)?.id, options: walletOpts() },
    { name: 'amount', label: 'Summa (qayerdan hamyon valyutasida)', placeholder: '100000', inputmode: 'decimal' },
  ], async (d) => { await api('/transfer', { method: 'POST', body: d }); return "O'tkazildi ✓"; }),
  'debt-pay': (el) => {
    formSheet('Qarz to\'lovi', [
      { name: 'amount', label: "Summa (bo'sh qoldirsangiz — hammasi)", placeholder: 'Masalan 200000', inputmode: 'decimal' },
      { type: 'chips', name: 'wallet_id', label: 'Hamyon', value: defWallet()?.id, options: walletOpts(), scroll: true },
    ], async (d) => {
      const r = await api(`/debts/${el.dataset.id}/pay`, { method: 'POST', body: { amount: d.amount || null, wallet_id: Number(d.wallet_id) || null } });
      return r.debt.closed ? 'Qarz to\'liq yopildi 🎉' : `Qoldi: ${fmt(r.debt.remaining)} so'm`;
    });
  },
  'debt-del': async (el) => {
    if (!(await confirm2("Qarz va unga bog'liq yozuvlar o'chirilsinmi?"))) return;
    await api('/debts/' + el.dataset.id, { method: 'DELETE' }); toast("O'chirildi"); refresh();
  },
  dfilter: (el) => { state.debtFilter = el.dataset.v; renderDebts(); },
  period: (el) => { state.period = el.dataset.v; renderReport(); },
  export: async () => { toast('Tayyorlanmoqda...'); await api('/export', { method: 'POST' }); toast('Excel botga yuborildi ✓'); },
  rate: async () => { const r = await api('/rate/refresh', { method: 'POST' }); toast(`1$ = ${fmt(r.rate)} so'm`); refresh(); },
  'budget-add': () => budgetForm(),
  'budget-edit': (el) => budgetForm(Number(el.dataset.id)),
  'rec-add': () => formSheet("Takroriy to'lov", [
    { name: 'name', label: 'Nomi', placeholder: 'Internet' },
    { name: 'amount', label: 'Summa', placeholder: '90000', inputmode: 'decimal' },
    { name: 'day', label: 'Har oyning nechanchi kuni', type: 'number', value: 10, inputmode: 'numeric' },
    { type: 'chips', name: 'category_id', label: 'Kategoriya', value: '', scroll: true, options: cats('expense').map((c) => ({ v: c.id, t: `${c.icon} ${c.name}` })) },
  ], async (d) => { await api('/recurring', { method: 'POST', body: d }); return "Qo'shildi ✓"; }),
  'rec-pay': async (el) => { await api(`/recurring/${el.dataset.id}/pay`, { method: 'POST', body: {} }); haptic('medium'); toast("To'landi ✓"); refresh(); },
  'rec-del': async (el) => { if (!(await confirm2("To'lov o'chirilsinmi?"))) return; await api('/recurring/' + el.dataset.id, { method: 'DELETE' }); refresh(); },
  'proj-add': () => formSheet('Freelance loyiha', [
    { name: 'name', label: 'Loyiha', placeholder: 'Kafe landing' },
    { name: 'client', label: 'Mijoz (ixtiyoriy)', placeholder: 'Kwork / ism' },
    { name: 'price', label: 'Kelishilgan narx', placeholder: '2 500 000 yoki 200$', inputmode: 'decimal' },
    { name: 'due_date', label: "To'lov muddati (ixtiyoriy)", type: 'date' },
  ], async (d) => { await api('/projects', { method: 'POST', body: d }); return "Loyiha qo'shildi ✓"; }),
  'proj-pay': (el) => formSheet("Loyihadan to'lov", [
    { name: 'amount', label: 'Kelgan summa', value: el.dataset.rem, inputmode: 'decimal' },
    { type: 'chips', name: 'wallet_id', label: 'Hamyon', value: defWallet()?.id, options: walletOpts(), scroll: true },
  ], async (d) => { await api(`/projects/${el.dataset.id}/pay`, { method: 'POST', body: { ...d, wallet_id: Number(d.wallet_id) || null } }); return 'Kirim yozildi ✓'; }),
  'proj-del': async (el) => { if (!(await confirm2("Loyiha o'chirilsinmi? (Kirimlar qoladi)"))) return; await api('/projects/' + el.dataset.id, { method: 'DELETE' }); refresh(); },
};

function budgetForm(catId) {
  formSheet('Oylik limit', [
    { type: 'select', name: 'category_id', label: 'Kategoriya', value: catId || cats('expense')[0]?.id, options: cats('expense').map((c) => ({ v: c.id, t: `${c.icon} ${c.name}` })) },
    { name: 'limit', label: "Oylik limit (0 — o'chirish)", placeholder: '800000', inputmode: 'decimal' },
  ], async (d) => { await api('/budgets', { method: 'POST', body: d }); return 'Limit saqlandi ✓'; });
}

function confirm2(msg) {
  if (tg?.showConfirm && tg.platform !== 'unknown') return new Promise((res) => tg.showConfirm(msg, (ok) => res(!!ok)));
  return Promise.resolve(window.confirm(msg));
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  e.preventDefault(); haptic();
  try { await fn(el); } catch (err) { toast(err.message, true); }
});

// ================= Start =================
(async () => {
  try { await loadMeta(); await render('home'); }
  catch (e) {
    $('#s-home').innerHTML = `<div class="glass empty"><div class="e">🔒</div>${esc(e.message)}</div>`;
  }
})();
