// Partner and group training on ONE Vitruvian (MJH Training fork, docs/dev/vitruvian.md, "Partner
// and group training"). Pure state, no machine and no Bluetooth: the trainer screen
// (views/VitruvianTrainer.jsx) shows what this decides and runs every set through its full safety
// flow (countdown, caps, the 5 kg first set per person per machine) for whoever is on.
//
// One machine, so sets rotate. Rest is shared: while one person works, the others rest (partner)
// or do their off-machine stations (group).
//
//   single   one person (coach mode with one member, or yourself): set after set.
//   partner  2 to 6 people, the same exercise, each at their own weight: A, B, A, B, ...
//            `setsEach` sets each.
//   group    1 to 6 people, a circuit: the Vitruvian is one station, the other stations come from
//            a circuit routine (one person: a coach running a client through a circuit, owner
//            2026-12-18, "Coach Sam on the Vitruvian": machine set, their stations, machine set). A round is one machine set plus every off-machine station (the
//            coach ticks those per person). `setsEach` is the number of rounds. Whoever has not
//            had this round's machine set is next on; when nobody can go yet, the machine waits.
//
// Every function returns a new state; nothing is mutated.

export type Pattern = 'single' | 'partner' | 'group'
/** me: the signed-in person; member: coached (coach mode); partner: joined a partner session; guest: not saved. */
export type PersonKind = 'me' | 'member' | 'partner' | 'guest'

/** What one person runs on the machine: the trainer's choice, per person. */
export interface Choice {
  exId: string
  mode: string
  reps: number
  kgPerCable: number
  echoLevel: string
  eccentricPct: number
  /** The routine slot the settings came from (the only slot "Save" may write to), when any. */
  routineId?: string | null
  slot?: number | null
}

export interface Person {
  /** The lifter id: a user id, or `guest:<n>` for a guest. */
  id: string
  name: string
  kind: PersonKind
  unit: 'kg' | 'lb'
  choice: Choice
  /** Machine sets done this session. */
  sets: number
  lastReps: number | null
  lastKg: number | null
  /** Group: rounds finished (machine set and every station). */
  rounds: number
  /** Group: the off-machine stations ticked this round (indices into `stations`). */
  stationsDone: number[]
}

export interface Station { id: string, reps: number, sec: number }

export interface Rotation {
  pattern: Pattern
  people: Person[]
  /** Index of the person on the machine, or -1 when the machine waits (group) or all are done. */
  on: number
  /** Partner and single: sets each. Group: rounds. */
  setsEach: number
  stations: Station[]
  /** A set is running (or counting down): the person on stays on, their settings are locked. */
  running: boolean
}

export const MAX_PEOPLE = 6
export const MIN_GROUP = 2
export const SETS_BOUNDS = Object.freeze({ min: 1, max: 20 })
export const KG_BOUNDS = Object.freeze({ min: 0.5, max: 100, step: 0.5 })
export const REPS_BOUNDS = Object.freeze({ min: 1, max: 30 })

export interface PersonInput { id: string, name: string, kind: PersonKind, unit?: 'kg' | 'lb', choice: Choice }

const clampSets = (n: unknown): number => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.max(SETS_BOUNDS.min, Math.min(SETS_BOUNDS.max, v)) : 3
}
const LB_KG = 0.45359237
/** 0.5 kg steps, or whole pounds as an lb lifter's steppers set them (lib/vitruvian/units.ts): kept as they are. */
const roundKg = (kg: number): number => {
  const lb = kg / LB_KG
  if (Math.abs(lb - Math.round(lb)) < 1e-3) return kg
  return Math.round(kg / KG_BOUNDS.step) * KG_BOUNDS.step
}

/** A clean choice: weight in 0.5 kg steps (or whole pounds) within bounds, whole reps 1..30. */
export function cleanChoice(c: Choice): Choice {
  const kg = Number(c.kgPerCable)
  const reps = Math.round(Number(c.reps))
  return {
    ...c,
    kgPerCable: Number.isFinite(kg) ? Math.max(KG_BOUNDS.min, Math.min(KG_BOUNDS.max, roundKg(kg))) : KG_BOUNDS.min,
    reps: Number.isFinite(reps) ? Math.max(REPS_BOUNDS.min, Math.min(REPS_BOUNDS.max, reps)) : 10,
  }
}

