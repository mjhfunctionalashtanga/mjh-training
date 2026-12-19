// @vitest-environment happy-dom
// The live together session on the trainer (docs/dev/partner-session.md), over the fake
// navigator.bluetooth and a fake session server: the host starts one and the studio people go up,
// someone at home sees "Your turn" and starts their own set, each finished set goes to the session
// (and waits out a server that cannot be reached), the leaderboard on the lift view and the TV's
// together part. And the safety rule: nothing the channel brings, or fails to bring, ever reaches the
// machine. Every write to it is in fake.command.landed.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { fakeBluetooth } from '../lib/vitruvian/fake-bluetooth.test-helper.js'
import { SETTINGS_KEY } from '../lib/vitruvian/control.ts'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { api } = await import('../lib/api.js')
const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { default: VitruvianTrainer } = await import('./VitruvianTrainer.jsx')
const { setTrainerTVPlugin } = await import('../lib/trainer-tv.ts')
const { noteWatchHeartRate } = await import('../lib/phone-workout.js')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const HOST = { id: 'u1', name: 'Michael Hall', admin: true }
const LEA = { id: 'u2', name: 'Lea Schmidt' }
const SID = 'ts_AAAAAAAAAAAAAAAA'
const setBluetooth = bt => Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true, writable: true })
const sampleBytes = pos => { const b = new Uint8Array(26); const v = new DataView(b.buffer); v.setInt16(4, pos * 10, true); v.setInt16(10, pos * 10, true); v.setUint16(8, 250, true); v.setUint16(14, 250, true); return b }

const roots = []
let host, fake, box, me, server
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const $ = sel => host.querySelector(sel)
const click = async sel => { await act(async () => { $(sel).click() }); await tick(10) }
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<VitruvianTrainer />) })
  await tick(10)
}
async function connected() { await mount(); await click('[data-connect]'); await tick(100); return fake.command.landed }
const rep = async () => { for (const p of [0, 35, 70, 105, 140, 105, 70, 35, 0]) { box.pos = p; await tick(110) } }
const known = uid => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ capKg: 15, devices: { Vee_TEST1: { sets: 1, lastAt: 1 } }, lifters: { [`Vee_TEST1\n${uid}`]: { sets: 1, lastAt: 1 } } }))

/** The session server, as far as these tests need it: the long poll waits until `publish`. */
function fakeServer() {
  const s = { snap: null, waiters: [], posts: [], fail: null, failPosts: null }
  s.base = (o = {}) => ({ id: SID, rev: 1, ended: false, expires: Date.now() + 3 * 3600000, host: 'Michael', role: 'host', you: null, code: 'ABC234', url: 'http://x/#/together/ABC234', people: [], order: [], turn: null, turnAt: 0, cls: null, live: {}, board: [], ...o })
  s.handle = (path, opts = {}) => {
    const method = opts.method || 'GET'
    const body = opts.body ? JSON.parse(opts.body) : null
    s.posts.push({ path, method, body })
    if (method === 'GET') {
      if (s.fail) return Promise.reject(s.fail)
      const m = /since=(\d+)/.exec(path)
      if (m && Number(m[1]) === s.snap?.rev) return new Promise((res, rej) => s.waiters.push({ res, rej }))
      return Promise.resolve(s.snap)
    }
    if (s.failPosts) return Promise.reject(s.failPosts)
    if (path === '/api/together/sessions') { s.snap = s.base(); return Promise.resolve(s.snap) }
    if (path.endsWith('/people') && body?.studio) {
      const people = body.studio.map((p, i) => ({ key: `s${i + 1}`, ref: p.ref, name: p.name.split(' ')[0], where: 'studio' }))
      s.snap = { ...s.snap, rev: s.snap.rev + 1, people: [...people, ...s.snap.people.filter(p => p.where === 'remote')], order: [...people.map(p => p.key), ...s.snap.order.filter(k => k.startsWith('r'))] }
      return Promise.resolve(s.snap)
    }
    if (path.endsWith('/people') || path.endsWith('/turn')) return Promise.resolve(s.snap)
    return Promise.resolve({ ok: true })
  }
  s.publish = async next => { s.snap = { ...s.snap, ...next, rev: (s.snap?.rev || 0) + 1 }; for (const w of s.waiters.splice(0)) w.res(s.snap); await tick(10) }
  s.failPoll = async e => { for (const w of s.waiters.splice(0)) w.rej(e); await tick(10) }
  s.posted = end => s.posts.filter(p => p.method === 'POST' && p.path.endsWith(end))
  return s
}
const err = (status, code) => Object.assign(new Error('HTTP ' + status), { status, code: code || 'http', data: code ? { code } : {} })

function fakeTV() {
  return {
    status: vi.fn(async () => ({ supported: true, connected: true })),
    update: vi.fn(async () => {}),
    camera: vi.fn(async o => ({ on: !!o.on })),
    startRecording: vi.fn(), stopRecording: vi.fn(), saveRecording: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  }
}

beforeEach(() => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  vi.useFakeTimers()
  box = { pos: 0 }
  fake = fakeBluetooth({ name: 'Vee_TEST1', strict: true, sample: () => sampleBytes(box.pos) })
  setBluetooth(fake.bluetooth)
  me = HOST
  server = fakeServer()
  api.mockReset()
  api.mockImplementation((path, opts) => (String(path).startsWith('/api/together') ? server.handle(path, opts) : Promise.resolve({ user: me })))
  localStorage.clear()
  // The one-time safety notes were accepted (their own tests clear this).
  localStorage.setItem('mjh_vitruvian_safety_v1', '1')
  useStore.setState({ user: HOST })
  useStore.getState().update(s => { s.workouts = []; s.routines = []; s.active = null; s.unit = 'kg' })
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
})
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount())
  setTrainerTVPlugin(null)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setBluetooth(undefined)
})

