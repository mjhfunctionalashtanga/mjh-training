// "Pick for me" (MJH Training fork, owner 2026-12-18; design and sample output in
// docs/dev/pick-for-me.md). A member says what they have today (Vitruvian, Weights, Bodyweight,
// Rowing; any mix) and how long (20, 30, 45, 60 min), and gets the workout for where they are in
// their program: the saved version of that step when one fits, else one built from it.
//
//   buildVariant(workout, { equipment, minutes })   the workout redone for that equipment and time
//   pickFor({ program, routines, history, equipment, minutes })   the step, its workout, and why
//
// Building keeps the workout's shape (its circuits, supersets and order), keeps every exercise the
// member can do as it is, and swaps the rest for the closest thing in the equipment they have
// (exercise-swap.ts), prescribed for it (prescription.ts); then fits it to the time. Body weight is
// always at hand: a push-up stays a push-up whatever was picked. With Rowing picked, the rower takes
// the first conditioning station of each block (else a 5-minute row opens the session), since a
// member who picked it wants to row. Pure: no clock, no randomness, the same input gives the same
// workout, and its id is worked out from what it was built from.
import {
  isMachineSlot, makeLibrary, slotEquipment, type EqClass, type ExLike, type Library, type Movement,
} from './movement-model.ts'
import { CLASSES_OF_CHOICE, EQUIP_CHOICES, KIT, choiceOfClass, hash, rankSubstitutes, type EquipChoice, type Kit } from './exercise-swap.ts'
import { fitMinutes, minutesOf, rxText, translateSlot, type Prescription, type RoutineLike, type Slot } from './prescription.ts'
import { bucketOf, collectionOf } from './routine-tags.js'

export { EQUIP_CHOICES, KIT, type EquipChoice, type Kit }
export const MINUTE_CHOICES = [20, 30, 45, 60] as const

/** The catalogue id of the rower (catalogue "rowing (with rowing machine)"). */
export const ROWER_ID = '1161'

/** The words a variant's name carries, by choice (names are the coach's, in English, like his routines). */
export const CHOICE_LABEL: Readonly<Record<EquipChoice, string>> = Object.freeze({ vitruvian: 'Vitruvian', weights: 'Weights', bodyweight: 'Bodyweight', rowing: 'Rowing' })
export const KIT_LABEL: Readonly<Record<Kit, string>> = Object.freeze({ pullupBar: 'Pull-up bar' })

/** Where a variant came from, for the program to count it as the same step. */
export interface Continuity {
  /** The workout it was built from (the step's own workout). */
  sourceId: string
  /** The program step's key, when it was picked for one. */
  step?: string
  programId?: string
  equipment: EquipChoice[]
  /** Kit it was built with (a pull-up bar), [] when none. */
  kit: Kit[]
  /** Built for a group (a class): at most one Vitruvian station per circuit. */
  group: boolean
  minutes: number
}

export interface Swap {
  /** Index of the slot in the new workout. */
  index: number
  fromId: string
  toId: string | null
  from: string
  to: string | null
  /** 'equipment': swapped for the equipment; 'rowing': the rower took a conditioning station;
   *  'none': nothing fits, kept as it was; 'added': a slot that was not there (the opening row). */
  reason: 'equipment' | 'rowing' | 'none' | 'added'
  rx: Prescription | null
  /** Plain English for logs and the doc: "cable bench press → push-up, 3 × 12". */
  text: string
}

export interface Variant {
  workout: RoutineLike & { continuity: Continuity }
  swaps: Swap[]
  continuity: Continuity
  minutes: { before: number, after: number, target: number, fit: 'ok' | 'over' | 'under' }
  /** Exercise ids of accessory blocks left out to fit the time. */
  dropped: string[]
}

export interface BuildOptions {
  equipment: readonly EquipChoice[]
  minutes: number
  /** Kit at hand besides the equipment (KIT): ['pullupBar']. Absent: none. */
  kit?: readonly Kit[]
  /**
   * Trained by a group (a class): at most one Vitruvian station per circuit, as the classes are
   * built, and the other loaded stations go to body weight (or the rower). Absent: a class by its
   * name (isGroupWorkout). False: one person alone, anything loaded may go on the machine.
   */
  group?: boolean
  /** The exercises to swap from and to: the catalogue, or allExercises(S). */
  exercises: readonly ExLike[]
  /** The program step this is for (kept in `continuity`). */
  step?: string
  programId?: string
  /** Body weight always allowed (default true). */
  bodyweightAlways?: boolean
  /** Some variety among equally good swaps. */
  seed?: string | number
}

