/* The studio door's keypad code (MJH Training fork), end to end against the real server.js: who may
   set it, who may read it (members, private clients of the gym's trainers, its lead and trainers, an
   admin), that unlinking takes it away on the next request, that it never shows up in the admin's
   gym list, the activity log, a member's sharing log or export, or the server's output, and what the
   setter may send. The code here is a fake (0000); the real one is only ever typed in on the server. */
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
  { id: 'u_marco', name: 'Marco' },   // the gym's trainer, also a free trainer with private clients
  { id: 'u_lena', name: 'Lena' },     // the gym's lead
  { id: 'u_lea', name: 'Lea' },       // a studio member through Marco
  { id: 'u_pia', name: 'Pia' },       // Marco's private client
  { id: 'u_gus', name: 'Gus' },       // joined with the gym's own code
  { id: 'u_tim', name: 'Tim' },       // nobody to this gym
];
const FAKE = '0000';
const NOTE = 'then press Unlock';

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-door-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', TRAINERS: 'on', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return h;
}

// A gym with Marco as trainer (and free trainer) and Lena as lead.
async function gymWithStaff(call) {
  const gym = (await call('u_admin', 'POST', '/api/admin/gyms/new', { name: 'MJH Studio' })).body.gym;
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_marco', role: 'trainer' });
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_lena', role: 'lead' });
  await call('u_admin', 'POST', '/api/admin/user/trainer', { id: 'u_marco', free: true });
  return gym;
}
// `who` uses one of Marco's codes (studio with gymId, private without) and says yes; returns the grant id.
async function connectTo(call, who, gymId) {
  const made = (await call('u_marco', 'POST', '/api/trainer/codes', gymId ? { gymId } : {})).body;
  const pv = (await call(who, 'POST', '/api/sharing/code', { code: made.code })).body;
  const c = (await call(who, 'POST', '/api/sharing/connect', { code: made.code, scopes: pv.defaults, consent: pv.consent })).body;
  assert.equal(c.status, 'pending');
  return c.id;
}
const doorsOf = async (call, who) => {
  const r = await call(who, 'GET', '/api/sharing/doors');
  assert.equal(r.status, 200);
  return r.body.doors;
};

test('who may set the door code, and what they may send', async t => {
  const { call } = await start(t);
  const gym = await gymWithStaff(call);
  const set = (who, body) => call(who, 'POST', '/api/gym/door', { gymId: gym.id, ...body });

  // Nobody but the lead and an admin: the trainer, a member, a stranger all see "no such gym".
  for (const who of ['u_marco', 'u_lea', 'u_tim']) {
    const r = await set(who, { code: FAKE, note: NOTE });
    assert.equal(r.status, 404, who);
    assert.equal(r.body.code, 'not-found');
  }
  assert.equal((await call(null, 'POST', '/api/gym/door', { gymId: gym.id, code: FAKE })).status, 401);
  assert.equal((await call('u_lena', 'POST', '/api/gym/door', { gymId: 'g_nope', code: FAKE })).status, 404);

  // Digits only, 1 to 12, as a string: kept as typed, leading zeros and all; spaces between go.
  for (const bad of ['', 'abcd', '12a4', '1234567890123', '12-34', '#1234', 1234, null]) {
    const r = await set('u_lena', { code: bad, note: NOTE });
    assert.equal(r.status, 400, String(bad));
    assert.equal(r.body.code, 'door-code');
    assert.equal(JSON.stringify(r.body).includes(String(bad)) && String(bad).length > 3, false, 'the error never echoes what was sent');
  }
  // The instruction: one line of text, 80 characters at most.
  assert.equal((await set('u_lena', { code: FAKE, note: 'x'.repeat(81) })).body.code, 'door-note');
  assert.equal((await set('u_lena', { code: FAKE, note: { a: 1 } })).body.code, 'door-note');
  let r = await set('u_lena', { code: '00 00', note: 'then\npress   Unlock ' });
  assert.equal(r.status, 200);
  assert.deepEqual({ code: r.body.door.code, note: r.body.door.note }, { code: FAKE, note: 'then press   Unlock' });
  r = await set('u_lena', { code: '012345678901' });
  assert.equal(r.body.door.code, '012345678901');
  assert.equal(r.body.door.note, '');
  // An admin too, and the lead removes it.
  r = await set('u_admin', { code: FAKE, note: NOTE });
  assert.equal(r.status, 200);
  assert.equal((await call('u_lena', 'GET', `/api/gym/door?id=${gym.id}`)).body.door.note, NOTE);
  assert.equal((await set('u_marco', { remove: true })).status, 404);
  assert.deepEqual((await set('u_lena', { remove: true })).body, { ok: true, door: null });
  assert.equal((await call('u_lena', 'GET', `/api/gym/door?id=${gym.id}`)).body.door, null);
  // Removing twice is fine.
  assert.equal((await set('u_lena', { remove: true })).status, 200);
});

