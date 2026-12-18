// What a routine is, who it is for and what it needs (MJH Training fork, owner 2026-12-18: "Plan is
// one flat list"). Three small facts on a routine, each worked out from what it holds unless it
// carries its own:
//
//   type       'fa' (Functional Ashtanga) · 'vitruvian' · 'circuit' · 'strength' · 'group' (a small
//              group or class) · 'other'                                       rt.type, else inferred
//   equipment  what you need to do it: 'vitruvian' · 'row' · 'kbdb' (kettlebells or dumbbells) ·
//              'bodyweight' (nothing) · 'mix'                                rt.equipment, else inferred
//   people     who it is for: roster ids (S.coachPeople)                       rt.people, else the
//              "<First> · …" name prefix of a member on the roster (the rule lib/routine-tags.js
//              collectionOf already follows), so a routine named before tags existed still counts.
//
// All three are plain top-level fields of the routine: routines merge field by field (each field has
// its own `_f` stamp, lib/sync-merge.js stampEntry), so a type set on the phone and a rename on the
// laptop both hold, and an older app keeps a field it does not know (api/sync-stamps.js keepUnknown).
// A name is never changed here: shortName only says what a row can show.
import { collectionOf, isMachineSlot, VITRUVIAN_SHELF_PREFIX } from './routine-tags.js'

export const TYPES = ['fa', 'vitruvian', 'circuit', 'strength', 'group', 'other'] as const
export type RoutineType = typeof TYPES[number]
export const EQUIPMENT = ['vitruvian', 'row', 'kbdb', 'bodyweight', 'mix'] as const
export type Equipment = typeof EQUIPMENT[number]

/** What the helpers read of a routine; every field optional, as in old profiles. */
export interface MetaRoutine {
  id?: unknown
  name?: unknown
  ex?: unknown
  type?: unknown
  equipment?: unknown
  people?: unknown
  [key: string]: unknown
}
/** What the exercise lookup gives back (RoutineFinder exInfoOf): the library entry or your own exercise. */
export interface ExInfo { eq?: unknown; n?: unknown; name?: unknown; bp?: unknown; tg?: unknown }
export type ExLookup = (id: string) => ExInfo | null | undefined
export interface RosterEntry { id: string; name: string; kind?: string }

const SEP = ' · '
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const slotsOf = (rt: MetaRoutine): Record<string, unknown>[] =>
  (Array.isArray(rt.ex) ? rt.ex : []).filter((e): e is Record<string, unknown> => isMap(e) && e.id != null)
const lower = (s: unknown) => String(s ?? '').trim().toLowerCase()
export const segmentsOf = (name: unknown): string[] => String(name ?? '').split(SEP).map(s => s.trim()).filter(Boolean)

const CLOCKS = new Set(['circuit', 'intervals', 'amrap', 'emom'])
const isClassName = (name: string) => /^(class\s*\d|small group)/i.test(name) || segmentsOf(name).some(s => /^(class(es)?|small group)$/i.test(s))

/** The type worked out from the routine itself (its own `type` aside). */
export function inferType(rt: MetaRoutine, exInfo?: ExLookup): RoutineType {
  const name = String(rt.name ?? '')
  const col = collectionOf(rt, {})
  if (col.collection === 'fa') return 'fa'
  if (isClassName(name)) return 'group'
  if (name.startsWith(VITRUVIAN_SHELF_PREFIX) || segmentsOf(name).some(s => lower(s) === 'vitruvian')) return 'vitruvian'
  const slots = slotsOf(rt)
  if (!slots.length) return 'other'
  if (inferEquipment(rt, exInfo) === 'vitruvian') return 'vitruvian'
  const clocked = slots.filter(e => isMap(e.sgCircuit) && CLOCKS.has(String(e.sgCircuit.mode)))
  if (/\bcircuit\b|\bamrap\b|\bemom\b/i.test(name) || clocked.length * 2 > slots.length) return 'circuit'
  return 'strength'
}

/** The routine's type: its own when set and known, else the inferred one. */
export function typeOf(rt: MetaRoutine, exInfo?: ExLookup): RoutineType {
  const own = rt.type
  return typeof own === 'string' && (TYPES as readonly string[]).includes(own) ? own as RoutineType : inferType(rt, exInfo)
}

const ROWER = /rowing machine|\brower\b|\berg(ometer)?\b|concept ?2/i
const KBDB = /^(kettlebell|dumbbell)$/
const NOTHING = /^(body weight|bodyweight|assisted|roller|massage ball|wheel roller|)$/

/**
 * What one slot needs: 'vitruvian' (machine settings on it), 'row', 'kbdb', 'none' (body weight),
 * 'other', or null when the exercise is unknown.
 */
