// Browser test of the permanent-site version (Supabase backend) with a stand-in Supabase client that
// follows the same rules as supabase/schema.sql (anyone: read AEDs, add inspections; admins: everything).
// Usage: node tests/supa.e2e.mjs [--shots]
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const site = path.join(root, 'site');
const shots = process.argv.includes('--shots');
const seed = JSON.parse(fs.readFileSync(path.join(root, 'data/seed.json'), 'utf8'));
const snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const rows = { aeds: [], contacts: [], inspections: [], fixes: [], config: [] };
for (const [k, v] of Object.entries(seed)) { const [t, id] = k.split('/'); rows[t].push({ id, ...Object.fromEntries(Object.entries(v).map(([a, b]) => [snake(a), b])) }); }
rows.config.push({ id: 'app', base_url: 'https://murley21.github.io/AEDtrac/' });

const server = http.createServer((req, res) => {
  const f = path.join(site, decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'text/html' });
  fs.createReadStream(f).pipe(res);
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;

function fake({ rows, today }) {
  if (today) { const T = new Date(today).getTime(); const D = Date; window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } }; }
  const load = () => JSON.parse(localStorage.getItem('fake-db') || 'null') || rows;
  const save = (d) => localStorage.setItem('fake-db', JSON.stringify(d));
  const session = () => JSON.parse(localStorage.getItem('fake-session') || 'null');
  const admins = () => JSON.parse(localStorage.getItem('fake-admins') || '["boss@example.com"]');
  const pw = () => JSON.parse(localStorage.getItem('fake-pw') || '{"boss@example.com":"firstpass1"}');
  const isAdmin = () => admins().includes(session()?.user?.email);
  const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const denied = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
  function exec(s) {
    const db = load(), list = db[s.t];
    const adminOnly = s.t !== 'aeds' && !(s.t === 'inspections' && s.op === 'insert');
    if (s.op === 'select') {
      if (adminOnly && !isAdmin()) return { data: s.single ? null : [], error: null };
      const out = s.eq ? list.filter((r) => r[s.eq[0]] === s.eq[1]) : list;
      return { data: s.single ? out[0] || null : out, error: null };
    }
    if (s.op === 'insert') {
      if (s.t === 'inspections') {
        const r = s.row, items = r.items || {};
        const ok = db.aeds.some((a) => a.id === r.aed_id) && r.month === month() && Object.keys(items).length === 3
          && ['ready', 'clean', 'kit'].every((k) => ['pass', 'fail'].includes(items[k])) && r.ok === ['ready', 'clean', 'kit'].every((k) => items[k] === 'pass')
          && !r.pads_exp && !r.battery_exp && String(r.by || '').trim();
        if (!ok) return denied;
      } else if (!isAdmin()) return denied;
      list.push({ id: crypto.randomUUID(), ...s.row }); save(db); window.__inserted = (window.__inserted || 0) + 1;
      return { data: s.sel ? [{ id: 'x' }] : null, error: null };
    }
    if (!isAdmin()) return s.op === 'delete' ? { data: null, error: null } : { data: [], error: null };
    if (s.op === 'upsert') { const i = list.findIndex((r) => r.id === s.row.id); if (i >= 0) list[i] = { ...list[i], ...s.row }; else list.push(s.row); save(db); return { data: [{ id: s.row.id }], error: null }; }
    const hit = list.filter((r) => r[s.eq[0]] === s.eq[1]);
    if (s.op === 'update') { hit.forEach((r) => Object.assign(r, s.row)); save(db); return { data: hit.map((r) => ({ id: r.id })), error: null }; }
    if (s.op === 'delete') { db[s.t] = list.filter((r) => !hit.includes(r)); save(db); return { data: null, error: null }; }
  }
  const query = (t) => { const s = { t, op: 'select' }; const o = {
    select() { s.sel = true; return o; }, eq(k, v) { s.eq = [k, v]; return o; }, maybeSingle() { s.single = true; return o; },
    insert(r) { s.op = 'insert'; s.row = r; return o; }, upsert(r) { s.op = 'upsert'; s.row = r; return o; },
    update(r) { s.op = 'update'; s.row = r; return o; }, delete() { s.op = 'delete'; return o; },
    then(ok, bad) { return Promise.resolve().then(() => exec(s)).then(ok, bad); } }; return o; };
    window.supabase = { createClient: () => ({
    from: query,
    functions: { async invoke(name, { body }) {
      const fail = (status, error) => ({ data: null, error: { context: { status, json: async () => ({ error }) } } });
      if (name !== 'admins') return fail(404, 'no such function');
      const me = session()?.user?.email; if (!me) return fail(401, 'Sign in first.'); if (!isAdmin()) return fail(403, 'Only AEDtrac admins can do this.');
      const { action, email = '', password = '' } = body, p = pw(), a = admins();
      if (action === 'list') return { data: { me, admins: a.slice().sort().map((e) => ({ email: e, lastSignIn: null })) }, error: null };
      if ((action === 'add' || action === 'password') && password.length < 8) return fail(400, 'Password must be at least 8 characters.');
      if (action === 'add') { p[email] = password; if (!a.includes(email)) a.push(email); }
      else if (action === 'password') { if (!a.includes(email)) return fail(404, 'No admin with that email.'); p[email] = password; }
      else if (action === 'remove') { if (email === me) return fail(400, "You can't remove yourself."); a.splice(a.indexOf(email), 1); delete p[email]; }
      localStorage.setItem('fake-pw', JSON.stringify(p)); localStorage.setItem('fake-admins', JSON.stringify(a));
      return { data: { ok: true }, error: null };
    } },
    async rpc(name, args) {
      if (name === 'is_admin') return { data: isAdmin(), error: null };
      if (name === 'last_this_month') { const r = load().inspections.filter((i) => i.aed_id === args.p_aed && i.month === month()).sort((a, b) => b.at.localeCompare(a.at))[0]; return { data: r ? [{ at: r.at, by: r.by }] : [], error: null }; }
    },
    auth: {
      // like supabase-js: reads #access_token=… from the emailed link once, then the session is stored
      async getSession() { const m = location.hash.match(/access_token=([^&]+)/); if (m) { localStorage.setItem('fake-session', JSON.stringify({ user: { email: atob(m[1]) } })); history.replaceState(null, '', location.pathname); } return { data: { session: session() } }; },
      async signInWithPassword({ email, password }) { if (pw()[email] !== password) return { error: { message: 'Invalid login credentials' } }; localStorage.setItem('fake-session', JSON.stringify({ user: { email } })); return { error: null }; },
      async signOut() { localStorage.removeItem('fake-session'); },
    },
  }) };
  window.AEDTRAC_SUPABASE = { url: 'https://example.supabase.co', anonKey: 'test-anon-key-xxxxxxxxxxxx' };
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
await ctx.route(/qrcode-generator/, (r) => r.fulfill({ path: path.join(root, 'node_modules/qrcode-generator/qrcode.js'), contentType: 'text/javascript' }));
await ctx.route(/jspdf/, (r) => r.fulfill({ path: path.join(root, 'node_modules/jspdf/dist/jspdf.umd.min.js'), contentType: 'text/javascript' }));
await ctx.route(/nominatim\.openstreetmap\.org/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify((u => /Belt.Line/i.test(u) && !/#|%23/.test(u))(decodeURIComponent(r.request().url().replace(/\+/g, ' '))) ? [{ lat: '32.9534', lon: '-96.8302' }] : []) }));
await ctx.addInitScript(fake, { rows, today: '2026-12-09T10:00:00' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let pass = 0; const ok = (m) => { pass++; console.log('  ✓ ' + m); };

// 1. Anyone scans a sticker: form only, saves an inspection, can't see records or contacts
await page.goto(base + '#aed-50683843');
await page.waitForSelector('#ins');
assert.equal(await page.isHidden('#tabs'), true); ok('sticker opens only the form');
await page.fill('#by', 'Riley Medic');
for (const [i, b] of [[0, 'pass'], [1, 'pass'], [2, 'fail']]) await page.locator('.check').nth(i).locator('.' + b).click();
await page.fill('#notes', 'Razor missing');
await page.click('#go'); await page.waitForSelector('.done');
const ins = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')).inspections);
assert.equal(ins.length, 1); assert.equal(ins[0].aed_id, 'aed-50683843'); assert.equal(ins[0].ok, false); assert.equal(ins[0].month, '2026-12'); assert.equal('pads_exp' in ins[0], false);
ok('anyone can save an inspection (stored with database field names)');
await page.goto(base + '#aed-50683843'); await page.reload(); await page.waitForSelector('#already .notice');
assert.match(await page.textContent('#already'), /Already inspected this month: Dec 9, 2026 by Riley Medic/); ok('form shows "already inspected" without opening the records');
await page.goto(base + '#'); await page.waitForSelector('.splash');
assert.match(await page.textContent('.splash'), /Scan an AED sticker/); ok('home page for the public: "scan a sticker" + Admin sign in');
if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/supa-splash.png') });

// 2. Admin signs in with email + password
await page.click('a[href="#signin"]'); await page.waitForSelector('#si1');
await page.fill('#em', 'boss@example.com'); await page.fill('#pw', 'wrong-pass'); await page.click('#si1 button'); await page.waitForSelector('.notice.bad');
ok('wrong password refused');
await page.fill('#pw', 'firstpass1'); await page.click('#si1 button');
await page.waitForSelector('.count'); ok('right password → admin overview');
if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/supa-signin-done.png'), fullPage: true });
assert.equal(await page.isVisible('#signoutTab'), true); ok('Sign out tab shown');
assert.equal(await page.textContent('.count.c-green b'), '1'); assert.match(await page.textContent('#board'), /1 need attention/); ok('admin sees the inspection + needs attention');

// 3. Admin work: mark fixed, edit an AED, records + CSV download, sticker address
await page.goto(base + '#edit-aed-50683843'); await page.waitForSelector('#fixbtn');
assert.match(await page.textContent('#topSlot'), /Bryan Murley|Contact/); ok('admin sees contacts');
{ const n = await page.locator('#topSlot [data-phone]').count(); assert.ok(n >= 1); await page.locator('#topSlot [data-phone]').first().click();
  const tel = await page.getAttribute('.callsheet a[href^="tel:"]', 'href'), sms = await page.getAttribute('.callsheet a[href^="sms:"]', 'href');
  assert.match(tel, /^tel:\d{10}$/); assert.equal(sms.slice(4), tel.slice(4)); await page.click('.callsheet [data-cancel]'); await page.waitForFunction(() => !document.querySelector('.callsheet'));
  ok('phone number → Call or Text'); }
const maps = await page.getAttribute('#topSlot a[href*="maps"]', 'href'); assert.match(maps, /^https:\/\/(maps\.apple\.com\/\?q=|www\.google\.com\/maps\/search\/\?api=1&query=)\S*Addison/); ok('address opens in Maps');
await page.fill('#fixnote', 'Replaced kit'); await page.click('#fixbtn'); await page.waitForFunction(() => !document.querySelector('#fixbtn')); ok('mark fixed saved');
await page.click('[data-edit=address]'); await page.fill('#d-address', '5000 Belt Line Rd #155, Addison, TX 75001'); await page.click('#df button[type=submit]');
await page.waitForFunction(() => { const a = JSON.parse(localStorage.getItem('fake-db')).aeds.find((x) => x.id === 'aed-50683843'); return a.address.startsWith('5000 Belt') && a.lat === 32.9534 && a.lng === -96.8302; }); ok('changing the address moves the map pin');
await page.click('[data-edit=address]'); await page.fill('#d-address', '1 Nowhere Pl, Addison, TX'); await page.click('#df button[type=submit]');
await page.waitForFunction(() => /couldn't find that address/.test(document.querySelector('.toast')?.textContent || '')); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')).aeds.find((x) => x.id === 'aed-50683843').lat), 32.9534); ok('address not found → pin stays, admin is told');
await page.click('[data-edit=site]'); assert.equal(await page.evaluate(() => document.querySelector('#ed').open && document.activeElement.id), 'd-site'); ok('Edit button opens the details at the name');
await page.fill('#d-spot', 'Admin / Break Room'); await page.fill('#d-serial', 'NEW-777'); await page.click('#df button[type=submit]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-db')).aeds.find((a) => a.id === 'aed-50683843').spot === 'Admin / Break Room' && JSON.parse(localStorage.getItem('fake-db')).aeds.find((a) => a.id === 'aed-50683843').serial === 'NEW-777'); ok('serial # can be changed (sticker link stays the same)');
await page.goto(base + '#aed-50683843'); await page.waitForSelector('#ins'); assert.match(await page.textContent('#app'), /NEW-777/); ok('old sticker still opens the form, with the new serial #');
await page.goto(base + '#edit-aed-50683843'); await page.waitForSelector('#fixbtn, #ed'); ok('AED edit saved');
await page.click('[data-exp=padsExp]'); assert.equal(await page.getAttribute('#exp-in', 'type'), 'text'); await page.fill('#exp-in', ''); await page.type('#exp-in', '0331'); assert.equal(await page.inputValue('#exp-in'), '03/31'); await page.type('#exp-in', '2029'); assert.equal(await page.inputValue('#exp-in'), '03/31/2029'); ok('date is typed (slashes added automatically)'); await page.click('.expf button');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-db')).aeds.find((a) => a.id === 'aed-50683843').pads_exp === '2029-03-31');
await page.waitForFunction(() => !document.querySelector('.expf') && /Mar 31, 2029/.test(document.querySelector('#topSlot').textContent)); ok('admin changes the pad date');
await page.click('[data-exp=batteryExp]'); await page.click('.expf [data-x]'); await page.waitForFunction(() => !document.querySelector('.expf')); ok('Cancel leaves the battery date alone');
await page.goto(base + '#aed-50683843'); await page.waitForSelector('#ins'); assert.match(await page.textContent('#app'), /Pads expire: Mar 31, 2029/); ok('inspection form shows the new pad date');
await page.goto(base + '#aeds'); await page.waitForSelector('#aedcsv');
{ const [d] = await Promise.all([page.waitForEvent('download'), page.click('#aedcsv')]); const txt = fs.readFileSync(await d.path(), 'utf8');
  assert.match(d.suggestedFilename(), /^AED list 2026-12-09\.csv$/); const lines = txt.trim().split(/\r?\n/);
  assert.match(lines[0], /^Type,Building \/ department,Location in building,Street address,City,State,ZIP/); assert.equal(lines.length, 1 + (await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')).aeds.length)));
  assert.match(txt, /Stryker \(Physio-Control\),Lifepak CR2/); ok('AED list exports to Excel (one row per AED)'); }
await page.click('[data-f=building]'); { const [d] = await Promise.all([page.waitForEvent('download'), page.click('#aedcsv')]); const txt = fs.readFileSync(await d.path(), 'utf8'); assert.ok(!/^Squad car,/m.test(txt)); ok('export follows the filter (Buildings only)'); }
await page.click('[data-f=all]');
await page.goto(base + '#records'); await page.waitForSelector('table');
await page.click('tr[data-rec] td:nth-child(3)'); await page.waitForSelector('.form.locked');
assert.equal(await page.inputValue('.form.locked input'), 'Riley Medic'); assert.equal(await page.inputValue('.form.locked textarea'), 'Razor missing');
assert.equal(await page.locator('.form.locked .check').nth(2).locator('.fail').getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('.form.locked input:not([readonly]), .form.locked textarea:not([readonly]), .form.locked button[type=submit]').count(), 0);
assert.match(await page.textContent('.form.locked'), /Marked fixed/); ok('tapping a record opens its completed form, locked');
if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/supa-record.png'), fullPage: true });
await page.click('text=‹ Back to records'); await page.waitForSelector('table');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
assert.match(dl.suggestedFilename(), /AED inspections 2026-12\.csv/); ok('CSV downloads as a normal file');
await page.goto(base + '#stickers'); await page.waitForSelector('#base');
assert.equal(await page.inputValue('#base'), 'https://murley21.github.io/AEDtrac/'); ok('sticker address read from the database');
const [pdf] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#pdf')]);
assert.match(pdf.suggestedFilename(), /AED stickers \(40\)\.pdf/); ok('sticker PDF downloads');

// 3b. Admins page: add an admin, they sign in, set a new password, remove them
await page.click('#adminsTab'); await page.waitForSelector('#adlist [data-em]');
assert.match(await page.textContent('#adlist'), /boss@example\.com\s*You/); ok('Admins page lists admins (you marked)');
await page.fill('#ad-em', 'new@example.com'); await page.fill('#ad-pw', 'short'); await page.fill('#ad-pw2', 'short'); await page.click('#adadd button'); await page.waitForSelector('#admsg .notice.bad');
ok('password too short refused');
await page.fill('#ad-em', 'New@Example.com'); await page.fill('#ad-pw', 'welcome123'); await page.fill('#ad-pw2', 'welcome124'); await page.click('#adadd button');
assert.match(await page.textContent('#admsg'), /don't match/); ok('add admin: passwords must match');
await page.fill('#ad-pw2', 'welcome123'); await page.click('#adadd button'); await page.waitForSelector('#admsg .notice.ok');
await page.waitForSelector('[data-em="new@example.com"]'); ok('admin added (email lowercased)');
await page.locator('[data-em="new@example.com"] [data-act=pw]').click(); await page.fill('[data-em="new@example.com"] .pw1', 'changed456'); await page.fill('[data-em="new@example.com"] .pw2', 'changed457'); await page.click('[data-em="new@example.com"] .pwf button');
await page.waitForSelector('[data-em="new@example.com"] .notice.bad'); ok('new password: must match');
await page.fill('[data-em="new@example.com"] .pw2', 'changed456'); await page.click('[data-em="new@example.com"] .pwf button');
await page.waitForSelector('[data-em="new@example.com"] .notice.ok'); ok('new password set');
assert.equal(await page.locator('[data-em="boss@example.com"] [data-act=rm]').count(), 0); ok("can't remove yourself");
if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/supa-admins.png'), fullPage: true });
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } }); await ctx2.route(/fonts\.(googleapis|gstatic)\.com|cdnjs/, (r) => r.abort());
await ctx2.addInitScript(fake, { rows, today: '2026-12-09T10:00:00' });
const p2 = await ctx2.newPage(); await p2.goto(base + '#'); await p2.evaluate((v) => { for (const k of Object.keys(v)) localStorage.setItem(k, v[k]); }, await page.evaluate(() => ({ 'fake-db': localStorage.getItem('fake-db'), 'fake-admins': localStorage.getItem('fake-admins'), 'fake-pw': localStorage.getItem('fake-pw') })));
await p2.goto(base + '#signin'); await p2.reload(); await p2.waitForSelector('#si1');
await p2.fill('#em', 'new@example.com'); await p2.fill('#pw', 'changed456'); await p2.click('#si1 button'); await p2.waitForSelector('.count');
ok('the new admin signs in on their own phone'); await ctx2.close();
page.once('dialog', (d) => d.accept());
await page.locator('[data-em="new@example.com"] [data-act=rm]').click(); await page.waitForFunction(() => !document.querySelector('[data-em="new@example.com"]'));
ok('admin removed');

// 4. Sign out
await page.click('#signoutTab'); await page.waitForSelector('a[href="#signin"]'); ok('sign out → public home page');
await page.goto(base + '#records'); await page.waitForSelector('.splash'); ok('records hidden after sign out');
assert.deepEqual(errors, []);
await browser.close(); server.close();
console.log(`\n${pass} checks passed (permanent-site version)`);
