/* The coach's TV (MJH Training fork, docs/dev/coach-tv.md) against the real server.js: the picker
   gives first names and only what is shared, and a finished workout goes into the member's history
   only with their "My coach may log my workouts" switch, once per id, merged by their devices. */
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
  { id: 'u_lena', name: 'Lena' },
  { id: 'u_lea', name: 'Lea Maria Schmidt', email: 'lea@example.com' },
  { id: 'u_tim', name: 'Tim' },
];
const today = new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tv-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  const workouts = Array.from({ length: 12 }, (_, i) => ({
    id: 'w' + i, name: 'Session ' + i, d: daysAgo(i + 1), start: Date.now() - (i + 1) * 86400000, end: Date.now() - (i + 1) * 86400000 + 1800000,
    note: 'private note', hr: { avg: 120, max: 160 }, media: [{ hash: 'a'.repeat(64), mime: 'image/jpeg' }],
    entries: [{ id: 'c_cable', note: 'knee', sets: [{ w: 20, r: 10, done: true }, { w: 10, r: 10, done: true, phase: 'warmup' }] }],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_lea.json'), JSON.stringify({
    unit: 'kg', _rev: 3, workouts, bodyweight: [{ d: daysAgo(1), w: 68.4 }], measurements: [{ d: daysAgo(3), waist: 80 }],
    dayNotes: { [daysAgo(2)]: { text: 'knee sore' } }, week: { 1: ['r1'] },
    routines: [{ id: 'r1', name: 'Cable day', photo: 'x', ex: [{ id: 'c_cable', sets: 3, reps: 10, note: 'slow', vitruvian: { mode: 'oldschool', kg: 12 } }] }],
    customEx: [{ id: 'c_cable', name: 'Cable row', photo: 'f00d' }],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_tim.json'), JSON.stringify({ unit: 'lb', _rev: 1, workouts: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', TRAINERS: 'on', AUDIT_LOG: 'on' }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  // As the TV calls it: a paired bearer token, no cookie, no Origin.
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${mint(who)}` } : {}) },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.state = uid => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${uid}.json`), 'utf8'));
  h.audit = () => fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return h;
}

// A gym, trainer Marco, lead Lena; `member` connects with `scopes` and Marco says yes.
async function connect(h, member, scopes, gym = null) {
  const { call } = h;
  if (!gym) {
    gym = (await call('u_admin', 'POST', '/api/admin/gyms/new', { name: 'FitBox' })).body.gym;
    await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_marco', role: 'trainer' });
    await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_lena', role: 'lead' });
  }
  const { code } = (await call('u_marco', 'POST', '/api/trainer/codes', { gymId: gym.id })).body;
  const preview = (await call(member, 'POST', '/api/sharing/code', { code })).body;
  const conn = (await call(member, 'POST', '/api/sharing/connect', { code, scopes, leadScopes: { ...scopes }, consent: preview.consent, lang: 'en' })).body;
  assert.equal((await call('u_marco', 'POST', '/api/trainer/requests/answer', { id: conn.id, accept: true })).status, 200);
  return { gym, conn, consent: preview.consent };
}

const workout = (id, extra = {}) => ({
  id, d: today, start: Date.now() - 1200000, end: Date.now(), name: 'Cable day',
  vitruvian: { program: 'oldschool', firmware: '1.2' },
  entries: [{ id: 'c_cable', vitruvian: { kgPerCable: 12, mode: 'oldschool' },
    sets: [{ w: 24, r: 10, done: true, src: 'vitruvian', vitruvian: { peakKg: 13.1 } }, { w: 24, r: 8, src: 'vitruvian' }] }],
  ...extra,
});

