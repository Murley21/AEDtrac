// AEDtrac — screens. Data lives in the artifact's shared database (`db` capability):
//   aeds/<id>          AED record (everyone signed in reads; admins write)
//   inspections/<id>   one per inspection (Contributors and up write and read)
//   fixes/<id>         "Needs attention" marked fixed (admins)
//   contacts/<aedId>   building contact name / phone (admins only)
//   config/app         { baseUrl } — web address printed in the QR codes (admins)
import * as L from './logic.js?v=9dcc9d7963';

const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
const S = {
  db: null, admin: false, started: false, loaded: { aeds: false }, slow: false,
  aeds: [], insp: [], fixes: [], contacts: {}, config: {},
  filter: 'all', q: '', recMonth: L.monthOf(L.ymd()), sel: null, stickKind: 'all',
  map: null, drawn: '',
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => L.ymd();
const nowStamp = () => { const d = new Date(); return `${L.ymd(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const aedById = (id) => S.aeds.find((a) => a.id === id);
const title = (a) => `${a.site} — ${a.spot}`;
const carNo = (a) => (a.spot.match(/Squad car (\d+)/) || [])[1] || '?';
const status = (a) => L.monthStatus(a, S.insp, today());
const attn = (a) => L.needsAttention(a.id, S.insp, S.fixes);
const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.append(t); setTimeout(() => t.remove(), Math.min(9000, 2400 + msg.length * 45));
}
function expChips(a) {
  let h = '';
  for (const [f, name] of [['padsExp', 'Pads'], ['batteryExp', 'Battery']]) {
    const d = L.currentExp(a, S.insp, f), tone = L.expTone(d, today());
    if (tone === 'expired') h += `<span class="chip exp">${name} expired ${esc(L.niceDate(d))}</span>`;
    else if (tone === 'soon') h += `<span class="chip soon">${name} expire ${esc(L.niceDate(d))}</span>`;
  }
  return h;
}
// address → link that opens Apple Maps on iPhone/iPad/Mac, Google Maps everywhere else
const mapsUrl = (addr) => (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? 'https://maps.apple.com/?q=' : 'https://www.google.com/maps/search/?api=1&query=') + encodeURIComponent(addr);
const addrLink = (addr) => addr ? `<a href="${esc(mapsUrl(addr))}" target="_blank" rel="noopener">${esc(addr)}</a>` : '';
// date typing boxes: digits only, slashes added as you type (MM/DD/YYYY)
document.addEventListener('input', (e) => {
  const b = e.target.closest?.('.datebox'); if (!b || e.inputType?.startsWith('delete')) return;
  const dg = b.value.replace(/\D/g, '').slice(0, 8);
  b.value = dg.length > 4 ? `${dg.slice(0, 2)}/${dg.slice(2, 4)}/${dg.slice(4)}` : dg.length > 2 ? `${dg.slice(0, 2)}/${dg.slice(2)}` : dg;
});
// phone numbers → buttons that ask "Call or Text?" (a contact can have several numbers in one box)
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/g;
function phoneLinks(text) {
  const nums = String(text || '').match(PHONE);
  if (!nums) return esc(text);
  return nums.map((n) => `<button type="button" class="phonebtn" data-phone="${esc(n.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''))}">${esc(n.trim())}</button>`).join(' ');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-phone]'); if (!b) return;
  document.querySelector('.callsheet')?.remove();
  const n = b.dataset.phone, sheet = document.createElement('div');
  sheet.className = 'callsheet';
  sheet.innerHTML = `<div class="callbox" role="dialog" aria-label="Call or text ${esc(b.textContent)}"><div class="muted small" style="text-align:center">${esc(b.textContent)}</div>
    <a class="btn pri" href="tel:${n}">📞 Call</a><a class="btn" href="sms:${n}">💬 Text</a><button type="button" class="btn" data-cancel>Cancel</button></div>`;
  sheet.onclick = (ev) => { if (ev.target === sheet || ev.target.closest('[data-cancel]') || ev.target.closest('a')) setTimeout(() => sheet.remove()); };
  document.body.append(sheet);
});
// address → map spot, using OpenStreetMap's free address search (same source as the street map). null if not found.
async function geocode(addr) {
  // suite / unit numbers ("#155", "Suite 200") make the search fail, so try again without them
  const bare = addr.replace(/\s*(?:#|\b(?:suite|ste|unit|apt|bldg|building|rm|room)\.?\s*)\s*[\w-]+/gi, '').replace(/\s+,/g, ',').trim();
  for (const text of [...new Set([addr, bare])]) {
    try {
      const q = new URLSearchParams({ q: text, format: 'jsonv2', limit: '1', countrycodes: 'us', viewbox: '-96.88,33.00,-96.79,32.92' });
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch('https://nominatim.openstreetmap.org/search?' + q, { signal: ctl.signal }); clearTimeout(t);
      const [hit] = r.ok ? await r.json() : [];
      const lat = +hit?.lat, lng = +hit?.lon;
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    } catch { /* try the next form, else give up */ }
  }
  return null;
}
const statusChip = (st) => `<span class="chip c-${st.color}"><span class="dot"></span>${esc(st.label)}</span>`;
const heartSvg = (color = '#d7262e') => `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="2" y="2" width="60" height="60" rx="14" fill="${color}"/><path d="M32 52C17 41 10 34 10 24c0-6.6 5-11 11-11 4.6 0 8 2.6 11 6.4C35 15.6 38.4 13 43 13c6 0 11 4.4 11 11 0 10-7 17-22 28z" fill="#fff"/><path d="M15 31h9l3-7 5 15 4-10 3 2h10" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;

// ---------- data ----------
function listen(path, onDocs) {
  return S.db.collection(path).onSnapshot((snap) => { onDocs(snap.docs.filter((d) => d.exists).map((d) => ({ ...d.data(), _id: d.id }))); refresh(); },
    () => { refresh(); });
}
async function start() {
  const cl = window.claude, cfg = window.AEDTRAC_SUPABASE;
  if (cfg?.url) { // the permanent site: Supabase database, admins sign in with email + password
    S.backend = 'supa';
    try { const { connect } = await import('./supa.js?v=9dcc9d7963'); const b = await connect(cfg); S.db = b.db; S.auth = b.auth; S.linkError = b.auth.linkError; S.admin = await b.auth.isAdmin(); S.email = await b.auth.email(); }
    catch { S.db = null; }
  } else { // the Claude page: its built-in database, admins = owner / Editors
    S.backend = 'claude';
    const [db, user] = cl?.use ? await Promise.all([cl.use('db'), cl.use('user')]) : [null, null];
    S.db = db; S.admin = user ? await user.canEdit() : false;
  }
  S.started = true;
  const db = S.db;
  if (db) {
    const timer = setTimeout(() => { S.slow = true; refresh(); }, 10000);
    listen('aeds', (d) => { S.aeds = d.map((x) => ({ ...x, id: x._id })).sort((a, b) => title(a).localeCompare(title(b), 'en', { numeric: true })); S.loaded.aeds = true; S.slow = false; clearTimeout(timer); });
    if (S.admin || S.backend === 'claude') listen('inspections', (d) => { S.insp = d; S.loaded.insp = true; });   // the public can't read records on the permanent site
    if (S.admin) {
      listen('fixes', (d) => { S.fixes = d; });
      listen('contacts', (d) => { S.contacts = Object.fromEntries(d.map((c) => [c._id, c])); });
      listen('config', (d) => { S.config = d.find((c) => c._id === 'app') || {}; });
    }
  }
  route();
}
addEventListener('hashchange', route);
start();

// ---------- routing ----------
function view() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('aed-')) return { name: 'form', id: h };
  if (h.startsWith('edit-')) return { name: 'edit', id: h.slice(5) };
  if (h.startsWith('rec-')) return { name: 'rec', id: h.slice(4) };
  if (['aeds', 'records', 'stickers', 'new', 'signin', 'signout', 'admins'].includes(h)) return { name: h };
  return { name: 'overview' };
}
function route() { S.drawn = ''; scrollTo(0, 0); refresh(); }
/** Draw the current screen. Screens with typing boxes draw once (so data updates never wipe what someone is typing). */
function refresh() {
  if (!S.started) return;
  const v = view();
  const adminView = v.name !== 'form';
  tabs.hidden = !(S.admin && adminView);
  document.getElementById('signoutTab').hidden = !(S.backend === 'supa' && S.admin);
  document.getElementById('adminsTab').hidden = !(S.backend === 'supa' && S.admin);
  for (const a of tabs.querySelectorAll('a')) a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + (v.name === 'edit' || v.name === 'new' ? 'aeds' : v.name === 'rec' ? 'records' : v.name));
  if (tabs.querySelector('[aria-current]')) tabs.querySelector('[aria-current]').setAttribute('aria-current', 'page');
  if (v.name === 'signin' && S.backend === 'supa') return once(v, signinView);
  if (v.name === 'signout' && S.backend === 'supa') { S.auth?.signOut().finally(() => { location.hash = ''; location.reload(); }); return draw('<p class="muted">Signing out…</p>'); }
  if (!S.db) return draw(noDb(v));
  if (!S.loaded.aeds) return draw(`<p class="muted">${S.slow ? 'Still connecting to the database — check your connection.' : 'Loading AEDs…'}</p>`);
  if (v.name === 'form') return once(v, () => formView(v.id));
  if (!S.admin) return draw(splash());
  if (v.name === 'overview') return overview();
  if (v.name === 'aeds') return draw(listView());
  if (v.name === 'records') return draw(recordsView());
  if (v.name === 'stickers') return once(v, stickersView);
  if (v.name === 'rec') return draw(recView(v.id));
  if (v.name === 'admins' && S.backend === 'supa') return once(v, adminsView);
  if (v.name === 'edit') return editView(v.id);
  if (v.name === 'new') return once(v, () => detailsForm(null));
}
function draw(html) { app.innerHTML = html; }
function once(v, fn) { const k = JSON.stringify(v); if (S.drawn === k) return; S.drawn = k; fn(); }

