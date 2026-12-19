/* COACH_AI_SCOPE (coach/scope.js): who may use the Coach that runs on this server. The default
   leaves every instance as it was; `clients` keeps it to the admins and the people connected to an
   admin as that coach's client. Unit cases first, then the server: /api/config, a Coach route and
   the admin card's answer, with real org.json grants. Names are placeholders (Sam, Alex, Robin). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { coachScopeOf, createCoachAccess } from '../coach/scope.js';

const COACH = { id: 'u_coach', name: 'Robin', admin: true };
const users = {
  u_coach: COACH,
  u_client: { id: 'u_client', name: 'Sam' },
  u_pending: { id: 'u_pending', name: 'Alex' },
  u_paused: { id: 'u_paused', name: 'Alex P' },
  u_other: { id: 'u_other', name: 'Alex T' },
  u_trainer: { id: 'u_trainer', name: 'Robin T' },
  u_stranger: { id: 'u_stranger', name: 'Sam S' },
  u_gone: { id: 'u_gone', name: 'Sam G', disabled: true }
};
const grant = (id, memberId, granteeId, status = 'active', extra = {}) =>
  ({ id, memberId, kind: 'trainer', granteeId, gymId: null, scopes: { workouts: 'view' }, status, created: 1, updated: 1, ...extra });
const GRANTS = [
  grant('g1', 'u_client', 'u_coach'),
  grant('g2', 'u_pending', 'u_coach', 'pending'),
  grant('g3', 'u_paused', 'u_coach', 'active', { held: true }),
  grant('g4', 'u_other', 'u_trainer'),                // a client of a trainer who is not an admin
  grant('g5', 'u_gone', 'u_coach'),
  { ...grant('g6', 'u_stranger', 'u_coach', 'ended') }
];
const access = (scope, over = {}) => createCoachAccess({
  scope, isAdmin: u => !!u?.admin, userById: id => users[id] || null,
  grants: () => GRANTS, pausedWhy: g => (g.held ? 'pass-ended' : null), ...over
});

test('coachScopeOf: clients only when asked, anything else is the default', () => {
  assert.equal(coachScopeOf({}), 'all');
  assert.equal(coachScopeOf({ COACH_AI_SCOPE: 'clients' }), 'clients');
  assert.equal(coachScopeOf({ COACH_AI_SCOPE: ' Clients ' }), 'clients');
  assert.equal(coachScopeOf({ COACH_AI_SCOPE: 'admins' }), 'all', 'a typo never locks people out');
});

test('scope all (default): every signed-in profile, as before', () => {
  const may = access('all');
  for (const id of ['u_coach', 'u_client', 'u_pending', 'u_other', 'u_stranger']) assert.equal(may(users[id]), true, id);
  assert.equal(may(null), false);
});

test('scope clients: the admins and the admin’s active, unpaused clients only', () => {
  const may = access('clients');
  assert.equal(may(users.u_coach), true, 'an admin');
  assert.equal(may(users.u_client), true, 'an active client of an admin');
  assert.equal(may(users.u_pending), false, 'a request the coach has not accepted');
  assert.equal(may(users.u_paused), false, 'a paused connection (Training Pass ended)');
  assert.equal(may(users.u_other), false, 'a client of a trainer who is not an admin');
  assert.equal(may(users.u_stranger), false, 'an ended connection, or none');
  assert.equal(may(users.u_gone), false, 'a disabled profile');
  assert.equal(may(users.u_trainer), false, 'a trainer who is not an admin');
});

test('scope clients with the trainer feature off: admins only', () => {
  const may = access('clients', { trainersOn: () => false });
  assert.equal(may(users.u_coach), true);
  assert.equal(may(users.u_client), false);
});

/* ---------------------------- the server ---------------------------- */

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-coach-scope-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const created = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: ['u_coach', 'u_client', 'u_pending', 'u_stranger'].map(id => ({ id, name: users[id].name, created })),
    creds: [], subs: [], invites: []
  }));
  fs.writeFileSync(path.join(dataDir, 'coach.json'), JSON.stringify({ enabled: true, provider: 'fixture' }));
  // The coach is a free trainer, so their private connections are live (trainers/routes.js pausedWhy).
  fs.writeFileSync(path.join(dataDir, 'org.json'), JSON.stringify({
    v: 1, gyms: [], staff: [], trainers: [{ userId: 'u_coach', since: 1, until: null }], memberships: [],
    grants: [grant('g1', 'u_client', 'u_coach'), grant('g2', 'u_pending', 'u_coach', 'pending')], consents: [], codes: []
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ADMIN_UIDS: 'u_coach', TRAINERS: 'on', COACH_DISABLED: '', MEDIA_UPLOADS: '0', COACH_AI_SCOPE: '', ...env }
  });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const port = await boundPort(child, () => log);
  const as = uid => ({ Authorization: `Bearer ${mint(uid)}` });
  return {
    config: uid => fetch(`http://127.0.0.1:${port}/api/config`, { headers: as(uid) }).then(r => r.json()),
    status: uid => fetch(`http://127.0.0.1:${port}/api/coach/status`, { headers: as(uid) }).then(async r => ({ status: r.status, body: await r.json() })),
    admin: uid => fetch(`http://127.0.0.1:${port}/api/admin/coach`, { headers: as(uid) }).then(r => r.json())
  };
}

test('server, COACH_AI_SCOPE=clients: the coach and their client get the Coach, others are told why', async t => {
  const h = await startServer(t, { COACH_AI_SCOPE: 'clients' });
  for (const uid of ['u_coach', 'u_client']) {
    const cfg = await h.config(uid);
    assert.equal(cfg.coach?.enabled, true, uid);
    assert.equal('coach_clients_only' in cfg, false, uid);
    assert.equal((await h.status(uid)).status, 200, uid);
  }
  for (const uid of ['u_pending', 'u_stranger']) {
    const cfg = await h.config(uid);
    assert.equal(cfg.coach, null, uid);
    assert.equal(cfg.coach_clients_only, true, uid);
    const r = await h.status(uid);
    assert.equal(r.status, 403, uid);
    assert.equal(r.body.code, 'clients-only', uid);
  }
  assert.equal((await h.admin('u_coach')).scope, 'clients');
});

test('server, default scope: everyone signed in gets the Coach, as before', async t => {
  const h = await startServer(t);
  const cfg = await h.config('u_stranger');
  assert.equal(cfg.coach?.enabled, true);
  assert.equal('coach_clients_only' in cfg, false);
  assert.equal((await h.status('u_stranger')).status, 200);
  assert.equal((await h.admin('u_coach')).scope, 'all');
});
