// The movement model behind "Pick for me" (MJH Training fork, docs/dev/pick-for-me.md): what an
// exercise IS, in the terms a coach swaps by. Every exercise (catalogue or your own) gets
//
//   pattern     the movement: squat, hinge, lunge, horizontal push, vertical pull, ... (PATTERNS)
//   family      the wider group a pattern belongs to, for a second-best swap (FAMILY_OF)
//   muscles     its primary muscle (the catalogue's target) and secondary muscles
//   oneSided    done one arm or leg at a time (lib/machine-sides.ts isOneSided, the trainer's rule)
//   eq          the equipment class: vitruvian, cable, dumbbell, kettlebell, barbell, bodyweight,
//               rower, band, machine, cardioMachine, other, unknown (EQ_CLASSES)
//   complexity  1 simple (machine, isolation), 2 a free-weight compound, 3 technical or demanding
//
// Read from the catalogue's fields (bodyPart, equipment, target, secondaryMuscles, category) and the
// name. The pattern is the FIRST movement word in the name ("dumbbell lunge with bicep curl" is a
// lunge, "kettlebell swing clean grip front squat" a hinge), else the target muscle. Your own
// exercises with no fields and no movement word are 'unknown': kept as they are, never swapped blind.
//
// A slot is Vitruvian the way the trainer decides it (views/VitruvianTrainer.jsx canRunSlot):
// machine settings with a mode the trainer runs, or a cable exercise the machine can do
// (lib/cable-exercises.ts cableExercises). Mirrored here, pure: this file imports nothing from
// lib/vitruvian (gate.test.js).
//
// Pure. Classifications are cached per exercise object (a WeakMap), so the catalogue is read once.
import { cableExercises, type Attachment, type CableSource } from './cable-exercises.ts'
import { isOneSided } from './machine-sides.ts'

export const PATTERNS = [
  'squat', 'lunge', 'hinge', 'bridge', 'hipExt', 'kneeExt', 'kneeFlex', 'hipAbd', 'hipAdd', 'hipFlex', 'calf',
  'hpush', 'vpush', 'fly', 'hpull', 'vpull', 'shrug',
  'elbowFlex', 'elbowExt', 'lateralRaise', 'frontRaise', 'rearDelt', 'rotatorCuff', 'forearm',
  'antiExt', 'antiRot', 'rotation', 'flexion', 'lateralFlex', 'spinalExt', 'carry',
  'conditioning', 'mobility', 'neck', 'unknown',
] as const
export type Pattern = (typeof PATTERNS)[number]

export const FAMILIES = ['knee', 'hip', 'push', 'pull', 'arms', 'shoulders', 'core', 'conditioning', 'mobility', 'unknown'] as const
export type Family = (typeof FAMILIES)[number]

/** The wider group of each pattern: a swap that cannot keep the pattern keeps the family. */
export const FAMILY_OF: Readonly<Record<Pattern, Family>> = Object.freeze({
  squat: 'knee', lunge: 'knee', kneeExt: 'knee', calf: 'knee', hipAdd: 'knee',
  hinge: 'hip', bridge: 'hip', hipExt: 'hip', kneeFlex: 'hip', hipAbd: 'hip', hipFlex: 'core',
  hpush: 'push', vpush: 'push', fly: 'push',
  hpull: 'pull', vpull: 'pull', shrug: 'pull',
  elbowFlex: 'arms', elbowExt: 'arms', forearm: 'arms',
  lateralRaise: 'shoulders', frontRaise: 'shoulders', rearDelt: 'shoulders', rotatorCuff: 'shoulders',
  antiExt: 'core', antiRot: 'core', rotation: 'core', flexion: 'core', lateralFlex: 'core', spinalExt: 'core', carry: 'core',
  conditioning: 'conditioning', mobility: 'mobility', neck: 'mobility', unknown: 'unknown',
})

/** The big lifts of a session: kept longest when a session is cut short (pick-for-me.ts). */
export const MAIN_PATTERNS: ReadonlySet<Pattern> = new Set<Pattern>(['squat', 'lunge', 'hinge', 'bridge', 'hpush', 'vpush', 'hpull', 'vpull', 'carry'])

export const EQ_CLASSES = ['vitruvian', 'cable', 'dumbbell', 'kettlebell', 'barbell', 'bodyweight', 'rower', 'band', 'machine', 'cardioMachine', 'other', 'unknown'] as const
export type EqClass = (typeof EQ_CLASSES)[number]