function noDb(v) {
  if (S.backend === 'supa') return `<div class="splash">${heartSvg()}<h1>Can't reach AEDtrac</h1><p>The database didn't answer. Check your signal and reload the page.</p></div>`;
  return `<div class="splash">${heartSvg()}<h1>${v.name === 'form' ? 'Sign in to inspect' : 'AEDtrac'}</h1>
  <p>This page saves inspections to a shared database, which needs you to be signed in to Claude. Open the link again after signing in.</p></div>`;
}
function splash() {
  return `<div class="splash">${heartSvg()}<h1>Scan an AED sticker</h1><p>To inspect an AED, scan the QR code on its sticker with your phone camera. The inspection form for that AED opens.</p>
  ${S.backend === 'supa' ? (S.email ? `<p class="muted small">Signed in as ${esc(S.email)}, which is not an AEDtrac admin. <a href="#signout">Sign out</a></p>` : '<p><a class="btn" href="#signin">Admin sign in</a></p>') : ''}</div>`;
}

// ---------- admin sign-in (permanent site): email + password; admins are added on the Admins page ----------
function signinView() {
  if (S.admin) { location.hash = 'overview'; return; }
  draw(`<div class="form"><div class="aedhead">${heartSvg()}<div><h1>Admin sign in</h1><div class="muted">For AEDtrac admins. Inspectors don't sign in — just scan the sticker.</div></div></div>
    <form id="si1"><label class="f" for="em">Email</label><input type="text" id="em" inputmode="email" autocomplete="username" autocapitalize="off" value="${esc(store.get('aedtrac-admin-email'))}">
      <label class="f" for="pw">Password</label><input type="password" id="pw" autocomplete="current-password">
      <p><button class="btn pri" style="width:100%">Sign in</button></p></form>
    <div id="simsg"></div><p class="muted small">Forgot your password? Ask another AEDtrac admin to set a new one on the Admins page.</p><p><a href="#">‹ Back</a></p></div>`);
  const msg = (h) => { app.querySelector('#simsg').innerHTML = h; };
  const f1 = app.querySelector('#si1');
  f1.onsubmit = async (e) => {
    e.preventDefault();
    const email = f1.querySelector('#em').value.trim().toLowerCase(), pw = f1.querySelector('#pw').value;
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || !pw) return msg('<div class="notice bad">Type your email and password.</div>');
    const b = f1.querySelector('button'); b.disabled = true; b.textContent = 'Signing in…';
    try { await S.auth.signIn(email, pw); store.set('aedtrac-admin-email', email); location.hash = 'overview'; location.reload(); }
    catch { b.disabled = false; b.textContent = 'Sign in'; msg('<div class="notice bad">Wrong email or password.</div>'); }
  };
}

// ---------- admins (permanent site): list, add, new password, remove ----------
function adminsView() {
  draw(`<h1>Admins</h1><p class="muted">Admins sign in at <b>${esc(location.origin + location.pathname)}#signin</b> with their email and the password you set here. Inspectors don't need an account.</p>
    <div id="adlist"><p class="muted">Loading admins…</p></div>
    <form id="adadd" class="form" style="margin-top:18px"><h2>Add admin</h2>
      <label class="f" for="ad-em">Email</label><input type="text" id="ad-em" inputmode="email" autocapitalize="off" autocomplete="off">
      <label class="f" for="ad-pw">Password (at least 8 characters — give it to them)</label><input type="password" id="ad-pw" autocapitalize="off" autocomplete="new-password">
      <label class="f" for="ad-pw2">Confirm password</label><input type="password" id="ad-pw2" autocapitalize="off" autocomplete="new-password">
      <p><button class="btn pri" style="width:100%">Add admin</button></p><div id="admsg"></div></form>`);
  const list = app.querySelector('#adlist');
  const say = (el, ok, text) => { el.innerHTML = `<div class="notice ${ok ? 'ok' : 'bad'}">${esc(text)}</div>`; };
  async function load() {
    try {
      const { me, admins } = await S.auth.admins('list');
      list.innerHTML = admins.map((a) => `<div class="card" style="margin:8px 0;padding:12px" data-em="${esc(a.email)}">
        <div><b>${esc(a.email)}</b>${a.email === me ? ' <span class="chip">You</span>' : ''}</div>
        <div class="small muted">${a.lastSignIn ? 'Last signed in ' + esc(L.niceDate(a.lastSignIn.slice(0, 10))) : 'Never signed in'}</div>
        <p style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 0"><button type="button" class="btn sm" data-act="pw">${a.email === me ? 'Change my password' : 'Set new password'}</button>
        ${a.email === me ? '' : '<button type="button" class="btn sm" data-act="rm">Remove</button>'}</p><div class="rowmsg"></div></div>`).join('');
    } catch (e) { say(list, false, e.message); }
  }
  list.onclick = async (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const row = btn.closest('[data-em]'), email = row.dataset.em, out = row.querySelector('.rowmsg');
    if (btn.dataset.act === 'pw') {
      out.innerHTML = `<form class="pwf" style="margin-top:8px"><label class="f">New password (at least 8 characters)</label><input type="password" class="pw1" autocapitalize="off" autocomplete="new-password">
        <label class="f">Confirm new password</label><input type="password" class="pw2" autocapitalize="off" autocomplete="new-password">
        <p><button class="btn pri sm">Save password</button></p></form>`;
      const f = out.querySelector('form'); f.querySelector('.pw1').focus();
      f.onsubmit = async (ev) => {
        ev.preventDefault(); const pw = f.querySelector('.pw1').value;
        if (pw !== f.querySelector('.pw2').value) return say(out.querySelector('.pwmsg') || out.appendChild(Object.assign(document.createElement('div'), { className: 'pwmsg' })), false, "The two passwords don't match.");
        try { await S.auth.admins('password', { email, password: pw }); say(out, true, `Password changed for ${email}.`); } catch (err) { say(out, false, err.message); }
      };
    } else if (confirm(`Remove ${email}? They won't be able to sign in any more.`)) {
      btn.disabled = true;
      try { await S.auth.admins('remove', { email }); load(); } catch (err) { btn.disabled = false; say(out, false, err.message); }
    }
  };
  const f = app.querySelector('#adadd');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const email = f.querySelector('#ad-em').value.trim().toLowerCase(), password = f.querySelector('#ad-pw').value;
    if (password !== f.querySelector('#ad-pw2').value) return say(f.querySelector('#admsg'), false, "The two passwords don't match.");
    const b = f.querySelector('button'); b.disabled = true; b.textContent = 'Adding…';
    try { await S.auth.admins('add', { email, password }); say(f.querySelector('#admsg'), true, `${email} can now sign in with that password.`); f.querySelector('#ad-em').value = ''; f.querySelector('#ad-pw').value = ''; f.querySelector('#ad-pw2').value = ''; load(); }
    catch (err) { say(f.querySelector('#admsg'), false, err.message); }
    b.disabled = false; b.textContent = 'Add admin';
  };
  load();
}