describe('the host', () => {
  it('the join QR while setting up (owner 2026-12-18): a button to start the session, then the QR, the code and who is in, on the phone and the TV; gone once training starts', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    const landed = await connected()
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    // No live session yet: one button, the join card's (the panel's own Start waits), never started by itself.
    expect($('[data-join-qr="start"]')).not.toBeNull()
    expect($('[data-together-start-session]')).toBeNull()
    expect(server.posted('/api/together/sessions')).toHaveLength(0)
    expect(last().joinQr ?? null).toBeNull()
    await click('[data-join-qr-start]')
    await tick(50)
    expect(server.posted('/api/together/sessions')).toHaveLength(1)
    // The QR is the session's join link, asking for "here in the studio".
    expect($('[data-join-qr]').dataset.joinQr).toBe('ABC234')
    expect($('[data-join-qr-link]').dataset.joinQrLink).toBe('http://x/#/together/ABC234?where=studio')
    expect($('[data-join-qr-code]').textContent).toBe('ABC234')
    expect($('[data-together-code]')).toBeNull()
    expect(last().joinQr).toEqual({ title: 'Scan to log your sets', code: 'ABC234', link: 'http://x/#/together/ABC234?where=studio', names: expect.any(Array) })
    // Someone lets in to the studio shows up by name as they arrive.
    await server.publish({ people: [...server.snap.people, { key: 's2', ref: 'u2', name: 'Lea', where: 'studio' }] })
    expect($('[data-join-qr-names]').textContent).toContain('Lea')
    expect(last().joinQr.names).toContain('Lea')
    // Start training: the card goes, on the phone and the TV; nothing reached the machine.
    const before = landed.length
    if (!$('[data-person="u1"]').getAttribute('aria-pressed').includes('true')) await click('[data-person="u1"]')
    await click('[data-together-start]')
    await tick(50)
    expect($('[data-join-qr]')).toBeNull()
    expect(last().joinQr ?? null).toBeNull()
    expect($('[data-together-code]').dataset.togetherCode).toBe('ABC234')
    expect(landed.slice(before).length).toBe(0)
  }, 20_000)

  it('starts a session in Group: the code, the studio people go up, the board on the lift view and the TV', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    expect(server.posted('/api/together/sessions')).toHaveLength(1)
    // While setting up, the join card shows the code (the panel's own code block waits until training starts).
    expect($('[data-join-qr]').dataset.joinQr).toBe('ABC234')
    // You are the studio: one person, your own ref.
    expect(server.posted('/people')[0].body.studio).toEqual([{ ref: 'u1', name: 'Michael Hall' }])
    // Lea joins from home and lifts once; the board comes with the snapshot.
    await server.publish({
      people: [...server.snap.people, { key: 'r1', name: 'Lea', where: 'remote' }], order: ['s1', 'r1'], turn: 'r1',
      board: [{ key: 'r1', name: 'Lea', where: 'remote', rank: 1, points: 21, sets: 1, reps: 8, movedKg: 240, echoPeakKg: 42, heartPoints: 6 },
        { key: 's1', name: 'Michael', where: 'studio', rank: 2, points: 0, sets: 0, reps: 0, movedKg: 0, echoPeakKg: 0, heartPoints: 0 }],
    })
    expect($('[data-together-board] [data-board-key="r1"] [data-points]').textContent).toBe('21')
    expect($('[data-turn="r1"]').textContent).toBe('Lea’s turn, at home')
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    // Between sets: the leaderboard, the coach tile, Lea's tile.
    expect(last().together).toMatchObject({ view: 'board', title: 'Leaderboard', sub: 'Up next: Lea' })
    // The coach camera is off by default: no coach tile, only Lea's.
    expect(last().together.tiles.map(x => [x.role, x.name])).toEqual([['partner', 'Lea']])
    expect(last().together.board[0]).toMatchObject({ rank: '1', name: 'Lea', points: '21', moved: '240 kg', home: true })
    // Lea lifts at home: her turn big on the TV, from the channel, with the lifter tile's placeholder.
    await server.publish({ live: { r1: { phase: 'working', reps: 4, of: 10, kgPerCable: 12.5, mode: 'oldSchool', bpm: 141, zone: 4 } } })
    expect(last().together).toMatchObject({ view: 'turn', title: 'Lea’s turn', turn: { name: 'Lea', big: '4', of: '/ 10', kg: '12.5 kg per cable · Old School', heart: { text: '♥ 141', color: '#ff9f0a' } } })
    expect(last().together.tiles.map(x => x.role)).toEqual(['lifter'])
    // The same snapshot again pushes nothing new to the TV.
    const n = tv.update.mock.calls.length
    await server.publish({})
    expect(tv.update.mock.calls.length).toBe(n)
  }, 20_000)

  it('someone asks to join: "Let in" and "Not now" on the lift view; the name switch; both boards on the TV', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    const landed = await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    const before = landed.length
    await server.publish({ waiting: [{ wk: 'w1', name: 'Lea', at: 1 }, { wk: 'w2', name: 'Tim', at: 2 }] })
    expect($('[data-together-waiting]').textContent).toContain('Lea wants to join from home')
    await click('[data-together-admit="w1"]')
    await click('[data-together-decline="w2"]')
    expect(server.posted('/admit').map(p => p.body)).toEqual([{ wk: 'w1', admit: true }, { wk: 'w2', admit: false }])
    // The host's own yes for a studio name: kept on this device, sent with the studio people.
    await server.publish({ waiting: [], people: [{ key: 's1', ref: 'u1', name: 'Michael', where: 'studio', num: 1, nameShown: false }] })
    expect($('[data-name-shown]').dataset.nameShown).toBe('0')
    await click('[data-name-toggle="u1"]')
    await tick(50)
    expect(server.posted('/people').at(-1).body.studio).toEqual([{ ref: 'u1', name: 'Michael Hall', nameOk: true }])
    expect(JSON.parse(localStorage.getItem('mjh_together_names_v1'))).toEqual({ sid: SID, ok: { u1: true } })
    // Both boards: tabs on the screen, both on the TV.
    await server.publish({
      board: [{ key: 's1', name: 'Michael', where: 'studio', num: 1, rank: 1, points: 10, sets: 1, reps: 10, movedKg: 0, echoPeakKg: 0, heartPoints: 0 }],
      improved: [{ key: 's1', name: 'Michael', where: 'studio', num: 1, rank: 1, sets: 1, improvedPct: 12 }],
    })
    expect($('[data-together-board]').dataset.togetherBoard).toBe('work')
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    expect(last().together.improved).toEqual([{ rank: '1', name: 'Michael', pct: '+12 %', sets: '1', home: false }])
    expect(last().together.heads).toMatchObject({ work: 'Most work', improved: 'Most improved' })
    // None of it wrote to the machine.
    expect(landed.length).toBe(before)
    // The host's yes is for this session only: ending it forgets it, and the next one starts without.
    await click('[data-together-leave]')
    expect(localStorage.getItem('mjh_together_names_v1')).toBeNull()
    localStorage.setItem('mjh_together_names_v1', JSON.stringify({ sid: 'ts_OLDOLDOLDOLDOLDO', ok: { u1: true } }))
    await click('[data-join-qr-start]')
    await tick(50)
    expect(server.posted('/people').at(-1).body.studio).toEqual([{ ref: 'u1', name: 'Michael Hall' }])
  }, 20_000)

  it('the host: Start the clock needs a class; Pause, Resume, Skip and Stop go to the session', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const landed = await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    const before = landed.length
    expect($('[data-clock-start]').disabled).toBe(true)
    expect(host.textContent).toContain('Pick a class in Group to run its clock for everyone.')
    const segs = [{ k: 'work', sec: 45, m: 0, r: 0, name: 'Station 1 · Bench', next: '' }]
    await server.publish({ now: Date.now(), clock: { segs, idx: 0, anchor: Date.now(), paused: null } })
    await click('[data-clock-pause]')
    await server.publish({ now: Date.now(), clock: { segs, idx: 0, anchor: Date.now(), paused: 1000 } })
    await click('[data-clock-resume]')
    await click('[data-clock-skip]')
    await click('[data-clock-stop]')
    expect(server.posted('/clock').map(p => p.body.action)).toEqual(['pause', 'resume', 'skip', 'stop'])
    expect(landed.length).toBe(before)
  }, 20_000)

  it('a set on the studio machine: the live count goes up, then the result (kg internally), and the TV shows the set itself', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    await click('[data-start]')
    await tick(3100)
    const liveSent = server.posted('/live')
    expect(liveSent.length).toBeGreaterThan(0)
    expect(liveSent[liveSent.length - 1].body).toMatchObject({ key: 's1', live: { phase: 'calibrating', warmup: true, of: 3, kgPerCable: 5, mode: 'oldSchool' } })
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    expect(last().together.view).toBe('lift')
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    const res = server.posted('/results')
    expect(res).toHaveLength(1)
    expect(res[0].body).toMatchObject({ key: 's1', result: { reps: target, loadKg: 10, mode: 'oldSchool' } })
    expect(res[0].body.result.id).toMatch(/^vt_/)
    expect(server.posted('/live').pop().body.live).toBeNull()
  }, 30_000)
})

