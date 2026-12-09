/* Partner sessions on the Vitruvian (MJH Training fork, docs/dev/vitruvian.md) against the real
   server.js: only someone who may use the Vitruvian hosts; a friend joins by code from their own
   account; the host saves a joined friend's set into the friend's history, once per id, merged by
   the friend's devices; no join, an ended or expired session, or another host: refused. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
let clockNow = Date.now();
const mint = uid => {
  const payload = `${uid}:${clockNow + 30 * 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Adam Admin', admin: true, owner: true },
  { id: 'u_host', name: 'Hana Host', vitruvian: true },
  { id: 'u_host2', name: 'Hugo', vitruvian: true },
  { id: 'u_lea', name: 'Lea Maria Schmidt', email: 'lea@example.com' },
  { id: 'u_tim', name: 'Tim' },
  { id: 'u_plain', name: 'Pia' },
  ...['a', 'b', 'c', 'd', 'e'].map(x => ({ id: 'u_f' + x, name: 'Friend ' + x })),
];
const today = new Date().toISOString().slice(0, 10);

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-partner-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_lea.json'), JSON.stringify({
    unit: 'kg', _rev: 3, bodyweight: [{ d: today, w: 61.2 }],
    workouts: [{ id: 'w_old', d: today, start: Date.now() - 7200000, end: Date.now() - 7000000, name: 'Secret session', note: 'private note', entries: [{ id: 'squat', sets: [{ w: 50, r: 5, done: true }] }] }],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_tim.json'), JSON.stringify({ unit: 'lb', _rev: 1, workouts: [] }));
  const child = spawn(process.execPath, ['--import', './test/fake-clock.mjs', 'server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: 'on' }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.setNow = ms => new Promise(resolve => { clockNow = ms; child.once('message', () => resolve()); child.send({ now: ms }); });
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${mint(who)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.state = uid => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${uid}.json`), 'utf8'));
  h.audit = () => fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return h;
}

const set = (id, extra = {}) => ({
  id, d: today, start: clockNow - 60000, end: clockNow, name: 'Vitruvian', note: 'Vitruvian · Old School · 8 kg per cable',
  entries: [{ id: '0861', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 }, sets: [{ w: 16, r: 8, done: true, src: 'vitruvian', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 } }] }],
  ...extra,
});

test('who may host; a friend joins by code; the host sees first names only; the set lands in the friend\'s history once', async t => {
  const h = await start(t);
  const { call } = h;
  // Only an admin or someone with "May use the Vitruvian" hosts.
  assert.equal((await call('u_plain', 'POST', '/api/partner/sessions', {})).status, 403);
  assert.equal((await call(null, 'POST', '/api/partner/sessions', {})).status, 401);
  assert.equal((await call('u_admin', 'POST', '/api/partner/sessions', {})).status, 200);
  const made = await call('u_host', 'POST', '/api/partner/sessions', {});
  assert.equal(made.status, 200);
  const { id, code } = made.body;
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.equal(made.body.url, `http://localhost:8080/#/partner/${code}`);
  assert.deepEqual(made.body.people, []);
  assert.ok(made.body.expires - Date.now() <= 3 * 3600000 + 5000);

  // No join: refused.
  let r = await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_1') });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'not-joined');
  assert.equal(h.state('u_lea')._rev, 3);

  // The preview says whose session it is and joins nothing; the confirm joins.
  r = await call('u_lea', 'POST', '/api/partner/sessions/join', { code: code.toLowerCase() });
  assert.deepEqual({ ...r.body, expires: 0 }, { ok: true, joined: false, host: 'Hana', expires: 0 });
  assert.deepEqual((await call('u_host', 'GET', `/api/partner/sessions/${id}`)).body.people, []);
  r = await call('u_lea', 'POST', '/api/partner/sessions/join', { code, confirm: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.id, id);
  assert.equal(r.body.host, 'Hana');
  assert.equal((await call('u_tim', 'POST', '/api/partner/sessions/join', { code, confirm: true })).status, 200);
  assert.equal((await call('u_host', 'POST', '/api/partner/sessions/join', { code, confirm: true })).body.code, 'self');
  assert.equal((await call('u_lea', 'POST', '/api/partner/sessions/join', { code: 'ZZZZZZ', confirm: true })).status, 404);

  // The host sees first names and units, nothing of their history.
  const seen = await call('u_host', 'GET', `/api/partner/sessions/${id}`);
  assert.deepEqual(seen.body.people, [{ id: 'u_lea', firstName: 'Lea', unit: 'kg' }, { id: 'u_tim', firstName: 'Tim', unit: 'lb' }]);
  const raw = JSON.stringify(seen.body);
  for (const leak of ['Schmidt', 'lea@example.com', 'Secret session', 'private note', '61.2']) assert.equal(raw.includes(leak), false, leak);

  // Saved, labelled, in day order, one revision further; a retry writes nothing.
  r = await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_1') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, id: 'vt_1', duplicate: false });
  let S = h.state('u_lea');
  assert.equal(S._rev, 4);
  const w = S.workouts.find(x => x.id === 'vt_1');
  assert.equal(w._by.kind, 'partner');
  assert.equal(w._by.name, 'Hana');
  assert.deepEqual(w.entries[0].sets[0], { w: 16, r: 8, done: true, src: 'vitruvian', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 } });
  assert.equal(S.workouts[S.workouts.length - 1].id, 'vt_1');
  r = await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_1') });
  assert.deepEqual(r.body, { ok: true, id: 'vt_1', duplicate: true });
  assert.equal(h.state('u_lea')._rev, 4);
  // Not for the host themself, and a bad workout is a 400.
  assert.equal((await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_host', workout: set('vt_x') })).body.code, 'self');
  assert.equal((await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: { id: 'vt_bad', d: today, entries: [] } })).status, 400);

  // Another host cannot see or use it, and a joined friend cannot post into it.
  assert.equal((await call('u_host2', 'GET', `/api/partner/sessions/${id}`)).body.code, 'not-host');
  assert.equal((await call('u_host2', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_2') })).body.code, 'not-host');
  assert.equal((await call('u_host2', 'POST', `/api/partner/sessions/${id}/end`, {})).status, 403);
  assert.equal((await call('u_tim', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_2') })).status, 403);
  assert.equal((await call('u_host', 'GET', '/api/partner/sessions/ps_AAAAAAAAAAAAAAAA')).status, 404);

  // Lea's phone, still on the old revision, logs its own workout: a conflict carrying the set,
  // then the merged document at the current revision keeps both.
  const phone = { ...h.state('u_lea'), _rev: 3 };
  phone.workouts = phone.workouts.filter(x => x.id !== 'vt_1').concat([{ id: 'phone_1', d: today, start: clockNow, end: clockNow, name: 'Run', entries: [{ id: 'run', sets: [{ min: 20, done: true }] }], _ts: clockNow }]);
  const stale = await call('u_lea', 'PUT', '/api/data', { state: phone, baseRev: 3, stamped: true });
  assert.equal(stale.status, 409);
  const server = stale.body.state;
  assert.ok(server.workouts.some(x => x.id === 'vt_1'));
  const merged = { ...server, workouts: [...server.workouts, phone.workouts.find(x => x.id === 'phone_1')] };
  const ok = await call('u_lea', 'PUT', '/api/data', { state: merged, baseRev: server._rev, stamped: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  S = h.state('u_lea');
  assert.ok(S.workouts.some(x => x.id === 'vt_1'));
  assert.ok(S.workouts.some(x => x.id === 'phone_1'));

  // The host ends it: refused from then on, and the code joins nothing.
  assert.equal((await call('u_host', 'POST', `/api/partner/sessions/${id}/end`, {})).status, 200);
  r = await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout: set('vt_3') });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'ended');
  assert.equal((await call('u_fa', 'POST', '/api/partner/sessions/join', { code, confirm: true })).status, 404);
  assert.equal((await call('u_host', 'GET', `/api/partner/sessions/${id}`)).body.ended, true);

  // Audited with ids only.
  const evs = h.audit().filter(e => /^partner\./.test(e.ev));
  assert.deepEqual(evs.filter(e => e.msg === id).map(e => e.ev), ['partner.create', 'partner.join', 'partner.join', 'partner.end']);
  assert.ok(evs.every(e => !JSON.stringify(e).includes('Secret')));
});

test('at most 5 join; a session expires after 3 hours; a new one ends the last', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/partner/sessions', {})).body;
  for (const x of ['a', 'b', 'c', 'd', 'e']) assert.equal((await call('u_f' + x, 'POST', '/api/partner/sessions/join', { code, confirm: true })).status, 200);
  const full = await call('u_lea', 'POST', '/api/partner/sessions/join', { code, confirm: true });
  assert.equal(full.status, 409);
  assert.equal(full.body.code, 'full');
  // Joining again is fine (already in).
  assert.equal((await call('u_fa', 'POST', '/api/partner/sessions/join', { code, confirm: true })).status, 200);

  // A second session ends the first.
  const second = (await call('u_host', 'POST', '/api/partner/sessions', {})).body;
  assert.equal((await call('u_host', 'GET', `/api/partner/sessions/${id}`)).body.ended, true);
  assert.equal((await call('u_tim', 'POST', '/api/partner/sessions/join', { code: second.code, confirm: true })).status, 200);
  fs.writeFileSync(path.join(h.dataDir, 'state-u_tim.json'), JSON.stringify({ unit: 'lb', _rev: 1, workouts: [] }));
  assert.equal((await call('u_host', 'POST', `/api/partner/sessions/${second.id}/workouts`, { uid: 'u_tim', workout: set('vt_t1') })).status, 200);

  // Three hours on: expired, nothing more goes in, and the code joins nothing.
  await h.setNow(Date.now() + 3 * 3600000 + 1000);
  const r = await call('u_host', 'POST', `/api/partner/sessions/${second.id}/workouts`, { uid: 'u_tim', workout: set('vt_t2') });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'ended');
  assert.equal((await call('u_lea', 'POST', '/api/partner/sessions/join', { code: second.code, confirm: true })).status, 404);
  assert.equal(h.state('u_tim').workouts.length, 1);
});

// What the trainer actually sends, copied from the client helpers' output (log-set.ts remoteWorkoutOf,
// machine-rotation.ts stationWorkout): an Old School set, an Echo set (weight 0), an lb member's set,
// a reps station, a timed station and a station with no weight. Each must be accepted as it is.
test('the trainer\'s real payloads are accepted: machine sets and circuit stations', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/partner/sessions', {})).body;
  assert.equal((await call('u_lea', 'POST', '/api/partner/sessions/join', { code, confirm: true })).status, 200);
  const at = { d: today, start: clockNow - 45000, end: clockNow };
  const machine = (n, set, vit) => ({ id: `vt_p${n}_abcdef12`, ...at, name: 'Vitruvian', note: 'Vitruvian', routineIds: n === 1 ? ['r1'] : [], entries: [{ id: '0861', vitruvian: vit, sets: [{ ...set, done: true, src: 'vitruvian', vitruvian: vit }] }] });
  const station = (n, set) => ({ id: `vt_p${n}_abcdef12`, d: today, start: clockNow, end: clockNow, name: 'Circuit A', routineIds: [], entries: [{ id: '0001', sets: [{ ...set, done: true }] }] });
  const payloads = [
    machine(1, { w: 10, r: 8 }, { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 }),
    machine(2, { w: 0, r: 8 }, { v: 1, mode: 'echo', reps: 8, echoLevel: 'hard', eccentricPct: 75 }),
    machine(3, { w: 55.1, r: 8 }, { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 12.5 }),
    station(4, { w: 20, r: 12 }),
    station(5, { w: 0, sec: 40 }),
    station(6, { w: 0, r: 10 }),
  ];
  for (const workout of payloads) {
    const r = await call('u_host', 'POST', `/api/partner/sessions/${id}/workouts`, { uid: 'u_lea', workout });
    assert.equal(r.status, 200, `${workout.id}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(h.state('u_lea').workouts.filter(w => /^vt_p\d/.test(w.id)).length, 6);
});

test('wrong codes back off', async t => {
  const h = await start(t);
  let last;
  for (let i = 0; i < 12; i++) last = await h.call('u_lea', 'POST', '/api/partner/sessions/join', { code: 'QQQQQ' + (i % 9), confirm: true });
  assert.equal(last.status, 429);
  assert.equal(last.body.code, 'rate-limited');
});
