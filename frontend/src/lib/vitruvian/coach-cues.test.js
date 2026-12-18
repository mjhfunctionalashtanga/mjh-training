// Coaching cues from simulated cable positions (coach-cues.ts). A rep here goes from its bottom up
// to its top and back, sampled every 100 ms like the session's poll; the count arrives on the way
// down at 30 % of 0..100, where the position counter counts it (reps.ts).
import { describe, expect, it } from 'vitest'
import { CoachCues, COACH, COACH_PHRASES, coachCuesOf, slotCues, slotCoachOf, tempoRepMs, numberQueues } from './coach-cues.ts'
import { earlyPhraseFor, phraseFor, repEvents, PHRASES } from './rep-cues.ts'

const STEP = 100

/** A set driver: start resting at `rest`, then reps; records every event with its rep and time. */
function driver(opts = {}) {
  const c = new CoachCues({ warmupTarget: 3, target: 10, mode: 'on', ...opts })
  let at = 0, pos = opts.rest ?? 0
  const count = { warmup: 0, working: 0 }
  const events = []
  const feed = p => { pos = p; at += STEP; for (const e of c.sample(p, p * 0.98, at)) events.push({ ...e, at, rep: c['repNo'] }) }
  const move = (to, ms) => { const n = Math.max(1, Math.round(ms / STEP)); const from = pos; for (let i = 1; i <= n; i++) feed(from + (to - from) * i / n) }
  const rep = ({ bottom = 0, top = 100, up = 1000, down = 2000, pause = 0 } = {}) => {
    move(top, up)
    // down to 30 %, count, then the rest of the way
    const cut = bottom + (top - bottom) * 0.3
    if (bottom < 30 || top - bottom < 30) {
      move(cut, down * (top - cut) / (top - bottom))
      if (count.warmup < 3) count.warmup++; else count.working++
      c.reps({ ...count })
      move(bottom, down * (cut - bottom) / (top - bottom))
    } else {
      move(bottom, down)
    }
    for (let i = 0; i < pause / STEP; i++) feed(bottom)
  }
  const formCheck = (o = {}) => { for (let i = 0; i < 3; i++) rep(o) }
  return { c, rep, formCheck, events, cues: () => events.filter(e => e.kind === 'cue'), count, now: () => at, feed }
}

describe('the range comes from the Form check turnarounds', () => {
  it('learns bottom and top from the 3 reps, not where the handles sat before', () => {
    const d = driver({ rest: -20 })
    d.feed(-20); d.feed(-20)
    d.formCheck({ bottom: 0, top: 100 })
    d.rep() // the first working rep's lift confirms the last bottom
    expect(d.c.learned).toMatchObject({ bottom: 0, top: 100, depthKnown: true })
    expect(d.c.learned.repMs).toBe(3000)
  })
  it('no cues during the Form check itself', () => {
    const d = driver()
    d.formCheck({ bottom: -30 }) // way too deep, every rep
    expect(d.cues()).toEqual([])
  })
  it('bottoms that disagree: no depth words, tempo only', () => {
    const d = driver()
    d.rep({ bottom: 0 }); d.rep({ bottom: 40 }); d.rep({ bottom: 0 })
    for (let i = 0; i < 4; i++) d.rep({ bottom: -40 })
    expect(d.c.learned.depthKnown).toBe(false)
    expect(d.cues().filter(e => ['up', 'deep', 'lower'].includes(e.word))).toEqual([])
  })
  it('no range (the handles hardly moved): nothing at all', () => {
    const d = driver()
    d.formCheck({ bottom: 0, top: 6 })
    for (let i = 0; i < 4; i++) d.rep({ bottom: 0, top: 6 })
    expect(d.c.learned).toBeNull()
    expect(d.events).toEqual([])
  })
})

