/* "Send a programme" (POST /api/trainer/assign-programme) against the real server.js in a child
   process: the programme and the routines it schedules land in the member's document as copies,
   the routine ids remapped (weekdays, loop, `rid:exId` targets), never started; sent again, the
   copies are replaced, not doubled; the consent gates are routine assignment's; past a cap or
   malformed is refused; the member's Undo takes it back (but not from under a running programme). */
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
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Adam', admin: true, owner: true },
  { id: 'u_marco', name: 'Marco' },
  { id: 'u_lea', name: 'Lea' },
  { id: 'u_tim', name: 'Tim' },
];
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const PROGRAMMES = {
  pd: { id: 'pd', name: 'Strength block', at: 5, src: 'starter', junk: { big: 'blob' },
    days: { 1: ['m1'], 4: ['m2', 'm1'] },
    weeks: [{ rpe: 8, t: { 'm1:squat': { pct: 75 }, squat: { rpe: 8 }, 'gone:squat': { pct: 70 } } }, { deload: true }] },
  ps: { id: 'ps', name: 'Loop', sequence: ['m2', 'rest', 'm1', 'gone'], weeks: [{}, {}, { t: { 'm2:bench': { pct: 80 } } }] },
  tooLong: { id: 'tooLong', name: 'Long', days: { 1: ['m1'] }, weeks: many(17, () => ({})) },
  tooLoopy: { id: 'tooLoopy', name: 'Loopy', sequence: many(65, () => 'm1'), weeks: [{}] },
  tooMany: { id: 'tooMany', name: 'Targets', days: { 1: ['m1'] }, weeks: [{ t: Object.fromEntries(many(201, i => [`ex${i}`, { pct: 70 }])) }] },
  badWeeks: { id: 'badWeeks', name: 'Bad', days: { 1: ['m1'] }, weeks: 'nope' },
  badDays: { id: 'badDays', name: 'Bad', days: ['m1'], weeks: [{}] },
  noRoutines: { id: 'noRoutines', name: 'Empty', days: { 1: ['gone'] }, weeks: [{}] },
};

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-prog-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_lea.json'), JSON.stringify({
    unit: 'kg', _rev: 3, routines: [{ id: 'r1', name: 'Push A', ex: [{ id: 'bench' }] }], week: { 2: ['r1'] },
    programmes: { mine: { id: 'mine', name: 'Her own', at: 1, weeks: [{}], days: { 2: ['r1'] } } },
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_marco.json'), JSON.stringify({
    unit: 'kg', _rev: 1,
    routines: [
      { id: 'm1', name: 'Full body', ex: [{ id: 'squat' }, { id: 'c_landmine', photo: 'abc' }], photo: 'x' },
      { id: 'm2', name: 'Upper', ex: [{ id: 'bench' }] },
    ],
    customEx: [{ id: 'c_landmine', name: 'Landmine press', photo: 'f00d' }],
    programmes: PROGRAMMES,
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_tim.json'), JSON.stringify({ unit: 'kg', _rev: 1, workouts: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', TRAINERS: 'on' }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: `gymsid=${mint(who)}` }, ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.state = uid => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${uid}.json`), 'utf8'));
  return h;
}

// Marco is a trainer at a gym; Lea connects with `scopes` and he says yes.
async function connected({ call }, scopes) {
  const gym = (await call('u_admin', 'POST', '/api/admin/gyms/new', { name: 'FitBox' })).body.gym;
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_marco', role: 'trainer' });
  const { code } = (await call('u_marco', 'POST', '/api/trainer/codes', { gymId: gym.id })).body;
  const preview = (await call('u_lea', 'POST', '/api/sharing/code', { code })).body;
  const conn = (await call('u_lea', 'POST', '/api/sharing/connect', { code, scopes, consent: preview.consent, lang: 'en' })).body;
  assert.equal((await call('u_marco', 'POST', '/api/trainer/requests/answer', { id: conn.id, accept: true })).status, 200);
  return conn;
}
const send = (h, programmeId, memberIds = ['u_lea'], extra = {}) => h.call('u_marco', 'POST', '/api/trainer/assign-programme', { memberIds, programmeId, ...extra });
const sentTo = S => Object.values(S.programmes).filter(p => p.origin?.kind === 'trainer');

test('send a programme: copies, remapped ids, never started, re-send replaces, Undo', async t => {
  const h = await start(t);
  await connected(h, { metrics: 'view', plans: 'apply' });
  const before = h.state('u_lea');

  const r = await send(h, 'pd', ['u_lea', 'u_tim'], { message: 'Four weeks, then we test' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.results.map(x => x.outcome), ['applied', 'skipped']);
  // Tim is not Marco's member: skipped, and his name is not handed out.
  assert.deepEqual(r.body.results[1], { memberId: 'u_tim', name: '', outcome: 'skipped', reason: 'not-shared' });
  assert.equal(h.state('u_tim').programmes, undefined);

  let S = h.state('u_lea');
  assert.equal(S._rev, before._rev + 1);
  const full = S.routines.find(x => x.origin?.sourceId === 'm1');
  const upper = S.routines.find(x => x.origin?.sourceId === 'm2');
  assert.equal(full.name, 'Full body'); assert.equal(full.photo, undefined); assert.equal(full._by.name, 'Marco');
  assert.equal(upper.name, 'Upper');
  assert.ok(S.customEx.some(c => c.id === 'c_landmine' && c.photo === undefined));
  const [p] = sentTo(S);
  assert.equal(p.name, 'Strength block');
  assert.deepEqual(p.days, { 1: [full.id], 4: [upper.id, full.id] });
  // `rid:exId` targets follow the copy; a plain exercise key stays; one for a routine that did not come along goes.
  assert.deepEqual(p.weeks, [{ rpe: 8, t: { [`${full.id}:squat`]: { pct: 75 }, squat: { rpe: 8 } } }, { deload: true }]);
  assert.equal(p.origin.sourceId, 'pd'); assert.equal(p.origin.id, 'u_marco');
  assert.equal(p.src, undefined); assert.equal(p.junk, undefined);
  assert.ok(S.edited[`programmes.${p.id}`] > 0);
  // Never started: her plan, her loop and her own programme are as they were.
  assert.equal(S.programme, undefined);
  assert.deepEqual(S.week, before.week);
  assert.equal(S.rotation, undefined); assert.equal(S.scheduleMode, undefined);
  assert.deepEqual(S.programmes.mine, before.programmes.mine);
  // The note came with it, and the change reads as a programme in her inbox.
  const inbox = (await h.call('u_lea', 'GET', '/api/sharing/inbox')).body;
  assert.ok(inbox.items.some(i => i.kind === 'comment' && i.text === 'Four weeks, then we test'));
  const ch = inbox.undo.find(u => u.summary.some(s => s.kind === 'programme.put'));
  assert.deepEqual(ch.summary.find(s => s.kind === 'programme.put'), { kind: 'programme.put', name: 'Strength block', isNew: true, id: p.id, weeks: 2 });

  // Sent again: the same copies are replaced, nothing doubles.
  assert.equal((await send(h, 'pd')).body.applied, 1);
  S = h.state('u_lea');
  assert.equal(S.routines.filter(x => x.origin?.sourceId === 'm1').length, 1);
  assert.equal(S.routines.find(x => x.origin?.sourceId === 'm1').id, full.id);
  assert.equal(sentTo(S).length, 1);
  assert.equal(sentTo(S)[0].id, p.id);

  // A loop: the steps follow the copies, a rest day stays, a routine Marco does not have drops out.
  assert.equal((await send(h, 'ps')).body.applied, 1);
  S = h.state('u_lea');
  const loop = sentTo(S).find(x => x.origin.sourceId === 'ps');
  assert.deepEqual(loop.sequence, [upper.id, 'rest', full.id]);
  assert.equal(loop.days, undefined);
  assert.deepEqual(loop.weeks[2], { t: { [`${upper.id}:bench`]: { pct: 80 } } });
  assert.equal(S.routines.filter(x => x.origin?.sourceId === 'm2').length, 1);
  assert.equal(S.programme, undefined);

  // Undo of the loop takes the programme away, as her own newest change; her own stays.
  let u = (await h.call('u_lea', 'GET', '/api/sharing/inbox')).body.undo.find(x => x.summary.some(s => s.kind === 'programme.put' && s.id === loop.id) && !x.undoneAt);
  assert.equal((await h.call('u_lea', 'POST', '/api/sharing/undo', { id: u.id })).status, 200);
  S = h.state('u_lea');
  assert.equal(S.programmes[loop.id], undefined);
  assert.ok(S.edited[`programmes.${loop.id}`] > 0);
  assert.ok(S.programmes.mine);

  // A running programme is not taken from under her: the first send's Undo waits until she ends it.
  const cur = h.state('u_lea');
  const put = await h.call('u_lea', 'PUT', '/api/data', { state: { ...cur, programme: { id: p.id, startedOn: '2026-01-05', cycle: 1, bump: 0, saved: {} } }, baseRev: cur._rev });
  assert.equal(put.status, 200);
  u = (await h.call('u_lea', 'GET', '/api/sharing/inbox')).body.undo.find(x => x.summary.some(s => s.kind === 'programme.put' && s.id === p.id && s.isNew));
  const refused = await h.call('u_lea', 'POST', '/api/sharing/undo', { id: u.id, force: true });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'programme-running');
  assert.ok(h.state('u_lea').programmes[p.id]);
});

test('send a programme: a suggestion where plans are at Suggest, taken without starting it', async t => {
  const h = await start(t);
  await connected(h, { metrics: 'view', plans: 'suggest' });
  const r = (await send(h, 'pd')).body;
  assert.deepEqual([r.applied, r.suggested], [0, 1]);
  assert.equal(h.state('u_lea').programmes.pd, undefined);
  assert.equal(sentTo(h.state('u_lea')).length, 0);
  const sug = (await h.call('u_lea', 'GET', '/api/sharing/inbox')).body.items.find(i => i.kind === 'suggest');
  assert.ok(sug.summary.some(s => s.kind === 'programme.put' && s.name === 'Strength block'));
  assert.equal((await h.call('u_lea', 'POST', '/api/sharing/inbox/answer', { id: sug.id, accept: true })).body.status, 'accepted');
  const S = h.state('u_lea');
  const [p] = sentTo(S);
  const full = S.routines.find(x => x.origin?.sourceId === 'm1');
  assert.deepEqual(p.days['1'], [full.id]);
  assert.equal(S.programme, undefined);
  assert.deepEqual(S.week, { 2: ['r1'] });
});

test('send a programme: not shared, not a member, not yours, too big or malformed is refused', async t => {
  const h = await start(t);
  // Not connected at all: skipped like a routine, and nothing written.
  let r = (await send(h, 'pd')).body;
  assert.deepEqual(r.results[0], { memberId: 'u_lea', name: '', outcome: 'skipped', reason: 'not-shared' });
  assert.equal(sentTo(h.state('u_lea')).length, 0);
  // Plans not shared: skipped.
  await connected(h, { metrics: 'view', plans: 'off' });
  r = (await send(h, 'pd')).body;
  assert.equal(r.results[0].outcome, 'skipped');
  assert.equal(sentTo(h.state('u_lea')).length, 0);
  // Tim is no trainer: he can send nothing to anyone.
  r = (await h.call('u_tim', 'POST', '/api/trainer/assign-programme', { memberIds: ['u_lea'], programmeId: 'pd' }));
  assert.equal(r.status, 404);                                   // not his programme: he has none
  // Not one of Marco's programmes, or no members.
  assert.equal((await send(h, 'nope')).status, 404);
  assert.equal((await send(h, '__proto__')).status, 404);
  assert.equal((await send(h, 'pd', [])).status, 400);
  // Past the caps: 413, never cut down.
  for (const id of ['tooLong', 'tooLoopy', 'tooMany']) {
    const x = await send(h, id);
    assert.equal(x.status, 413, id);
    assert.equal(x.body.code, 'too-big');
  }
  // Malformed, or nothing of it left to send: 400.
  for (const id of ['badWeeks', 'badDays']) assert.equal((await send(h, id)).body.code, 'bad-programme', id);
  assert.equal((await send(h, 'noRoutines')).status, 400);
  // A programme.put never comes in from a request body.
  const ops = await h.call('u_marco', 'POST', '/api/trainer/ops', { memberId: 'u_lea', ops: [{ op: 'programme.put', programme: PROGRAMMES.pd }] });
  assert.equal(ops.status, 400);
  assert.equal(sentTo(h.state('u_lea')).length, 0);
});
