/* Sign in with The Yoga Club (docs/dev/tyc-signin.md): the real server.js in a child process
   against a mock theyoga.club (mock-tyc.mjs), never the real site. The good road (authorize,
   identity, pass, a new profile, the gym membership, the consent screen, an auto-accepted trainer
   connection, messages), and every refusal: no pass, a declined authorize screen, a wrong or
   replayed state, a callback in another browser. A pass that lapses later pauses the connection
   without deleting anything. INVITE_ONLY stays closed for everyone else. The app password never
   reaches a log, the audit log or any file in plain text. And with TYC_SIGNIN off, nothing of it
   exists. */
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

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:8080';
const APP_ID = '6f1c2b0e-8d4a-4c7e-9b1f-2a3d4e5f6a7b';
const s256 = v => crypto.createHash('sha256').update(v).digest('base64url');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const PEOPLE = [
  { login: 'ana', id: 101, name: 'Ana Silva', email: 'ana@example.com', pass: true },
  { login: 'bo', id: 102, name: 'Bo Chen', email: 'bo@example.com', pass: false },
  { login: 'cy', id: 103, name: 'Cy Park', email: 'cy@example.com', pass: true }
];
const MICHAEL = { id: 'u_michael', name: 'Michael', admin: true, owner: true };
const ORG = {
  v: 1, gyms: [{ id: 'g_tyc', name: 'The Yoga Club', contact: 'hello@theyoga.club', created: 1, disabled: false }],
  staff: [{ gymId: 'g_tyc', userId: 'u_michael', role: 'trainer', since: 1, until: null }],
  trainers: [], memberships: [], grants: [], consents: [], codes: []
};

