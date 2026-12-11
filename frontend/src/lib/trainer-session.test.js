import { describe, expect, it } from 'vitest'
import { TRAINER_IDLE_MS, isTrainerSession, canJoin, newTrainerSession, doneRows, lastActivity, sessionIdle, sessionEntryOf, appendToSession } from './trainer-session.ts'

const S0 = { unit: 'kg', workouts: [], customEx: [] }
const input = (reps, weight, at) => {
  const d = new Date(at)
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { date: iso, unit: 'kg', durationMin: 1, name: 'Vitruvian', note: '', exercises: [{ exercise: '0861', sets: [{ reps, weight }] }] }
}

describe('trainer session', () => {
  const t0 = new Date(2026, 11, 11, 18, 0).getTime()

  it('a new one is a live workout the trainer owns; one being edited or logged into the past is not joined', () => {
    const A = newTrainerSession({ id: 's1', now: t0 })
    expect(A).toMatchObject({ id: 's1', d: '2026-12-11', start: t0, entries: [], vtr: true, routineIds: [] })
    expect(isTrainerSession(A)).toBe(true)
    expect(canJoin(A)).toBe(true)
    expect(isTrainerSession({ ...A, vtr: undefined })).toBe(false)
    expect(canJoin({ ...A, editingWorkoutId: 'w' })).toBe(false)
    expect(canJoin({ ...A, backfill: {} })).toBe(false)
    expect(canJoin(null)).toBe(false)
  })

  it('a set becomes done rows with its tick, in the profile unit, marked by the caller', () => {
    const e = sessionEntryOf(S0, input(10, 20, t0 + 60e3), { at: t0 + 60e3, mark: w => { w.entries[0].sets[0].src = 'vitruvian' } })
    expect(e).toMatchObject({ id: '0861', vtr: true })
    expect(e.sets).toEqual([expect.objectContaining({ w: 20, r: 10, done: true, at: t0 + 60e3, src: 'vitruvian' })])
    const lb = sessionEntryOf({ ...S0, unit: 'lb' }, input(10, 20, t0 + 60e3), { at: t0 + 60e3 })
    expect(lb.sets[0].w).toBeCloseTo(44.1, 1)
    expect(sessionEntryOf(S0, input(0, 20, t0), { at: t0 })).toBeNull()
  })

  it('sets append to the trainer\'s last entry of that exercise, a new one otherwise; the same set twice is added once', () => {
    const A = { ...newTrainerSession({ id: 's1', now: t0 }), entries: [{ id: '0001', sets: [{ w: 30, r: 5, done: false }] }] }
    const set = at => sessionEntryOf(S0, input(10, 20, at), { at })
    expect(appendToSession(A, set(t0 + 60e3))).toBe(true)
    expect(appendToSession(A, set(t0 + 120e3))).toBe(true)
    expect(A.entries).toHaveLength(2)
    expect(A.entries[0]).toEqual({ id: '0001', sets: [{ w: 30, r: 5, done: false }] })
    expect(A.entries[1].sets.map(s => s.at)).toEqual([t0 + 60e3, t0 + 120e3])
    // No double-logging: the same set (same tick) again.
    expect(appendToSession(A, set(t0 + 120e3))).toBe(false)
    expect(doneRows(A)).toBe(2)
    // A routine's own entry of the same exercise is never written into.
    const B = { ...newTrainerSession({ id: 's2', now: t0 }), entries: [{ id: '0861', sets: [] }] }
    appendToSession(B, set(t0 + 60e3))
    expect(B.entries).toHaveLength(2)
    expect(B.entries[0].sets).toEqual([])
  })

  it('idle: 20 minutes after the last set (or the start), only for the trainer\'s own session', () => {
    const A = newTrainerSession({ id: 's1', now: t0 })
    expect(lastActivity(A)).toBe(t0)
    expect(sessionIdle(A, t0 + TRAINER_IDLE_MS - 1)).toBe(false)
    expect(sessionIdle(A, t0 + TRAINER_IDLE_MS)).toBe(true)
    appendToSession(A, sessionEntryOf(S0, input(10, 20, t0 + 5 * 60e3), { at: t0 + 5 * 60e3 }))
    expect(lastActivity(A)).toBe(t0 + 5 * 60e3)
    expect(sessionIdle(A, t0 + TRAINER_IDLE_MS)).toBe(false)
    expect(sessionIdle(A, t0 + 5 * 60e3 + TRAINER_IDLE_MS)).toBe(true)
    expect(sessionIdle({ ...A, vtr: false }, t0 + 99 * 60e3)).toBe(false)
  })
})
