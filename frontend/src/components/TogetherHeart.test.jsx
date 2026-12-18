// @vitest-environment happy-dom
// "Share my heart rate" for a studio joiner (components/TogetherHeart.jsx): off by default, nothing
// sent or started until they chose it and were let in to the studio; then an empty "Live session"
// carries the measuring and their reading goes up about every 5 s; it stops for good when the
// session is over (the carrier discarded: no second workout), and never sends what is stale.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { useStore } = await import('../store/useStore.js')
const { createHeartShare, writeHeartShare, readHeartShare, HeartShareToggle } = await import('./TogetherHeart.jsx')
const { JOINED_KEY } = await import('../lib/together.ts')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const SID = 'ts_AAAAAAAAAAAAAAAA'
const err = code => Object.assign(new Error(code), { status: 403, data: { code } })
let t0, clock, reading, tg, discard, share

function setup({ role = 'studio' } = {}) {
  tg = { get: vi.fn(async () => ({ id: SID, rev: 1, role, ended: false })), heart: vi.fn(async () => ({ ok: true })) }
  discard = vi.fn()
  share = createHeartShare({ meId: 'u7', tg, store: useStore, reading: () => reading, discard, visible: () => true, now: () => clock })
}
const joinStudio = () => localStorage.setItem(`${JOINED_KEY}:u7`, JSON.stringify({ id: SID, role: 'remote', where: 'studio', at: 1 }))

beforeEach(() => {
  localStorage.clear()
  t0 = Date.now()
  clock = t0
  reading = { bpm: 128, at: t0 }
  useStore.getState().update(s => { s.active = null; s.workouts = []; s.birthYear = null })
})

