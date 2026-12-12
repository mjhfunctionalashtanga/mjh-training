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
import { setPoints, leaderboard, improvedPct, improvedBoard } from '../together-score.js';
import { clockPos, cleanSegs } from '../together.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 30 * 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Michael Hall', admin: true, owner: true },
  { id: 'u_host', name: 'Hana Host' },
  { id: 'u_lea', name: 'Lea Maria Schmidt' },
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
/** Asks to join with the code, and the host lets them in: their key. */
async function letIn(call, host, uid, code, id) {
  const asked = await call(uid, 'POST', '/api/together/join', { code, confirm: true });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.deepEqual([asked.body.joined, asked.body.waiting], [false, true]);
  const w = (await call(host, 'GET', S(id))).body.waiting.at(-1);
  const r = await call(host, 'POST', S(id) + '/admit', { wk: w.wk, admit: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (await call(uid, 'GET', S(id))).body.you;
}

test('who hosts and joins; nobody else reads it; answers carry first names and opaque keys only', async t => {
  const { call, audit } = await start(t);
  assert.equal((await call(null, 'POST', '/api/together/sessions', {})).status, 401);
  // Any signed-in account hosts (owner, 2026-12-12: no more "May use the Vitruvian").
  assert.equal((await call('u_plain', 'POST', '/api/together/sessions', {})).status, 200);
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
  // Let in: a key, never the account id.
  const you = await letIn(call, 'u_admin', 'u_lea', code, id);
  assert.match(you, /^r\d+$/);
  const snap = await call('u_lea', 'GET', S(id));
  assert.equal(snap.status, 200);
  assert.equal(snap.body.role, 'remote');
  assert.equal(snap.body.code, undefined, 'only the host gets the code');
  assert.equal(snap.body.waiting, undefined, 'only the host sees who waits');
  assert.deepEqual(snap.body.people, [{ key: you, name: 'Lea', where: 'remote' }]);
  assert.equal(snap.body.turn, you, 'the first person in the order has the turn');
  assert.doesNotMatch(JSON.stringify(snap.body), /u_lea|u_admin|Schmidt/);
  // The host's other device (the house iPad): self, with the id.
  const self = await call('u_admin', 'POST', '/api/together/join', { code, confirm: true });
  assert.deepEqual([self.body.self, self.body.id], [true, id]);
  // At most 4 from home.
  for (const f of ['u_fa', 'u_fb', 'u_fc']) await letIn(call, 'u_admin', f, code, id);
  const full = await call('u_fd', 'POST', '/api/together/join', { code, confirm: true });
  assert.deepEqual([full.status, full.body.code], [409, 'full']);
  const kinds = audit().map(e => e.ev).filter(e => e?.startsWith('together.'));
  assert.ok(kinds.includes('together.create') && kinds.includes('together.join'));
  assert.ok(!JSON.stringify(audit()).includes(code), 'the code is never audited');
});

test('who may post for whom: the host for the studio, a remote person for themselves only', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
  const tim = await letIn(call, 'u_host', 'u_tim', code, id);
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
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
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
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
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
  await letIn(call, 'u_host', 'u_lea', code, id);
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
  const lea = await letIn(h.call, 'u_host', 'u_lea', code, id);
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

test('joining needs the host: a waiting person sees only the host, and is nowhere until let in', async t => {
  const { call, audit } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'u_host', name: 'Hana' }] });
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
  // Tim asks: he waits.
  const asked = await call('u_tim', 'POST', '/api/together/join', { code, confirm: true });
  assert.deepEqual([asked.status, asked.body.joined, asked.body.waiting, asked.body.id, asked.body.host], [200, false, true, id, 'Hana']);
  // Asking twice is one request.
  await call('u_tim', 'POST', '/api/together/join', { code, confirm: true });
  const host = (await call('u_host', 'GET', S(id))).body;
  assert.equal(host.waiting.length, 1);
  assert.deepEqual(Object.keys(host.waiting[0]).sort(), ['at', 'name', 'where', 'wk']);
  assert.equal(host.waiting[0].where, 'home');
  assert.equal(host.waiting[0].name, 'Tim');
  // Nowhere else: not in the people, the order, either board, or anyone else's answer.
  assert.equal(host.people.some(p => p.name === 'Tim'), false);
  assert.equal(host.order.length, 2);
  assert.equal(host.board.length, 2);
  assert.equal(host.improved.length, 2);
  assert.doesNotMatch(JSON.stringify((await call('u_lea', 'GET', S(id))).body), /Tim|"w\d/);
  // His own answer: the host's first name and that he waits, nothing of the class.
  const mine = (await call('u_tim', 'GET', S(id))).body;
  assert.deepEqual([mine.role, mine.host, mine.people, mine.order, mine.board, mine.improved, mine.turn, mine.cls, mine.live],
    ['waiting', 'Hana', [], [], [], [], null, null, {}]);
  assert.doesNotMatch(JSON.stringify(mine), /Lea|u_|code/);
  // A waiting person posts nothing.
  const no = await call('u_tim', 'POST', S(id) + '/results', { result: { id: 'tim_00001', reps: 5 } });
  assert.deepEqual([no.status, no.body.code], [403, 'waiting']);
  assert.equal((await call('u_tim', 'POST', S(id) + '/live', { live: { phase: 'working', reps: 1 } })).status, 403);
  // Only the host answers; a key nobody holds is refused.
  assert.equal((await call('u_lea', 'POST', S(id) + '/admit', { wk: host.waiting[0].wk, admit: true })).status, 403);
  assert.equal((await call('u_host', 'POST', S(id) + '/admit', { wk: 'w999', admit: true })).status, 404);
  assert.equal((await call('u_host', 'POST', S(id) + '/admit', { wk: host.waiting[0].wk })).status, 400);
  // The long poll wakes the waiting person when the host answers. "Not now":
  const rev = mine.rev;
  const woke = call('u_tim', 'GET', `${S(id)}?since=${rev}&wait=20`);
  await new Promise(r => setTimeout(r, 100));
  await call('u_host', 'POST', S(id) + '/admit', { wk: host.waiting[0].wk, admit: false });
  assert.equal((await woke).body.role, 'declined');
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.waiting, []);
  // He may ask again; then the host lets him in and he is a person like any other.
  const tim = await letIn(call, 'u_host', 'u_tim', code, id);
  const now = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(now.order.slice(-2), [lea, tim]);
  assert.equal((await call('u_tim', 'GET', S(id))).body.role, 'remote');
  // Someone waiting can take it back.
  await call('u_fa', 'POST', '/api/together/join', { code, confirm: true });
  assert.equal((await call('u_fa', 'POST', S(id) + '/leave', {})).status, 200);
  assert.deepEqual((await call('u_host', 'GET', S(id))).body.waiting, []);
  assert.equal((await call('u_fa', 'GET', S(id))).status, 404);
  const kinds = audit().map(e => e.ev);
  assert.ok(kinds.includes('together.ask') && kinds.includes('together.decline') && kinds.includes('together.join'));
});