async function setup(t, { env = {}, users = [MICHAEL], tyc = true, people = PEOPLE, seed } = {}) {
  const mock = await startMockTyc({ people });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tyc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const db = { users: users.map(u => ({ created: new Date().toISOString(), ...u })), creds: [], subs: [], invites: [] };
  const org = JSON.parse(JSON.stringify(ORG));
  if (seed) await seed({ mock, dataDir, db, org });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db));
  fs.writeFileSync(path.join(dataDir, 'org.json'), JSON.stringify(org));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', AUDIT_LOG: '1', TRUST_PROXY: '1',
      INVITE_ONLY: '', ADMIN_UIDS: '', FIRST_USER_ADMIN: '', PASSWORD_LOGIN: '', TRAINERS: 'on',
      TYC_SIGNIN: '', TYC_SITE: '', TYC_APP_ID: '', TYC_GYM_ID: '', TYC_TRAINER_UID: '', TYC_MESSAGES: '',
      ...(tyc ? { TYC_SIGNIN: 'on', TYC_SITE: mock.site, TYC_APP_ID: APP_ID, TYC_GYM_ID: 'g_tyc', TYC_TRAINER_UID: 'u_michael', TYC_MESSAGES: 'on' } : {}),
      ...env
    }
  });
  const h = { log: '', dataDir, mock };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(async () => { child.kill('SIGKILL'); await mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.get = (p, { cookie, ip = '198.51.100.1', headers = {} } = {}) => fetch(h.api + p, { redirect: 'manual', headers: { 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers } });
  h.call = async (method, p, body, { cookie, ip = '198.51.100.1', headers = {} } = {}) => {
    const r = await fetch(h.api + p, {
      method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers }
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  h.org = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'org.json'), 'utf8'));
  h.audit = () => { try { return fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  return h;
}
const cookieNamed = (r, name) => r.headers.getSetCookie().find(c => c.startsWith(name + '=') && !c.startsWith(name + '=;'))?.split(';')[0] || null;

/* One round trip the way a browser makes it: our start, WordPress's authorize screen, back to our
   callback with the flow cookie. `edit(query)` may change what comes back. */
async function roundTrip(h, { query = '', ip, edit, flowCookie } = {}) {
  const start = await h.get('/api/tyc/start' + query, { ip });
  if (start.status !== 302) return { start, status: start.status, body: await start.json().catch(() => null) };
  const flow = cookieNamed(start, 'gymtyc');
  const auth = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(auth.headers.get('location'));
  if (edit) edit(back.searchParams);
  const cb = await h.get(back.pathname + back.search, { cookie: flowCookie === undefined ? flow : flowCookie || undefined, ip });
  const loc = cb.headers.get('location') || '';
  return { start, cb, status: cb.status, location: loc, session: cookieNamed(cb, 'gymsid'), back, flow };
}
const landed = r => new URL(r.location, 'http://x');

test('start: WordPress authorize screen with our app id and state inside both return addresses', async t => {
  const h = await setup(t);
  const r = await h.get('/api/tyc/start');
  assert.equal(r.status, 302);
  const u = new URL(r.headers.get('location'));
  assert.equal(u.origin + u.pathname, h.mock.site + '/wp-admin/authorize-application.php');
  assert.equal(u.searchParams.get('app_name'), 'MJH Training');
  assert.equal(u.searchParams.get('app_id'), APP_ID);
  const ok = new URL(u.searchParams.get('success_url'));
  const no = new URL(u.searchParams.get('reject_url'));
  assert.equal(ok.origin + ok.pathname, ORIGIN + '/api/tyc/callback');
  assert.ok(ok.searchParams.get('state').length >= 40);
  assert.equal(no.searchParams.get('state'), ok.searchParams.get('state'));
  assert.equal(no.searchParams.get('rejected'), '1');
  const c = r.headers.getSetCookie().find(x => x.startsWith('gymtyc='));
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Max-Age=600/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  // The button for the sign-in screen, without a session.
  assert.deepEqual((await (await h.get('/api/config')).json()).tyc, { label: 'The Yoga Club', messages: true });
});

test('happy path: a pass holder gets a profile, the gym, the consent screen, and an auto-accepted connection', async t => {
  const h = await setup(t, { env: { INVITE_ONLY: '1' } });
  const r = await roundTrip(h);
  assert.equal(r.status, 302);
  assert.equal(landed(r).searchParams.get('tyc'), 'signed-in');
  assert.equal(landed(r).hash, '#/settings/tyc', 'straight to the consent screen');
  assert.ok(r.session, 'a session cookie, even with INVITE_ONLY on: the pass is the invite');
  assert.equal(r.cb.headers.get('cache-control'), 'no-store');
  assert.equal(r.cb.headers.get('referrer-policy'), 'no-referrer');
  const me = await (await h.get('/api/me', { cookie: r.session })).json();
  assert.equal(me.user.name, 'Ana Silva');
  assert.equal(me.user.admin, false, 'never the admin, whatever the instance');
  assert.equal(me.user.tyc, true, 'the client knows the profile is linked (Settings shows The Yoga Club)');
  const u = h.db().users.find(x => x.id === me.user.id);
  assert.equal(u.tyc.id, 101);
  assert.equal(u.tyc.site, h.mock.site, 'the configured site, never the site_url WordPress sent back');
  assert.equal(u.tyc.pass, true);
  // Identity and pass were asked of the configured site only, with Basic auth.
  const rest = h.mock.seen.filter(s => s.path.startsWith('/wp-json/'));
  assert.deepEqual(rest.map(s => s.path), ['/wp-json/yogaclub/v1/app/session', '/wp-json/tyc/v1/me/training-pass']);
  assert.ok(rest.every(s => s.auth?.startsWith('Basic ')));
  // A member of the gym at once, nothing shared yet.
  assert.ok(h.org().memberships.some(m => m.gymId === 'g_tyc' && m.userId === u.id && !m.until));
  assert.equal(h.org().grants.length, 0);

  const st = (await h.call('GET', '/api/tyc/status', undefined, { cookie: r.session })).body;
  assert.equal(st.linked, true); assert.equal(st.pass, true); assert.equal(st.messages, true);
  assert.equal(st.connection, null);
  assert.equal(st.connect.trainer.name, 'Michael');
  assert.equal(st.connect.gym.name, 'The Yoga Club');
  assert.equal(st.connect.defaults.workouts, 'view', 'prefilled with the gym defaults');
  assert.ok(!JSON.stringify(st).includes(h.mock.issued[0]), 'the password never goes back to the client');

  // Connect with one category changed: the member's own choice is what is stored.
  const scopes = { ...st.connect.defaults, bodyweight: 'off' };
  const stale = await h.call('POST', '/api/tyc/connect', { scopes, consent: { v: 0, hash: 'x' } }, { cookie: r.session });
  assert.equal(stale.status, 409);
  const c = await h.call('POST', '/api/tyc/connect', { scopes, consent: st.connect.consent, lang: 'en' }, { cookie: r.session });
  assert.equal(c.status, 200);
  assert.equal(c.body.status, 'active', 'the trainer confirm step is taken for this path');
  const g = h.org().grants.find(x => x.id === c.body.id);
  assert.equal(g.source, 'tyc');
  assert.equal(g.scopes.bodyweight, 'off');
  assert.equal(g.status, 'active');
  // Michael sees her at once, with what she shares.
  const tr = (await h.call('GET', '/api/trainer', undefined, { cookie: mint('u_michael') })).body;
  assert.equal(tr.members.length, 1);
  assert.equal(tr.members[0].paused, null);
  assert.equal(tr.members[0].levels.bodyweight, 'off');
  // The share log and the audit log both say it was the Training Pass that accepted.
  const slog = (await h.call('GET', '/api/sharing/log', undefined, { cookie: r.session })).body;
  assert.ok(JSON.stringify(slog).includes('auto-accepted: Training Pass'));
  assert.ok(h.audit().some(e => e.ev === 'tyc.connect' && /auto-accepted/.test(e.msg)));
  // Twice is a 409; the consent screen is gone from status.
  assert.equal((await h.call('POST', '/api/tyc/connect', { scopes, consent: st.connect.consent }, { cookie: r.session })).status, 409);
  const st2 = (await h.call('GET', '/api/tyc/status', undefined, { cookie: r.session })).body;
  assert.equal(st2.connect, null);
  assert.equal(st2.connection.status, 'active');

  // Signing in again finds the same profile.
  const again = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: again.session })).json()).user.id, u.id);
  assert.equal(landed(again).hash, '#/', 'already connected: straight into the app, not the consent screen');
  assert.equal(h.db().users.length, 2);

  // INVITE_ONLY still stands for everyone else: no passkey sign-up without a code.
  const reg = await h.call('POST', '/api/register/options', { name: 'Stranger' });
  assert.equal(reg.status, 403);
});

