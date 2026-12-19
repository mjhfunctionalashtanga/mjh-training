import { describe, expect, it } from 'vitest'
import { sidesModeOf, SIDES_MODES } from './sides-mode.ts'
import { mergeStates, stampChange } from './sync-merge.js'

describe('sides on one-sided exercises (S.vitSidesMode)', () => {
  it('both sides, then switch, unless it says alternate', () => {
    expect(SIDES_MODES).toEqual(['both', 'alternate', 'programmed'])
    expect(sidesModeOf({ vitSidesMode: 'programmed' })).toBe('programmed')
    expect(sidesModeOf(undefined)).toBe('both')
    expect(sidesModeOf({})).toBe('both')
    expect(sidesModeOf({ vitSidesMode: 'both' })).toBe('both')
    expect(sidesModeOf({ vitSidesMode: 'alternate' })).toBe('alternate')
    expect(sidesModeOf({ vitSidesMode: 'Alternate' })).toBe('both')
    expect(sidesModeOf({ vitSidesMode: true })).toBe('both')
  })

  it('syncs as one plain setting: stamped when changed, the newer copy wins, an older copy keeps it', () => {
    const prev = { _ts: 100, routines: [], workouts: [] }
    const next = { _ts: 100, routines: [], workouts: [], vitSidesMode: 'alternate' }
    stampChange(prev, next, 500)
    expect(next.edited?.vitSidesMode).toBeGreaterThanOrEqual(500)
    const other = { _ts: 300, routines: [], workouts: [], vitSidesMode: 'both', edited: { vitSidesMode: 300 } }
    expect(mergeStates(next, other).vitSidesMode).toBe('alternate')
    expect(mergeStates(other, next).vitSidesMode).toBe('alternate')
    const old = { _ts: 900, routines: [], workouts: [], restSec: 60, edited: { restSec: 900 } }
    expect(mergeStates(next, old).vitSidesMode).toBe('alternate')
    expect(mergeStates(old, next).vitSidesMode).toBe('alternate')
  })
})

import { coachCuesSetting, COACH_CUE_MODES } from './sides-mode.ts'
import { coachCuesOf, COACH_MODES } from './vitruvian/coach-cues.ts'

describe('coachCuesSetting, the copy of coachCuesOf', () => {
  it('reads every input the same way as the Vitruvian original', () => {
    expect([...COACH_CUE_MODES]).toEqual([...COACH_MODES])
    const cases = [null, undefined, {}, { vitCoachCues: 'on' }, { vitCoachCues: 'up' }, { vitCoachCues: 'off' }, { vitCoachCues: 'loud' },
      { vitRepSounds: 'voice' }, { vitRepSounds: 'beep' }, { vitCoachCues: 'off', vitRepSounds: 'voice' }, { vitCoachCues: 3, vitRepSounds: 'voice' }]
    for (const S of cases) expect(coachCuesSetting(S)).toBe(coachCuesOf(S))
  })
})