test('names: people at home see a studio first name only with consent; else a number', async t => {
  const { call, audit } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
  // u_tim and u_plain lift in the studio; a guest too. Only the host's own name shows by default.
  const studio = [
    { ref: 'u_host', name: 'Hana Host' }, { ref: 'u_tim', name: 'Tim' }, { ref: 'u_plain', name: 'Pia Plain' }, { ref: 'guest:1', name: 'Guest 1' },
  ];
  const hostView = (await call('u_host', 'POST', S(id) + '/people', { studio })).body;
  const keyOf = ref => hostView.people.find(p => p.ref === ref).key;
  await call('u_host', 'POST', S(id) + '/results', { key: keyOf('u_tim'), result: { id: 'tim_00001', reps: 10, loadKg: 40, mode: 'oldSchool' } });
  const names = async () => {
    const v = (await call('u_lea', 'GET', S(id))).body;
    return Object.fromEntries(v.people.filter(p => p.where === 'studio').map(p => [p.key, [p.name, p.num]]));
  };
  let seen = await names();
  assert.deepEqual(seen[keyOf('u_host')], ['Hana', 1]);
  assert.deepEqual(seen[keyOf('u_tim')], ['', 2]);
  assert.deepEqual(seen[keyOf('u_plain')], ['', 3]);
  assert.deepEqual(seen[keyOf('guest:1')], ['', 4]);
  // The boards carry the same: no name leaks through a row.
  const remote = (await call('u_lea', 'GET', S(id))).body;
  assert.doesNotMatch(JSON.stringify(remote), /Tim|Pia|Guest/);
  assert.equal(remote.board.find(r => r.key === keyOf('u_tim')).num, 2);
  // The host sees every name, and which ones people at home see.
  const h = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(h.people.filter(p => p.where === 'studio').map(p => [p.name, p.nameShown]), [['Hana', true], ['Tim', false], ['Pia', false], ['Guest 1', false]]);
  // Tim turns his own switch on: his name shows, at once.
  assert.equal((await call('u_tim', 'POST', '/api/me/live-name', { on: 'yes' })).status, 400);
  assert.deepEqual((await call('u_tim', 'POST', '/api/me/live-name', { on: true })).body, { ok: true, liveName: true });
  assert.equal((await call('u_tim', 'GET', '/api/me')).body.user.liveName, true);
  assert.deepEqual((await names())[keyOf('u_tim')], ['Tim', 2]);
  // The host says yes for the guest in this session.
  await call('u_host', 'POST', S(id) + '/people', { studio: studio.map(p => (p.ref === 'guest:1' ? { ...p, nameOk: true } : p)) });
  seen = await names();
  assert.deepEqual(seen[keyOf('guest:1')], ['Guest 1', 4]);
  assert.deepEqual(seen[keyOf('u_plain')], ['', 3], 'the numbers stay put');
  // Tim turns it off mid-class: gone again on the next answer.
  await call('u_tim', 'POST', '/api/me/live-name', { on: false });
  assert.deepEqual((await names())[keyOf('u_tim')], ['', 2]);
  assert.equal((await call('u_tim', 'GET', '/api/me')).body.user.liveName, undefined);
  assert.ok(audit().map(e => e.ev).includes('user.liveName.on'));
  assert.ok(lea);
});

