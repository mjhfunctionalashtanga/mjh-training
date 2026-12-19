// Exercise swaps for "Pick for me" (MJH Training fork, docs/dev/pick-for-me.md): given an exercise
// and the equipment a member has today, the replacements a coach would choose, best first.
//
// The order, in tiers:
//   1. the coach's own list (CURATED) for the same pattern, in the equipment chosen today
//   2. the coach's list for the same pattern, in body weight (always at hand)
//   3. any other exercise of the same pattern in that equipment, plain ones only (no "form
//      check", no stability ball, no "v. 2", nothing from a stretching class for a lift)
//   4. the same for body weight
//   5. the coach's list for a pattern of the same family (a fly becomes a push-up)
//   6. the same target muscle, plain ones only
// Within a tier: equipment closest to the original first (EQ_NEAR), the same laterality first
// (a one-arm row stays one-armed), then the list's order, then not harder than the original.
//
// Every curated id was copied from a catalogue query (catalogue/exercises/<id>.json); the test
// checks each exists, is in the equipment it is listed under, and moves the way its list says.
// Pure and deterministic; `seed` picks among the equally good top few for some variety.
import { FAMILY_OF, type EqClass, type Library, type Movement, type Pattern } from './movement-model.ts'

/** The equipment a member picks (Pick for me): each stands for one or more classes. */
export const EQUIP_CHOICES = ['vitruvian', 'weights', 'bodyweight', 'rowing'] as const
export type EquipChoice = (typeof EQUIP_CHOICES)[number]
export const CLASSES_OF_CHOICE: Readonly<Record<EquipChoice, readonly EqClass[]>> = Object.freeze({
  vitruvian: ['vitruvian'],
  weights: ['dumbbell', 'kettlebell', 'barbell'],
  bodyweight: ['bodyweight'],
  rowing: ['rower'],
})
/** The choice a class belongs to, or null (a gym cable stack, a band, a machine: no choice covers it). */
export function choiceOfClass(eq: EqClass): EquipChoice | null {
  for (const c of EQUIP_CHOICES) if (CLASSES_OF_CHOICE[c].includes(eq)) return c
  return null
}

/**
 * Kit a member may have besides the equipment choices (owner, 2026-12-18): a pull-up bar. Without
 * it nothing that hangs from or rows under a bar is offered (Movement.needsBar), and a pull-up in
 * the workout is swapped for a bar-free pull.
 */
export const KIT = ['pullupBar'] as const
export type Kit = (typeof KIT)[number]

/**
 * The coach's preferred swaps, by pattern and equipment, best first. An entry is a catalogue id.
 * Lists for a related pattern (a fly's body-weight swap is a push-up) are allowed: the test checks
 * the family, not the pattern, for those marked in CROSS.
 */
