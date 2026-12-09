/* What a workout says on the practice calendar (tyc/practice-shape.js): markers, Functional
 * Ashtanga focus in the exact ashtanga.tech words, body parts, the note, the link, the date, and
 * the limits. The vocabulary is the generated api/tyc/fa-vocab.json, checked here against its
 * generator's rules too. The same case table runs under vitest (frontend). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepareVocab, practiceShape, markersOf, routineFocus, keyOf, localDateOf, MAX_ITEMS, MAX_ITEM } from '../tyc/practice-shape.js';
import { buildVocab, slugOf } from '../scripts/build-fa-vocab.mjs';
import { LIB_BY_ID } from '../coach/core/library.js';
import { MARKER_CASES, ROUTINE_CASES, EXERCISE_CASES } from './tyc-practice-shape.cases.mjs';

const RAW = JSON.parse(fs.readFileSync(new URL('../tyc/fa-vocab.json', import.meta.url), 'utf8'));
const V = prepareVocab(RAW);
const exercise = id => LIB_BY_ID.get(id) || null;
const one = (name, extra = {}) => ({ id: 'w', d: '2026-12-09', entries: [{ id: 'c1', sets: [{ done: true }] }], ...extra, _name: name });
const shapeOfExercise = name => practiceShape(one(name), { customEx: [{ id: 'c1', n: name, bp: 'upper legs' }] }, { vocab: V, exercise });

test('the vocabulary: 36 joint movements and 78 poses, exact titles, archive slugs', () => {
  assert.equal(RAW.movements.length, 36);
  assert.equal(RAW.poses.length, 78);
  const titles = RAW.movements.map(m => m.title);
  for (const t of ['Hip External Rotation', 'Shoulder Flexion', 'Ankle Dorsiflexion', 'Ankle & Foot Joint Eversion', 'Wrist Joint Extension', 'Cervical Flexion', 'Toe Flexion']) assert.ok(titles.includes(t), t);
  for (const t of titles) assert.match(t, /^([A-Z][a-z]+|&)( ([A-Z][a-z]+|&))*$/, `${t} in Title Case`);
  const pose = n => RAW.poses.find(p => p.title === n);
  assert.equal(pose('Marichyasana D').slug, 'marichyasana-d');
  assert.equal(pose('Sirsasana Series').slug, 'sirsasana-series-2');
  assert.equal(pose('Yoga Mudra, Padmasana, Utpluthih').slug, 'yoga-mudra-padmasana-utpluthih');
  assert.equal(RAW.movements.find(m => m.title === 'Toe Flexion').slug, 'toes-flexion');
  assert.equal(slugOf('Ankle & Foot Joint Eversion'), 'ankle-foot-joint-eversion');
  // The generator's rules on a small export.
  const v = buildVocab([{ post_title: 'Hip Flexion in Navasana' }, { post_title: 'Ankle &#038; Foot Joint Eversion in Navasana' }, { post_title: 'Hip Flexion in Sirsasana Series' }]);
  assert.deepEqual(v.movements, [{ title: 'Ankle & Foot Joint Eversion', slug: 'ankle-eversion' }, { title: 'Hip Flexion', slug: 'hip-flexion' }]);
  assert.deepEqual(v.poses, [{ title: 'Navasana', slug: 'navasana' }, { title: 'Sirsasana Series', slug: 'sirsasana-series-2' }]);
  assert.throws(() => buildVocab([{ post_title: 'Navasana' }]), /not "<Movement> in <Pose>"/);
});

test('keys: "Ankle & Foot Joint Dorsiflexion" is "Ankle Dorsiflexion", "Spinal" is "Spine"', () => {
  assert.equal(keyOf('Ankle & Foot Joint Dorsiflexion'), keyOf('Ankle Dorsiflexion'));
  assert.equal(keyOf('Hip Joint External Rotation'), keyOf('Hip External Rotation'));
  assert.equal(keyOf('Spinal Rotation'), keyOf('Spine Rotation'));
  assert.equal(keyOf('Toes Extension'), keyOf('Toe Extension'));
});

test('markers from routine and exercise names', () => {
  for (const [routines, exercises, want] of MARKER_CASES) assert.deepEqual(markersOf(routines, exercises), want, JSON.stringify([routines, exercises]));
});

test('routine names: exactly the pose or movement before " · ", never one inside another', () => {
  for (const [name, want] of ROUTINE_CASES) {
    const r = routineFocus(name, V);
    assert.deepEqual({ pose: r.pose?.title || null, movement: r.movement?.title || null }, want, name);
  }
});

test('custom exercise names: the joint movement, in the ashtanga.tech title', () => {
  for (const [name, want] of EXERCISE_CASES) assert.deepEqual(shapeOfExercise(name).focus.joints, want ? [want] : [], name);
});

test('a pose routine: pose, joints from its exercises, body parts, note, link', () => {
  const S = {
    routines: [{ id: 'r1', name: 'Marichyasana D · FRC prep (short)' }],
    customEx: [{ id: 'a', n: 'Hip Joint External Rotation PAILs & RAILs', bp: 'upper legs' }, { id: 'b', n: 'Shoulder Internal Rotation Lift-Offs', bp: 'shoulders' }, { id: 'c', n: 'Knee Flexion Hovers', bp: 'upper legs' }],
  };
  const w = { id: 'w1', d: '2026-12-09', start: 1_000_000, end: 1_000_000 + 41 * 60000, routineIds: ['r1'], name: 'Marichyasana D · FRC prep (short)',
    entries: [{ id: 'a', sets: [{ done: true }] }, { id: 'b', sets: [{ done: true }] }, { id: 'c', sets: [{ done: false }] }, { id: '0025', sets: [{ w: 60, r: 8, done: true }] }] };
  assert.deepEqual(practiceShape(w, S, { vocab: V, exercise }), {
    local_date: '2026-12-09',
    title: 'Marichyasana D · FRC prep (short)',
    duration_min: 41,
    note: 'Marichyasana D, Hip External Rotation, Shoulder Internal Rotation',
    markers: ['body'],
    focus: { joints: ['Hip External Rotation', 'Shoulder Internal Rotation'], poses: ['Marichyasana D'], muscles: ['upper legs', 'shoulders', 'chest'] },
    link: 'https://ashtanga.tech/functional-ashtanga/?pose=marichyasana-d',
  }, 'Knee Flexion was not done, so it is not there');
});

test('links: one pose, else one movement, else none', () => {
  const S = { routines: [{ id: 'p1', name: 'Navasana · FRC prep (short)' }, { id: 'p2', name: 'Bakasana · FRC prep (short)' }, { id: 'm1', name: 'Hip Flexion · FRC focus' }, { id: 'm2', name: 'Knee Flexion · FRC focus' }, { id: 'x', name: 'Push day' }] };
  const link = ids => practiceShape({ id: 'w', d: '2026-12-09', routineIds: ids, entries: [] }, S, { vocab: V }).link;
  assert.equal(link(['m1']), 'https://ashtanga.tech/functional-ashtanga/?movements=hip-flexion');
  assert.equal(link(['p1', 'm1']), 'https://ashtanga.tech/functional-ashtanga/?pose=navasana');
  assert.equal(link(['p1', 'p2']), undefined);
  assert.equal(link(['m1', 'm2']), undefined);
  assert.equal(link(['x']), undefined);
  // The older one-routine field.
  assert.equal(practiceShape({ id: 'w', d: '2026-12-09', routineId: 'p2', entries: [] }, S, { vocab: V }).link, 'https://ashtanga.tech/functional-ashtanga/?pose=bakasana');
});

test('a freestyle workout: title from its name, note from its exercises, no focus, no link', () => {
  const s = practiceShape({ id: 'w', d: '2026-12-09', name: 'Lower body strength', entries: [{ id: '0025', sets: [{ done: true }] }] }, {}, { vocab: V, exercise });
  assert.equal(s.title, 'Lower body strength');
  assert.equal(s.note, 'barbell bench press');
  assert.deepEqual(s.focus, { joints: [], poses: [], muscles: ['chest'] });
  assert.equal('link' in s, false);
  assert.equal(s.duration_min, null);
  assert.equal(practiceShape({ id: 'w', d: '2026-12-09', entries: [] }, {}, { vocab: V }).title, 'Workout');
});

test('local date: the day the app filed it, else the end in the reported zone', () => {
  const end = Date.parse('2026-12-10T03:30:00Z');   // 22:30 on the 9th in New York
  assert.equal(localDateOf({ d: '2026-12-09', end }, {}), '2026-12-09');
  assert.equal(localDateOf({ end }, { reminder: { tz: 'America/New_York' } }), '2026-12-09');
  assert.equal(localDateOf({ end }, {}), '2026-12-10', 'UTC without a zone');
  assert.equal(localDateOf({ end }, { reminder: { tz: 'Not/AZone' } }), '2026-12-10');
  assert.equal(localDateOf({}, {}), null);
});

test('limits: at most 20 items of at most 60 characters each', () => {
  const customEx = Array.from({ length: 30 }, (_, i) => ({ id: 'c' + i, n: 'Exercise ' + i, bp: 'part ' + i + ' ' + 'x'.repeat(80) }));
  const s = practiceShape({ id: 'w', d: '2026-12-09', entries: customEx.map(c => ({ id: c.id, sets: [{ done: true }] })) }, { customEx }, { vocab: V });
  assert.equal(s.focus.muscles.length, MAX_ITEMS);
  assert.ok(s.focus.muscles.every(m => m.length <= MAX_ITEM));
  assert.ok(s.note.length <= 300);
  for (const t of [...RAW.movements, ...RAW.poses]) assert.ok(t.title.length <= MAX_ITEM, t.title);
});