const SEP = ' · '
/** Name parts a variant replaces: an equipment, a place or a length. */
const NAME_NOISE = /^(vitruvian|weights?|bodyweight|body weight|rowing|dumbbells?|kettlebells?|barbell|pull-?up bar|studio|home|gym|\d{1,3}\s*min)$/i
/** A name part made only of those, joined by "+" ("Weights + Rowing"). */
const isNoise = (seg: string) => seg.split('+').every(p => NAME_NOISE.test(p.trim()))

/** "Starting Strength B · Studio · 45 min" + Bodyweight, 30 → "Starting Strength B · Bodyweight · 30 min". */
export function variantName(name: string, equipment: readonly EquipChoice[], minutes: number, kit: readonly Kit[] = []): string {
  const kept = String(name || '').split(SEP).map(s => s.trim()).filter(s => s && !isNoise(s))
  const label = [...EQUIP_CHOICES.filter(c => equipment.includes(c)).map(c => CHOICE_LABEL[c]), ...KIT.filter(k => kit.includes(k)).map(k => KIT_LABEL[k])].join(' + ')
  return [...(kept.length ? kept : ['Workout']), label, `${minutes} min`].filter(Boolean).join(SEP)
}

/** The classes a set of choices allows. */
export function allowedClasses(equipment: readonly EquipChoice[]): Set<EqClass> {
  const out = new Set<EqClass>()
  for (const c of equipment) for (const k of CLASSES_OF_CHOICE[c] ?? []) out.add(k)
  return out
}

const cleanChoices = (v: readonly unknown[] | null | undefined): EquipChoice[] =>
  EQUIP_CHOICES.filter(c => (v ?? []).includes(c))
const cleanKit = (v: readonly unknown[] | null | undefined): Kit[] => KIT.filter(k => (v ?? []).includes(k))

/**
 * A workout trained by a group: a class by its name, the way the routine list files it under
 * Classes ("Class 003 · …", "Small group …"). Not by its shape: the coach's one-person workouts are
 * circuits of stations too.
 */
export function isGroupWorkout(rt: RoutineLike | null | undefined): boolean {
  return !!rt && collectionOf(rt, { coach: true, people: [] }).collection === 'classes'
}

/** A slot's movement (null for an id the library does not have). */
const moveOfSlot = (lib: Library) => (s: Slot): Movement | null => lib.movement(String(s.id))

/** Mobility and warm-up moves stay whatever the equipment (a foam roller, a stretch). */
const alwaysKept = (m: Movement | null) => !m || m.pattern === 'mobility' || m.pattern === 'neck' || m.eq === 'unknown' || m.pattern === 'unknown'

/**
 * The equipment a workout needs, as choices: what its slots use, body weight left out (always at
 * hand). `other: true` when a slot needs something no choice covers (a gym cable, a band, a sled).
 * A routine's own `equipment` (an array of choices, set by the coach) wins.
 */
export function equipmentTags(rt: RoutineLike | null | undefined, exercises: readonly ExLike[]): { needs: EquipChoice[], kit: Kit[], other: boolean } {
  const lib = makeLibrary(exercises)
  // Kit: its own `kit` (a variant's) wins; else a pull-up bar when anything in it needs one.
  const ownKit = (rt as { kit?: unknown } | null)?.kit
  const kitSet = new Set<Kit>(Array.isArray(ownKit) ? cleanKit(ownKit) : [])
  if (!Array.isArray(ownKit)) for (const s of rt?.ex ?? []) if (s && s.id != null && lib.movement(String(s.id))?.needsBar) kitSet.add('pullupBar')
  const kit = KIT.filter(k => kitSet.has(k))
  const own = (rt as { equipment?: unknown } | null)?.equipment
  if (Array.isArray(own)) return { needs: cleanChoices(own).filter(c => c !== 'bodyweight'), kit, other: false }
  const needs = new Set<EquipChoice>()
  let other = false
  for (const s of rt?.ex ?? []) {
    if (!s || s.id == null) continue
    const m = lib.movement(String(s.id))
    if (!isMachineSlot(s) && alwaysKept(m)) continue
    const eq = slotEquipment(s, m)
    const c = choiceOfClass(eq)
    if (c) { if (c !== 'bodyweight') needs.add(c) } else other = true
  }
  return { needs: EQUIP_CHOICES.filter(c => needs.has(c)), kit, other }
}

