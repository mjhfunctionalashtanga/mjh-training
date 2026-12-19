// lib/together.ts: the channel, the result queue, the live sender, the set's result, what a snapshot
// says and the TV's together part; and that none of the together files can reach a machine.
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createChannel, createResultQueue, createLiveSender, resultOf, studioOf, yourTurn, lifting, keyOfRef, tvTogether, classLine, sessionGone,
  displayName, isWaiting, bestSetWork, fmtPct, improvedRows, whereRows,
  joinersOf, togetherApi, joinerHeart, heartToSend, heartStops, hrOfReadings,
} from './together.ts'
import { createOffset } from './together-clock.ts'
import { createTvPusher } from './lift-camera.ts'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const flush = () => new Promise(r => setTimeout(r, 0))
const err = (status, code) => Object.assign(new Error('x'), { status, data: code ? { code } : {} })
const snap = (o = {}) => ({ id: 'ts_1', rev: 1, ended: false, expires: 0, host: 'Michael', role: 'host', you: null, people: [], order: [], turn: null, turnAt: 0, cls: null, live: {}, board: [], ...o })
const words = {
  t: (s, ...a) => s.replace(/\{(\d)\}/g, (_, i) => String(a[Number(i)])),
  fmtLoad: kg => `${kg} kg`, fmtPerCable: kg => `${kg} kg per cable`, modeName: m => (m === 'echo' ? 'Echo' : 'Old School'), zoneColor: z => (z === 4 ? '#ff9f0a' : null),
}

describe('the channel', () => {
  it('asks, hands on each new revision once, then waits with since; stops on ended', async () => {
    const calls = []
    let answer = snap({ rev: 1 })
    let hold = null
    const get = vi.fn((since, wait) => { calls.push([since, wait]); if (since === answer.rev) return new Promise(r => { hold = r }); return Promise.resolve(answer) })
    const onSnap = vi.fn(), onEnd = vi.fn()
    const ch = createChannel({ get, onSnap, onEnd, wait: 20 })
    await flush(); await flush()
    expect(calls).toEqual([[undefined, 0], [1, 20]])
    expect(onSnap).toHaveBeenCalledTimes(1)
    answer = snap({ rev: 2, turn: 'r1' }); hold(answer)
    await flush(); await flush()
    expect(onSnap).toHaveBeenLastCalledWith(answer)
    answer = snap({ rev: 3, ended: true }); hold(answer)
    await flush(); await flush()
    expect(onEnd).toHaveBeenCalledWith('ended')
    ch.stop()
  })

  it('backs off on no answer, a 5xx or a proxy\'s bare 401/404 and keeps going; stops only when our server says the session is gone', async () => {
    vi.useFakeTimers()
    try {
      const timers = []
      let n = 0
      const get = vi.fn(() => (++n === 1 ? Promise.reject(err(502)) : n === 2 ? Promise.reject(err(404)) : Promise.reject(err(404, 'no-session'))))
      const onEnd = vi.fn()
      createChannel({ get, onSnap: () => {}, onEnd, setTimer: (fn, ms) => { timers.push(ms); return setTimeout(fn, ms) }, clearTimer: h => clearTimeout(h) })
      await vi.advanceTimersByTimeAsync(10)
      expect(timers).toEqual([2000])
      await vi.advanceTimersByTimeAsync(2000)
      expect(timers).toEqual([2000, 4000])
      await vi.advanceTimersByTimeAsync(4000)
      expect(onEnd).toHaveBeenCalledWith('gone')
      expect(get).toHaveBeenCalledTimes(3)
    } finally { vi.useRealTimers() }
    expect(sessionGone(err(401))).toBe(false)
    expect(sessionGone(err(404))).toBe(false)
    expect(sessionGone(err(404, 'no-session'))).toBe(true)
    expect(sessionGone(err(403, 'ended'))).toBe(true)
    expect(sessionGone(err(502))).toBe(false)
    expect(sessionGone(new Error('offline'))).toBe(false)
  })
})

