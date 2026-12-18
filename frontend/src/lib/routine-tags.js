// Routine tags (MJH Training fork, owner 2026-12-17: "a way to see routines in a much clearer way,
// much more easily sorted"). Every routine gets three tags, worked out on the fly from what it holds,
// and a collection:
//
//   minutes  how long it takes, roughly: minutes in the name ("· 20 min") first; else a clock group
//            (circuit, intervals, AMRAP, EMOM: lib/circuit.js) by its rounds, work, rest and the rest
//            after it, without counting its slots' sets again; else sets × (work + rest) per slot.
//   focus    upper, lower, push, pull, legs, full: a word in the name first ("Lower", "Upper Push",
//            "Glutes"), else a vote of the exercises' body parts (cardio stations do not vote).
//   where    studio, home, gym, and vitruvian (made only of machine slots): a "· Studio / · Home /
//            · Gym" part of the name first, else machine slots (Studio), else the equipment.
//
// A routine may carry its own tags (`rt.tags`, an additive field: { minutes, focus, where }); each one
// set there wins. `low` lists what was a guess (scripts/routine-tags.mjs prints them for a look).
//
// Pure and plain JS on purpose: the node script imports this file as it is. The exercise lookup is
// handed in (`exInfo(id)` → { bp, tg, eq, n } or null), and a machine slot is read from the slot's
// own `vitruvian.mode` (this file imports nothing from lib/vitruvian, gate.test.js).

/** The time chips, in minutes; a routine falls into the nearest one (anything short is "20"). */
export const TIME_BUCKETS = [20, 30, 45, 60]
export const FOCI = ['upper', 'lower', 'push', 'pull', 'legs', 'full']
export const PLACES = ['studio', 'home', 'gym', 'vitruvian']
export const COLLECTIONS = ['members', 'classes', 'fa', 'own']
export const VITRUVIAN_SHELF_PREFIX = 'Vitruvian · '

const SEP = ' · '
const list = v => (Array.isArray(v) ? v : [])
const num = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
const segments = name => String(name || '').split(SEP).map(s => s.trim()).filter(Boolean)

/** The bucket for `min` minutes: under 25 is 20, under 38 is 30, under 53 is 45, else 60. */
export function bucketOf(min) {
  const m = num(min)
  if (!m) return null
  return m < 25 ? 20 : m < 38 ? 30 : m < 53 ? 45 : 60
}

/** A slot is a machine slot when it carries machine settings with a mode (the shared settings shape). */
export const isMachineSlot = e => !!(e && e.vitruvian && typeof e.vitruvian === 'object' && typeof e.vitruvian.mode === 'string')

/** How long one set of a slot works, in seconds: its time, else about 4 s a rep (each side counted). */
function workSec(e) {
  const sides = e?.side ? 2 : 1
  if (e?.mode === 'time' || (num(e?.sec) && !num(e?.reps))) return (num(e?.sec) || 30) * (e?.side && e?.mode !== 'time' ? 2 : 1)
  const reps = Array.isArray(e?.reps) ? e.reps.length : num(e?.reps) || num(e?.repsMax) || num(e?.repsMin) || 10
  return Math.max(30, reps * 4) * sides
}
const restSec = e => (e?.restOff === true ? 0 : num(e?.restSec) || 90)
const setsOf = e => (Array.isArray(e?.sets) ? e.sets.length : num(e?.sets)) || 1

/** The circuit config the way lib/circuit.js keeps it, read loosely (no import: the script runs it in node). */
function clockOf(c) {
  if (!c || typeof c !== 'object') return null
  const m = c.mode
  if (m === 'circuit') return { mode: m, rounds: num(c.rounds) || 3, gap: num(c.gap), after: num(c.after) }
  if (m === 'intervals') return { mode: m, work: num(c.work) || 20, rest: num(c.rest), rounds: num(c.rounds) || 8, after: num(c.after) }
  if (m === 'amrap') return { mode: m, cap: num(c.cap) || 600 }
  if (m === 'emom') return { mode: m, every: num(c.every) || 60, count: num(c.count) || 10 }
  return null
}