/**
 * A new session. Throws RangeError for the wrong number of people (single: 1; partner: 2 to 6;
 * group: 1 to 6), a repeated id, a person without an id or name, or a group without an off-machine station.
 */
export function newRotation(opts: { pattern: Pattern, people: PersonInput[], setsEach?: number, stations?: Station[] }): Rotation {
  const { pattern } = opts
  const people = opts.people || []
  if (pattern !== 'single' && pattern !== 'partner' && pattern !== 'group') throw new RangeError(`unknown pattern ${String(pattern)}`)
  const least = pattern === 'group' ? 1 : MIN_GROUP
  if (pattern === 'single' ? people.length !== 1 : people.length < least || people.length > MAX_PEOPLE) {
    throw new RangeError(pattern === 'single' ? 'one person' : `${least} to ${MAX_PEOPLE} people`)
  }
  const ids = new Set<string>()
  for (const p of people) {
    if (!p || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim()) throw new RangeError('every person needs an id and a name')
    if (ids.has(p.id)) throw new RangeError(`${p.id} is in twice`)
    ids.add(p.id)
  }
  const stations = pattern === 'group' ? (opts.stations || []).filter(s => s && typeof s.id === 'string' && s.id) : []
  if (pattern === 'group' && !stations.length) throw new RangeError('a group circuit needs at least one station off the machine')
  return {
    pattern,
    people: people.map(p => ({
      id: p.id, name: p.name.trim(), kind: p.kind, unit: p.unit === 'lb' ? 'lb' : 'kg', choice: cleanChoice(p.choice),
      sets: 0, lastReps: null, lastKg: null, rounds: 0, stationsDone: [],
    })),
    on: 0,
    setsEach: clampSets(opts.setsEach ?? 3),
    stations: stations.map(s => ({ id: s.id, reps: Math.max(0, Math.round(Number(s.reps) || 0)), sec: Math.max(0, Math.round(Number(s.sec) || 0)) })),
    running: false,
  }
}

/** Whether a person has finished everything this session asks of them. */
export function personDone(r: Rotation, p: Person): boolean {
  return r.pattern === 'group' ? p.rounds >= r.setsEach : p.sets >= r.setsEach
}

/** Whether a person may take the machine now. */
function mayGoOn(r: Rotation, p: Person): boolean {
  if (personDone(r, p)) return false
  // Group: one machine set per round; the next one after their stations are all ticked.
  return r.pattern === 'group' ? p.sets <= p.rounds : true
}

/** The first person after index `from` (cyclically, `from` itself last) who may go on, or -1. */
function nextFrom(r: Rotation, from: number): number {
  const n = r.people.length
  for (let k = 1; k <= n; k++) {
    const i = (from + k + n) % n
    const p = r.people[i]
    if (p && mayGoOn(r, p)) return i
  }
  return -1
}

/** The person on the machine now, or null (the machine waits, or everyone is done). */
export function onMachine(r: Rotation): Person | null {
  return r.on >= 0 ? r.people[r.on] ?? null : null
}

/** Who goes after the person on now (null when nobody else is waiting for the machine). */
export function upNext(r: Rotation): Person | null {
  if (r.on < 0) return null
  // As if the one on now had just finished: in a group they are off to their stations.
  const after = { ...r, people: r.people.map((p, i) => (i === r.on ? { ...p, sets: p.sets + 1 } : p)) }
  const i = nextFrom(after, r.on)
  return i >= 0 && i !== r.on ? r.people[i] ?? null : null
}

/** Everyone has finished. */
export function finished(r: Rotation): boolean {
  return r.people.every(p => personDone(r, p))
}

/** A set is starting (the countdown): the person on stays on and their settings lock. */
export function setStarted(r: Rotation): Rotation {
  return r.on >= 0 ? { ...r, running: true } : r
}