describe('the result queue', () => {
  const mem = () => { const m = new Map(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) } }
  const q1 = { sid: 'ts_1', key: null, result: { id: 'vt_1', at: 1, reps: 8, mode: 'oldSchool' } }

  it('keeps what did not get there, on the device, and sends it again with the same id', async () => {
    const storage = mem()
    const send = vi.fn().mockRejectedValueOnce(err(502)).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true })
    const q = createResultQueue({ storageKey: 'k', send, storage })
    expect(await q.add(q1)).toBe(1)
    expect(JSON.parse(storage.getItem('k'))).toEqual([q1])
    // A new screen (the app closed in between) picks it up.
    const again = createResultQueue({ storageKey: 'k', send, storage })
    expect(again.size).toBe(1)
    expect(await again.flush()).toBe(1)
    expect(await again.flush()).toBe(0)
    expect(send.mock.calls.map(c => c[0].result.id)).toEqual(['vt_1', 'vt_1', 'vt_1'])
    expect(storage.getItem('k')).toBeNull()
  })

  it('drops a result only when our server says it will never take it; a proxy\'s answer keeps it', async () => {
    for (const e of [err(403, 'ended'), err(404, 'no-session'), err(403, 'not-yours'), err(400, 'bad-result'), err(409, 'full')]) {
      const q = createResultQueue({ storageKey: 'k', send: () => Promise.reject(e), storage: mem() })
      expect(await q.add(q1)).toBe(0)
    }
    for (const e of [err(401), err(404), err(403), err(400), err(429, 'rate-limited')]) {
      const q = createResultQueue({ storageKey: 'k', send: () => Promise.reject(e), storage: mem() })
      expect(await q.add(q1)).toBe(1)
    }
    const q = createResultQueue({ storageKey: 'k', send: () => Promise.reject(err(502)), storage: mem() })
    await q.add(q1)
    await q.add(q1) // the same set twice is queued once
    expect(q.size).toBe(1)
    q.dropSession('ts_1')
    expect(q.size).toBe(0)
  })
})

describe('the live sender', () => {
  it('one in flight, the newest wins, the same count is not sent twice, an error is a missed frame', async () => {
    const sent = []
    let done = []
    const s = createLiveSender(l => { sent.push(l); return new Promise((res, rej) => done.push(l?.reps === 2 ? rej : res)) })
    s.push({ reps: 1 }); s.push({ reps: 1 }); s.push({ reps: 2 }); s.push({ reps: 3 })
    expect(sent).toEqual([{ reps: 1 }])
    done.shift()(); await flush(); await flush()
    expect(sent).toEqual([{ reps: 1 }, { reps: 3 }])
    s.push(null)
    done.shift()(); await flush(); await flush()
    expect(sent).toEqual([{ reps: 1 }, { reps: 3 }, null])
  })
})

describe('a finished set as a result', () => {
  it('kg internally, both cables; Echo by its measured load and peak; the heart only when live', () => {
    expect(resultOf({ mode: 'oldSchool', kgPerCable: 12.5, working: 10, target: 10, startedAt: 1000, endedAt: 61000 }, { id: 'vt_a', bpm: 140, zone: 3 }))
      .toEqual({ id: 'vt_a', at: 61000, reps: 10, loadKg: 25, mode: 'oldSchool', bpm: 140, zone: 3, sec: 60 })
    expect(resultOf({ mode: 'echo', kgPerCable: null, working: 6, startedAt: 0, endedAt: 30000, peakKg: 21, avgKg: 15.5 }, { id: 'vt_b' }))
      .toEqual({ id: 'vt_b', at: 30000, reps: 6, loadKg: 31, mode: 'echo', echoPeakKg: 42, sec: 30 })
    expect(resultOf({ mode: 'pump', kgPerCable: 5, working: 12, target: null, startedAt: 0, endedAt: 1 }, { id: 'vt_c', bpm: null }).mode).toBe('justLift')
  })
  it('the studio people: the rotation board, or just you', () => {
    expect(studioOf(null, { id: 'u1', name: 'Michael' })).toEqual([{ ref: 'u1', name: 'Michael' }])
    expect(studioOf([{ id: 'u1', name: 'Michael', status: 'on' }, { id: 'guest:1', name: 'Guest 1', status: 'next' }], { id: 'u1', name: 'M' }))
      .toEqual([{ ref: 'u1', name: 'Michael', status: 'on' }, { ref: 'guest:1', name: 'Guest 1', status: 'next' }])
  })
})