// ---------- overview ----------
function overview() {
  const m = L.monthOf(today());
  const sts = S.aeds.map((a) => ({ a, st: status(a), at: attn(a) }));
  const n = (c) => sts.filter((x) => x.st.color === c).length;
  const total = S.aeds.length, g = n('green');
  const att = sts.filter((x) => x.at).length;
  const exp = S.aeds.filter((a) => ['padsExp', 'batteryExp'].some((f) => L.expTone(L.currentExp(a, S.insp, f), today()) !== 'ok' && L.currentExp(a, S.insp, f))).length;
  const pct = (c) => total ? (n(c) / total * 100).toFixed(2) : 0;
  const cnt = (c, label) => `<button class="count c-${c}" data-f="${c}"><b>${n(c)}</b><span>${label}</span></button>`;
  const cars = sts.filter((x) => x.a.kind === 'vehicle');
  const first = !app.querySelector('#board');
  if (first) app.innerHTML = `<div id="board"></div><div id="mapslot"></div><section style="margin-top:26px"><div class="row" style="justify-content:space-between"><h2>Squad cars</h2><span class="muted small">Not on the map — they move</span></div><div class="tiles" id="cars"></div></section>`;
  app.querySelector('#board').innerHTML = `<div class="board">
    <div class="card month"><div><div class="muted cond" style="font-size:20px">${esc(L.monthName(m))}</div>
      <div class="big">${g}<span class="muted" style="font-size:.45em"> / ${total}</span></div><div style="font-weight:600">AEDs inspected this month</div></div>
      <div><div class="bar" aria-hidden="true"><i style="width:${pct('green')}%;background:var(--g)"></i><i style="width:${pct('yellow')}%;background:var(--y)"></i><i style="width:${pct('red')}%;background:var(--r)"></i></div>
      <div class="alerts">${att ? `<button class="chip attn" data-f="attn" style="border:0">⚠ ${att} need attention</button>` : ''}${exp ? `<button class="chip soon" data-f="exp" style="border:0">${exp} with pads / battery expiring</button>` : ''}</div></div></div>
    <div class="counts">${cnt('green', 'Inspected')}${cnt('yellow', 'Due within 10 days')}${cnt('red', 'Overdue')}${cnt('gray', 'Not due yet')}</div></div>`;
  app.querySelector('#cars').innerHTML = cars.map(({ a, st, at }) => `<a class="tile c-${st.color}" href="#edit-${esc(a.id)}" title="${esc(title(a))} · ${esc(st.label)}">${at ? '<span class="flag" title="Needs attention"></span>' : ''}${esc(carNo(a))}<small>${esc(st.label)}</small></a>`).join('');
  app.querySelector('#board').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { S.filter = b.dataset.f; location.hash = 'aeds'; } };
  if (!S.map) S.map = makeMap();
  if (first) app.querySelector('#mapslot').replaceWith(S.map.el);
  S.map.update();
}

