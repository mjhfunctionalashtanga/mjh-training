/* The practice-calendar sender (tyc/practice.js) on its own, against the mock theyoga.club
 * (mock-tyc.mjs, which checks the signature exactly as the contract writes it), with the clock in
 * the test's hands: a new workout, an edit (the same external_id), a deletion (a signed DELETE with
 * a JSON body, no query string), the member's switch off, ignored:true, 404 found:false, a 503
 * retried until it goes, a 429's Retry-After, the cap on retries, 401 stale (signed again at once)
 * and bad_signature (three slow retries, everything else held, then failed, surfaced and paused
 * until a restart or the admin's dismiss), and the secret never on disk or in a log. Never the
 * real site. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockTyc } from './mock-tyc.mjs';
import { createPractice, practiceConfig, signPost, signDelete, externalId, MAX_ATTEMPTS, ROUTE, SIG_DELAYS_MS, SIG_RETRIES } from '../tyc/practice.js';
import { prepareVocab } from '../tyc/practice-shape.js';
import { LIB_BY_ID } from '../coach/core/library.js';

const SECRET = crypto.randomBytes(32).toString('hex');
const VOCAB = prepareVocab(JSON.parse(fs.readFileSync(new URL('../tyc/fa-vocab.json', import.meta.url), 'utf8')));
const T0 = Date.parse('2026-12-09T18:00:00Z');

/** One sender, one member (ana@example.com, uid u_ana), the clock at T0. */
async function setup(t, { optIn = true, email = 'Ana@Example.com', known = true, beforeFetch = null } = {}) {
  const clock = { now: T0 };
  const mock = await startMockTyc({ people: known ? [{ login: 'ana', id: 101, email: 'ana@example.com' }] : [], practiceSecret: SECRET, now: () => clock.now });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tyc-practice-'));
  const states = new Map();
  const logs = [];
  const alerts = [];
  const orig = { warn: console.warn, error: console.error, log: console.log };
  for (const k of Object.keys(orig)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
  t.after(async () => { Object.assign(console, orig); await mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const cfg = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: true, site: mock.site });
  assert.equal(cfg.enabled, true);
  assert.equal(JSON.stringify(cfg).includes(SECRET), false, 'the config object never holds the secret');
  const p = createPractice({
    cfg, secret: SECRET, dataDir, vocab: VOCAB, exercise: id => LIB_BY_ID.get(id) || null,
    member: uid => (uid === 'u_ana' ? { email } : null),
    readState: uid => states.get(uid) || null,
    now: () => clock.now, random: () => 0.5, onAlert: code => alerts.push(code),
    fetch: async (url, init) => { if (beforeFetch) await beforeFetch(url, init); return fetch(url, init); },
  });
  const routines = [{ id: 'r-mari', name: 'Marichyasana D · FRC prep (short)', ex: [] }];
  const customEx = [{ id: 'fa-hip-ext', n: 'Hip Joint External Rotation PAILs & RAILs', bp: 'upper legs' }];
  const workout = (over = {}) => ({
    id: 'w1', d: '2026-12-09', start: clock.now - 40 * 60000, end: clock.now, routineIds: ['r-mari'], name: 'Marichyasana D · FRC prep (short)',
    entries: [{ id: 'fa-hip-ext', sets: [{ sec: 140, done: true }] }, { id: '0025', sets: [{ w: 60, r: 8, done: true }] }], ...over
  });
  const doc = (workouts, over = {}) => ({ tycPractice: optIn, edited: { tycPractice: T0 - 3600_000 }, routines, customEx, workouts, ...over });
  /** A stored write: the profile goes from `prev` to `next`, the sender hears of it, and sends. */
  const write = async (prev, next) => { states.set('u_ana', next); const n = p.onStateWrite('u_ana', prev, next); await p.run(); return n; };
  return { clock, mock, dataDir, p, logs, alerts, doc, workout, write, states };
}

test('the signatures are the contract strings, hex HMAC-SHA256', () => {
  const raw = '{"a":1}';
  const want = crypto.createHmac('sha256', 'k').update(`POST|/yogaclub/v1/practice/external|ana@example.com|1765300000|${crypto.createHash('sha256').update(raw).digest('hex')}`).digest('hex');
  assert.equal(ROUTE, '/yogaclub/v1/practice/external');
  assert.equal(signPost('k', 'ANA@example.com', 1765300000, raw), want);
  // The DELETE has the same shape: over the sha256 of its raw JSON body, not the external_id.
  const delRaw = '{"email":"ana@example.com","ts":1765300000,"external_id":"mjh:w1","source":"mjh-training"}';
  assert.equal(signDelete('k', 'Ana@Example.com', 1765300000, delRaw),
    crypto.createHmac('sha256', 'k').update(`DELETE|/yogaclub/v1/practice/external|ana@example.com|1765300000|${crypto.createHash('sha256').update(delRaw).digest('hex')}`).digest('hex'));
  assert.equal(externalId('w1'), 'mjh:w1');
});

test('config: off by default, needs the secret and TYC sign-in, never says the secret', () => {
  assert.equal(practiceConfig({}, { enabled: true, site: 'https://theyoga.club' }).enabled, false);
  const noSecret = practiceConfig({ TYC_PRACTICE: 'on' }, { enabled: true, site: 'https://theyoga.club' });
  assert.equal(noSecret.enabled, false);
  assert.match(noSecret.problems.join(), /TYC_PRACTICE_SECRET/);
  const short = 'short-secret-value';
  const p2 = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: short }, { enabled: true, site: 'https://theyoga.club' });
  assert.equal(p2.enabled, false);
  assert.equal(JSON.stringify(p2).includes(short), false);
  const noSignin = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: false });
  assert.equal(noSignin.enabled, false);
  assert.match(noSignin.problems.join(), /TYC_SIGNIN/);
  const ok = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: true, site: 'https://theyoga.club' });
  assert.equal(ok.url, 'https://theyoga.club/wp-json/yogaclub/v1/practice/external');
});