describe('what a snapshot says', () => {
  const people = [{ key: 's1', ref: 'u1', name: 'Michael', where: 'studio' }, { key: 'r1', name: 'Lea', where: 'remote' }, { key: 'r2', name: 'Tim', where: 'remote' }]
  it('your turn only for the remote person whose turn it is, never after the end', () => {
    expect(yourTurn(snap({ role: 'remote', you: 'r1', turn: 'r1' }))).toBe(true)
    expect(yourTurn(snap({ role: 'remote', you: 'r1', turn: 's1' }))).toBe(false)
    expect(yourTurn(snap({ role: 'host', you: null, turn: null }))).toBe(false)
    expect(yourTurn(snap({ role: 'remote', you: 'r1', turn: 'r1', ended: true }))).toBe(false)
    expect(keyOfRef(snap({ people }), 'u1')).toBe('s1')
    expect(keyOfRef(snap({ people }), 'r1')).toBeNull()
  })
  it('who lifts: the turn holder first', () => {
    const s = snap({ people, turn: 'r2', live: { r1: { phase: 'working', reps: 2 }, r2: { phase: 'working', reps: 5 } } })
    expect(lifting(s).person.name).toBe('Tim')
    expect(lifting(snap({ people }))).toBeNull()
  })
  it('the class line', () => {
    expect(classLine({ name: 'Class 12', part: 2, parts: 3, round: 1, rounds: 3, stations: [] }, words.t)).toBe('Class 12 · Circuit 2 of 3 · Round 1 of 3')
    expect(classLine(null, words.t)).toBe('')
  })
})