export const CURATED: Readonly<Partial<Record<Pattern, Partial<Record<EqClass, readonly string[]>>>>> = Object.freeze({
  squat: {
    vitruvian: ['6544', '3349', '2950', '11268', '9878'],
    dumbbell: ['1760', '2966', '0413'],
    kettlebell: ['0534', '0533'],
    barbell: ['0043', '0042'],
    bodyweight: ['3948', '1580', '0514'],
  },
  lunge: {
    vitruvian: ['3351', '2837', '10048', '3356', '3350'],
    dumbbell: ['0381', '2960', '2290', '0431', '0336', '4295'],
    kettlebell: ['5070', '4059', '3574', '4045'],
    barbell: ['0078', '3030', '0054', '0114'],
    bodyweight: ['1581', '0781', '3743', '0801', '0612', '1460'],
  },
  hinge: {
    vitruvian: ['6552', '0157', '1206', '3352', '2836'],
    dumbbell: ['1459', '1757', '0300', '0432'],
    kettlebell: ['4861', '3322', '0549', '4523'],
    barbell: ['0085', '0032', '0044'],
    bodyweight: ['2072', '3928', '4791'],
  },
  bridge: {
    vitruvian: ['2744', '1206'],
    dumbbell: ['4742', '3335', '4755', '4291'],
    kettlebell: ['0549', '4861'],
    barbell: ['1060', '1409', '1061'],
    bodyweight: ['2072', '2471', '4791', '4792', '3561'],
  },
  hipExt: {
    vitruvian: ['4421', '0228', '7589', '2744'],
    dumbbell: ['4755', '4291', '4742'],
    kettlebell: ['0549'],
    barbell: ['1061', '1060'],
    bodyweight: ['4791', '2475', '2471'],
  },
  kneeFlex: {
    vitruvian: ['1547', '11276', '3235'],
    dumbbell: ['6161', '4292', '1459'],
    kettlebell: ['4861'],
    barbell: ['0085'],
    bodyweight: ['3395', '2475', '7746'],
  },
  kneeExt: {
    vitruvian: ['5664', '6544'],
    dumbbell: ['1760', '2960'],
    kettlebell: ['0534'],
    bodyweight: ['7557', '3948', '0781'],
  },
  hipAbd: {
    vitruvian: ['11266', '2755', '6739'],
    bodyweight: ['4051', '2461', '0791'],
  },
  hipAdd: {
    vitruvian: ['11267', '0168'],
    bodyweight: ['0712'],
  },
  hipFlex: {
    vitruvian: ['8191', '8876'],
    bodyweight: ['1163', '0872'],
  },
  calf: {
    vitruvian: ['1375', '1376'],
    dumbbell: ['0417', '1178'],
    kettlebell: ['5854'],
    barbell: ['1372'],
    bodyweight: ['1373', '5052'],
  },
  hpush: {
    vitruvian: ['3359', '0151', '2144', '0169', '11764', '1211'],
    dumbbell: ['0289', '0314', '5093'],
    kettlebell: ['4845', '1298', '3738'],
    barbell: ['0025', '0047'],
    bodyweight: ['0662', '0493', '0279', '1182'],
  },
  vpush: {
    vitruvian: ['0219', '4010', '11260', '0148'],
    dumbbell: ['0426', '0405', '0361', '2137'],
    kettlebell: ['0553', '3572', '2932', '2934'],
    barbell: ['1162', '0091'],
    bodyweight: ['2921', '0279'],
  },
  fly: {
    vitruvian: ['0227', '0185', '0179', '3869', '6219'],
    dumbbell: ['0308', '0319'],
    kettlebell: ['5858'],
    bodyweight: ['0662', '0279', '1182'],
  },
  hpull: {
    vitruvian: ['0861', '5090', '3859', '0180', '0189', '5369', '2661'],
    dumbbell: ['0293', '4837', '2393', '9698', '1236'],
    kettlebell: ['6156', '0541', '1345'],
    barbell: ['0027', '3017'],
    bodyweight: ['0499', '3506', '1773', '3168'],
  },
  vpull: {
    vitruvian: ['4957', '5553', '10112', '0244'],
    dumbbell: ['4318', '0375', '0293', '4837'],
    kettlebell: ['4538', '6156', '0541'],
    barbell: ['0027'],
    bodyweight: ['0652', '1326', '0499', '3497', '3506'],
  },
  shrug: {
    vitruvian: ['0220'],
    dumbbell: ['0406'],
    kettlebell: ['6194'],
    barbell: ['0095'],
    bodyweight: ['3403', '5822'],
  },
  elbowFlex: {
    vitruvian: ['0868', '0166', '0190', '1630'],
    dumbbell: ['0294', '0313', '0285', '0297', '0318'],
    kettlebell: ['5857', '5856'],
    barbell: ['0031', '0080'],
    bodyweight: ['0499', '1326', '3558', '3506'],
  },
  elbowExt: {
    vitruvian: ['11436', '0231', '0860', '0187', '4115'],
    dumbbell: ['0430', '0351', '0333', '4343', '0354'],
    kettlebell: ['5860', '5861'],
    barbell: ['0061', '0030'],
    bodyweight: ['0259', '0129', '0283'],
  },
  lateralRaise: {
    vitruvian: ['0178', '0192', '0246', '3880'],
    dumbbell: ['0334', '0437'],
    kettlebell: ['3740', '4408'],
    barbell: ['0120'],
    bodyweight: ['2921', '5822'],
  },
  frontRaise: {
    vitruvian: ['0162', '2689'],
    dumbbell: ['0310'],
    kettlebell: ['5859'],
    barbell: ['0041'],
    bodyweight: ['2921'],
  },
  rearDelt: {
    vitruvian: ['11254', '8878', '7591', '0240', '3914', '4122'],
    dumbbell: ['0378', '0383', '2487'],
    kettlebell: ['4536'],
    barbell: ['0076'],
    bodyweight: ['5822', '3225', '10045'],
  },
  rotatorCuff: {
    vitruvian: ['0235', '4194', '5087'],
    dumbbell: ['3684', '6140'],
    bodyweight: ['5822', '3225'],
  },
  forearm: {
    vitruvian: ['0247', '0210'],
    dumbbell: ['6359', '0385', '0364'],
    kettlebell: ['5862'],
    barbell: ['0126', '0082'],
  },
  antiExt: {
    kettlebell: ['9517'],
    bodyweight: ['0463', '0276', '1246'],
  },
  antiRot: {
    vitruvian: ['1202', '4193', '4106'],
    bodyweight: ['0276', '1241', '0715'],
  },
  rotation: {
    vitruvian: ['0243', '8193', '2399', '6760'],
    dumbbell: ['3449'],
    kettlebell: ['4393', '8025'],
    bodyweight: ['0687', '6211'],
  },
  flexion: {
    vitruvian: ['0873', '0242'],
    dumbbell: ['4756', '4248'],
    kettlebell: ['1187'],
    bodyweight: ['0872', '1163', '0274', '0736'],
  },
  lateralFlex: {
    vitruvian: ['0222', '11278'],
    dumbbell: ['0407'],
    kettlebell: ['4396'],
    bodyweight: ['0715'],
  },
  spinalExt: {
    bodyweight: ['3436', '1241'],
  },
  carry: {
    dumbbell: ['2917', '2910'],
    kettlebell: ['3576', '5099'],
    barbell: ['2912', '2918'],
    bodyweight: ['0463', '0715'],
  },
  conditioning: {
    rower: ['1161'],
    bodyweight: ['3094', '0630', '3556', '1160', '3705', '3109'],
    kettlebell: ['0549'],
    dumbbell: ['2968', '3888'],
  },
})