test('who may read it: members, private clients, staff, an admin; unlinking takes it away', async t => {
  const h = await start(t);
  const { call } = h;
  const gym = await gymWithStaff(call);
  const one = who => call(who, 'GET', `/api/gym/door?id=${gym.id}`);

  // Nothing set yet: an empty list for everyone.
  assert.deepEqual(await doorsOf(call, 'u_lena'), []);
  assert.equal((await call('u_lena', 'POST', '/api/gym/door', { gymId: gym.id, code: FAKE, note: NOTE })).status, 200);

  // Staff: the lead (may change it) and the trainer (may not).
  assert.deepEqual((await doorsOf(call, 'u_lena')).map(d => [d.gym.name, d.code, d.note]), [['MJH Studio', FAKE, NOTE]]);
  assert.equal((await one('u_lena')).body.canSet, true);
  assert.equal((await one('u_marco')).body.door.code, FAKE);
  assert.equal((await one('u_marco')).body.canSet, false);
  // An admin reads any gym's here, but Check in lists only gyms the admin is part of.
  assert.equal((await one('u_admin')).body.door.code, FAKE);
  assert.equal((await one('u_admin')).body.canSet, true);
  assert.deepEqual(await doorsOf(call, 'u_admin'), []);
  // A stranger: nothing, and no hint the gym exists.
  assert.deepEqual(await doorsOf(call, 'u_tim'), []);
  assert.equal((await one('u_tim')).status, 404);
  assert.equal((await call(null, 'GET', '/api/sharing/doors')).status, 401);

  // A studio member through Marco: nothing while Marco has not confirmed, the code once he has.
  const leaGrant = await connectTo(call, 'u_lea', gym.id);
  assert.deepEqual(await doorsOf(call, 'u_lea'), []);
  assert.equal((await one('u_lea')).status, 404);
  await call('u_marco', 'POST', '/api/trainer/requests/answer', { id: leaGrant, accept: true });
  assert.deepEqual((await doorsOf(call, 'u_lea')).map(d => d.code), [FAKE]);
  assert.equal((await one('u_lea')).body.canSet, false);

  // Marco's private client counts as connected to his studio, once he confirms.
  const piaGrant = await connectTo(call, 'u_pia', null);
  assert.deepEqual(await doorsOf(call, 'u_pia'), []);
  await call('u_marco', 'POST', '/api/trainer/requests/answer', { id: piaGrant, accept: true });
  assert.deepEqual((await doorsOf(call, 'u_pia')).map(d => [d.gym.id, d.code, d.note]), [[gym.id, FAKE, NOTE]]);

  // Someone who joined with the gym's own code.
  const gc = (await call('u_lena', 'POST', '/api/gym/code', { gymId: gym.id })).body;
  const pv = (await call('u_gus', 'POST', '/api/sharing/code', { code: gc.code })).body;
  assert.equal((await call('u_gus', 'POST', '/api/sharing/connect', { code: gc.code, leadScopes: { metrics: 'view' }, consent: pv.consent })).status, 200);
  assert.deepEqual((await doorsOf(call, 'u_gus')).map(d => d.code), [FAKE]);

  // Marco off the gym: his private client is no longer connected to it; Lea still is (her
  // membership and lead row stay). Back on, Pia has it again.
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_marco', role: 'trainer', on: false });
  assert.deepEqual(await doorsOf(call, 'u_pia'), []);
  assert.equal((await one('u_marco')).status, 404);
  assert.deepEqual((await doorsOf(call, 'u_lea')).map(d => d.code), [FAKE]);
  await call('u_admin', 'POST', '/api/admin/gyms/staff', { gymId: gym.id, userId: 'u_marco', role: 'trainer', on: true });
  assert.deepEqual((await doorsOf(call, 'u_pia')).map(d => d.code), [FAKE]);

  // A paused gym: its members see nothing, an admin still can manage it.
  await call('u_admin', 'POST', '/api/admin/gyms/update', { id: gym.id, disabled: true });
  assert.deepEqual(await doorsOf(call, 'u_lea'), []);
  assert.equal((await one('u_lea')).status, 404);
  assert.equal((await one('u_admin')).body.door.code, FAKE);
  await call('u_admin', 'POST', '/api/admin/gyms/update', { id: gym.id, disabled: false });

  // Unlinking, each way: the trainer drops Lea, Pia ends it herself, Gus leaves the gym.
  assert.equal((await call('u_marco', 'POST', '/api/trainer/disconnect', { id: leaGrant })).status, 200);
  assert.deepEqual(await doorsOf(call, 'u_lea'), []);
  assert.equal((await one('u_lea')).status, 404);
  assert.equal((await call('u_pia', 'POST', '/api/sharing/disconnect', { id: piaGrant })).status, 200);
  assert.deepEqual(await doorsOf(call, 'u_pia'), []);
  assert.equal((await call('u_gus', 'POST', '/api/sharing/leave', { gymId: gym.id })).status, 200);
  assert.deepEqual(await doorsOf(call, 'u_gus'), []);

  // Removed: gone for staff too.
  await call('u_lena', 'POST', '/api/gym/door', { gymId: gym.id, remove: true });
  assert.deepEqual(await doorsOf(call, 'u_lena'), []);
  assert.equal(/\b0000\b/.test(h.log) || h.log.includes(NOTE), false, 'the server never writes it to its output');
});