test('happy path, then an edit (same external_id), then a deletion (signed DELETE)', async t => {
  const h = await setup(t);
  const w = h.workout();
  assert.equal(await h.write(h.doc([]), h.doc([w])), 1);
  assert.equal(h.mock.practice.length, 1);
  const got = h.mock.practice[0];
  assert.equal(got.method, 'POST');
  assert.equal(got.headers['x-yc-source'], 'mjh-training');
  assert.equal(got.headers['content-type'], 'application/json');
  assert.deepEqual(got.body, {
    email: 'ana@example.com', ts: Math.floor(T0 / 1000), source: 'mjh-training', external_id: 'mjh:w1',
    local_date: '2026-12-09', title: 'Marichyasana D · FRC prep (short)', duration_min: 40,
    note: 'Marichyasana D, Hip External Rotation',
    markers: ['body'],
    focus: { joints: ['Hip External Rotation'], poses: ['Marichyasana D'], muscles: ['upper legs', 'chest'] },
    link: 'https://ashtanga.tech/functional-ashtanga/?pose=marichyasana-d',
  });
  assert.equal(h.mock.practiceRejected.length, 0, 'the mock accepted the signature');

  // The same document pushed again (a second device, a retried sync): nothing more.
  assert.equal(await h.write(h.doc([w]), h.doc([w])), 0);
  assert.equal(h.mock.practice.length, 1);

  // Edited later (a set added, the routine renamed in the workout): sent again, same id, fresh ts.
  h.clock.now += 3600_000;
  const edited = { ...w, entries: [...w.entries, { id: '0001', sets: [{ r: 20, done: true }] }] };
  assert.equal(await h.write(h.doc([w]), h.doc([edited])), 1);
  assert.equal(h.mock.practice.length, 2);
  assert.equal(h.mock.practice[1].body.external_id, 'mjh:w1');
  assert.equal(h.mock.practice[1].body.ts, Math.floor(h.clock.now / 1000));
  assert.equal(h.mock.entries.size, 1, 'one calendar item, updated');

  // Deleted: a signed DELETE for that id, everything in its JSON body, nothing in the URL.
  assert.equal(await h.write(h.doc([edited]), h.doc([])), 1);
  const del = h.mock.practice[2];
  assert.equal(del.method, 'DELETE');
  assert.equal(del.url, '/wp-json/yogaclub/v1/practice/external', 'no query string');
  assert.deepEqual(del.query, {});
  assert.equal(del.headers['content-type'], 'application/json');
  assert.deepEqual(del.body, { email: 'ana@example.com', ts: Math.floor(h.clock.now / 1000), external_id: 'mjh:w1', source: 'mjh-training' });
  assert.equal(del.headers['x-yc-signature'], signDelete(SECRET, 'ana@example.com', del.body.ts, del.raw));
  assert.equal(h.mock.entries.size, 0);
  assert.equal(h.mock.practiceRejected.length, 0);
  // Gone from the record: pushing it again without the workout sends nothing more.
  assert.equal(await h.write(h.doc([]), h.doc([])), 0);
  assert.equal(h.mock.practice.length, 3);

  // On disk: no secret, no signature, no e-mail; 0600.
  const file = path.join(h.dataDir, 'tyc', 'practice', 'outbox.json');
  const text = fs.readFileSync(file, 'utf8');
  for (const s of [SECRET, 'ana@example.com', del.headers['x-yc-signature']]) assert.equal(text.includes(s), false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(h.logs.join('\n').includes(SECRET), false);
});

test('a workout deleted before it was ever sent sends nothing', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 503, body: { code: 'down' } });
  const w = h.workout();
  await h.write(h.doc([]), h.doc([w]));
  assert.equal(h.mock.practice.length, 1);
  h.mock.practiceReply = null;
  await h.write(h.doc([w]), h.doc([]));
  h.clock.now += 24 * 3600_000;
  await h.p.run();
  assert.equal(h.mock.practice.length, 1, 'no POST of a workout that is gone, no DELETE of one never there');
  assert.deepEqual(h.p.snapshot().jobs, {});
});