// ---------- map ----------
let MAPDATA = null;
const K = 100000;
function makeMap() {
  const el = document.createElement('div'); el.className = 'mapbox';
  el.innerHTML = `<svg aria-label="Map of AED locations" role="img"><g id="mg"></g></svg><div class="ov"><div id="lbls"></div><div id="pins"></div>
    <div class="mapctl"><button data-z="1.5" aria-label="Zoom in">+</button><button data-z="0.667" aria-label="Zoom out">−</button><button data-z="0" aria-label="Show all" style="font-size:14px">All</button><button data-move aria-label="Move pins" title="Move pins" style="font-size:13px">Move</button></div>
    <div class="legend"><span><i class="dot c-green"></i>Inspected</span><span><i class="dot c-yellow"></i>Due ≤10 days</span><span><i class="dot c-red"></i>Overdue</span><span><i class="dot c-gray"></i>Not due yet</span><span><i class="dot" style="background:var(--o)"></i>Needs attention</span></div>
    <div id="popslot"></div><div id="moveslot"></div></div>`;
  const svg = el.querySelector('svg'), g = el.querySelector('#mg');
  const lat0 = 32.962, lng0 = -96.832, cos = Math.cos(lat0 * Math.PI / 180);
  const P = (lat, lng) => [(lng - lng0) * cos * K, -(lat - lat0) * K];
  const U = (x, y) => [lat0 - y / K, lng0 + x / (cos * K)];
  const V = { cx: 0, cy: 0, s: 0.12 };
  let moving = false, open = null, labels = [];
  const M = { el, update };

  fetch('map.json?v=9dcc9d7963').then((r) => r.json()).then((d) => { MAPDATA = d; drawBase(); fit(); }).catch(() => { el.querySelector('#lbls').innerHTML = '<div class="lbl" style="left:50%;top:50%">Street map could not load</div>'; fit(); });
  function drawBase() {
    const order = { town: 0, park: 1, airport: 1, minor: 2, major: 3, hwy: 4 };
    const st = { town: 'fill="none" stroke="#d7262e" stroke-width="2" stroke-dasharray="6 5" opacity=".55"', park: 'fill="var(--park)"', airport: 'fill="var(--air)"' };
    const W = { minor: [4, 2.5], major: [6.5, 4.5], hwy: [9, 6.5] };
    const paths = { };
    for (const [k, , pts] of MAPDATA) {
      let d = '';
      for (let i = 0; i < pts.length; i += 2) { const [x, y] = P(pts[i], pts[i + 1]); d += (i ? 'L' : 'M') + x.toFixed(0) + ' ' + y.toFixed(0); }
      if (k in st) d += 'Z';
      (paths[k] ||= []).push(d);
    }
    let h = '';
    for (const k of Object.keys(paths).sort((a, b) => order[a] - order[b])) {
      const d = paths[k].join('');
      if (st[k]) h += `<path d="${d}" ${st[k]} vector-effect="non-scaling-stroke"/>`;
      else h += `<path d="${d}" fill="none" stroke="var(--roadedge)" stroke-width="${W[k][0]}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    }
    for (const k of ['minor', 'major', 'hwy']) if (paths[k]) h += `<path d="${paths[k].join('')}" fill="none" stroke="var(--${k === 'hwy' ? 'hwy' : 'road'})" stroke-width="${W[k][1]}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    g.innerHTML = h;
    // one label per named main road, at the middle of its longest piece; plus the airport
    const best = {};
    for (const [k, name, pts] of MAPDATA) {
      if (!name || !['hwy', 'major', 'minor'].includes(k)) continue;
      const a = P(pts[0], pts[1]), b = P(pts[pts.length - 2], pts[pts.length - 1]), len = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (!best[name] || best[name].len < len) { const mi = Math.floor(pts.length / 4) * 2; best[name] = { len, k, xy: P(pts[mi], pts[mi + 1]) }; }
    }
    labels = Object.entries(best).map(([name, b]) => ({ name: name.replace(/ Road$/, ' Rd').replace(/ Drive$/, ' Dr').replace(/ Parkway$/, ' Pkwy').replace(/ Boulevard$/, ' Blvd').replace(/ Lane$/, ' Ln'), ...b }));
    const air = MAPDATA.find((x) => x[0] === 'airport');
    if (air) { let sx = 0, sy = 0; const p = air[2]; for (let i = 0; i < p.length; i += 2) { const [x, y] = P(p[i], p[i + 1]); sx += x; sy += y; } labels.push({ name: '✈ Addison Airport', k: 'air', xy: [sx / (p.length / 2), sy / (p.length / 2)] }); }
    place();
  }
  function groups() {
    const by = {};
    for (const a of S.aeds) if (a.kind !== 'vehicle' && typeof a.lat === 'number') (by[a.lat.toFixed(5) + ',' + a.lng.toFixed(5)] ||= []).push(a);
    return Object.entries(by).map(([key, list]) => ({ key, list, lat: list[0].lat, lng: list[0].lng }));
  }
  function fit() {
    const gs = groups(); if (!gs.length) return place();
    const xy = gs.map((x) => P(x.lat, x.lng));
    const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
    const w = el.clientWidth || 800, h = el.clientHeight || 500;
    V.cx = (Math.min(...xs) + Math.max(...xs)) / 2; V.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    V.s = Math.min((w - 120) / Math.max(400, Math.max(...xs) - Math.min(...xs)), (h - 140) / Math.max(400, Math.max(...ys) - Math.min(...ys)));
    V.cy -= 20 / V.s;
    place();
  }
  function px(x, y) { return [(x - V.cx) * V.s + el.clientWidth / 2, (y - V.cy) * V.s + el.clientHeight / 2]; }
  function place() {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w) return;
    svg.setAttribute('viewBox', `${V.cx - w / 2 / V.s} ${V.cy - h / 2 / V.s} ${w / V.s} ${h / V.s}`);
    el.querySelector('#lbls').innerHTML = labels.filter((l) => l.k !== 'minor' || V.s > 0.18).map((l) => { const [x, y] = px(...l.xy); return x < -50 || y < -20 || x > w + 50 || y > h + 20 ? '' : `<div class="lbl" style="left:${x}px;top:${y}px">${esc(l.name)}</div>`; }).join('');
    for (const p of el.querySelectorAll('.pin')) { const [x, y] = px(...P(+p.dataset.lat, +p.dataset.lng)); p.style.left = x + 'px'; p.style.top = y + 'px'; }
  }
  function update() {
    const pins = el.querySelector('#pins');
    pins.innerHTML = groups().map((gp) => {
      const color = L.worst(gp.list.map((a) => status(a).color));
      const flag = gp.list.some((a) => attn(a));
      const fill = { green: 'var(--g)', yellow: 'var(--y)', red: 'var(--r)', gray: 'var(--n)' }[color];
      return `<button class="pin c-${color}${moving ? ' moving' : ''}" data-key="${esc(gp.key)}" data-lat="${gp.lat}" data-lng="${gp.lng}" aria-label="${esc(gp.list[0].site)}: ${gp.list.length} AED${gp.list.length > 1 ? 's' : ''}, ${color === 'gray' ? 'not due yet' : color}"><span class="halo"></span>
        <svg viewBox="0 0 44 52"><path d="M22 50C10 34 4 26 4 18a18 18 0 0136 0c0 8-6 16-18 32z" fill="${fill}" stroke="#fff" stroke-width="2.5"/>
        ${gp.list.length > 1 ? `<text x="22" y="24" text-anchor="middle" font-family="Barlow Condensed" font-weight="700" font-size="17" fill="#fff">${gp.list.length}</text>` : '<path d="M22 28c-6-4.4-8.5-7-8.5-10.2 0-2.4 1.9-4.2 4.1-4.2 1.8 0 3.2 1 4.4 2.5 1.2-1.5 2.6-2.5 4.4-2.5 2.2 0 4.1 1.8 4.1 4.2 0 3.2-2.5 5.8-8.5 10.2z" fill="#fff"/>'}
        ${flag ? '<circle cx="36" cy="8" r="7" fill="var(--o)" stroke="#fff" stroke-width="2"/><text x="36" y="12" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">!</text>' : ''}</svg></button>`;
    }).join('');
    place();
    if (open) showPop(open);
  }
  function showPop(key) {
    open = key;
    const gp = groups().find((x) => x.key === key), slot = el.querySelector('#popslot');
    if (!gp) { slot.innerHTML = ''; open = null; return; }
    const sites = [...new Set(gp.list.map((a) => a.site))];
    slot.innerHTML = `<div class="pop"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><h3>${esc(sites.join(' · '))}</h3><button class="btn sm" data-close aria-label="Close">✕</button></div>
      <div class="small" style="margin:4px 0 10px">${addrLink(gp.list[0].address)}</div>
      ${gp.list.map((a) => { const st = status(a), li = L.lastInspection(a.id, S.insp), at = attn(a); return `<a class="item c-${st.color}" href="#edit-${esc(a.id)}" style="margin-top:8px"><i></i><div><div class="t">${esc(a.spot)}</div><div class="s">${li ? 'Last: ' + esc(L.niceDate(li.at)) + ' · ' + esc(li.by) : 'No inspections yet'}</div><div class="row" style="margin-top:4px">${statusChip(st)}${at ? '<span class="chip attn">⚠ Needs attention</span>' : ''}</div></div><span aria-hidden="true">›</span></a>`; }).join('')}</div>`;
  }
  // pan / zoom / pins
  const pts = new Map(); let last = null, drag = null, downAt = null;
  function zoomAt(f, sx, sy) {
    const w = el.clientWidth, h = el.clientHeight, ns = Math.min(2.5, Math.max(0.03, V.s * f));
    const wx = V.cx + (sx - w / 2) / V.s, wy = V.cy + (sy - h / 2) / V.s;
    V.s = ns; V.cx = wx - (sx - w / 2) / V.s; V.cy = wy - (sy - h / 2) / V.s; place();
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.mapctl,.legend,.pop,.movebar')) return;
    const pin = e.target.closest('.pin');
    if (pin && moving) { drag = pin; pin.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; downAt = [e.clientX, e.clientY];
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    if (drag) { drag.style.left = e.clientX - r.left + 'px'; drag.style.top = e.clientY - r.top + 'px'; return; }
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const p = [...pts.values()];
    if (p.length === 1) { if (last) { V.cx -= (p[0][0] - last[0]) / V.s; V.cy -= (p[0][1] - last[1]) / V.s; place(); } last = p[0]; }
    else if (p.length === 2) {
      const d = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]), mx = (p[0][0] + p[1][0]) / 2 - r.left, my = (p[0][1] + p[1][1]) / 2 - r.top;
      if (last && last.d) zoomAt(d / last.d, mx, my);
      last = { d };
    }
  });
  const up = async (e) => {
    if (drag) {
      const pin = drag; drag = null;
      const r = el.getBoundingClientRect(), w = el.clientWidth, h = el.clientHeight;
      const [lat, lng] = U(V.cx + (e.clientX - r.left - w / 2) / V.s, V.cy + (e.clientY - r.top - h / 2) / V.s);
      const gp = groups().find((x) => x.key === pin.dataset.key);
      if (gp) { try { for (const a of gp.list) await S.db.doc('aeds/' + a.id).update({ lat: +lat.toFixed(6), lng: +lng.toFixed(6) }); toast('Pin moved'); } catch { toast('Could not save the new spot'); update(); } }
      return;
    }
    const wasTap = downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 6;
    pts.delete(e.pointerId); last = null;
    if (wasTap && pts.size === 0) {
      const hit = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.classList?.contains('pin'));
      if (hit) showPop(hit.dataset.key); else if (!e.target.closest?.('.pop')) { el.querySelector('#popslot').innerHTML = ''; open = null; }
    }
    downAt = null;
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); drag = null; last = null; });
  el.addEventListener('wheel', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { el.querySelector('#popslot').innerHTML = ''; open = null; return; }
    const z = e.target.closest('[data-z]');
    if (z) { if (+z.dataset.z === 0) fit(); else zoomAt(+z.dataset.z, el.clientWidth / 2, el.clientHeight / 2); return; }
    if (e.target.closest('[data-move]')) {
      moving = !moving; el.querySelector('[data-move]').style.background = moving ? 'var(--ink)' : ''; el.querySelector('[data-move]').style.color = moving ? 'var(--bg)' : '';
      el.querySelector('#moveslot').innerHTML = moving ? '<div class="movebar">Drag a pin to its exact spot <button class="btn sm" data-move>Done</button></div>' : '';
      update();
    }
  });
  const ro = new ResizeObserver(() => { if (!V.cx && !V.cy) fit(); else place(); }); ro.observe(el);
  return M;
}

