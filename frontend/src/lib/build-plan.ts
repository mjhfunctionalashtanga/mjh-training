// Build a plan (MJH Training fork, owner 2026-12-18): Plan's way in when no program runs, three
// steps at most.
//   1. Start from: a program you have (yours or one your coach tagged you on), your own routines
//      (2 to 6, one a day), or Pick for me (days chosen from your library, a spread of focus).
//   2. Days: how many a week and which weekdays (getDay numbers; the fixed week's days first).
//   3. How you like to train: the How / With / Duration every day opens on (the program's `how`
//      and `minutes`, read by version-picker.ts defaultChoice).
// Then a program of steps (step-programs.ts) is saved and started, and the calendar fills.
// `undoBuild` puts back what was there. Pure.
import { todayISO, uid } from './format.js'
import { saveProgram, startProgram, programsFor, type PState, type StepProgram } from './step-programs.ts'
import { programmeById, isStepProgramme } from './programmes.js'
import { shortName } from './routine-meta.ts'
import { routineTags } from './routine-tags.js'
import { isGroupWorkout } from './pick-for-me.ts'
import { HOW, CIRCUITS, WITH, DURATIONS, type Choice } from './version-picker.ts'

type Routine = { id: string; name?: unknown; ex?: unknown; built?: unknown; people?: unknown; [key: string]: unknown }
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const routinesOf = (S: PState) => (Array.isArray(S.routines) ? S.routines : []) as Routine[]

export type Source = { from: 'program'; programId: string } | { from: 'routines'; routineIds: string[] } | { from: 'pick'; count: number }
/** `person`: your first name, left out of the steps' names ("Jordan · Day 1" → "Day 1"). */
/** `library`: routines picked from outside your list (the app's own, under "All routines"), copied in when used. */
export interface BuildInput { source: Source; days: number[]; way: Choice; name?: string; person?: string; library?: Routine[] }

export const MIN_DAYS = 2
export const MAX_DAYS = 6

/** The weekdays to offer first: the fixed week's training days, else Mon, Wed, Fri. */
export function defaultDays(S: PState): number[] {
  const week = isMap(S.week) ? S.week as Record<string, unknown> : {}
  const days = Object.entries(week).filter(([, v]) => Array.isArray(v) && v.length).map(([k]) => Number(k)).filter(d => d >= 0 && d <= 6).sort()
  return days.length ? days : [1, 3, 5]
}

/** Your own routines a plan may use: not built for a day, not a class, not tagged for someone else. */
export function ownRoutines(S: PState): Routine[] {
  return routinesOf(S).filter(r => r && !r.built && !isGroupWorkout(r as never) && !(Array.isArray(r.people) && r.people.length))
}

/**
 * Pick for me's days: `count` of your routines, one of each focus in turn (upper, lower, full, …),
 * so a week has a spread; the order of your library within a focus.
 */
export function pickDays(S: PState, count: number, exInfo?: unknown): string[] {
  const n = Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.round(count) || MIN_DAYS))
  const groups = new Map<string, Routine[]>()
  // One version of a day: "Studio · Day 1" and "Day 1" are the same day.
  const seen = new Set<string>()
  for (const r of ownRoutines(S)) {
    const day = shortName(String(r.name ?? ''), { drop: ['Studio', 'Vitruvian', 'Circuit', 'Plain', 'Home', 'Gym'] }).toLowerCase()
    if (seen.has(day)) continue
    seen.add(day)
    const focus = String((routineTags(r, exInfo as never) as { focus?: unknown }).focus || 'other')
    groups.set(focus, [...(groups.get(focus) ?? []), r])
  }
  const lists = [...groups.values()]
  const out: string[] = []
  for (let i = 0; out.length < n && lists.some(l => l.length > i); i++) for (const l of lists) { const r = l[i]; if (r && out.length < n) out.push(r.id) }
  return out
}

const cleanWay = (c: Choice) => ({
  how: (HOW as readonly string[]).includes(c.how) ? c.how : 'sets',
  ...(c.how === 'circuit' ? { circuit: (CIRCUITS as readonly string[]).includes(String(c.circuit)) ? c.circuit : 'amrap' } : {}),
  with: (WITH as readonly string[]).includes(c.with) ? c.with : 'presets',
  ...(c.bar ? { bar: true } : {}),
})