/** The slots in order, in runs: a clock group or superset (same `sg`, next to each other) or one slot. */
export function blocksOf(rt) {
  const out = []
  list(rt?.ex).forEach((e, i) => {
    if (!e) return
    const last = out[out.length - 1]
    if (e.sg && last && last.sg === e.sg) { last.slots.push(e); last.idx.push(i); return }
    out.push({ sg: e.sg || null, name: typeof e.sgName === 'string' ? e.sgName : '', clock: e.sg ? clockOf(e.sgCircuit) : null, rest: num(e.sgRest), slots: [e], idx: [i] })
  })
  return out
}

/** The seconds one block takes. */
function blockSec(b) {
  const c = b.clock
  const n = b.slots.length
  if (c?.mode === 'intervals') return c.rounds * n * (c.work + c.rest) + c.after
  if (c?.mode === 'circuit') return c.rounds * b.slots.reduce((s, e) => s + workSec(e) + c.gap, 0) + c.after
  if (c?.mode === 'amrap') return c.cap
  if (c?.mode === 'emom') return c.every * c.count
  if (b.sg && n > 1) {
    // A superset: its slots one after the other, the group's rest between rounds.
    const rounds = Math.max(...b.slots.map(setsOf))
    return rounds * b.slots.reduce((s, e) => s + workSec(e), 0) + (rounds - 1) * (b.rest || 90) + 60
  }
  const e = b.slots[0]
  const sets = setsOf(e)
  return sets * workSec(e) + (sets - 1) * restSec(e) + 60
}

/** Minutes written in the name ("… · 20 min · 1"), or null. */
export function nameMinutes(name) {
  const m = /(?:^|·|\s)(\d{1,3})\s*min\b/i.exec(String(name || ''))
  return m ? Number(m[1]) : null
}

/** The routine's length in minutes: the name's, else the estimate. */
export function estimateMinutes(rt) {
  const named = nameMinutes(rt?.name)
  if (named) return { minutes: named, sure: true }
  const sec = blocksOf(rt).reduce((s, b) => s + blockSec(b), 0)
  return { minutes: Math.max(1, Math.round(sec / 60)), sure: false }
}

// ---- Focus -------------------------------------------------------------------------------------

const LOWER_TG = new Set(['glutes', 'quads', 'hamstrings', 'calves', 'adductors', 'abductors', 'hip flexors', 'shins'])
const PUSH_TG = new Set(['pectorals', 'front delts', 'side delts', 'triceps', 'serratus anterior'])
const PULL_TG = new Set(['lats', 'upper back', 'biceps', 'rear delts', 'traps', 'levator scapulae', 'forearms'])
const CORE_TG = new Set(['abs', 'obliques', 'spine'])

/** Which way one exercise votes: 'lower', 'push', 'pull', 'core', 'skip' (cardio) or null (unknown). */
export function voteOf(info) {
  if (!info) return null
  const bp = String(info.bp || '').toLowerCase(), tg = String(info.tg || '').toLowerCase()
  if (bp === 'cardio' || tg === 'cardiovascular system') return 'skip'
  if (LOWER_TG.has(tg)) return 'lower'
  if (PUSH_TG.has(tg)) return 'push'
  if (PULL_TG.has(tg)) return 'pull'
  if (CORE_TG.has(tg)) return 'core'
  if (bp === 'upper legs' || bp === 'lower legs') return 'lower'
  if (bp === 'chest') return 'push'
  if (bp === 'back') return 'pull'
  if (bp === 'shoulders') return 'push'
  if (bp === 'waist' || bp === 'neck') return 'core'
  return null
}

/** Focus words in the name: "Lower", "Upper Push", "Pull", "Legs", "Glutes", "Full body". */
export function nameFocus(name) {
  const s = String(name || '').toLowerCase()
  const has = re => re.test(s)
  const out = new Set()
  if (has(/\bfull[ -]?body\b|\btotal body\b/)) out.add('full')
  if (has(/\blower\b/) || has(/\bglutes?\b/)) { out.add('lower'); out.add('legs') }
  if (has(/\blegs?\b/)) { out.add('legs'); out.add('lower') }
  if (has(/\bupper\b/)) out.add('upper')
  if (has(/\bpush\b/)) { out.add('push'); out.add('upper') }
  if (has(/\bpull\b/)) { out.add('pull'); out.add('upper') }
  return [...out]
}