// ---------- AED list ----------
const FILTERS = [['all', 'All'], ['red', 'Overdue'], ['yellow', 'Due soon'], ['gray', 'Not due yet'], ['green', 'Inspected'], ['attn', 'Needs attention'], ['exp', 'Pads / battery'], ['building', 'Buildings'], ['vehicle', 'Squad cars']];
function listView() {
  const q = S.q.toLowerCase();
  const rows = S.aeds.map((a) => ({ a, st: status(a), at: attn(a) })).filter(({ a, st, at }) => {
    const f = S.filter;
    if (['red', 'yellow', 'gray', 'green'].includes(f) && st.color !== f) return false;
    if (f === 'attn' && !at) return false;
    if (f === 'exp' && !expChips(a)) return false;
    if ((f === 'building' || f === 'vehicle') && a.kind !== f) return false;
    return !q || [a.site, a.spot, a.serial, a.address].join(' ').toLowerCase().includes(q);
  });
  setTimeout(() => {
    const s = app.querySelector('#q');
    if (s) { s.oninput = () => { S.q = s.value; const pos = s.selectionStart; draw(listView()); const n = app.querySelector('#q'); n.focus(); n.setSelectionRange(pos, pos); }; }
    const fl = app.querySelector('.filters'); if (fl) fl.onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { S.filter = b.dataset.f; draw(listView()); } };
    const ex = app.querySelector('#aedcsv'); if (ex) ex.onclick = () => exportAeds(rows.map((r) => r.a));
  });
  return `<div class="row" style="justify-content:space-between"><h1>AEDs</h1><div class="row"><button class="btn dark" id="aedcsv"${rows.length ? '' : ' disabled'}>Export list to Excel</button><a class="btn pri" href="#new">+ Add AED</a></div></div>
  <div style="margin-top:14px"><input type="search" id="q" placeholder="Search building, location or serial #" value="${esc(S.q)}" aria-label="Search AEDs"></div>
  <div class="filters">${FILTERS.map(([k, l]) => `<button data-f="${k}" aria-pressed="${S.filter === k}">${l}</button>`).join('')}</div>
  <p class="muted small">${rows.length} of ${S.aeds.length} AEDs</p>
  <div class="list">${rows.map(({ a, st, at }) => { const li = L.lastInspection(a.id, S.insp); return `<a class="item c-${st.color}" href="#edit-${esc(a.id)}"><i></i><div><div class="t">${esc(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site)}</div><div class="s">${esc(a.kind === 'vehicle' ? a.spot.replace(/^Squad car \d+ ?/, '') : a.spot)} · S/N ${esc(a.serial)}</div>
    <div class="row" style="margin-top:6px">${at ? '<span class="chip attn">⚠ Needs attention</span>' : ''}${expChips(a)}</div></div>
    <div class="r">${statusChip(st)}<span class="s">${li ? 'Last ' + esc(L.niceDate(li.at)) : 'Never inspected'}</span></div></a>`; }).join('') || '<p class="muted">No AEDs match.</p>'}</div>`;
}

// ---------- AED detail (admin) ----------
function editView(id) {
  const a = aedById(id);
  if (!a) return draw(`<p>That AED is not in the list. <a href="#aeds">Back to AEDs</a></p>`);
  const k = 'edit:' + id + ':' + S.aeds.length;
  const st = status(a), at = attn(a), c = S.contacts[a.id] || {};
  const hist = [...S.insp.filter((i) => i.aedId === id).map((i) => ({ ...i, t: 'i' })), ...S.fixes.filter((f) => f.aedId === id).map((f) => ({ ...f, t: 'f' }))].sort(L.byNewest);
  const top = `<p><a class="btn sm" href="#aeds">‹ Back</a></p>
    <div class="aedhead">${heartSvg()}<div><h1>${esc(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site)}</h1><div class="muted">${esc(a.spot)} · ${esc(a.model)} · S/N ${esc(a.serial)}</div>
      <p style="margin:8px 0 0"><button type="button" class="btn sm" data-edit="site">Edit name / location / model</button></p></div></div>
    <div class="row">${statusChip(st)}${at ? '<span class="chip attn">⚠ Needs attention</span>' : ''}${expChips(a)}</div>
    <div class="grid2" style="margin-top:14px">
      ${[['padsExp', 'Pads expire'], ['batteryExp', 'Battery expires']].map(([f, label]) => S.expEdit === a.id + f
        ? `<form class="card expf" data-f="${f}"><label class="f" for="exp-in">${label}</label><input type="text" class="datebox" id="exp-in" inputmode="numeric" autocomplete="off" placeholder="MM/DD/YYYY" maxlength="10" value="${esc(L.typedDate(a[f]))}">
            <p class="row" style="margin:10px 0 0"><button class="btn pri sm">Save</button><button type="button" class="btn sm" data-x>Cancel</button></p></form>`
        : `<div class="card"><div class="muted small">${label}</div><div class="cond" style="font-size:24px">${esc(L.niceDate(a[f]) || '—')}</div>
            <p style="margin:8px 0 0"><button type="button" class="btn sm" data-exp="${f}">Change</button></p></div>`).join('')}</div>
    ${a.kind === 'building' ? `<p class="small" style="margin-top:12px"><b>Address:</b> ${addrLink(a.address)}${c.name || c.phone ? `${c.name ? `<br><b>Contact:</b> ${esc(c.name)}` : ''}${c.phone ? `<br><b>Phone:</b> ${phoneLinks(c.phone)}` : ''}` : ''}</p>
      <p style="margin:6px 0 0"><button type="button" class="btn sm" data-edit="address">Edit address / contact</button></p>` : ''}
    ${at ? `<div class="notice warn" style="margin-top:16px"><h3>Needs attention</h3><p style="margin:6px 0">Failed on ${esc(L.niceDate(at.at))} (${esc(at.by)}): <b>${esc(L.failedLabels(at).join(', '))}</b>${at.notes ? '<br>Notes: ' + esc(at.notes) : ''}</p>
      <label class="f" for="fixnote">What was done to fix it?</label><textarea id="fixnote" placeholder="e.g. Replaced rescue kit"></textarea><p><button class="btn dark" id="fixbtn">Mark fixed</button></p></div>` : ''}
    <div class="row" style="margin-top:16px"><a class="btn pri" href="#${esc(a.id)}">Open inspection form</a><button class="btn" id="stk">Print sticker</button></div>
    <h2 style="margin-top:28px">History</h2>
    <div class="list" style="margin-top:10px">${hist.map((h) => h.t === 'f'
      ? `<div class="card"><b>✔ Marked fixed</b> · ${esc(L.niceDate(h.at))}<div class="small">${esc(h.note)}</div></div>`
      : `<div class="card"><div class="row" style="justify-content:space-between"><b>${esc(L.niceDate(h.at))} · ${esc(h.by)}</b>${h.ok ? '<span class="chip c-green"><span class="dot"></span>All passed</span>' : '<span class="chip c-red"><span class="dot"></span>Failed: ' + esc(L.failedLabels(h).join(', ')) + '</span>'}</div>
         ${h.notes ? `<div class="small" style="margin-top:6px">${esc(h.notes)}</div>` : ''}${h.padsExp ? `<div class="small muted">New pads, expire ${esc(L.niceDate(h.padsExp))}</div>` : ''}${h.batteryExp ? `<div class="small muted">New battery, expires ${esc(L.niceDate(h.batteryExp))}</div>` : ''}</div>`).join('') || '<p class="muted">No inspections yet.</p>'}</div>
    <div id="detailsSlot"></div>`;
  // keep typing intact: redraw only the top part when data changes
  if (S.drawn === k) {
    const note = app.querySelector('#fixnote')?.value, typed = app.querySelector('#exp-in')?.value;
    app.querySelector('#topSlot').innerHTML = top;
    const n = app.querySelector('#fixnote'); if (n && note) n.value = note;
    const d = app.querySelector('#exp-in'); if (d && typed !== undefined) d.value = typed;
  }
  else { S.drawn = k; app.innerHTML = `<div id="topSlot">${top}</div><details class="card" style="margin-top:24px" id="ed"><summary>Edit details</summary><div id="formSlot"></div></details>`; detailsForm(a, app.querySelector('#formSlot')); }
  app.querySelector('#fixbtn')?.addEventListener('click', async (e) => {
    const note = app.querySelector('#fixnote').value.trim();
    if (!note) return toast('Write what was done first');
    e.target.disabled = true;
    try { await S.db.collection('fixes').add({ aedId: a.id, at: nowStamp(), note, inspectionId: at._id }); toast('Marked fixed'); } catch { e.target.disabled = false; toast('Could not save — try again'); }
  });
  app.querySelector('#stk').onclick = () => { S.sel = new Set([a.id]); location.hash = 'stickers'; };
  // "Edit" buttons open the Edit details box at the bottom and jump to the right field
  for (const b of app.querySelectorAll('[data-edit]')) b.onclick = () => {
    const ed = app.querySelector('#ed'); ed.open = true;
    const field = app.querySelector('#d-' + b.dataset.edit); field.scrollIntoView({ behavior: 'smooth', block: 'center' }); field.focus({ preventScroll: true });
  };
  // pad / battery dates: "Change" → date box → Save (admins only; inspectors just see the dates)
  for (const b of app.querySelectorAll('[data-exp]')) b.onclick = () => { S.expEdit = a.id + b.dataset.exp; editView(id); const d = app.querySelector('#exp-in'); d?.focus(); d?.select(); };
  const ef = app.querySelector('.expf');
  if (ef) {
    ef.querySelector('[data-x]').onclick = () => { S.expEdit = ''; editView(id); };
    ef.onsubmit = async (e) => {
      e.preventDefault();
      const f = ef.dataset.f, val = L.parseTypedDate(ef.querySelector('#exp-in').value);
      if (val === null) return toast('Type the date like 01/27/2028');
      ef.querySelector('button').disabled = true;
      try { await S.db.doc('aeds/' + a.id).update({ [f]: val }); S.expEdit = ''; toast(f === 'padsExp' ? 'Pad date saved' : 'Battery date saved'); }
      catch { ef.querySelector('button').disabled = false; toast('Could not save — try again'); }
    };
  }
}

