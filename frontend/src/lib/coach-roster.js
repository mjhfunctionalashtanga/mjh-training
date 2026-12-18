// Coach mode's people and their week (MJH Training fork, owner 2026-12-17: "having each member's
// training day programmed in and then a calendar where I can see it"). Pure.
//
// The roster lives in the coach's own profile, `S.coachPeople`, one plain setting stamped and synced
// as a whole (lib/sync-merge.js: a key it does not know is a setting like any other; an older app
// keeps it and passes it on untouched). It works for someone with no account at all: their routines
// are the coach's own, named "<First> · …". Each entry:
//
//   { id, name, kind: 'member' | 'class', place: null | 'studio' | 'home' | 'gym',
//     days: { '0'..'6': routineId }  (getDay(): 0 is Sunday, the same as S.week and /api/trainer/assign),
//     uid?: the member's account, when they are connected to the coach }
//
// A class (the Thursday circuit) is an entry too: "Classes today" reads the classes' days.
import { namePlace, personPrefixes } from './routine-tags.js'

export const KINDS = ['member', 'class']
export const PLACES = ['studio', 'home', 'gym']
const SEP = ' · '
const str = v => (typeof v === 'string' ? v.trim() : '')
const lower = s => String(s || '').trim().toLowerCase()

/** The roster, cleaned: entries with an id and a name, days 0..6 to a routine id. Never throws. */
export function cleanRoster(v) {
  if (!Array.isArray(v)) return []
  const seen = new Set()
  const out = []
  for (const p of v) {
    if (!p || typeof p !== 'object') continue
    const id = str(p.id), name = str(p.name)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    const days = {}
    if (p.days && typeof p.days === 'object') {
      for (const [k, r] of Object.entries(p.days)) if (/^[0-6]$/.test(k) && r != null && String(r)) days[k] = String(r)
    }
    out.push({
      id, name, kind: KINDS.includes(p.kind) ? p.kind : 'member', place: PLACES.includes(p.place) ? p.place : null, days,
      ...(str(p.uid) ? { uid: str(p.uid) } : {}),
    })
  }
  return out
}

let idSeq = 0
export const newId = (now = Date.now()) => `cp${now.toString(36)}${(idSeq++).toString(36)}`

/** A new entry. */
export const newPerson = (name, kind = 'member', id = newId()) => ({ id, name: str(name), kind: KINDS.includes(kind) ? kind : 'member', place: null, days: {} })

/** The roster with `person` in it (added, or put in place of the one with its id). */
export function withPerson(roster, person) {
  const list = cleanRoster(roster)
  const [p] = cleanRoster([person])
  if (!p) return list
  const at = list.findIndex(x => x.id === p.id)
  if (at >= 0) list[at] = p; else list.push(p)
  return list
}

/**
 * The members' names (not the classes'): a routine named "<one of them> · …" is that member's
 * (lib/routine-tags.js collectionOf). Every other routine is the coach's own.
 */
export const memberNames = roster => cleanRoster(roster).filter(p => p.kind === 'member').map(p => p.name)

/** The roster member a name is (a guest typed or handed with that name), or null. */
export const memberNamed = (roster, name) => cleanRoster(roster).find(p => p.kind === 'member' && lower(p.name) === lower(name)) || null

export const withoutPerson = (roster, id) => cleanRoster(roster).filter(p => p.id !== id)

/** One day of one entry: a routine, or nothing (null) to clear it. */
export function setDay(roster, id, day, routineId) {
  return cleanRoster(roster).map(p => {
    if (p.id !== id) return p
    const days = { ...p.days }
    if (routineId == null || routineId === '') delete days[String(day)]
    else days[String(day)] = String(routineId)
    return { ...p, days }
  })
}

/**
 * People the routine names suggest ("Sam · …" on two routines or more) and not on the roster yet.
 * Only ever offered, each name its own tick: nothing is someone else's until the coach adds them.
 * `ownName` (the account's name) is only left out of the offer when it matches; it sorts nothing.
 */