/** The focus voted by the exercises: { focus, sure, unknown } (each slot one vote, cardio left out). */
export function voteFocus(rt, exInfo) {
  const n = { lower: 0, push: 0, pull: 0, core: 0 }
  let unknown = 0, voted = 0
  for (const e of list(rt?.ex)) {
    if (!e || e.id == null) continue
    const v = voteOf(exInfo ? exInfo(String(e.id)) : null)
    if (v === 'skip') continue
    if (v === null) { unknown++; continue }
    n[v]++
    voted++
  }
  const main = n.lower + n.push + n.pull
  const total = voted + unknown
  if (!main) return { focus: [], sure: false, unknown: total ? unknown / total : 0 }
  const lower = n.lower / main, push = n.push / main, pull = n.pull / main, upper = push + pull
  let focus, margin
  if (lower >= 0.7) { focus = ['lower', 'legs']; margin = lower - 0.7 }
  else if (upper >= 0.7) {
    focus = ['upper']
    if (push >= 0.6 && pull <= 0.2) focus.push('push')
    else if (pull >= 0.6 && push <= 0.2) focus.push('pull')
    margin = upper - 0.7
  } else { focus = ['full']; margin = Math.min(0.7 - lower, 0.7 - upper) }
  const unk = total ? unknown / total : 0
  return { focus, sure: unk <= 0.34 && margin >= 0.1 && main >= 2, unknown: unk }
}

// ---- Where -------------------------------------------------------------------------------------

const PLACE_WORDS = { studio: 'studio', home: 'home', gym: 'gym' }
const GYM_EQ = /barbell|cable|machine|smith|sled|trap bar|olympic|lever|ez bar|hammer/
const HOME_EQ = /^(body weight|band|resistance band|kettlebell|dumbbell|stability ball|bosu ball|roller|rope|weighted|medicine ball|)$/

/** A place named as one part of the name ("Sam · Glutes A · Studio"), or null. */
export function namePlace(name) {
  for (const seg of segments(name).reverse()) {
    const p = PLACE_WORDS[seg.toLowerCase()]
    if (p) return p
  }
  return null
}

/** Where a routine is done: { where: [...], sure }. */
export function wherePlaces(rt, exInfo) {
  const slots = list(rt?.ex).filter(e => e && e.id != null)
  const machine = slots.filter(isMachineSlot)
  const counted = slots.filter(e => voteOf(exInfo ? exInfo(String(e.id)) : null) !== 'skip')
  const shelf = String(rt?.name || '').startsWith(VITRUVIAN_SHELF_PREFIX)
  const onlyMachine = shelf || (machine.length > 0 && machine.length === (counted.length || slots.length))
  const named = namePlace(rt?.name)
  const out = new Set()
  if (named) out.add(named)
  if (onlyMachine) { out.add('vitruvian'); if (!named) out.add('studio') }
  else if (machine.length && !named) out.add('studio')
  if (out.size) return { where: [...out], sure: !!named || shelf || machine.length > 0 }
  const eqs = slots.map(e => String((exInfo ? exInfo(String(e.id)) : null)?.eq || '').toLowerCase())
  if (!eqs.length) return { where: [], sure: false }
  if (eqs.some(q => GYM_EQ.test(q))) return { where: ['gym'], sure: false }
  if (eqs.every(q => HOME_EQ.test(q))) return { where: ['home'], sure: false }
  return { where: ['gym'], sure: false }
}

// ---- All of it, with the routine's own tags on top -----------------------------------------------

/** A routine's own tags (`rt.tags`), cleaned: only what is set and makes sense. */
export function cleanOwnTags(v) {
  if (!v || typeof v !== 'object') return null
  const out = {}
  const m = Math.round(Number(v.minutes))
  if (Number.isFinite(m) && m > 0 && m <= 600) out.minutes = m
  if (Array.isArray(v.focus)) { const f = v.focus.filter(x => FOCI.includes(x)); if (f.length) out.focus = [...new Set(f)] }
  if (Array.isArray(v.where)) { const w = v.where.filter(x => PLACES.includes(x)); if (w.length) out.where = [...new Set(w)] }
  return Object.keys(out).length ? out : null
}

/**
 * Every tag of a routine: { minutes, bucket, focus, where, low: ['minutes' | 'focus' | 'where'], own }.
 * `low` names each tag that is a guess; a tag set by hand (`own`) is never one.
 */
