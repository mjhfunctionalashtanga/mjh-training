/* MJH fork: POST /api/workouts/append (workout-append.js, docs/dev/mjh-tvos.md "Saving sets").
   The Apple TV app files a finished Vitruvian set without holding the profile. What has to hold:
   the workout is the web's for the same set, nothing else in the document changes, a retry is not
   a second workout, a profile with no document is never created from one set. Real server.js in a
   child for the route. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { buildSetWorkout, appendSet, cleanVitruvianSettings, insertChronological } from '../workout-append.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const NOW = Date.parse('2026-12-09T18:30:00');

function mint(uid, kind) {
  const payload = `${uid}:${Date.now() + 86400000}:0${kind ? ':' + kind : ''}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const cookie = uid => ({ Cookie: `gymsid=${mint(uid, 'c')}`, 'Content-Type': 'application/json' });
// The TV is a paired device: a Bearer and no Origin, as the phone.
const bearer = uid => ({ Authorization: `Bearer ${mint(uid, 'b')}`, 'Content-Type': 'application/json' });

const set = (over = {}) => ({
  id: 'tv0123456789abcdef', d: '2026-12-09', start: NOW - 120000, end: NOW - 30000,
  exercise: '0861', reps: 8, kgPerCable: 5,
  vit: { v: 1, mode: 'oldSchool', kgPerCable: 5, reps: 8 },
  note: 'Vitruvian · Old School · 5 kg per cable · 18:28:00',
  ...over,
});

test('the workout is the one the web files for the same set', async () => {
  const { buildLoggedWorkout } = await import('../../frontend/src/lib/log-workout.js');
  const body = set();
  const ours = buildSetWorkout(body, { now: NOW }).workout;
  // log-set.ts setLogInput for the same set, then log-workout.js, then markVitruvianRow.
  const web = buildLoggedWorkout({ unit: 'kg', workouts: [], customEx: [] }, {
    date: body.d, unit: 'kg', durationMin: 2, name: 'Vitruvian', note: body.note,
    exercises: [{ exercise: '0861', sets: [{ reps: 8, weight: 10 }] }],
  }, { now: NOW }).workout;
  web.entries[0].sets[0] = { ...web.entries[0].sets[0], src: 'vitruvian', vit: cleanVitruvianSettings(body.vit) };
  // The id and the clock are the device's own; every other key, in the same order, is the web's.
  const strip = w => { const { id, start, end, ...rest } = w; return rest; };
  assert.deepEqual(Object.keys(ours), Object.keys(web));
  assert.equal(JSON.stringify(strip(ours)), JSON.stringify(strip(web)));
  assert.equal(ours.id, body.id);
  assert.equal(ours.start, body.start);
});

test('Echo logs no weight, a lb profile gets its own unit, the shape is checked', () => {
  const echo = buildSetWorkout(set({ kgPerCable: undefined, vit: { v: 1, mode: 'echo', echoLevel: 'harder', eccentricPct: 75, reps: 6 }, note: '' }), { now: NOW }).workout;
  assert.equal(echo.entries[0].sets[0].w, 0);
  assert.equal(echo.entries[0].topW, null);
  assert.equal(echo.note, 'Vitruvian · Echo Harder');
  assert.equal(echo.vol, 0);
  const lb = buildSetWorkout(set(), { unit: 'lb', now: NOW }).workout;
  assert.equal(lb.entries[0].sets[0].w, 22);   // 10 kg = 22.05 lb, to 0.1 as log-workout.js
  for (const bad of [
    set({ id: 'x' }), set({ d: '2026-13-40' }), set({ reps: 0 }), set({ reps: 2.5 }), set({ kgPerCable: 101 }),
    set({ vit: { mode: 'zumba', reps: 8, kgPerCable: 5 } }), set({ vit: { mode: 'pump', reps: 8, kgPerCable: 5.2 } }),
    set({ end: NOW - 200000 }), set({ start: NOW + 2 * 86400000, end: NOW + 2 * 86400000 }), set({ exercise: '../x' }),
    null, [], 'set',
  ]) assert.ok(buildSetWorkout(bad, { now: NOW }).error, JSON.stringify(bad));
});

test('appendSet files in day order, leaves everything else alone, and refuses a repeat', () => {
  const doc = { unit: 'kg', _ts: 5, routines: [{ id: 'r1', name: 'Pull', ex: [] }], workouts: [{ id: 'a', d: '2026-12-08', start: 1 }, { id: 'c', d: '2026-12-10', start: 1 }], weights: [{ d: '2026-12-01', w: 80 }] };
  const before = JSON.stringify(doc);
  const w = buildSetWorkout(set(), { now: NOW }).workout;
  const r = appendSet(doc, w, { now: NOW });
  assert.equal(JSON.stringify(doc), before, 'the input is not touched');
  assert.deepEqual(r.state.workouts.map(x => x.id), ['a', w.id, 'c']);
  assert.equal(r.state.workouts[1]._ts, NOW, 'filed before a later workout: stamped, as appendLoggedWorkout');
  assert.equal(r.state._ts, NOW);
  const { workouts: _a, _ts: _b, ...restAfter } = r.state;
  const { workouts: _c, _ts: _d, ...restBefore } = JSON.parse(before);
  assert.equal(JSON.stringify(restAfter), JSON.stringify(restBefore), 'nothing else changes, key order included');
  assert.deepEqual(appendSet(r.state, w, { now: NOW }), { duplicate: true });
  assert.deepEqual(insertChronological([], w), [w]);
});

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-append-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'u_tv_1', name: 'One', created: new Date().toISOString() }, { id: 'u_tv_2', name: 'Two', created: new Date().toISOString() }],
    creds: [], subs: [], invites: []
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  return h;
}

test('POST /api/workouts/append over a paired device token', async t => {
  const h = await startServer(t);
  const file = uid => path.join(h.dataDir, `state-${uid}.json`);
  const onDisk = uid => JSON.parse(fs.readFileSync(file(uid), 'utf8'));
  const append = async (body, uid = 'u_tv_1', hdr = bearer) => {
    const r = await fetch(`${h.api}/api/workouts/append`, { method: 'POST', headers: hdr(uid), body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const now = Date.now();
  const today = set({ start: now - 120000, end: now - 30000, d: new Date(now).toISOString().slice(0, 10) });

  // Not signed in, then a profile with no document: refused, and no file appears.
  let r = await fetch(`${h.api}/api/workouts/append`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(today) });
  assert.equal(r.status, 401);
  r = await append(today);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'no-state');
  assert.equal(fs.existsSync(file('u_tv_1')), false, 'one set never creates a profile');

  // The profile as another device synced it.
  const S = {
    _ts: 100, unit: 'kg',
    routines: [{ id: 'r1', name: 'Pull', ex: [{ id: '0861', sets: 3, reps: 10, vitruvian: { v: 1, mode: 'pump', kgPerCable: 7.5, reps: 12 } }] }],
    workouts: [{ id: 'w1', d: '2026-09-01', start: 1, entries: [] }],
    exWeights: { '0861': { w: 30, d: '2026-09-01' } },
    measurements: [{ d: '2026-09-01', waist: 80 }],
  };
  let put = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: cookie('u_tv_1'), body: JSON.stringify({ state: S, baseRev: 0 }) });
  assert.equal(put.status, 200);
  const before = onDisk('u_tv_1');

  r = await append(today);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.added, true);
  assert.equal(r.body.rev, before._rev + 1);
  const after = onDisk('u_tv_1');
  assert.deepEqual(after.workouts.map(w => w.id), ['w1', today.id]);
  const row = after.workouts[1].entries[0].sets[0];
  assert.deepEqual(row, { w: 10, r: 8, done: true, src: 'vitruvian', vit: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 } });
  for (const k of ['routines', 'exWeights', 'measurements', 'unit']) {
    assert.equal(JSON.stringify(after[k]), JSON.stringify(before[k]), `${k} is untouched`);
  }
  assert.equal(JSON.stringify(after.workouts[0]), JSON.stringify(before.workouts[0]), 'the other workout is untouched');

  // A retry of the same set: no second workout, no write.
  r = await append(today);
  assert.equal(r.status, 200);
  assert.equal(r.body.added, false);
  assert.equal(onDisk('u_tv_1')._rev, after._rev);
  assert.equal(onDisk('u_tv_1').workouts.length, 2);

  // A device that pulls afterwards sees it, and its own PUT over what it pulled keeps it.
  const got = await (await fetch(`${h.api}/api/data`, { headers: cookie('u_tv_1') })).json();
  assert.equal(got.state.workouts.length, 2);
  put = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: cookie('u_tv_1'), body: JSON.stringify({ state: got.state, baseRev: got.rev, baseWid: got.state._wid }) });
  assert.equal(put.status, 200);
  assert.equal(onDisk('u_tv_1').workouts.length, 2);
  // A device that pushes over the document it had before the set is refused (409) and merges.
  put = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: cookie('u_tv_1'), body: JSON.stringify({ state: before, baseRev: before._rev }) });
  assert.equal(put.status, 409);
  assert.equal(onDisk('u_tv_1').workouts.length, 2);

  // A bad set is refused and changes nothing; another profile's document is never touched.
  const rev = onDisk('u_tv_1')._rev;
  r = await append(set({ id: 'tv-bad-reps-000', reps: 0 }));
  assert.equal(r.status, 400);
  assert.equal(onDisk('u_tv_1')._rev, rev);
  assert.equal(fs.existsSync(file('u_tv_2')), false);
});