describe('the TV payload', () => {
  const people = [{ key: 's1', ref: 'u1', name: 'Michael', where: 'studio' }, { key: 'r1', name: 'Lea', where: 'remote' }, { key: 'r2', name: 'Tim', where: 'remote' }, { key: 'r3', name: 'Old', where: 'remote', gone: true }]
  const board = [{ key: 'r1', name: 'Lea', where: 'remote', rank: 1, points: 21, sets: 1, reps: 8, movedKg: 240, echoPeakKg: 42, heartPoints: 6 }]
  it('the coach tile goes with the coach camera: none (off, the default), the strip is only the people at home', () => {
    const tv = tvTogether(snap({ people, turn: 'r1', board }), { localLifting: false, coach: null }, words)
    expect(tv.tiles.map(x => x.role)).toEqual(['partner', 'partner'])
    expect(tvTogether(snap({ people: [] }), { localLifting: false, coach: null }, words).tiles).toEqual([])
  })
  it('between sets: the leaderboard, the coach tile (coach camera on), the people at home as tiles', () => {
    const tv = tvTogether(snap({ people, turn: 'r1', board }), { localLifting: false, coach: 'Michael' }, words)
    expect(tv).toMatchObject({ view: 'board', title: 'Leaderboard', sub: 'Up next: Lea', turn: null })
    expect(tv.tiles).toEqual([{ role: 'coach', name: 'Michael', note: 'Coach' }, { role: 'partner', name: 'Lea', note: 'Up next' }, { role: 'partner', name: 'Tim', note: 'At home' }])
    expect(tv.board).toEqual([{ rank: '1', name: 'Lea', points: '21', reps: '8', moved: '240 kg', echo: '42 kg', heart: '6', home: true }])
  })
  it('someone at home lifts: their turn big (a placeholder where the video goes), the others small', () => {
    const tv = tvTogether(snap({ people, turn: 'r1', live: { r1: { phase: 'working', reps: 4, of: 10, kgPerCable: 12.5, mode: 'oldSchool', bpm: 141, zone: 4 } } }), { localLifting: false, coach: 'Michael' }, words)
    expect(tv.view).toBe('turn')
    expect(tv.title).toBe('{0}’s turn'.replace('{0}', 'Lea'))
    expect(tv.turn).toEqual({ name: 'Lea', big: '4', of: '/ 10', line: 'Reps', kg: '12.5 kg per cable · Old School', heart: { text: '♥ 141', color: '#ff9f0a' } })
    expect(tv.tiles.map(x => [x.role, x.name])).toEqual([['lifter', 'Lea'], ['coach', 'Michael'], ['partner', 'Tim']])
  })
  it('a set on this machine: the TV’s own panel is the lifter, the tiles stay', () => {
    const tv = tvTogether(snap({ people, live: { r1: { phase: 'working', reps: 1 } } }), { localLifting: true, coach: 'Michael' }, words)
    expect(tv.view).toBe('lift')
    expect(tv.tiles[0]).toEqual({ role: 'coach', name: 'Michael', note: 'Coach' })
    expect(tv.tiles[1]).toEqual({ role: 'partner', name: 'Lea', note: 'Reps 1' })
  })
  it('no session, or an ended one: nothing, and the TV draws as before', () => {
    expect(tvTogether(null, { localLifting: false, coach: 'M' }, words)).toBeNull()
    expect(tvTogether(snap({ ended: true }), { localLifting: false, coach: 'M' }, words)).toBeNull()
  })
  it('the TV pusher sends a rebuilt but equal together part once', () => {
    const send = vi.fn()
    const p = createTvPusher(send)
    const base = { active: true, camera: false, facing: 'user', rotation: 'off', big: '0', of: '', line: '', kg: '', mode: '', who: '', phase: 'idle', color: '#fff', setStart: 0, heart: null }
    const make = () => ({ ...base, together: tvTogether(snap({ people, board }), { localLifting: false, coach: 'Michael' }, words) })
    p.push(make()); p.push(make()); p.push(make())
    expect(send).toHaveBeenCalledTimes(1)
    p.push({ ...base, together: null })
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('the together files cannot reach a machine', () => {
  // Beside gate.test.js (no lib/vitruvian import): not the machine hook either, nor the rotation's
  // set functions. What they hear is drawn; what happens on a machine is handed to them.
  for (const f of ['lib/together.ts', 'lib/together-clock.ts', 'components/TogetherSession.jsx', 'components/TogetherHeart.jsx', 'views/TogetherJoin.jsx']) {
    it(f, () => {
      const src = readFileSync(SRC + f, 'utf8')
      const specs = [...src.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2])
      expect(specs.filter(s => /vitruvian|VitruvianMachine|machine-rotation|trainer-tv/i.test(s))).toEqual([])
      expect(src).not.toMatch(/\b(startSet|setStarted|setFinished|changeLive|prepareSet|useVitruvianMachine|navigator\.bluetooth)\b|machine\.(start|stop)|\bconfirm\(/)
    })
  }
})

describe('round 2: waiting, names, most improved', () => {
  const t = (x, ...a) => x.replace(/\{(\d)\}/g, (_, i) => String(a[i]))
  it('a name, or "Studio lifter N" where people at home may not see it', () => {
    expect(displayName({ name: 'Lea' }, t)).toBe('Lea')
    expect(displayName({ name: '', num: 3 }, t)).toBe('Studio lifter 3')
    expect(displayName({ name: '' }, t)).toBe('Studio lifter')
    expect(displayName(null, t)).toBe('')
  })
  it('someone waiting or told "not now" sees no TV part, no turn', () => {
    for (const role of ['waiting', 'declined']) {
      const s = snap({ role, turn: 'r1', you: 'r1' })
      expect(isWaiting(s)).toBe(true)
      expect(yourTurn(s)).toBe(false)
      expect(tvTogether(s, { localLifting: false, coach: 'M' }, words)).toBeNull()
    }
  })
  it('the TV carries both boards, the hidden names as numbers', () => {
    const s = snap({
      people: [{ key: 's1', name: '', num: 1, where: 'studio' }], order: ['s1'], turn: 's1',
      board: [{ key: 's1', name: '', num: 1, where: 'studio', rank: 1, points: 5, sets: 1, reps: 5, movedKg: 0, echoPeakKg: 0, heartPoints: 0 }],
      improved: [{ key: 's1', name: '', num: 1, where: 'studio', rank: 1, sets: 1, improvedPct: -4 }, { key: 'r1', name: 'Lea', where: 'remote', rank: 2, sets: 0, improvedPct: null }],
    })
    const tv = tvTogether(s, { localLifting: false, coach: 'M' }, words)
    expect(tv.board[0].name).toBe('Studio lifter 1')
    expect(tv.sub).toContain('Up next: Studio lifter 1')
    expect(tv.improved).toEqual([{ rank: '1', name: 'Studio lifter 1', pct: '−4 %', sets: '1', home: false }, { rank: '', name: 'Lea', pct: '', sets: '0', home: true }])
    expect(improvedRows(null, words)).toEqual([])
    expect([fmtPct(12), fmtPct(0), fmtPct(null)]).toEqual(['+12 %', '0 %', ''])
  })
  it('a result carries the exercise, and a best only with it', () => {
    const r = { mode: 'oldSchool', kgPerCable: 20, working: 10, startedAt: 0, endedAt: 30000, target: 10 }
    expect(resultOf(r, { id: 'a', exId: '0861', best: 380.04 })).toMatchObject({ exId: '0861', best: 380 })
    expect(resultOf(r, { id: 'a', best: 380 })).not.toHaveProperty('best')
    expect(resultOf(r, { id: 'a', exId: '0861', best: 0 })).not.toHaveProperty('best')
  })
  it('the best set before the session, from your own history', () => {
    const before = new Date(2026, 11, 11, 18, 0).getTime()
    const workouts = [
      { d: '2026-12-01', start: before - 9e8, entries: [{ id: '0861', sets: [{ r: 10, w: 40, done: true }, { r: 12, w: 40, done: true, warmup: true }, { r: 20, w: 40, done: false }] }] },
      { d: '2026-12-11', start: before + 1000, entries: [{ id: '0861', sets: [{ r: 30, w: 40, done: true }] }] },
      { d: '2026-12-05', entries: [{ id: '0861', sets: [{ r: 11, w: 40, done: true }] }, { id: 'other', sets: [{ r: 50, w: 50, done: true }] }] },
    ]
    expect(bestSetWork(workouts, '0861', { before })).toBe(440)
    expect(bestSetWork(workouts, '0861', { before, unit: 'lb' })).toBeCloseTo(199.6, 1)
    expect(bestSetWork(workouts, 'none', { before })).toBeNull()
    expect(bestSetWork(null, '0861', { before })).toBeNull()
  })
})

describe('phase 1b: the clock on the channel, who is where, the TV', () => {
  const t = (x, ...a) => x.replace(/\{(\d)\}/g, (_, i) => String(a[i]))
  it('every answer gives its server time, changed or not', async () => {
    const times = []
    const answers = [snap({ rev: 1, now: 100 }), snap({ rev: 1, now: 200 })]
    let stop
    const ch = createChannel({ get: () => (answers.length ? Promise.resolve(answers.shift()) : new Promise(r => { stop = r })), onSnap: () => {}, onEnd: () => {}, onTime: n => times.push(n) })
    await flush(); await flush()
    expect(times).toEqual([100, 200])
    ch.stop(); stop?.(snap())
  })
  it("who's where, from the names this viewer may see", () => {
    const s = snap({ people: [
      { key: 's1', name: 'Michael', where: 'studio', status: 'on' },
      { key: 's2', name: '', num: 2, where: 'studio', status: 'stations', station: 'Bench', stationIndex: 1 },
      { key: 's3', name: 'Ana', where: 'studio', status: 'next' },
      { key: 's4', name: 'Bo', where: 'studio', status: 'done' },
      { key: 'r1', name: 'Lea', where: 'remote' },
      { key: 'r2', name: 'Gone', where: 'remote', gone: true },
    ] })
    expect(whereRows(s, t)).toEqual([
      { name: 'Michael', at: 'Vitruvian' }, { name: 'Studio lifter 2', at: 'Station 2 · Bench' }, { name: 'Ana', at: 'Up next' }, { name: 'Lea', at: 'At home' },
    ])
    expect(whereRows(snap({ role: 'waiting', people: s.people }), t)).toEqual([])
  })
  it('the TV gets the clock and the round from it, not from the class line', () => {
    const clock = { segs: [{ k: 'work', sec: 45, m: 1, r: 1, name: 'Station 2 · Bench', next: 'Station 3 · Row' }], idx: 0, anchor: 1_000_000, paused: null }
    const off = createOffset({ local: () => 999_000 })
    off.sample(1_000_000, 999_000)
    const cls = { name: 'Class 12', part: 2, parts: 3, round: 1, rounds: 3, stations: [] }
    const tv = tvTogether(snap({ clock, cls }), { localLifting: false, coach: null, offset: off, serverNow: 1_002_000 }, words)
    expect(tv.clock).toMatchObject({ line: 'Station 2 · Bench', next: 'next: Station 3 · Row', big: '0:43', endsAt: 1_044_000, round: 'Round 2 of 2' })
    expect(tv.sub).toBe('Class 12 · Circuit 2 of 3 · Round 2 of 2')
    expect(tvTogether(snap({ cls }), { localLifting: false, coach: null }, words).clock).toBeNull()
  })
})

describe('one code: the studio and home', () => {
  const snap = o => ({ id: 'ts_A', rev: 1, ended: false, expires: 0, host: 'Michael', role: 'host', you: null, people: [], order: [], turn: null, turnAt: 0, cls: null, live: {}, board: [], ...o })
  it('the join says where the joiner is; an older call says nothing (home on the server)', async () => {
    const api = vi.fn(async () => ({ ok: true }))
    const tg = togetherApi(api)
    await tg.join('ABC234', true, 'studio')
    await tg.join('ABC234', true)
    await tg.join('ABC234')
    expect(api.mock.calls.map(([p, o]) => [p, JSON.parse(o.body)])).toEqual([
      ['/api/together/join', { code: 'ABC234', confirm: true, where: 'studio' }],
      ['/api/together/join', { code: 'ABC234', confirm: true }],
      ['/api/together/join', { code: 'ABC234' }],
    ])
  })
  it('the studio joiners as chips: the host only, cleaned, once each, at most 5', () => {
    expect(joinersOf(snap({ joiners: [{ id: 'u7', firstName: 'Sam', unit: 'lb' }] }))).toEqual([{ id: 'u7', firstName: 'Sam', unit: 'lb' }])
    expect(joinersOf(snap({ role: 'remote', joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg' }] }))).toEqual([])
    expect(joinersOf(snap({ role: 'studio', joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg' }] }))).toEqual([])
    expect(joinersOf(snap({ ended: true, joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg' }] }))).toEqual([])
    expect(joinersOf(snap({ joiners: 'nope' }))).toEqual([])
    expect(joinersOf(null)).toEqual([])
    const odd = joinersOf(snap({ joiners: [null, { id: '' }, { id: 'u7', firstName: 'Sam', unit: 'stone', start: true }, { id: 'u7', firstName: 'Again' }, { id: 'u8', firstName: 7 }] }))
    expect(odd).toEqual([{ id: 'u7', firstName: 'Sam', unit: 'kg' }, { id: 'u8', firstName: 'Partner', unit: 'kg' }])
    expect(joinersOf(snap({ joiners: Array.from({ length: 9 }, (_, i) => ({ id: 'u' + i, firstName: 'P' + i, unit: 'kg' })) }))).toHaveLength(5)
  })
  it('someone in the studio gets no "Your turn" (the host’s phone runs their set)', () => {
    const s = snap({ role: 'studio', you: 's2', turn: 's2', people: [{ key: 's2', name: 'Sam', where: 'studio' }], order: ['s2'] })
    expect(yourTurn(s)).toBe(false)
    expect(isWaiting(s)).toBe(false)
  })
})

describe('a studio joiner\'s shared heart rate', () => {
  const T0 = 1_000_000
  const s = (o = {}) => snap({ now: T0, joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg', heart: { bpm: 142, zone: 4, age: 3000 } }, { id: 'u8', firstName: 'Ola', unit: 'lb' }], ...o })
  it('the host sees it for that person only, while it is fresh, the age counting on between answers', () => {
    expect(joinerHeart(s(), 'u7', T0)).toEqual({ bpm: 142, zone: 4 })
    expect(joinerHeart(s(), 'u7', T0 + 16_000)).toEqual({ bpm: 142, zone: 4 })
    expect(joinerHeart(s(), 'u7', T0 + 18_000)).toBeNull() // 21 s old
    expect(joinerHeart(s(), 'u8', T0)).toBeNull()
    expect(joinerHeart(s(), 'u9', T0)).toBeNull()
    expect(joinerHeart(s(), null, T0)).toBeNull()
    // Only the host's answer has joiners; without the server's time there is no age.
    expect(joinerHeart(s({ role: 'studio' }), 'u7', T0)).toBeNull()
    expect(joinerHeart(s({ now: undefined }), 'u7', T0)).toBeNull()
  })
  it('a broken or made-up reading is dropped, the person kept', () => {
    const bad = [{ bpm: 1e9, zone: 4, age: 0 }, { bpm: 120, age: -5 }, 'nope', { bpm: '120', age: 0 }, { bpm: 120 }]
    for (const heart of bad) {
      const j = joinersOf(snap({ now: T0, joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg', heart }] }))
      expect(j).toEqual([{ id: 'u7', firstName: 'Sam', unit: 'kg' }])
    }
    expect(joinersOf(snap({ joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg', heart: { bpm: 120.4, zone: 9, age: 10, start: true } }] }))[0].heart).toEqual({ bpm: 120, age: 10 })
  })
  it('the joiner\'s phone sends a fresh reading with its zone, nothing stale or out of range', () => {
    const zone = b => (b > 140 ? 4 : null)
    expect(heartToSend({ bpm: 150, at: T0 - 1000 }, T0, zone)).toEqual({ bpm: 150, zone: 4 })
    expect(heartToSend({ bpm: 120, at: T0 }, T0, zone)).toEqual({ bpm: 120 })
    expect(heartToSend({ bpm: 150, at: T0 - 25_000 }, T0, zone)).toBeNull()
    expect(heartToSend({ bpm: 20, at: T0 }, T0, zone)).toBeNull()
    expect(heartToSend(null, T0, zone)).toBeNull()
    expect(heartToSend({ bpm: 150, at: T0 }, T0, () => 9)).toEqual({ bpm: 150 })
  })
  it('stops only on our server\'s words that it is over or not theirs', () => {
    expect(['no-session', 'ended', 'not-yours'].map(c => heartStops(err(403, c)))).toEqual([true, true, true])
    expect([err(502), err(403, 'waiting'), err(429, 'rate-limited'), new Error('offline')].map(heartStops)).toEqual([false, false, false, false])
  })
  it('the set\'s heart rate from the readings seen during it', () => {
    expect(hrOfReadings([140, 150, 158])).toEqual({ avg: 149, max: 158 })
    expect(hrOfReadings([])).toBeNull()
    expect(hrOfReadings([NaN, 400])).toBeNull()
  })
  it('the api: the reading, or null to take it back', async () => {
    const api = vi.fn(async () => ({ ok: true }))
    const tg = togetherApi(api)
    await tg.heart('ts_1', { bpm: 130, zone: 3 })
    await tg.heart('ts_1', { bpm: 130 })
    await tg.heart('ts_1', null)
    expect(api.mock.calls.map(([p, o]) => [p, JSON.parse(o.body)])).toEqual([
      ['/api/together/sessions/ts_1/heart', { bpm: 130, zone: 3 }],
      ['/api/together/sessions/ts_1/heart', { bpm: 130 }],
      ['/api/together/sessions/ts_1/heart', { bpm: null }],
    ])
  })
})