const inClock = (s: Slot) => !!s.sg && !!s.sgCircuit && typeof s.sgCircuit === 'object'

/** The workout redone for the equipment and the time picked. */
export function buildVariant(workout: RoutineLike, opts: BuildOptions): Variant {
  const lib = makeLibrary(opts.exercises)
  const equipment = cleanChoices(opts.equipment)
  const allowed = allowedClasses(equipment)
  const kit = cleanKit(opts.kit)
  const kitSet = new Set<Kit>(kit)
  const group = opts.group ?? isGroupWorkout(workout)
  const bodyweightAlways = opts.bodyweightAlways !== false
  const fallback = new Set<EqClass>(bodyweightAlways ? ['bodyweight'] : [])
  const can = (eq: EqClass) => allowed.has(eq) || fallback.has(eq)
  const src: Slot[] = (workout.ex ?? []).filter((s): s is Slot => !!s && s.id != null).map(s => ({ ...s, id: String(s.id) }))
  const moves = src.map(moveOfSlot(lib))
  // Which slots stay: the member can do them as they are.
  const keep = src.map((s, i) => {
    const m = moves[i] ?? null
    if (isMachineSlot(s)) return allowed.has('vitruvian')
    // No bar: a pull-up (or anything that hangs from one) goes to a bar-free pull.
    if (m?.needsBar && !kitSet.has('pullupBar')) return false
    if (alwaysKept(m)) return true
    return can(slotEquipment(s, m))
  })
  // Rowing picked: the rower takes the first conditioning station of each block it is not in yet.
  const rowHere = new Set<number>()
  if (allowed.has('rower') && lib.movement(ROWER_ID)) {
    const seenBlocks = new Set<string>()
    src.forEach((s, i) => {
      const m = moves[i]
      const block = s.sg ? `sg:${String(s.sg)}` : `i:${i}`
      if (m?.pattern !== 'conditioning' || seenBlocks.has(block)) return
      seenBlocks.add(block)
      if (m.eq !== 'rower') { rowHere.add(i); keep[i] = false }
    })
  }
  // A group: one Vitruvian station per circuit. The first one kept stays, any more are swapped,
  // and a swap goes on the machine only in a circuit that has none yet.
  const blockOf = (s: Slot, i: number) => (s.sg ? `sg:${String(s.sg)}` : `i:${i}`)
  const onMachine = new Set<string>()
  const machineAt = (i: number) => {
    const s = src[i]
    return !!s && (isMachineSlot(s) || slotEquipment(s, moves[i] ?? null) === 'vitruvian')
  }
  if (group) src.forEach((s, i) => {
    if (!keep[i] || !machineAt(i)) return
    if (onMachine.has(blockOf(s, i))) keep[i] = false
    else onMachine.add(blockOf(s, i))
  })
  const offMachine = new Set<EqClass>([...allowed].filter(c => c !== 'vitruvian'))
  const used = new Set<string>(src.filter((_, i) => keep[i]).map(s => s.id))
  const swaps: Swap[] = []
  const out: Slot[] = src.map((s, i) => {
    const m = moves[i] ?? null
    if (keep[i] || !m) return { ...s }
    const pick = rowHere.has(i)
      ? lib.movement(ROWER_ID)
      : rankSubstitutes(m, lib, { allowed: group && onMachine.has(blockOf(s, i)) ? offMachine : allowed, fallback, avoid: used, seed: opts.seed, kit: kitSet })[0]?.m ?? null
    if (!pick) {
      swaps.push({ index: i, fromId: s.id, toId: null, from: m.name, to: null, reason: 'none', rx: null, text: `${m.name}: nothing fits, kept` })
      return { ...s }
    }
    used.add(pick.id)
    if (group && pick.eq === 'vitruvian') onMachine.add(blockOf(s, i))
    const { slot, rx } = translateSlot(s, m, pick, { inClock: inClock(s) })
    swaps.push({ index: i, fromId: s.id, toId: pick.id, from: m.name, to: pick.name, reason: rowHere.has(i) ? 'rowing' : 'equipment', rx, text: `${m.name} → ${pick.name}, ${rxText(rx)}` })
    return slot
  })
  // Rowing picked and still no rower: a 5-minute row opens the session.
  let ex = out
  const opening = allowed.has('rower') && lib.movement(ROWER_ID) && !out.some(s => String(s.id) === ROWER_ID)
  if (opening) {
    const row: Slot = { id: ROWER_ID, sets: 1, mode: 'cardio', min: 5 }
    ex = [row, ...out]
    for (const sw of swaps) sw.index += 1
    swaps.unshift({ index: 0, fromId: '', toId: ROWER_ID, from: '', to: lib.movement(ROWER_ID)?.name ?? 'row', reason: 'added', rx: { sets: 1, min: 5, load: 'none' }, text: 'Opening row, 1 × 5 min' })
  }
  // The time.
  const fit = fitMinutes(ex, opts.minutes, moveOfSlot(lib))
  // Swaps of slots left out go; the rest point at their slot's new place.
  const kept: Swap[] = []
  for (const sw of swaps) {
    const at = fit.from.indexOf(sw.index)
    if (at < 0) continue
    // The sets after fitting the time.
    const slot = fit.ex[at]
    const rx = sw.rx && slot ? { ...sw.rx, sets: Number(slot.sets) || sw.rx.sets } : sw.rx
    const text = rx && sw.reason !== 'none' ? (sw.reason === 'added' ? `Opening row, ${rxText(rx)}` : `${sw.from} → ${sw.to}, ${rxText(rx)}`) : sw.text
    kept.push({ ...sw, index: at, rx, text })
  }
  const continuity: Continuity = {
    sourceId: String(workout.id ?? ''),
    ...(opts.step != null ? { step: String(opts.step) } : {}),
    ...(opts.programId != null ? { programId: String(opts.programId) } : {}),
    equipment,
    kit,
    group,
    minutes: opts.minutes,
  }
  // Not inherited: the source's own tags, folder and id, its sync stamp (the store stamps a save)
  // and its origin (a copy from the library or a trainer; the variant is no such copy).
  const { tags: _tags, folder: _folder, id: _id, continuity: _c, equipment: _e, kit: _k, _ts: _stamp, origin: _origin, ...rest } = workout as RoutineLike & Record<string, unknown>
  const key = `${continuity.sourceId}|${equipment.join('+')}|${kit.join('+')}|${group ? 'group' : ''}|${opts.minutes}|${opts.seed ?? ''}`
  const built = {
    ...rest,
    id: `pick-${continuity.sourceId}-${hash(key).toString(36)}`,
    name: variantName(String(workout.name ?? ''), equipment, opts.minutes, kit),
    ex: fit.ex,
    continuity,
  }
  return {
    workout: built,
    swaps: kept,
    continuity,
    minutes: { before: minutesOf(src), after: fit.after, target: opts.minutes, fit: fit.fit },
    dropped: fit.dropped,
  }
}