/**
 * The person on finished a set. With at least one working rep it counts (sets + 1, last reps and
 * weight) and the turn moves on; with none it does not count and the same person stays on.
 */
export function setFinished(r: Rotation, result: { reps: number, kgPerCable: number | null }): Rotation {
  const cur = onMachine(r)
  if (!cur) return { ...r, running: false }
  const reps = Math.max(0, Math.floor(Number(result.reps) || 0))
  if (reps < 1) return { ...r, running: false }
  const people = r.people.map((p, i) => {
    if (i !== r.on) return p
    const q = { ...p, sets: p.sets + 1, lastReps: reps, lastKg: result.kgPerCable ?? p.lastKg }
    // Group: stations ticked before the machine set; the machine set closes the round.
    return r.pattern === 'group' && q.stationsDone.length >= r.stations.length ? { ...q, rounds: q.rounds + 1, stationsDone: [] } : q
  })
  const next = { ...r, people, running: false }
  return { ...next, on: nextFrom(next, r.on) }
}

/** The set did not run (cancelled, refused, a safety stop with no reps): unlock, same person on. */
export function setCancelled(r: Rotation): Rotation {
  return { ...r, running: false }
}

/** Skips the person on (they sit this one out); nothing counts. Not while a set runs. */
export function skip(r: Rotation): Rotation {
  if (r.running || r.on < 0) return r
  const i = nextFrom(r, r.on)
  return { ...r, on: i }
}

/** Changes one person's settings before their set. Refused (same state) for the person on while a set runs. */
export function adjust(r: Rotation, id: string, patch: Partial<Choice>): Rotation {
  const at = r.people.findIndex(p => p.id === id)
  if (at < 0 || (r.running && at === r.on)) return r
  return { ...r, people: r.people.map((p, i) => (i === at ? { ...p, choice: cleanChoice({ ...p.choice, ...patch }) } : p)) }
}

/**
 * Group: ticks (or unticks) an off-machine station for one person. When their machine set for the
 * round is in and every station is ticked, the round is theirs and the next one starts; if the
 * machine was waiting, they may take it.
 */
export function markStation(r: Rotation, id: string, station: number): Rotation {
  if (r.pattern !== 'group' || !(station >= 0 && station < r.stations.length)) return r
  const at = r.people.findIndex(p => p.id === id)
  const p = r.people[at]
  if (!p || personDone(r, p)) return r
  const done = p.stationsDone.includes(station) ? p.stationsDone.filter(x => x !== station) : [...p.stationsDone, station].sort((a, b) => a - b)
  let q: Person = { ...p, stationsDone: done }
  if (q.sets > q.rounds && done.length >= r.stations.length) q = { ...q, rounds: q.rounds + 1, stationsDone: [] }
  const next = { ...r, people: r.people.map((x, i) => (i === at ? q : x)) }
  if (next.on < 0 && !next.running) return { ...next, on: nextFrom(next, at - 1) }
  return next
}

/** Whether a station is ticked for this person this round. */
export const stationDone = (p: Person, station: number): boolean => p.stationsDone.includes(station)

/** Takes a person out (they left, or their sharing ended). The turn moves on if it was theirs. */
export function removePerson(r: Rotation, id: string): Rotation {
  const at = r.people.findIndex(p => p.id === id)
  if (at < 0 || r.people.length <= 1) return r
  const people = r.people.filter(p => p.id !== id)
  const next = { ...r, people, running: r.running && at !== r.on }
  if (at === r.on) return { ...next, on: nextFrom(next, at - 1) }
  const on = r.on > at ? r.on - 1 : r.on
  return { ...next, on: on >= 0 && people[on] && mayGoOn(next, people[on]!) ? on : nextFrom(next, on) }
}