// One button, one code (owner, 2026-12-11): someone who says "I'm here in the studio" and is let in
// takes turns on the host's machine, and their sets go into THEIR history through the live session
// (the old partner session's write). The snapshot only offers them as a chip.
// Owner, 2026-12-11: in Group, who is lifting comes first ("you set up who's lifting first, then put
// in the weights"): Live session and Train together right under the way switch and the connection
// line, then the class, the exercise and the weights. Quick and Solo, and a set, keep their view.
describe('Group: the people first, then the set', () => {
  const order = (...sels) => {
    const all = [...host.querySelectorAll('*')]
    return sels.map(sel => all.indexOf($(sel)))
  }
  it('Live session, then Train together, then the set section; not in Quick or Solo; not during a set', async () => {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    await connected()
    const [status, live, together, set] = order('.vt-status', '[data-together-setup]', '[data-together]', '[data-kg]')
    expect(status).toBeGreaterThanOrEqual(0)
    expect(status < live && live < together && together < set).toBe(true)
    // With a session, the code and Let in are still first, then Train together, then the set.
    await click('[data-join-qr-start]')
    await tick(50)
    await server.publish({ waiting: [{ wk: 'w1', name: 'Sam', at: 1, where: 'studio' }] })
    const [code, letIn, together2, set2] = order('[data-together-code]', '[data-together-admit="w1"]', '[data-together]', '[data-kg]')
    expect(code < letIn && letIn < together2 && together2 < set2).toBe(true)
    expect(host.querySelectorAll('[data-together-admit="w1"]')).toHaveLength(1)
    // Quick and Solo: no people block.
    await click('[data-way="quick"]')
    expect($('[data-people-first]')).toBeNull()
    expect($('[data-together]')).toBeNull()
    await click('[data-way="solo"]')
    expect($('[data-people-first]')).toBeNull()
    // During a set (and its countdown) the set view is as it was: no people block above it.
    await click('[data-way="group"]')
    expect($('[data-people-first]')).not.toBeNull()
    await click('[data-start]')
    expect($('[data-countdown]')).not.toBeNull()
    expect($('[data-people-first]')).toBeNull()
    await tick(3100)
    expect($('[data-live]')).not.toBeNull()
    expect($('[data-people-first]')).toBeNull()
    expect($('[data-together]')).toBeNull()
  }, 30_000)
})