/** Lists whose entries may come from a neighbouring pattern (same family, or as named here). */
export const CROSS: Readonly<Partial<Record<Pattern, readonly Pattern[]>>> = Object.freeze({
  kneeFlex: ['hinge', 'bridge'], kneeExt: ['squat', 'lunge'], fly: ['hpush'], vpull: ['hpull'], vpush: ['hpush'],
  elbowFlex: ['vpull', 'hpull'], elbowExt: ['hpush'], lateralRaise: ['vpush', 'rearDelt'], frontRaise: ['vpush'],
  shrug: ['rearDelt'], hipFlex: ['flexion'], bridge: ['hinge', 'hipExt'], hinge: ['bridge'], hipExt: ['bridge'], antiRot: ['antiExt', 'lateralFlex', 'carry'],
  carry: ['antiExt', 'lateralFlex', 'antiRot'], spinalExt: ['antiRot'], conditioning: ['hinge', 'squat'],
})

/**
 * The equipment closest to each class, nearest first: where a swap from it looks first. A cable or
 * machine exercise goes to the Vitruvian, then dumbbells; the rower to body-weight conditioning.
 * A gym's cable stack and lever machines come in only where they are at hand (Where: Gym).
 */
export const EQ_NEAR: Readonly<Record<EqClass, readonly EqClass[]>> = Object.freeze({
  vitruvian: ['vitruvian', 'cable', 'dumbbell', 'kettlebell', 'barbell', 'machine', 'bodyweight', 'rower'],
  cable: ['vitruvian', 'cable', 'dumbbell', 'kettlebell', 'barbell', 'machine', 'bodyweight', 'rower'],
  machine: ['vitruvian', 'cable', 'dumbbell', 'barbell', 'machine', 'kettlebell', 'bodyweight', 'rower'],
  band: ['vitruvian', 'cable', 'dumbbell', 'kettlebell', 'bodyweight', 'barbell', 'machine', 'rower'],
  dumbbell: ['dumbbell', 'kettlebell', 'vitruvian', 'cable', 'barbell', 'machine', 'bodyweight', 'rower'],
  kettlebell: ['kettlebell', 'dumbbell', 'vitruvian', 'cable', 'barbell', 'machine', 'bodyweight', 'rower'],
  barbell: ['barbell', 'machine', 'dumbbell', 'kettlebell', 'vitruvian', 'cable', 'bodyweight', 'rower'],
  bodyweight: ['bodyweight', 'dumbbell', 'kettlebell', 'vitruvian', 'cable', 'barbell', 'machine', 'rower'],
  rower: ['rower', 'bodyweight', 'kettlebell', 'dumbbell', 'vitruvian', 'cable', 'barbell', 'machine'],
  cardioMachine: ['rower', 'bodyweight', 'kettlebell', 'dumbbell', 'vitruvian', 'cable', 'barbell', 'machine'],
  other: ['dumbbell', 'kettlebell', 'vitruvian', 'cable', 'barbell', 'machine', 'bodyweight', 'rower'],
  unknown: ['bodyweight', 'dumbbell', 'kettlebell', 'vitruvian', 'cable', 'barbell', 'machine', 'rower'],
})