// ---------------------------------------------------------------------------------------------
// Programs

/**
 * A program: workouts coupled in order, done in turn and around again ("A, B, A, B, ...").
 * `workoutId` is the step's own workout (a routine id). Kept minimal on purpose: the UI round
 * stores it where it likes (docs/dev/pick-for-me.md, "The program shape").
 */
export interface Program {
  id: string
  name?: string
  steps: ProgramStep[]
}
export interface ProgramStep {
  /** Stable within the program: "A", "B", or an id. */
  key: string
  workoutId: string
  label?: string
}

/**
 * A program from one of the app's programmes (lib/programmes.js) run as a loop: its `sequence` of
 * routine ids, rest days left out. Each place in the loop is a step of its own, keyed by its
 * position ("0", "1", ...), so A, B, A, C counts the two A's apart. Null without a sequence.
 */
export function programFromSequence(p: { id?: unknown, name?: unknown, sequence?: unknown } | null | undefined): Program | null {
  const seq = Array.isArray(p?.sequence) ? p.sequence : []
  const steps: ProgramStep[] = []
  seq.forEach((rid, i) => { if (typeof rid === 'string' && rid && rid !== 'rest') steps.push({ key: String(i), workoutId: rid }) })
  return steps.length ? { id: String(p?.id ?? ''), ...(typeof p?.name === 'string' ? { name: p.name } : {}), steps } : null
}