describe('one code: someone here in the studio', () => {
  const SAM = { id: 'u7', firstName: 'Sam', unit: 'kg' }
  async function hostIt() {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const landed = await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    return landed
  }

  it('asks in the studio, is let in, becomes a chip already picked; the rotation has them; their set goes to their history, host only, by their id', async () => {
    const landed = await hostIt()
    // No old partner button: the session's code is the one code.
    expect($('[data-partner-start]')).toBeNull()
    expect($('[data-join-qr]').dataset.joinQr).toBe('ABC234')
    const before = landed.length
    await server.publish({ waiting: [{ wk: 'w1', name: 'Sam', at: 1, where: 'studio' }, { wk: 'w2', name: 'Lea', at: 2, where: 'home' }] })
    expect($('[data-waiting-wk="w1"] [data-waiting-where]').textContent).toBe('Sam wants to join in the studio')
    expect($('[data-waiting-wk="w2"] [data-waiting-where]').textContent).toBe('Lea wants to join from home')
    await click('[data-together-admit="w1"]')
    expect(server.posted('/admit').map(p => p.body)).toEqual([{ wk: 'w1', admit: true }])
    // Let in: the host's answer lists them; the setup offers a chip, picked for the next start.
    await server.publish({ waiting: [{ wk: 'w2', name: 'Lea', at: 2, where: 'home' }], joiners: [SAM] })
    expect($('[data-person="u7"]').textContent).toBe('Sam')
    expect($('[data-person="u7"]').getAttribute('aria-pressed')).toBe('true')
    expect(landed.length).toBe(before) // a chip, nothing else
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    await tick(50)
    // The rotation's people go up as the studio people, Sam by the id the session knows him by.
    expect(server.posted('/people').at(-1).body.studio.map(p => p.ref)).toEqual(['u7'])
    // A snapshot that drops him mid-rotation changes nothing on this machine or in the rotation.
    await server.publish({ joiners: [] })
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    await server.publish({ joiners: [SAM] })
    await click('[data-start]')
    await tick(3100)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    const saved = server.posted('/workouts')
    expect(saved).toHaveLength(1)
    expect(saved[0].path).toBe(`/api/together/sessions/${SID}/workouts`)
    expect(saved[0].body.uid).toBe('u7')
    expect(saved[0].body.workout.entries[0].sets[0]).toMatchObject({ w: 10, r: target, src: 'vitruvian' })
    expect($('[data-line="ok"]').textContent).toBe('Saved for Sam')
    // Not into the host's own history, and through no other route.
    expect(useStore.getState().S.active).toBeNull()
    expect(useStore.getState().S.workouts).toHaveLength(0)
    expect(api.mock.calls.some(([p]) => String(p).includes('/api/partner/') || String(p).includes('/api/trainer/'))).toBe(false)
    // The session board gets his result under his studio key.
    expect(server.posted('/results').at(-1).body).toMatchObject({ key: 's1', result: { reps: target } })
  }, 30_000)

  it('Sam shares his heart rate: his live count, his result and his history get HIS bpm and zone, never this phone\'s', async () => {
    const landed = await hostIt()
    // This phone's own wearer is at 99: that is never shown or sent under Sam's name.
    noteWatchHeartRate({ bpm: 99, at: Date.now() })
    const heart = bpm => ({ joiners: [{ ...SAM, heart: { bpm, zone: 4, age: 500 } }], now: Date.now() })
    await server.publish(heart(142))
    await click('[data-together-start]')
    await tick(50)
    const before = landed.length
    await click('[data-start]')
    await tick(3100)
    await server.publish(heart(150))
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target - 1; i++) await rep()
    await server.publish(heart(158))
    await rep()
    await tick(50)
    const lives = server.posted('/live').map(p => p.body.live).filter(Boolean)
    expect(lives.some(l => l.bpm === 150 && l.zone === 4)).toBe(true)
    expect(lives.some(l => l.bpm === 99)).toBe(false)
    expect(server.posted('/results').at(-1).body).toMatchObject({ key: 's1', result: { bpm: 158, zone: 4 } })
    const set = server.posted('/workouts').at(-1).body.workout.entries[0].sets[0]
    expect(set.hr).toEqual({ avg: 150, max: 158 })
    // A reading that goes stale (20 s without a new one) is no longer shown for him.
    await tick(25_000)
    expect(JSON.stringify(server.posted('/live').at(-1)?.body.live ?? null)).not.toMatch(/"bpm":99/)
    expect(landed.length).toBeGreaterThan(before) // his set ran on the machine as any set does
  }, 40_000)

  it('Sam without a shared heart rate: no bpm for him, not even this phone\'s', async () => {
    await hostIt()
    noteWatchHeartRate({ bpm: 99, at: Date.now() })
    await server.publish({ joiners: [SAM], now: Date.now() })
    await click('[data-together-start]')
    await tick(50)
    await click('[data-start]')
    await tick(3100)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    expect(server.posted('/live').some(p => p.body.live?.bpm)).toBe(false)
    expect(server.posted('/results').at(-1).body.result.bpm).toBeUndefined()
    expect(server.posted('/workouts').at(-1).body.workout.entries[0].sets[0].hr).toBeUndefined()
  }, 30_000)

  it('a guest on the machine: no heart at all (this phone\'s reading is the host\'s); the host\'s own set keeps it', async () => {
    await hostIt()
    noteWatchHeartRate({ bpm: 99, at: Date.now() })
    await server.publish({ now: Date.now() })
    // The host alone first: their own set carries this phone's reading, as always.
    await click('[data-start]')
    await tick(3100)
    let target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    expect(server.posted('/results').at(-1).body.result.bpm).toBe(99)
    const lives = server.posted('/live').length
    const results = server.posted('/results').length
    // Now only a guest on the machine.
    noteWatchHeartRate({ bpm: 101, at: Date.now() })
    await click('[data-add-guest]')
    if ($('[data-person="u1"]')?.getAttribute('aria-pressed') === 'true') await click('[data-person="u1"]')
    await click('[data-together-start]')
    await tick(50)
    expect($('[data-on-now]').textContent).toMatch(/Guest/)
    await click('[data-start]')
    await tick(3100)
    target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    const guestLives = server.posted('/live').slice(lives).map(p => p.body.live).filter(Boolean)
    expect(guestLives.length).toBeGreaterThan(0)
    expect(guestLives.some(l => l.bpm || l.zone)).toBe(false)
    const guestResults = server.posted('/results').slice(results)
    expect(guestResults.length).toBeGreaterThan(0)
    expect(guestResults.some(r => r.body.result.bpm || r.body.result.zone)).toBe(false)
  }, 40_000)

  it('someone who leaves before the start is unpicked; the chips are only ever offered, never started', async () => {
    const landed = await hostIt()
    const before = landed.length
    await server.publish({ joiners: [SAM, { id: 'u8', firstName: 'Ola', unit: 'lb' }] })
    expect($('[data-person="u8"]').getAttribute('aria-pressed')).toBe('true')
    await server.publish({ joiners: [SAM] })
    expect($('[data-person="u8"]')).toBeNull()
    expect($('[data-person="u7"]').getAttribute('aria-pressed')).toBe('true')
    // The host may untick him; a later snapshot does not pick him again.
    await click('[data-person="u7"]')
    await server.publish({ joiners: [SAM], rev: 99 })
    expect($('[data-person="u7"]').getAttribute('aria-pressed')).toBe('false')
    expect($('[data-on-now]')).toBeNull()
    expect(landed.length).toBe(before)
  }, 20_000)

  it('a plain signed-in host (not an admin, no switch since 2026-12-12): a 502 on the history write keeps the set on this phone and sends it again with the same id; joiners changing mid-set write nothing to the machine', async () => {
    me = { id: 'u5', name: 'Hana Host' }
    useStore.setState({ user: me })
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u5')
    const landed = await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    await server.publish({ joiners: [SAM] })
    expect($('[data-person="u7"]').getAttribute('aria-pressed')).toBe('true')
    await click('[data-together-start]')
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    await tick(50)
    server.failPosts = err(502)
    await click('[data-start]')
    await tick(3100)
    const during = landed.slice()
    // Mid-set: he vanishes, comes back, someone else appears; the machine hears none of it.
    await server.publish({ joiners: [] })
    await rep()
    await server.publish({ joiners: [SAM, { id: 'u8', firstName: 'Ola', unit: 'lb' }] })
    await rep()
    await server.publish({ joiners: [SAM] })
    expect(landed).toEqual(during)
    expect($('[data-on-now]').textContent).toBe('On now: Sam')
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 1 + target; i++) await rep()
    await tick(50)
    // The set finished; its history write failed and waits on this phone with the session's id.
    expect($('[data-live]')).toBeNull()
    const first = server.posted('/workouts')
    expect(first).toHaveLength(1)
    const kept = JSON.parse(localStorage.getItem('mjh_vitruvian_outbox_v1:u5'))
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ kind: 'partner', personId: 'u7', sid: SID })
    // The server is back: the same set, the same id, once more, and the outbox is empty.
    server.failPosts = null
    await tick(36_000) // 30 s after a 5xx, on the outbox's 5 s tick
    const all = server.posted('/workouts')
    expect(all.length).toBeGreaterThan(1)
    expect(new Set(all.map(p => p.body.workout.id)).size).toBe(1)
    expect(all.every(p => p.body.uid === 'u7')).toBe(true)
    expect(localStorage.getItem('mjh_vitruvian_outbox_v1:u5')).toBeNull()
    expect($('[data-line="ok"]').textContent).toBe('Saved for Sam')
  }, 60_000)

  it('a set kept from an old partner session (a ps_ id) is not sent anywhere', async () => {
    localStorage.setItem('mjh_vitruvian_outbox_v1:u1', JSON.stringify([{ kind: 'partner', personId: 'f1', name: 'Sam', sid: 'ps_abcdefghijklmnop', workout: { id: 'vt_old', d: '2026-12-10', entries: [] } }]))
    await hostIt()
    await tick(20_000)
    expect(api.mock.calls.some(([p]) => String(p).includes('/api/partner/'))).toBe(false)
    expect(server.posted('/workouts')).toHaveLength(0)
  }, 30_000)
})