function needOf(e: Record<string, unknown>, exInfo?: ExLookup): string | null {
  if (isMachineSlot(e)) return 'vitruvian'
  const info = exInfo ? exInfo(String(e.id)) : null
  if (!info) return null
  const eq = lower(info.eq), n = String(info.n ?? info.name ?? '')
  if (ROWER.test(n) || String(e.id) === '1161') return 'row'
  if (KBDB.test(eq)) return 'kbdb'
  if (NOTHING.test(eq)) return 'none'
  return 'other'
}

/**
 * What you need for the routine, worked out from its exercises: one kind of kit (body weight needs
 * none) names it, more than one is a mix. Body weight only when nothing else is needed. The
 * Vitruvian shelf is the machine's whatever its slots say.
 */
export function inferEquipment(rt: MetaRoutine, exInfo?: ExLookup): Equipment {
  if (String(rt.name ?? '').startsWith(VITRUVIAN_SHELF_PREFIX)) return 'vitruvian'
  const needs = new Set<string>()
  let unknown = 0
  for (const e of slotsOf(rt)) {
    const n = needOf(e, exInfo)
    if (n === null) unknown++
    else if (n !== 'none') needs.add(n)
  }
  if (!needs.size) return unknown ? 'mix' : 'bodyweight'
  if (needs.size > 1 || needs.has('other')) return 'mix'
  const [only] = [...needs]
  return (only === 'vitruvian' || only === 'row' || only === 'kbdb') ? only : 'mix'
}

/** The routine's equipment: its own when set and known, else the inferred one. */
export function equipmentOf(rt: MetaRoutine, exInfo?: ExLookup): Equipment {
  const own = rt.equipment
  return typeof own === 'string' && (EQUIPMENT as readonly string[]).includes(own) ? own as Equipment : inferEquipment(rt, exInfo)
}

/** The routine's own people tags, cleaned: roster ids, each once. */
export function ownPeople(rt: MetaRoutine): string[] {
  const v = rt.people
  if (!Array.isArray(v)) return []
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim()))]
}

/**
 * The people a routine is for, as roster entries: its own tags (ids still on the roster), else the
 * member on the roster its name starts with ("Sam · Glutes A · Studio"). Members only by prefix;
 * a tag may name a class too.
 */
export function peopleOf(rt: MetaRoutine, roster: RosterEntry[]): RosterEntry[] {
  const list = Array.isArray(roster) ? roster : []
  const own = ownPeople(rt)
  if (own.length || Array.isArray(rt.people)) return own.map(id => list.find(p => p.id === id)).filter((p): p is RosterEntry => !!p)
  const segs = segmentsOf(rt.name)
  if (segs.length < 2) return []
  const first = lower(segs[0])
  const p = list.find(x => (x.kind ?? 'member') === 'member' && lower(x.name) === first)
  return p ? [p] : []
}

/** Whether the routine is someone else's (a client's): it has people. */
export const isClients = (rt: MetaRoutine, roster: RosterEntry[]) => peopleOf(rt, roster).length > 0

/** The routines for one person (by tag, else by name prefix), in the list's order. */
export function routinesFor<T extends MetaRoutine>(routines: T[], person: RosterEntry, roster: RosterEntry[]): T[] {
  return (Array.isArray(routines) ? routines : []).filter(r => isMap(r) && peopleOf(r, roster).some(p => p.id === person.id))
}

const PLACE_WORDS = new Set(['studio', 'home', 'gym'])

/**
 * What a row shows for a long name: the person in front and the folder's own words left out, the
 * place at the end too when `dropPlace`. "Sam · Glutes A · Hip focus · Studio" in Sam's list is
 * "Glutes A · Hip focus"; "Hip opener · FRC prep (short)" in that folder is "Hip opener". Never
 * empty: a name made only of dropped words stays whole.
 */
export function shortName(name: unknown, { person = '', folder = '', dropPlace = false, drop = [] as string[] } = {}): string {
  const whole = String(name ?? '')
  let segs = segmentsOf(whole)
  if (person && segs.length > 1 && lower(segs[0]) === lower(person)) segs = segs.slice(1)
  const gone = new Set([lower(folder), ...drop.map(lower)].filter(Boolean))
  if (gone.size) {
    const kept = segs.filter(s => !gone.has(lower(s)))
    if (kept.length) segs = kept
  }
  if (folder && lower(folder).startsWith('vitruvian') && segs.length > 1 && lower(segs[0]) === 'vitruvian') segs = segs.slice(1)
  if (dropPlace && segs.length > 1 && PLACE_WORDS.has(lower(segs[segs.length - 1]))) segs = segs.slice(0, -1)
  return segs.join(SEP) || whole
}
