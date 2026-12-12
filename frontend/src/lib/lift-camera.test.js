import { describe, expect, it, vi } from 'vitest'
import {
  countParts, liftPhase, PHASE_COLORS, fmtElapsed, createTvPusher, recorderType, extensionOf, recordingName,
  shouldRecord, readTvRotation, writeTvRotation, TV_ROTATION_KEY, heartView, ZONE_COLORS,
} from './lift-camera.ts'
import { hrZone } from './live-tiles.js'

describe('countParts: the words of the live count (RepCounter, the overlay, the TV)', () => {
  it('Form check 0/3 to 3/3, then Reps 0/10 to 10/10; an open set says Reps 7', () => {
    expect(countParts({ warmup: 0, working: 0, target: 10 }, 3)).toMatchObject({ calibrating: true, big: 0, of: 3, line: 'Form check 0/3', reps: null })
    expect(countParts({ warmup: 2, working: 0, target: 10 }, 3).line).toBe('Form check 2/3')
    expect(countParts({ warmup: 3, working: 3, target: 10 }, 3)).toMatchObject({ calibrating: false, big: 3, of: 10, line: 'Reps 3/10', formCheck: 'Form check 3/3' })
    // Build 15: a warm-up count that stopped short must not keep "Form check" on once working reps count.
    expect(countParts({ warmup: 2, working: 1, target: 8 }, 3)).toMatchObject({ calibrating: false, big: 1, of: 8, line: 'Reps 1/8', reps: 'Reps 1/8' })
    expect(countParts({ warmup: 3, working: 7, target: 0 }, 3)).toMatchObject({ target: null, of: null, line: 'Reps 7' })
  })
})