/** The catalogue's equipment words, each in its class. Every value the catalogue uses is here (tested). */
export const EQ_OF_CATALOGUE: Readonly<Record<string, EqClass>> = Object.freeze({
  'body weight': 'bodyweight',
  cable: 'cable', // 'vitruvian' when the machine can run it (classifyEquipment)
  dumbbell: 'dumbbell',
  kettlebell: 'kettlebell',
  barbell: 'barbell', 'ez barbell': 'barbell', 'olympic barbell': 'barbell', 'trap bar': 'barbell', landmine: 'barbell',
  band: 'band', 'resistance band': 'band',
  'leverage machine': 'machine', 'smith machine': 'machine', 'sled machine': 'machine', assisted: 'machine',
  'stationary bike': 'cardioMachine', 'elliptical machine': 'cardioMachine', 'skierg machine': 'cardioMachine',
  'upper body ergometer': 'cardioMachine', 'stepmill machine': 'cardioMachine',
  weighted: 'other', 'weight plate': 'other', 'medicine ball': 'other', sandbag: 'other', macebell: 'other',
  clubbell: 'other', hammer: 'other', tire: 'other', 'stability ball': 'other', 'bosu ball': 'other',
  roller: 'other', 'wheel roller': 'other', 'massage ball': 'other', rope: 'other', 'suspension trainer': 'other',
})

/** The modes the web trainer runs (lib/vitruvian/control.ts TRAINER_MODES), copied: no import from there. */
export const TRAINER_MODES: readonly string[] = Object.freeze(['oldSchool', 'pump', 'tut', 'eccentricOnly', 'echo'])

/** What the model reads of an exercise: the catalogue's short keys (EXDB) or a custom exercise's. */
export interface ExLike extends CableSource {
  id: string
  n?: unknown
  name?: unknown
  bp?: unknown
  eq?: unknown
  tg?: unknown
  sm?: unknown
  cat?: unknown
  hd?: unknown
  custom?: unknown
}

export interface Movement {
  id: string
  name: string
  pattern: Pattern
  family: Family
  /** The catalogue's target muscle ('' when unknown). */
  target: string
  secondary: string[]
  oneSided: boolean
  eq: EqClass
  complexity: 1 | 2 | 3
  /** A static hold (catalogue "hold"): prescribed in seconds. */
  hold: boolean
  /** Measured in metres (catalogue "track": "distance"): carries, sleds. */
  distance: boolean
  /** On the Vitruvian: its attachment and bench (null off the machine). */
  rig: RigInfo | null
  /** Needs a pull-up bar (or something to hang from or row under): pull-ups, chin-ups, hanging
   *  moves, inverted rows, bar dips. Only with the "Pull-up bar" kit (exercise-swap.ts KIT). */
  needsBar: boolean
  /** Jumps and bounds (catalogue "plyometrics"). */
  plyo: boolean
  /** How the pattern was found: 'name', 'target' or 'none'. */
  by: 'name' | 'target' | 'none'
}

/** One leg at a time beyond machine-sides.ts: hip extensions, side-lying raises, fire hydrants. */
/** A bar to hang from or row under (owner, 2026-12-18: an inverted row needs one too), bar dips,
 *  levers, wall bars, and suspension straps (they hang from one). */
export const NEEDS_BAR = /\b(pull[- ]?ups?|chin[- ]?ups?|hanging|hang|inverted|muscle[- ]?ups?|toes to bar|skin the cat|high bar|around the bar|on bar|scapular pull|parallel bars?|(chest|triceps?) dips?|front lever|back lever|lever raise|monkey bars|ring dips?|(korean|impossible|scapula|elbow|one arm) dips?|dip hold|stall bar|wall bars?|wall bar|fixed bar|hangback bar|bar suspension|smith bar|suspended)\b/i

/** …but not these: dips off a bench or the floor, a yoga pose, stretches lying down, a hang clean. */
const NO_BAR_AFTER_ALL = /\b(floor|bench leg|between benches|staff pose|hang squat|leg hang|knee pull up stretch|triceps dip stretch)\b/i

const ONE_LEG_MOVE = /\b(hip extensions?|side lying (leg|hip)|fire hydrants?|clam ?shells?|clams?|standing hip abduction|side leg raise)\b/i
const BOTH_LEGS = /\b(two legs?|both legs?|alternat(e|ing))\b/i

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const nameOf = (ex: ExLike | null | undefined): string => str(ex?.n) || str(ex?.name)

