// Finding a routine (MJH Training fork, owner 2026-12-17): one search box and chip rows instead
// of a long list. Time 20 · 30 · 45 · 60, Focus Upper · Lower · Push · Pull · Legs · Full body, Where
// Studio · Home · Gym · Vitruvian only, Collection Members · Classes · Functional Ashtanga · Your own,
// Format Straight sets · Supersets · Circuit · Intervals (2026-12-19, lib/routine-format.ts).
// The results come in groups with a header each (a person, Your own, Vitruvian workouts, Classes,
// Functional Ashtanga); people picked for a session float to the top. Pure: the screen hands in the
// routines and the exercise lookup (lib/routine-tags.js).
import { routineTags, collectionOf, TIME_BUCKETS, COLLECTIONS } from './routine-tags.js'
import { formatsOf, FORMATS } from './routine-format.ts'

export const FOCUS_CHIPS = ['upper', 'lower', 'push', 'pull', 'legs', 'full']
export const WHERE_CHIPS = ['studio', 'home', 'gym', 'vitruvian']
export const ALL = 'all'
export const NO_PICK = Object.freeze({ time: ALL, focus: ALL, where: ALL, collection: ALL, format: ALL })
/** How a routine runs (lib/routine-format.ts): Straight sets · Supersets · Circuit · Intervals. */
export const FORMAT_CHIPS = [...FORMATS]
const formatsIn = it => (Array.isArray(it.formats) ? it.formats : [])

/**
 * Each routine with its tags, collection and search text. `ctx`: { coach, people (the members'
 * names on the roster: lib/coach-roster.js memberNames) }; `exName(id)` an exercise's name for the
 * search (optional).
 */
export function catalogue(routines, exInfo, ctx = {}, exName = null) {
  const list = (Array.isArray(routines) ? routines : []).filter(r => r && r.id != null)
  return list.map(rt => {
    const tags = routineTags(rt, exInfo)
    const col = collectionOf(rt, ctx)
    const names = exName ? (rt.ex || []).map(e => (e?.id != null ? exName(String(e.id)) : '')).join(' ') : ''
    return { id: String(rt.id), name: String(rt.name || ''), rt, tags, formats: formatsOf(rt), ...col, text: `${rt.name || ''} ${names}`.toLowerCase() }
  })
}

const passes = (it, pick, skip) =>
  (skip === 'time' || pick.time === ALL || String(it.tags.bucket) === String(pick.time))
  && (skip === 'focus' || pick.focus === ALL || it.tags.focus.includes(pick.focus))
  && (skip === 'where' || pick.where === ALL || it.tags.where.includes(pick.where))
  && (skip === 'collection' || pick.collection === ALL || it.collection === pick.collection)
  && (skip === 'format' || (pick.format ?? ALL) === ALL || formatsIn(it).includes(pick.format))

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * The words of a search, each the start of a word in the name or an exercise's name ("glutes a"
 * finds Glutes A, not Glutes B); a number matches a whole number ("2" is not "20").
 */
export function searchItems(items, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...items]
  const tests = words.map(w => (/^\d+$/.test(w)
    ? (it => new RegExp(`(^|\\D)0*${Number(w)}(\\D|$)`).test(it.name))
    : (re => it => re.test(it.text))(new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}`, 'u'))))
  return items.filter(it => tests.every(f => f(it)))
}

/** What the search and the chips leave. */
export function filterItems(items, query, pick = NO_PICK) {
  return searchItems(items, query).filter(it => passes(it, pick))
}

/** Whether a search or any chip narrows the list. */
export const narrowed = (query, pick = NO_PICK) => !!String(query || '').trim() || Object.values(pick).some(v => v !== ALL)

/**
 * The chip rows with counts. Each row's counts follow the search and the other rows' picks, so
 * "Lower" with "30" picked says how many 30-minute lower routines there are. A row with fewer than
 * two values in the list is left out; Collection only for a coach (`collections`).
 */
export function chipRows(items, query, pick = NO_PICK, { collections = true } = {}) {
  const found = searchItems(items, query)
  const row = (key, values, has) => {
    const base = found.filter(it => passes(it, pick, key))
    const present = values.filter(v => items.some(it => has(it, v)))
    if (present.length < 2) return []
    return [{ key: ALL, count: base.length }, ...present.map(v => ({ key: String(v), count: base.filter(it => has(it, v)).length }))]
  }
  return {
    time: row('time', TIME_BUCKETS, (it, v) => it.tags.bucket === v),
    focus: row('focus', FOCUS_CHIPS, (it, v) => it.tags.focus.includes(v)),
    where: row('where', WHERE_CHIPS, (it, v) => it.tags.where.includes(v)),
    collection: collections ? row('collection', COLLECTIONS, (it, v) => it.collection === v) : [],
    format: row('format', FORMAT_CHIPS, (it, v) => formatsIn(it).includes(v)),
  }
}

const GROUP_ORDER = ['own', 'vitruvian', 'classes', 'fa', 'app']

/**
 * The items in groups: { key, person, items }. The people in `first` (picked for a session) in that
 * order, the other people by name, then Your own, Vitruvian workouts, Classes, Functional Ashtanga.
 */
export function groupItems(items, { first = [] } = {}) {
  const groups = new Map()
  for (const it of items) {
    const key = it.person ? `person:${it.person}` : it.group
    if (!groups.has(key)) groups.set(key, { key, person: it.person || null, items: [] })
    groups.get(key).items.push(it)
  }
  const lower = s => String(s || '').toLowerCase()
  const rank = g => {
    if (!g.person) return [2, GROUP_ORDER.indexOf(g.key), '']
    const i = first.findIndex(n => lower(n) === lower(g.person))
    return i >= 0 ? [0, i, ''] : [1, 0, lower(g.person)]
  }
  return [...groups.values()].sort((a, b) => {
    const x = rank(a), y = rank(b)
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2])
  })
}

/** Training mode: no members and no classes (your own, the Vitruvian workouts, Functional Ashtanga). */
export const ownOnly = items => items.filter(it => it.collection !== 'members' && it.collection !== 'classes')