/** Names a coach would not hand a member as a swap: camera angles, odd props, odd variants. */
const JUNK = /form check|\bpov\b|\bv\.\s*\d|\((male|female)\)|stability ball|exercise ball|bosu|under table|bed sheet|between chairs|hanging band|chains|\bbanded\b|with band|resistance band|from deficit|complex|\bto (squat|press|row|curl|stand)\b|\bwith (bicep|biceps|triceps|calf|twist|rotation|leg lift|arm|knee)\b|\band (press|curl|row|jerk)\b|isometric|negative|\bstep ?box\b|\bmat\b|\bpartner\b|\bwall\b|\bassisted\b/i
/** Kinds of exercise that are no swap for a lift (a stretch for a press). */
const NOT_FOR_LIFTS = new Set(['stretching', 'yoga', 'mobility', 'pilates', 'rehab', 'combat'])

export interface SwapOptions {
  /** The classes allowed today (CLASSES_OF_CHOICE of the choices), nearest-first order comes from the source. */
  allowed: ReadonlySet<EqClass>
  /** Classes allowed only as a last resort before keeping the original (body weight: always at hand). */
  fallback?: ReadonlySet<EqClass>
  /** Exercise ids already in the workout: never picked while anything else will do. */
  avoid?: ReadonlySet<string>
  /** Some variety among the equally good top few. Absent: always the first. */
  seed?: string | number
  /** Kit at hand (KIT). Without 'pullupBar' nothing that needs a bar is offered. */
  kit?: ReadonlySet<Kit>
}

export interface Candidate {
  m: Movement
  tier: number
  /** Why: 'curated', 'pattern', 'family', 'target'. */
  why: 'curated' | 'pattern' | 'family' | 'target'
}

const catOf = (lib: Library, id: string): string => {
  const c = (lib.get(id) as { cat?: unknown } | null)?.cat
  return typeof c === 'string' ? c : ''
}

/** A catalogue exercise plain enough to hand out as a swap for `src`. */
function plain(lib: Library, m: Movement, src: Movement): boolean {
  if (JUNK.test(m.name)) return false
  const cat = catOf(lib, m.id)
  if (src.pattern !== 'mobility' && NOT_FOR_LIFTS.has(cat)) return false
  if (m.plyo && !src.plyo && src.pattern !== 'conditioning') return false
  if (m.complexity === 3 && src.complexity < 3) return false
  return m.by !== 'none'
}

/** Words of a name that say nothing about the movement: equipment, posture, laterality. */
const STOP = new Set(('cable vitruvian dumbbell dumbbells kettlebell kettlebells barbell bodyweight body weight weighted lever machine smith band '
  + 'standing seated lying kneeling half sitting single one two arm arms leg legs unilateral alternate alternating with on the a of and to in v '
  + 'face floor sky up down front back side bent over grip neutral').split(' '))
const tokensOf = (name: string): string[] => name.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 1 && !STOP.has(w))
/** Push-ups flip the angle: an incline press is a decline push-up (feet up), and back. */
const FLIP: Readonly<Record<string, string>> = Object.freeze({ incline: 'decline', decline: 'incline' })

/** Movement words two names share (two or more, at most 3), the angle flipped for a body-weight push. */
export function nameOverlap(src: Movement, m: Movement): number {
  const flip = m.eq === 'bodyweight' && src.eq !== 'bodyweight' && (m.pattern === 'hpush' || m.pattern === 'fly')
  const a = new Set(tokensOf(src.name).map(w => (flip ? FLIP[w] ?? w : w)))
  let n = 0
  // The angle of a press is worth two words: it says where the work goes.
  for (const w of new Set(tokensOf(m.name))) if (a.has(w)) n += w === 'incline' || w === 'decline' ? 2 : 1
  // One shared word ("pull", "press") says little: only two or more count.
  return n >= 2 ? Math.min(3, n) : 0
}

