import { describe, expect, it, vi } from 'vitest'
import {
  countParts, liftPhase, PHASE_COLORS, fmtElapsed, createTvPusher, recorderType, extensionOf, recordingName,
  shouldRecord, readTvRotation, writeTvRotation, TV_ROTATION_KEY,
} from './lift-camera.ts'

describe('countParts: the words of the live count (RepCounter, the overlay, the TV)', () => {
  it('Form check 0/3 to 3/3, then Reps 0/10 to 10/10; an open set says Reps 7', () => {
    expect(countParts({ warmup: 0, working: 0, target: 10 }, 3)).toMatchObject({ calibrating: true, big: 0, of: 3, line: 'Form check 0/3', reps: null })
    expect(countParts({ warmup: 2, working: 0, target: 10 }, 3).line).toBe('Form check 2/3')
    expect(countParts({ warmup: 3, working: 3, target: 10 }, 3)).toMatchObject({ calibrating: false, big: 3, of: 10, line: 'Reps 3/10', formCheck: 'Form check 3/3' })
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
  const base = { active: true, camera: true, facing: 'user', rotation: 'off', big: '0', of: '/ 3', line: 'Form check 0/3', kg: '5 kg per cable', mode: 'Old School', who: '', phase: 'calibrating', color: '#64d2ff', setStart: 1 }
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
