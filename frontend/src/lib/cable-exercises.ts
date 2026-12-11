// The Vitruvian trainer's exercise picker (MJH Training fork, components/CableExercisePicker.jsx):
// which cable exercises the machine at the gym can do, which attachment each takes, and the three
// ways to list them. Pure.
//
// The list is the catalogue's cable exercises (equipment "cable") plus your own cable exercises.
// The catalogue says nothing about attachments or anchors, so both are read from the name:
//
// - The machine's cables come up from the FLOOR. Anything that pulls DOWN from a high anchor
//   (pulldowns, pushdowns, face pulls, high rows, high-to-low chops, crossovers, cable crunches,
//   overhead curls, kayak rows) cannot be done, unless it is done lying down (lying, supine), where the floor
//   anchor works. An overhead triceps extension works in every form: you face away and the cable
//   comes up from the floor behind you (owner, 2026-12-10).
// - The attachments at the gym: handles, bar, ankle straps, strap couplers, squat belt. A name that
//   needs one the gym lacks (rope, V-bar, lat bar, parallel bar, mag grip, arm blaster, head
//   harness, wrist straps) is left out; an SZ bar, straight bar or bent bar is the bar.
// - The squat belt and the strap couplers come from no name: MACHINE_MOVES puts the two moves
//   the owner named on them, by catalogue id (owner, 2026-12-11).
// - A few names need other kit the gym does not have (a stability or exercise ball, a BOSU, a
//   bar to hang from, a suspension strap): left out too.

export type Attachment = 'handles' | 'bar' | 'ankleStraps' | 'strapCouplers' | 'squatBelt'
export type Hidden = 'high-anchor' | 'attachment' | 'equipment'
export type Area = 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps' | 'forearms' | 'core' | 'glutes' | 'legs' | 'hamstrings' | 'calves' | 'other'
export type GroupMode = 'area' | 'az' | 'equipment'

/** What the helper needs of an exercise: the catalogue's id, English name, target and equipment. */
export interface CableSource { id: string, n?: unknown, tg?: unknown, eq?: unknown }
export interface CableExercise<E extends CableSource = CableSource> {
  ex: E
  attachment: Attachment
  bench: boolean
  area: Area
}
export interface CableGroup<E extends CableSource = CableSource> { key: string, items: CableExercise<E>[] }

export const ATTACHMENTS: Attachment[] = ['handles', 'bar', 'ankleStraps', 'strapCouplers', 'squatBelt']
/** Head to toe. 'legs' is the front of the thigh and the hip: quads, inner thighs, hip flexors. */
export const AREAS: Area[] = ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'forearms', 'core', 'glutes', 'legs', 'hamstrings', 'calves', 'other']

const nameOf = (ex: CableSource) => (typeof ex.n === 'string' ? ex.n : '').toLowerCase()

/**
 * The gym's machine moves that no catalogue name gives away, by catalogue id: offered whatever the
 * catalogue's equipment or name says, on the attachment given here. A picked one sets the machine
 * and logs under its catalogue id like any other exercise. (Owner, 2026-12-11.)
 *   2950 lever belt squat: squats with the squat belt.
 *   2661 cable seated row with v bar: the seated two-hand row on one grip, both cables joined by
 *        the strap couplers (the gym has no V-bar; the couplers make the same single grip).
 */
export const MACHINE_MOVES: Readonly<Record<string, Attachment>> = Object.freeze({ '2950': 'squatBelt', '2661': 'strapCouplers' })
const moveOf = (ex: CableSource): Attachment | null => (Object.hasOwn(MACHINE_MOVES, String(ex.id)) ? MACHINE_MOVES[String(ex.id)] ?? null : null)

