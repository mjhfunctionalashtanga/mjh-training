// Solo on the Vitruvian trainer (owner, 2026-12-11: "Quick · Solo · Group"): your own plan, one of
// your routines or today's, run set by set on the machine. Pure: which slots of a routine the machine
// can do (a cable exercise, or a slot with machine settings), and where you are in them.
//
// A slot's machine settings (`vitruvian`, saved with "Save to a routine") are its starting point; a
// cable slot without them keeps the weight on screen and takes only the reps, so nothing heavier
// than what you chose loads by itself. The trainer applies the step and files each set as before.
import { VITRUVIAN_SHELF_PREFIX } from './trainer-classes.ts'

export interface SoloStep {
  /** The slot's index in the routine (the "Save to a routine" target). */
  slot: number
  exId: string
  /** Planned sets for this slot (at least 1). */
  sets: number
  /** Planned reps, when the slot has a number. */
  reps: number | null
  /** The slot's saved machine settings, as stored (the trainer cleans them). */
  vitruvian: unknown
}

export interface SoloRoutine { id: string, name: string, steps: SoloStep[] }

/** Where you are: the routine, the step, and the sets done in it. */
export interface SoloRun { routineId: string, step: number, done: number }

interface SlotLike { id?: unknown, sets?: unknown, reps?: unknown, vitruvian?: unknown }
interface RoutineLike { id?: unknown, name?: unknown, ex?: unknown }

const count = (v: unknown): number | null => {
  if (Array.isArray(v)) return v.length || null
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 10) : NaN
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** The slots of a routine the machine can run, in order. `canRun(slot)`: a cable exercise or machine settings. */
export function soloSteps(rt: unknown, canRun: (slot: SlotLike) => boolean): SoloStep[] {
  const ex = (rt as RoutineLike | null)?.ex
  if (!Array.isArray(ex)) return []
  const out: SoloStep[] = []
  ex.forEach((e: SlotLike, i: number) => {
    if (!e || e.id == null || !canRun(e)) return
    out.push({ slot: i, exId: String(e.id), sets: count(e.sets) ?? 1, reps: count(e.reps), vitruvian: e.vitruvian ?? null })
  })
  return out
}

/** Every routine with at least one step, in the routines' order; `first` (today's) go first. */
export function soloRoutines(routines: unknown, canRun: (slot: SlotLike) => boolean, first: readonly string[] = []): SoloRoutine[] {
  const list = (Array.isArray(routines) ? routines : []) as RoutineLike[]
  const all = list.map(rt => ({ id: String(rt?.id ?? ''), name: typeof rt?.name === 'string' ? rt.name : '', steps: soloSteps(rt, canRun) }))
    .filter(r => r.id && r.steps.length)
  const head = first.map(id => all.find(r => r.id === String(id))).filter((r): r is SoloRoutine => !!r)
  return [...head, ...all.filter(r => !head.includes(r))]
}

export const startRun = (routineId: string): SoloRun => ({ routineId, step: 0, done: 0 })

/** One set of the current step is done: the next set, or the next step once its sets are in. */
export function afterSet(run: SoloRun, steps: readonly SoloStep[]): SoloRun {
  const st = steps[run.step]
  if (!st) return run
  const done = run.done + 1
  return done >= st.sets ? { ...run, step: run.step + 1, done: 0 } : { ...run, done }
}

/** Skips to the next step. */
export const nextStep = (run: SoloRun): SoloRun => ({ ...run, step: run.step + 1, done: 0 })

/** Past the last step: the routine is done. */
export const runFinished = (run: SoloRun, steps: readonly SoloStep[]): boolean => run.step >= steps.length

// "Run a routine…" (owner, 2026-12-11: "Run a Routine should offer a filter button: <Vitruvian Only>
// <My Routines>"). Two chips at the top of the sheet: Vitruvian only is the Vitruvian only shelf, the
// same classes Group shows there (trainer-classes.ts shelvesOf), grouped by focus; My routines is
// your own, every routine Solo can run that is not on the shelf. The last chip is kept.
// A shelf workout runs in Solo the way Group runs it: its parts (A1 round 1, A2 round 1, ...), one
// lifted set each (the trainer reuses Group's class stepping for it).

export type SoloFilter = 'vitruvian' | 'mine'
export const SOLO_FILTERS: readonly SoloFilter[] = ['vitruvian', 'mine']
export const SOLO_FILTER_KEY = 'mjh_vitruvian_run_filter_v1'

/** The chip chosen last, "My routines" when none (or the storage is out of reach). */
export function readSoloFilter(store: Pick<Storage, 'getItem'> | null | undefined = globalThis.localStorage): SoloFilter {
  try {
    const v = store?.getItem(SOLO_FILTER_KEY)
    return SOLO_FILTERS.includes(v as SoloFilter) ? v as SoloFilter : 'mine'
  } catch { return 'mine' }
}

export function writeSoloFilter(f: SoloFilter, store: Pick<Storage, 'setItem'> | null | undefined = globalThis.localStorage): void {
  try { if (SOLO_FILTERS.includes(f)) store?.setItem(SOLO_FILTER_KEY, f) } catch { /* kept for this visit only */ }
}

const isShelfName = (name: string) => name.startsWith(VITRUVIAN_SHELF_PREFIX)

/** A shelf name's focus and the rest: "Vitruvian · Upper Pull · 20 min · 1" is "Upper Pull" and "20 min · 1". */
export function shelfFocus(name: string): { focus: string, rest: string } {
  const parts = (isShelfName(name) ? name.slice(VITRUVIAN_SHELF_PREFIX.length) : name).split(' · ')
  const focus = (parts[0] ?? '').trim()
  return { focus, rest: parts.slice(1).join(' · ').trim() || name }
}

export interface SheetRoutine { id: string, name: string, today?: boolean }
export interface SoloSheetLists<R extends SheetRoutine> {
  /** The shelf, by focus in the order each focus first comes. */
  vitruvian: Array<{ focus: string, items: Array<{ id: string, name: string, rest: string }> }>
  mine: R[]
  counts: Record<SoloFilter, number>
}

/** What each chip lists. `solo`: the routines Solo can run (soloRoutines); `shelf`: the Vitruvian only shelf's classes. */
export function soloSheetLists<R extends SheetRoutine>(solo: readonly R[], shelf: ReadonlyArray<{ id: string, name: string }>): SoloSheetLists<R> {
  const mine = solo.filter(r => !isShelfName(r.name))
  const groups: SoloSheetLists<R>['vitruvian'] = []
  let n = 0
  for (const c of shelf) {
    if (!isShelfName(c.name)) continue
    const { focus, rest } = shelfFocus(c.name)
    let g = groups.find(x => x.focus === focus)
    if (!g) groups.push(g = { focus, items: [] })
    g.items.push({ id: c.id, name: c.name, rest })
    n++
  }
  return { vitruvian: groups, mine, counts: { vitruvian: n, mine: mine.length } }
}