describe('someone at home', () => {
  it('joins with a code in Group: whose session and what others see first, waits for the host, then in', async () => {
    me = LEA
    useStore.setState({ user: LEA })
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    await mount()
    const input = $('[data-together-code]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'abc 234')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Until the host lets her in, her answer has nothing of the class.
    server.snap = server.base({ role: 'waiting', code: undefined, url: undefined, improved: [] })
    const joinAnswers = [{ ok: true, joined: false, host: 'Michael' }, { ok: true, joined: false, waiting: true, id: SID, host: 'Michael' }]
    const handle = server.handle
    server.handle = (path, opts) => (path === '/api/together/join' ? (server.posts.push({ path, method: 'POST', body: JSON.parse(opts.body) }), Promise.resolve(joinAnswers.shift())) : handle(path, opts))
    await click('[data-together-check]')
    // One code (2026-12-11): first where she is; Join waits for the answer.
    expect($('[data-together-join]').disabled).toBe(true)
    expect($('[data-consent-where]')).toBeNull()
    await click('[data-join-where-pick="home"]')
    expect($('[data-together-consent]').textContent).toContain('Your first name, your set stats, your live count and your heart rate show to everyone in Michael’s session')
    expect(server.posted('/join').map(p => p.body)).toEqual([{ code: 'ABC234' }])
    await click('[data-together-join]')
    await tick(50)
    expect(server.posted('/join')[1].body).toEqual({ code: 'ABC234', confirm: true, where: 'home' })
    expect(JSON.parse(localStorage.getItem('mjh_together_joined_v1:u2'))).toMatchObject({ id: SID, role: 'remote', code: 'ABC234' })
    expect($('[data-together-session="waiting"]').textContent).toContain('Waiting for Michael to let you in.')
    expect($('[data-your-turn]')).toBeNull()
    expect($('[data-together-board]')).toBeNull()
    // "Not now": she may ask again with the same code.
    await server.publish({ role: 'declined' })
    expect($('[data-together-session="declined"]').textContent).toContain('Michael said not now.')
    await click('[data-together-ask-again]')
    expect(server.posted('/join')[2].body).toEqual({ code: 'ABC234', confirm: true, where: 'home' })
    // The host lets her in: the channel brings the class.
    await server.publish({ role: 'remote', you: 'r1', people: [{ key: 'r1', name: 'Lea', where: 'remote' }], order: ['r1'], turn: 'r1' })
    expect($('[data-together-session="remote"]')).not.toBeNull()
    expect($('[data-your-turn]')).not.toBeNull()
    // Leaving: out of the session on the server and on this device.
    await click('[data-together-leave]')
    expect(server.posted('/leave')).toHaveLength(1)
    expect(localStorage.getItem('mjh_together_joined_v1:u2')).toBeNull()
    expect($('[data-your-turn]')).toBeNull()
  }, 20_000)

  it('a studio lifter without consent is "Studio lifter N" to her, on the turn line and both boards', async () => {
    me = LEA
    useStore.setState({ user: LEA })
    localStorage.setItem('mjh_together_joined_v1:u2', JSON.stringify({ id: SID, role: 'remote' }))
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    server.snap = server.base({
      role: 'remote', you: 'r1', code: undefined, url: undefined,
      people: [{ key: 's1', name: 'Michael', where: 'studio', num: 1 }, { key: 's2', name: '', where: 'studio', num: 2 }, { key: 'r1', name: 'Lea', where: 'remote' }],
      order: ['s1', 's2', 'r1'], turn: 's2',
      board: [{ key: 's2', name: '', num: 2, where: 'studio', rank: 1, points: 20, sets: 1, reps: 10, movedKg: 400, echoPeakKg: 0, heartPoints: 0 }],
      improved: [{ key: 's2', name: '', num: 2, where: 'studio', rank: 1, sets: 1, improvedPct: 12 }],
    })
    await mount()
    expect($('[data-turn="s2"]').textContent).toBe('Studio lifter 2’s turn')
    expect($('[data-order-key="s2"]').textContent).toContain('Studio lifter 2')
    expect(host.textContent).not.toMatch(/undefined/)
  }, 20_000)

  it('the shared clock: counts on her phone and her TV by itself, through a step and an outage, and resyncs', async () => {
    me = LEA
    useStore.setState({ user: LEA })
    localStorage.setItem('mjh_together_joined_v1:u2', JSON.stringify({ id: SID, role: 'remote' }))
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    const tv = fakeTV()
    setTrainerTVPlugin(tv)
    const t0 = Date.now()
    const segs = [{ k: 'work', sec: 10, m: 0, r: 0, name: 'Station 1 · Bench', next: 'Station 2 · Row' }, { k: 'rest', sec: 5, m: 1, r: 0, name: 'Rest', next: 'Station 2 · Row' }, { k: 'work', sec: 30, m: 1, r: 0, name: 'Station 2 · Row', next: '' }]
    server.snap = server.base({
      role: 'remote', you: 'r1', code: undefined, url: undefined, now: t0,
      people: [{ key: 's1', name: 'Michael', where: 'studio', status: 'on' }, { key: 'r1', name: 'Lea', where: 'remote' }], order: ['s1', 'r1'], turn: 's1',
      clock: { segs, idx: 0, anchor: t0, paused: null },
    })
    const landed = await connected()
    const before = landed.length
    const last = () => tv.update.mock.calls[tv.update.mock.calls.length - 1][0]
    expect($('[data-clock-time]').textContent).toBe('0:10')
    expect($('[data-clock-line]').textContent).toBe('Station 1 · Bench')
    expect(last().together.clock).toMatchObject({ line: 'Station 1 · Bench', next: 'next: Station 2 · Row' })
    expect(last().together.where).toEqual([{ name: 'Michael', at: 'Vitruvian' }, { name: 'Lea', at: 'At home' }])
    // No snapshot comes: the phone counts down, and the step ends on time on the phone and the TV.
    await tick(4000)
    expect($('[data-clock-time]').textContent).toBe('0:06')
    const pushes = tv.update.mock.calls.length
    await tick(6100)
    expect($('[data-clock-line]').textContent).toBe('Rest')
    expect(last().together.clock).toMatchObject({ line: 'Rest', phase: 'rest' })
    expect(tv.update.mock.calls.length).toBeGreaterThan(pushes)
    // The server goes away: still counting from the last clock it had.
    await server.failPoll(err(502))
    server.fail = err(502)
    await tick(5000)
    expect($('[data-clock-line]').textContent).toBe('Station 2 · Row')
    expect($('[data-clock-time]').textContent).toBe('0:30')
    // Back: the host skipped meanwhile; the next answer puts every screen where the server is.
    server.fail = null
    server.snap = { ...server.snap, rev: server.snap.rev + 1, now: Date.now(), clock: { segs, idx: 2, anchor: Date.now() - 4_000, paused: null } }
    // The next poll goes after the back-off (16 s here): 20 s into the 30 s step by then.
    await tick(16_100)
    expect($('[data-clock-time]').textContent).toBe('0:10')
    // Paused by the host: held.
    await server.publish({ now: Date.now(), clock: { segs, idx: 2, anchor: 0, paused: 25_000 } })
    await tick(3000)
    expect($('[data-clock-time]').textContent).toBe('0:05')
    expect($('[data-together-clock]').dataset.togetherClock).toBe('paused')
    expect(last().together.clock).toMatchObject({ paused: true, endsAt: 0, big: '0:05' })
    // She has no clock buttons; nothing of it reached the machine.
    expect($('[data-clock-controls]')).toBeNull()
    expect(landed.length).toBe(before)
  }, 30_000)

  const joinedAsLea = () => {
    me = LEA
    useStore.setState({ user: LEA })
    known('u2')
    localStorage.setItem('mjh_together_joined_v1:u2', JSON.stringify({ id: SID, role: 'remote' }))
    server.snap = server.base({ role: 'remote', you: 'r1', code: undefined, url: undefined, people: [{ key: 's1', name: 'Michael', where: 'studio' }, { key: 'r1', name: 'Lea', where: 'remote' }], order: ['s1', 'r1'], turn: 's1' })
  }

  it('sees whose turn it is, then "Your turn", and starts the set herself; nothing is sent to the machine before that', async () => {
    joinedAsLea()
    const landed = await connected()
    const atConnect = landed.length
    expect($('[data-turn="s1"]').textContent).toBe('Michael’s turn')
    expect($('[data-your-turn]')).toBeNull()
    await server.publish({ turn: 'r1' })
    expect($('[data-your-turn]').textContent).toContain('Your turn')
    // No sheet over STOP, no countdown, no frame: the prompt is words.
    expect(useUI.getState().sheets).toHaveLength(0)
    expect($('[data-countdown]')).toBeNull()
    await tick(10_000)
    expect(landed).toHaveLength(atConnect)
    // Her own tap starts her own set on her own machine, through the full flow.
    await click('[data-start]')
    await tick(3100)
    expect(landed.length).toBeGreaterThan(atConnect)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    const res = server.posted('/results')
    expect(res).toHaveLength(1)
    expect(res[0].body.key).toBeUndefined() // posted as herself; the server decides the key
    expect(res[0].body.result).toMatchObject({ reps: target, loadKg: 10 })
    // And into her own history as always.
    const A = useStore.getState().S.active
    expect(A.entries[0].sets[0]).toMatchObject({ r: target, done: true })
  }, 30_000)

  it('a result that cannot be sent waits on this device and goes again with the same id', async () => {
    joinedAsLea()
    await connected()
    server.failPosts = err(502)
    await click('[data-start]')
    await tick(3100)
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < 3 + target; i++) await rep()
    await tick(50)
    const first = server.posted('/results')
    expect(first.length).toBeGreaterThan(0)
    const kept = JSON.parse(localStorage.getItem('mjh_together_results_v1:u2'))
    expect(kept).toHaveLength(1)
    // The set itself is logged regardless.
    expect(useStore.getState().S.active.entries[0].sets).toHaveLength(1)
    server.failPosts = null
    await tick(16_000)
    const all = server.posted('/results')
    expect(new Set(all.map(p => p.body.result.id)).size).toBe(1)
    expect(localStorage.getItem('mjh_together_results_v1:u2')).toBeNull()
  }, 30_000)
})