function detailsForm(a, slot) {
  const c = a ? S.contacts[a.id] || {} : {};
  const isNew = !a; a = a || { kind: 'building', model: 'Lifepak CR2' };
  const html = `${isNew ? '<p><a class="btn sm" href="#aeds">‹ Back</a></p><h1>Add an AED</h1>' : ''}
   <form id="df" class="grid2">
    <div><label class="f" for="d-kind">Type</label><select id="d-kind"><option value="building"${a.kind === 'building' ? ' selected' : ''}>Building</option><option value="vehicle"${a.kind === 'vehicle' ? ' selected' : ''}>Squad car</option></select></div>
    <div><label class="f" for="d-site">Building / department</label><input type="text" id="d-site" required value="${esc(a.site)}"></div>
    <div><label class="f" for="d-spot">Location (e.g. Front Desk, Squad car 3005)</label><input type="text" id="d-spot" required value="${esc(a.spot)}"></div>
    <div><label class="f" for="d-address">Address</label><input type="text" id="d-address" value="${esc(a.address)}"></div>
    <div><label class="f" for="d-model">Model</label><input type="text" id="d-model" value="${esc(a.model)}"></div>
    <div><label class="f" for="d-serial">Serial #</label><input type="text" id="d-serial" required value="${esc(a.serial)}"></div>
    ${isNew ? `<div><label class="f" for="d-pads">Pads expiration</label><input type="text" class="datebox" id="d-pads" inputmode="numeric" autocomplete="off" placeholder="MM/DD/YYYY" maxlength="10" value="${esc(L.typedDate(a.padsExp))}"></div>
    <div><label class="f" for="d-batt">Battery expiration</label><input type="text" class="datebox" id="d-batt" inputmode="numeric" autocomplete="off" placeholder="MM/DD/YYYY" maxlength="10" value="${esc(L.typedDate(a.batteryExp))}"></div>` : ''}
    <div><label class="f" for="d-cname">Contact name</label><input type="text" id="d-cname" value="${esc(c.name)}"></div>
    <div><label class="f" for="d-cphone">Contact phone</label><input type="text" id="d-cphone" value="${esc(c.phone)}"></div>
    <div style="grid-column:1/-1" class="row"><button class="btn pri" type="submit">${isNew ? 'Add AED' : 'Save changes'}</button>${isNew ? '' : '<button class="btn" type="button" id="del">Delete AED…</button>'}<span id="delask"></span></div>
   </form>`;
  if (slot) slot.innerHTML = html; else draw(html);
  const f = app.querySelector('#df'), v = (id) => f.querySelector('#d-' + id).value.trim();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const serial = v('serial').replace(/[^A-Za-z0-9-]/g, '');
    if (!serial || !v('site') || !v('spot')) return toast('Fill in building, location and serial #');
    const id = isNew ? 'aed-' + serial : a.id;
    if ((isNew && aedById(id)) || S.aeds.some((x) => x.id !== id && x.serial === serial)) return toast('Another AED already has that serial #');
    const pads = isNew ? L.parseTypedDate(v('pads')) : '', batt = isNew ? L.parseTypedDate(v('batt')) : '';
    if (pads === null || batt === null) return toast('Type dates like 01/27/2028');
    const rec = { kind: v('kind'), site: v('site'), spot: v('spot'), address: v('address'), model: v('model'), serial, ...(isNew ? { padsExp: pads, batteryExp: batt } : {}) };
    // map pin follows the address: same address as another AED → same spot; otherwise look the address up
    let pinNote = '';
    if (rec.kind === 'building' && rec.address && (isNew || rec.address !== a.address || typeof a.lat !== 'number')) {
      const same = S.aeds.find((x) => x.address === rec.address && typeof x.lat === 'number' && x.id !== id);
      const found = same ? { lat: same.lat, lng: same.lng } : await geocode(rec.address);
      if (found) Object.assign(rec, found);
      else {
        if (typeof a.lat !== 'number') Object.assign(rec, { lat: 32.962, lng: -96.832 });
        pinNote = " — couldn't find that address on the map; use Move pins on the Overview map to place it";
      }
    }
    try {
      if (isNew) await S.db.doc('aeds/' + id).set({ ...rec, since: L.monthOf(today()) });
      else await S.db.doc('aeds/' + id).update(rec);
      const cn = v('cname'), cp = v('cphone');
      if (cn || cp || S.contacts[id]) await S.db.doc('contacts/' + id).set({ name: cn, phone: cp });
      toast((isNew ? 'AED added' : 'Saved') + pinNote);
      if (isNew) location.replace('#edit-' + id);
      else S.drawn = '';
    } catch { toast('Could not save — try again'); }
  };
  f.querySelector('#del')?.addEventListener('click', () => {
    f.querySelector('#delask').innerHTML = '<span class="row">Delete this AED? Its inspection records are kept. <button class="btn sm pri" type="button" id="delyes">Yes, delete</button></span>';
    f.querySelector('#delyes').onclick = async () => { try { await S.db.doc('aeds/' + a.id).delete(); toast('AED deleted'); location.hash = 'aeds'; } catch { toast('Could not delete'); } };
  });
}

