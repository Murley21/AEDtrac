// Browser test: runs site/ in Chromium with a stand-in for the artifact runtime (window.claude: db, user, downloads).
// Usage: node tests/app.e2e.mjs [--shots]   (screenshots go to tests/shots/)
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

const server = http.createServer((req, res) => {
  const f = path.join(site, decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'text/html' });
  fs.createReadStream(f).pipe(res);
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;

// in-page stand-in for the artifact runtime
function mock({ seed, admin, canWrite, today }) {
  if (today) { const T = new Date(today).getTime(); const D = Date; window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } }; }
  const docs = new Map(Object.entries(seed)), subs = [];
  window.__docs = docs; window.__saved = [];
  const coll = (p) => p.split('/').slice(0, -1).join('/');
  const emit = () => setTimeout(() => { for (const s of subs) s.next(snap(s.path)); }, 5);
  const snap = (p) => { const list = [...docs].filter(([k]) => coll(k) === p).map(([k, v]) => ({ id: k.split('/').pop(), exists: true, data: () => v })); return { docs: list, size: list.length, empty: !list.length, metadata: { fromCache: false } }; };
  const guard = () => { if (!canWrite) throw { code: 'invalid_argument', message: 'denied' }; };
  const doc = (p) => ({ id: p.split('/').pop(), path: p,
    async get() { return { exists: docs.has(p), data: () => docs.get(p) }; },
    async set(d) { guard(); docs.set(p, structuredClone(d)); emit(); },
    async update(d) { guard(); docs.set(p, { ...docs.get(p), ...structuredClone(d) }); emit(); },
    async delete() { guard(); docs.delete(p); emit(); } });
  let n = 0;
  const db = { doc, collection: (p) => ({ path: p, doc: (id) => doc(p + '/' + (id || 'x' + (++n))),
    async add(d) { const r = doc(p + '/r' + (++n)); await r.set(d); return r; },
    onSnapshot(next) { const s = { path: p, next }; subs.push(s); setTimeout(() => next(snap(p)), 5); return () => {}; } }) };
  const user = { canEdit: async () => admin, isOwner: async () => admin };
  const downloads = { save: async (r) => { window.__saved.push(r.filename); return { status: 'saved' }; } };
  window.claude = { use: async (name) => ({ db, user, downloads }[name] ?? null) };
}

