import { describe, expect, it } from 'vitest'
import vocabJson from '../../../api/tyc/fa-vocab.json'
import { prepareVocab, practiceShape, markersOf, routineFocus } from '../../../api/tyc/practice-shape.js'
import { MARKER_CASES, ROUTINE_CASES, EXERCISE_CASES } from '../../../api/test/tyc-practice-shape.cases.mjs'

/* The practice-calendar entry a workout makes (api/tyc/practice-shape.js, the server's only copy:
   imported from api/ the way lib/coach-local.js imports api/coach/core/). It reads a logged
   session back, so it is held to the same case table here as in the api's node test
   (api/test/tyc-practice-shape.test.js). */
const V = prepareVocab(vocabJson)

describe('practice calendar shape', () => {
  it.each(MARKER_CASES)('markers of %j / %j', (routines, exercises, want) => {
    expect(markersOf(routines, exercises)).toEqual(want)
  })

  it.each(ROUTINE_CASES)('routine %s', (name, want) => {
    const r = routineFocus(name, V)
    expect({ pose: r.pose?.title || null, movement: r.movement?.title || null }).toEqual(want)
  })

  it.each(EXERCISE_CASES)('exercise %s', (name, want) => {
    const s = practiceShape({ id: 'w', d: '2026-12-09', entries: [{ id: 'c', sets: [{ done: true }] }] }, { customEx: [{ id: 'c', n: name, bp: 'upper legs' }] }, { vocab: V })
    expect(s.focus.joints).toEqual(want ? [want] : [])
  })

  it('an Ashtanga practice is all three markers and keeps its FRC focus', () => {
    const S = { routines: [{ id: 'a', name: 'Ashtanga practice' }, { id: 'm', name: 'Marichyasana D · FRC prep (short)' }] }
    const s = practiceShape({ id: 'w', d: '2026-12-09', routineIds: ['a', 'm'], entries: [] }, S, { vocab: V })
    expect(s.markers).toEqual(['body', 'breathing', 'meditation'])
    expect(s.focus.poses).toEqual(['Marichyasana D'])
    expect(s.title).toBe('Ashtanga practice')
    expect(s.link).toBe('https://ashtanga.tech/functional-ashtanga/?pose=marichyasana-d')
  })
})
