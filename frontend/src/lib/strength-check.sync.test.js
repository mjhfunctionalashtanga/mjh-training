// A strength check lives on the person's own workout rows (`sc` on a set). Two devices meeting in
// the sync merge must keep it, whichever copy is newer, or a check vanishes on the second device.
import { describe, expect, it } from 'vitest'
import { stampChange, mergeStates } from './sync-merge.js'
import { checksOf } from './strength-check.ts'

const clone = o => JSON.parse(JSON.stringify(o))
const edit = (S, fn, wall) => { const n = clone(S); fn(n); n._ts = stampChange(S, n, wall); return n }
const row = (id, sd, peak) => ({ w: 0, r: 3, done: true, at: 5000, side: sd, sc: { id, i: 0, role: 't', lvl: 'harder', ecc: 100, sd, m: { peak, mean: peak - 6, rom: 300, spd: 400, curve: [1, 2, 3], reps: 3 } } })
const base = () => ({
  _ts: 1000, unit: 'kg', routines: [], measurements: [], bodyweight: [], customEx: [], equipProfiles: [],
  workouts: [{ id: 'w0', d: '2026-11-01', start: 1, end: 2, entries: [], _ts: 900 }],
})

describe('strength check rows through the sync merge', () => {
  for (const order of ['phone newer', 'laptop newer']) {
    it(`a check done on one device survives the other's change (${order})`, () => {
      const S = base()
      const phone = edit(S, s => {
        s.workouts.push({ id: 'w1', d: '2026-12-17', start: 4000, end: 9000, entries: [{ id: '2611', sets: [row('c1', 'L', 78), row('c1', 'R', 69)] }] })
      }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(S, s => { s.workouts[0].note = 'felt good' }, order === 'phone newer' ? 3000 : 5000)
      const [a, b] = order === 'phone newer' ? [phone, laptop] : [laptop, phone]
      const m = mergeStates(a, b)
      const w = m.workouts.find(x => x.id === 'w1')
      expect(w.entries[0].sets[0].sc.m.peak).toBe(78)
      const checks = checksOf(m.workouts)
      expect(checks).toHaveLength(1)
      expect(checks[0].moves[0].L.peak).toBe(78)
      expect(checks[0].moves[0].R.peak).toBe(69)
    })
  }
})