test('no Training Pass: a polite refusal and no account', async t => {
  const h = await setup(t);
  h.mock.as = 'bo';
  const r = await roundTrip(h);
  assert.equal(landed(r).searchParams.get('tyc-error'), 'no-pass');
  assert.equal(r.session, null);
  assert.equal(h.db().users.length, 1);
  assert.equal(h.org().memberships.length, 0);
  assert.ok(!fs.existsSync(path.join(h.dataDir, 'tyc')) || fs.readdirSync(path.join(h.dataDir, 'tyc')).length === 0, 'no password kept');
  assert.ok(h.audit().some(e => e.ev === 'auth.tyc.denied' && e.msg === 'no-pass'));
});

test('declined on the authorize screen, a bad state, a replayed state, another browser', async t => {
  const h = await setup(t);
  h.mock.approve = false;
  const d = await roundTrip(h);
  assert.equal(landed(d).searchParams.get('tyc-error'), 'cancelled');
  assert.equal(d.session, null);
  h.mock.approve = true;

  const bad = await roundTrip(h, { edit: q => q.set('state', 'nope'), ip: '198.51.100.7' });
  assert.equal(landed(bad).searchParams.get('tyc-error'), 'state');
  assert.equal(bad.session, null);

  // The same callback twice: the second finds no state.
  const ok = await roundTrip(h, { ip: '198.51.100.8' });
  assert.ok(ok.session);
  const replay = await h.get(ok.back.pathname + ok.back.search, { cookie: ok.flow, ip: '198.51.100.8' });
  assert.equal(new URL(replay.headers.get('location'), 'http://x').searchParams.get('tyc-error'), 'state');
  assert.equal(cookieNamed(replay, 'gymsid'), null);

  // A callback in a browser that did not start it (no flow cookie): refused.
  const other = await roundTrip(h, { flowCookie: null, ip: '198.51.100.9' });
  assert.equal(landed(other).searchParams.get('tyc-error'), 'state');
  assert.equal(other.session, null);
  assert.equal(h.db().users.length, 2);
});