// ---------- inspection form (what the sticker opens) ----------
function formView(id) {
  const a = aedById(id);
  if (!a) return draw(`<div class="splash">${heartSvg('#8a94a3')}<h1>AED not found</h1><p>This sticker's AED is not in the list any more. Tell the AED program admin.</p></div>`);
  const m = L.monthOf(today());
  const doneThisMonth = S.insp.filter((i) => i.aedId === id && i.month === m).sort(L.byNewest)[0];
  const ans = {};
  draw(`<div class="form">
    <div class="aedhead">${heartSvg()}<div><div class="muted cond" style="font-size:18px">Monthly AED inspection</div><h1>${esc(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site)}</h1><div class="muted">${esc(a.spot)}</div></div></div>
    <div class="small muted">${esc(a.model)} · S/N ${esc(a.serial)}</div>
    <div class="small" style="margin-top:4px;display:grid;gap:2px">${[['Pads expire', L.currentExp(a, S.insp, 'padsExp')], ['Battery expires', L.currentExp(a, S.insp, 'batteryExp')]].map(([label, d]) => {
      const tone = L.expTone(d, today());
      return `<div>${label}: <b>${esc(d ? L.niceDate(d) : 'not on record')}</b>${tone === 'expired' ? ' <span class="chip exp">Expired</span>' : tone === 'soon' ? ' <span class="chip soon">Soon</span>' : ''}</div>`;
    }).join('')}</div>
    <div id="already"></div>${doneThisMonth ? `<div class="notice ok">Already inspected this month: ${esc(L.niceDate(doneThisMonth.at))} by ${esc(doneThisMonth.by)}. You can still add another inspection.</div>` : ''}
    <form id="ins">
      <label class="f" for="by">Your name</label><input type="text" id="by" autocomplete="name" required value="${esc(store.get('aedtrac-name'))}" placeholder="First and last name">
      ${L.CHECKS.map((c) => `<div class="check" data-k="${c.key}"><div class="q">${esc(c.label)}</div><div class="muted small">${esc(c.hint)}</div>
        <div class="pf" role="group" aria-label="${esc(c.label)}"><button type="button" class="pass" aria-pressed="false">✓ Pass</button><button type="button" class="fail" aria-pressed="false">✕ Fail</button></div></div>`).join('')}
      <label class="f" for="notes">Notes (optional)</label><textarea id="notes" placeholder="Anything the admin should know"></textarea>
      <div id="msg"></div>
      <p><button class="btn pri" type="submit" id="go" style="width:100%;min-height:56px;font-size:19px" disabled>Submit inspection</button></p>
      <p class="muted small" id="left">Answer all ${L.CHECKS.length} checks and type your name.</p>
    </form></div>`);
  const f = app.querySelector('#ins'), go = f.querySelector('#go'), by = f.querySelector('#by');
  if (!doneThisMonth && S.auth && !S.admin) S.auth.lastThisMonth(id).then((r) => { const el = app.querySelector('#already'); if (r && el) el.innerHTML = `<div class="notice ok">Already inspected this month: ${esc(L.niceDate(r.at))} by ${esc(r.by)}. You can still add another inspection.</div>`; }).catch(() => {});
  const check = () => { const n = L.CHECKS.filter((c) => !ans[c.key]).length; go.disabled = n > 0 || !by.value.trim(); f.querySelector('#left').textContent = n ? `${n} check${n > 1 ? 's' : ''} left.` : by.value.trim() ? '' : 'Type your name.'; };
  by.oninput = check;
  f.querySelectorAll('.check[data-k]').forEach((box) => box.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    ans[box.dataset.k] = b.classList.contains('pass') ? 'pass' : 'fail';
    box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    check();
  }));
  f.onsubmit = async (e) => {
    e.preventDefault(); if (go.disabled) return;
    go.disabled = true; go.textContent = 'Saving…';
    const name = by.value.trim(); store.set('aedtrac-name', name);
    const rec = { aedId: id, month: m, at: nowStamp(), by: name, items: { ...ans }, ok: L.CHECKS.every((c) => ans[c.key] === 'pass'), notes: f.querySelector('#notes').value.trim() };
    try {
      await S.db.collection('inspections').add(rec);
      draw(`<div class="form done">${rec.ok
        ? '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="var(--g)"/><path d="M34 62l17 17 36-38" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg><h1 style="margin-top:14px">Inspection saved</h1><p>All checks passed. Thank you!</p>'
        : '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="var(--o)"/><path d="M60 30v38" stroke="#fff" stroke-width="11" stroke-linecap="round"/><circle cx="60" cy="88" r="7" fill="#fff"/></svg><h1 style="margin-top:14px">Saved — needs attention</h1><p>The admin will see what failed: <b>' + esc(L.failedLabels(rec).join(', ')) + '</b>.</p>'}
        <p class="muted">${esc(a.site)} · ${esc(a.spot)} · ${esc(L.niceDate(rec.at))}</p></div>`);
    } catch (err) {
      go.disabled = false; go.textContent = 'Submit inspection';
      f.querySelector('#msg').innerHTML = err?.code === 'invalid_argument' && S.backend === 'supa'
        ? '<div class="notice bad">This inspection wasn\'t accepted. Reload the page and try again.</div>'
        : err?.code === 'invalid_argument'
        ? '<div class="notice bad">Your account can\'t save inspections yet. Ask the AED program admin to add you to AEDtrac as a <b>Contributor</b>.</div>'
        : '<div class="notice bad">Could not save. Check your signal and tap Submit again.</div>';
    }
  };
}

// ---------- records ----------
// one completed inspection, shown as the form that was filled in — locked (nothing can be changed)
function recView(rid) {
  const i = S.insp.find((x) => x._id === rid);
  const back = '<p><a class="btn sm" href="#records">‹ Back to records</a></p>';
  if (!i) return `${back}<p class="muted">${S.loaded.insp ? 'That inspection was not found.' : 'Loading…'}</p>`;
  const a = aedById(i.aedId) || { site: '(deleted AED)', spot: '', model: '', serial: '' };
  const fix = S.fixes.filter((f) => f.inspectionId === i._id).sort(L.byNewest)[0];
  return `${back}<div class="form locked">
    <div class="aedhead">${heartSvg(i.ok ? '#1f9d55' : '#d7262e')}<div><div class="muted cond" style="font-size:18px">Monthly AED inspection · completed</div><h1>${esc(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site)}</h1><div class="muted">${esc(a.spot)}</div></div></div>
    <div class="small muted">${esc(a.model)} · S/N ${esc(a.serial)}${aedById(i.aedId) ? ` · <a href="#edit-${esc(i.aedId)}">AED page</a>` : ''}</div>
    <div class="notice ${i.ok ? 'ok' : 'bad'}" style="margin-top:12px">🔒 ${i.ok ? 'Passed' : 'Failed: ' + esc(L.failedLabels(i).join(', '))} — submitted ${esc(L.niceDate(i.at))} at ${esc(i.at.slice(11, 16))}. Saved records can't be changed.</div>
    ${fix ? `<div class="notice ok">Marked fixed ${esc(L.niceDate(fix.at))}: ${esc(fix.note)}</div>` : ''}
    <label class="f">Inspector's name</label><input type="text" readonly value="${esc(i.by)}">
    ${L.CHECKS.map((c) => { const r = i.items?.[c.key]; return `<div class="check"><div class="q">${esc(c.label)}</div><div class="muted small">${esc(c.hint)}</div>
      <div class="pf"><button type="button" class="pass" tabindex="-1" aria-pressed="${r === 'pass'}" aria-disabled="true">✓ Pass</button><button type="button" class="fail" tabindex="-1" aria-pressed="${r === 'fail'}" aria-disabled="true">✕ Fail</button></div></div>`; }).join('')}
    <label class="f">Notes</label><textarea readonly>${esc(i.notes || '')}</textarea>
  </div>`;
}
function recordsView() {
  const months = [...new Set([L.monthOf(today()), ...S.insp.map((i) => i.month)])].sort().reverse();
  const rows = S.insp.filter((i) => S.recMonth === 'all' || i.month === S.recMonth).sort(L.byNewest);
  setTimeout(() => {
    const sel = app.querySelector('#rm'); if (sel) sel.onchange = () => { S.recMonth = sel.value; draw(recordsView()); };
    const ex = app.querySelector('#csv'); if (ex) ex.onclick = () => exportCsv(rows);
    // tap anywhere on a record (except the AED link) → that inspection's form, locked
    const tb = app.querySelector('table.stack'); if (tb) tb.onclick = (e) => { const tr = e.target.closest('tr[data-rec]'); if (tr && !e.target.closest('a')) location.hash = 'rec-' + tr.dataset.rec; };
  });
  const name = (id) => { const a = aedById(id); return a ? (a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : title(a)) : '(deleted AED)'; };
  return `<div class="row" style="justify-content:space-between"><h1>Inspection records</h1><button class="btn dark" id="csv"${rows.length ? '' : ' disabled'}>Export to Excel (CSV)</button></div>
   <div class="row" style="margin:14px 0"><label for="rm" style="font-weight:600">Month</label><select id="rm" style="width:auto">${months.map((m) => `<option value="${m}"${m === S.recMonth ? ' selected' : ''}>${esc(L.monthName(m))}</option>`).join('')}<option value="all"${S.recMonth === 'all' ? ' selected' : ''}>All months</option></select><span class="muted small">${rows.length} inspection${rows.length === 1 ? '' : 's'}</span></div>
   ${rows.length ? `<table class="stack"><thead><tr><th>Date</th><th>AED</th><th>Inspected by</th><th>Result</th><th>Notes</th></tr></thead><tbody>
   ${rows.map((i) => `<tr data-rec="${esc(i._id)}"><td><a href="#rec-${esc(i._id)}">${esc(L.niceDate(i.at))} ${esc(i.at.slice(11, 16))}</a> <span class="muted small">View form ›</span></td><td><a href="#edit-${esc(i.aedId)}">${esc(name(i.aedId))}</a></td><td>${esc(i.by)}</td><td>${i.ok ? '<span class="chip c-green"><span class="dot"></span>Passed</span>' : '<span class="chip c-red"><span class="dot"></span>Failed: ' + esc(L.failedLabels(i).join(', ')) + '</span>'}</td><td>${esc(i.notes)}</td></tr>`).join('')}</tbody></table>`
   : '<div class="card"><p>No inspections recorded for this month yet.</p></div>'}`;
}
// AED list for the state / AHA registries: one row per AED (whatever the list is showing — filters and search apply)
async function exportAeds(list) {
  const csv = L.toCsv([['Type', 'Building / department', 'Location in building', 'Street address', 'City', 'State', 'ZIP', 'Latitude', 'Longitude',
    'Manufacturer', 'Model', 'Serial #', 'Pads expire', 'Battery expires', 'Last inspected', 'Last inspected by', 'This month', 'Needs attention', 'Contact name', 'Contact phone'],
    ...list.map((a) => {
      const ad = L.splitAddress(a.address), li = L.lastInspection(a.id, S.insp), c = S.contacts[a.id] || {}, car = a.kind === 'vehicle';
      return [car ? 'Squad car' : 'Building', car ? 'Squad car ' + carNo(a) : a.site, a.spot, ad.street, ad.city, ad.state, ad.zip,
        car || typeof a.lat !== 'number' ? '' : a.lat.toFixed(6), car || typeof a.lng !== 'number' ? '' : a.lng.toFixed(6),
        L.maker(a.model), a.model, a.serial, a.padsExp || '', a.batteryExp || '', li ? li.at.slice(0, 10) : '', li ? li.by : '',
        status(a).label, attn(a) ? 'Yes' : '', c.name || '', c.phone || ''];
    })]);
  const r = await saveFile(`AED list ${today()}.csv`, csv, 'text/csv');
  if (r === 'saved' || r === 'declined') return r === 'saved' && toast('Saved');
  try { await navigator.clipboard.writeText(csv); toast('Copied — paste into Excel'); } catch { toast('Downloads are not available here'); }
}
async function exportCsv(rows) {
  const name = (id) => aedById(id) || {};
  const csv = L.toCsv([['Date', 'Time', 'Building', 'Location', 'Serial #', 'Inspected by', 'Result', ...L.CHECKS.map((c) => c.label), 'New pads exp', 'New battery exp', 'Notes'],
    ...rows.map((i) => { const a = name(i.aedId); return [i.at.slice(0, 10), i.at.slice(11, 16), a.site || '', a.spot || '', a.serial || '', i.by, i.ok ? 'Passed' : 'Failed', ...L.CHECKS.map((c) => i.items?.[c.key] || ''), i.padsExp || '', i.batteryExp || '', i.notes || '']; })]);
  const r = await saveFile(`AED inspections ${S.recMonth}.csv`, csv, 'text/csv');
  if (r === 'saved' || r === 'declined') return r === 'saved' && toast('Saved');
  try { await navigator.clipboard.writeText(csv); toast('Copied — paste into Excel'); } catch { toast('Downloads are not available here'); }
}

