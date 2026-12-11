/* Together sessions (MJH Training fork, docs/dev/partner-session.md) against the real server.js:
   who hosts and joins, who reads, who may post for whom, the turn, the long poll, results kept once,
   the leaderboard, the end, and a restart that keeps the session. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { setPoints, leaderboard } from '../together-score.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 30 * 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Michael Hall', admin: true, owner: true },
  { id: 'u_host', name: 'Hana Host', vitruvian: true },
  { id: 'u_lea', name: 'Lea Maria Schmidt', vitruvian: true },
  { id: 'u_tim', name: 'Tim' },
  { id: 'u_plain', name: 'Pia' },
  ...['a', 'b', 'c', 'd'].map(x => ({ id: 'u_f' + x, name: 'Friend ' + x })),
];

async function boot(t, dataDir) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: 'on' }
  });
  const h = { log: '', child };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => child.kill('SIGKILL'));
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${mint(who)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return h;
}
async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-together-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const h = await boot(t, dataDir);
  h.dataDir = dataDir;
  h.audit = () => fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return h;
}
const S = id => `/api/together/sessions/${id}`;

test('who hosts and joins; nobody else reads it; answers carry first names and opaque keys only', async t => {
  const { call, audit } = await start(t);
  assert.equal((await call(null, 'POST', '/api/together/sessions', {})).status, 401);
  assert.equal((await call('u_plain', 'POST', '/api/together/sessions', {})).status, 403);
  const made = await call('u_admin', 'POST', '/api/together/sessions', {});
  assert.equal(made.status, 200);
  const { id, code, url } = made.body;
  assert.match(id, /^ts_[A-Za-z0-9_-]{16}$/);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(url, `http://localhost:8080/#/together/${code}`);
  assert.equal(made.body.role, 'host');

  // Not joined: the same 404 as no session.
  assert.equal((await call('u_tim', 'GET', S(id))).status, 404);
  assert.equal((await call('u_tim', 'GET', S('ts_AAAAAAAAAAAAAAAA'))).status, 404);
  // A wrong code joins nothing; a preview joins nothing.
  assert.equal((await call('u_lea', 'POST', '/api/together/join', { code: 'ZZZZZZ' })).status, 404);
  const peek = await call('u_lea', 'POST', '/api/together/join', { code: code.toLowerCase() });
  assert.equal(peek.status, 200);
  assert.deepEqual([peek.body.joined, peek.body.host, peek.body.id], [false, 'Michael', undefined]);
  assert.equal((await call('u_lea', 'GET', S(id))).status, 404);
  // Joined: a key, never the account id.
  const j = await call('u_lea', 'POST', '/api/together/join', { code, confirm: true });
  assert.equal(j.status, 200);
  assert.equal(j.body.id, id);
  assert.match(j.body.you, /^r\d+$/);
  const snap = await call('u_lea', 'GET', S(id));
  assert.equal(snap.status, 200);
  assert.equal(snap.body.role, 'remote');
  assert.equal(snap.body.you, j.body.you);
  assert.equal(snap.body.code, undefined, 'only the host gets the code');
  assert.deepEqual(snap.body.people, [{ key: j.body.you, name: 'Lea', where: 'remote' }]);
  assert.equal(snap.body.turn, j.body.you, 'the first person in the order has the turn');
  assert.doesNotMatch(JSON.stringify(snap.body), /u_lea|u_admin|Schmidt/);
  // The host's other device (the house iPad): self, with the id.
  const self = await call('u_admin', 'POST', '/api/together/join', { code, confirm: true });
  assert.deepEqual([self.body.self, self.body.id], [true, id]);
  // At most 4 from home.
  for (const f of ['u_fa', 'u_fb', 'u_fc']) assert.equal((await call(f, 'POST', '/api/together/join', { code, confirm: true })).status, 200);
  const full = await call('u_fd', 'POST', '/api/together/join', { code, confirm: true });
  assert.deepEqual([full.status, full.body.code], [409, 'full']);
  const kinds = audit().map(e => e.ev).filter(e => e?.startsWith('together.'));
  assert.ok(kinds.includes('together.create') && kinds.includes('together.join'));
  assert.ok(!JSON.stringify(audit()).includes(code), 'the code is never audited');
});

test('who may post for whom: the host for the studio, a remote person for themselves only', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = (await call('u_lea', 'POST', '/api/together/join', { code, confirm: true })).body.you;
  const tim = (await call('u_tim', 'POST', '/api/together/join', { code, confirm: true })).body.you;
  // Only the host sets the studio people.
  assert.equal((await call('u_lea', 'POST', S(id) + '/people', { studio: [] })).status, 403);
  const p = await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'u_host', name: 'Hana Host', status: 'on' }, { ref: 'guest:1', name: 'Guest 1', status: 'stations', station: 'Rower', stationIndex: 1 }] });
  assert.equal(p.status, 200);
  const [hana, guest] = p.body.people.filter(x => x.where === 'studio')
  assert.deepEqual([hana.name, hana.ref, guest.name, guest.ref], ['Hana', 'u_host', 'Guest 1', 'guest:1']);
  assert.deepEqual([guest.status, guest.station, guest.stationIndex], ['stations', 'Rower', 1]);
  // Studio people go in before the remote ones.
  assert.deepEqual(p.body.order, [hana.key, guest.key, lea, tim]);
  // The remote view has no refs.
  assert.doesNotMatch(JSON.stringify((await call('u_lea', 'GET', S(id))).body), /u_host|guest:1/);

  const res = (rid, extra = {}) => ({ result: { id: rid, reps: 10, loadKg: 20, mode: 'oldSchool', at: Date.now(), ...extra } });
  // A remote person cannot post for a studio person or another remote one; the key they send is ignored.
  assert.equal((await call('u_lea', 'POST', S(id) + '/results', { key: hana.key, ...res('set_lea_1') })).status, 200);
  const after = (await call('u_host', 'GET', S(id))).body;
  assert.equal(after.board.find(r => r.key === lea).sets, 1, 'filed as Lea');
  assert.equal(after.board.find(r => r.key === hana.key).sets, 0);
  // The host cannot post for a remote person.
  const no = await call('u_host', 'POST', S(id) + '/results', { key: tim, ...res('set_tim_1') });
  assert.deepEqual([no.status, no.body.code], [403, 'not-yours']);
  assert.equal((await call('u_host', 'POST', S(id) + '/live', { key: lea, live: { phase: 'working', reps: 3 } })).status, 403);
  // Garbage is refused, not stored.
  assert.equal((await call('u_host', 'POST', S(id) + '/results', { key: hana.key, result: { id: '!', reps: 'ten' } })).status, 400);
  // A stranger reads and posts nothing.
  assert.equal((await call('u_plain', 'POST', S(id) + '/results', res('x_1234'))).status, 404);
});

test('the turn: the order, the host moves it, a result from whoever has it moves it on', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = (await call('u_lea', 'POST', '/api/together/join', { code, confirm: true })).body.you;
  const p = (await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'me', name: 'Hana' }] })).body;
  const hana = p.people.find(x => x.ref === 'me').key;
  assert.deepEqual(p.order, [hana, lea]);
  assert.equal(p.turn, lea, 'the turn stays where it was');
  assert.equal((await call('u_lea', 'POST', S(id) + '/turn', { key: lea })).status, 403, 'only the host moves the turn');
  assert.equal((await call('u_host', 'POST', S(id) + '/turn', { key: hana })).body.turn, hana);
  assert.equal((await call('u_host', 'POST', S(id) + '/turn', { key: 'nobody' })).status, 400);
  // Hana's set ends: Lea's turn.
  await call('u_host', 'POST', S(id) + '/results', { key: hana, result: { id: 'h_0001', reps: 8, loadKg: 30, mode: 'oldSchool' } });
  assert.equal((await call('u_lea', 'GET', S(id))).body.turn, lea);
  // A result from someone without the turn does not move it.
  await call('u_host', 'POST', S(id) + '/results', { key: hana, result: { id: 'h_0002', reps: 8, loadKg: 30, mode: 'oldSchool' } });
  assert.equal((await call('u_lea', 'GET', S(id))).body.turn, lea);
  assert.equal((await call('u_host', 'POST', S(id) + '/turn', { next: true })).body.turn, hana);
  // Reordered: every key once, or refused.
  assert.equal((await call('u_host', 'POST', S(id) + '/people', { order: [lea] })).status, 400);
  assert.deepEqual((await call('u_host', 'POST', S(id) + '/people', { order: [lea, hana] })).body.order, [lea, hana]);
  // Lea leaves: out of the order, her sets would stay on the board.
  assert.equal((await call('u_lea', 'POST', S(id) + '/leave', {})).status, 200);
  const left = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(left.order, [hana]);
  assert.equal((await call('u_lea', 'GET', S(id))).status, 404);
});

test('the live count and the long poll: a waiting request answers when something changes', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = (await call('u_lea', 'POST', '/api/together/join', { code, confirm: true })).body.you;
  const rev = (await call('u_host', 'GET', S(id))).body.rev;
  const t0 = Date.now();
  const waiting = call('u_host', 'GET', `${S(id)}?since=${rev}&wait=20`);
  await new Promise(r => setTimeout(r, 150));
  const posted = await call('u_lea', 'POST', S(id) + '/live', { live: { phase: 'working', reps: 4, of: 10, kgPerCable: 12.5, mode: 'oldSchool', bpm: 141, zone: 4, extra: 'dropped' } });
  assert.equal(posted.status, 200);
  const woke = await waiting;
  assert.ok(Date.now() - t0 < 5000, 'answered on the change, not at the end of the wait');
  assert.ok(woke.body.rev > rev);
  assert.deepEqual(woke.body.live[lea], { phase: 'working', reps: 4, of: 10, kgPerCable: 12.5, mode: 'oldSchool', bpm: 141, zone: 4 });
  // Nothing changed: answered after the wait (1 s here), same revision.
  const quiet = await call('u_host', 'GET', `${S(id)}?since=${woke.body.rev}&wait=1`);
  assert.equal(quiet.body.rev, woke.body.rev);
  // The set ends: its result clears the live count.
  await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'lea_0001', reps: 10, loadKg: 25, mode: 'oldSchool', bpm: 150, zone: 4, sec: 60 } });
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.live, {});
  // A null live clears it too.
  await call('u_lea', 'POST', S(id) + '/live', { live: { phase: 'countdown', reps: 0 } });
  await call('u_lea', 'POST', S(id) + '/live', { live: null });
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.live, {});
});

test('results are kept once by id and scored; the board ranks them', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  await call('u_lea', 'POST', '/api/together/join', { code, confirm: true });
  const hana = (await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'me', name: 'Hana' }] })).body.people.find(x => x.ref === 'me').key;
  const r1 = { id: 'set_00001', reps: 10, loadKg: 40, mode: 'oldSchool' };
  assert.equal((await call('u_host', 'POST', S(id) + '/results', { key: hana, result: r1 })).body.duplicate, false);
  assert.equal((await call('u_host', 'POST', S(id) + '/results', { key: hana, result: r1 })).body.duplicate, true, 'a retry is kept once');
  await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'set_00002', reps: 8, loadKg: 30, mode: 'echo', echoPeakKg: 42, zone: 4, sec: 90 } });
  const board = (await call('u_host', 'GET', S(id))).body.board;
  // Hana: 10 reps + 400 kg / 100 = 14. Lea: 8 + 240/100 + 42/10 + 4 × 1.5 = 20.6 -> 21.
  assert.deepEqual(board.map(r => [r.name, r.rank, r.points, r.reps, r.movedKg, r.echoPeakKg, r.heartPoints]), [
    ['Lea', 1, 21, 8, 240, 42, 6],
    ['Hana', 2, 14, 10, 400, 0, 0],
  ]);
});

test('scoring, by itself: the parts add up, ties share a rank', () => {
  assert.deepEqual(setPoints({ reps: 10, loadKg: 20, mode: 'oldSchool' }), { reps: 10, moved: 200, echo: 0, heart: 0, points: 12 });
  // An Echo peak only counts on an Echo set; the heart only with a zone.
  assert.equal(setPoints({ reps: 1, loadKg: 0, mode: 'pump', echoPeakKg: 100 }).points, 1);
  assert.equal(setPoints({ reps: 0, mode: 'oldSchool', zone: 5, sec: 120 }).points, 10);
  assert.equal(setPoints({ reps: -3, loadKg: NaN }).points, 0);
  const b = leaderboard([{ key: 'a', name: 'Ana' }, { key: 'b', name: 'Ben' }, { key: 'c', name: 'Cy' }],
    { a: [{ reps: 5 }], b: [{ reps: 5 }], c: [{ reps: 1 }] });
  assert.deepEqual(b.map(r => [r.name, r.rank]), [['Ana', 1], ['Ben', 1], ['Cy', 3]]);
});

test('the end, and a restart that keeps the session', async t => {
  const h = await start(t);
  const { id, code } = (await h.call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = (await h.call('u_lea', 'POST', '/api/together/join', { code, confirm: true })).body.you;
  await h.call('u_lea', 'POST', S(id) + '/results', { result: { id: 'lea_00001', reps: 6, loadKg: 20, mode: 'oldSchool' } });
  await h.call('u_lea', 'POST', S(id) + '/live', { live: { phase: 'working', reps: 2 } });
  // A redeploy: the session, its people and results come back; the live count does not.
  h.child.kill('SIGKILL');
  const h2 = await boot(t, h.dataDir);
  const back = await h2.call('u_lea', 'GET', S(id));
  assert.equal(back.status, 200);
  assert.equal(back.body.board.find(r => r.key === lea).reps, 6);
  assert.deepEqual(back.body.live, {});
  // A retry of the same set after the restart is still kept once.
  assert.equal((await h2.call('u_lea', 'POST', S(id) + '/results', { result: { id: 'lea_00001', reps: 6, loadKg: 20, mode: 'oldSchool' } })).body.duplicate, true);
  // Only the host ends it; then posts are refused and the snapshot says ended.
  assert.equal((await h2.call('u_lea', 'POST', S(id) + '/end', {})).status, 403);
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/end', {})).status, 200);
  const ended = await h2.call('u_lea', 'GET', S(id));
  assert.equal(ended.body.ended, true);
  const refused = await h2.call('u_lea', 'POST', S(id) + '/results', { result: { id: 'lea_00002', reps: 6 } });
  assert.deepEqual([refused.status, refused.body.code], [403, 'ended']);
  assert.equal((await h2.call('u_lea', 'POST', '/api/together/join', { code, confirm: true })).status, 404);
  // A new session from the same host ends nothing else and gets a new code.
  const again = await h2.call('u_host', 'POST', '/api/together/sessions', {});
  assert.notEqual(again.body.id, id);
});
