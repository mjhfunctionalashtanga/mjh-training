import { describe, it, expect } from 'vitest'
import * as web from './sharing-scopes.js'
import * as api from '../../../api/trainers/scopes.js'

// Code that exists twice on purpose (CLAUDE.md): the app's copy of the scope catalog must give
// the same answers as the server's, or the consent screen would offer levels the server refuses.
describe('sharing-scopes parity with api/trainers/scopes.js', () => {
  it('has the same constants', () => {
    for (const k of ['LEVELS', 'CATEGORIES', 'CATEGORY_IDS', 'TRAINER_DEFAULTS', 'LEAD_MODES']) expect(web[k], k).toEqual(api[k])
  })
  it('cleans and derives the same way', () => {
    const inputs = [{}, { workouts: 'apply', photos: 'apply', evil: 'x' }, web.TRAINER_DEFAULTS, { plans: 'suggest', notes: 'view' }, null,
      { workoutlog: 'apply', workouts: 'view' }, { workoutlog: 'suggest' }, { workoutlog: 'view' }]
    for (const a of inputs) {
      for (const cap of ['view', 'apply']) expect(web.cleanScopes(a, cap)).toEqual(api.cleanScopes(a, cap))
      for (const mode of web.LEAD_MODES) for (const b of inputs) expect(web.leadScopes(mode, a, b)).toEqual(api.leadScopes(mode, a, b))
      expect(web.sharesNothing(a)).toBe(api.sharesNothing(a))
    }
    expect(web.leadModeOf('x')).toBe(api.leadModeOf('x'))
    for (const id of web.CATEGORY_IDS) for (const lv of web.LEVELS) {
      expect(web.levelsOf(id, lv)).toEqual(api.levelsOf(id, lv))
      expect(web.snapLevel(id, lv)).toBe(api.snapLevel(id, lv))
    }
  })
})

// The coach's "may log my workouts" switch: off or on, off by default, never for a gym lead.
describe('workoutlog', () => {
  it('is off by default and only ever off or apply', () => {
    expect(web.TRAINER_DEFAULTS.workoutlog).toBe('off')
    expect(web.levelsOf('workoutlog')).toEqual(['off', 'apply'])
    expect(web.cleanScopes({ workoutlog: 'apply' }).workoutlog).toBe('apply')
    expect(web.cleanScopes({ workoutlog: 'suggest' }).workoutlog).toBe('off')
    expect(web.cleanScopes({ workoutlog: 'view' }).workoutlog).toBe('off')
    // Never implied by workouts at "Change directly".
    expect(web.cleanScopes({ workouts: 'apply' }).workoutlog).toBe('off')
  })
  it('never reaches the gym lead, in any mode', () => {
    for (const mode of web.LEAD_MODES) expect(web.leadScopes(mode, { workoutlog: 'apply' }, { workoutlog: 'apply' }).workoutlog).toBe('off')
    expect(web.cleanScopes({ workoutlog: 'apply' }, 'view').workoutlog).toBe('off')
  })
})