test('the pass lapses later: the connection pauses, nothing is deleted, and comes back with the pass', async t => {
  const h = await setup(t);
  const r = await roundTrip(h);
  const st = (await h.call('GET', '/api/tyc/status', undefined, { cookie: r.session })).body;
  const c = await h.call('POST', '/api/tyc/connect', { scopes: st.connect.defaults, consent: st.connect.consent }, { cookie: r.session });
  assert.equal(c.status, 200);
  const uid = h.db().users.find(u => u.tyc).id;

  // The pass ends at WordPress. The next sign-in sees it (the daily check is covered below).
  h.mock.person('ana').pass = false;
  const again = await roundTrip(h);
  assert.ok(again.session, 'a linked member still gets into their own data');
  const st2 = (await h.call('GET', '/api/tyc/status', undefined, { cookie: again.session })).body;
  assert.equal(st2.pass, false);
  assert.equal(st2.connection.paused, 'pass-ended');
  assert.equal(st2.connect, null);
  // Michael can no longer read her: the grant holds nothing while paused.
  const tr = (await h.call('GET', '/api/trainer', undefined, { cookie: mint('u_michael') })).body;
  assert.equal(tr.members[0].paused, 'pass-ended');
  const look = await h.call('GET', '/api/trainer/member?id=' + uid, undefined, { cookie: mint('u_michael') });
  assert.equal(look.status, 403, 'connected once, not now: not-shared, and no data');
  assert.equal(look.body.workouts, undefined);
  // Nothing was ended or deleted.
  const g = h.org().grants.find(x => x.id === c.body.id);
  assert.equal(g.status, 'active');
  assert.ok(h.org().memberships.some(m => m.userId === uid && !m.until));
  assert.ok(h.audit().some(e => e.ev === 'tyc.pass.paused'));
  assert.equal((await h.call('POST', '/api/tyc/connect', { scopes: st.connect.defaults, consent: st.connect.consent }, { cookie: again.session })).status, 403);

  // The pass comes back: the next sign-in brings the connection back as it was.
  h.mock.person('ana').pass = true;
  const back = await roundTrip(h);
  const st3 = (await h.call('GET', '/api/tyc/status', undefined, { cookie: back.session })).body;
  assert.equal(st3.connection.paused, null);
  assert.equal((await h.call('GET', '/api/trainer/member?id=' + uid, undefined, { cookie: mint('u_michael') })).status, 200);
});

/* Members already linked, their last pass check two days old, their passwords sealed the way the
   server keeps them. The sweep runs every 150 ms here instead of every hour. */
async function linkedSetup(t, { people = PEOPLE, env = {} } = {}) {
  const { createTycStore } = await import('../tyc/store.js');
  const old = Date.now() - 2 * 86400000;
  return setup(t, {
    people, env: { TYC_SWEEP_MS: '150', ...env },
    seed: ({ mock, dataDir, db, org }) => {
      const store = createTycStore({ dataDir, secret: SECRET });
      for (const [uid, login] of [['u_ana', 'ana'], ['u_cy', 'cy']]) {
        const p = mock.person(login);
        p.passwords = ['seed ' + login + ' pass word'];
        store.put(uid, { login, password: p.passwords[0] });
        db.users.push({ id: uid, name: p.name, created: new Date(old).toISOString(), tyc: { site: mock.site, id: p.id, linked: old, pass: true, checkedAt: old } });
        org.memberships.push({ gymId: 'g_tyc', userId: uid, since: old, until: null, source: 'tyc' });
        org.grants.push({ id: 'gr_' + login, memberId: uid, kind: 'trainer', granteeId: 'u_michael', gymId: 'g_tyc', status: 'active', source: 'tyc',
          scopes: { metrics: 'view', workouts: 'view', plans: 'suggest', bodyweight: 'view', measurements: 'off', photos: 'off', notes: 'off', nutrition: 'off' }, created: old, updated: old });
      }
    }
  });
}
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); }
  return fn();
};