// ---------------------------------------------------------------------------------------------
// The pattern: the first movement word in the name wins

/**
 * Movement words, each with its pattern. 'press' and 'raise' are decided by the target muscle
 * (`byTarget`). Every regex is matched against the lower-case name; the earliest match wins, ties
 * go to the earlier rule.
 */
const RULES: ReadonlyArray<readonly [RegExp, Pattern | 'press' | 'raise' | 'kickback']> = [
  [/\b(stretch|stretching|foam roll|smr|mobili[sz]ation|cat cow|child pose|pose)\b/, 'mobility'],
  [/\b(rowing machine|rower|ergometer|burpees?|jumping jacks?|star jump|mountain climbers?|high knees?( run| sprints?| skips?)?|butt kicks?|jump rope|skipping|sprints?|squat thrusts?|bear crawl|battling ropes?|tuck jumps?|skaters?|elliptical|stationary bike|assault bike)\b|\brun\b/, 'conditioning'],
  [/\b(carry|farmers? walk|waiter walk|suitcase walk)\b/, 'carry'],
  [/\b(external|internal) rotation\b/, 'rotatorCuff'],
  [/\bshrugs?\b/, 'shrug'],
  [/\b(calf|calves|heel) raises?\b/, 'calf'],
  [/\b(abduction|abductor|clam ?shell|clams?|fire hydrants?|side (lying )?leg raises?|side leg kick|monster walk|lateral band walk)\b/, 'hipAbd'],
  [/\b(adduction|adductor|copenhagen|side lying feet raise)\b/, 'hipAdd'],
  [/\b(leg curls?|hamstring curls?|nordic)\b/, 'kneeFlex'],
  [/\b(leg extensions?|sissy squats?)\b/, 'kneeExt'],
  [/\b(donkey kicks?|hip extensions?|glute kickbacks?|kickbacks?)\b/, 'kickback'],
  [/\b(hip thrusts?|glute bridges?|bridge|frog pumps?)\b/, 'bridge'],
  [/\b(deadlifts?|rdl|good mornings?|swings?|pull[- ]?through|back extensions?|hyperextensions?|cleans?|snatch(es)?)\b/, 'hinge'],
  [/\b(lunges?|split squats?|step[- ]?ups?|bulgarian|pistol|single leg squat|skater squat|cossack|curtsy)\b/, 'lunge'],
  [/\b(squats?|wall sit|leg press|thrusters?|chair stand( up)?|stand up)\b/, 'squat'],
  [/\b(pallof|anti[- ]rotation|bird dogs?)\b/, 'antiRot'],
  [/\b(side bends?|side planks?|side bridge|oblique crunch|lateral flexion)\b/, 'lateralFlex'],
  [/\b(planks?|dead ?bugs?|roll[- ]?outs?|ab wheel|hollow( body)?( hold)?|body saw)\b/, 'antiExt'],
  [/\b(crunch(es)?|sit[- ]?ups?|v[- ]?ups?|leg raises?|knee raises?|jackknife|toes to bar|toe touch)\b/, 'flexion'],
  [/\b(russian twist|wood ?chops?|chop|twist|windmill|judo flip|rotational)\b/, 'rotation'],
  [/\b(superman|back raise)\b/, 'spinalExt'],
  [/\b(hip flexion|knee drive|marching)\b/, 'hipFlex'],
  [/\b(reverse fly|reverse flye|rear (delt|lateral)|rear fly|face pulls?|[ytw] raises?|prone [ytwa]\b|snow angel|pull[- ]?aparts?|[ytw] to [ytw])\b/, 'rearDelt'],
  [/\b(upright row|lateral raises?|side raises?|lateral bent-over|leaning lateral)\b/, 'lateralRaise'],
  [/\b(front raises?|forward raise|front shoulder raise)\b/, 'frontRaise'],
  [/\b(wrist curls?|wrist roll|reverse wrist|forearm|pronation|supination|grip (crush|squeeze))\b/, 'forearm'],
  [/\b(pull[- ]?ups?|chin[- ]?ups?|pull[- ]?downs?|pullovers?|pull overs?|muscle[- ]?ups?)\b/, 'vpull'],
  [/\b(rows?|rowing)\b/, 'hpull'],
  [/\b(triceps? dips?|bench dips?|skull ?crushers?|pushdowns?|push[- ]downs?|triceps? extensions?|french press|tate press)\b/, 'elbowExt'],
  [/\b(shoulder press|overhead press|military press|arnold press|push press|z press|strict press|seesaw press|pike push[- ]?ups?|handstand|landmine press|jerk)\b/, 'vpush'],
  [/\b(bench press|chest press|floor press|push[- ]?ups?|press[- ]?ups?|dips?|close press|jab|incline press|decline press)\b/, 'hpush'],
  [/\b(fly|flyes?|flys|crossovers?|cross-overs?|pec deck)\b/, 'fly'],
  [/\bcurls?\b/, 'elbowFlex'],
  [/\bpress\b/, 'press'],
  [/\braises?\b/, 'raise'],
]

