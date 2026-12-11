import { describe, expect, it } from 'vitest'
import { repEvents, phraseFor, toneFor, repSoundsOf, FINISH_TONES } from './rep-cues.ts'

/** Runs a whole set one rep at a time and answers what Voice says, in order. */
function voiceOf(target, warmupTarget = 3) {
  const said = []
  let prev = { warmup: 0, working: 0, target }
  const step = next => { for (const e of repEvents(prev, next, warmupTarget)) { const p = phraseFor(e, target); if (p) said.push('text' in p ? p.text : p.n) } prev = next }
  for (let w = 1; w <= warmupTarget; w++) step({ warmup: w, working: 0, target })
  for (let n = 1; n <= (target || 5); n++) step({ warmup: warmupTarget, working: n, target })
  return said
}

describe('rep sounds: what Voice says', () => {
  it('target 10: Go, 1..7, Two more, One more, Done; warm-up reps are not counted aloud', () => {
    expect(voiceOf(10)).toEqual(['Go!', 1, 2, 3, 4, 5, 6, 7, 'Two more', 'One more', 'Done'])
  })
  it('small targets', () => {
    expect(voiceOf(3)).toEqual(['Go!', 'Two more', 'One more', 'Done'])
    expect(voiceOf(2)).toEqual(['Go!', 'One more', 'Done'])
    expect(voiceOf(1)).toEqual(['Last one', 'Done'])
  })
  it('a time or open target: numbers only, no countdown', () => {
    expect(voiceOf(0)).toEqual(['Go!', 1, 2, 3, 4, 5])
    expect(voiceOf(null)).toEqual(['Go!', 1, 2, 3, 4, 5])
  })
  it('follows the chosen warm-up count: Go comes after 1 warm-up rep, or after 2', () => {
    expect(repEvents({ warmup: 0, working: 0 }, { warmup: 1, working: 0, target: 5 }, 1)).toEqual([{ kind: 'warmup', n: 1 }, { kind: 'go' }])
    expect(repEvents({ warmup: 1, working: 0 }, { warmup: 2, working: 0, target: 5 }, 3)).toEqual([{ kind: 'warmup', n: 2 }])
    expect(repEvents({ warmup: 1, working: 0 }, { warmup: 2, working: 0, target: 5 }, 2)).toEqual([{ kind: 'warmup', n: 2 }, { kind: 'go' }])
  })
  it('a jump answers each rep; a count that went back (a restart) or stayed answers nothing', () => {
    expect(repEvents({ warmup: 2, working: 0 }, { warmup: 3, working: 2, target: 10 }, 3)).toEqual([
      { kind: 'warmup', n: 3 }, { kind: 'go' }, { kind: 'rep', n: 1, target: 10 }, { kind: 'rep', n: 2, target: 10 }])
    expect(repEvents({ warmup: 3, working: 4 }, { warmup: 0, working: 0, target: 10 }, 3)).toEqual([])
    expect(repEvents({ warmup: 3, working: 4 }, { warmup: 3, working: 4, target: 10 }, 3)).toEqual([])
  })
})

describe('rep sounds: tones', () => {
  it('a soft warm-up beep, a working beep, a distinct last rep, a finish', () => {
    const warm = toneFor({ kind: 'warmup', n: 1 }), rep = toneFor({ kind: 'rep', n: 1, target: 10 }), last = toneFor({ kind: 'rep', n: 10, target: 10 })
    expect(warm[0][3]).toBeLessThan(rep[0][3])
    expect(warm[0][0]).not.toBe(rep[0][0])
    expect(last).toHaveLength(2)
    expect(last[0][0]).not.toBe(rep[0][0])
    expect(toneFor({ kind: 'rep', n: 12, target: null })).toEqual(rep)
    expect(toneFor({ kind: 'go' })).toBeNull()
    expect(FINISH_TONES.length).toBeGreaterThan(1)
  })
  it('the setting: Off, Tones or Voice, Tones by default', () => {
    expect(repSoundsOf({})).toBe('tones')
    expect(repSoundsOf({ vitRepSounds: 'voice' })).toBe('voice')
    expect(repSoundsOf({ vitRepSounds: 'off' })).toBe('off')
    expect(repSoundsOf({ vitRepSounds: 'loud' })).toBe('tones')
  })
})
