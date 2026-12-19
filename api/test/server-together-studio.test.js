/* One code for the studio and home (MJH Training fork, docs/dev/partner-session.md, "One code"),
   against the real server.js. The old partner session's tests, ported onto the together session:
   someone asks to join "here in the studio" or "at home"; the host lets them in; for a studio
   joiner, and only while the session is live, the host's device saves their set into THEIR OWN
   history (POST /api/together/sessions/{id}/workouts), once per id, merged by their devices. A home
   joiner, someone waiting, someone who left, another person or another host: refused. The limits
   (5 in the studio, 4 at home), expiry, and a restart that keeps who joined in the studio. */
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
  { id: 'u_host', name: 'Hana Host' },
  { id: 'u_host2', name: 'Hugo' },
  { id: 'u_lea', name: 'Lea Maria Schmidt', email: 'lea@example.com' },
  { id: 'u_tim', name: 'Tim' },
  { id: 'u_ola', name: 'Ola Home', liveName: true },
  { id: 'u_plain', name: 'Pia' },
  ...['a', 'b', 'c', 'd', 'e', 'f'].map(x => ({ id: 'u_f' + x, name: 'Friend ' + x })),
];
const today = new Date().toISOString().slice(0, 10);

async function boot(t, dataDir) {
  const child = spawn(process.execPath, ['--import', './test/fake-clock.mjs', 'server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: 'on' }
  });
  const h = { log: '', dataDir, child };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => child.kill('SIGKILL'));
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

async function start(t) {
  clockNow = Date.now();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-together-studio-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_lea.json'), JSON.stringify({
    unit: 'kg', _rev: 3, bodyweight: [{ d: today, w: 61.2 }],
    workouts: [{ id: 'w_old', d: today, start: Date.now() - 7200000, end: Date.now() - 7000000, name: 'Secret session', note: 'private note', entries: [{ id: 'squat', sets: [{ w: 50, r: 5, done: true }] }] }],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_tim.json'), JSON.stringify({ unit: 'lb', _rev: 1, workouts: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_ola.json'), JSON.stringify({ unit: 'kg', _rev: 1, workouts: [] }));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return boot(t, dataDir);
}