/** What pickFor reads of a logged workout (types/model.ts Workout). */
export interface DoneLike {
  d?: string
  start?: number
  routineIds?: unknown
  routineId?: unknown
  continuity?: { sourceId?: unknown, step?: unknown, programId?: unknown } | null
}

/** What pickFor reads of a routine: the app's routine, maybe a saved variant (`continuity`). */
export type SavedRoutine = RoutineLike & { continuity?: Partial<Continuity> | null, equipment?: unknown }

export interface PickInput {
  program: Program
  /** The routines it may use: the step workouts and their saved variants. */
  routines: readonly SavedRoutine[]
  /** The person's logged workouts, any order. */
  history: readonly DoneLike[]
  equipment: readonly EquipChoice[]
  /** Kit at hand (KIT): ['pullupBar']. Absent: none. */
  kit?: readonly Kit[]
  /** Trained by a group (buildVariant `group`). Absent: a class by its name. */
  group?: boolean
  minutes: number
  exercises: readonly ExLike[]
  bodyweightAlways?: boolean
  seed?: string | number
}

export interface Pick {
  step: ProgramStep
  stepIndex: number
  workout: RoutineLike
  /** 'saved': a saved version fits as it is; 'scaled': a saved version that fits the equipment, fitted to the time;
   *  'built': built from the step's workout; 'missing': the step's workout is not there. */
  kind: 'saved' | 'scaled' | 'built' | 'missing'
  /** The variant when one was made (scaled or built), with its swaps. */
  variant: Variant | null
  /** The step done last (null when nothing yet). */
  lastStepIndex: number | null
  reason: string
}

const timeOf = (w: DoneLike): number => (Number.isFinite(w.start) && Number(w.start) > 0 ? Number(w.start) : Date.parse(String(w.d ?? '')) || 0)
const idsOf = (w: DoneLike): string[] => [...(Array.isArray(w.routineIds) ? w.routineIds : []), w.routineId].filter(x => x != null && x !== '').map(String)

/** The step a logged workout counts for, or -1. */
export function stepOfDone(program: Program, routines: readonly SavedRoutine[], w: DoneLike): number {
  const c = w.continuity
  if (c && (c.programId == null || String(c.programId) === program.id)) {
    if (c.step != null) { const i = program.steps.findIndex(s => s.key === String(c.step)); if (i >= 0) return i }
    if (c.sourceId != null) { const i = program.steps.findIndex(s => s.workoutId === String(c.sourceId)); if (i >= 0) return i }
  }
  for (const id of idsOf(w)) {
    const direct = program.steps.findIndex(s => s.workoutId === id)
    if (direct >= 0) return direct
    const rt = routines.find(r => String(r.id) === id)
    const src = rt?.continuity?.sourceId
    if (src != null) {
      const byStep = rt?.continuity?.step != null ? program.steps.findIndex(s => s.key === String(rt.continuity?.step)) : -1
      if (byStep >= 0) return byStep
      const i = program.steps.findIndex(s => s.workoutId === String(src))
      if (i >= 0) return i
    }
  }
  return -1
}

/** The step done last (newest first by start, else by day), or null. */
export function lastStep(program: Program, routines: readonly SavedRoutine[], history: readonly DoneLike[]): number | null {
  const sorted = [...history].sort((a, b) => timeOf(b) - timeOf(a))
  for (const w of sorted) { const i = stepOfDone(program, routines, w); if (i >= 0) return i }
  return null
}

/** The routines that are this step: its own workout first, then its saved variants. */
export function versionsOf(step: ProgramStep, routines: readonly SavedRoutine[]): SavedRoutine[] {
  const own = routines.find(r => String(r.id) === step.workoutId)
  const saved = routines.filter(r => r !== own && r.continuity && String(r.continuity.sourceId ?? '') === step.workoutId
    && (r.continuity.step == null || String(r.continuity.step) === step.key))
  return own ? [own, ...saved] : saved
}

