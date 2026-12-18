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
  EQ_CLASSES, isMachineSlot, makeLibrary, slotEquipment, type EqClass, type ExLike, type Library, type Movement,
} from './movement-model.ts'
import { CLASSES_OF_CHOICE, EQUIP_CHOICES, KIT, choiceOfClass, hash, rankSubstitutes, type EquipChoice, type Kit } from './exercise-swap.ts'
import { fitMinutes, minutesOf, rxText, toleranceOf, translateSlot, type Prescription, type RoutineLike, type Slot } from './prescription.ts'
import { collectionOf } from './routine-tags.js'
import { HOWS, HOW_LABEL, cleanHow, formatOf, formatWorkout, type How } from './workout-format.ts'

export { EQUIP_CHOICES, KIT, HOWS, HOW_LABEL, cleanHow, formatOf, type EquipChoice, type Kit, type How }
export type { Formatted } from './workout-format.ts'
export const MINUTE_CHOICES = [15, 20, 30, 45, 60] as const

/** The catalogue id of the rower (catalogue "rowing (with rowing machine)"). */
export const ROWER_ID = '1161'

/** The words a variant's name carries, by choice (names are the coach's, in English, like his routines). */
export const CHOICE_LABEL: Readonly<Record<EquipChoice, string>> = Object.freeze({ vitruvian: 'Vitruvian', weights: 'Weights', bodyweight: 'Bodyweight', rowing: 'Rowing' })
export const KIT_LABEL: Readonly<Record<Kit, string>> = Object.freeze({ pullupBar: 'Pull-up bar' })

/** "With" (owner, 2026-12-18), apart from "How?": No equipment (body weight; a pull-up bar only with
 *  the kit flag), Vitruvian only (all loaded work on the machine), My presets (the coach's own kit for
 *  the step, defaultKit). */
export const WITHS = ['none', 'vitruvian', 'presets'] as const
export type With = (typeof WITHS)[number]
export const WITH_LABEL: Readonly<Record<With, string>> = Object.freeze({ none: 'No equipment', vitruvian: 'Vitruvian only', presets: '' })
const cleanWith = (v: unknown): With | null => (typeof v === 'string' && (WITHS as readonly string[]).includes(v) ? v as With : null)

/** "Where are you?" (owner, 2026-12-18; no longer asked by the picker, kept for the engine). */
export const WHERES = ['gym', 'studio', 'home'] as const
export type Where = (typeof WHERES)[number]
export const WHERE_LABEL: Readonly<Record<Where, string>> = Object.freeze({ gym: 'Gym', studio: 'Studio', home: 'Home' })
/** What each place has. A gym: everything but the Vitruvian; the studio: the Vitruvian, the rower,
 *  bells and body weight (more when the coach's saved Studio versions use more); home: bells and body
 *  weight, a pull-up bar only when the member says so (`kit`). */
export const WHERE_CLASSES: Readonly<Record<Where, readonly EqClass[]>> = Object.freeze({
  gym: ['barbell', 'dumbbell', 'kettlebell', 'cable', 'machine', 'bodyweight', 'rower', 'cardioMachine', 'band'],
  studio: ['vitruvian', 'rower', 'kettlebell', 'dumbbell', 'bodyweight'],
  home: ['dumbbell', 'kettlebell', 'bodyweight'],
})
const WHERE_KIT: Readonly<Record<Where, readonly Kit[]>> = Object.freeze({ gym: ['pullupBar'], studio: [], home: [] })

export interface WhereKit {
  where: Where
  /** The equipment classes there. */
  classes: EqClass[]
  /** The picker's choices they come to (for the name and continuity). */
  equipment: EquipChoice[]
  kit: Kit[]
  /** Classes and kit read from the coach's saved versions for that place (the studio). */
  inferred: EqClass[]
}

/** A saved version for a place: its continuity says so, or its name has the place ("… · Studio · 45 min"). */
const isFor = (rt: RoutineLike, where: Where) =>
  (rt.continuity as { where?: unknown } | undefined)?.where === where
  || String(rt.name ?? '').split(SEP).some(seg => seg.trim().toLowerCase() === where)