describe('the words', () => {
  it('clean reps: "Up!" at each bottom, "Good" now and then, never every rep, no corrections', () => {
    const d = driver({ target: 10 })
    d.formCheck()
    for (let i = 0; i < 9; i++) d.rep()
    const words = d.cues().map(e => e.word)
    expect(words.filter(w => w === 'up').length).toBe(9) // reps 1..9 (10 is the last)
    expect(words).not.toContain('deep')
    expect(words).not.toContain('lower')
    expect(words).not.toContain('slow')
    const good = words.filter(w => w === 'good').length
    expect(good).toBeGreaterThan(0)
    expect(good).toBeLessThan(4)
  })
  it('"Up!" is not said at the bottom of the last rep (the load lets go there)', () => {
    const d = driver({ target: 3 })
    d.formCheck()
    for (let i = 0; i < 3; i++) d.rep()
    const ups = d.cues().filter(e => e.word === 'up').map(e => e.rep)
    expect(ups).toEqual([1, 2])
  })
  it('a deep rep: "Too deep", once, then not again on the very next rep (cool-down)', () => {
    const d = driver({ target: 10 })
    d.formCheck()
    d.rep()
    d.rep({ bottom: -25 })
    d.rep({ bottom: -25 })
    d.rep({ bottom: -25 })
    const deep = d.cues().filter(e => e.word === 'deep')
    expect(deep.map(e => e.rep)).toEqual([2, 4])
  })
  it('a short rep: "A little lower"', () => {
    const d = driver({ target: 10 })
    d.formCheck()
    d.rep()
    d.rep({ bottom: 35 })
    d.rep()
    const lower = d.cues().filter(e => e.word === 'lower')
    expect(lower.length).toBe(1)
    // no "Up!" on the short one (it never reached the bottom; the count missed it too)
    expect(d.cues().filter(e => e.word === 'up').map(e => e.rep)).toEqual([1, 3])
    expect(lower[0].rep).toBe(2)
  })
  it('fast reps against the Form check: "Slow that down" after 2 in a row, at the next top', () => {
    const d = driver({ target: 10 })
    d.formCheck({ up: 1000, down: 2000 })
    d.rep()
    d.rep({ up: 500, down: 700 })
    d.rep({ up: 500, down: 700 })
    expect(d.cues().filter(e => e.word === 'slow')).toEqual([])
    d.rep()
    const slow = d.cues().filter(e => e.word === 'slow')
    expect(slow.length).toBe(1)
    expect(slow[0].speak).toBe(true)
  })
  it('one fast rep is not enough', () => {
    const d = driver({ target: 10 })
    d.formCheck()
    d.rep(); d.rep({ up: 500, down: 700 }); d.rep(); d.rep(); d.rep()
    expect(d.cues().filter(e => e.word === 'slow')).toEqual([])
  })
  it('the slot tempo wins over the Form check: 3-1-1-0 is 5 s a rep', () => {
    expect(tempoRepMs('3-1-1-0')).toBe(5000)
    expect(tempoRepMs(null)).toBeNull()
    const d = driver({ target: 10, tempo: '3-1-1-0' })
    d.formCheck()
    // 3 s reps: fine against the Form check, fast against 5 s
    for (let i = 0; i < 4; i++) d.rep()
    expect(d.cues().filter(e => e.word === 'slow').length).toBe(1)
  })
  it('"Up!" only: nothing else', () => {
    const d = driver({ mode: 'up' })
    d.formCheck()
    d.rep(); d.rep({ bottom: -25 }); d.rep({ bottom: 35 }); d.rep({ up: 300, down: 400 }); d.rep({ up: 300, down: 400 }); d.rep()
    expect(new Set(d.cues().map(e => e.word))).toEqual(new Set(['up']))
  })
  it('off: no words, but the tops still come (for "Two more" and "Last one")', () => {
    const d = driver({ mode: 'off', target: 5 })
    d.formCheck()
    for (let i = 0; i < 5; i++) d.rep()
    expect(d.cues()).toEqual([])
    expect(d.events.filter(e => e.kind === 'top').map(e => e.counted)).toEqual([0, 1, 2, 3, 4])
  })
})