/** Movements that pull down from a high anchor: the floor-anchored cables cannot do them. */
export const HIGH_ANCHOR: RegExp[] = [
  /pull-?\s?down/,
  /push-?\s?down/,
  /face pull/,
  /high[- ]pulley/,
  /\bhigh (scapular )?row\b/,
  /\bhigh[- ](to[- ])?low\b/,
  /\bhigh cross\b/,
  /\bhigh reverse fly\b/,
  /\bhigh triceps extension\b/,
  /\bwoodchop\b/,
  /\bcross-?\s?overs?\b/,
  /\b(kneeling|standing|seated|side) (side )?crunch\b/,
  /\bkayak row\b/,
  /\boverhead curl\b/,
  /\bseated pullover\b/,
  /\btwist \(?up[- ]down\)?/,
]
/** Low to high, so the floor anchor is right (no lookbehind: older iPhone WebKit cannot parse it). */
const LOW_TO_HIGH = /\breverse woodchop\b|\bupper chest cross-?\s?overs?\b/
/** Done lying down, the floor anchor works for these. */
const LYING = /\b(lying|supine)\b/
/** Works in every form on this machine (owner, 2026-12-10). */
const OVERHEAD_TRICEPS = /\boverhead\b.*\btri?ceps? extension\b/

/** Attachments the gym does not have. */
const MISSING_ATTACHMENT: RegExp[] = [
  /\brope\b/, /\bv[- ]?bar\b/, /\bpro lat bar\b/, /\bparallel bar\b/, /\bmag grip\b/,
  /\barm blaster\b/, /\bhead harness\b/, /\bwrist straps?\b/,
]
/** Other kit the gym does not have. */
const MISSING_EQUIPMENT: RegExp[] = [/\bstability ball\b/, /\bexercise ball\b/, /\bbosu\b/, /\bhanging\b/, /\bsuspension\b/]

const BAR = /\b(sz[- ]?bar|straight bar|bent bar|bar)\b/
/** Lower-body moves that hang the cable on the ankle. */
const ANKLE = /\b(kickback|abduction|adduction|hip extension|hip flexion|leg curl|leg extension|leg kick|leg raise|jackknife|reverse crunch)\b/
const LEG_TARGETS = new Set(['glutes', 'abductors', 'adductors', 'hip flexors', 'hamstrings', 'abs'])
const BENCH = /\b(bench|incline|decline|preacher)\b|\b(chest|back) support(ed)?\b/

/** Whether the floor-anchored cables can run this movement. */
export function needsHighAnchor(name: string): boolean {
  const n = name.toLowerCase()
  if (OVERHEAD_TRICEPS.test(n) || LYING.test(n) || LOW_TO_HIGH.test(n)) return false
  return HIGH_ANCHOR.some(r => r.test(n))
}

/** Why an exercise is not offered, or null when it is. */
export function hiddenWhy(ex: CableSource): Hidden | null {
  const n = nameOf(ex)
  if (needsHighAnchor(n)) return 'high-anchor'
  if (MISSING_ATTACHMENT.some(r => r.test(n))) return 'attachment'
  if (MISSING_EQUIPMENT.some(r => r.test(n))) return 'equipment'
  return null
}

/** The attachment the name points to; handles when it names none. Call on offered exercises only. */
export function attachmentOf(ex: CableSource): Attachment {
  const n = nameOf(ex)
  const tg = typeof ex.tg === 'string' ? ex.tg : ''
  if (ANKLE.test(n) && (LEG_TARGETS.has(tg) || /\bleg\b/.test(n))) {
    // A triceps kickback is a handle; a glute kickback is the ankle.
    if (!(tg === 'triceps')) return 'ankleStraps'
  }
  if (BAR.test(n)) return 'bar'
  return 'handles'
}

export const usesBench = (ex: CableSource): boolean => BENCH.test(nameOf(ex))

/**
 * Where the target muscle sits: the catalogue's primary target (`tg`), then its body part (`bp`).
 * Custom exercises (sheets.jsx CustomExForm) store their target as the muscle map's slug
 * (lib/muscles.js MUSCLES: 'upper-back', 'gluteal', 'front-delts', 'quadriceps', ...), not the
 * catalogue's spelling, so both are here. A body part that spans two areas ('upper arms') says
 * nothing and is left to 'other'.
 */