/** The equipment classes and kit some routines use (body weight always). */
function kitOf(rts: readonly RoutineLike[], lib: Library): { classes: Set<EqClass>, kit: Set<Kit> } {
  const classes = new Set<EqClass>(['bodyweight'])
  const kit = new Set<Kit>()
  for (const rt of rts) {
    for (const s of rt.ex ?? []) {
      if (!s || s.id == null) continue
      const m = lib.movement(String(s.id))
      if (m?.needsBar) kit.add('pullupBar')
      if (!isMachineSlot(s) && alwaysKept(m)) continue
      const eq = slotEquipment(s, m)
      if (eq === 'unknown' || eq === 'other') continue
      classes.add(eq)
    }
  }
  return { classes, kit }
}

/**
 * My presets (owner, 2026-12-18): the kit a step is done with when nothing else is said. What the
 * coach's saved Studio version of the step uses, else his other saved versions of it, else the
 * step's own routine.
 */
export function defaultKit(workout: RoutineLike, saved: readonly RoutineLike[], exercises: readonly ExLike[]): { classes: EqClass[], kit: Kit[], from: 'studio' | 'saved' | 'routine' } {
  const lib = makeLibrary(exercises)
  const others = saved.filter(rt => String(rt.id) !== String(workout.id))
  const studio = others.filter(rt => isFor(rt, 'studio'))
  // His own versions, not ones Pick for me built (they carry `continuity`).
  const coach = others.filter(rt => !rt.continuity)
  const use = studio.length ? studio : coach.length ? coach : [workout]
  const found = kitOf(use, lib)
  return { classes: EQ_CLASSES.filter(c => found.classes.has(c)), kit: KIT.filter(k => found.kit.has(k)), from: studio.length ? 'studio' : coach.length ? 'saved' : 'routine' }
}

/**
 * What a place has. The studio also has whatever the coach's saved Studio versions use (a bike, a
 * band, a medicine ball, a pull-up bar), read from their slots; `exercises` to read them by.
 */
export function resolveWhere(where: Where, savedVersions: readonly RoutineLike[] = [], exercises: readonly ExLike[] = []): WhereKit {
  const classes = new Set<EqClass>(WHERE_CLASSES[where] ?? [])
  const kit = new Set<Kit>(WHERE_KIT[where] ?? [])
  const inferred = new Set<EqClass>()
  if (where === 'studio' && savedVersions.length && exercises.length) {
    const found = kitOf(savedVersions.filter(rt => isFor(rt, where)), makeLibrary(exercises))
    for (const k of found.kit) kit.add(k)
    for (const c of found.classes) { if (!classes.has(c)) inferred.add(c); classes.add(c) }
  }
  const list = EQ_CLASSES.filter(c => classes.has(c))
  const equipment = EQUIP_CHOICES.filter(c => CLASSES_OF_CHOICE[c].some(k => classes.has(k)))
  return { where, classes: list, equipment, kit: KIT.filter(k => kit.has(k)), inferred: EQ_CLASSES.filter(c => inferred.has(c)) }
}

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
  /** The place and the format picked ("Where are you?", "How?"), when they were. */
  where?: Where
  how?: How
  with?: With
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
  /** The choices picked. With `where`, they narrow what the place has (empty: all of it). */
  equipment?: readonly EquipChoice[]
  minutes: number
  /** "Where are you?": what the place has (resolveWhere), `saved` the coach's versions to read the studio from. */
  where?: Where
  saved?: readonly RoutineLike[]
  /** "How?": 'sets' keeps the structure ('regular' reads as it);
   *  'superset', 'amrap', 'emom', 'timed' redo it; 'free' builds nothing (null). */
  how?: How | 'regular'
  /** "With": 'none', 'vitruvian' or 'presets'. Absent: `equipment` when given, else 'presets'. */
  with?: With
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
const NAME_NOISE = /^(vitruvian|vitruvian only|weights?|bodyweight|body weight|no equipment|rowing|dumbbells?|kettlebells?|barbell|pull-?up bar|studio|home|gym|regular|sets|supersets?|amrap|emom|timed|\d{1,3}\s*min)$/i
/** A name part made only of those, joined by "+" ("Weights + Rowing"). */
const isNoise = (seg: string) => seg.split('+').every(p => NAME_NOISE.test(p.trim()))