describe('never over the count', () => {
  it('after a spoken number only "Up!" may speak (queued behind it); other words wait', () => {
    const c = new CoachCues({ warmupTarget: 3, target: 10, mode: 'on' })
    c.heard('number', 1000)
    expect(c['maySpeak']('up', 1100)).toBe(true)
    expect(c['maySpeak']('deep', 1100)).toBe(false)
    expect(c['maySpeak']('deep', 1000 + COACH.NUMBER_HOLD_MS)).toBe(true)
  })
  it('after a named count cue nothing speaks for a while; the word still flashes', () => {
    const d = driver({ target: 10 })
    d.formCheck()
    d.rep()
    d.c.heard('named', d.now())
    d.rep({ bottom: 35 }) // short: flagged within the hold? the hold is shorter than a rep
    const c2 = new CoachCues({ warmupTarget: 3, target: 10, mode: 'on' })
    c2.heard('named', 0)
    expect(c2['maySpeak']('up', COACH.NAMED_HOLD_MS - 1)).toBe(false)
    expect(c2['maySpeak']('up', COACH.NAMED_HOLD_MS)).toBe(true)
  })
  it('the tops of reps N-2 and N-1 carry "Two more" and "Last one", and hold the words back', () => {
    const d = driver({ target: 4 })
    d.formCheck()
    for (let i = 0; i < 4; i++) d.rep()
    const tops = d.events.filter(e => e.kind === 'top')
    const said = tops.map(e => earlyPhraseFor(e.counted, 4)?.text ?? null)
    expect(said).toEqual([null, 'Two more', 'Last one', null])
    // nothing spoken within the hold after those tops
    for (const top of tops.filter(e => earlyPhraseFor(e.counted, 4))) {
      const near = d.cues().filter(e => e.speak && e.at >= top.at && e.at < top.at + COACH.NAMED_HOLD_MS)
      expect(near).toEqual([])
    }
  })
  it('a whole set with Voice: the order heard, early countdown at the tops', () => {
    const c = new CoachCues({ warmupTarget: 3, target: 5, mode: 'on' })
    let at = 0, pos = 0, prev = { warmup: 0, working: 0, target: 5 }
    const count = { warmup: 0, working: 0, target: 5 }
    const early = new Set()
    const heard = []
    const onEvents = es => {
      for (const e of es) {
        if (e.kind === 'top') { const p = earlyPhraseFor(e.counted, 5); if (p) { early.add(e.counted + 1); heard.push(p.text); c.heard('named', at) } }
        else if (e.speak) heard.push(COACH_PHRASES[e.word])
      }
    }
    const feed = p => { pos = p; at += STEP; onEvents(c.sample(p, p, at)) }
    const move = (to, n) => { const from = pos; for (let i = 1; i <= n; i++) feed(from + (to - from) * i / n) }
    for (let r = 0; r < 8; r++) {
      move(100, 10); move(30, 14)
      if (count.warmup < 3) count.warmup++; else count.working++
      c.reps(count)
      for (const e of repEvents(prev, { ...count }, 3)) {
        const p = phraseFor(e, 5, e.kind === 'rep' && early.has(e.n))
        if (p) { heard.push('text' in p ? p.text : p.n); c.heard('text' in p ? 'named' : 'number', at) }
      }
      prev = { ...count }
      move(0, 6)
    }
    heard.push('Done')
    expect(heard.filter(w => w !== 'Good')).toEqual([2, 1, 'Go!', 1, 'Up!', 2, 'Up!', 'Two more', 'Up!', 'Last one', 'Up!', 'Done'])
  })
})

