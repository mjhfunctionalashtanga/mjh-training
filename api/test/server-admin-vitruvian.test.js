/* No more "May use the Vitruvian" (MJH Training fork, docs/dev/vitruvian.md; owner, 2026-12-12: "I
   don't even want the mark box"): the admin route is gone, /api/me and the admin detail never carry
   the flag, and a `vitruvian: true` left in db.json from before is harmless: kept, ignored, no more
   power than anyone else (anyone signed in hosts a live session now). */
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
  // switched on by an admin before the switch went away
  { id: 'u_ana', name: 'Ana', vitruvian: true },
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

test('the switch is gone: no route, no flag in /api/me or the admin detail; an old value stays in db.json, ignored', async t => {
  const { call, db, audit } = await start(t);
  for (const who of ['u_admin', 'u_ana', 'u_bo']) {
    const r = await call(who, 'POST', '/api/admin/user/vitruvian', { id: 'u_bo', vitruvian: true });
    assert.equal(r.status, 404, who);
  }
  assert.equal(db().users.find(u => u.id === 'u_bo').vitruvian, undefined);
  for (const who of ['u_ana', 'u_bo', 'u_admin']) {
    const me = await call(who, 'GET', '/api/me');
    assert.equal(me.status, 200);
    assert.equal('vitruvian' in me.body.user, false, who);
  }
  const detail = await call('u_admin', 'GET', '/api/admin/user?id=u_ana');
  assert.equal(detail.status, 200);
  assert.equal('vitruvian' in detail.body.user, false);
  // not migrated, not deleted: the old value sits there, read by nothing
  assert.equal(db().users.find(u => u.id === 'u_ana').vitruvian, true);
  // nothing was switched, so nothing was audited (the log may not even exist)
  let evs = []; try { evs = audit() } catch { /* no audit.log: nothing written */ }
  assert.equal(evs.filter(e => /^admin\.vitruvian\./.test(e.ev)).length, 0);
});

test('an old flag gives nothing extra: both host, neither reaches the admin pages', async t => {
  const { call } = await start(t);
  for (const who of ['u_ana', 'u_bo']) {
    assert.equal((await call(who, 'POST', '/api/together/sessions', {})).status, 200, who);
    assert.equal((await call(who, 'GET', '/api/admin/user?id=u_bo')).status, 403, who);
  }
});