test('the member\'s switch off: nothing is sent, and a queued one is dropped', async t => {
  const h = await setup(t, { optIn: false });
  assert.equal(await h.write(h.doc([]), h.doc([h.workout()])), 0);
  assert.equal(h.mock.practice.length, 0);
  assert.equal(fs.existsSync(path.join(h.dataDir, 'tyc', 'practice')), false, 'nothing on disk');

  // Switched off while one was waiting for a retry.
  const h2 = await setup(t);
  h2.mock.practiceReply = () => ({ status: 503, body: {} });
  await h2.write(h2.doc([]), h2.doc([h2.workout()]));
  h2.mock.practiceReply = null;
  h2.states.set('u_ana', h2.doc([h2.workout()], { tycPractice: false }));
  h2.clock.now += 24 * 3600_000;
  await h2.p.run();
  assert.equal(h2.mock.practice.length, 1, 'only the first, refused try');
  assert.deepEqual(h2.p.snapshot().jobs, {});
});

test('a workout finished before the switch went on, or long ago, is not sent', async t => {
  const h = await setup(t);
  const old = h.workout({ id: 'w-old', start: T0 - 9 * 86400_000, end: T0 - 9 * 86400_000 + 60000, d: '2026-11-30' });
  assert.equal(await h.write(h.doc([]), h.doc([old])), 0);
  const beforeOptIn = h.workout({ id: 'w-before', start: T0 - 3 * 3600_000, end: T0 - 2 * 3600_000 });
  assert.equal(await h.write(h.doc([]), h.doc([beforeOptIn])), 0);
  assert.equal(h.mock.practice.length, 0);
});

test('ignored:true is not retried; 404 found:false is dropped with a code only', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 200, body: { ok: true, ignored: true } });
  await h.write(h.doc([]), h.doc([h.workout()]));
  h.clock.now += 24 * 3600_000;
  await h.p.run();
  assert.equal(h.mock.practice.length, 1);
  assert.deepEqual(h.p.snapshot().jobs, {});

  const h2 = await setup(t, { known: false });
  await h2.write(h2.doc([]), h2.doc([h2.workout()]));
  h2.clock.now += 24 * 3600_000;
  await h2.p.run();
  assert.equal(h2.mock.practice.length, 1, 'once, not retried');
  assert.deepEqual(h2.p.snapshot().jobs, {});
  assert.deepEqual(h2.p.snapshot().sent, {});
  const line = h2.logs.find(l => l.includes('not-found'));
  assert.ok(line, 'a code in the log');
  assert.equal(line.includes('ana@example.com'), false, 'and nothing about who');
});

