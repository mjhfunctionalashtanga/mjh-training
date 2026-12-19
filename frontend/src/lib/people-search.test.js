// Finding someone you coach by name (lib/people-search.js).
import { describe, it, expect } from 'vitest'
import { foldName, nameScore, matchesName, searchPeople } from './people-search.js'

describe('matching a name', () => {
  it('folds case, accents and punctuation', () => {
    expect(foldName('  José  O’Neil-Ávila ')).toBe('jose oneil avila')
  })

  it('finds a full name by its first, last or both words, in any order, partly typed', () => {
    for (const q of ['sam', 'Sam', 'riv', 'Sam Rivera', 'rivera sam', 'sa ri', '  SAM   rIV ']) expect(matchesName('Sam Rivera', q)).toBe(true)
    expect(matchesName('Sam Rivera', 'sam x')).toBe(false)
    expect(matchesName('Sam Rivera', 'a')).toBe(false)          // one letter only starts a word
    expect(matchesName('Sam Rivera', 'vera')).toBe(true)        // inside a word: a half-remembered name
  })

  it('ignores accents both ways', () => {
    expect(matchesName('José Núñez', 'jose nunez')).toBe(true)
    expect(matchesName('Jose Nunez', 'José')).toBe(true)
  })

  it('ranks the name typed from its start first', () => {
    expect(nameScore('Sam Rivera', 'sam ri')).toBeGreaterThan(nameScore('Sam Rivera', 'rivera'))
    expect(nameScore('Alex Sampson', 'sam')).toBeLessThan(nameScore('Sam Rivera', 'sam'))
    expect(nameScore('Anyone', '')).toBe(1)
  })
})

describe('searching everyone you coach', () => {
  const roster = [
    { id: 'p1', name: 'Sam', kind: 'member', days: {}, uid: 'u1' },
    { id: 'p2', name: 'Alex Moreno', kind: 'member', days: {} },
    { id: 'p3', name: 'Thursday circuit', kind: 'class', days: {} },
  ]
  const accounts = [
    { member: { id: 'u1', name: 'Sam Rivera' } },
    { member: { id: 'u2', name: 'Samira Okafor' } },
    { member: { id: 'u3', name: 'Jordan Lee' } },
  ]

  it('lists a roster person linked to an account once, found by either name', () => {
    const r = searchPeople({ roster, accounts, query: 'rivera' })
    expect(r).toEqual([{ kind: 'roster', id: 'p1', name: 'Sam', person: roster[0], account: accounts[0] }])
  })

  it('finds accounts not on the roster too, the best match first', () => {
    const r = searchPeople({ roster, accounts, query: 'sam' })
    expect(r.map(x => [x.kind, x.name])).toEqual([['roster', 'Sam'], ['account', 'Samira Okafor']])
  })

  it('lists everyone by name with no query, and keeps to the limit', () => {
    expect(searchPeople({ roster, accounts }).map(x => x.name)).toEqual(['Alex Moreno', 'Jordan Lee', 'Sam', 'Samira Okafor', 'Thursday circuit'])
    expect(searchPeople({ roster, accounts, limit: 2 })).toHaveLength(2)
  })

  it('answers nothing for a name nobody has, and survives missing lists', () => {
    expect(searchPeople({ roster, accounts, query: 'zed' })).toEqual([])
    expect(searchPeople({ roster: null, accounts: undefined, query: 'a' })).toEqual([])
  })

  it('scales to a long roster', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: 'p' + i, name: `Person ${i}`, kind: 'member', days: {} }))
    const t0 = performance.now()
    const r = searchPeople({ roster: many, query: 'person 4999' })
    expect(r[0].id).toBe('p4999')
    expect(performance.now() - t0).toBeLessThan(500)
  })
})
