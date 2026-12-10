/* Welcome invites (MJH Training fork): a new client's one link, which signs them up, hands them
   the trainer code and their plan once, and a studio's front-desk code for many people. Real
   server.js in a child, invite-only with passwords and trainers on, the way the live instance
   runs. Covers create, list, revoke, consume (both sign-up paths), the one-time read, the use
   count under concurrent sign-ups, expiry, and that the plan reaches nobody else. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { softPasskey } from './soft-passkey.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:8080';
const PW = 'correct horse battery staple';
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
// A marker no other field carries, to look for the plan wherever it must not be.
const MARK = 'PLAN-MARKER-' + crypto.randomBytes(6).toString('hex');
const PLAN = {
  opengym_plan: 1, name: MARK, unit: 'kg', week: { 1: ['r1'] },
  routines: [{ id: 'r1', name: 'Day A', ex: [{ id: 'squat', sets: 3, reps: 5 }] }, { id: 'r2', name: 'Day B', ex: [] }],
  customEx: []
};

async function start(t, { env = {}, invites = [] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-welcome-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const users = [
    { id: 'u_admin', name: 'Coach', admin: true, owner: true },
    { id: 'u_other', name: 'Other' },
  ].map(u => ({ ...u, created: new Date().toISOString() }));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', TRAINERS: 'on', PASSWORD_LOGIN: '1',
      INVITE_ONLY: '1', TRUST_PROXY: '1', ADMIN_UIDS: '', AUDIT_LOG: '1', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  let ip = 1;
  h.req = async (method, p, { body, cookie } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '198.51.100.' + (ip++ % 250 + 1), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const set = r.headers.getSetCookie().find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  h.as = (uid, method, p, body) => h.req(method, p, { body, cookie: mint(uid) });
  h.register = (name, code) => h.req('POST', '/api/register/password', { body: { name, password: PW, code } });
  h.db = () => fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8');
  h.welcomeFiles = () => { try { return fs.readdirSync(path.join(dataDir, 'welcome')); } catch { return []; } };
  h.free = () => h.as('u_admin', 'POST', '/api/admin/user/trainer', { id: 'u_admin', free: true });
  return h;
}

test('a client link: admin-only create, list without the plan, one sign-up, one read, then gone', async t => {
  const h = await start(t);
  assert.equal((await h.free()).status, 200);

  // Admin only, and the input is checked.
  assert.equal((await h.as('u_other', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).status, 403);
  assert.equal((await h.req('POST', '/api/admin/invites/client', { body: { name: 'Sam', plan: PLAN } })).status, 401);
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: ' ', plan: PLAN })).body.code, 'name');
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: { routines: [] } })).body.code, 'not-plan');
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: { opengym_plan: 1, routines: [] } })).body.code, 'not-plan');
  const huge = { ...PLAN, routines: [{ id: 'r', name: 'x'.repeat(1100000), ex: [] }] };
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: huge })).status, 413);

  const made = await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN });
  assert.equal(made.status, 200);
  const code = made.body.invite.code;
  assert.equal(made.body.link, `${ORIGIN}/#/join?invite=${code}`);
  assert.equal(made.body.trainer, true);
  assert.deepEqual(made.body.invite.welcome, { kind: 'client', name: 'Sam', routines: 2, trainer: true });
  assert.ok(Date.parse(made.body.invite.expires) - Date.now() > 29 * 86400000);

  // The list: counts and the name, never the plan, the file or the trainer code.
  const list = await h.as('u_admin', 'GET', '/api/admin/invites');
  const row = list.body.invites.find(i => i.code === code);
  assert.deepEqual(row.welcome, { kind: 'client', name: 'Sam', routines: 2, trainer: true });
  const listed = JSON.stringify(list.body);
  assert.ok(!listed.includes(MARK) && !listed.includes('TR-') && !listed.includes('w_'), 'list leaks nothing');
  // db.json keeps no plan and no plain trainer code; the plan is in its own file.
  assert.ok(!h.db().includes(MARK) && !/TR-[A-Z0-9]{5}-/.test(h.db()));
  assert.equal(h.welcomeFiles().length, 1);
  // The trainer code behind it is single-use, 30 days.
  const codes = (await h.as('u_admin', 'GET', '/api/trainer')).body.codes;
  assert.equal(codes.length, 1);
  assert.equal(codes[0].maxUses, 1);

  // Signing up with it: the account says a welcome waits.
  const reg = await h.register('Newbie', code.toLowerCase().toUpperCase());
  assert.equal(reg.status, 200);
  assert.equal(reg.body.user.welcome, true);
  // Single use: a second sign-up with it is refused.
  assert.equal((await h.register('Second', code)).body.code, 'invite');

  // Nobody else reads it: another member, the admin, a signed-out caller.
  assert.deepEqual((await h.as('u_other', 'GET', '/api/welcome')).body, { welcome: null });
  assert.deepEqual((await h.as('u_admin', 'GET', '/api/welcome')).body, { welcome: null });
  assert.equal((await h.req('GET', '/api/welcome')).status, 401);
  assert.equal((await h.req('POST', '/api/welcome/done')).status, 401);
  // The other member marking "done" touches nothing of the new account's.
  assert.equal((await h.as('u_other', 'POST', '/api/welcome/done')).status, 200);
  assert.equal(h.welcomeFiles().length, 1);

  const mine = await h.req('GET', '/api/welcome', { cookie: reg.cookie });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.welcome.kind, 'client');
  assert.equal(mine.body.welcome.from, 'Coach');
  assert.match(mine.body.welcome.trainerCode, /^TR-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  assert.deepEqual(mine.body.welcome.plan, PLAN);
  // The admin's label is never part of what the client gets.
  assert.ok(!JSON.stringify(mine.body).includes('Sam'));
  // The trainer code works for the consent step (preview), once.
  assert.equal((await h.req('POST', '/api/sharing/code', { body: { code: mine.body.welcome.trainerCode }, cookie: reg.cookie })).status, 200);

  // The list now says joined.
  const after = (await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites.find(i => i.code === code);
  assert.equal(after.usedByName, 'Newbie');

  // Done: the file goes, the flag goes, a second read is empty and a second done harmless.
  assert.equal((await h.req('POST', '/api/welcome/done', { cookie: reg.cookie })).status, 200);
  assert.equal(h.welcomeFiles().length, 0);
  assert.deepEqual((await h.req('GET', '/api/welcome', { cookie: reg.cookie })).body, { welcome: null });
  assert.equal((await h.req('GET', '/api/me', { cookie: reg.cookie })).body.user.welcome, undefined);
  assert.equal((await h.req('POST', '/api/welcome/done', { cookie: reg.cookie })).status, 200);
  assert.ok(!h.db().includes(MARK));
  // A used client link cannot be revoked (as any used single code).
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/revoke', { code })).status, 400);
  // The audit log keeps the code, never the client's name.
  assert.ok(!fs.readFileSync(path.join(h.dataDir, 'audit.log'), 'utf8').includes('Sam'));
});

test('revoking a client link deletes the plan and the trainer code behind it', async t => {
  const h = await start(t);
  await h.free();
  const { code } = (await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).body.invite;
  assert.equal(h.welcomeFiles().length, 1);
  assert.equal((await h.as('u_admin', 'GET', '/api/trainer')).body.codes.length, 1);
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/revoke', { code })).status, 200);
  assert.equal(h.welcomeFiles().length, 0);
  assert.equal((await h.as('u_admin', 'GET', '/api/trainer')).body.codes.length, 0);
  assert.equal((await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites.length, 0);
  assert.equal((await h.register('Late', code)).body.code, 'invite');
});

test('an admin who takes no private clients still gets a link, without the trainer step', async t => {
  const h = await start(t);
  const made = (await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).body;
  assert.equal(made.trainer, false);
  const reg = await h.register('Newbie', made.invite.code);
  const w = (await h.req('GET', '/api/welcome', { cookie: reg.cookie })).body.welcome;
  assert.equal(w.trainerCode, null);
  assert.deepEqual(w.plan, PLAN);
});

test('the passkey sign-up consumes a client link the same way', async t => {
  const h = await start(t);
  await h.free();
  const { code } = (await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).body.invite;
  const opt = await h.req('POST', '/api/register/options', { body: { name: 'Keyholder', code } });
  assert.equal(opt.status, 200);
  const ver = await h.req('POST', '/api/register/verify', { body: { cid: opt.body.cid, credential: softPasskey().attestation(opt.body.options.challenge) } });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.equal(ver.body.user.welcome, true);
  const w = (await h.req('GET', '/api/welcome', { cookie: ver.cookie })).body.welcome;
  assert.deepEqual(w.plan, PLAN);
  assert.equal((await h.req('POST', '/api/register/options', { body: { name: 'Again', code } })).status, 403);
});

test('a studio code: N sign-ups, the N+1th refused, even all at once; one trainer code for N', async t => {
  const h = await start(t);
  await h.free();
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/studio', { uses: 0 })).status, 400);
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/studio', { uses: 201 })).status, 400);
  assert.equal((await h.as('u_other', 'POST', '/api/admin/invites/studio', { uses: 3 })).status, 403);
  const dflt = (await h.as('u_admin', 'POST', '/api/admin/invites/studio', {})).body.invite;
  assert.equal(dflt.maxUses, 20);
  const made = (await h.as('u_admin', 'POST', '/api/admin/invites/studio', { uses: 3 })).body;
  const code = made.invite.code;
  assert.equal(made.trainer, true);
  assert.deepEqual(made.invite.welcome, { kind: 'studio', routines: 0, trainer: true });
  assert.equal(made.invite.uses, 0);
  assert.ok((await h.as('u_admin', 'GET', '/api/trainer')).body.codes.some(c => c.maxUses === 3));

  // Five people at the same moment: exactly three get in.
  const all = await Promise.all(['A1', 'A2', 'A3', 'A4', 'A5'].map(n => h.register('Person ' + n, code)));
  assert.equal(all.filter(r => r.status === 200).length, 3);
  assert.ok(all.filter(r => r.status !== 200).every(r => r.body.code === 'invite'));
  const row = (await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites.find(i => i.code === code);
  assert.equal(row.uses, 3);
  assert.equal(row.maxUses, 3);
  // Each of them gets the same trainer code, no plan; one's "done" does not take it from the others.
  const ins = all.filter(r => r.status === 200);
  const w0 = (await h.req('GET', '/api/welcome', { cookie: ins[0].cookie })).body.welcome;
  assert.equal(w0.kind, 'studio');
  assert.equal(w0.plan, null);
  assert.match(w0.trainerCode, /^TR-/);
  await h.req('POST', '/api/welcome/done', { cookie: ins[0].cookie });
  assert.equal((await h.req('GET', '/api/welcome', { cookie: ins[1].cookie })).body.welcome.trainerCode, w0.trainerCode);
  // The passkey path is held to the same count.
  assert.equal((await h.req('POST', '/api/register/options', { body: { name: 'Late', code } })).status, 403);

  // A studio code for one person counts the same way ("1 of 1").
  const one = (await h.as('u_admin', 'POST', '/api/admin/invites/studio', { uses: 1 })).body.invite.code;
  assert.equal((await h.register('Solo', one)).status, 200);
  assert.equal((await h.register('Solo two', one)).body.code, 'invite');
  const oneRow = (await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites.find(i => i.code === one);
  assert.deepEqual([oneRow.uses, oneRow.maxUses], [1, 1]);
});

test('revoking a studio code stops it; used ones stay listed as stopped', async t => {
  const h = await start(t);
  await h.free();
  const { code } = (await h.as('u_admin', 'POST', '/api/admin/invites/studio', { uses: 5 })).body.invite;
  const first = await h.register('Early', code);
  assert.equal(first.status, 200);
  assert.equal((await h.as('u_admin', 'POST', '/api/admin/invites/revoke', { code })).status, 200);
  assert.equal((await h.register('Later', code)).body.code, 'invite');
  const row = (await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites.find(i => i.code === code);
  assert.equal(row.revoked, true);
  assert.equal(row.uses, 1);
  assert.equal((await h.as('u_admin', 'GET', '/api/trainer')).body.codes.length, 0);
  // The account that came in before the stop still reads its trainer step once.
  assert.match((await h.req('GET', '/api/welcome', { cookie: first.cookie })).body.welcome.trainerCode, /^TR-/);
  await h.req('POST', '/api/welcome/done', { cookie: first.cookie });
  assert.equal(h.welcomeFiles().length, 0);
});

test('plain single-use codes work as before; an expired code is refused', async t => {
  const past = new Date(Date.now() - 1000).toISOString();
  const h = await start(t, { invites: [
    { code: 'PLAINCODE', note: '', created: new Date().toISOString() },
    { code: 'OLDCODE', note: '', created: past, expires: past },
  ] });
  const ok = await h.register('Plain', 'PLAINCODE');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.welcome, undefined);
  assert.equal((await h.register('Twice', 'PLAINCODE')).body.code, 'invite');
  assert.equal((await h.register('Expired', 'OLDCODE')).body.code, 'invite');
  const fresh = (await h.as('u_admin', 'POST', '/api/admin/invites/new', {})).body.invite;
  assert.equal(fresh.maxUses, undefined);
  assert.equal((await h.register('Fresh', fresh.code)).status, 200);
});

test('on an open instance a client link is still consumed; a plain code is not', async t => {
  const h = await start(t, { env: { INVITE_ONLY: '' }, invites: [{ code: 'PLAINCODE', note: '', created: new Date().toISOString() }] });
  const { code } = (await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).body.invite;
  const reg = await h.register('Open', code);
  assert.equal(reg.body.user.welcome, true);
  assert.equal((await h.register('Plain', 'PLAINCODE')).status, 200);
  const rows = (await h.as('u_admin', 'GET', '/api/admin/invites')).body.invites;
  assert.equal(rows.find(i => i.code === 'PLAINCODE').usedBy, undefined);
  assert.equal(rows.find(i => i.code === code).usedByName, 'Open');
});

test('deleting a new account before it opened its welcome removes the plan file', async t => {
  const h = await start(t);
  const { code } = (await h.as('u_admin', 'POST', '/api/admin/invites/client', { name: 'Sam', plan: PLAN })).body.invite;
  const reg = await h.register('Leaver', code);
  assert.equal(h.welcomeFiles().length, 1);
  const r = await h.as('u_admin', 'POST', '/api/admin/user/delete', { id: reg.body.user.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.welcomeFiles().length, 0);
});