test('503 is retried with backoff until it goes; 429 waits its Retry-After; retries are capped', async t => {
  const h = await setup(t);
  let fails = 2;
  h.mock.practiceReply = () => (fails-- > 0 ? { status: 503, body: { code: 'down' } } : null);
  await h.write(h.doc([]), h.doc([h.workout()]));
  assert.equal(h.mock.practice.length, 1);
  const j1 = Object.values(h.p.snapshot().jobs)[0];
  assert.equal(j1.attempts, 1);
  assert.equal(j1.nextAt - h.clock.now, 30_000, 'the first retry after 30 s');
  await h.p.run();
  assert.equal(h.mock.practice.length, 1, 'not before it is due');
  h.clock.now = j1.nextAt;
  await h.p.run();
  const j2 = Object.values(h.p.snapshot().jobs)[0];
  assert.equal(j2.attempts, 2);
  assert.equal(j2.nextAt - h.clock.now, 60_000, 'then 60 s');
  h.clock.now = j2.nextAt;
  await h.p.run();
  assert.equal(h.mock.practice.length, 3);
  assert.equal(h.mock.entries.size, 1, 'sent on the third try');
  assert.deepEqual(h.p.snapshot().jobs, {});
  assert.equal(h.mock.practice[2].body.ts, Math.floor(h.clock.now / 1000), 'signed afresh at each try');

  // 429 with Retry-After: 600 s, longer than the backoff, wins.
  const h2 = await setup(t);
  h2.mock.practiceReply = () => ({ status: 429, body: {}, headers: { 'Retry-After': '600' } });
  await h2.write(h2.doc([]), h2.doc([h2.workout()]));
  assert.equal(Object.values(h2.p.snapshot().jobs)[0].nextAt - h2.clock.now, 600_000);

  // 503 for ever: MAX_ATTEMPTS tries, then dropped with a code.
  const h3 = await setup(t);
  h3.mock.practiceReply = () => ({ status: 503, body: {} });
  await h3.write(h3.doc([]), h3.doc([h3.workout()]));
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) { h3.clock.now += 7 * 3600_000; await h3.p.run(); }
  assert.equal(h3.mock.practice.length, MAX_ATTEMPTS, `${MAX_ATTEMPTS} tries, then it stops`);
  assert.deepEqual(h3.p.snapshot().jobs, {});
  assert.ok(h3.logs.some(l => l.includes(`gave up after ${MAX_ATTEMPTS} tries (status-503)`)));
});

test('a wrong secret on our side is refused by the mock (401 bad_signature) and held, never accepted', async t => {
  const h = await setup(t);
  const cfg = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: 'x'.repeat(40) }, { enabled: true, site: h.mock.site });
  const wrong = createPractice({ cfg, secret: 'x'.repeat(40), dataDir: h.dataDir + '-w', vocab: VOCAB, member: () => ({ email: 'ana@example.com' }), readState: () => h.doc([h.workout()]), now: () => h.clock.now, random: () => 0.5 });
  t.after(() => fs.rmSync(h.dataDir + '-w', { recursive: true, force: true }));
  wrong.onStateWrite('u_ana', h.doc([]), h.doc([h.workout()]));
  await wrong.run();
  assert.equal(h.mock.practice.length, 0);
  assert.deepEqual(h.mock.practiceRejected, [{ code: 'bad_signature' }]);
  const j = Object.values(wrong.snapshot().jobs)[0];
  assert.equal(j.sig, 1);
  assert.equal(j.attempts, 0, 'not on the 14 h backoff');
  assert.equal(j.nextAt - h.clock.now, SIG_DELAYS_MS[0]);
});