/** The pattern of a target muscle (the catalogue's `target`), for names with no movement word. */
const BY_TARGET: Readonly<Record<string, Pattern>> = Object.freeze({
  quads: 'squat', glutes: 'bridge', hamstrings: 'hinge', calves: 'calf', shins: 'calf', adductors: 'hipAdd',
  abductors: 'hipAbd', 'hip flexors': 'hipFlex', pectorals: 'hpush', 'serratus anterior': 'hpush',
  'front delts': 'vpush', 'side delts': 'lateralRaise', 'rear delts': 'rearDelt', triceps: 'elbowExt',
  biceps: 'elbowFlex', forearms: 'forearm', lats: 'vpull', 'upper back': 'hpull', traps: 'shrug',
  'levator scapulae': 'neck', abs: 'flexion', obliques: 'rotation', spine: 'spinalExt',
  'cardiovascular system': 'conditioning',
})

const PRESS_BY_TARGET: Readonly<Record<string, Pattern>> = Object.freeze({ 'front delts': 'vpush', 'side delts': 'vpush', triceps: 'elbowExt' })
const RAISE_BY_TARGET: Readonly<Record<string, Pattern>> = Object.freeze({ 'side delts': 'lateralRaise', 'rear delts': 'rearDelt', 'upper back': 'rearDelt', traps: 'rearDelt', 'front delts': 'frontRaise' })

const MOBILITY_CATS = new Set(['stretching', 'yoga', 'mobility', 'pilates', 'rehab'])

/** The pattern of an exercise and how it was found. */
export function patternOf(ex: ExLike | null | undefined): { pattern: Pattern, by: Movement['by'] } {
  if (!ex) return { pattern: 'unknown', by: 'none' }
  const name = nameOf(ex).toLowerCase()
  const tg = str(ex.tg).toLowerCase()
  const bp = str(ex.bp).toLowerCase()
  const cat = str(ex.cat).toLowerCase()
  // Cardio by the catalogue's own word first: a "run" never becomes anything else.
  if (bp === 'cardio' || tg === 'cardiovascular system') return { pattern: 'conditioning', by: 'target' }
  if (MOBILITY_CATS.has(cat)) return { pattern: 'mobility', by: 'target' }
  let best: { at: number, rule: (typeof RULES)[number][1] } | null = null
  for (const [re, rule] of RULES) {
    const m = re.exec(name)
    if (m && (!best || m.index < best.at)) best = { at: m.index, rule }
  }
  if (best) {
    const r = best.rule
    if (r === 'press') return { pattern: PRESS_BY_TARGET[tg] ?? 'hpush', by: 'name' }
    if (r === 'raise') return { pattern: RAISE_BY_TARGET[tg] ?? BY_TARGET[tg] ?? 'lateralRaise', by: 'name' }
    if (r === 'kickback') return { pattern: tg === 'triceps' ? 'elbowExt' : 'hipExt', by: 'name' }
    return { pattern: r, by: 'name' }
  }
  if (bp === 'neck') return { pattern: 'neck', by: 'target' }
  const t = BY_TARGET[tg]
  return t ? { pattern: t, by: 'target' } : { pattern: 'unknown', by: 'none' }
}

// ---------------------------------------------------------------------------------------------
// Equipment

const ROWER_IDS = new Set(['1161'])
const ROWER_NAME = /\b(rowing machine|rower|row erg|concept ?2)\b/i