test('the daily re-check: a lapse is found without a sign-in; a revoked password pauses too', async t => {
  const h = await linkedSetup(t);
  h.mock.person('ana').pass = false;
  h.mock.revoked.add('seed cy pass word');
  const ana = await until(() => { const u = h.db().users.find(x => x.id === 'u_ana'); return u.tyc.pass === false && u; });
  assert.equal(ana.tyc.pass, false);
  const cy = await until(() => { const u = h.db().users.find(x => x.id === 'u_cy'); return u.tyc.reconnect && u; });
  assert.equal(cy.tyc.pass, null);
  const tr = (await h.call('GET', '/api/trainer', undefined, { cookie: mint('u_michael') })).body;
  assert.deepEqual(tr.members.map(m => m.paused), ['pass-ended', 'pass-ended']);
  // Paused, not ended: the grants and memberships are all still there.
  assert.deepEqual(h.org().grants.map(g => g.status), ['active', 'active']);
  assert.equal(h.org().memberships.filter(m => !m.until).length, 2);
  const st = (await h.call('GET', '/api/tyc/status', undefined, { cookie: mint('u_cy') })).body;
  assert.equal(st.reconnect, true);
  assert.ok(h.audit().some(e => e.ev === 'tyc.pass.paused' && e.uid === 'u_ana'));
});

test('the daily re-check: theyoga.club down changes nothing', async t => {
  const h = await linkedSetup(t);
  h.mock.down = true;
  await until(() => h.mock.seen.filter(s => s.path === '/wp-json/tyc/v1/me/training-pass').length >= 4);
  assert.deepEqual(h.db().users.filter(u => u.tyc).map(u => u.tyc.pass), [true, true]);
  const tr = (await h.call('GET', '/api/trainer', undefined, { cookie: mint('u_michael') })).body;
  assert.deepEqual(tr.members.map(m => m.paused), [null, null]);
});

test('messages: the thread and a new message go to WordPress as the member, with limits', async t => {
  const h = await linkedSetup(t, { env: { TYC_SWEEP_MS: '3600000' } });
  const ana = mint('u_ana');
  h.mock.threads.set(101, [{ id: 1, channel: 'app', direction: 'out', body: 'Welcome to Mysore, Ana', created_at: '2026-12-08 09:00:00' }]);
  const g = await h.call('GET', '/api/tyc/conversation', undefined, { cookie: ana });
  assert.equal(g.status, 200);
  assert.deepEqual(g.body.messages.map(m => [m.direction, m.body]), [['out', 'Welcome to Mysore, Ana']]);
  assert.equal(g.body.max, 2000);
  const p = await h.call('POST', '/api/tyc/conversation', { message: '  See you Thursday  ' }, { cookie: ana });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.messages.map(m => [m.direction, m.body]), [['out', 'Welcome to Mysore, Ana'], ['in', 'See you Thursday']]);
  const sent = h.mock.seen.filter(s => s.path === '/wp-json/yogaclub/v1/app/conversation');
  assert.ok(sent.every(s => s.auth === 'Basic ' + Buffer.from('ana:seed ana pass word').toString('base64')), 'as the member');
  assert.equal((await h.call('POST', '/api/tyc/conversation', { message: 'x'.repeat(2001) }, { cookie: ana })).body.code, 'too-long');
  assert.equal((await h.call('POST', '/api/tyc/conversation', { message: '   ' }, { cookie: ana })).body.code, 'empty');
  // 20 an hour, like WordPress: the 21st is refused here.
  for (let i = 0; i < 19; i++) assert.equal((await h.call('POST', '/api/tyc/conversation', { message: 'm' + i }, { cookie: ana })).status, 200);
  const over = await h.call('POST', '/api/tyc/conversation', { message: 'one more' }, { cookie: ana });
  assert.equal(over.status, 429);
  // Not linked: nothing. Signed out: 401.
  assert.equal((await h.call('GET', '/api/tyc/conversation', undefined, { cookie: mint('u_michael') })).status, 404);
  assert.equal((await h.call('GET', '/api/tyc/conversation')).status, 401);
  // WordPress refuses the kept password: a reconnect, never our own 401.
  h.mock.revoked.add('seed cy pass word');
  const cy = await h.call('GET', '/api/tyc/conversation', undefined, { cookie: mint('u_cy') });
  assert.equal(cy.status, 409);
  assert.equal(cy.body.code, 'tyc-reconnect');
});

test('messages are off unless TYC_MESSAGES is on', async t => {
  const h = await linkedSetup(t, { env: { TYC_MESSAGES: '', TYC_SWEEP_MS: '3600000' } });
  assert.equal((await h.call('GET', '/api/tyc/conversation', undefined, { cookie: mint('u_ana') })).status, 404);
  assert.equal((await h.call('GET', '/api/tyc/status', undefined, { cookie: mint('u_ana') })).body.messages, false);
  assert.deepEqual((await (await h.get('/api/config')).json()).tyc, { label: 'The Yoga Club' });
});