describe('the switches', () => {
  it('the global default follows Voice until set', () => {
    expect(coachCuesOf({})).toBe('off')
    expect(coachCuesOf({ vitRepSounds: 'voice' })).toBe('on')
    expect(coachCuesOf({ vitRepSounds: 'voice', vitCoachCues: 'up' })).toBe('up')
    expect(coachCuesOf({ vitRepSounds: 'tones', vitCoachCues: 'on' })).toBe('on')
    expect(coachCuesOf({ vitCoachCues: 'loud' })).toBe('off')
  })
  it('a slot: its own switch and tempo, from the slot it was loaded from, else the first with the exercise', () => {
    const routines = [
      { id: 'a', ex: [{ id: 'sq', tempo: '3-1-1-0', vitruvian: { mode: 'oldSchool', cues: 'up' } }] },
      { id: 'b', ex: [{ id: 'row' }, { id: 'sq', vitruvian: { mode: 'oldSchool', cues: 'off' } }] },
    ]
    expect(slotCoachOf(routines, 'sq')).toEqual({ cues: 'up', tempo: '3-1-1-0' })
    expect(slotCoachOf(routines, 'sq', { routineId: 'b', slot: 1 })).toEqual({ cues: 'off', tempo: null })
    expect(slotCoachOf(routines, 'row')).toEqual({ cues: null, tempo: null })
    expect(slotCoachOf(routines, 'none')).toEqual({ cues: null, tempo: null })
    expect(slotCues('bogus')).toBeNull()
  })
  it('every word is a phrase with a translation key (the locale packs carry them)', () => {
    expect(Object.values(COACH_PHRASES)).toEqual(['Up!', 'Too deep', 'A little lower', 'Slow that down', 'Good'])
    expect(PHRASES).toContain('Last one')
  })
})

describe('the spoken words are in every locale pack (they go through t() at run time)', () => {
  it('each coaching word and countdown phrase', async () => {
    const { readdirSync } = await import('node:fs')
    const dir = new URL('../../locales/', import.meta.url)
    const files = readdirSync(dir).filter(f => f.endsWith('.js'))
    expect(files.length).toBe(26)
    for (const f of files) {
      const { default: pack } = await import(new URL(f, dir).href)
      for (const k of [...Object.values(COACH_PHRASES), 'Two more', 'Last one']) expect(pack[k], `${f} ${k}`).toBeTruthy()
    }
  }, 30000)
})

describe('real-world wobbles and the machine count', () => {
  it('a 15 % dip and back up at the top of rep N-1: one top, no "A little lower", no fast flag', () => {
    const c = new CoachCues({ warmupTarget: 3, target: 5, mode: 'on' })
    let at = 0, pos = 0
    const count = { warmup: 0, working: 0 }
    const events = []
    const feed = p => { pos = p; at += 100; events.push(...c.sample(p, p, at)) }
    const move = (to, n) => { const from = pos; for (let i = 1; i <= n; i++) feed(from + (to - from) * i / n) }
    const rep = (wobble = false) => {
      move(100, 10)
      if (wobble) { move(85, 3); move(100, 3) }
      move(30, 14)
      if (count.warmup < 3) count.warmup++; else count.working++
      c.reps(count)
      move(0, 6)
    }
    for (let i = 0; i < 6; i++) rep() // the Form check and working reps 1..3
    rep(true) // rep 4 = N-1 of 5, with a 15 % dip and back up at its top
    rep()
    const tops = events.filter(e => e.kind === 'top').map(e => e.counted)
    expect(tops).toEqual([0, 1, 2, 3, 4])
    expect(events.filter(e => e.kind === 'cue' && ['lower', 'slow'].includes(e.word))).toEqual([])
  })
  it('a machine count landing just after a spoken "Up!" queues behind it; later, or none, it does not', () => {
    expect(numberQueues(1000, 1200)).toBe(true)
    expect(numberQueues(1000, 1000 + COACH.NUMBER_QUEUE_AFTER_WORD_MS)).toBe(false)
    expect(numberQueues(null, 1200)).toBe(false)
  })
})
