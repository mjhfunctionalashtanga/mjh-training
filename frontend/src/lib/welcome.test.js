// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inviteFromHref, joinInvite, importWelcome, trainerPath } from './welcome.js'
import { mergePlan } from './plan-share.js'

const PLAN = {
  opengym_plan: 1, name: '', unit: 'kg', week: { 1: ['r1'], 4: ['r2'] },
  routines: [
    { id: 'r1', name: 'Day A', ex: [{ id: 'squat', sets: 3, reps: 5, weight: 60 }] },
    { id: 'r2', name: 'Day B', ex: [{ id: 'squat', sets: 2, reps: 8 }] },
  ],
  customEx: []
}

function fakeAccount(welcome) {
  const calls = []
  const st = { S: { unit: 'kg', routines: [{ id: 'mine', name: 'Mine', ex: [] }], week: {}, customEx: [] } }
  let left = welcome
  return {
    st, calls,
    deps: {
      getWelcome: vi.fn(async () => { calls.push('get'); return { welcome: left } }),
      markDone: vi.fn(async () => { calls.push('done'); left = null }),
      getState: () => st.S,
      update: fn => { calls.push('update'); const s = structuredClone(st.S); fn(s); st.S = s },
      pushState: vi.fn(async () => { calls.push('push') }),
    }
  }
}

beforeEach(() => { localStorage.clear() })

describe('the invite in a link', () => {
  it('reads the code from the join link, forgiving what a text message adds', () => {
    expect(inviteFromHref('https://x.test/#/join?invite=ab12cd34ef56ab78')).toBe('AB12CD34EF56AB78')
    expect(inviteFromHref('https://x.test/#/join?invite=AB12CD34EF56AB78.')).toBe('AB12CD34EF56AB78')
    expect(inviteFromHref('?invite=AB12%20CD&x=1')).toBe('AB12CD')
    expect(inviteFromHref('https://x.test/#/join')).toBe('')
    expect(joinInvite('#/join?invite=ABC123')).toBe('ABC123')
    expect(joinInvite('#/home?invite=ABC123')).toBe('')
    expect(joinInvite('')).toBe('')
    expect(trainerPath('TR-ABCDE-FGHJK')).toBe('/settings/trainer?code=TR-ABCDE-FGHJK')
  })
})

describe('importWelcome', () => {
  it('imports the plan once, applies its week, saves, and only then says done', async () => {
    const a = fakeAccount({ kind: 'client', from: 'Coach', trainerCode: 'TR-ABCDE-FGHJK', plan: PLAN })
    const r = await importWelcome('u1', a.deps)
    expect(r).toEqual({ kind: 'client', from: 'Coach', trainerCode: 'TR-ABCDE-FGHJK', added: 2 })
    expect(a.calls).toEqual(['get', 'update', 'push', 'done'])
    // Added beside what was there, with fresh ids, and the file's week in place.
    expect(a.st.S.routines.map(x => x.name)).toEqual(['Mine', 'Day A', 'Day B'])
    const dayA = a.st.S.routines.find(x => x.name === 'Day A')
    expect(dayA.id).not.toBe('r1')
    expect([].concat(a.st.S.week[1])).toEqual([dayA.id])
    // The same as the Plan menu's import with the schedule switched on.
    const viaMenu = structuredClone({ unit: 'kg', routines: [{ id: 'mine', name: 'Mine', ex: [] }], week: {}, customEx: [] })
    const { parsePlan } = await import('./plan-share.js')
    mergePlan(viaMenu, parsePlan(PLAN, 'kg'), { schedule: true })
    expect(a.st.S.routines.map(x => x.ex)).toEqual(viaMenu.routines.map(x => x.ex))
    // A second start has nothing left to import.
    expect(await importWelcome('u1', a.deps)).toBeNull()
    expect(a.st.S.routines).toHaveLength(3)
  })

  it('two starts at once import once', async () => {
    const a = fakeAccount({ kind: 'client', from: 'Coach', trainerCode: null, plan: PLAN })
    const [x, y] = await Promise.all([importWelcome('u2', a.deps), importWelcome('u2', a.deps)])
    expect(x).toBe(y)
    expect(a.deps.getWelcome).toHaveBeenCalledTimes(1)
    expect(a.st.S.routines).toHaveLength(3)
  })

  it('a plan without a week leaves the weekdays alone', async () => {
    const a = fakeAccount({ kind: 'client', from: 'Coach', plan: { ...PLAN, week: {} } })
    a.st.S.week = { 2: ['mine'] }
    await importWelcome('u3', a.deps)
    expect(a.st.S.week).toEqual({ 2: ['mine'] })
  })

  it('a studio code has no plan: nothing imported, the trainer code handed on', async () => {
    const a = fakeAccount({ kind: 'studio', from: 'Coach', trainerCode: 'TR-ABCDE-FGHJK', plan: null })
    expect(await importWelcome('u4', a.deps)).toEqual({ kind: 'studio', from: 'Coach', trainerCode: 'TR-ABCDE-FGHJK', added: 0 })
    expect(a.calls).toEqual(['get', 'done'])
  })

  it('nothing waiting: nothing done', async () => {
    const a = fakeAccount(null)
    expect(await importWelcome('u5', a.deps)).toBeNull()
    expect(a.deps.markDone).not.toHaveBeenCalled()
  })

  it('a failed read marks nothing done, so the next start tries again', async () => {
    const a = fakeAccount({ kind: 'client', plan: PLAN })
    a.deps.getWelcome.mockRejectedValueOnce(new Error('offline'))
    await expect(importWelcome('u6', a.deps)).rejects.toThrow('offline')
    expect(a.deps.markDone).not.toHaveBeenCalled()
    expect((await importWelcome('u6', a.deps)).added).toBe(2)
  })

  it('merged but not yet marked done: the next start does not add the routines twice', async () => {
    const a = fakeAccount({ kind: 'client', plan: PLAN })
    a.deps.markDone.mockRejectedValueOnce(new Error('offline'))
    await expect(importWelcome('u7', a.deps)).rejects.toThrow('offline')
    expect(a.st.S.routines).toHaveLength(3)
    const r = await importWelcome('u7', a.deps)
    expect(r.added).toBe(0)
    expect(a.st.S.routines).toHaveLength(3)
    expect(a.deps.markDone).toHaveBeenCalledTimes(2)
  })

  it('a plan that did not reach the account yet is not marked done; the next start saves it once', async () => {
    const a = fakeAccount({ kind: 'client', plan: PLAN })
    let ok = false
    a.deps.saved = () => ok
    await expect(importWelcome('u9', a.deps)).rejects.toThrow('not saved yet')
    expect(a.deps.markDone).not.toHaveBeenCalled()
    ok = true
    const r = await importWelcome('u9', a.deps)
    expect(r.added).toBe(0)
    expect(a.st.S.routines).toHaveLength(3)
    expect(a.deps.pushState).toHaveBeenCalledTimes(2)
    expect(a.deps.markDone).toHaveBeenCalledTimes(1)
  })

  it('a file the app cannot read is left out, and the welcome still finishes', async () => {
    const a = fakeAccount({ kind: 'client', trainerCode: 'TR-ABCDE-FGHJK', plan: { not: 'a plan' } })
    const r = await importWelcome('u8', a.deps)
    expect(r.added).toBe(0)
    expect(r.trainerCode).toBe('TR-ABCDE-FGHJK')
    expect(a.st.S.routines).toHaveLength(1)
    expect(a.deps.markDone).toHaveBeenCalled()
  })
})