test('most improved: each set against your own best before, else your first set this session', async t => {
  const { call } = await start(t);
  const { id, code } = (await call('u_host', 'POST', '/api/together/sessions', {})).body;
  const lea = await letIn(call, 'u_host', 'u_lea', code, id);
  const hana = (await call('u_host', 'POST', S(id) + '/people', { studio: [{ ref: 'u_host', name: 'Hana' }] })).body.people[0].key;
  // Hana's best row before: 10 x 40 = 400. A set of 10 x 44 = 440 is +10 %.
  await call('u_host', 'POST', S(id) + '/results', { key: hana, result: { id: 'h_00001', reps: 10, loadKg: 44, mode: 'oldSchool', exId: '0861', best: 400 } });
  // Lea has no best: her first set is the yardstick (0 %), her second 8 x 30 against 6 x 30 is +33 %.
  await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'l_00001', reps: 6, loadKg: 30, mode: 'oldSchool', exId: '0861' } });
  await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'l_00002', reps: 8, loadKg: 30, mode: 'oldSchool', exId: '0861' } });
  const v = (await call('u_host', 'GET', S(id))).body;
  assert.deepEqual(v.improved.map(r => [r.key, r.rank, r.improvedPct]), [[lea, 1, 33], [hana, 2, 10]]);
  // Most work ranks the same sets by points: Hana 10 + 4.4, Lea 14 + 4.2.
  assert.deepEqual(v.board.map(r => r.key), [lea, hana]);
  // A bad best is dropped, not stored.
  await call('u_lea', 'POST', S(id) + '/results', { result: { id: 'l_00003', reps: 1, loadKg: 1, mode: 'pump', exId: 'x y', best: -5 } });
});