describe('safety: nothing from the channel reaches the machine', () => {
  // What a hostile or broken channel could bring: commands that do not exist, someone else's turn,
  // a live count with a heavy weight, an ended session; and every way a poll can fail.
  const hostile = [
    { turn: 's1', command: 'start', start: true, stop: true, kgPerCable: 100, mode: 'echo' },
    { turn: 'r1', live: { s1: { phase: 'working', reps: 99, kgPerCable: 100, mode: 'echo' }, r1: { phase: 'countdown', reps: 0 } } },
    { people: [{ key: 's1', ref: 'u1', name: 'Michael', where: 'studio', start: true }], order: ['s1'], turn: 's1', cls: { name: 'X', part: 9, parts: 1, round: 1, rounds: 1, stations: [] } },
    { board: [{ key: 's1', name: 'Michael', rank: 1, points: 1e9, sets: 1, reps: 1e6, movedKg: 1e9, echoPeakKg: 1e9, heartPoints: 1e9 }] },
    // Someone asks to join, is let in, is told "not now"; both boards; a name hidden.
    { waiting: [{ wk: 'w1', name: 'Tim', at: 1, start: true }] },
    { waiting: [], people: [{ key: 's1', ref: 'u1', name: '', num: 1, where: 'studio' }, { key: 'r9', name: 'Tim', where: 'remote', start: true }], order: ['s1', 'r9'], turn: 'r9' },
    { role: 'declined', waiting: [{ wk: 'w2', name: 'Fa', at: 2 }] },
    { role: 'host', improved: [{ key: 's1', name: '', num: 1, where: 'studio', rank: 1, sets: 1, improvedPct: 1e9 }], board: [{ key: 'r9', name: 'Tim', where: 'remote', rank: 1, points: 5, sets: 1, reps: 5, movedKg: 0, echoPeakKg: 0, heartPoints: 0 }] },
    // Clocks: a step ending now, a huge one, a negative one, paused, an anchor far off, a server time far off.
    { now: Date.now(), clock: { segs: [{ k: 'work', sec: 1, m: 0, r: 0, name: 'Start', next: 'start' }, { k: 'work', sec: 1, m: 0, r: 0, name: 'STOP', next: '' }], idx: 0, anchor: Date.now(), paused: null, start: true } },
    { now: 1e15, clock: { segs: [{ k: 'work', sec: 1e12, m: 0, r: 0, name: 'x', next: '' }], idx: 0, anchor: -1e15, paused: null } },
    { now: -5, clock: { segs: [{ k: 'rest', sec: -30, m: -1, r: -1, name: '', next: '' }], idx: 7, anchor: 1e18, paused: -100 } },
    { clock: { segs: [{ k: 'work', sec: null, m: 0, r: 0, name: 'open', next: '' }], idx: 0, anchor: 0, paused: null } },
    { clock: null },
    // One code: people let in to the studio, made up, broken, vanishing (the chips change; nothing else).
    { joiners: [{ id: 'u7', firstName: 'Sam', unit: 'stone', start: true, kgPerCable: 100 }, { id: '', firstName: 'x' }, null, { id: 'u7' }, { id: 'u9', firstName: 1e9 }] },
    { waiting: [{ wk: 'w3', name: 'Sam', at: 3, where: 'studio', start: true }], joiners: 'nope' },
    { role: 'studio', you: 's1', joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg' }] },
    { role: 'host', joiners: [] },
    // A shared heart rate, made up and broken: display only, whatever it says.
    { now: Date.now(), joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg', heart: { bpm: 1e9, zone: 99, age: -5, start: true, stop: true } }] },
    { now: 'x', joiners: [{ id: 'u7', firstName: 'Sam', unit: 'kg', heart: 'nope' }, { id: 'u1', firstName: 'Michael', heart: { bpm: 200, zone: 5, age: 0, kgPerCable: 100 } }] },
    { role: 'host', joiners: [] },
  ]
  // Failures a live channel survives (a redeploy's 502, a proxy's bare 401 or 404, no answer); the
  // last one is our server saying the session is gone, which stops the channel and nothing else.
  const survivable = [err(502), err(401), err(404), Object.assign(new Error('offline'), { code: 'offline' })]
  const polls = () => server.posts.filter(p => p.method === 'GET').length

  async function hostWithSession() {
    localStorage.setItem('mjh_vitruvian_way_v1', 'group')
    known('u1')
    const landed = await connected()
    await click('[data-join-qr-start]')
    await tick(50)
    return landed
  }
  /** One failure to the poll that is waiting right now; `pass` moves the time past the 2 s back-off. */
  async function fail(e, pass) {
    expect(server.waiters).toHaveLength(1) // a live channel is waiting
    const n = polls()
    await server.failPoll(e)
    await pass()
    expect(polls()).toBeGreaterThan(n) // it asked again
    await server.publish({}) // and the next answer gets through (the back-off starts over)
  }

  it('idle: no message and no failure writes a frame, and the screen and link stay', async () => {
    const landed = await hostWithSession()
    const before = landed.slice()
    for (const m of hostile) await server.publish(m)
    for (const e of survivable) await fail(e, () => tick(2100))
    expect(server.waiters).toHaveLength(1)
    await server.failPoll(err(404, 'no-session'))
    await tick(31_000)
    expect(server.waiters).toHaveLength(0) // stopped
    expect($('[data-together-ended]')).not.toBeNull()
    expect(landed).toEqual(before)
    expect($('[data-vitruvian-trainer]')).not.toBeNull()
    expect($('[data-connect]')).toBeNull() // still connected
    expect($('[data-countdown]')).toBeNull()
  }, 60_000)

  it('mid-set: the set runs on untouched, finishes and is logged, whatever the channel does', async () => {
    const landed = await hostWithSession()
    await click('[data-start]')
    await tick(3100)
    const during = landed.slice()
    for (const m of hostile) await server.publish(m)
    // Polls failing while the handles keep moving (a still handle would end the set by the stall rule).
    for (const e of survivable) await fail(e, async () => { await rep(); await rep(); await tick(100) })
    await server.failPoll(err(404, 'no-session'))
    expect(landed).toEqual(during) // not one write: no stop, no weight, no start
    expect($('[data-live]')).not.toBeNull()
    const target = Number($('[data-rep-target]').dataset.repTarget)
    for (let i = 0; i < target - 5; i++) await rep()
    await tick(50)
    expect($('[data-live]')).toBeNull()
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ done: true, src: 'vitruvian' })
  }, 60_000)
})