test('the code never shows up in admin lists, the activity log, or a member\'s log and export', async t => {
  const h = await start(t);
  const { call } = h;
  const gym = await gymWithStaff(call);
  const leaGrant = await connectTo(call, 'u_lea', gym.id);
  await call('u_marco', 'POST', '/api/trainer/requests/answer', { id: leaGrant, accept: true });
  assert.equal((await call('u_lena', 'POST', '/api/gym/door', { gymId: gym.id, code: FAKE, note: NOTE })).status, 200);
  assert.equal((await call('u_admin', 'POST', '/api/gym/door', { gymId: gym.id, code: FAKE, note: NOTE })).status, 200);
  assert.deepEqual((await doorsOf(call, 'u_lea')).map(d => d.code), [FAKE]);
  // Quoted, the way it would sit in JSON, so a timestamp's digits are no false alarm.
  const leaks = body => { const s = JSON.stringify(body); return s.includes(`"${FAKE}"`) || s.includes(NOTE); };

  const gyms = (await call('u_admin', 'GET', '/api/admin/gyms')).body;
  assert.equal(gyms.gyms[0].door, true, 'the admin list only says one is set');
  assert.equal(leaks(gyms), false);
  assert.equal(leaks((await call('u_admin', 'POST', '/api/admin/gyms/update', { id: gym.id, name: 'MJH Studio' })).body), false);
  const audit = (await call('u_admin', 'GET', '/api/admin/audit')).body.events;
  const doorEvents = audit.filter(e => e.ev === 'gym.door.set');
  assert.equal(doorEvents.length, 2);
  assert.equal(doorEvents[0].msg, 'MJH Studio');
  assert.equal(leaks(audit), false);
  assert.equal(leaks((await call('u_lena', 'GET', `/api/gym?id=${gym.id}`)).body), false);
  assert.equal(leaks((await call('u_lea', 'GET', '/api/sharing')).body), false);
  assert.equal(leaks((await call('u_lea', 'GET', '/api/sharing/log')).body), false);
  assert.equal(leaks((await call('u_lea', 'GET', '/api/sharing/export')).body), false);
  assert.equal(leaks((await call('u_marco', 'GET', '/api/trainer')).body), false);
  await call('u_lena', 'POST', '/api/gym/door', { gymId: gym.id, remove: true });
  const after = (await call('u_admin', 'GET', '/api/admin/audit')).body.events;
  assert.equal(after.filter(e => e.ev === 'gym.door.remove').length, 1);
  assert.equal((await call('u_admin', 'GET', '/api/admin/gyms')).body.gyms[0].door, false);
  assert.equal(fs.readFileSync(path.join(h.dataDir, 'audit.log'), 'utf8').includes(NOTE), false);
  assert.equal(/\b0000\b/.test(h.log) || h.log.includes(NOTE), false);
});

test('with TRAINERS off the door routes say so', async t => {
  const { call } = await start(t, { TRAINERS: '' });
  for (const [m, p] of [['GET', '/api/sharing/doors'], ['GET', '/api/gym/door?id=g_x'], ['POST', '/api/gym/door']]) {
    const r = await call('u_admin', m, p, m === 'POST' ? { gymId: 'g_x', code: FAKE } : undefined);
    assert.equal(r.status, 404, p);
    assert.equal(r.body.code, 'trainers-off');
  }
});
