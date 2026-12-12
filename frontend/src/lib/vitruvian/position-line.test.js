import { describe, expect, it } from 'vitest'
import { classPosition, soloPosition, positionLine } from './position-line.ts'

describe('where a run is, in one line', () => {
  const shelf = { name: 'Vitruvian · Push', parts: [
    { name: 'Chest + shoulders', superset: { tag: 'A1', round: 1, rounds: 3, side: 1 } },
    { name: 'Chest + shoulders', superset: { tag: 'A1', round: 1, rounds: 3, side: 2 } },
    { name: 'Chest + shoulders', superset: { tag: 'A2', round: 2, rounds: 3 } },
  ] }
  it('a superset row: its tag, the round and the side', () => {
    expect(classPosition(shelf, 0)).toBe('A1 · Round 1 of 3 · Side 1')
    expect(classPosition(shelf, 2)).toBe('A2 · Round 2 of 3')
  })
  it('a class of several circuits: the circuit; one circuit: nothing', () => {
    expect(classPosition({ name: 'C', parts: [{ name: 'a' }, { name: 'b' }] }, 1)).toBe('Circuit 2 of 2')
    expect(classPosition({ name: 'C', parts: [{ name: 'a' }] }, 0)).toBe('')
    expect(classPosition(null, 0)).toBe('')
  })
  it('a Solo routine: the exercise and the set; done: nothing', () => {
    const steps = [{ sets: 3 }, { sets: 2 }]
    expect(soloPosition({ step: 1, done: 0 }, steps)).toBe('Exercise 2 of 2 · Set 1 of 2')
    expect(soloPosition({ step: 2, done: 0 }, steps)).toBe('')
  })
  it('the line: the position, then what is lifted', () => {
    expect(positionLine('A1 · Round 1 of 3', 'Chest + shoulders')).toBe('A1 · Round 1 of 3 · Chest + shoulders')
    expect(positionLine('', 'Bent over row')).toBe('Bent over row')
    expect(positionLine('', '')).toBe('')
  })
})