/** A stable small hash (FNV-1a), for the seed. */
export function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}

/**
 * Every replacement for `src` in the allowed equipment, best first (each exercise once). Empty
 * when nothing fits: the caller keeps the original and says so.
 */
export function rankSubstitutes(src: Movement, lib: Library, opts: SwapOptions): Candidate[] {
  const near = EQ_NEAR[src.eq]
  const chosen = near.filter(c => opts.allowed.has(c))
  const backup = near.filter(c => !opts.allowed.has(c) && !!opts.fallback?.has(c))
  const avoid = opts.avoid ?? new Set<string>()
  const seen = new Set<string>([src.id])
  type Row = { c: Candidate, key: number[] }
  const rows: Row[] = []
  const put = (m: Movement | null, tier: number, why: Candidate['why'], eqRank: number, listRank: number) => {
    if (!m || seen.has(m.id)) return
    if (m.needsBar && !opts.kit?.has('pullupBar')) return
    seen.add(m.id)
    const lat = m.oneSided === src.oneSided ? 0 : 1
    const used = avoid.has(m.id) ? 1 : 0
    const tgt = m.target === src.target ? 0 : 1
    const harder = Math.max(0, m.complexity - src.complexity)
    rows.push({ c: { m, tier, why }, key: [used, tier, eqRank, lat, -nameOverlap(src, m), why === 'curated' ? listRank : tgt, harder, why === 'curated' ? 0 : m.name.length, why === 'curated' ? 0 : Number(m.id) || 0] })
  }
  const curated = (p: Pattern, classes: EqClass[], tier: number) => classes.forEach((eq, r) => {
    const ids = CURATED[p]?.[eq] ?? []
    ids.forEach((id, i) => {
      const m = lib.movement(id)
      if (m && m.eq === eq) put(m, tier, 'curated', r, i)
    })
  })
  const generic = (p: Pattern, classes: EqClass[], tier: number) => classes.forEach((eq, r) => {
    for (const m of lib.byPatternEq(p, eq)) if (plain(lib, m, src)) put(m, tier, 'pattern', r, 0)
  })
  if (src.pattern !== 'unknown') {
    curated(src.pattern, chosen, 1)
    curated(src.pattern, backup, 2)
    generic(src.pattern, chosen, 3)
    generic(src.pattern, backup, 4)
    // The family: the coach's lists for the neighbouring patterns, in the order CROSS names them.
    const near2 = [...(CROSS[src.pattern] ?? []), ...(Object.keys(CURATED) as Pattern[]).filter(p => p !== src.pattern && FAMILY_OF[p] === src.family)]
    const fam = [...new Set(near2)]
    fam.forEach(p => curated(p, chosen, 5))
    fam.forEach(p => curated(p, backup, 6))
    // The same target muscle, plain ones only.
    if (src.target) {
      chosen.forEach((eq, r) => { for (const m of lib.byTargetEq(src.target, eq)) if (plain(lib, m, src)) put(m, 7, 'target', r, 0) })
      backup.forEach((eq, r) => { for (const m of lib.byTargetEq(src.target, eq)) if (plain(lib, m, src)) put(m, 8, 'target', r, 0) })
    }
  }
  rows.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) { const d = (a.key[i] ?? 0) - (b.key[i] ?? 0); if (d) return d }
    return 0
  })
  const out = rows.map(r => r.c)
  if (opts.seed === undefined || out.length < 2) return out
  // Variety: among the first few of the same tier and laterality, not yet used, one by the seed.
  const top = rows.filter(r => r.key[0] === rows[0]?.key[0] && r.key[1] === rows[0]?.key[1] && r.key[3] === rows[0]?.key[3] && r.key[4] === rows[0]?.key[4]).slice(0, 3)
  if (top.length < 2) return out
  const pick = hash(`${String(opts.seed)}|${src.id}`) % top.length
  const chosenRow = top[pick]
  if (!chosenRow) return out
  return [chosenRow.c, ...out.filter(c => c !== chosenRow.c)]
}

/** The best replacement, or null. */
export function bestSubstitute(src: Movement, lib: Library, opts: SwapOptions): Candidate | null {
  return rankSubstitutes(src, lib, opts)[0] ?? null
}