/** The set of exercise ids the Vitruvian can run (cableExercises), per list, remembered. */
const vitCache = new WeakMap<readonly ExLike[], Set<string>>()
/** For each such set, the attachment and bench of each exercise (cableExercises). */
const rigCache = new WeakMap<ReadonlySet<string>, Map<string, { attachment: Attachment, bench: boolean }>>()
export function vitruvianIds(list: readonly ExLike[]): Set<string> {
  const hit = vitCache.get(list)
  if (hit) return hit
  const cables = cableExercises(list)
  const ids = new Set(cables.map(c => String(c.ex.id)))
  rigCache.set(ids, new Map(cables.map(c => [String(c.ex.id), { attachment: c.attachment, bench: c.bench }])))
  vitCache.set(list, ids)
  return ids
}

/** How the machine is set up for an exercise: the attachment ('handles' split into two handles or
 *  one, as the owner's own Vitruvian versions are), and whether it is on the bench. */
export type Rig = 'handles' | 'oneHandle' | Exclude<Attachment, 'handles'>
export interface RigInfo { rig: Rig, bench: boolean }

/**
 * The equipment class of an exercise. `vitIds`: the exercises the machine runs (vitruvianIds);
 * a cable exercise outside it is a gym cable stack ('cable'). Your own exercises with no equipment
 * are read from the name, else 'unknown'.
 */
export function classifyEquipment(ex: ExLike | null | undefined, vitIds: ReadonlySet<string>): EqClass {
  if (!ex) return 'unknown'
  const id = String(ex.id)
  const name = nameOf(ex)
  if (ROWER_IDS.has(id) || ROWER_NAME.test(name)) return 'rower'
  if (vitIds.has(id)) return 'vitruvian'
  const eq = str(ex.eq).toLowerCase()
  const known = EQ_OF_CATALOGUE[eq]
  if (known) return known
  // Your own exercise: by its name.
  const n = name.toLowerCase()
  if (/\bvitruvian\b/.test(n)) return 'vitruvian'
  if (/\bcable\b/.test(n)) return 'cable'
  if (/\b(dumbbells?|db)\b/.test(n)) return 'dumbbell'
  if (/\b(kettlebells?|kb)\b/.test(n)) return 'kettlebell'
  if (/\b(barbell|trap bar|ez bar)\b/.test(n)) return 'barbell'
  if (/\b(bodyweight|body weight)\b/.test(n)) return 'bodyweight'
  if (/\bband(ed)?\b/.test(n)) return 'band'
  return 'unknown'
}

// ---------------------------------------------------------------------------------------------
// Complexity

const ISOLATION = new Set<Pattern>(['hipExt', 'kneeExt', 'kneeFlex', 'hipAbd', 'hipAdd', 'calf', 'fly', 'shrug', 'elbowFlex', 'elbowExt', 'lateralRaise', 'frontRaise', 'rearDelt', 'rotatorCuff', 'forearm', 'neck'])
const HARD_NAME = /\b(pistol|nordic|handstand|muscle[- ]?up|pull[- ]?ups?|chin[- ]?ups?|dips?|one arm push|single arm push|archer|dragon flag|l[- ]sit|planche|snatch|clean|jerk|turkish|bottoms? up|overhead squat|single leg deadlift|single leg romanian)\b/i

function complexityOf(ex: ExLike, pattern: Pattern, eq: EqClass): 1 | 2 | 3 {
  const cat = str(ex.cat).toLowerCase()
  const name = nameOf(ex)
  if (cat === 'olympic' || cat === 'plyometrics' || HARD_NAME.test(name)) return 3
  if (eq === 'barbell' && (pattern === 'squat' || pattern === 'hinge' || pattern === 'lunge' || pattern === 'vpush')) return 3
  if (ISOLATION.has(pattern) || eq === 'vitruvian' || eq === 'cable' || eq === 'machine') return 1
  if (FAMILY_OF[pattern] === 'core' || pattern === 'mobility' || pattern === 'conditioning') return 1
  return 2
}

// ---------------------------------------------------------------------------------------------
// The whole movement, remembered

const movementCache = new WeakMap<object, { vit: ReadonlySet<string>, m: Movement }>()