const AREA_OF_TARGET: Record<string, Area> = {
  pectorals: 'chest', chest: 'chest', 'serratus anterior': 'chest', serratus: 'chest',
  lats: 'back', 'upper back': 'back', 'upper-back': 'back', traps: 'back', trapezius: 'back', 'levator scapulae': 'back',
  spine: 'back', 'lower back': 'back', 'lower-back': 'back', back: 'back', neck: 'back',
  'front delts': 'shoulders', 'side delts': 'shoulders', 'rear delts': 'shoulders', 'front-delts': 'shoulders', 'side-delts': 'shoulders',
  'rear-delts': 'shoulders', delts: 'shoulders', deltoids: 'shoulders', shoulders: 'shoulders',
  biceps: 'biceps', triceps: 'triceps', forearms: 'forearms', forearm: 'forearms', 'lower arms': 'forearms',
  abs: 'core', obliques: 'core', waist: 'core',
  glutes: 'glutes', gluteal: 'glutes', abductors: 'glutes',
  quads: 'legs', quadriceps: 'legs', adductors: 'legs', 'hip flexors': 'legs', 'hip-flexors': 'legs', 'upper legs': 'legs',
  hamstrings: 'hamstrings', hamstring: 'hamstrings',
  calves: 'calves', tibialis: 'calves', 'lower legs': 'calves',
}
export function areaOf(ex: CableSource & { bp?: unknown }): Area {
  const tg = typeof ex.tg === 'string' ? ex.tg.toLowerCase() : ''
  const bp = typeof ex.bp === 'string' ? ex.bp.toLowerCase() : ''
  return AREA_OF_TARGET[tg] || AREA_OF_TARGET[bp] || 'other'
}

/** The exercises the picker offers: cable ones the machine and the gym's attachments can do. */
export function cableExercises<E extends CableSource>(list: readonly E[]): CableExercise<E>[] {
  const out: CableExercise<E>[] = []
  for (const ex of list || []) {
    if (!ex) continue
    const move = moveOf(ex)
    if (move) { out.push({ ex, attachment: move, bench: usesBench(ex), area: areaOf(ex) }); continue }
    if (ex.eq !== 'cable' || hiddenWhy(ex)) continue
    out.push({ ex, attachment: attachmentOf(ex), bench: usesBench(ex), area: areaOf(ex) })
  }
  return out
}

/** The exercises the picker leaves out, and why: for the owner to check the rules. */
export function hiddenCableExercises<E extends CableSource>(list: readonly E[]): { ex: E, why: Hidden }[] {
  const out: { ex: E, why: Hidden }[] = []
  for (const ex of list || []) {
    if (!ex || ex.eq !== 'cable' || moveOf(ex)) continue
    const why = hiddenWhy(ex)
    if (why) out.push({ ex, why })
  }
  return out
}

/** Words the machine's names start with that say nothing about the movement. */
const PREFIX = /^(cable|vitruvian)\b[\s:·-]*/i

/** The first word of a name, lower case. */
const firstWord = (n: string) => n.trim().split(/\s+/)[0]?.toLocaleLowerCase() || ''

/** A first word that more than half the names share (a translated "Cable ..."), or ''. */
export function commonFirstWord(names: readonly string[]): string {
  const count = new Map<string, number>()
  for (const n of names) { const w = firstWord(n); if (w) count.set(w, (count.get(w) || 0) + 1) }
  let common = ''
  for (const [w, c] of count) if (c > names.length / 2) common = w
  return common
}

/**
 * The distinctive part of a name: without a leading "Cable" or "Vitruvian", or without `common`
 * (commonFirstWord, the same word in another language). The name itself when nothing would be
 * left. Display and sort only: the library name stays as it is.
 */
export function shortName(name: string, common = ''): string {
  const n = String(name ?? '').trim()
  let rest = n.replace(PREFIX, '')
  if (rest === n && common && firstWord(n) === common) rest = n.slice(n.split(/\s+/)[0]?.length || 0).trim()
  rest = rest.trim()
  if (!rest) return n
  return rest === n ? n : rest.charAt(0).toLocaleUpperCase() + rest.slice(1)
}

/** What A to Z sorts on: the name, without a first word that more than half the names share. */
export function azKey(names: readonly string[]): (name: string) => string {
  const common = commonFirstWord(names)
  return name => {
    const n = name.trim()
    if (!common || firstWord(n) !== common) return n
    const rest = n.slice(n.split(/\s+/)[0]?.length || 0).trim()
    return rest || n
  }
}

/** Compares two names by their distinctive part, then in full, so "Cable fly" and "Fly" stay apart. */
export function byShortName(common = ''): (a: string, b: string) => number {
  return (a, b) => shortName(a, common).localeCompare(shortName(b, common), undefined, { numeric: true, sensitivity: 'base' }) || a.localeCompare(b)
}