/**
 * Someone added mid-session (owner 2026-12-18, "pop in another person"): last in the turn order,
 * nothing done yet, at the same sets (or rounds) as everyone. A single session becomes partner. A
 * person on the machine stays on (a running set too); a machine that was waiting gets the next
 * person who may go. Refused (same state) when full, for a repeated id, or without an id or name.
 * Anything else on the session (a sides record, `sideNext`) is kept: the new person starts on the Left.
 */
export function addPerson<R extends Rotation>(r: R, p: PersonInput): R {
  if (!p || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim()) return r
  if (r.people.length >= MAX_PEOPLE || r.people.some(x => x.id === p.id)) return r
  const person: Person = {
    id: p.id, name: p.name.trim(), kind: p.kind, unit: p.unit === 'lb' ? 'lb' : 'kg', choice: cleanChoice(p.choice),
    sets: 0, lastReps: null, lastKg: null, rounds: 0, stationsDone: [],
  }
  const next = { ...r, pattern: r.pattern === 'single' ? 'partner' : r.pattern, people: [...r.people, person] } as R
  if (next.on < 0 && !next.running) return { ...next, on: nextFrom(next, next.people.length - 2) }
  return next
}

export type BoardStatus = 'on' | 'next' | 'stations' | 'rest' | 'done'
export interface BoardRow { id: string, name: string, kind: PersonKind, status: BoardStatus, sets: number, of: number, lastReps: number | null, lastKg: number | null, stationsDone: number, stationsTotal: number, station: number | null }

/** The rotation board: who is on, who is next, and each person's sets and last reps. */
export function board(r: Rotation): BoardRow[] {
  const next = upNext(r)
  return r.people.map((p, i) => {
    let status: BoardStatus
    if (personDone(r, p)) status = 'done'
    else if (i === r.on) status = 'on'
    else if (next && next.id === p.id) status = 'next'
    else if (r.pattern === 'group' && p.sets > p.rounds) status = 'stations'
    else status = 'rest'
    return {
      id: p.id, name: p.name, kind: p.kind, status, sets: p.sets, of: r.setsEach, lastReps: p.lastReps, lastKg: p.lastKg,
      stationsDone: p.stationsDone.length, stationsTotal: r.stations.length, station: stationNow(r, p),
    }
  })
}

/**
 * Group circuit: the off-machine station a person is at now, the first of this round's not ticked yet
 * (index into `stations`). Null on the machine, done, with this round's stations all ticked, or
 * outside a group circuit.
 */
export function stationNow(r: Rotation, p: Person): number | null {
  if (r.pattern !== 'group' || personDone(r, p) || r.people[r.on]?.id === p.id) return null
  for (let i = 0; i < r.stations.length; i++) if (!p.stationsDone.includes(i)) return i
  return null
}

export type WhereAt = 'machine' | 'station' | 'waiting' | 'done'
export interface WhoWhere { id: string, name: string, at: WhereAt, station: number | null }

/** Group circuit: who is where (owner, 2026-12-11), in the people's order: on the machine, at a
 *  station (stationNow), waiting for the machine, or done. Empty outside a group circuit. */
export function whoIsWhere(r: Rotation | null): WhoWhere[] {
  if (!r || r.pattern !== 'group') return []
  return r.people.map((p, i) => {
    const station = stationNow(r, p)
    const at: WhereAt = personDone(r, p) ? 'done' : i === r.on ? 'machine' : station !== null ? 'station' : 'waiting'
    return { id: p.id, name: p.name, at, station }
  })
}

// ---------------------------------------------------------------------------------------------
// Where a person's starting weight comes from

/**
 * The starting kg per cable for a person: their routine slot's saved setting, else their last
 * logged top weight of the exercise (`lastTopW`, both cables together, in their unit: halved and
 * converted), else 5 kg; always rounded to 0.5 and never above `cap` (the 5 kg first set or the
 * session cap, whichever applies to them). The machine's own checks run again at Start.
 */