/** "Starting Strength B · Studio · 45 min" + Bodyweight, 30 → "Starting Strength B · Bodyweight · 30 min". */
export function variantName(name: string, equipment: readonly EquipChoice[], minutes: number, kit: readonly Kit[] = [], place?: { where?: Where, how?: How, with?: With }): string {
  const kept = String(name || '').split(SEP).map(s => s.trim()).filter(s => s && !isNoise(s))
  // A place speaks for its equipment ("Gym"); else the choices ("Weights + Rowing"). A kit the place
  // has anyway (a gym's bar) is not repeated.
  const where = place?.where
  const kitLabels = KIT.filter(k => kit.includes(k) && !(where && WHERE_KIT[where].includes(k))).map(k => KIT_LABEL[k])
  const label = [...(where ? [WHERE_LABEL[where]] : EQUIP_CHOICES.filter(c => equipment.includes(c)).map(c => CHOICE_LABEL[c])), ...kitLabels].join(' + ')
  const how = place?.how ? HOW_LABEL[place.how] : ''
  // No equipment and Vitruvian only say what is used; the choice is not said twice.
  const w = place?.with && place.with !== 'presets' ? WITH_LABEL[place.with] : ''
  const say = w ? [w, ...kitLabels].join(' + ') : label
  return [...(kept.length ? kept : ['Workout']), say, how, `${minutes} min`].filter(Boolean).join(SEP)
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
export function buildVariant(workout: RoutineLike, opts: BuildOptions): Variant | null {
  const how: How = cleanHow(opts.how)
  // Free reign: an open session, nothing to build.
  if (how === 'free') return null
  const lib = makeLibrary(opts.exercises)
  const picked = cleanChoices(opts.equipment)
  const place = opts.where && (WHERES as readonly string[]).includes(opts.where) ? resolveWhere(opts.where, opts.saved ?? [], opts.exercises) : null
  // What is at hand: No equipment and Vitruvian only say it; else a place, else the choices, else
  // My presets (defaultKit).
  const withIs: With | null = cleanWith(opts.with) ?? (place || picked.length ? null : 'presets')
  const auto = withIs === 'presets' ? defaultKit(workout, opts.saved ?? [], opts.exercises) : null
  let allowed = withIs === 'none' ? new Set<EqClass>(['bodyweight'])
    : withIs === 'vitruvian' ? new Set<EqClass>(['vitruvian'])
      : place ? new Set<EqClass>(place.classes)
        : auto ? new Set<EqClass>(auto.classes)
          : allowedClasses(picked)
  if (place && picked.length && !withIs) {
    const narrowed = new Set([...allowed].filter(c => allowedClasses(picked).has(c) || c === 'bodyweight'))
    if ([...narrowed].some(c => c !== 'bodyweight')) allowed = narrowed
  }
  const equipment = withIs === 'none' ? ['bodyweight' as EquipChoice] : withIs === 'vitruvian' ? ['vitruvian' as EquipChoice]
    : place || auto ? EQUIP_CHOICES.filter(c => CLASSES_OF_CHOICE[c].some(k => allowed.has(k))) : picked
  // The pull-up bar: with the flag, at a gym, or when the step's own kit has one (never for No equipment unless flagged).
  const kit = KIT.filter(k => cleanKit(opts.kit).includes(k) || !!place?.kit.includes(k) || !!auto?.kit.includes(k))
  const kitSet = new Set<Kit>(kit)
  // One Vitruvian station per circuit is a class's rule; a format redone for one person is not a class.
  // Vitruvian only is one person on the machine.
  const group = how === 'sets' && withIs !== 'vitruvian' ? opts.group ?? isGroupWorkout(workout) : false
  // The rower takes a conditioning station only when Rowing was picked, not because the place has one.
  const rowing = picked.includes('rowing') && allowed.has('rower')
  // A gym's cable stack runs any cable exercise, the Vitruvian's too: same exercise, no machine settings.
  const onStack = allowed.has('cable') && !allowed.has('vitruvian')
  const bodyweightAlways = opts.bodyweightAlways !== false
  const fallback = new Set<EqClass>(bodyweightAlways ? ['bodyweight'] : [])
  const can = (eq: EqClass) => allowed.has(eq) || fallback.has(eq)
  const src: Slot[] = (workout.ex ?? []).filter((s): s is Slot => !!s && s.id != null).map(s => ({ ...s, id: String(s.id) }))
  const moves = src.map(moveOfSlot(lib))
  // Which slots stay: the member can do them as they are.
  const toStack = new Set<number>()
  const keep = src.map((s, i) => {
    const m = moves[i] ?? null
    if (isMachineSlot(s)) {
      if (allowed.has('vitruvian')) return true
      if (onStack && m) toStack.add(i)
      return false
    }
    if (onStack && m?.eq === 'vitruvian') return true
    // No bar: a pull-up (or anything that hangs from one) goes to a bar-free pull.
    if (m?.needsBar && !kitSet.has('pullupBar')) return false
    if (alwaysKept(m)) return true
    return can(slotEquipment(s, m))
  })
  // Rowing picked: the rower takes the first conditioning station of each block it is not in yet.
  const rowHere = new Set<number>()
  if (rowing && lib.movement(ROWER_ID)) {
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
    if (toStack.has(i)) {
      // The same exercise on the gym's cable stack: the machine settings off, a weight to choose.
      const { slot, rx } = translateSlot(s, m, { ...m, eq: 'cable' }, { inClock: inClock(s) })
      used.add(m.id)
      swaps.push({ index: i, fromId: s.id, toId: m.id, from: m.name, to: m.name, reason: 'equipment', rx, text: `${m.name} → on the cable stack, ${rxText(rx)}` })
      return slot
    }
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
  const opening = rowing && lib.movement(ROWER_ID) && !out.some(s => String(s.id) === ROWER_ID)
  if (opening) {
    const row: Slot = { id: ROWER_ID, sets: 1, mode: 'cardio', min: 5 }
    ex = [row, ...out]
    for (const sw of swaps) sw.index += 1
    swaps.unshift({ index: 0, fromId: '', toId: ROWER_ID, from: '', to: lib.movement(ROWER_ID)?.name ?? 'row', reason: 'added', rx: { sets: 1, min: 5, load: 'none' }, text: 'Opening row, 1 × 5 min' })
  }
  // The format, then the time.
  const fmt = formatWorkout(ex, how, opts.minutes, moveOfSlot(lib))
  const fitted = fitMinutes(fmt.ex, opts.minutes, moveOfSlot(lib))
  // An EMOM's rows follow its count after fitting (whole rounds of its stations).
  for (const s of fitted.ex) {
    const c = s.sgCircuit as { mode?: unknown, count?: unknown } | undefined
    if (c?.mode !== 'emom') continue
    const n = fitted.ex.filter(o => o.sg === s.sg).length
    s.sets = Math.max(1, Math.ceil((Number(c.count) || n) / n))
  }
  const fit = { ...fitted, from: fitted.from.map(j => fmt.from[j] ?? -1), dropped: [...fmt.dropped, ...fitted.dropped] }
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
    ...(place ? { where: place.where } : {}),
    ...(opts.how != null ? { how } : {}),
    ...(withIs ? { with: withIs } : {}),
    minutes: opts.minutes,
  }
  // Not inherited: the source's own tags, folder and id, its sync stamp (the store stamps a save)
  // and its origin (a copy from the library or a trainer; the variant is no such copy).
  const { tags: _tags, folder: _folder, id: _id, continuity: _c, equipment: _e, kit: _k, _ts: _stamp, origin: _origin, ...rest } = workout as RoutineLike & Record<string, unknown>
  const key = `${continuity.sourceId}|${equipment.join('+')}|${kit.join('+')}|${group ? 'group' : ''}|${place?.where ?? ''}|${how}|${withIs ?? ''}|${opts.minutes}|${opts.seed ?? ''}`
  const built = {
    ...rest,
    id: `pick-${continuity.sourceId}-${hash(key).toString(36)}`,
    name: variantName(String(workout.name ?? ''), auto ? [] : equipment, opts.minutes, auto ? KIT.filter(k => cleanKit(opts.kit).includes(k)) : kit, { where: place?.where, how, with: withIs ?? undefined }),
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
  /** Choices picked (older picker); with none and no `with`, My presets. */
  equipment?: readonly EquipChoice[]
  /** "How?" (buildVariant `how`), default 'sets'. */
  how?: How | 'regular'
  /** "With" (buildVariant `with`). */
  with?: With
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
   *  'built': built from the step's workout; 'missing': the step's workout is not there;
   *  'free': Free reign, an open session (an empty workout, nothing built). */
  kind: 'saved' | 'scaled' | 'built' | 'missing' | 'free'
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
  const how = cleanHow(input.how)
  const where = last == null ? 'first step' : `after ${program.steps[last]?.label ?? program.steps[last]?.key}`
  const base = { step, stepIndex, lastStepIndex: last }
  const label = step.label ?? step.key
  if (how === 'free') return { ...base, workout: { id: 'free', name: HOW_LABEL.free, ex: [] }, kind: 'free', variant: null, reason: `${label} (${where}): free reign, an open session` }
  const picked = cleanChoices(input.equipment)
  const versions = versionsOf(step, input.routines)
  const own = input.routines.find(r => String(r.id) === step.workoutId)
  // What is at hand: No equipment and Vitruvian only say so, else the choices, else My presets.
  const withIs: With | null = cleanWith(input.with) ?? (picked.length ? null : 'presets')
  const auto = withIs === 'presets' && own ? defaultKit(own, versions, input.exercises) : null
  const equipment: EquipChoice[] = withIs === 'none' ? ['bodyweight'] : withIs === 'vitruvian' ? ['vitruvian']
    : auto ? EQUIP_CHOICES.filter(c => CLASSES_OF_CHOICE[c].some(k => auto.classes.includes(k))) : picked
  const chosen = new Set(equipment)
  const kit = KIT.filter(k => cleanKit(input.kit).includes(k) || (!!auto && auto.kit.includes(k)))
  // For a class, a saved version with two machine stations in a circuit does not fit as it is.
  const group = how === 'sets' && withIs !== 'vitruvian' ? input.group ?? isGroupWorkout(own ?? null) : false
  const lib = group ? makeLibrary(input.exercises) : null
  const fits = versions.map(rt => {
    const tags = equipmentTags(rt, input.exercises)
    const okEq = !tags.other && tags.needs.every(c => chosen.has(c)) && tags.kit.every(k => kit.includes(k))
      && (!lib || machinesPerCircuit(rt, lib) <= 1) && formatOf(rt) === how
    const min = minutesOf(rt.ex ?? [])
    const named = /(\d{1,3})\s*min\b/i.exec(String(rt.name ?? ''))
    const minutes = named ? Number(named[1]) : min
    // How much of today's pick it uses: a Vitruvian day on a Vitruvian version, not a push-up one.
    const uses = tags.needs.filter(c => chosen.has(c)).length
    return { rt, okEq, sameTime: Math.abs(minutes - input.minutes) <= toleranceOf(input.minutes), uses, minutes }
  })
  const byUse = (a: { uses: number }, b: { uses: number }) => b.uses - a.uses
  const exact = fits.filter(f => f.okEq && f.sameTime).sort(byUse)[0]
  if (exact) return { ...base, workout: exact.rt, kind: 'saved', variant: null, reason: `${label} (${where}): saved version "${exact.rt.name}" fits` }
  const common = { kit, group, minutes: input.minutes, exercises: input.exercises, step: step.key, programId: program.id, bodyweightAlways: input.bodyweightAlways, seed: input.seed, saved: versions }
  const eqOnly = fits.filter(f => f.okEq).sort(byUse)[0]
  if (eqOnly) {
    // Its own structure (already in the format asked for), fitted to the time.
    const v = buildVariant(eqOnly.rt, { ...common, equipment, how: 'sets' }) as Variant
    const continuity: Continuity = { ...v.continuity, sourceId: step.workoutId, ...(input.how != null ? { how } : {}), ...(withIs ? { with: withIs } : {}) }
    v.continuity = continuity
    v.workout.continuity = continuity
    return { ...base, workout: v.workout, kind: 'scaled', variant: v, reason: `${label} (${where}): saved version "${eqOnly.rt.name}" fitted to ${input.minutes} min` }
  }
  if (!own) return { ...base, workout: { id: step.workoutId, name: label, ex: [] }, kind: 'missing', variant: null, reason: `${label}: its workout is not there` }
  const v = buildVariant(own, { ...common, equipment: picked, how, ...(withIs ? { with: withIs } : {}) }) as Variant
  return { ...base, workout: v.workout, kind: 'built', variant: v, reason: `${label} (${where}): built from "${own.name}" as "${v.workout.name}"` }
}