describe('Share my heart rate', () => {
  it('is off by default and remembered per person', () => {
    expect(readHeartShare('u7')).toBe(false)
    writeHeartShare('u7', true)
    expect(readHeartShare('u7')).toBe(true)
    expect(readHeartShare('u8')).toBe(false)
    writeHeartShare('u7', false)
    expect(readHeartShare('u7')).toBe(false)
  })

  it('nothing happens while it is off, or before they joined in the studio', async () => {
    setup()
    joinStudio()
    await share.tick()
    writeHeartShare('u7', true)
    localStorage.removeItem(`${JOINED_KEY}:u7`)
    await share.tick()
    localStorage.setItem(`${JOINED_KEY}:u7`, JSON.stringify({ id: SID, role: 'remote', where: 'home', at: 1 }))
    await share.tick()
    expect(tg.get).not.toHaveBeenCalled()
    expect(tg.heart).not.toHaveBeenCalled()
    expect(useStore.getState().S.active).toBeNull()
  })

  it('let in: an empty "Live session" carries the measuring, the reading goes up; over: discarded, stopped for good', async () => {
    setup()
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    expect(tg.get).toHaveBeenCalledWith(SID)
    const A = useStore.getState().S.active
    expect(A).toMatchObject({ name: 'Live session', entries: [], heartShare: SID })
    expect(tg.heart).toHaveBeenLastCalledWith(SID, { bpm: 128 })
    // With a birth year, the zone is worked out here; the year never leaves the phone.
    useStore.getState().update(s => { s.birthYear = new Date(t0).getFullYear() - 40 })
    reading = { bpm: 160, at: t0 }
    await share.tick()
    expect(tg.heart).toHaveBeenLastCalledWith(SID, { bpm: 160, zone: 4 })
    expect(JSON.stringify(tg.heart.mock.calls)).not.toMatch(/birth|year/)
    // A stale reading is not sent.
    const n = tg.heart.mock.calls.length
    clock = t0 + 30_000
    await share.tick()
    expect(tg.heart.mock.calls.length).toBe(n)
    // The session ended: the carrier goes unsaved (no workout in the app, none in Apple Health).
    clock = t0
    tg.heart.mockRejectedValueOnce(err('ended'))
    await share.tick()
    expect(discard).toHaveBeenCalledWith(A.id)
    expect(useStore.getState().S.active).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    await share.tick()
    expect(useStore.getState().S.active).toBeNull()
  })

  it('switched off: the reading is taken back and the carrier goes; a workout of their own is never touched', async () => {
    setup()
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    writeHeartShare('u7', false)
    await share.tick()
    expect(tg.heart).toHaveBeenLastCalledWith(SID, null)
    expect(useStore.getState().S.active).toBeNull()
    expect(discard).toHaveBeenCalledTimes(1)
    discard.mockClear()
    // Their own workout already running: it carries the measuring, and stays theirs.
    useStore.getState().update(s => { s.active = { id: 'mine', start: t0, entries: [], name: 'Legs' } })
    writeHeartShare('u7', true)
    await share.tick()
    writeHeartShare('u7', false)
    await share.tick()
    expect(useStore.getState().S.active).toMatchObject({ id: 'mine', name: 'Legs' })
    expect(discard).not.toHaveBeenCalled()
  })

  it('a carrier they logged a set into stays for their own Finish', async () => {
    setup()
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    useStore.getState().update(s => { s.active.entries = [{ id: 'squat', sets: [{ w: 50, r: 5, done: true, at: t0 }] }] })
    writeHeartShare('u7', false)
    await share.tick()
    expect(useStore.getState().S.active.entries).toHaveLength(1)
    expect(useStore.getState().S.active.heartShare).toBeUndefined()
    expect(discard).not.toHaveBeenCalled()
  })

  it('ended while nothing was sent (no reading, the app away): asked again after 30 s, the carrier discarded', async () => {
    setup()
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    const A = useStore.getState().S.active
    expect(A.heartShare).toBe(SID)
    reading = null
    clock = t0 + 10_000
    await share.tick()
    expect(tg.get).toHaveBeenCalledTimes(1)
    tg.get.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404, data: { code: 'no-session' } }))
    clock = t0 + 31_000
    await share.tick()
    expect(tg.get).toHaveBeenCalledTimes(2)
    expect(discard).toHaveBeenCalledWith(A.id)
    expect(useStore.getState().S.active).toBeNull()
  })

  it('a Finish from anywhere (the watch, "Still training?") drops an empty carrier instead of saving it', async () => {
    setup()
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    const { finishWorkoutNow } = await import('../sheets.jsx')
    finishWorkoutNow({ end: t0 + 1000, auto: 'idle' })
    expect(useStore.getState().S.active).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
  })

  it('still waiting for "Let in": nothing started, asked again at most every 15 s', async () => {
    setup({ role: 'waiting' })
    joinStudio()
    writeHeartShare('u7', true)
    await share.tick()
    await share.tick()
    expect(tg.get).toHaveBeenCalledTimes(1)
    expect(tg.heart).not.toHaveBeenCalled()
    expect(useStore.getState().S.active).toBeNull()
    clock = t0 + 16_000
    reading = { bpm: 128, at: clock }
    tg.get.mockResolvedValueOnce({ id: SID, rev: 2, role: 'studio', ended: false })
    await share.tick()
    expect(tg.get).toHaveBeenCalledTimes(2)
    expect(tg.heart).toHaveBeenCalledWith(SID, { bpm: 128 })
  })

  it('the consent says who sees it: everyone in the session, on the TV, the board and their phones', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const src = readFileSync(resolve(process.cwd(), 'src/components/TogetherHeart.jsx'), 'utf8')
    const words = 'Everyone in this session sees your heart rate, on the studio TV, the board and their phones.'
    expect(src).toContain(`t('${words}')`)
    expect(words).not.toMatch(/\u2014/)
    const { default: de } = await import('../locales/de.js')
    expect(de[words]).toBe('Alle in dieser Session sehen deinen Puls, auf dem Studio-TV, der Bestenliste und ihren Handys.')
  })

  it('the switch is not drawn on the web (no heart rate to share there)', async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => { root.render(<HeartShareToggle meId="u7" />) })
    expect(host.querySelector('[data-heart-share]')).toBeNull()
    await act(async () => root.unmount())
  })
})
