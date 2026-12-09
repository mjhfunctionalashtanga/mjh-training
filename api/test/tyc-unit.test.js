/* The pure parts of the TYC sign-in (docs/dev/tyc-signin.md): who a sign-in is (accounts.js),
   what the settings make of the environment (config.js), how a WordPress thread is read and what
   a WordPress error carries (wp.js), and the sealed password store (store.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, nameFor, tycHeld } from '../tyc/accounts.js';
import { tycConfig } from '../tyc/config.js';
import { createWp, threadRows, WpError } from '../tyc/wp.js';
import { createTycStore } from '../tyc/store.js';

const SITE = 'https://theyoga.club';
const WP = { id: 7, name: 'Ana Silva', email: 'Ana@Example.com' };
const norm = e => e.toLowerCase();
const db = users => ({ users });

test('decide: linked, created, refused', () => {
  const linked = { id: 'u1', tyc: { site: SITE, id: 7 } };
  assert.deepEqual(decide(db([linked]), WP, false, { site: SITE }), { kind: 'existing', user: linked }, 'a linked member gets in without the pass');
  assert.equal(decide(db([{ ...linked, disabled: true }]), WP, true, { site: SITE }).code, 'disabled');
  assert.equal(decide(db([{ id: 'u1', tyc: { site: 'https://other.site', id: 7 } }]), WP, true, { site: SITE, normalizeEmail: norm }).kind, 'create', 'another site is another identity');
  assert.deepEqual(decide(db([]), WP, false, { site: SITE }), { kind: 'refuse', code: 'no-pass' });
  assert.deepEqual(decide(db([]), WP, true, { site: SITE }), { kind: 'create' });
});

test('decide: an e-mail match never makes a second profile, and links only a verified address', () => {
  const local = { id: 'u2', email: 'ana@example.com' };
  assert.equal(decide(db([local]), WP, true, { site: SITE, normalizeEmail: norm, linkByEmail: true }).code, 'link-needed');
  assert.equal(decide(db([local]), WP, false, { site: SITE, normalizeEmail: norm, linkByEmail: true }).code, 'no-pass', 'no pass: nothing learned about who is here');
  const sso = { id: 'u3', oidc: { iss: 'x', sub: 'y', email: 'ana@example.com' } };
  assert.equal(decide(db([sso]), WP, true, { site: SITE, normalizeEmail: norm }).code, 'link-needed', 'linking is off by default');
  assert.deepEqual(decide(db([sso]), WP, true, { site: SITE, normalizeEmail: norm, linkByEmail: true }), { kind: 'link', user: sso });
  assert.equal(decide(db([{ ...sso, disabled: true }]), WP, true, { site: SITE, normalizeEmail: norm, linkByEmail: true }).code, 'link-needed');
});

test('nameFor and tycHeld', () => {
  assert.equal(nameFor(WP, () => false), 'Ana Silva');
  assert.equal(nameFor(WP, n => n === 'Ana Silva'), 'Ana Silva 2');
  assert.equal(nameFor({ name: '', email: 'bo@x.y' }, () => false), 'bo');
  assert.equal(tycHeld({ source: 'tyc' }, { tyc: { pass: true } }), null);
  assert.equal(tycHeld({ source: 'tyc' }, { tyc: { pass: false } }), 'pass-ended');
  assert.equal(tycHeld({ source: 'tyc' }, { tyc: { pass: null } }), 'pass-ended');
  assert.equal(tycHeld({}, { tyc: { pass: false } }), null, 'grants made any other way are not touched');
});

test('config: off unless asked, and only when complete', () => {
  assert.deepEqual(tycConfig({}, { origin: 'https://gym.x', trainers: true }), { enabled: false, problems: [] });
  const full = { TYC_SIGNIN: 'on', TYC_SITE: 'https://theyoga.club/', TYC_APP_ID: '6f1c2b0e-8d4a-4c7e-9b1f-2a3d4e5f6a7b', TYC_GYM_ID: 'g_1', TYC_TRAINER_UID: 'u_m' };
  const c = tycConfig(full, { origin: 'https://gym.x/', trainers: true });
  assert.equal(c.enabled, true);
  assert.equal(c.site, 'https://theyoga.club');
  assert.equal(c.callback, 'https://gym.x/api/tyc/callback');
  assert.equal(c.messages, false);
  assert.equal(c.linkByEmail, false);
  assert.equal(c.recheckMs, 86400000);
  assert.equal(tycConfig(full, { origin: 'https://gym.x', trainers: false }).enabled, false, 'needs TRAINERS');
  assert.ok(tycConfig({ ...full, TYC_SITE: 'http://theyoga.club' }, { origin: 'x', trainers: true }).problems.includes('TYC_SITE must be https'));
  assert.equal(tycConfig({ ...full, TYC_SITE: 'http://127.0.0.1:9' }, { origin: 'x', trainers: true }).enabled, true, 'a local test server');
});

test('threadRows reads the likely shapes and drops junk', () => {
  const rows = threadRows({ messages: [
    { id: 1, direction: 'out', body: 'Hi', created_at: '2026-12-08 09:00:00' },
    { id: 2, direction: 'in', message: 'Hello', created_at: '2026-12-08T09:05:00Z' },
    { id: 3, direction: 'in' },
    null
  ] });
  assert.deepEqual(rows.map(r => [r.id, r.direction, r.body]), [['1', 'out', 'Hi'], ['2', 'in', 'Hello']]);
  assert.equal(rows[0].at, Date.parse('2026-12-08T09:00:00Z'));
  assert.deepEqual(threadRows([{ id: 9, text: 'x', direction: 'weird' }]).map(r => r.direction), ['in']);
  assert.deepEqual(threadRows({}), []);
});

test('WpError never carries the credentials', async () => {
  const seen = [];
  const wp = createWp({ site: SITE, fetch: async (url, init) => { seen.push({ url, init }); throw new Error('boom ' + init.headers.Authorization); } });
  await assert.rejects(wp.session('ana', 'abcd efgh'), e => e instanceof WpError && e.code === 'down' && !String(e.message + e.stack).includes('abcd'));
  assert.equal(seen[0].url, SITE + '/wp-json/yogaclub/v1/app/session');
  assert.equal(seen[0].init.redirect, 'error');
  const wp401 = createWp({ site: SITE, fetch: async () => new Response(JSON.stringify({ code: 'rest_not_logged_in' }), { status: 401 }) });
  await assert.rejects(wp401.trainingPass('ana', 'pw'), e => e.code === 'auth');
});

test('store: sealed at rest, bound to the profile, removable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tyc-store-'));
  try {
    const s = createTycStore({ dataDir: dir, secret: 's'.repeat(64) });
    s.put('u1', { login: 'ana', password: 'abcd efgh ijkl' });
    const raw = fs.readFileSync(path.join(dir, 'tyc', 'u1.json'), 'utf8');
    assert.ok(!raw.includes('abcd') && !raw.includes('ana"'));
    assert.equal((fs.statSync(path.join(dir, 'tyc', 'u1.json')).mode & 0o777), 0o600);
    assert.deepEqual(s.get('u1'), { login: 'ana', password: 'abcd efgh ijkl' });
    // Copied into another profile's file, it does not open.
    fs.copyFileSync(path.join(dir, 'tyc', 'u1.json'), path.join(dir, 'tyc', 'u2.json'));
    assert.equal(s.get('u2'), null);
    // Another server secret: it does not open either.
    assert.equal(createTycStore({ dataDir: dir, secret: 't'.repeat(64) }).get('u1'), null);
    assert.equal(s.remove('u1'), true);
    assert.equal(s.get('u1'), null);
    assert.equal(s.get('../secret'), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