test('401 stale: signed again with a fresh ts and sent once more at once; stale twice is a normal retry', async t => {
  const h = await setup(t);
  let stale = 1;
  h.mock.practiceReply = () => (stale-- > 0 ? { status: 401, body: { code: 'stale' } } : null);
  await h.write(h.doc([]), h.doc([h.workout()]));
  assert.equal(h.mock.practice.length, 2, 'the stale one, then the same at once');
  assert.equal(h.mock.entries.size, 1);
  assert.deepEqual(h.p.snapshot().jobs, {});

  // The site's clock far ahead: stale, stale again, then the ordinary backoff.
  const h2 = await setup(t);
  h2.mock.practiceSkew = 3600;
  await h2.write(h2.doc([]), h2.doc([h2.workout()]));
  assert.deepEqual(h2.mock.practiceRejected, [{ code: 'stale' }, { code: 'stale' }]);
  const j = Object.values(h2.p.snapshot().jobs)[0];
  assert.equal(j.attempts, 1);
  assert.equal(j.sig || 0, 0, 'not a wrong secret');
  assert.equal(j.nextAt - h2.clock.now, 30_000);
  assert.deepEqual(h2.alerts, []);
  h2.mock.practiceSkew = 0;
  h2.clock.now = j.nextAt;
  await h2.p.run();
  assert.equal(h2.mock.entries.size, 1);

  // The same for a DELETE.
  const h3 = await setup(t);
  const w = h3.workout();
  await h3.write(h3.doc([]), h3.doc([w]));
  let s3 = 1;
  h3.mock.practiceReply = r => (r.method === 'DELETE' && s3-- > 0 ? { status: 401, body: { code: 'stale' } } : null);
  await h3.write(h3.doc([w]), h3.doc([]));
  assert.deepEqual(h3.mock.practice.map(p => p.method), ['POST', 'DELETE', 'DELETE']);
  assert.equal(h3.mock.entries.size, 0);
  assert.deepEqual(h3.p.snapshot(), { v: 1, jobs: {}, sent: {} });
});

test('401 bad_signature: three retries over about two hours, the rest held, then failed, surfaced and paused', async t => {
  const h = await setup(t);
  let bad = true;
  h.mock.practiceReply = () => (bad ? { status: 401, body: { code: 'bad_signature' } } : null);
  const w1 = h.workout();
  await h.write(h.doc([]), h.doc([w1]));
  assert.equal(h.mock.practice.length, 1);
  // A second workout meanwhile: held, not sent, while the first one finds out.
  h.clock.now += 60_000;
  const w2 = h.workout({ id: 'w2', start: h.clock.now - 20 * 60000, end: h.clock.now });
  await h.write(h.doc([w1]), h.doc([w1, w2]));
  assert.equal(h.mock.practice.length, 1, 'held');
  let total = 0;
  for (let i = 0; i < SIG_RETRIES; i++) {
    const j = h.p.snapshot().jobs['u_ana|w1'];
    total += j.nextAt - h.clock.now;
    h.clock.now = j.nextAt;
    await h.p.run();
    assert.equal(h.mock.practice.length, 2 + i, 'only that one job goes');
    assert.ok(h.mock.practice.every(p => p.body.external_id === 'mjh:w1'));
  }
  assert.equal(SIG_RETRIES, 3);
  assert.ok(total >= 100 * 60_000 && total <= 150 * 60_000, `about two hours (${total / 60000} min)`);
  const st = h.p.snapshot();
  assert.equal(st.jobs['u_ana|w1'].failed, 'bad_signature', 'marked failed, kept');
  assert.equal(st.jobs['u_ana|w2'].failed, undefined);
  assert.deepEqual(h.alerts, ['bad_signature'], 'the operator is told once, with a code');
  const s = h.p.status();
  assert.equal(s.paused, true);
  assert.equal(s.code, 'bad_signature');
  assert.equal(s.failed, 1);
  assert.equal(JSON.stringify(s).includes('ana'), false);
  // Paused for everyone: nothing more goes, however long it waits.
  for (let i = 0; i < 5; i++) { h.clock.now += 7 * 3600_000; await h.p.run(); }
  assert.equal(h.mock.practice.length, 4);
  assert.ok(h.logs.some(l => l.includes('failed (bad_signature), sending paused')));
  assert.equal(h.logs.join('\n').includes('ana@example.com'), false);
  assert.equal(h.logs.join('\n').includes(SECRET), false);

  // The admin's dismiss (the secret was fixed): both go, the failed one included.
  bad = false;
  assert.equal(h.p.resume(), true);
  await h.p.run();
  assert.equal(h.p.status().paused, false);
  assert.equal(h.mock.entries.size, 2);
  assert.deepEqual(h.p.snapshot().jobs, {});
});