const browser = await chromium.launch();
async function open(hash, opts) {
  const ctx = await browser.newContext({ viewport: opts.phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(/qrcode-generator/, (r) => r.fulfill({ path: path.join(root, 'node_modules/qrcode-generator/qrcode.js'), contentType: 'text/javascript' }));
  await page.route(/jspdf/, (r) => r.fulfill({ path: path.join(root, 'node_modules/jspdf/dist/jspdf.umd.min.js'), contentType: 'text/javascript' }));
  await page.addInitScript(mock, { seed: { ...seed, ...(opts.extra || {}) }, admin: !!opts.admin, canWrite: opts.canWrite !== false, today: opts.today || '2026-12-07T10:00:00' });
  await page.goto(base + (hash ? '#' + hash : ''));
  return { page, errors, ctx };
}
let pass = 0; const ok = (m) => { pass++; console.log('  ✓ ' + m); };

// 1. Admin overview: counts, map pins, squad car tiles
{
  const { page, errors, ctx } = await open('', { admin: true });
  await page.waitForSelector('.count');
  assert.equal(await page.textContent('.count.c-gray b'), '40'); ok('all 40 AEDs "not due yet" on Dec 7 (first month)');
  await page.waitForSelector('.pin');
  assert.equal(await page.locator('.pin').count(), 10); ok('10 map pins (one per address)');
  assert.equal(await page.locator('#cars .tile').count(), 20); ok('20 squad car tiles');
  await page.waitForFunction(() => document.querySelector('#mg path'));
  ok('street map drawn');
  await page.locator('.pin').first().click();
  await page.waitForSelector('.pop'); ok('tapping a pin opens its AED list');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/overview.png'), fullPage: true });
  assert.deepEqual(errors, []); await ctx.close();
}
// 2. Late in the month: yellow; next month after a miss: red
{
  const { page, ctx } = await open('', { admin: true, today: '2026-12-24T10:00:00' });
  await page.waitForSelector('.count');
  assert.equal(await page.textContent('.count.c-yellow b'), '40'); ok('Dec 24 → all yellow (due within 10 days)');
  await ctx.close();
  const b = await open('', { admin: true, today: '2027-01-03T10:00:00' });
  await b.page.waitForSelector('.count');
  assert.equal(await b.page.textContent('.count.c-red b'), '40'); ok('Jan 3 with December missed → all red');
  await b.ctx.close();
}
// 3. Sticker → inspection form (no tabs), fail one item → needs attention on admin side
{
  const { page, errors, ctx } = await open('aed-50683843', { admin: false, phone: true });
  await page.waitForSelector('#ins');
  assert.equal(await page.isHidden('#tabs'), true); ok('sticker opens only the form (no menu)');
  assert.equal(await page.isDisabled('#go'), true);
  await page.fill('#by', 'Riley Medic');
  const checks = page.locator('.check');
  await checks.nth(0).locator('.pass').click(); await checks.nth(1).locator('.pass').click(); await checks.nth(2).locator('.fail').click();
  assert.match(await page.textContent('#ins'), /Pads expire\s*Feb 6, 2028/); assert.match(await page.textContent('#ins'), /Battery expires\s*Nov 16, 2027/); ok('form shows pad and battery expiration dates');
  await page.click('[data-diff="pads"]'); await page.fill('#pads', '2029-03');
  await page.fill('#notes', 'Razor missing from kit');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/form.png'), fullPage: true });
  await page.click('#go');
  await page.waitForSelector('.done'); ok('inspection saved; shows needs-attention result');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/form-done.png') });
  const saved = await page.evaluate(() => [...window.__docs].filter(([k]) => k.startsWith('inspections/')).map(([, v]) => v));
  assert.equal(saved.length, 1); assert.equal(saved[0].ok, false); assert.equal(saved[0].month, '2026-12'); assert.equal(saved[0].by, 'Riley Medic'); assert.equal(saved[0].padsExp, '2029-03-31'); assert.equal(saved[0].items.kit, 'fail'); ok('record has month, name, result, new pad date');
  assert.deepEqual(errors, []); await ctx.close();
}
// 4. Without write access → clear message
{
  const { page, ctx } = await open('aed-50683843', { canWrite: false, phone: true });
  await page.waitForSelector('#ins');
  await page.fill('#by', 'Someone'); for (let i = 0; i < 3; i++) await page.locator('.check').nth(i).locator('.pass').click();
  await page.click('#go'); await page.waitForSelector('.notice.bad');
  assert.match(await page.textContent('.notice.bad'), /Contributor/); ok('no write access → "ask to be added as a Contributor"');
  await ctx.close();
}
// 5. Admin: inspected AED turns green; needs attention → mark fixed; records + CSV; stickers PDF
{
  const extra = { 'inspections/i1': { aedId: 'aed-50683843', month: '2026-12', at: '2026-12-05T09:00', by: 'Pat', items: { ready: 'pass', clean: 'pass', kit: 'fail' }, ok: false, notes: 'Razor missing' },
    'inspections/i2': { aedId: 'aed-50687058', month: '2026-12', at: '2026-12-06T09:00', by: 'Pat', items: { ready: 'pass', clean: 'pass', kit: 'pass' }, ok: true, notes: '', padsExp: '2026-12-31' } };
  const { page, errors, ctx } = await open('', { admin: true, extra });
  await page.waitForSelector('.count');
  assert.equal(await page.textContent('.count.c-green b'), '2'); ok('inspected AEDs count green');
  assert.match(await page.textContent('#board'), /1 need attention/); ok('needs-attention alert shown');
  await page.click('.chip.attn'); await page.waitForSelector('.list .item');
  assert.equal(await page.locator('.list .item').count(), 1); ok('alert opens the filtered AED list');
  await page.click('.list .item'); await page.waitForSelector('#fixbtn');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/detail.png'), fullPage: true });
  await page.fill('#fixnote', 'Replaced rescue kit'); await page.click('#fixbtn');
  await page.waitForFunction(() => !document.querySelector('#fixbtn')); ok('mark fixed clears needs attention');
  await page.goto(base + '#aeds'); await page.click('[data-f="exp"]');
  assert.equal(await page.locator('.list .item').count(), 1); ok('pads typed on an inspection (expiring) flagged');
  await page.goto(base + '#records'); await page.waitForSelector('table');
  assert.equal(await page.locator('tbody tr').count(), 2); ok('records list this month');
  await page.click('#csv'); await page.waitForFunction(() => window.__saved.length === 1); ok('CSV export');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/records.png'), fullPage: true });
  await page.goto(base + '#stickers'); await page.waitForSelector('#base');
  await page.fill('#base', 'https://example.test/aedtrac'); await page.click('#savebase');
  await page.waitForSelector('.sticker svg'); ok('stickers show QR codes once the web address is set');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/stickers.png') });
  await page.click('#pdf'); await page.waitForFunction(() => window.__saved.length === 2, null, { timeout: 15000 });
  assert.match(await page.evaluate(() => window.__saved[1]), /AED stickers \(40\)\.pdf/); ok('sticker PDF (40 stickers)');
  assert.deepEqual(errors, []); await ctx.close();
}
// 6. Admin: add an AED
{
  const { page, errors, ctx } = await open('new', { admin: true });
  await page.waitForSelector('#df');
  await page.fill('#d-site', 'Addison Library'); await page.fill('#d-spot', 'Front desk'); await page.fill('#d-serial', '99999'); await page.fill('#d-address', '3900 Beltway Dr, Addison, TX 75001');
  await page.click('#df button[type=submit]'); await page.waitForURL(/#edit-aed-99999/);
  const rec = await page.evaluate(() => window.__docs.get('aeds/aed-99999'));
  assert.equal(rec.since, '2026-12'); assert.equal(typeof rec.lat, 'number'); ok('new AED saved, pinned with its address');
  assert.deepEqual(errors, []); await ctx.close();
}
// 7. Non-admin without a sticker link
{
  const { page, ctx } = await open('', { admin: false, phone: true });
  await page.waitForSelector('.splash'); assert.match(await page.textContent('.splash'), /Scan an AED sticker/); ok('non-admin sees only "scan a sticker"');
  if (shots) await page.screenshot({ path: path.join(root, 'tests/shots/overview-phone.png') });
  await ctx.close();
}
if (shots) { const { page, ctx } = await open('', { admin: true, phone: true }); await page.waitForSelector('.pin'); await page.screenshot({ path: path.join(root, 'tests/shots/overview-phone.png'), fullPage: true }); await ctx.close(); }
await browser.close(); server.close();
console.log(`\n${pass} checks passed`);