test('the picker: first names, routines and the last 10 workouts only where shared', async t => {
  const h = await start(t);
  const { call } = h;
  const { gym } = await connect(h, 'u_lea', { workouts: 'view', plans: 'view', bodyweight: 'view', measurements: 'view', notes: 'view', photos: 'view', heartrate: 'view' });
  await connect(h, 'u_tim', { metrics: 'view' }, gym);
  // Tim shares nothing relevant; Lena (the lead) gets nothing of this.
  const r = await call('u_marco', 'GET', `/api/trainer/tv/members?today=${today}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.members.map(m => m.firstName), ['Lea', 'Tim']);
  const lea = r.body.members[0];
  assert.deepEqual(Object.keys(lea).sort(), ['canLog', 'exNames', 'firstName', 'id', 'levels', 'routines', 'todayRoutineId', 'unit', 'week', 'workouts'].sort());
  assert.deepEqual(lea.levels, { plans: 'view', workouts: 'view', workoutlog: 'off' });
  assert.equal(lea.canLog, false);
  assert.equal(lea.workouts.length, 10);
  assert.equal(lea.workouts[0].id, 'w0');
  assert.deepEqual(lea.workouts[0].exercises, [{ id: 'c_cable', sets: 1, topW: 20 }]);
  assert.equal(lea.routines[0].name, 'Cable day');
  assert.deepEqual(lea.routines[0].ex[0], { id: 'c_cable', sets: 3, reps: 10, vitruvian: { mode: 'oldschool', kg: 12 } });
  assert.equal(lea.exNames.c_cable, 'Cable row');
  const raw = JSON.stringify(r.body);
  for (const leak of ['Schmidt', 'lea@example.com', 'private note', 'knee', 'slow', '68.4', 'waist', 'aaaa', '"hr"', 'f00d']) assert.equal(raw.includes(leak), false, leak);
  const tim = r.body.members[1];
  assert.equal(tim.unit, 'lb');
  assert.equal(tim.routines, undefined);
  assert.equal(tim.workouts, undefined);
  // The look is in Lea's log.
  const lg = (await call('u_lea', 'GET', '/api/sharing/log')).body.log;
  assert.ok(lg.some(e => e.ev === 'access' && e.cat === 'workouts' && e.actor.name === 'Marco'));
  // A gym lead is no trainer here: an empty list.
  assert.deepEqual((await call('u_lena', 'GET', '/api/trainer/tv/members')).body.members, []);
});

test('logging a workout: consent off then on, the wrong trainer, idempotency, the size limit, the merge', async t => {
  const h = await start(t);
  const { call } = h;
  const { gym, conn, consent } = await connect(h, 'u_lea', { workouts: 'apply', plans: 'view' });
  // Tim is a trainer too, in the same gym, but not Lea's.
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_tim', role: 'trainer' });
  const W = workout('tv_0001');

  // Off by default, and workouts at "Change directly" do not imply it: 403 level, nothing written.
  const rev0 = h.state('u_lea')._rev;
  let r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'level');
  assert.equal(h.state('u_lea')._rev, rev0);
  // Nor through the ops route: workout.log is the server's own op.
  assert.equal((await call('u_marco', 'POST', '/api/trainer/ops', { memberId: 'u_lea', ops: [{ op: 'workout.log', workout: W }] })).status, 400);

  // Not her trainer (a trainer of the same gym): 404, as for anyone who could be probing.
  r = await call('u_tim', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.deepEqual([r.status, r.body.code], [404, 'not-found']);
  // The gym lead sees her workouts, but may never log: 403.
  r = await call('u_lena', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.deepEqual([r.status, r.body.code], [403, 'level']);
  // Nor for oneself.
  r = await call('u_lea', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.deepEqual([r.status, r.body.code], [403, 'self']);

  assert.equal(h.state('u_lea')._rev, rev0);
  // Lea switches it on.
  const up = await call('u_lea', 'POST', '/api/sharing/update', { id: conn.id, scopes: { workouts: 'apply', plans: 'view', workoutlog: 'apply' }, consent, lang: 'en' });
  assert.equal(up.status, 200);
  const pick = (await call('u_marco', 'GET', '/api/trainer/tv/members')).body.members[0];
  assert.equal(pick.canLog, true);

  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  // ...and still not for Tim, who is not her trainer.
  assert.equal((await call('u_tim', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: workout('tv_tim') })).status, 404);
  assert.equal(r.body.duplicate, false);
  assert.equal(r.body.id, 'tv_0001');
  let S = h.state('u_lea');
  assert.equal(S._rev, rev0 + 1);
  assert.equal(r.body.rev, S._rev);
  const got = S.workouts.find(w => w.id === 'tv_0001');
  assert.ok(got._ts > 0);
  assert.equal(got._by.name, 'Marco');
  assert.deepEqual(got.vitruvian, W.vitruvian);
  assert.deepEqual(got.entries[0].vitruvian, W.entries[0].vitruvian);
  assert.deepEqual(got.entries[0].sets[0], { w: 24, r: 10, done: true, src: 'vitruvian', vitruvian: { peakKg: 13.1 } });
  assert.equal(got.entries[0].sets[1].src, 'vitruvian');
  assert.equal(got.entries[0].topW, 24);
  // Filed in day order: today's comes after yesterday's.
  assert.equal(S.workouts[S.workouts.length - 1].id, 'tv_0001');
  // In her Undo list and her log; the audit has ids and no content.
  const inbox = (await call('u_lea', 'GET', '/api/sharing/inbox')).body;
  assert.ok(inbox.undo.some(u => u.summary.some(s => s.kind === 'workout.add' && s.id === 'tv_0001') && u.canUndo));
  const ev = h.audit().filter(e => e.ev === 'trainer.log-workout');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].tgt, 'u_lea');
  assert.equal(ev[0].msg, 'tv_0001');
  assert.equal(JSON.stringify(ev[0]).includes('Cable day'), false);

  // A retry: the same workout, not a second one, and no new revision.
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
  S = h.state('u_lea');
  assert.equal(S._rev, rev0 + 1);
  assert.equal(S.workouts.filter(w => w.id === 'tv_0001').length, 1);
  assert.equal(h.audit().filter(e => e.ev === 'trainer.log-workout').length, 1);

  // Size limits: a machine object over 4 KB, a workout over 64 KB, a junk set.
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: workout('tv_big', { vitruvian: { blob: 'x'.repeat(5000) } }) });
  assert.equal(r.status, 413);
  assert.equal(r.body.code, 'too-big');
  const many = workout('tv_huge', { entries: Array.from({ length: 40 }, () => ({ id: 'c_cable', sets: Array.from({ length: 50 }, () => ({ w: 24, r: 10, src: 'vitruvian' })) })) });
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: many });
  assert.equal(r.status, 413);
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: workout('tv_deep', { vitruvian: { a: { b: { c: { d: { e: 1 } } } } } }) });
  assert.equal(r.status, 413);
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: { id: 'tv_bad', d: today, entries: [{ id: 'c_cable', sets: [{ w: -1, r: 5 }] }] } });
  assert.equal(r.status, 400);
  assert.equal(h.state('u_lea')._rev, rev0 + 1);

  // Her phone, still on the old revision, logs its own workout: a conflict carrying the coach's,
  // then the merged document at the current revision keeps both.
  const phone = { ...h.state('u_lea'), _rev: rev0 };
  phone.workouts = phone.workouts.filter(w => w.id !== 'tv_0001').concat([{ id: 'phone_1', d: today, start: Date.now(), end: Date.now(), name: 'Run', entries: [{ id: 'run', sets: [{ min: 20, done: true }] }], _ts: Date.now() }]);
  const stale = await call('u_lea', 'PUT', '/api/data', { state: phone, baseRev: rev0, stamped: true });
  assert.equal(stale.status, 409);
  const server = stale.body.state;
  assert.ok(server.workouts.some(w => w.id === 'tv_0001'));
  const merged = { ...server, workouts: [...server.workouts, phone.workouts.find(w => w.id === 'phone_1')] };
  const ok = await call('u_lea', 'PUT', '/api/data', { state: merged, baseRev: server._rev, stamped: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  S = h.state('u_lea');
  assert.ok(S.workouts.some(w => w.id === 'tv_0001'));
  assert.ok(S.workouts.some(w => w.id === 'phone_1'));

  // She undoes it: gone, and a retry of the same id does not bring it back.
  const undo = (await call('u_lea', 'GET', '/api/sharing/inbox')).body.undo.find(u => u.summary.some(s => s.id === 'tv_0001'));
  assert.equal((await call('u_lea', 'POST', '/api/sharing/undo', { id: undo.id })).status, 200);
  assert.equal(h.state('u_lea').workouts.some(w => w.id === 'tv_0001'), false);
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: W });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'deleted');

  // She switches it off again: refused from the very next request.
  await call('u_lea', 'POST', '/api/sharing/update', { id: conn.id, scopes: { workouts: 'apply', plans: 'view', workoutlog: 'off' }, consent, lang: 'en' });
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: workout('tv_0002') });
  assert.equal(r.status, 403);
  // Disconnected: the connection ended.
  await call('u_lea', 'POST', '/api/sharing/disconnect', { id: conn.id });
  r = await call('u_marco', 'POST', '/api/trainer/member/workouts', { memberId: 'u_lea', workout: workout('tv_0003') });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'not-shared');
});
