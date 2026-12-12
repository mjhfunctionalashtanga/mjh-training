import { describe, expect, it } from 'vitest'
import { repEvents, phraseFor, toneFor, repSoundsOf, startPhrase, FINISH_TONES, FINISH_PHRASE, LAST_REP_TONES, GO_TONES, FORM_CHECK_TONES, PHRASES } from './rep-cues.ts'

/**
 * Runs a whole set one rep at a time and answers what Voice says, in order; the release at the end
 * (the machine hook's finish cue) says FINISH_PHRASE, written here as `| Done`.
 */
function voiceOf(target, warmupTarget = 3) {
  const said = []
  // the set starts: "Form check, 3" (startPhrase, the machine hook's start cue)
  const sp = startPhrase(warmupTarget)
  if (sp) said.push(sp.text.replace('{0}', sp.args[0]))
  let prev = { warmup: 0, working: 0, target }
  const step = next => { for (const e of repEvents(prev, next, warmupTarget)) { const p = phraseFor(e, target); if (p) said.push('text' in p ? p.text : p.n) } prev = next }
  for (let w = 1; w <= warmupTarget; w++) step({ warmup: w, working: 0, target })
  for (let n = 1; n <= (target || 5); n++) step({ warmup: warmupTarget, working: n, target })
  said.push(`| ${FINISH_PHRASE}`)
  return said
}

describe('rep sounds: what Voice says', () => {
  // Owner, build 7: "'last one' gets said as the finished. I found myself always doing one more."
  // A rep counts when it is done, so the cue about the last rep comes as it BEGINS (after rep N-1),
  // the last rep itself says nothing, and Done is the release.
  // Owner, 2026-12-12 (build 19): "'Form check: 3', then 2, then 1, then when it started it said 'Go'
  // and started the count."
  it('target 10: Form check 3, 2, 1, Go, 1..7, Two more after 8, Last one after 9 (as rep 10 begins), nothing on 10, Done at the release', () => {
    expect(voiceOf(10)).toEqual(['Form check, 3', 2, 1, 'Go!', 1, 2, 3, 4, 5, 6, 7, 'Two more', 'Last one', '| Done'])
  })
  it('small targets', () => {
    expect(voiceOf(3)).toEqual(['Form check, 3', 2, 1, 'Go!', 'Two more', 'Last one', '| Done'])
    expect(voiceOf(2)).toEqual(['Form check, 3', 2, 1, 'Go!', 'Last one', '| Done'])
    // 1: "Last one" when the working rep starts (after the 3rd calibration rep), instead of "Go!".
    expect(voiceOf(1)).toEqual(['Form check, 3', 2, 1, 'Last one', '| Done'])
  })
  it('the start phrase follows the calibration reps; none, nothing at the start', () => {
    expect(startPhrase(3)).toEqual({ text: 'Form check, {0}', args: [3] })
    expect(startPhrase(2)).toEqual({ text: 'Form check, {0}', args: [2] })
    expect(startPhrase(0)).toBeNull()
    expect(voiceOf(12, 2)).toEqual(['Form check, 2', 1, 'Go!', 1, 2, 3, 4, 5, 6, 7, 8, 9, 'Two more', 'Last one', '| Done'])
    expect(PHRASES).toContain('Form check, {0}')
  })
  it('"One more" is never said (it was heard as "one more after this")', () => {
    for (const n of [1, 2, 3, 5, 10, 30]) expect(voiceOf(n)).not.toContain('One more')
    expect(PHRASES).not.toContain('One more')
  })
  it('a time or open target: numbers only, no countdown', () => {
    expect(voiceOf(0)).toEqual(['Form check, 3', 2, 1, 'Go!', 1, 2, 3, 4, 5, '| Done'])
    expect(voiceOf(null)).toEqual(['Form check, 3', 2, 1, 'Go!', 1, 2, 3, 4, 5, '| Done'])
  })
  it('follows the chosen warm-up count: Go comes after 1 warm-up rep, or after 2', () => {
    expect(repEvents({ warmup: 0, working: 0 }, { warmup: 1, working: 0, target: 5 }, 1)).toEqual([{ kind: 'warmup', n: 1, of: 1 }, { kind: 'go', target: 5 }])
    expect(repEvents({ warmup: 1, working: 0 }, { warmup: 2, working: 0, target: 5 }, 3)).toEqual([{ kind: 'warmup', n: 2, of: 3 }])
    expect(repEvents({ warmup: 1, working: 0 }, { warmup: 2, working: 0, target: 5 }, 2)).toEqual([{ kind: 'warmup', n: 2, of: 2 }, { kind: 'go', target: 5 }])
  })
  it('a jump answers each rep; a count that went back (a restart) or stayed answers nothing', () => {
    expect(repEvents({ warmup: 2, working: 0 }, { warmup: 3, working: 2, target: 10 }, 3)).toEqual([
      { kind: 'warmup', n: 3, of: 3 }, { kind: 'go', target: 10 }, { kind: 'rep', n: 1, target: 10 }, { kind: 'rep', n: 2, target: 10 }])
    expect(repEvents({ warmup: 3, working: 4 }, { warmup: 0, working: 0, target: 10 }, 3)).toEqual([])
    expect(repEvents({ warmup: 3, working: 4 }, { warmup: 3, working: 4, target: 10 }, 3)).toEqual([])
  })
})