/**
 * The list in groups. 'area': by target area, head to toe. 'az': by first letter of the short
 * name. 'equipment': the small groups first (bar, ankle straps, strap couplers, squat belt,
 * bench), the handles last, so 250-odd handle rows do not bury them (a bench exercise is in both).
 * Each group is in order of the short name (shortName: "Cable decline fly" sorts as "Decline fly");
 * empty groups are left out. `label` is the name shown (translated).
 */
export function groupCable<E extends CableSource>(items: readonly CableExercise<E>[], mode: GroupMode, label: (ex: E) => string): CableGroup<E>[] {
  const common = commonFirstWord(items.map(it => label(it.ex)))
  const cmp = byShortName(common)
  const byName = [...items].sort((a, b) => cmp(label(a.ex), label(b.ex)))
  const groups = new Map<string, CableExercise<E>[]>()
  const put = (key: string, it: CableExercise<E>) => { const g = groups.get(key); if (g) g.push(it); else groups.set(key, [it]) }
  let order: string[]
  if (mode === 'area') {
    for (const it of byName) put(it.area, it)
    order = AREAS
  } else if (mode === 'equipment') {
    for (const it of byName) { put(it.attachment, it); if (it.bench) put('bench', it) }
    order = EQUIPMENT_ORDER
  } else {
    // Nearly every name starts with the same word ("Cable ..."), which would put them all under C:
    // the letter is the short name's.
    for (const it of byName) {
      const c = shortName(label(it.ex), common).charAt(0).toLocaleUpperCase()
      put(/\p{L}/u.test(c) ? c : '#', it)
    }
    order = [...groups.keys()].sort((a, b) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)))
  }
  return order.filter(k => groups.has(k)).map(k => ({ key: k, items: groups.get(k) || [] }))
}

/** The equipment groups, in the order they are listed. */
export const EQUIPMENT_ORDER: string[] = ['bar', 'ankleStraps', 'strapCouplers', 'squatBelt', 'bench', 'handles']

export interface CableChip { key: string, count: number }
/**
 * The filter row over the groups ('area' or 'equipment'): "all" first, then one chip per group
 * that `all` has, in the groups' order, each counting what `shown` (the search's hits) has in it.
 * A group the search empties keeps its chip, at 0, so the row does not jump while you type.
 * "all" counts exercises, not rows: a bench exercise sits in two equipment groups.
 */
export function cableChips<E extends CableSource>(all: readonly CableExercise<E>[], shown: readonly CableExercise<E>[], mode: 'area' | 'equipment'): CableChip[] {
  const keysOf = (it: CableExercise<E>) => (mode === 'area' ? [it.area] : it.bench ? [it.attachment, 'bench'] : [it.attachment])
  const count = new Map<string, number>()
  const present = new Set<string>()
  for (const it of all) for (const k of keysOf(it)) present.add(k)
  for (const it of shown) for (const k of keysOf(it)) count.set(k, (count.get(k) || 0) + 1)
  const order: string[] = mode === 'area' ? AREAS : EQUIPMENT_ORDER
  return [{ key: 'all', count: shown.length }, ...order.filter(k => present.has(k)).map(k => ({ key: k, count: count.get(k) || 0 }))]
}

/** The groups a chip shows: all of them, or the one picked ('all' or a group key). */
export function filterGroups<E extends CableSource>(groups: readonly CableGroup<E>[], key: string): CableGroup<E>[] {
  return !key || key === 'all' ? [...groups] : groups.filter(g => g.key === key)
}

/**
 * The exercise a spoken name means (voice entry, lib/vitruvian/voice-entry.ts): the first hit of the
 * app's own exercise search (lib/exercises.js searchExercises, passed in) over the picker's list, so
 * voice can only ever pick what the picker offers. Null when nothing matches.
 */
export function cableExerciseFinder<E extends CableSource>(items: readonly CableExercise<E>[], search: (list: E[], query: string) => E[]): (query: string) => string | null {
  const list = items.map(x => x.ex)
  return query => {
    const q = String(query ?? '').trim()
    if (!q) return null
    const hit = search(list, q)[0]
    return hit ? String(hit.id) : null
  }
}
