/* "May use the Vitruvian" (MJH Training fork, docs/dev/vitruvian.md) against the real server.js:
   only an admin sets it, /api/me says `vitruvian: true` only while it is on, the admin detail
   shows it, and every change is audited. */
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
  { id: 'u_ana', name: 'Ana' },
  { id: 'u_bo', name: 'Bo' },
];

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-vit-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: 'on' }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${mint(who)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.audit = () => fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  return h;
}

test('an admin switches "May use the Vitruvian"; /api/me and the detail follow it; audited', async t => {
  const { call, audit, db } = await start(t);
  // Off by default: /api/me does not say it at all.
  let me = await call('u_ana', 'GET', '/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.vitruvian, undefined);
  assert.equal((await call('u_admin', 'GET', '/api/admin/user?id=u_ana')).body.user.vitruvian, false);

  const on = await call('u_admin', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { ok: true, id: 'u_ana', vitruvian: true });
  me = await call('u_ana', 'GET', '/api/me');
  assert.equal(me.body.user.vitruvian, true);
  assert.equal(me.body.user.admin, false);
  assert.equal((await call('u_admin', 'GET', '/api/admin/user?id=u_ana')).body.user.vitruvian, true);
  assert.equal(db().users.find(u => u.id === 'u_ana').vitruvian, true);
  // Someone else is untouched.
  assert.equal((await call('u_bo', 'GET', '/api/me')).body.user.vitruvian, undefined);

  const off = await call('u_admin', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: false });
  assert.deepEqual(off.body, { ok: true, id: 'u_ana', vitruvian: false });
  assert.equal((await call('u_ana', 'GET', '/api/me')).body.user.vitruvian, undefined);
  assert.equal('vitruvian' in db().users.find(u => u.id === 'u_ana'), false);

  const evs = audit().filter(e => /^admin\.vitruvian\./.test(e.ev));
  assert.deepEqual(evs.map(e => e.ev), ['admin.vitruvian.grant', 'admin.vitruvian.revoke']);
  assert.ok(evs.every(e => e.tgt === 'u_ana' && e.uid === 'u_admin'), JSON.stringify(evs));
});

test('only an admin may switch it, never the person themself; bad input is refused', async t => {
  const { call } = await start(t);
  assert.equal((await call('u_ana', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: true })).status, 403);
  assert.equal((await call('u_bo', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: true })).status, 403);
  assert.equal((await call(null, 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: true })).status, 401);
  assert.equal((await call('u_ana', 'GET', '/api/me')).body.user.vitruvian, undefined);
  assert.equal((await call('u_admin', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana', vitruvian: 'yes' })).status, 400);
  assert.equal((await call('u_admin', 'POST', '/api/admin/user/vitruvian', { id: 'u_ana' })).status, 400);
  assert.equal((await call('u_admin', 'POST', '/api/admin/user/vitruvian', { id: 'u_nobody', vitruvian: true })).status, 404);
});