export function startingKg(opts: { slotKg?: number | null, lastTopW?: number | null, unit: 'kg' | 'lb', cap: number }): number {
  const cap = Math.max(KG_BOUNDS.min, Number(opts.cap) || KG_BOUNDS.min)
  let kg = 5
  if (typeof opts.slotKg === 'number' && Number.isFinite(opts.slotKg) && opts.slotKg > 0) kg = opts.slotKg
  else if (typeof opts.lastTopW === 'number' && Number.isFinite(opts.lastTopW) && opts.lastTopW > 0) {
    kg = (opts.unit === 'lb' ? opts.lastTopW * 0.45359237 : opts.lastTopW) / 2
  }
  return Math.max(KG_BOUNDS.min, Math.min(cap, Math.floor(kg / KG_BOUNDS.step) * KG_BOUNDS.step || KG_BOUNDS.min))
}

/** The newest `topW` of an exercise in a list of workout lines (GET /api/trainer/tv/members `workouts`, newest first). */
export function lastTopW(workouts: unknown, exId: string): number | null {
  if (!Array.isArray(workouts)) return null
  for (const w of workouts) {
    const ex = (w as { exercises?: Array<{ id?: unknown, topW?: unknown }> } | null)?.exercises
    const hit = Array.isArray(ex) ? ex.find(e => String(e?.id) === String(exId)) : null
    if (hit && typeof hit.topW === 'number' && hit.topW > 0) return hit.topW
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Saving settings onto ONE routine slot

/**
 * Whether `routineId`'s slot `slot` is the exercise `exId`: the only slot "Save" may write to. Never
 * every slot with that exercise: one account often holds several clients' routines that share
 * exercises, and saving one person's load must not change the others'.
 */
export function slotMatches(routines: unknown, routineId: string | null | undefined, slot: number | null | undefined, exId: string): boolean {
  if (!Array.isArray(routines) || !routineId || typeof slot !== 'number') return false
  const rt = routines.find(r => r && (r as { id?: unknown }).id === routineId) as { ex?: Array<{ id?: unknown }> } | undefined
  return !!rt && Array.isArray(rt.ex) && String(rt.ex[slot]?.id) === String(exId)
}

/** The routines that hold `exId`, each with the first slot of it: what "Save to one routine" offers. */
export function routinesWith(routines: unknown, exId: string): Array<{ routineId: string, name: string, slot: number }> {
  if (!Array.isArray(routines)) return []
  const out: Array<{ routineId: string, name: string, slot: number }> = []
  for (const r of routines as Array<{ id?: unknown, name?: unknown, ex?: Array<{ id?: unknown }> }>) {
    if (!r || typeof r.id !== 'string' || !Array.isArray(r.ex)) continue
    const slot = r.ex.findIndex(e => String(e?.id) === String(exId))
    if (slot >= 0) out.push({ routineId: r.id, name: typeof r.name === 'string' ? r.name : '', slot })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// An off-machine station, logged for one person (group circuit)

export interface StationWorkout {
  id: string
  d: string
  start: number
  end: number
  name: string
  routineIds: string[]
  entries: Array<{ id: string, sets: Array<{ w: number, r?: number, sec?: number, done: true }> }>
}

const pad = (n: number): string => String(n).padStart(2, '0')
const localDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/**
 * One ticked station as a workout for that person's history: one set of the station's reps (or
 * seconds) at `w` in their unit (0 for a body-weight station). The id is minted once, when it is
 * ticked, and reused on every retry. Null for a station with neither reps nor seconds.
 */
export function stationWorkout(opts: { id: string, station: Station, w?: number | null, name: string, routineId?: string | null, at: number }): StationWorkout | null {
  const { station } = opts
  if (!opts.id || !station?.id || !(station.reps > 0 || station.sec > 0)) return null
  const w = Math.max(0, Math.round((Number(opts.w) || 0) * 10) / 10)
  const set = station.reps > 0 ? { w, r: station.reps, done: true as const } : { w, sec: station.sec, done: true as const }
  return {
    id: opts.id, d: localDay(opts.at), start: opts.at, end: opts.at, name: (opts.name || 'Circuit').slice(0, 80),
    routineIds: opts.routineId ? [opts.routineId] : [],
    entries: [{ id: station.id, sets: [set] }],
  }
}