describe('rep sounds: tones', () => {
  it('a soft warm-up beep, a working beep, the distinct last-rep sound as the last rep begins, a finish at the release', () => {
    const warm = toneFor({ kind: 'warmup', n: 1 }), rep = toneFor({ kind: 'rep', n: 1, target: 10 })
    const last = toneFor({ kind: 'rep', n: 9, target: 10 })
    expect(warm[0][3]).toBeLessThan(rep[0][3])
    expect(warm[0][0]).not.toBe(rep[0][0])
    expect(last).toEqual([...LAST_REP_TONES])
    expect(last[0][0]).not.toBe(rep[0][0])
    expect(toneFor({ kind: 'rep', n: 8, target: 10 })).toEqual(rep)
    // The last rep done: nothing here; the finish sound plays at the release.
    expect(toneFor({ kind: 'rep', n: 10, target: 10 })).toBeNull()
    expect(toneFor({ kind: 'rep', n: 12, target: null })).toEqual(rep)
    // The start tone where Voice says "Go!"; the last calibration rep gives way to it.
    expect(toneFor({ kind: 'go', target: 10 })).toEqual([...GO_TONES])
    expect(toneFor({ kind: 'go', target: null })).toEqual([...GO_TONES])
    expect(toneFor({ kind: 'warmup', n: 3, of: 3 })).toBeNull()
    expect(toneFor({ kind: 'warmup', n: 2, of: 3 })).toEqual(warm)
    expect(GO_TONES[0][0]).not.toBe(warm[0][0])
    expect(FORM_CHECK_TONES.every(tn => tn[0] === warm[0][0])).toBe(true)
    // Target 1: the working rep IS the last one, so its sound comes as it starts.
    expect(toneFor({ kind: 'go', target: 1 })).toEqual([...LAST_REP_TONES])
    expect(FINISH_TONES.length).toBeGreaterThan(1)
  })
  it('tones over a whole set of 3: the last-rep sound after rep 2, nothing on rep 3', () => {
    let prev = { warmup: 0, working: 0, target: 3 }
    const heard = []
    const name = tn => tn === null ? '-' : tn[0][0] === GO_TONES[0][0] && tn.length === 2 ? 'go' : tn[0][0] === LAST_REP_TONES[0][0] ? 'last' : tn[0][0]
    const step = next => { for (const e of repEvents(prev, next, 3)) heard.push(`${e.kind}${e.n ?? ''}:${name(toneFor(e))}`); prev = next }
    for (let w = 1; w <= 3; w++) step({ warmup: w, working: 0, target: 3 })
    for (let n = 1; n <= 3; n++) step({ warmup: 3, working: n, target: 3 })
    expect(heard).toEqual(['warmup1:523', 'warmup2:523', 'warmup3:-', 'go:go', 'rep1:1047', 'rep2:last', 'rep3:-'])
    // Never a word with Tones: toneFor answers tones only, and phraseFor is only read with Voice.
  })
  it('the setting: Off, Tones or Voice, Tones by default', () => {
    expect(repSoundsOf({})).toBe('tones')
    expect(repSoundsOf({ vitRepSounds: 'voice' })).toBe('voice')
    expect(repSoundsOf({ vitRepSounds: 'off' })).toBe('off')
    expect(repSoundsOf({ vitRepSounds: 'loud' })).toBe('tones')
  })
})
