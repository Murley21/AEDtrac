// AEDtrac — pure logic (no screen code). Unit tested in tests/logic.test.mjs.

/** Local date as YYYY-MM-DD (never toISOString: that is UTC). */
export function ymd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const monthOf = (dateStr) => dateStr.slice(0, 7); // "2026-12-07" -> "2026-12"
export function prevMonth(m) {
  let [y, mo] = m.split('-').map(Number);
  mo -= 1; if (mo === 0) { mo = 12; y -= 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}
export function lastDayOf(m) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo, 0).getDate();
}
export function monthName(m, long = true) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleString('en-US', { month: long ? 'long' : 'short', year: 'numeric' });
}
/** Parse "YYYY-MM-DD" as a LOCAL date. */
export function parseDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function daysBetween(a, b) { // whole days from a to b
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}
export function niceDate(s) {
  if (!s) return '';
  return parseDay(s.slice(0, 10)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const YELLOW_DAYS = 10; // yellow when this many days or fewer are left in the month

/**
 * Monthly status of one AED (calendar month rule, owner 2026-12-07):
 *  green  = inspected this month
 *  red    = last month was missed (overdue) — stays red until inspected this month
 *  yellow = not inspected yet and 10 days or fewer left this month
 *  gray   = not inspected yet this month, last month done, more than 10 days left ("due by …")
 * A month before the AED was added (`since`, YYYY-MM) never counts as missed.
 */
export function monthStatus(aed, inspections, today = ymd()) {
  const m = monthOf(today);
  const mine = inspections.filter((i) => i.aedId === aed.id);
  const done = (month) => mine.some((i) => i.month === month);
  const daysLeft = lastDayOf(m) - Number(today.slice(8, 10));
  const since = aed.since || m;
  if (done(m)) return { color: 'green', label: 'Inspected this month', daysLeft };
  const prev = prevMonth(m);
  if (prev >= since && !done(prev)) return { color: 'red', label: 'Overdue', daysLeft };
  if (daysLeft <= YELLOW_DAYS) return { color: 'yellow', label: daysLeft === 0 ? 'Due today' : `Due in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`, daysLeft };
  return { color: 'gray', label: `Due by ${monthName(m, false).split(' ')[0]} ${lastDayOf(m)}`, daysLeft };
}

/** Newest first. */
export const byNewest = (a, b) => (b.at || '').localeCompare(a.at || '');

export function lastInspection(aedId, inspections) {
  return inspections.filter((i) => i.aedId === aedId).sort(byNewest)[0] || null;
}

/** Failed items of the latest failed inspection that has no fix after it, else null. */
export function needsAttention(aedId, inspections, fixes) {
  const failed = inspections.filter((i) => i.aedId === aedId && !i.ok).sort(byNewest)[0];
  if (!failed) return null;
  const fixed = fixes.some((f) => f.aedId === aedId && (f.at || '') >= (failed.at || ''));
  if (fixed) return null;
  return failed;
}

export const CHECKS = [
  { key: 'ready', label: 'Status indicator shows ready', hint: 'Green check / OK on the handle' },
  { key: 'clean', label: 'Unit clean, no visible damage', hint: 'No cracks, dents or fluid' },
  { key: 'kit', label: 'Rescue kit present', hint: 'Gloves, razor, scissors, CPR mask' },
];

export function failedLabels(insp) {
  return CHECKS.filter((c) => insp.items?.[c.key] === 'fail').map((c) => c.label);
}

/** Current pad / battery expiration: newest date typed on an inspection, else the AED record. */
export function currentExp(aed, inspections, field) {   // admins keep the date on the AED itself
  return aed[field] || '';
}

/** 'expired' | 'soon' (within 60 days) | 'ok' | '' (no date) */
export function expTone(dateStr, today = ymd()) {
  if (!dateStr) return '';
  const d = daysBetween(today, dateStr);
  if (d < 0) return 'expired';
  if (d <= 60) return 'soon';
  return 'ok';
}

const RANK = { red: 0, yellow: 1, gray: 2, green: 3 };
/** Worst color of several (for a map pin holding several AEDs). */
export function worst(colors) {
  return colors.slice().sort((a, b) => RANK[a] - RANK[b])[0] || 'gray';
}

/** CSV text (Excel-friendly). */
export function toCsv(rows) {
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? "'" + s : s; // stop spreadsheet formulas
    return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Typed date → 'YYYY-MM-DD'. '' when blank, null when it isn't a real date. Takes 1/27/2028, 01/27/28, 1-27-2028, 2028-01-27. */
export function parseTypedDate(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  let y, m, d, x;
  if ((x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = x;
  else if ((x = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) [, m, d, y] = x;
  else if ((x = t.match(/^(\d{2})(\d{2})(\d{4})$/))) [, m, d, y] = x;
  else return null;
  y = +y < 100 ? 2000 + +y : +y; m = +m; d = +d;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** 'YYYY-MM-DD' → 'MM/DD/YYYY' for a typing box. */
export const typedDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '');

/** "4545 Jimmy Doolittle Dr, Addison, TX 75001" → { street, city, state, zip } (whole text in street if it doesn't fit the pattern). */
export function splitAddress(addr) {
  const t = String(addr || '').trim();
  const m = t.match(/^(.*?),\s*([^,]+?),\s*([A-Za-z]{2})\.?\s*(\d{5}(?:-\d{4})?)?\s*$/);
  return m ? { street: m[1].trim(), city: m[2].trim(), state: m[3].toUpperCase(), zip: m[4] || '' } : { street: t, city: '', state: '', zip: '' };
}
/** Maker from the model name (for registry lists). */
export const maker = (model) => (/lifepak|physio/i.test(model || '') ? 'Stryker (Physio-Control)' : /zoll/i.test(model || '') ? 'ZOLL' : /heartstart|philips/i.test(model || '') ? 'Philips' : /powerheart|cardiac science/i.test(model || '') ? 'Cardiac Science' : /heartsine|samaritan/i.test(model || '') ? 'HeartSine' : /defibtech|lifeline/i.test(model || '') ? 'Defibtech' : /avive/i.test(model || '') ? 'Avive' : '');
