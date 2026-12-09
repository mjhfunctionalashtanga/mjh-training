/* The practice calendar at The Yoga Club (docs/dev/tyc-practice.md) through the real server.js in a
 * child process, against the mock theyoga.club (mock-tyc.mjs, which checks the signature exactly as
 * the contract writes it). Never the real site.
 *
 *   on:        a workout synced with PUT /api/data reaches the calendar; an edit goes as the same
 *              external_id; a deletion as a signed DELETE (JSON body, no query string). The status
 *              says it is offered.
 *   paused:    theyoga.club refusing the signature: after the slow retries the activity log has a
 *              code (nobody's name), the admin dashboard a line, and the admin's dismiss resumes.
 *   opt-in:    the member's switch off (the default): nothing is sent, nothing is written.
 *   off:       TYC_PRACTICE unset: the server behaves as before (the status, /api/config, the
 *              data directory and the mock all see nothing of it).
 *   secret:    never in the server's output, a file under DATA_DIR, the audit log or an answer,
 *              and not left in the environment either. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { startMockTyc } from './mock-tyc.mjs';
import { createTycStore } from '../tyc/store.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const PRACTICE_SECRET = 'yc-' + crypto.randomBytes(24).toString('hex');
const APP_ID = '6f1c2b0e-8d4a-4c7e-9b1f-2a3d4e5f6a7b';
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const MICHAEL = { id: 'u_michael', name: 'Michael', admin: true, owner: true };
const ORG = {
  v: 1, gyms: [{ id: 'g_tyc', name: 'The Yoga Club', contact: '', created: 1, disabled: false }],
  staff: [{ gymId: 'g_tyc', userId: 'u_michael', role: 'trainer', since: 1, until: null }],
  trainers: [], memberships: [], grants: [], consents: [], codes: []
};

async function setup(t, { practice = true, env = {} } = {}) {
  const mock = await startMockTyc({ people: [{ login: 'ana', id: 101, name: 'Ana', email: 'ana@example.com', pass: true }], practiceSecret: PRACTICE_SECRET });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tyc-practice-srv-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const ana = { id: 'u_ana', name: 'Ana', created: new Date().toISOString(), tyc: { site: mock.site, id: 101, email: 'ana@example.com', linked: Date.now(), pass: true, checkedAt: Date.now() } };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ created: new Date().toISOString(), ...MICHAEL }, ana], creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'org.json'), JSON.stringify(ORG));
  // Her kept app password, as a sign-in leaves it.
  createTycStore({ dataDir, secret: SECRET }).put('u_ana', { login: 'ana', password: 'abcd efgh ijkl mnop qrst uvwx' });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: '1',
      INVITE_ONLY: '', ADMIN_UIDS: '', TRAINERS: 'on', INTEGRATIONS: '',
      TYC_SIGNIN: 'on', TYC_SITE: mock.site, TYC_APP_ID: APP_ID, TYC_GYM_ID: 'g_tyc', TYC_TRAINER_UID: 'u_michael', TYC_MESSAGES: '',
      TYC_PRACTICE: '', TYC_PRACTICE_SECRET: '',
      ...(practice ? { TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: PRACTICE_SECRET, TYC_PRACTICE_TICK_MS: '50' } : {}),
      ...env
    }
  });
  const h = { log: '', dataDir, mock, bodies: [] };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(async () => { child.kill('SIGKILL'); await mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.call = async (method, p, body, uid = 'u_ana') => {
    const r = await fetch(h.api + p, {
      method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...(uid ? { Cookie: mint(uid) } : {}) }
    });
    const text = await r.text();
    h.bodies.push(text);
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, body: json };
  };
  h.waitFor = async (n, ms = 5000) => {
    const until = Date.now() + ms;
    while (h.mock.practice.length < n) {
      if (Date.now() > until) throw new Error(`only ${h.mock.practice.length} practice requests; log:\n${h.log}`);
      await new Promise(r => setTimeout(r, 25));
    }
  };
  h.files = () => {
    const out = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(p); } };
    walk(dataDir);
    return out;
  };
  return h;
}

const now = () => Date.now();
const workout = (over = {}) => ({
  id: 'w-1', d: new Date().toISOString().slice(0, 10), start: now() - 30 * 60000, end: now(), name: 'Marichyasana D · FRC prep (short)', routineIds: ['r-mari'],
  entries: [{ id: 'fa-hip', sets: [{ sec: 140, done: true }] }], ...over
});
const doc = (workouts, over = {}) => ({
  unit: 'kg', tycPractice: true, edited: { tycPractice: now() - 3600_000 },
  routines: [{ id: 'r-mari', name: 'Marichyasana D · FRC prep (short)', ex: [] }],
  customEx: [{ id: 'fa-hip', n: 'Hip Joint External Rotation PAILs & RAILs', bp: 'upper legs' }],
  workouts, ...over
});

test('on: finished, edited and deleted workouts reach the calendar, signed; the secret goes nowhere', async t => {
  const h = await setup(t);
  assert.match(h.log, /TYC practice calendar: on/);
  const st = await h.call('GET', '/api/tyc/status');
  assert.equal(st.body.practice, true, 'the settings page can show the switch');
  assert.equal('practice' in (await h.call('GET', '/api/config')).body.tyc, false, '/api/config is as before');

  const w = workout();
  const first = await h.call('PUT', '/api/data', { state: doc([w]) });
  assert.equal(first.status, 200);
  await h.waitFor(1);
  const p1 = h.mock.practice[0];
  assert.equal(p1.method, 'POST');
  assert.equal(p1.body.email, 'ana@example.com');
  assert.equal(p1.body.external_id, 'mjh:w-1');
  assert.equal(p1.body.source, 'mjh-training');
  assert.equal(p1.body.title, 'Marichyasana D · FRC prep (short)');
  assert.equal(p1.body.duration_min, 30);
  assert.deepEqual(p1.body.markers, ['body']);
  assert.deepEqual(p1.body.focus, { joints: ['Hip External Rotation'], poses: ['Marichyasana D'], muscles: ['upper legs'] });
  assert.equal(p1.body.link, 'https://ashtanga.tech/functional-ashtanga/?pose=marichyasana-d');
  assert.equal(h.mock.practiceRejected.length, 0);

  // The same document again (another device): nothing more.
  const again = await h.call('PUT', '/api/data', { state: doc([w]), baseRev: first.body.rev, stamped: true });
  assert.equal(again.status, 200);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(h.mock.practice.length, 1);

  // Edited: the same external_id, updated in place.
  const w2 = { ...w, _ts: now(), name: 'Marichyasana D, longer', entries: [...w.entries, { id: '0025', sets: [{ w: 50, r: 8, done: true }] }] };
  const edit = await h.call('PUT', '/api/data', { state: doc([w2]), baseRev: again.body.rev, stamped: true });
  assert.equal(edit.status, 200);
  await h.waitFor(2);
  assert.equal(h.mock.practice[1].body.external_id, 'mjh:w-1');
  assert.deepEqual(h.mock.practice[1].body.focus.muscles, ['upper legs', 'chest']);
  assert.equal(h.mock.entries.size, 1);

  // Deleted: a signed DELETE.
  const del = await h.call('PUT', '/api/data', { state: doc([], { deleted: { workouts: { 'w-1': now() } } }), baseRev: edit.body.rev, stamped: true });
  assert.equal(del.status, 200);
  await h.waitFor(3);
  assert.equal(h.mock.practice[2].method, 'DELETE');
  assert.equal(h.mock.practice[2].url.includes('?'), false, 'no e-mail, nothing at all, in the URL');
  assert.deepEqual(Object.keys(h.mock.practice[2].body).sort(), ['email', 'external_id', 'source', 'ts']);
  assert.equal(h.mock.practice[2].body.external_id, 'mjh:w-1');
  assert.equal(h.mock.entries.size, 0);
  assert.equal(h.mock.practiceRejected.length, 0);

  // The secret: not in the output, not in any file, not in any answer, not in the audit log.
  await new Promise(r => setTimeout(r, 100));
  assert.equal(h.log.includes(PRACTICE_SECRET), false, 'server output');
  for (const f of h.files()) assert.equal(fs.readFileSync(f, 'utf8').includes(PRACTICE_SECRET), false, f);
  for (const b of h.bodies) assert.equal(b.includes(PRACTICE_SECRET), false);
  const outbox = fs.readFileSync(path.join(h.dataDir, 'tyc', 'practice', 'outbox.json'), 'utf8');
  for (const p of h.mock.practice) assert.equal(outbox.includes(p.headers['x-yc-signature']), false, 'no signature kept');
});

test('opt-in off (the default): nothing is sent and nothing is written', async t => {
  const h = await setup(t);
  const r = await h.call('PUT', '/api/data', { state: doc([workout()], { tycPractice: undefined, edited: {} }) });
  assert.equal(r.status, 200);
  await new Promise(r2 => setTimeout(r2, 400));
  assert.equal(h.mock.practice.length, 0);
  assert.equal(fs.existsSync(path.join(h.dataDir, 'tyc', 'practice')), false);
});

test('Disconnect theyoga.club stops it: no app password kept, nothing sent', async t => {
  const h = await setup(t);
  assert.equal((await h.call('POST', '/api/tyc/disconnect', {})).status, 200);
  await h.call('PUT', '/api/data', { state: doc([workout()]) });
  await new Promise(r => setTimeout(r, 400));
  assert.equal(h.mock.practice.length, 0);
});

test('switch off (TYC_PRACTICE unset): behaves as before', async t => {
  const h = await setup(t, { practice: false, env: { TYC_PRACTICE_SECRET: PRACTICE_SECRET } });
  assert.equal(h.log.includes('TYC practice calendar'), false, 'not mentioned at all');
  const st = await h.call('GET', '/api/tyc/status');
  assert.equal('practice' in st.body, false);
  assert.deepEqual((await h.call('GET', '/api/config')).body.tyc, { label: 'The Yoga Club' });
  const r = await h.call('PUT', '/api/data', { state: doc([workout()]) });
  assert.equal(r.status, 200);
  await new Promise(r2 => setTimeout(r2, 400));
  assert.equal(h.mock.practice.length, 0);
  assert.equal(fs.existsSync(path.join(h.dataDir, 'tyc', 'practice')), false);
  // The opt-in itself is a setting like any other: kept and returned as the app wrote it.
  assert.equal((await h.call('GET', '/api/data')).body.state.tycPractice, true);
});

test('on but misconfigured (short secret): off, and the log never repeats the value', async t => {
  const h = await setup(t, { env: { TYC_PRACTICE_SECRET: 'tooshort-secret-xyz' } });
  assert.match(h.log, /TYC practice calendar is off: TYC_PRACTICE_SECRET/);
  assert.equal(h.log.includes('tooshort-secret-xyz'), false);
  assert.equal('practice' in (await h.call('GET', '/api/tyc/status')).body, false);
});

test('bad_signature: retried slowly, then paused, in the activity log and on the dashboard; dismiss resumes', async t => {
  const h = await setup(t, { env: { TYC_PRACTICE_SIG_RETRY_MS: '50,50,50' } });
  h.mock.practiceReply = () => ({ status: 401, body: { code: 'bad_signature' } });
  assert.equal('tyc_practice' in (await h.call('GET', '/api/admin/users', undefined, 'u_michael')).body, false, 'nothing while it sends');
  await h.call('PUT', '/api/data', { state: doc([workout()]) });
  await h.waitFor(4);
  let users;
  for (const until = Date.now() + 5000; Date.now() < until;) {
    users = (await h.call('GET', '/api/admin/users', undefined, 'u_michael')).body;
    if (users.tyc_practice) break;
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(users.tyc_practice.paused, true);
  assert.equal(users.tyc_practice.code, 'bad_signature');
  assert.equal(users.tyc_practice.failed, 1);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(h.mock.practice.length, 4, 'three retries, then nothing');
  const audit = (await h.call('GET', '/api/admin/audit?limit=200', undefined, 'u_michael')).body.events;
  const ev = audit.filter(e => e.ev === 'tyc.practice.paused');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].ok, false);
  assert.equal(ev[0].msg, 'bad_signature');
  assert.equal('uid' in ev[0] || 'name' in ev[0], false, 'a code only');
  const text = fs.readFileSync(path.join(h.dataDir, 'audit.log'), 'utf8');
  assert.equal(text.includes('ana@example.com'), false);
  assert.equal(text.includes(PRACTICE_SECRET), false);

  // Not for a member to dismiss.
  assert.equal((await h.call('POST', '/api/admin/tyc-practice/resume', {})).status, 403);
  h.mock.practiceReply = null;
  const r = await h.call('POST', '/api/admin/tyc-practice/resume', {}, 'u_michael');
  assert.equal(r.status, 200);
  assert.equal(r.body.resumed, true);
  await h.waitFor(5);
  assert.equal(h.mock.entries.size, 1, 'the failed workout went after all');
  assert.equal('tyc_practice' in (await h.call('GET', '/api/admin/users', undefined, 'u_michael')).body, false);
  assert.equal(h.log.includes(PRACTICE_SECRET), false);
});