test('bad_signature: a restart lifts the pause and re-arms the failed job; any other 401 counts as bad_signature', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 401, body: { code: 'rest_forbidden' } });
  await h.write(h.doc([]), h.doc([h.workout()]));
  for (let i = 0; i < SIG_RETRIES; i++) { h.clock.now = h.p.snapshot().jobs['u_ana|w1'].nextAt; await h.p.run(); }
  assert.equal(h.p.snapshot().jobs['u_ana|w1'].failed, 'bad_signature');
  assert.equal(h.p.status().paused, true);
  h.mock.practiceReply = null;
  const cfg = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: true, site: h.mock.site });
  const again = createPractice({ cfg, secret: SECRET, dataDir: h.dataDir, vocab: VOCAB, member: () => ({ email: 'ana@example.com' }), readState: () => h.doc([h.workout()]), now: () => h.clock.now, random: () => 0.5 });
  assert.equal(again.status().paused, false);
  await again.run();
  assert.equal(h.mock.entries.size, 1);
  assert.deepEqual(again.snapshot().jobs, {});
});

test('bad_signature: a restart part-way through the slow retries sends at once', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 401, body: { code: 'bad_signature' } });
  await h.write(h.doc([]), h.doc([h.workout()]));
  assert.equal(h.p.snapshot().jobs['u_ana|w1'].sig, 1);
  h.mock.practiceReply = null;
  const cfg = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: true, site: h.mock.site });
  const again = createPractice({ cfg, secret: SECRET, dataDir: h.dataDir, vocab: VOCAB, member: () => ({ email: 'ana@example.com' }), readState: () => h.doc([h.workout()]), now: () => h.clock.now, random: () => 0.5 });
  await again.run();
  assert.equal(h.mock.entries.size, 1, 'not 10 minutes later');
});

test('bad_signature once, then accepted: the hold lifts and the others go', async t => {
  const h = await setup(t);
  let bad = 1;
  h.mock.practiceReply = () => (bad-- > 0 ? { status: 401, body: { code: 'bad_signature' } } : null);
  const w1 = h.workout();
  await h.write(h.doc([]), h.doc([w1]));
  const w2 = h.workout({ id: 'w2' });
  await h.write(h.doc([w1]), h.doc([w1, w2]));
  assert.equal(h.mock.practice.length, 1, 'w2 held behind w1');
  h.clock.now = h.p.snapshot().jobs['u_ana|w1'].nextAt;
  await h.p.run();
  assert.equal(h.mock.entries.size, 2);
  assert.deepEqual(h.alerts, []);
  assert.equal(h.p.status().paused, false);

  // The job the hold waits on ends another way (the workout deleted before it was sent): released.
  const h2 = await setup(t);
  h2.mock.practiceReply = () => ({ status: 401, body: { code: 'bad_signature' } });
  const a = h2.workout(), b = h2.workout({ id: 'w2' });
  await h2.write(h2.doc([]), h2.doc([a]));
  await h2.write(h2.doc([a]), h2.doc([a, b]));
  h2.mock.practiceReply = null;
  await h2.write(h2.doc([a, b]), h2.doc([b]));
  h2.clock.now = h2.p.snapshot().jobs['u_ana|w1'].nextAt;
  await h2.p.run();
  assert.deepEqual([...h2.mock.entries.keys()], ['mjh:w2']);
  assert.deepEqual(h2.p.snapshot().jobs, {});
});