describe('the phase and its colour', () => {
  it('idle, countdown, calibrating, working', () => {
    expect(liftPhase({ running: false, countdown: null, calibrating: true })).toBe('idle')
    expect(liftPhase({ running: false, countdown: 2, calibrating: true })).toBe('countdown')
    expect(liftPhase({ running: true, countdown: null, calibrating: true })).toBe('calibrating')
    expect(liftPhase({ running: true, countdown: null, calibrating: false })).toBe('working')
    for (const p of ['idle', 'countdown', 'calibrating', 'working']) expect(PHASE_COLORS[p]).toMatch(/^#[0-9a-f]{6}$/)
  })
  it('fmtElapsed', () => {
    expect(fmtElapsed(0)).toBe('0:00')
    expect(fmtElapsed(42_900)).toBe('0:42')
    expect(fmtElapsed(725_000)).toBe('12:05')
    expect(fmtElapsed(-5)).toBe('0:00')
  })
})

describe('createTvPusher: rep events, not frames', () => {
  const base = { active: true, camera: true, facing: 'user', rotation: 'off', big: '0', of: '/ 3', line: 'Form check 0/3', kg: '5 kg per cable', mode: 'Old School', who: '', phase: 'calibrating', color: '#64d2ff', setStart: 1, heart: null }
  it('sends a change once, and the same state never again', () => {
    const send = vi.fn()
    const p = createTvPusher(send)
    p.push(base)
    p.push({ ...base })
    expect(send).toHaveBeenCalledTimes(1)
    p.push({ ...base, big: '1', line: 'Form check 1/3' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0].line).toBe('Form check 1/3')
  })
  it('a TV that throws never gets in the way', () => {
    const p = createTvPusher(() => { throw new Error('gone') })
    expect(() => p.push(base)).not.toThrow()
  })
})

describe('recording', () => {
  it('MP4 first (Photos, the iPhone), else WebM; nothing when the recorder cannot say', () => {
    expect(recorderType(t => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1')
    expect(recorderType(t => t === 'video/webm')).toBe('video/webm')
    expect(recorderType(null)).toBe('')
    expect(extensionOf('video/mp4;codecs=avc1')).toBe('mp4')
    expect(extensionOf('video/webm')).toBe('webm')
  })
  it('the file name is the local time of the start', () => {
    const at = new Date(2026, 11, 11, 15, 30, 7).getTime()
    expect(recordingName(at, 'video/mp4')).toBe('mjh-set-2026-12-11-153007.mp4')
  })
  it('records only when chosen, in a set, with the camera on', () => {
    expect(shouldRecord({ armed: false, inSet: true, cameraOn: true })).toBe(false)
    expect(shouldRecord({ armed: true, inSet: false, cameraOn: true })).toBe(false)
    expect(shouldRecord({ armed: true, inSet: true, cameraOn: false })).toBe(false)
    expect(shouldRecord({ armed: true, inSet: true, cameraOn: true })).toBe(true)
  })
})

describe('Vertical TV setting', () => {
  it('off, left or right, kept; anything else reads as off', () => {
    const m = new Map()
    const store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
    expect(readTvRotation(store)).toBe('off')
    writeTvRotation('left', store)
    expect(m.get(TV_ROTATION_KEY)).toBe('left')
    expect(readTvRotation(store)).toBe('left')
    m.set(TV_ROTATION_KEY, 'upside')
    expect(readTvRotation(store)).toBe('off')
  })
})

describe('heartView: live-tiles heartNow and hrZone', () => {
  const now = new Date(2026, 11, 11).getTime()
  const S = { birthYear: 1986 } // 40: Tanaka max 180
  const A = { id: 'w', entries: [{ id: 'x', sets: [{ done: true, at: 5, hr: { avg: 138, max: 150 } }] }] }

  it('live: "♥ 142", tinted by the zone the existing helper gives', () => {
    for (const bpm of [95, 112, 130, 150, 165, 175]) {
      const h = heartView(A, { bpm, at: now }, S, now)
      const zone = hrZone(bpm, S, now)
      expect(h).toMatchObject({ live: true, bpm, text: `♥ ${bpm}`, zone })
      expect(h.color).toBe(zone ? ZONE_COLORS[zone] : null)
    }
    // Blue, green, yellow, orange, red for zones 1 to 5.
    expect([1, 2, 3, 4, 5].map(z => ZONE_COLORS[z])).toEqual(['#0a84ff', '#30d158', '#ffd60a', '#ff9f0a', '#ff453a'])
    // No birth year, no zone: the number, untinted.
    expect(heartView(null, { bpm: 150 }, {}, now)).toMatchObject({ live: true, zone: null, color: null })
  })

  it('the watch\'s last set: "last set 138", never tinted', () => {
    expect(heartView(A, null, S, now)).toEqual({ bpm: 138, live: false, text: 'last set 138', zone: null, color: null })
    // A reading out of range is no live reading: the last set shows.
    expect(heartView(A, { bpm: 400 }, S, now).live).toBe(false)
  })

  it('nothing without a source', () => {
    expect(heartView(null, null, S, now)).toBeNull()
    expect(heartView({ entries: [{ sets: [{ done: false, hr: { avg: 120 } }] }] }, null, S, now)).toBeNull()
  })
})

describe('createTvPusher: the heart at most once a second', () => {
  const base = { active: true, camera: false, facing: 'user', rotation: 'off', big: '3', of: '/ 10', line: 'Reps 3/10', kg: '', mode: 'Echo', who: '', phase: 'working', color: '#30d158', setStart: 1, heart: null }
  const hr = (n, live = true) => ({ text: `♥ ${n}`, color: '#30d158', live })

  it('heart-only changes are held to one a second, the newest wins; a rep goes at once', () => {
    vi.useFakeTimers()
    try {
      let t0 = 0
      const send = vi.fn()
      const p = createTvPusher(send, { now: () => t0 })
      p.push({ ...base, heart: hr(120) })
      expect(send).toHaveBeenCalledTimes(1)
      t0 = 200; p.push({ ...base, heart: hr(121) })
      t0 = 400; p.push({ ...base, heart: hr(122) })
      t0 = 600; p.push({ ...base, heart: hr(123) })
      expect(send).toHaveBeenCalledTimes(1)
      t0 = 1000; vi.advanceTimersByTime(800)
      expect(send).toHaveBeenCalledTimes(2)
      expect(send.mock.calls[1][0].heart.text).toBe('♥ 123')
      // A rep with a new heart goes at once, whatever the heart's clock says.
      t0 = 1100; p.push({ ...base, big: '4', line: 'Reps 4/10', heart: hr(124) })
      expect(send).toHaveBeenCalledTimes(3)
      // A heart that changes and changes back before its turn sends nothing.
      t0 = 1200; p.push({ ...base, big: '4', line: 'Reps 4/10', heart: hr(125) })
      t0 = 1300; p.push({ ...base, big: '4', line: 'Reps 4/10', heart: hr(124) })
      t0 = 2200; vi.advanceTimersByTime(1000)
      expect(send).toHaveBeenCalledTimes(3)
      // A second after the last send, a heart change goes straight away.
      t0 = 2300; p.push({ ...base, big: '4', line: 'Reps 4/10', heart: hr(126) })
      expect(send).toHaveBeenCalledTimes(4)
      // cancel drops a waiting one.
      t0 = 2400; p.push({ ...base, big: '4', line: 'Reps 4/10', heart: hr(127) })
      p.cancel()
      vi.advanceTimersByTime(2000)
      expect(send).toHaveBeenCalledTimes(4)
    } finally { vi.useRealTimers() }
  })
})
