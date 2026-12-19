// A Strength check's summary on a set row (trainers/strength-check.js): kept on a member's projected
// sets and on sets a coach logs for them, cleaned and bounded. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCheckRow } from '../trainers/strength-check.js';
import { cleanLog } from '../trainers/ops.js';
import { cleanWorkout } from '../trainers/projections.js';

const fig = peak => ({ peak, mean: peak - 8, rom: 412, spd: 530, curve: Array.from({ length: 21 }, (_, k) => 30 + k), reps: 3 });
const row = { id: 'scabc12', i: 1, role: 't', lvl: 'harder', ecc: 100, sd: 'L', setup: ' seat 4 ', m: fig(52.4), cab: { L: fig(26), R: fig(24) } };

test('cleanCheckRow keeps the figures and drops anything else', () => {
  const c = cleanCheckRow({ ...row, extra: 'x', m: { ...fig(52.4), junk: 1 } });
  assert.deepEqual(Object.keys(c).sort(), ['cab', 'ecc', 'i', 'id', 'lvl', 'm', 'role', 'sd', 'setup']);
  assert.equal(c.setup, 'seat 4');
  assert.equal(c.m.peak, 52.4);
  assert.equal(c.m.curve.length, 21);
  assert.equal(c.m.junk, undefined);
  assert.equal(cleanCheckRow({ id: 'bad id!', role: 't' }), null);
  assert.equal(cleanCheckRow({ id: 'x', role: 'z' }), null);
  assert.equal(cleanCheckRow('x'), null);
  assert.deepEqual(cleanCheckRow({ id: 'x', role: 't', m: { peak: -1, mean: 2 }, lvl: '<b>' }), { id: 'x', i: 0, role: 't', lvl: 'harder', ecc: 100 });
});

test('a set a coach logs for a member keeps its check summary', () => {
  const w = cleanLog({ id: 'w1', d: '2026-12-18', entries: [{ id: '0189', sets: [{ w: 0, r: 3, done: true, sc: row }] }] });
  assert.equal(w.entries[0].sets[0].sc.m.peak, 52.4);
  assert.equal(w.entries[0].sets[0].sc.sd, 'L');
});

test("a member's projected workout carries the check summary to their coach", () => {
  const p = cleanWorkout({ id: 'w1', d: '2026-12-18', start: 1, entries: [{ id: '0189', sets: [{ w: 0, r: 3, done: true, sc: row }, { w: 40, r: 8, done: true }] }] });
  assert.equal(p.entries[0].sets[0].sc.id, 'scabc12');
  assert.equal(p.entries[0].sets[0].sc.cab.R.peak, 24);
  assert.equal(p.entries[0].sets[1].sc, undefined);
});

// A member's own check rows ride in their synced state. An older app that does not know `sc`
// saves the workout without it: the server puts it back from the stored copy.
import { keepUnknown, stampPut } from '../sync-stamps.js';
test('own sync: a set\'s sc survives a writer that does not know it, and a plain save', () => {
  const sc = { id: 'c1', i: 0, role: 't', lvl: 'harder', ecc: 100, sd: 'L', m: { peak: 78, mean: 61, rom: 312, spd: 610, curve: [1, 2], reps: 3 } };
  const stored = { _ts: 10, workouts: [{ id: 'w1', d: '2026-12-17', entries: [{ id: '2611', sets: [{ w: 0, r: 3, done: true, sc }] }] }], routines: [] };
  const old = { _ts: 11, workouts: [{ id: 'w1', d: '2026-12-17', entries: [{ id: '2611', sets: [{ w: 0, r: 3, done: true }] }] }], routines: [] };
  const kept = keepUnknown(JSON.parse(JSON.stringify(stored)), old);
  assert.equal(kept.workouts[0].entries[0].sets[0].sc.m.peak, 78);
  const next = JSON.parse(JSON.stringify(stored)); next._ts = 12;
  const out = stampPut(JSON.parse(JSON.stringify(stored)), next, { now: 20 });
  const st = out?.state || out;
  assert.equal(st.workouts[0].entries[0].sets[0].sc.m.peak, 78);
});