/** Everything the model says about an exercise. `vitIds` from vitruvianIds(the list it is in). */
export function movementOf(ex: ExLike, vitIds: ReadonlySet<string>): Movement {
  const hit = movementCache.get(ex)
  if (hit && hit.vit === vitIds) return hit.m
  const { pattern, by } = patternOf(ex)
  const eq = classifyEquipment(ex, vitIds)
  const sm = Array.isArray(ex.sm) ? ex.sm.filter((x): x is string => typeof x === 'string') : []
  const m: Movement = {
    id: String(ex.id),
    name: nameOf(ex),
    pattern,
    family: FAMILY_OF[pattern],
    target: str(ex.tg).toLowerCase(),
    secondary: sm.map(s => s.toLowerCase()),
    oneSided: isOneSided(ex) || (ONE_LEG_MOVE.test(nameOf(ex)) && !BOTH_LEGS.test(nameOf(ex))),
    eq,
    complexity: complexityOf(ex, pattern, eq),
    hold: ex.hd === true || ex.hd === 1,
    distance: !!(ex as { ds?: unknown }).ds,
    rig: null,
    needsBar: eq === 'bodyweight' && NEEDS_BAR.test(nameOf(ex)) && (!NO_BAR_AFTER_ALL.test(nameOf(ex)) || /\binverted row/i.test(nameOf(ex))),
    plyo: str(ex.cat).toLowerCase() === 'plyometrics',
    by,
  }
  const r = eq === 'vitruvian' ? rigCache.get(vitIds)?.get(m.id) : undefined
  if (r) m.rig = { rig: r.attachment === 'handles' ? (m.oneSided ? 'oneHandle' : 'handles') : r.attachment, bench: r.bench }
  movementCache.set(ex, { vit: vitIds, m })
  return m
}

// ---------------------------------------------------------------------------------------------
// Slots

/** What the model reads of a routine slot. */
export interface SlotLike {
  id?: unknown
  side?: unknown
  vitruvian?: { mode?: unknown, justLift?: unknown, sides?: unknown } | null
  [key: string]: unknown
}

/**
 * A slot the trainer runs with its own machine settings: a mode it runs, and a rep target (not
 * Just Lift). The same test as views/VitruvianTrainer.jsx isMachineSlot, without its import.
 */
export function isMachineSlot(slot: SlotLike | null | undefined): boolean {
  const v = slot?.vitruvian
  return !!v && typeof v === 'object' && typeof v.mode === 'string' && TRAINER_MODES.includes(v.mode) && v.justLift !== true
}

/** The equipment a slot needs: Vitruvian when it carries machine settings, else its exercise's. */
export function slotEquipment(slot: SlotLike, mv: Movement | null): EqClass {
  if (isMachineSlot(slot)) return 'vitruvian'
  return mv ? mv.eq : 'unknown'
}

// ---------------------------------------------------------------------------------------------
// A library: the exercises a person can pick from, indexed once

export interface Library {
  /** The exercise behind an id, or null. */
  get(id: string): ExLike | null
  /** Its movement, or null for an id that is not there. */
  movement(id: string): Movement | null
  /** Every movement of a pattern and equipment class, in the list's order. */
  byPatternEq(pattern: Pattern, eq: EqClass): readonly Movement[]
  /** Every movement with this target muscle and equipment class. */
  byTargetEq(target: string, eq: EqClass): readonly Movement[]
  vitIds: ReadonlySet<string>
}

const libCache = new WeakMap<readonly ExLike[], Library>()

/**
 * The library over a list of exercises: the catalogue (EXDB), or everything a person can pick
 * (lib/exercises.js allExercises(S)). Built once per list.
 */
export function makeLibrary(list: readonly ExLike[]): Library {
  const hit = libCache.get(list)
  if (hit) return hit
  const vitIds = vitruvianIds(list)
  const byId = new Map<string, ExLike>()
  for (const ex of list) if (ex && ex.id != null && !byId.has(String(ex.id))) byId.set(String(ex.id), ex)
  let pe: Map<string, Movement[]> | null = null
  let te: Map<string, Movement[]> | null = null
  const index = () => {
    if (pe && te) return { pe, te }
    pe = new Map()
    te = new Map()
    for (const ex of byId.values()) {
      const m = movementOf(ex, vitIds)
      const k1 = `${m.pattern}|${m.eq}`, k2 = `${m.target}|${m.eq}`
      const a = pe.get(k1); if (a) a.push(m); else pe.set(k1, [m])
      const b = te.get(k2); if (b) b.push(m); else te.set(k2, [m])
    }
    return { pe, te }
  }
  const lib: Library = {
    get: id => byId.get(String(id)) ?? null,
    movement: id => { const ex = byId.get(String(id)); return ex ? movementOf(ex, vitIds) : null },
    byPatternEq: (p, eq) => index().pe.get(`${p}|${eq}`) ?? [],
    byTargetEq: (t, eq) => index().te.get(`${t}|${eq}`) ?? [],
    vitIds,
  }
  libCache.set(list, lib)
  return lib
}