/**
 * What to train now: the step after the last one done (the first when none), and its workout for
 * the equipment and time picked. A saved version that needs nothing beyond the equipment picked
 * and lasts the same (the same time chip) is used as it is; one that fits the equipment only is
 * fitted to the time; otherwise one is built from the step's own workout.
 */
/** The most Vitruvian stations in one circuit (or superset) of a workout. */
export function machinesPerCircuit(rt: RoutineLike, lib: Library): number {
  const n = new Map<string, number>()
  for (const s of rt.ex ?? []) {
    if (!s || s.id == null || !s.sg) continue
    const slot = { ...s, id: String(s.id) } as Slot
    if (isMachineSlot(slot) || slotEquipment(slot, lib.movement(slot.id)) === 'vitruvian') n.set(String(s.sg), (n.get(String(s.sg)) ?? 0) + 1)
  }
  return Math.max(0, ...n.values())
}

export function pickFor(input: PickInput): Pick | null {
  const { program } = input
  if (!program?.steps?.length) return null
  const last = lastStep(program, input.routines, input.history)
  const stepIndex = last == null ? 0 : (last + 1) % program.steps.length
  const step = program.steps[stepIndex]
  if (!step) return null
  const equipment = cleanChoices(input.equipment)
  const chosen = new Set(equipment)
  const kit = cleanKit(input.kit)
  const versions = versionsOf(step, input.routines)
  // For a class, a saved version with two machine stations in a circuit does not fit as it is.
  const source = input.routines.find(r => String(r.id) === step.workoutId)
  const group = input.group ?? isGroupWorkout(source ?? null)
  const lib = group ? makeLibrary(input.exercises) : null
  const where = last == null ? 'first step' : `after ${program.steps[last]?.label ?? program.steps[last]?.key}`
  const base = { step, stepIndex, lastStepIndex: last }
  const fits = versions.map(rt => {
    const tags = equipmentTags(rt, input.exercises)
    const okEq = !tags.other && tags.needs.every(c => chosen.has(c)) && tags.kit.every(k => kit.includes(k))
      && (!lib || machinesPerCircuit(rt, lib) <= 1)
    const min = minutesOf(rt.ex ?? [])
    const named = /(\d{1,3})\s*min\b/i.exec(String(rt.name ?? ''))
    const minutes = named ? Number(named[1]) : min
    // How much of today's pick it uses: a Vitruvian day on a Vitruvian version, not a push-up one.
    const uses = tags.needs.filter(c => chosen.has(c)).length
    return { rt, okEq, sameTime: bucketOf(minutes) === bucketOf(input.minutes), uses, minutes }
  })
  const byUse = (a: { uses: number }, b: { uses: number }) => b.uses - a.uses
  const exact = fits.filter(f => f.okEq && f.sameTime).sort(byUse)[0]
  if (exact) return { ...base, workout: exact.rt, kind: 'saved', variant: null, reason: `${step.label ?? step.key} (${where}): saved version "${exact.rt.name}" fits` }
  const eqOnly = fits.filter(f => f.okEq).sort(byUse)[0]
  if (eqOnly) {
    const v = buildVariant(eqOnly.rt, { equipment, kit, group, minutes: input.minutes, exercises: input.exercises, step: step.key, programId: program.id, bodyweightAlways: input.bodyweightAlways, seed: input.seed })
    v.continuity.sourceId = step.workoutId
    v.workout.continuity.sourceId = step.workoutId
    return { ...base, workout: v.workout, kind: 'scaled', variant: v, reason: `${step.label ?? step.key} (${where}): saved version "${eqOnly.rt.name}" fitted to ${input.minutes} min` }
  }
  const own = input.routines.find(r => String(r.id) === step.workoutId)
  if (!own) return { ...base, workout: { id: step.workoutId, name: step.label ?? step.key, ex: [] }, kind: 'missing', variant: null, reason: `${step.label ?? step.key}: its workout is not there` }
  const v = buildVariant(own, { equipment, kit, group, minutes: input.minutes, exercises: input.exercises, step: step.key, programId: program.id, bodyweightAlways: input.bodyweightAlways, seed: input.seed })
  return { ...base, workout: v.workout, kind: 'built', variant: v, reason: `${step.label ?? step.key} (${where}): built from "${own.name}" for ${variantName('', equipment, input.minutes, kit).replace(/^Workout · /, '')}` }
}