test('the mock refuses any query string (no e-mail in a URL), with a 400 that cannot pass for a wrong secret', async t => {
  const h = await setup(t);
  const r = await fetch(h.mock.site + '/wp-json/yogaclub/v1/practice/external?email=ana%40example.com', { method: 'DELETE', headers: { 'X-YC-Source': 'mjh-training', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { code: 'query' });
});

test('DELETE: deleted:false (already gone there) is done too', async t => {
  const h = await setup(t);
  const w = h.workout();
  await h.write(h.doc([]), h.doc([w]));
  h.mock.entries.clear();
  await h.write(h.doc([w]), h.doc([]));
  assert.equal(h.mock.practice[1].method, 'DELETE');
  assert.deepEqual(h.p.snapshot(), { v: 1, jobs: {}, sent: {} });
});

test('the outbox survives a restart: a job queued before it is sent after', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 503, body: {} });
  await h.write(h.doc([]), h.doc([h.workout()]));
  h.mock.practiceReply = null;
  const cfg = practiceConfig({ TYC_PRACTICE: 'on', TYC_PRACTICE_SECRET: SECRET }, { enabled: true, site: h.mock.site });
  const again = createPractice({ cfg, secret: SECRET, dataDir: h.dataDir, vocab: VOCAB, member: () => ({ email: 'ana@example.com' }), readState: () => h.doc([h.workout()]), now: () => h.clock.now, random: () => 0.5 });
  h.clock.now += 3600_000;
  await again.run();
  assert.equal(h.mock.entries.size, 1);
  again.dropUser('u_ana');
  assert.deepEqual(again.snapshot(), { v: 1, jobs: {}, sent: {} });
});

test('a routine renamed (or a trainer\'s change to the plan) does not send history again', async t => {
  const h = await setup(t);
  const w = h.workout();
  await h.write(h.doc([]), h.doc([w]));
  assert.equal(h.mock.practice.length, 1);
  const renamed = h.doc([w], { routines: [{ id: 'r-mari', name: 'Mari D, renamed', ex: [] }] });
  assert.equal(await h.write(h.doc([w]), renamed), 0);
  assert.equal(h.mock.practice.length, 1);
});

test('an edit or a deletion made while that workout is on its way goes after it', async t => {
  let during = null;
  const h = await setup(t, { beforeFetch: async () => { if (during) { const f = during; during = null; await f(); } } });
  const w = h.workout();
  const edited = { ...w, name: 'Edited', entries: [...w.entries, { id: '0001', sets: [{ r: 20, done: true }] }] };
  during = async () => { h.states.set('u_ana', h.doc([edited])); h.p.onStateWrite('u_ana', h.doc([w]), h.doc([edited])); };
  await h.write(h.doc([]), h.doc([w]));
  assert.equal(h.mock.practice.length, 2, 'the first copy, then the edit');
  assert.equal(h.mock.practice[1].body.focus.muscles.includes('waist'), true);
  assert.deepEqual(h.p.snapshot().jobs, {});

  during = async () => { h.states.set('u_ana', h.doc([])); h.p.onStateWrite('u_ana', h.doc([edited]), h.doc([])); };
  const again = { ...edited, end: edited.end + 10 * 60000 };   // ten minutes longer
  await h.write(h.doc([edited]), h.doc([again]));
  assert.deepEqual(h.mock.practice.slice(2).map(p => p.method), ['POST', 'DELETE'], 'the edit, then the deletion made meanwhile');
  assert.equal(h.mock.entries.size, 0);
  assert.deepEqual(h.p.snapshot().sent, {});
});

test('a 200 without ok:true (a proxy page) is not taken as sent', async t => {
  const h = await setup(t);
  h.mock.practiceReply = () => ({ status: 200, body: { hello: 'proxy' } });
  await h.write(h.doc([]), h.doc([h.workout()]));
  assert.equal(Object.values(h.p.snapshot().jobs)[0].attempts, 1, 'retried later');
  assert.deepEqual(h.p.snapshot().sent, {});
});