// ---------- stickers ----------
function stickersView() {
  if (!S.sel) S.sel = new Set(S.aeds.map((a) => a.id));
  const base = S.config.baseUrl || '';
  const list = S.aeds.filter((a) => S.stickKind === 'all' || a.kind === S.stickKind);
  const qrSvg = (text) => { if (!window.qrcode) return '<p class="small">QR maker did not load</p>'; const q = window.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); };
  draw(`<h1>QR stickers</h1>
   <p class="muted">Each sticker opens <b>only that AED's inspection form</b>. Print on 1" × 1" square stickers (63 per letter sheet) or plain paper and cut on the lines.</p>
   <div class="card" style="margin-top:14px"><label class="f" for="base" style="margin-top:0">Web address of AEDtrac (printed inside every QR code)</label>
    <div class="row" style="flex-wrap:nowrap"><input type="text" id="base" value="${esc(base)}" placeholder="https://claude.ai/…"><button class="btn" id="savebase">Save</button></div>
    <p class="small muted" style="margin:8px 0 0">Change this only when AEDtrac moves to a new address — then reprint all stickers.</p></div>
   <div class="filters">${[['all', 'All'], ['building', 'Buildings'], ['vehicle', 'Squad cars']].map(([k, l]) => `<button data-k="${k}" aria-pressed="${S.stickKind === k}">${l}</button>`).join('')}
    <button data-all>Select all</button><button data-none>Select none</button></div>
   <div class="row"><button class="btn pri" id="pdf">Download sticker sheet (PDF)</button><span class="muted small" id="selcount"></span></div>
   ${base ? '' : '<div class="notice warn">Enter the web address above first — the QR codes need it.</div>'}
   <div class="stickers">${list.map((a) => `<label class="sticker"><input type="checkbox" data-id="${esc(a.id)}"${S.sel.has(a.id) ? ' checked' : ''} aria-label="Include ${esc(title(a))}">
     <div class="h">AED MONTHLY CHECK</div>${base ? qrSvg(base + '#' + a.id) : '<div style="aspect-ratio:1;background:#eee;border-radius:6px"></div>'}
     <div class="n">${esc(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site)}</div><div class="small">${esc(a.kind === 'vehicle' ? 'S/N ' + a.serial : a.spot)}</div></label>`).join('')}</div>`);
  const count = () => { app.querySelector('#selcount').textContent = `${list.filter((a) => S.sel.has(a.id)).length} selected`; };
  count();
  app.querySelector('.stickers').onchange = (e) => { const id = e.target.dataset.id; if (id) { if (e.target.checked) S.sel.add(id); else S.sel.delete(id); count(); } };
  app.querySelector('.filters').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.k) S.stickKind = b.dataset.k; else if ('all' in b.dataset) list.forEach((a) => S.sel.add(a.id)); else list.forEach((a) => S.sel.delete(a.id));
    S.drawn = ''; refresh();
  };
  app.querySelector('#savebase').onclick = async () => {
    const v = app.querySelector('#base').value.trim().replace(/#.*$/, '');
    if (!/^https:\/\//.test(v)) return toast('The address must start with https://');
    try { await S.db.doc('config/app').set({ baseUrl: v }); S.config = { baseUrl: v }; toast('Saved'); S.drawn = ''; refresh(); } catch { toast('Could not save'); }
  };
  app.querySelector('#pdf').onclick = () => makePdf(list.filter((a) => S.sel.has(a.id)), base);
}
function loadJsPdf() {
  if (window.jspdf) return Promise.resolve();
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload = ok; s.onerror = bad; document.head.append(s); });
}
async function makePdf(list, base) {
  if (!base) return toast('Enter the web address first');
  if (!list.length) return toast('Select at least one sticker');
  try { await loadJsPdf(); } catch { return toast('PDF maker could not load'); }
  const doc = new window.jspdf.jsPDF({ unit: 'in', format: 'letter' });
  // 1" x 1" stickers, 63 per letter sheet (7 across x 9 down, 1/8" gaps)
  const S2 = 1, GAP = 0.125, COLS = 7, ROWS = 9, X0 = (8.5 - COLS * S2 - (COLS - 1) * GAP) / 2, Y0 = (11 - ROWS * S2 - (ROWS - 1) * GAP) / 2;
  const clip = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  list.forEach((a, i) => {
    const k = i % (COLS * ROWS); if (i && !k) doc.addPage();
    const x = X0 + (k % COLS) * (S2 + GAP), y = Y0 + Math.floor(k / COLS) * (S2 + GAP);
    doc.setDrawColor(200); doc.setLineWidth(0.004); doc.setLineDashPattern([0.03, 0.03], 0); doc.rect(x, y, S2, S2); doc.setLineDashPattern([], 0);
    doc.setFillColor(215, 38, 46); doc.roundedRect(x + 0.05, y + 0.04, S2 - 0.1, 0.13, 0.025, 0.025, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.text('AED CHECK', x + S2 / 2, y + 0.135, { align: 'center' });
    const q = window.qrcode(0, 'M'); q.addData(base + '#' + a.id); q.make();
    const n = q.getModuleCount(), size = 0.66, cell = size / n, qx = x + (S2 - size) / 2, qy = y + 0.2;
    doc.setFillColor(0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) doc.rect(qx + c * cell, qy + r * cell, cell + 0.001, cell + 0.001, 'F');
    doc.setTextColor(0); doc.setFontSize(4.6); doc.text(clip(a.kind === 'vehicle' ? 'Squad car ' + carNo(a) : a.site.replace(/^Addison /, '') + ' · ' + a.spot, 30), x + S2 / 2, y + 0.94, { align: 'center' });
  });
  const data = doc.output('arraybuffer');
  const r = await saveFile(`AED stickers (${list.length}).pdf`, data, 'application/pdf');
  if (r === 'saved') toast('Sticker sheet saved'); else if (r !== 'declined') toast('Could not save the PDF');
}

/** Save a file: the Claude page's downloads capability, or a normal browser download on the permanent site. */
async function saveFile(filename, data, type) {
  if (S.backend === 'claude') {
    const dl = await window.claude?.use?.('downloads');
    if (!dl) return 'unavailable';
    try { await dl.save({ filename, data }); return 'saved'; } catch (e) { return e?.code === 'declined' ? 'declined' : 'failed'; }
  }
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}