export function suggestedPeople(routines, roster, { ownName = '' } = {}) {
  const have = new Set(cleanRoster(roster).map(p => lower(p.name)))
  return [...personPrefixes(routines, { ownName })].filter(([n, c]) => c >= 2 && !have.has(lower(n)))
    .map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name))
}

/** The routines named for `name` ("Sam · …"), in the routines' order. */
export function routinesOf(routines, name) {
  const n = lower(name)
  if (!n) return []
  return (Array.isArray(routines) ? routines : []).filter(r => r && lower(String(r.name || '').split(SEP)[0]) === n)
}

/**
 * The short title of a routine for a row: without the person's name in front and the place at the
 * end ("Sam · Glutes A · With Michael · Studio" is "Glutes A").
 */
export function shortTitle(name, person = '') {
  let segs = String(name || '').split(SEP).map(s => s.trim()).filter(Boolean)
  if (person && segs.length > 1 && lower(segs[0]) === lower(person)) segs = segs.slice(1)
  if (segs.length > 1 && PLACES.includes(lower(segs[segs.length - 1]))) segs = segs.slice(0, -1)
  return segs[0] || String(name || '')
}

/** The same routine for another place: "… · Studio" → "… · Home", when there is one. */
export function variantFor(routines, routineId, place) {
  const list = Array.isArray(routines) ? routines : []
  const rt = list.find(r => r && String(r.id) === String(routineId))
  if (!rt || !PLACES.includes(place)) return rt || null
  const segs = String(rt.name || '').split(SEP)
  if (segs.length < 2 || !PLACES.includes(lower(segs[segs.length - 1]))) return rt
  const want = lower([...segs.slice(0, -1), place].join(SEP))
  return list.find(r => r && lower(r.name) === want) || rt
}

/**
 * Who trains on `day` (0..6): [{ person, routine, place }], entries of `kind` only, in the roster's
 * order. The place is the entry's own, else the one in the routine's name; the routine is the
 * version for that place when there is one.
 */
export function entriesOn(roster, routines, day, kind = 'member') {
  const out = []
  for (const p of cleanRoster(roster)) {
    if (p.kind !== kind) continue
    const id = p.days[String(day)]
    if (!id) continue
    const routine = p.place ? variantFor(routines, id, p.place) : (Array.isArray(routines) ? routines : []).find(r => r && String(r.id) === id)
    if (!routine) continue
    out.push({ person: p, routine, place: p.place || namePlace(routine.name) })
  }
  return out
}

/** The week from `startIso` (the first day as the profile has it): [{ iso, day, entries }]. */
export function weekRows(roster, routines, startIso) {
  const d0 = new Date(startIso + 'T12:00:00')
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(d0)
    d.setDate(d0.getDate() + i)
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return { iso, day: d.getDay(), entries: entriesOn(roster, routines, d.getDay()) }
  })
}

/** The first day of the week holding `iso`, `ws` the getDay() the week starts on. */
export function weekStartIso(iso, ws = 1) {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() - ((d.getDay() - ws + 7) % 7))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ---- Coach mode or Training mode ---------------------------------------------------------------

export const MODE_KEY = 'mjh_app_mode_v1'
export const MODES = ['coach', 'training']

/** Whether this account coaches: an admin, or a trainer on a server with trainers on (docs/TRAINERS.md). */
export const canCoach = (user, config) => !!(user && (user.admin === true || (config?.trainers?.on && config.trainers.roles?.trainer)))

/** The mode kept on this device; a coach starts in Coach mode. */
export function readMode(store = globalThis.localStorage) {
  try { const v = store?.getItem(MODE_KEY); return MODES.includes(v) ? v : 'coach' } catch { return 'coach' }
}
export function writeMode(mode, store = globalThis.localStorage) {
  try { if (MODES.includes(mode)) store?.setItem(MODE_KEY, mode) } catch { /* kept for this visit */ }
}
/** The mode shown: someone who does not coach is always in Training mode, whatever was kept. */
export const shownMode = (kept, coach) => (coach && kept === 'coach' ? 'coach' : 'training')