const S = id => `/api/together/sessions/${id}`;
const set = (id, extra = {}) => ({
  id, d: today, start: clockNow - 60000, end: clockNow, name: 'Vitruvian', note: 'Vitruvian · Old School · 8 kg per cable',
  entries: [{ id: '0861', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 }, sets: [{ w: 16, r: 8, done: true, src: 'vitruvian', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 } }] }],
  ...extra,
});
/** Asks to join `where`, and the host lets them in. */
async function letIn(call, host, uid, code, id, where) {
  const asked = await call(uid, 'POST', '/api/together/join', { code, confirm: true, where });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.deepEqual([asked.body.joined, asked.body.waiting, asked.body.where], [false, true, where]);
  const w = (await call(host, 'GET', S(id))).body.waiting.find(x => x.name === USERS.find(u => u.id === uid).name.split(' ')[0]);
  assert.equal(w.where, where);
  const r = await call(host, 'POST', S(id) + '/admit', { wk: w.wk, admit: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('join with a studio or home choice; the host lets them in; only a studio joiner\'s history takes the host\'s write, once', async t => {
  const h = await start(t);
  const { call } = h;
  const made = await call('u_host', 'POST', '/api/together/sessions', {});
  assert.equal(made.status, 200);
  const { id, code } = made.body;
  assert.equal(made.body.url, `http://localhost:8080/#/together/${code}`);
  assert.deepEqual(made.body.joiners, []);

  // No join: refused, and nothing written.
  let r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_1') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  assert.equal(h.state('u_lea')._rev, 3);

  // The preview joins nothing. Asking "in the studio" waits; still nothing may be written.
  r = await call('u_lea', 'POST', '/api/together/join', { code: code.toLowerCase() });
  assert.deepEqual({ ...r.body, expires: 0 }, { ok: true, joined: false, waiting: false, host: 'Hana', expires: 0 });
  r = await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' });
  assert.deepEqual([r.body.waiting, r.body.where], [true, 'studio']);
  assert.equal((await call('u_lea', 'GET', S(id))).body.where, 'studio');
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_1') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  // Changing their mind before the host answers keeps the one request, at the new place.
  await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'home' });
  let host = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.waiting.map(w => [w.name, w.where]), [['Lea', 'home']]);
  await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' });
  host = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.waiting.map(w => [w.name, w.where]), [['Lea', 'studio']]);
  // Asking again without saying (an older app's retry) keeps the place.
  await call('u_lea', 'POST', '/api/together/join', { code, confirm: true });
  host = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.waiting.map(w => [w.name, w.where]), [['Lea', 'studio']]);
  // "Let in" takes no place: the joiner's own word stands (a made-up `where` changes nothing).
  r = await call('u_host', 'POST', S(id) + '/admit', { wk: host.waiting[0].wk, admit: true, where: 'home' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.joiners, [{ id: 'u_lea', firstName: 'Lea', unit: 'kg' }]);
  // A studio joiner is in no order and no remote row: the host's rotation adds them.
  assert.deepEqual(r.body.order, []);
  assert.equal(r.body.people.some(p => p.where === 'remote'), false);
  r = await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'home' });
  assert.deepEqual([r.body.joined, r.body.where, r.body.you], [true, 'studio', undefined]);

  // Tim from home (an older app sends no `where`: home), Ola from home too.
  r = await call('u_tim', 'POST', '/api/together/join', { code, confirm: true });
  assert.equal(r.body.where, 'home');
  host = (await call('u_host', 'GET', S(id))).body;
  await call('u_host', 'POST', S(id) + '/admit', { wk: host.waiting.find(w => w.name === 'Tim').wk, admit: true });
  const tim = (await call('u_tim', 'GET', S(id))).body;
  assert.equal(tim.role, 'remote');

  // The host sees first names and units, nothing of anyone's history.
  host = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.joiners, [{ id: 'u_lea', firstName: 'Lea', unit: 'kg' }]);
  const raw = JSON.stringify(host);
  for (const leak of ['Schmidt', 'lea@example.com', 'Secret session', 'private note', '61.2']) assert.equal(raw.includes(leak), false, leak);
  // Nobody but the host sees `joiners`.
  assert.equal('joiners' in tim, false);

  // Saved, labelled, in day order, one revision further; a retry writes nothing.
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_1') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, id: 'vt_1', duplicate: false });
  let St = h.state('u_lea');
  assert.equal(St._rev, 4);
  const w = St.workouts.find(x => x.id === 'vt_1');
  assert.deepEqual([w._by.kind, w._by.id, w._by.name], ['partner', 'u_host', 'Hana']);
  assert.deepEqual(w.entries[0].sets[0], { w: 16, r: 8, done: true, src: 'vitruvian', vitruvian: { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 8 } });
  assert.equal(St.workouts[St.workouts.length - 1].id, 'vt_1');
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_1') });
  assert.deepEqual(r.body, { ok: true, id: 'vt_1', duplicate: true });
  assert.equal(h.state('u_lea')._rev, 4);

  // Only into a studio joiner's own history: never someone from home, never the host, never a stranger.
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_tim', workout: set('vt_t') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  assert.equal(h.state('u_tim').workouts.length, 0);
  assert.equal((await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_host', workout: set('vt_x') })).body.code, 'self');
  assert.equal((await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_plain', workout: set('vt_x') })).body.code, 'not-joined');
  assert.equal((await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: { id: 'vt_bad', d: today, entries: [] } })).status, 400);

  // Only the host: not another host, not the joiner themself, not someone from home, not a stranger.
  assert.equal((await call('u_host2', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_2') })).status, 404);
  assert.equal((await call('u_lea', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_2') })).body.code, 'not-host');
  assert.equal((await call('u_tim', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_2') })).body.code, 'not-host');
  assert.equal((await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_2') })).status, 404);
  assert.equal(h.state('u_lea').workouts.some(x => x.id === 'vt_2'), false);

  // A studio joiner posts nothing for anyone: no live count, no result (the host's phone does).
  const studioSnap = (await call('u_lea', 'GET', S(id))).body;
  assert.deepEqual([studioSnap.role, studioSnap.you], ['studio', null]);
  assert.equal((await call('u_lea', 'POST', S(id) + '/live', { live: { phase: 'working', reps: 3 } })).body.code, 'not-yours');
  assert.equal((await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'lea_1', reps: 3 } })).body.code, 'not-yours');
  // Once the host's rotation has them, they are a studio row: their own phone sees it as theirs, by
  // name (their own), and the host posts their live count and result as for anyone in the studio.
  host = (await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'u_host', name: 'Hana Host' }, { ref: 'u_lea', name: 'Lea Maria Schmidt' }] })).body;
  const leaKey = host.people.find(p => p.ref === 'u_lea').key;
  const mine = (await call('u_lea', 'GET', S(id))).body;
  assert.equal(mine.you, leaKey);
  assert.equal(mine.people.find(p => p.key === leaKey).name, 'Lea');
  // Tim at home sees no name for Lea: she has not agreed.
  assert.equal((await call('u_tim', 'GET', S(id))).body.people.find(p => p.key === leaKey).name, '');
  assert.equal((await call('u_host', 'POST', S(id) + '/results', { key: leaKey, result: { id: 'vt_1', reps: 8, loadKg: 16, mode: 'oldSchool' } })).status, 200);
  assert.equal((await call('u_lea', 'GET', S(id))).body.board.find(b => b.key === leaKey).reps, 8);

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
  St = h.state('u_lea');
  assert.ok(St.workouts.some(x => x.id === 'vt_1'));
  assert.ok(St.workouts.some(x => x.id === 'phone_1'));

  // Lea leaves: nothing more goes into her history from here.
  assert.equal((await call('u_lea', 'POST', S(id) + '/leave', {})).status, 200);
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.joiners, []);
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_3') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);

  // The host ends it: refused from then on, and the code joins nothing.
  await letIn(call, 'u_host', 'u_fa', code, id, 'studio');
  assert.equal((await call('u_host', 'POST', S(id) + '/end', {})).status, 200);
  r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_fa', workout: set('vt_4') });
  assert.deepEqual([r.status, r.body.code], [403, 'ended']);
  assert.equal((await call('u_fb', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' })).status, 404);

  // Audited with the session id only, never the code.
  const evs = h.audit().filter(e => /^together\./.test(e.ev) && e.msg === id).map(e => e.ev);
  assert.deepEqual(evs, ['together.create', 'together.ask', 'together.join', 'together.ask', 'together.join', 'together.leave', 'together.ask', 'together.join', 'together.end']);
  assert.ok(!JSON.stringify(h.audit()).includes(code), 'the code is never audited');
});

test('a studio joiner with an account can consent themselves: their own switch shows their name at home', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  await letIn(call, 'u_host', 'u_ola', code, id, 'studio');
  await letIn(call, 'u_host', 'u_tim', code, id, 'home');
  const host = (await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'u_ola', name: 'Ola Home' }] })).body;
  const olaRow = host.people.find(p => p.ref === 'u_ola');
  assert.equal(olaRow.nameShown, true);
  assert.equal((await call('u_tim', 'GET', S(id))).body.people.find(p => p.key === olaRow.key).name, 'Ola');
  // Switched off mid-class: a number on the next answer.
  assert.equal((await call('u_ola', 'POST', '/api/me/live-name', { on: false })).status, 200);
  assert.equal((await call('u_tim', 'GET', S(id))).body.people.find(p => p.key === olaRow.key).name, '');
});

test('limits: at most 5 in the studio and 4 at home, each on its own; a restart keeps who joined in the studio', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  for (const x of ['a', 'b', 'c', 'd', 'e']) await letIn(call, 'u_host', 'u_f' + x, code, id, 'studio');
  // The studio is full: asking for it says so; asking from home still works.
  const full = await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' });
  assert.deepEqual([full.status, full.body.code], [409, 'full']);
  for (const u of ['u_lea', 'u_tim', 'u_ola', 'u_ff']) await letIn(call, 'u_host', u, code, id, 'home');
  const home = await call('u_plain', 'POST', '/api/together/join', { code, confirm: true, where: 'home' });
  assert.deepEqual([home.status, home.body.code], [409, 'full']);
  // Asking again once in is fine.
  assert.equal((await call('u_fa', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' })).status, 200);
  let host = (await call('u_host', 'GET', S(id))).body;
  assert.equal(host.joiners.length, 5);
  assert.equal(host.people.filter(p => p.where === 'remote').length, 4);

  // A redeploy: the studio joiners come back, and their writes still go in.
  h.child.kill('SIGKILL');
  const h2 = await boot(t, h.dataDir);
  host = (await h2.call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.joiners.map(j => j.id), ['u_fa', 'u_fb', 'u_fc', 'u_fd', 'u_fe']);
  fs.writeFileSync(path.join(h.dataDir, 'state-u_fa.json'), JSON.stringify({ unit: 'lb', _rev: 1, workouts: [] }));
  assert.equal((await h2.call('u_host', 'GET', S(id))).body.joiners[0].unit, 'lb');
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_fa', workout: set('vt_r1') })).status, 200);
  assert.equal(h2.state('u_fa').workouts.length, 1);

  // A second session ends the first; Tim joins it in the studio.
  const second = (await h2.call('u_host', 'POST', '/api/together/sessions', {})).body;
  assert.equal((await h2.call('u_host', 'GET', S(id))).body.ended, true);
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_fa', workout: set('vt_r2') })).body.code, 'ended');
  await letIn(h2.call, 'u_host', 'u_tim', second.code, second.id, 'studio');
  assert.equal((await h2.call('u_host', 'POST', S(second.id) + '/workouts', { uid: 'u_tim', workout: set('vt_t1') })).status, 200);

  // Three hours on: expired, nothing more goes in, and the code joins nothing.
  await h2.setNow(Date.now() + 3 * 3600000 + 1000);
  const r = await h2.call('u_host', 'POST', S(second.id) + '/workouts', { uid: 'u_tim', workout: set('vt_t2') });
  assert.deepEqual([r.status, r.body.code], [403, 'ended']);
  assert.equal((await h2.call('u_lea', 'POST', '/api/together/join', { code: second.code, confirm: true, where: 'studio' })).status, 404);
  assert.equal(h2.state('u_tim').workouts.length, 1);
});

// What the trainer actually sends, copied from the client helpers' output (log-set.ts remoteWorkoutOf,
// machine-rotation.ts stationWorkout): an Old School set, an Echo set (weight 0), an lb set, a reps
// station, a timed station and a station with no weight. Each must be accepted as it is.
test('the trainer\'s real payloads are accepted: machine sets and circuit stations', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  await letIn(call, 'u_host', 'u_lea', code, id, 'studio');
  const at = { d: today, start: clockNow - 45000, end: clockNow };
  const machine = (n, st, vit) => ({ id: `vt_p${n}_abcdef12`, ...at, name: 'Vitruvian', note: 'Vitruvian', routineIds: n === 1 ? ['r1'] : [], entries: [{ id: '0861', vitruvian: vit, sets: [{ ...st, done: true, src: 'vitruvian', vitruvian: vit }] }] });
  const station = (n, st) => ({ id: `vt_p${n}_abcdef12`, d: today, start: clockNow, end: clockNow, name: 'Circuit A', routineIds: [], entries: [{ id: '0001', sets: [{ ...st, done: true }] }] });
  const payloads = [
    machine(1, { w: 10, r: 8 }, { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 5 }),
    machine(2, { w: 0, r: 8 }, { v: 1, mode: 'echo', reps: 8, echoLevel: 'hard', eccentricPct: 75 }),
    machine(3, { w: 55.1, r: 8 }, { v: 1, mode: 'oldSchool', reps: 8, kgPerCable: 12.5 }),
    station(4, { w: 20, r: 12 }),
    station(5, { w: 0, sec: 40 }),
    station(6, { w: 0, r: 10 }),
  ];
  for (const workout of payloads) {
    const r = await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout });
    assert.equal(r.status, 200, `${workout.id}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(h.state('u_lea').workouts.filter(w => /^vt_p\d/.test(w.id)).length, 6);
});

test('wrong codes back off; the old partner routes are gone', async t => {
  const h = await start(t);
  let last;
  for (let i = 0; i < 12; i++) last = await h.call('u_lea', 'POST', '/api/together/join', { code: 'QQQQQ' + (i % 9), confirm: true, where: 'studio' });
  assert.deepEqual([last.status, last.body.code], [429, 'rate-limited']);
  assert.equal((await h.call('u_host', 'POST', '/api/partner/sessions', {})).status, 404);
});

// No more "May use the Vitruvian" (owner, 2026-12-12): any signed-in account hosts, and what a host
// may write for others is bounded by its own live session alone: only for someone who asked in the
// studio and was let in, only while it is live, only by that session's host.
test('a host with no admin and no flag: logs for the person they let in, nobody else, nowhere else', async t => {
  const h = await start(t);
  const { call } = h;
  // Pia is a plain account: no admin, no flag.
  const made = await call('u_plain', 'POST', '/api/together/sessions', {});
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const { id, code } = made.body;
  await letIn(call, 'u_plain', 'u_lea', code, id, 'studio');

  // An admitted person: the set goes into their own history.
  let r = await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_pia1') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.state('u_lea').workouts.find(w => w.id === 'vt_pia1')._by.name, 'Pia');

  // Someone who never asked: refused, nothing written.
  r = await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_tim', workout: set('vt_pia2') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  // Someone who asked but was not let in yet: refused.
  assert.equal((await call('u_ola', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' })).body.waiting, true);
  r = await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_ola', workout: set('vt_pia3') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  // A host cannot let in someone who never asked: there is no waiting key to admit.
  r = await call('u_plain', 'POST', S(id) + '/admit', { wk: 'u_tim', admit: true });
  assert.deepEqual([r.status, r.body.code], [404, 'not-waiting']);
  // Someone let in to ANOTHER host's session: not Pia's to log for, in her session or in theirs.
  const other = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  await letIn(call, 'u_host', 'u_tim', other.code, other.id, 'studio');
  r = await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_tim', workout: set('vt_pia4') });
  assert.deepEqual([r.status, r.body.code], [403, 'not-joined']);
  assert.equal((await call('u_plain', 'POST', S(other.id) + '/workouts', { uid: 'u_tim', workout: set('vt_pia5') })).status, 404);
  assert.equal(h.state('u_tim').workouts.length, 0);

  // Not the host: refused, whether in the session (Lea herself) or not (Hugo).
  assert.equal((await call('u_lea', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_pia6') })).body.code, 'not-host');
  assert.equal((await call('u_host2', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_pia7') })).status, 404);

  // Outside a session: once it has ended, nothing more goes in, even for the person who was let in.
  assert.equal((await call('u_plain', 'POST', S(id) + '/end', {})).status, 200);
  r = await call('u_plain', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: set('vt_pia8') });
  assert.deepEqual([r.status, r.body.code], [403, 'ended']);
  assert.deepEqual(h.state('u_lea').workouts.filter(w => w.id.startsWith('vt_pia')).map(w => w.id), ['vt_pia1']);
});

// A studio joiner shares their heart rate (owner, 2026-12-18): their own phone posts it, only for
// themselves, only while let in to the studio and the session is live; memory only, forgotten after
// 20 s, on leave and at the end; only the host's answer carries it. Their sets keep `hr` in history.
test('a studio joiner shares their heart rate: only theirs, only the host sees it, memory only', async t => {
  const h = await start(t);
  const { call } = h;
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const heart = (uid, body) => call(uid, 'POST', S(id) + '/heart', body);

  // Not in it: the same 404 as no session. Waiting: not yet.
  assert.deepEqual([(await heart('u_lea', { bpm: 120 })).status, (await heart('u_lea', { bpm: 120 })).body.code], [404, 'no-session']);
  await call('u_lea', 'POST', '/api/together/join', { code, confirm: true, where: 'studio' });
  let r = await heart('u_lea', { bpm: 120 });
  assert.deepEqual([r.status, r.body.code], [403, 'waiting']);
  const w = (await call('u_host', 'GET', S(id))).body.waiting[0];
  await call('u_host', 'POST', S(id) + '/admit', { wk: w.wk, admit: true });
  // Someone at home and the host post their own live counts instead: not here.
  await letIn(call, 'u_host', 'u_tim', code, id, 'home');
  assert.equal((await heart('u_tim', { bpm: 120 })).body.code, 'not-yours');
  assert.equal((await heart('u_host', { bpm: 120 })).body.code, 'not-yours');

  // Bad readings are refused; a good one is kept with its zone.
  for (const bad of [{ bpm: 10 }, { bpm: 400 }, { bpm: '120' }, {}]) assert.deepEqual([(await heart('u_lea', bad)).status, (await heart('u_lea', bad)).body.code], [400, 'bad-heart']);
  r = await heart('u_lea', { bpm: 142.4, zone: 4, uid: 'u_tim' });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  let host = (await call('u_host', 'GET', S(id))).body;
  const lea = host.joiners.find(j => j.id === 'u_lea');
  assert.deepEqual([lea.heart.bpm, lea.heart.zone, lea.heart.age >= 0 && lea.heart.age < 5000], [142, 4, true]);
  // A zone out of range is left out, the bpm kept.
  await heart('u_lea', { bpm: 150, zone: 9 });
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.joiners[0].heart.zone, undefined);
  // Nobody but the host sees it: not the joiner, not someone at home; and it is never on disk.
  for (const u of ['u_lea', 'u_tim']) assert.doesNotMatch(JSON.stringify((await call(u, 'GET', S(id))).body), /"bpm":150|"heart"/);
  assert.doesNotMatch(fs.readFileSync(path.join(h.dataDir, 'together.json'), 'utf8'), /heart|"bpm"/);

  // A new reading wakes the host's long poll; the same one again does not.
  const rev = (await call('u_host', 'GET', S(id))).body.rev;
  await heart('u_lea', { bpm: 150 });
  assert.equal((await call('u_host', 'GET', S(id))).body.rev, rev);
  await heart('u_lea', { bpm: 151 });
  assert.equal((await call('u_host', 'GET', S(id))).body.rev, rev + 1);

  // Stale after 20 s without a new one.
  await h.setNow(clockNow + 21000);
  assert.equal((await call('u_host', 'GET', S(id))).body.joiners[0].heart, undefined);
  await heart('u_lea', { bpm: 130 });
  assert.equal((await call('u_host', 'GET', S(id))).body.joiners[0].heart.bpm, 130);
  // Taken back at once.
  await heart('u_lea', { bpm: null });
  assert.equal((await call('u_host', 'GET', S(id))).body.joiners[0].heart, undefined);

  // The set the host saves for them keeps its heart rate; a broken one is refused.
  const withHr = set('vt_h1');
  withHr.entries[0].sets[0].hr = { avg: 131.4, max: 148 };
  assert.equal((await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: withHr })).status, 200);
  assert.deepEqual(h.state('u_lea').workouts.find(x => x.id === 'vt_h1').entries[0].sets[0].hr, { avg: 131, max: 148 });
  const badHr = set('vt_h2');
  badHr.entries[0].sets[0].hr = { avg: 150, max: 120 };
  assert.equal((await call('u_host', 'POST', S(id) + '/workouts', { uid: 'u_lea', workout: badHr })).status, 400);

  // A restart forgets it (memory only); leaving forgets it; so does the end.
  await heart('u_lea', { bpm: 125 });
  h.child.kill('SIGKILL');
  const h2 = await boot(t, h.dataDir);
  assert.equal((await h2.call('u_host', 'GET', S(id))).body.joiners[0].heart, undefined);
  await h2.call('u_lea', 'POST', S(id) + '/heart', { bpm: 125 });
  assert.equal((await h2.call('u_host', 'GET', S(id))).body.joiners[0].heart.bpm, 125);
  await h2.call('u_lea', 'POST', S(id) + '/leave', {});
  assert.deepEqual((await h2.call('u_host', 'GET', S(id))).body.joiners, []);
  assert.equal((await h2.call('u_lea', 'POST', S(id) + '/heart', { bpm: 125 })).status, 404);
  await h2.call('u_host', 'POST', S(id) + '/end', {});
  assert.equal((await h2.call('u_lea', 'POST', S(id) + '/heart', { bpm: 125 })).status, 404);
});