export function routineTags(rt, exInfo) {
  const own = cleanOwnTags(rt?.tags) || {}
  const low = []
  const est = estimateMinutes(rt)
  const minutes = own.minutes || est.minutes
  // An estimate close to where one chip turns into the next is a guess worth a look.
  if (!own.minutes && !est.sure && [25, 38, 53].some(edge => Math.abs(est.minutes - edge) <= 2)) low.push('minutes')
  let focus = own.focus
  if (!focus) {
    const named = nameFocus(rt?.name)
    const voted = voteFocus(rt, exInfo)
    focus = named.length ? named : voted.focus
    if (!named.length && !voted.sure) low.push('focus')
  }
  let where = own.where
  if (!where) {
    const w = wherePlaces(rt, exInfo)
    where = w.where
    if (!w.sure) low.push('where')
  }
  return { minutes, bucket: bucketOf(minutes), focus, where, low, own: Object.keys(own).length ? own : null }
}

// ---- Collections --------------------------------------------------------------------------------

/** First words that are never a person ("Arms · 90 s", "Day 1 · …"). */
const NOT_A_PERSON = new Set(('vitruvian studio home gym class classes day warm warmup lower upper push pull legs leg full core glutes glute '
  + 'arms arm back chest small spine hip hips shoulder shoulders cardio mobility strength conditioning stretch stretching yoga circuit '
  + 'intervals interval week test quick morning evening recovery deload starter beginner advanced intermediate bench squat deadlift '
  + 'press run running walk bike row rowing abs finisher session workout routine plan block phase cycle').split(' '))

/** "Sam" or "Alex K": a first name, maybe an initial or second name; no digits, not a known word. */
export function personLike(p) {
  const s = String(p || '').trim()
  if (!/^\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’.-]*)?$/u.test(s)) return false
  return !s.toLowerCase().split(' ').some(w => NOT_A_PERSON.has(w))
}

// Functional Ashtanga: named so, or made mostly of its own exercises (ids "fa-…"); a class's home
// version borrows a few of them and stays a class.
const isFa = rt => {
  if (/\bFRC\b|functional ashtanga/i.test(String(rt?.name || ''))) return true
  if (isClassName(rt?.name)) return false
  const ex = list(rt?.ex).filter(e => e && e.id != null)
  return ex.length > 0 && ex.filter(e => /^fa-/.test(String(e.id))).length * 2 > ex.length
}
const isClassName = name => /^(class\s*\d|small group)/i.test(String(name || '')) || segments(name).some(s => /^class(es)?$/i.test(s))
const firstName = n => String(n || '').trim().split(/\s+/)[0] || ''
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

/** The prefix of each routine name that could be a person, counted ("Sam" → 9). */
export function personPrefixes(routines, { ownName = '' } = {}) {
  const counts = new Map()
  for (const rt of list(routines)) {
    const segs = segments(rt?.name)
    if (segs.length < 2 || isFa(rt) || String(rt?.name || '').startsWith(VITRUVIAN_SHELF_PREFIX)) continue
    const p = segs[0]
    if (!personLike(p) || (ownName && sameName(firstName(ownName), p))) continue
    counts.set(p, (counts.get(p) || 0) + 1)
  }
  return counts
}

/**
 * Which collection a routine is in: { collection, group, person }. `ctx`: { coach, people (the
 * members on the roster) }. The rule (owner, 2026-12-17, nothing hangs on the account's name): a
 * routine is a member's only when the part of its name before the first " · " is a member on the
 * coach's roster (S.coachPeople); every other routine is the coach's own (classes, the Vitruvian
 * shelf and Functional Ashtanga have their own groups). Names that look like people but are not on
 * the roster are only ever suggested (personPrefixes), never sorted as someone else's. Someone who
 * does not coach has no members or classes: everything not Functional Ashtanga is their own.
 * `group` is the header the list shows it under: a person's name, or 'own', 'vitruvian', 'classes', 'fa'.
 */
export function collectionOf(rt, ctx = {}) {
  const name = String(rt?.name || '')
  if (name.startsWith(VITRUVIAN_SHELF_PREFIX)) return { collection: 'own', group: 'vitruvian', person: null }
  if (isFa(rt)) return { collection: 'fa', group: 'fa', person: null }
  if (!ctx.coach) return { collection: 'own', group: 'own', person: null }
  const segs = segments(name)
  const p = segs.length >= 2 ? segs[0] : ''
  const onRoster = p ? list(ctx.people).find(n => sameName(n, p)) : null
  if (onRoster) return { collection: 'members', group: onRoster, person: onRoster }
  if (isClassName(name)) return { collection: 'classes', group: 'classes', person: null }
  return { collection: 'own', group: 'own', person: null }
}