test('Disconnect theyoga.club: revoked at WordPress, deleted here, the connection pauses, signing in again works', async t => {
  const h = await linkedSetup(t, { env: { TYC_SWEEP_MS: '3600000' } });
  const ana = mint('u_ana');
  const d = await h.call('POST', '/api/tyc/disconnect', {}, { cookie: ana });
  assert.equal(d.status, 200);
  assert.equal(d.body.revoked, true);
  assert.match(d.body.revokeUrl, /profile\.php#application-passwords-section$/);
  assert.ok(h.mock.revoked.has('seed ana pass word'));
  assert.ok(!fs.existsSync(path.join(h.dataDir, 'tyc', 'u_ana.json')));
  const st = (await h.call('GET', '/api/tyc/status', undefined, { cookie: ana })).body;
  assert.equal(st.reconnect, true);
  assert.equal(st.messages, false);
  assert.equal(st.connection.paused, 'pass-ended');
  assert.equal(h.org().grants.find(g => g.memberId === 'u_ana').status, 'active', 'paused, not ended');
  h.mock.as = 'ana';
  const r = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: r.session })).json()).user.id, 'u_ana');
  assert.equal((await h.call('GET', '/api/tyc/status', undefined, { cookie: r.session })).body.connection.paused, null);
});

test('the phone app: a one-time code on mjhtraining://auth, redeemed with the verifier for a bearer', async t => {
  const h = await setup(t);
  const verifier = crypto.randomBytes(48).toString('base64url');
  const q = `?mode=app&return=${encodeURIComponent('mjhtraining://auth')}&challenge=${s256(verifier)}&astate=${'a'.repeat(20)}`;
  assert.equal((await h.get('/api/tyc/start?mode=app&return=evil://x&challenge=' + s256(verifier) + '&astate=' + 'a'.repeat(20))).status, 400);
  const app = { Origin: 'capacitor://localhost', 'Sec-Fetch-Site': 'cross-site' };
  const r = await roundTrip(h, { query: q });
  const back = new URL(r.location);
  assert.equal(back.protocol, 'mjhtraining:');
  assert.ok(r.location.startsWith('mjhtraining://auth?'));
  assert.equal(back.searchParams.get('astate'), 'a'.repeat(20));
  assert.equal(back.searchParams.get('password'), null, 'never the WordPress password on the custom scheme');
  assert.equal(r.session, null, 'no cookie for the app');
  const code = back.searchParams.get('code');
  assert.equal((await h.call('POST', '/api/tyc/app/redeem', { code, verifier: 'x'.repeat(43) }, { headers: app })).status, 400);
  // That wrong verifier used the code up.
  assert.equal((await h.call('POST', '/api/tyc/app/redeem', { code, verifier }, { headers: app })).status, 400);
  const r2 = await roundTrip(h, { query: q, ip: '198.51.100.3' });
  const code2 = new URL(r2.location).searchParams.get('code');
  const ok = await h.call('POST', '/api/tyc/app/redeem', { code: code2, verifier }, { headers: app });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  const me = await (await h.get('/api/me', { headers: { Authorization: 'Bearer ' + ok.body.token } })).json();
  assert.equal(me.user.name, 'Ana Silva');
});

test('an e-mail that is already here: refused as link-needed, never a second profile', async t => {
  const h = await setup(t, { users: [MICHAEL, { id: 'u_ana_local', name: 'Ana', email: 'ana@example.com' }], env: { TYC_EMAIL_LINKING: '1' } });
  const r = await roundTrip(h);
  assert.equal(landed(r).searchParams.get('tyc-error'), 'link-needed', 'openGym e-mails are not verified, so not even TYC_EMAIL_LINKING links them');
  assert.equal(h.db().users.length, 2);
});

