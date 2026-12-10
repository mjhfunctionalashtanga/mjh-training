// The door codes Check in shows (lib/door-codes.js): held in memory for one account, cleaned to
// the shape the card draws, and dropped whenever the server says no. Codes here are fakes.
import { beforeEach, describe, expect, it } from 'vitest'
import { cachedDoors, cleanDoors, forgetDoors, loadDoors, spacedCode } from './door-codes.js'

const answer = doors => async () => ({ doors })
const refused = status => async () => { throw Object.assign(new Error('no'), { status }) }

describe('door codes', () => {
  beforeEach(() => forgetDoors())

  it('keeps only digits-only codes with a gym, and the instruction as text', () => {
    expect(cleanDoors([
      { gym: { id: 'g1', name: 'Studio' }, code: '0000', note: 'then press Unlock', updated: 1 },
      { gym: { id: 'g2', name: 'Bad' }, code: '12ab' },
      { gym: { id: 'g3' }, code: '1234567890123' },
      { code: '1111' },
      null,
      { gym: { id: 'g4', name: 'No note' }, code: '0001', note: 7 },
    ])).toEqual([
      { gymId: 'g1', gymName: 'Studio', code: '0000', note: 'then press Unlock' },
      { gymId: 'g4', gymName: 'No note', code: '0001', note: '' },
    ])
    expect(cleanDoors(undefined)).toEqual([])
  })

  it('caches per account for the session, never for another account', async () => {
    const got = await loadDoors('u1', answer([{ gym: { id: 'g1', name: 'Studio' }, code: '0000' }]))
    expect(got.map(d => d.code)).toEqual(['0000'])
    expect(cachedDoors('u1').map(d => d.code)).toEqual(['0000'])
    expect(cachedDoors('u2')).toEqual([])
    expect(cachedDoors(null)).toEqual([])
  })

  it('an empty answer or a refusal clears it (unlinked, signed out, feature off)', async () => {
    await loadDoors('u1', answer([{ gym: { id: 'g1', name: 'Studio' }, code: '0000' }]))
    expect(await loadDoors('u1', answer([]))).toEqual([])
    expect(cachedDoors('u1')).toEqual([])
    await loadDoors('u1', answer([{ gym: { id: 'g1', name: 'Studio' }, code: '0000' }]))
    expect(await loadDoors('u1', refused(404))).toEqual([])
    expect(cachedDoors('u1')).toEqual([])
    await loadDoors('u1', answer([{ gym: { id: 'g1', name: 'Studio' }, code: '0000' }]))
    expect(await loadDoors(null)).toEqual([])
    expect(cachedDoors('u1')).toEqual([])
  })

  it('offline keeps what this account already had', async () => {
    await loadDoors('u1', answer([{ gym: { id: 'g1', name: 'Studio' }, code: '0000' }]))
    expect((await loadDoors('u1', refused(undefined))).map(d => d.code)).toEqual(['0000'])
    expect(await loadDoors('u2', refused(undefined))).toEqual([])
  })

  it('groups long codes by four for reading at the keypad', () => {
    expect(spacedCode('0000')).toBe('0000')
    expect(spacedCode('000012')).toBe('0000 12')
    expect(spacedCode('012345678901')).toBe('0123 4567 8901')
  })
})
