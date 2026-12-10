/* api/trainers/programme-shape.js is a hand copy of the shape rules of frontend/src/lib/programmes.js
   (the API image cannot import the frontend): the same caps, and the same answers from cleanWeek,
   normalizeProgramme and the remap plan import does (importedProgramme). Change both together. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../trainers/programme-shape.js';
import * as app from '../../frontend/src/lib/programmes.js';
import { REST } from '../../frontend/src/lib/rotation.js';

test('the caps are the app\'s', () => {
  for (const k of ['MAX_WEEKS', 'PCT_MIN', 'PCT_MAX', 'RPE_MIN', 'RPE_MAX', 'IMPORT_MAX_SEQUENCE', 'IMPORT_MAX_TARGETS']) assert.equal(api[k], app[k], k);
  assert.equal(api.REST, REST);
});

const SAMPLES = [
  null, 'x', {}, { id: '' }, { id: 'a' },
  { id: 'a', name: '  Block  ', weeks: [{ deload: true, rpe: 8.3, t: { sq: { pct: 75.2 }, 'r:bp': { rpe: 11 }, __proto__x: { pct: 29 } } }, null, 'x'] },
  { id: 'a', name: 'Loop', sequence: ['r1', 'rest', 3, '', 'r2'], days: { 1: ['r9'] }, weeks: Array.from({ length: 20 }, () => ({ rpe: 7 })) },
  { id: 'a', name: 'Rest only', sequence: ['rest'], days: { 0: 'r1', 1: ['r1', 2, 'r2'], 9: ['r3'], x: ['r4'] }, weeks: [] },
  { id: 'a', name: 'x'.repeat(100), days: [], weeks: 'no', extra: { kept: true } },
];

test('cleanWeek and normalizeProgramme give the app\'s answers', () => {
  for (const s of SAMPLES) {
    assert.deepEqual(api.normalizeProgramme(s), app.normalizeProgramme(s), JSON.stringify(s));
    for (const w of Array.isArray(s?.weeks) ? s.weeks : [s]) assert.deepEqual(api.cleanWeek(w), app.cleanWeek(w));
  }
});

test('remapProgramme maps routine ids as importedProgramme does', () => {
  const ridMap = { r1: 'c1', r2: 'c2' };
  for (const p of [
    { id: 'a', name: 'Days', days: { 1: ['r1', 'gone'], 3: ['gone'], 5: ['r2'] }, weeks: [{ t: { 'r1:sq': { pct: 70 }, 'gone:sq': { pct: 70 }, bp: { rpe: 8 } } }, { deload: true }] },
    { id: 'a', name: 'Loop', sequence: ['r2', 'rest', 'gone', 'r1'], weeks: [{ t: { 'gone:x': { pct: 80 } } }] },
    { id: 'a', name: 'None', days: { 1: ['gone'] }, weeks: [{}] },
  ]) {
    const want = app.importedProgramme(p, ridMap, {});
    const got = api.remapProgramme(api.normalizeProgramme(p), ridMap);
    if (want == null) { assert.equal(got, null); continue; }
    const { id, at, ...rest } = want;
    assert.deepEqual(app.normalizeProgramme({ ...got, id }), { id, ...rest }, p.name);
  }
});

test('sendableProgramme refuses past the caps instead of cutting', () => {
  const ok = { id: 'p', name: 'P', days: { 1: ['r1'] }, weeks: [{}] };
  assert.equal(api.sendableProgramme(ok).name, 'P');
  const code = p => { try { api.sendableProgramme(p); return 'ok'; } catch (e) { return `${e.status} ${e.code}`; } };
  assert.equal(code({ ...ok, weeks: Array.from({ length: 17 }, () => ({})) }), '413 too-big');
  assert.equal(code({ ...ok, days: undefined, sequence: Array.from({ length: 65 }, () => 'r1') }), '413 too-big');
  assert.equal(code({ ...ok, weeks: [{ t: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`e${i}`, { pct: 70 }])) }] }), '413 too-big');
  assert.equal(code({ ...ok, days: { 1: Array.from({ length: 9 }, (_, i) => `r${i}`) } }), '413 too-big');
  assert.equal(code({ ...ok, days: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, Array.from({ length: 5 }, (_, i) => `r${d}_${i}`)])) }), '413 too-big');
  assert.equal(code({ ...ok, weeks: 'x' }), '400 bad-programme');
  assert.equal(code({ ...ok, days: { 1: ['rest'] } }), '400 bad-programme');
  assert.equal(code([]), '400 bad-programme');
  // Only the fields the app reads go out: no `src`, no run state, nothing riding along.
  assert.deepEqual(Object.keys(api.sendableProgramme({ ...ok, src: 's', at: 1, blob: 'x' })).sort(), ['days', 'id', 'name', 'weeks']);
});