test('most improved, by itself', () => {
  assert.equal(improvedPct([]), null);
  assert.equal(improvedPct([{ reps: 10, loadKg: 40, exId: 'a', best: 400 }]), 0);
  assert.equal(improvedPct([{ reps: 10, loadKg: 36, exId: 'a', best: 400 }]), -10);
  // No best: the first set of that exercise is the yardstick; another exercise has its own.
  assert.equal(improvedPct([{ reps: 5, loadKg: 20, exId: 'a' }, { reps: 5, loadKg: 20, exId: 'b' }, { reps: 6, loadKg: 20, exId: 'a' }]), 20);
  // A set with no load (reps only) never meets a reps x kg best: its own first set instead.
  assert.equal(improvedPct([{ reps: 8, mode: 'echo', exId: 'a', best: 400 }]), 0);
  const b = improvedBoard([{ key: 'a', name: 'Ana' }, { key: 'b', name: 'Ben' }, { key: 'c', name: 'Cy' }],
    { a: [{ reps: 10, loadKg: 10, exId: 'x', best: 50 }], b: [{ reps: 10, loadKg: 10, exId: 'x', best: 50 }] });
  assert.deepEqual(b.map(r => [r.name, r.rank, r.improvedPct]), [['Ana', 1, 100], ['Ben', 1, 100], ['Cy', 3, null]]);
});

test('approval: full at 4 from home, and who waits or was told "not now" survives a restart', async t => {
  const h = await start(t);
  const { id, code } = (await h.call('u_host', 'POST', '/api/together/sessions', {})).body;
  for (const x of ['a', 'b', 'c']) await letIn(h.call, 'u_host', 'u_f' + x, code, id);
  // Tim and Pia ask while there is room; then the fourth seat goes.
  await h.call('u_tim', 'POST', '/api/together/join', { code, confirm: true });
  await h.call('u_plain', 'POST', '/api/together/join', { code, confirm: true });
  await letIn(h.call, 'u_host', 'u_fd', code, id).catch(() => null);
  const waiting = (await h.call('u_host', 'GET', S(id))).body.waiting;
  const tim = waiting.find(w => w.name === 'Tim'), pia = waiting.find(w => w.name === 'Pia');
  // Full: asking now is refused, and "Let in" says so; Tim keeps waiting.
  assert.equal((await h.call('u_admin', 'POST', '/api/together/join', { code, confirm: true })).body.code, 'full');
  const full = await h.call('u_host', 'POST', S(id) + '/admit', { wk: tim.wk, admit: true });
  assert.deepEqual([full.status, full.body.code], [409, 'full']);
  await h.call('u_host', 'POST', S(id) + '/admit', { wk: pia.wk, admit: false });
  // A redeploy: Tim still waits, Pia still hears "not now", and neither is in the class.
  h.child.kill('SIGKILL');
  const h2 = await boot(t, h.dataDir);
  assert.equal((await h2.call('u_tim', 'GET', S(id))).body.role, 'waiting');
  assert.equal((await h2.call('u_plain', 'GET', S(id))).body.role, 'declined');
  const host = (await h2.call('u_host', 'GET', S(id))).body;
  assert.deepEqual(host.waiting.map(w => w.name), ['Tim']);
  assert.equal(host.people.some(p => p.name === 'Tim' || p.name === 'Pia'), false);
  // A seat frees up: now Tim can be let in.
  assert.equal((await h2.call('u_fa', 'POST', S(id) + '/leave', {})).status, 200);
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/admit', { wk: host.waiting[0].wk, admit: true })).status, 200);
  assert.equal((await h2.call('u_tim', 'GET', S(id))).body.role, 'remote');
});