test('an e-mail an identity provider verified is linked with TYC_EMAIL_LINKING on', async t => {
  const h = await setup(t, { users: [MICHAEL, { id: 'u_ana_sso', name: 'Ana', oidc: { iss: 'https://id.example', sub: 's1', email: 'ana@example.com' } }], env: { TYC_EMAIL_LINKING: '1' } });
  const r = await roundTrip(h);
  assert.equal((await (await h.get('/api/me', { cookie: r.session })).json()).user.id, 'u_ana_sso');
  assert.equal(h.db().users.length, 2);
});

test('the app password never reaches a log, the audit log, or any file in plain text', async t => {
  const h = await setup(t, { env: { TYC_SWEEP_MS: '100' } });
  const r = await roundTrip(h);
  const st = (await h.call('GET', '/api/tyc/status', undefined, { cookie: r.session })).body;
  await h.call('POST', '/api/tyc/connect', { scopes: st.connect.defaults, consent: st.connect.consent }, { cookie: r.session });
  await h.call('POST', '/api/tyc/conversation', { message: 'hello' }, { cookie: r.session });
  // A failing WordPress and a sign-in while it is down, for their error paths.
  h.mock.down = true;
  await h.call('GET', '/api/tyc/conversation', undefined, { cookie: r.session });
  await roundTrip(h, { ip: '198.51.100.5' });
  h.mock.down = false;
  await new Promise(res => setTimeout(res, 300));
  assert.ok(h.mock.issued.length >= 2);
  const files = [];
  const walk = dir => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } };
  walk(h.dataDir);
  const uid = h.db().users.find(u => u.tyc).id;
  assert.ok(files.some(f => f.endsWith(path.join('tyc', uid + '.json'))), 'the sealed file exists');
  for (const pw of h.mock.issued) {
    assert.ok(pw.includes(' '), 'a password with spaces, as WordPress makes them');
    const forms = [pw, encodeURIComponent(pw), pw.replace(/ /g, '+'), pw.replace(/ /g, ''), Buffer.from('ana:' + pw).toString('base64')];
    for (const f of files) {
      const text = fs.readFileSync(f, 'latin1');
      for (const v of forms) assert.ok(!text.includes(v), `${path.relative(h.dataDir, f)} holds the password`);
    }
    for (const v of forms) assert.ok(!h.log.includes(v), 'the server output holds the password');
  }
  const sealed = JSON.parse(fs.readFileSync(path.join(h.dataDir, 'tyc', uid + '.json'), 'utf8'));
  assert.match(sealed.password, /^v1\./);
  assert.ok(h.audit().some(e => e.ev === 'auth.tyc.ok'));
});

test('off by default: no routes, nothing in /api/config, sign-up rules as upstream', async t => {
  const h = await setup(t, { tyc: false, env: { INVITE_ONLY: '1' } });
  for (const [m, p] of [['GET', '/api/tyc/start'], ['GET', '/api/tyc/callback?state=x&user_login=a&password=b'], ['GET', '/api/tyc/status'],
    ['POST', '/api/tyc/connect'], ['POST', '/api/tyc/app/redeem'], ['GET', '/api/tyc/conversation'], ['POST', '/api/tyc/disconnect']]) {
    const r = await h.call(m, p, m === 'POST' ? {} : undefined, { cookie: mint('u_michael') });
    assert.equal(r.status, 404, `${m} ${p}`);
    assert.deepEqual(r.body, { error: 'not found' });
  }
  const cfg = await (await h.get('/api/config')).json();
  assert.equal('tyc' in cfg, false);
  const cfg2 = await (await h.get('/api/config', { cookie: mint('u_michael') })).json();
  assert.equal('tyc' in cfg2, false);
  // INVITE_ONLY without a code is refused, as upstream.
  assert.equal((await h.call('POST', '/api/register/options', { name: 'Someone' })).status, 403);
  assert.ok(!h.log.includes('TYC sign-in is off'), 'no warning when it was never asked for');
  assert.equal(h.mock.seen.length, 0, 'theyoga.club was never called');
});

test('asked for but not fully set up: off, with a warning that says why', async t => {
  const h = await setup(t, { tyc: false, env: { TYC_SIGNIN: 'on', TYC_SITE: 'http://theyoga.club', TYC_APP_ID: 'nope' } });
  assert.equal((await h.get('/api/tyc/start')).status, 404);
  assert.match(h.log, /TYC sign-in is off: TYC_SITE must be https/);
  assert.match(h.log, /TYC_APP_ID must be a UUID/);
});
