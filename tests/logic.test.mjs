import assert from 'node:assert/strict';
import test from 'node:test';
import * as L from '../site/logic.js';

const aed = { id: 'a1', since: '2026-11' };
const insp = (month, ok = true, at = month + '-05T10:00') => ({ aedId: 'a1', month, ok, at, items: {} });

test('green when inspected this month', () => {
  assert.equal(L.monthStatus(aed, [insp('2026-12')], '2026-12-07').color, 'green');
});
test('red when last month was missed', () => {
  assert.equal(L.monthStatus(aed, [], '2026-12-07').color, 'red');
  assert.equal(L.monthStatus(aed, [insp('2026-10')], '2026-12-07').color, 'red');
});
test('gray early in the month when last month was done', () => {
  const s = L.monthStatus(aed, [insp('2026-11')], '2026-12-07');
  assert.equal(s.color, 'gray'); assert.equal(s.label, 'Due by Dec 31');
});
test('yellow with 10 days or fewer left', () => {
  assert.equal(L.monthStatus(aed, [insp('2026-11')], '2026-12-20').color, 'gray');
  assert.equal(L.monthStatus(aed, [insp('2026-11')], '2026-12-21').color, 'yellow');
  assert.equal(L.monthStatus(aed, [insp('2026-11')], '2026-12-31').label, 'Due today');
  assert.equal(L.monthStatus(aed, [insp('2027-01')], '2027-02-18').color, 'yellow'); // Feb has 28 days
});
test('a new AED is never overdue for months before it was added', () => {
  assert.equal(L.monthStatus({ id: 'a1', since: '2026-12' }, [], '2026-12-07').color, 'gray');
  assert.equal(L.monthStatus({ id: 'a1', since: '2026-12' }, [], '2027-01-03').color, 'red');
});
test('January looks back to December', () => {
  assert.equal(L.prevMonth('2027-01'), '2026-12');
  assert.equal(L.monthStatus(aed, [insp('2026-12')], '2027-01-03').color, 'gray');
});
test('needs attention until fixed after the failure', () => {
  const bad = insp('2026-12', false, '2026-12-03T09:00');
  assert.ok(L.needsAttention('a1', [bad], []));
  assert.equal(L.needsAttention('a1', [bad], [{ aedId: 'a1', at: '2026-12-04T08:00' }]), null);
  assert.ok(L.needsAttention('a1', [bad], [{ aedId: 'a1', at: '2026-12-01T08:00' }]));
});
test('expiration tones and current dates', () => {
  assert.equal(L.expTone('2026-12-01', '2026-12-07'), 'expired');
  assert.equal(L.expTone('2027-01-20', '2026-12-07'), 'soon');
  assert.equal(L.expTone('2028-01-27', '2026-12-07'), 'ok');
  const a = { id: 'a1', padsExp: '2026-12-01' };
  assert.equal(L.currentExp(a, [{ aedId: 'a1', at: '2026-12-05T10:00', padsExp: '2028-06-30' }], 'padsExp'), '2026-12-01');   // the AED's own date wins
  assert.equal(L.currentExp({ id: 'a2' }, [], 'batteryExp'), '');
});
test('worst color and CSV', () => {
  assert.equal(L.worst(['green', 'yellow', 'gray']), 'yellow');
  assert.equal(L.worst(['green', 'red']), 'red');
  assert.equal(L.toCsv([['a,b', '=1+1', 'x"y']]), '"a,b",\'=1+1,"x""y"');
});

test('typed dates', () => {
  assert.equal(L.parseTypedDate('01/27/2028'), '2028-01-27');
  assert.equal(L.parseTypedDate('1/7/28'), '2028-01-07');
  assert.equal(L.parseTypedDate('11-22-2027'), '2027-11-22');
  assert.equal(L.parseTypedDate('2027-11-22'), '2027-11-22');
  assert.equal(L.parseTypedDate(''), '');
  assert.equal(L.parseTypedDate('02/30/2028'), null);
  assert.equal(L.parseTypedDate('13/01/2028'), null);
  assert.equal(L.parseTypedDate('soon'), null);
  assert.equal(L.typedDate('2028-01-27'), '01/27/2028');
  assert.equal(L.typedDate(''), '');
});

test('address parts and maker for registry export', () => {
  assert.deepEqual(L.splitAddress('4950 Keller Springs Rd #155, Addison, TX 75001'), { street: '4950 Keller Springs Rd #155', city: 'Addison', state: 'TX', zip: '75001' });
  assert.deepEqual(L.splitAddress('Squad car'), { street: 'Squad car', city: '', state: '', zip: '' });
  assert.equal(L.maker('Lifepak CR2'), 'Stryker (Physio-Control)');
  assert.equal(L.maker('Mystery 9000'), '');
});