test('the shared clock: the host starts, pauses, resumes, skips and stops it; the server stamps the time', async t => {
  const h = await start(t);
  const { id, code } = (await h.call('u_host', 'POST', '/api/together/sessions', {})).body;
  await letIn(h.call, 'u_host', 'u_lea', code, id);
  const segs = [{ k: 'prep', sec: 10, m: 0, r: 0, name: 'Get ready', next: 'Station 1 · Bench' },
    { k: 'work', sec: 45, m: 0, r: 0, name: 'Station 1 · Bench', next: 'Station 2 · Row' },
    { k: 'work', sec: null, m: 1, r: 0, name: 'Station 2 · Row', next: '' }];
  // Only the host, and only a real plan.
  assert.equal((await h.call('u_lea', 'POST', S(id) + '/clock', { action: 'start', segs })).status, 403);
  for (const bad of [[], [{ k: 'jump', sec: 5 }], [{ k: 'work', sec: -1 }], [{ k: 'work', sec: 99999 }], Array(401).fill({ k: 'work', sec: 1 }), Array(5).fill({ k: 'work', sec: 3600 })]) {
    assert.equal((await h.call('u_host', 'POST', S(id) + '/clock', { action: 'start', segs: bad })).body.code, 'bad-clock');
  }
  assert.equal((await h.call('u_host', 'POST', S(id) + '/clock', { action: 'pause' })).body.code, 'no-clock');
  const before = Date.now();
  // A time the device sends is ignored: the server's own clock starts it.
  const started = (await h.call('u_host', 'POST', S(id) + '/clock', { action: 'start', segs, anchor: 1, part: 2, parts: 3 })).body;
  assert.ok(started.clock.anchor >= before && started.clock.anchor <= Date.now());
  assert.deepEqual([started.clock.idx, started.clock.paused, started.clock.part, started.clock.parts, started.clock.segs.length], [0, null, 2, 3, 3]);
  assert.ok(Math.abs(started.now - Date.now()) < 1000);
  // People at home get the same clock and the server's time; nobody waiting gets either.
  const lea = (await h.call('u_lea', 'GET', S(id))).body;
  assert.deepEqual(lea.clock, started.clock);
  await h.call('u_tim', 'POST', '/api/together/join', { code, confirm: true });
  const tim = (await h.call('u_tim', 'GET', S(id))).body;
  assert.equal(tim.clock, undefined);
  assert.equal(tim.now, undefined);
  // Pause holds the place; resume goes on from it; skip moves to the next step.
  const paused = (await h.call('u_host', 'POST', S(id) + '/clock', { action: 'pause' })).body.clock;
  assert.equal(paused.idx, 0);
  assert.ok(paused.paused >= 0 && paused.paused < 5000);
  const resumed = (await h.call('u_host', 'POST', S(id) + '/clock', { action: 'resume' })).body.clock;
  assert.equal(resumed.paused, null);
  const skipped = (await h.call('u_host', 'POST', S(id) + '/clock', { action: 'skip' })).body.clock;
  assert.equal(skipped.idx, 1);
  // A restart keeps the clock and its server times.
  h.child.kill('SIGKILL');
  const h2 = await boot(t, h.dataDir);
  const back = (await h2.call('u_lea', 'GET', S(id))).body.clock;
  assert.deepEqual([back.idx, back.anchor], [1, skipped.anchor]);
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/clock', { action: 'stop' })).body.clock, null);
  assert.equal((await h2.call('u_host', 'POST', S(id) + '/clock', { action: 'wind' })).body.code, 'bad-clock');
});

test('the clock walk, by itself: fixed steps hand over at their end, an open one counts up, pause holds', () => {
  const segs = cleanSegs([{ k: 'work', sec: 10 }, { k: 'rest', sec: 5 }, { k: 'work', sec: null }, { k: 'rest', sec: 3 }]);
  assert.equal(segs[0].name, '');
  const c = { segs, idx: 0, anchor: 1000, paused: null };
  assert.deepEqual(clockPos(c, 1000), { i: 0, into: 0, done: false });
  assert.deepEqual(clockPos(c, 11000), { i: 1, into: 0, done: false });
  assert.deepEqual(clockPos(c, 15999), { i: 1, into: 4999, done: false });
  // The open step: still there an hour later.
  assert.deepEqual(clockPos(c, 1000 + 3600000), { i: 2, into: 3600000 - 15000, done: false });
  // The last step ends: done.
  assert.deepEqual(clockPos({ ...c, idx: 3 }, 3999), { i: 3, into: 2999, done: false });
  assert.deepEqual(clockPos({ ...c, idx: 3 }, 4000), { i: 4, into: 0, done: true });
  assert.deepEqual(clockPos({ ...c, paused: 12000 }, 99e9), { i: 1, into: 2000, done: false });
  assert.deepEqual(clockPos(c, 0), { i: 0, into: 0, done: false }, 'a time before the start is the start');
});