export interface BuildSnapshot { programmes: unknown; programme: unknown; rotation: unknown; queue: unknown; scheduleMode: unknown; week: unknown; added?: string[] }

/**
 * Picked ids that are not in your list yet come in from `library` as copies with fresh ids (inside
 * store.update). Returns the ids to use, in the same order, and the ids it added.
 */
export function bringIn(s: PState, ids: string[], library: Routine[] = []): { ids: string[]; added: string[] } {
  const added: string[] = []
  const out = ids.map(x => {
    if (routinesOf(s).some(r => r.id === x)) return x
    const src = library.find(r => r && r.id === x)
    if (!src) return x
    const { builtin: _b, ...rest } = JSON.parse(JSON.stringify(src)) as Routine
    const copy = { ...rest, id: uid() }
    if (!Array.isArray(s.routines)) s.routines = [] as never
    ;(s.routines as Routine[]).push(copy)
    added.push(copy.id)
    return copy.id
  })
  return { ids: out, added }
}


/**
 * Saves and starts the plan (inside store.update). Returns `{ id, snap }`, or null when the
 * source gives fewer than two days. The days a week are `days` (one step a training day).
 */
export function buildPlan(s: PState, input: BuildInput, { today = todayISO(), now = Date.now(), id = uid(), exInfo }: { today?: string; now?: number; id?: string; exInfo?: unknown } = {}): { id: string; snap: BuildSnapshot } | null {
  const snap: BuildSnapshot = JSON.parse(JSON.stringify({ programmes: s.programmes ?? null, programme: s.programme ?? null, rotation: s.rotation ?? null, queue: s.queue ?? null, scheduleMode: s.scheduleMode ?? null, week: s.week ?? {} }))
  const days = [...new Set(input.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  const way = cleanWay(input.way)
  const minutes = DURATIONS.includes(input.way.minutes as typeof DURATIONS[number]) ? input.way.minutes : undefined
  const extra = { ...(days.length ? { trainDays: days } : {}), how: way, ...(minutes ? { minutes } : {}) }
  let pid: string
  const drop = () => { if (snap.added?.length) s.routines = routinesOf(s).filter(r => !snap.added!.includes(r.id)) as never; return null }
  if (input.source.from === 'program') {
    const p = programmeById(s, input.source.programId) as StepProgram | null
    if (!p || !isStepProgramme(p)) return null
    const saved = saveProgram(s, { ...(s.programmes as Record<string, object>)[p.id], ...p, ...extra })
    if (!saved) return null
    pid = saved.id
  } else {
    let wanted = input.source.from === 'routines' ? input.source.routineIds : pickDays(s, input.source.count, exInfo)
    if (input.source.from === 'routines' && input.library?.length) {
      const got = bringIn(s, wanted, input.library)
      wanted = got.ids
      snap.added = got.added
    }
    const ids = wanted
      .filter(x => routinesOf(s).some(r => r.id === x)).slice(0, MAX_DAYS)
    if (ids.length < MIN_DAYS) return drop()
    const steps = ids.map(rid => {
      const r = routinesOf(s).find(x => x.id === rid)!
      return { id: uid(), name: shortName(String(r.name ?? ''), { person: input.person || '' }) || String(r.name ?? ''), versions: [{ routineId: rid, label: '' }] }
    })
    const saved = saveProgram(s, { id, name: input.name || 'My plan', version: '', steps, ...extra })
    if (!saved) return drop()
    pid = saved.id
  }
  if (!startProgram(s, pid, { today, now })) return drop()
  // The plan is the week now: the fixed week's routines would stack on its days. The program keeps
  // the week it replaced (its run's `saved`), so stopping it brings that back.
  s.week = {}
  return { id: pid, snap }
}

/** Puts back the program list and what ran before the plan (inside store.update). */
export function undoBuild(s: PState, snap: BuildSnapshot) {
  s.programmes = snap.programmes as never
  s.programme = snap.programme as never
  s.rotation = snap.rotation as never
  s.queue = snap.queue as never
  s.scheduleMode = snap.scheduleMode as never
  s.week = snap.week as never
  if (snap.added?.length && Array.isArray(s.routines)) s.routines = (s.routines as Routine[]).filter(r => !snap.added!.includes(r.id)) as never
}

/** The programs to start from: yours and the ones your coach tagged you on. */
export const startablePrograms = (S: PState) => programsFor(S)
