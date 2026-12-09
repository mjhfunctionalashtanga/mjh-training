import { describe, it, expect } from 'vitest'
import { mergeStates } from './sync-merge.js'
import { cleanLog, applyOps } from '../../../api/trainers/ops.js'

// A workout the coach's TV logs on the server (api/trainers/ops.js workout.log, docs/dev/coach-tv.md)
// meets the member's phone, which logged one of its own meanwhile: the app's own merge (the 409
// retry) keeps both, the coach's with its `src` and machine settings as they were sent.
describe('a coach-logged workout through the app merge', () => {
  const base = { unit: 'kg', _rev: 3, workouts: [{ id: 'w1', d: '2026-12-08', start: 1, end: 2, name: 'Old', entries: [], _ts: 100 }], routines: [] }
  const W = {
    id: 'tv_1', d: '2026-12-09', start: 1765280000000, end: 1765281800000, name: 'Cable day', vitruvian: { firmware: '1.2', nested: { a: [1, 2] } },
    entries: [{ id: 'c_cable', vitruvian: { mode: 'oldschool', kgPerCable: 12 }, sets: [{ w: 24, r: 10, src: 'vitruvian', vitruvian: { peakKg: 13.1 } }] }],
  }
  it('keeps both, in either order, with src and vitruvian intact', () => {
    const server = JSON.parse(JSON.stringify(base))
    applyOps(server, [{ op: 'workout.log', workout: cleanLog(W) }], { by: { id: 'u_marco', name: 'Marco' }, t: 5000 })
    server._rev = 4
    const phone = JSON.parse(JSON.stringify(base))
    phone.workouts.push({ id: 'phone_1', d: '2026-12-09', start: 1765290000000, end: 1765290600000, name: 'Run', entries: [{ id: 'run', sets: [{ min: 20, done: true }] }], _ts: 6000 })
    phone._ts = 6000
    for (const merged of [mergeStates(phone, server), mergeStates(server, phone)]) {
      const ids = merged.workouts.map(w => w.id)
      expect(ids).toEqual(expect.arrayContaining(['w1', 'tv_1', 'phone_1']))
      const tv = merged.workouts.find(w => w.id === 'tv_1')
      expect(tv.vitruvian).toEqual(W.vitruvian)
      expect(tv.entries[0].vitruvian).toEqual(W.entries[0].vitruvian)
      expect(tv.entries[0].sets[0]).toMatchObject({ w: 24, r: 10, done: true, src: 'vitruvian', vitruvian: { peakKg: 13.1 } })
      expect(tv._by).toMatchObject({ kind: 'trainer', name: 'Marco' })
    }
  })
})
