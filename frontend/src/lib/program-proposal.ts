// Sorting a long plan, proposed (MJH Training fork, owner 2026-12-18). Hundreds of routines named
// the way a coach names them ("Coach · Studio · Day 2 · Bench", "Sam · Glutes A · Hip focus · Home",
// "Hip opener · FRC prep (short)", "Vitruvian · Lower · 20 min · 1") are read for what they already
// say, and a list of proposals comes back:
//
//   programs  routines that are the steps of one plan in several versions: "Day 1 … Day 6" each in
//             Plain, Studio, Vitruvian and Circuit is one program of six steps with four versions;
//             a client's "Glutes A / B" or "Phase 2 · A / B" each in Studio, Home and Gym likewise
//   folders   routines that belong together on a shelf: the "· FRC prep (short)" ones, the
//             Vitruvian library, the small groups, and the routines of each of your own programs
//   people    a client's routines tagged for them (a member added to the roster when needed)
//
// Nothing happens until Apply (applyProposal, one store update) and Undo puts it back exactly
// (undoProposal). No routine is renamed: the short names are only what the rows show. A second
// run over an applied plan proposes nothing.
import { segmentsOf, ownPeople, shortName } from './routine-meta.ts'
import { personLike } from './routine-tags.js'
import { saveProgram, stepPrograms, stopProgram, runningProgram } from './step-programs.ts'
import type { PState, StepProgram } from './step-programs.ts'
import { newPerson, cleanRoster } from './coach-roster.js'
import { uid } from './format.js'

export interface PRoutine { id: string; name?: unknown; folder?: unknown; people?: unknown; [key: string]: unknown }
interface Roster { id: string; name: string; kind?: string }
export interface ProposedVersion { routineId: string; label: string; name: string }
export interface ProposedStep { key: string; name: string; versions: ProposedVersion[] }
export interface ProposedProgram {
  key: string
  name: string
  /** The person it is for (a client), by name; null for your own. */
  person: string | null
  personId: string | null
  steps: ProposedStep[]
  labels: string[]
  trainDays: number[]
  routineIds: string[]
}
export interface ProposedFolder { key: string; folder: string; items: { routineId: string; name: string; short: string }[] }
export interface ProposedPeople { key: string; person: string; personId: string | null; routineIds: string[] }
export interface Proposal { programs: ProposedProgram[]; folders: ProposedFolder[]; people: ProposedPeople[] }

const lower = (s: unknown) => String(s ?? '').trim().toLowerCase()
const firstName = (n: unknown) => String(n ?? '').trim().split(/\s+/)[0] || ''
const SHELF = 'vitruvian · '
const VERSION_WORDS = new Set(['studio', 'vitruvian', 'circuit', 'home', 'gym', 'plain'])
const PLACE_WORDS = new Set(['studio', 'home', 'gym'])
const DAY_TOKEN = /^(day|session|workout)\s*(\d+)$/i
const LETTER_TOKEN = /^[A-H]$/
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The shelf a routine goes on by its name alone, or null. */
export function shelfOf(name: unknown): string | null {
  const n = String(name ?? '')
  if (lower(n).startsWith(SHELF)) return 'Vitruvian'
  if (/^small group\b/i.test(n)) return 'Small group'
  const segs = segmentsOf(n)
  const last = segs[segs.length - 1]
  if (segs.length > 1 && last && /^FRC\b/i.test(last)) return last
  return null
}

export interface Parsed { person: string | null; group: string; token: string; title: string; version: string }

/**
 * A routine name read as a step of a program: who (`person`, by name, or null), the program's own
 * words (`group`, "Glutes", "Phase 2", or ''), the step ("Day 1", "A"), what follows it, and the
 * version ("Studio", "Vitruvian", '' for the plain one). Null for a name that is not a step.
 * `isPerson(first)` says whether a first segment names someone (you, a member, a likely client).
 */
export function parseStep(name: unknown, isPerson: (s: string) => boolean): Parsed | null {
  if (shelfOf(name)) return null
  let segs = segmentsOf(name)
  if (segs.length < 2) return null
  let person: string | null = null
  if (isPerson(segs[0]!)) { person = segs[0]!; segs = segs.slice(1) }
  let version = ''
  const last = segs[segs.length - 1]
  if (segs.length > 1 && last && PLACE_WORDS.has(lower(last))) { version = cap(lower(last)); segs = segs.slice(0, -1) }
  else if (segs.length > 1 && VERSION_WORDS.has(lower(segs[0]))) { version = lower(segs[0]) === 'plain' ? '' : cap(lower(segs[0])); segs = segs.slice(1) }
  const at = segs.findIndex(s => DAY_TOKEN.test(s) || LETTER_TOKEN.test(s))
  if (at >= 0) {
    const tok = segs[at]!
    const d = DAY_TOKEN.exec(tok)
    return { person, group: segs.slice(0, at).join(' · '), token: d ? `Day ${Number(d[2])}` : tok, title: segs.slice(at + 1).join(' · '), version }
  }
  const m = /^(.+?)\s+([A-H])$/.exec(segs[0] ?? '')
  if (m && !/\d\s*min$/i.test(segs[0] ?? '')) return { person, group: m[1]!, token: m[2]!, title: segs.slice(1).join(' · '), version }
  return null
}

const tokenRank = (tok: string) => { const d = /(\d+)$/.exec(tok); return d ? Number(d[1]) : tok.charCodeAt(0) - 64 }

/**
 * The proposals for a plan. `ownName`: the account's name (its first name marks your own routines);
 * `roster`: S.coachPeople; `week`: S.week, for the days your own programs fall on.
 */
export function proposePrograms(S: PState & { coachPeople?: unknown; week?: unknown }, { ownName = '' }: { ownName?: string } = {}): Proposal {
  const routines = (Array.isArray(S.routines) ? S.routines : []).filter((r): r is PRoutine => !!r && typeof r.id === 'string')
  const roster: Roster[] = cleanRoster(S.coachPeople)
  const me = lower(firstName(ownName))
  const inProgram = new Set(stepPrograms(S).flatMap(p => p.steps.flatMap(s => s.versions.map(v => v.routineId))))
  // A first segment used by two routines or more that looks like a name may be a client.
  const counts = new Map<string, number>()
  for (const r of routines) {
    const segs = segmentsOf(r.name)
    if (segs.length > 1 && !shelfOf(r.name)) counts.set(lower(segs[0]), (counts.get(lower(segs[0])) || 0) + 1)
  }
  const member = (s: string) => roster.find(p => (p.kind ?? 'member') === 'member' && lower(p.name) === lower(s)) || null
  const isPerson = (s: string) => (!!me && lower(s) === me) || !!member(s) || (personLike(s) && (counts.get(lower(s)) || 0) >= 2 && !VERSION_WORDS.has(lower(s)))
  const isMe = (p: string | null) => !p || (!!me && lower(p) === me)

  // Programs.
  type Acc = { person: string | null; group: string; steps: Map<string, { token: string; title: string; versions: ProposedVersion[] }> }
  const groups = new Map<string, Acc>()
  for (const r of routines) {
    if (inProgram.has(r.id)) continue
    const p = parseStep(r.name, isPerson)
    if (!p) continue
    const key = `${isMe(p.person) ? '' : lower(p.person)}|${lower(p.group)}`
    let g = groups.get(key)
    if (!g) { g = { person: isMe(p.person) ? null : p.person, group: p.group, steps: new Map() }; groups.set(key, g) }
    let st = g.steps.get(lower(p.token))
    if (!st) { st = { token: p.token, title: '', versions: [] }; g.steps.set(lower(p.token), st) }
    if (st.versions.some(v => v.label === p.version)) continue
    st.versions.push({ routineId: r.id, label: p.version, name: String(r.name ?? '') })
    if (!st.title || p.version === '') st.title = p.title
  }
  const programs: ProposedProgram[] = []
  for (const [key, g] of groups) {
    if (g.steps.size < 2) continue
    const steps = [...g.steps.values()].sort((a, b) => tokenRank(a.token) - tokenRank(b.token))
    const labels: string[] = []
    for (const s of steps) for (const v of s.versions) if (!labels.includes(v.label)) labels.push(v.label)
    labels.sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0))
    const days = steps.every(s => /^Day /.test(s.token))
    const who = g.person ?? (ownName ? firstName(ownName) : '')
    const what = g.group || (days ? `${steps.length}-day` : '')
    const name = g.person ? [g.person, what].filter(Boolean).join(' · ') : [who, what].filter(Boolean).join(' ')
    const ids = steps.flatMap(s => s.versions.map(v => v.routineId))
    const week = (S.week && typeof S.week === 'object' ? S.week : {}) as Record<string, unknown>
    const trainDays = Object.entries(week).filter(([, v]) => [].concat(v as never).some((id: string) => ids.includes(id))).map(([d]) => Number(d)).filter(d => d >= 0 && d <= 6).sort()
    programs.push({
      key: 'program:' + key, name, person: g.person, personId: g.person ? member(g.person)?.id ?? null : null,
      steps: steps.map(s => ({
        key: s.token, name: [s.token, s.title].filter(Boolean).join(' · '),
        versions: [...s.versions].sort((a, b) => labels.indexOf(a.label) - labels.indexOf(b.label)),
      })),
      labels, trainDays, routineIds: ids,
    })
  }
  programs.sort((a, b) => (a.person ? 1 : 0) - (b.person ? 1 : 0) || a.name.localeCompare(b.name))

  // Folders: the shelves, then each of your own programs (a client's routines live under them).
  const folders = new Map<string, ProposedFolder>()
  const toFolder = (folder: string, r: PRoutine, short: string) => {
    if (lower(r.folder) === lower(folder) || String(r.folder ?? '').trim()) return
    let f = folders.get(lower(folder))
    if (!f) { f = { key: 'folder:' + lower(folder), folder, items: [] }; folders.set(lower(folder), f) }
    f.items.push({ routineId: r.id, name: String(r.name ?? ''), short })
  }
  for (const r of routines) {
    const shelf = shelfOf(r.name)
    if (shelf) toFolder(shelf, r, shortName(r.name, { folder: shelf }))
  }
  for (const p of programs) {
    if (p.person) continue
    for (const s of p.steps) for (const v of s.versions) {
      const r = routines.find(x => x.id === v.routineId)
      if (r) toFolder(p.name, r, [s.name, v.label].filter(Boolean).join(' · '))
    }
  }

  // People: a client's routines not tagged yet.
  const people = new Map<string, ProposedPeople>()
  for (const r of routines) {
    if (ownPeople(r).length || Array.isArray(r.people) || shelfOf(r.name)) continue
    const first = segmentsOf(r.name)[0]
    if (!first || segmentsOf(r.name).length < 2 || isMe(first) || !isPerson(first)) continue
    let x = people.get(lower(first))
    if (!x) { x = { key: 'people:' + lower(first), person: member(first)?.name ?? first, personId: member(first)?.id ?? null, routineIds: [] }; people.set(lower(first), x) }
    x.routineIds.push(r.id)
  }
  return { programs, folders: [...folders.values()].filter(f => f.items.length), people: [...people.values()] }
}

/** Every proposal's key: what the review list shows ticked to begin with. */
export const proposalKeys = (p: Proposal) => [...p.programs, ...p.folders, ...p.people].map(x => x.key)
export const isEmptyProposal = (p: Proposal) => !p.programs.length && !p.folders.length && !p.people.length

export interface ApplySnapshot {
  routines: { id: string; folder?: unknown; hadFolder: boolean; people?: unknown; hadPeople: boolean }[]
  programs: string[]
  roster: string[]
}

/**
 * Applies the ticked proposals (inside one store.update): folders and people tags on the routines,
 * the programs saved (not started), members added to the roster when a client is not on it yet.
 * Names are never touched. Returns what Undo needs.
 */
export function applyProposal(s: PState & { coachPeople?: unknown }, proposal: Proposal, keys: string[]): ApplySnapshot {
  const on = new Set(keys)
  const snap: ApplySnapshot = { routines: [], programs: [], roster: [] }
  const routines = Array.isArray(s.routines) ? s.routines : []
  const touched = new Map<string, ApplySnapshot['routines'][number]>()
  const touch = (r: PRoutine) => {
    if (!touched.has(r.id)) touched.set(r.id, { id: r.id, hadFolder: 'folder' in r, folder: r.folder, hadPeople: 'people' in r, people: r.people })
  }
  let roster: Roster[] = cleanRoster(s.coachPeople)
  const personId = (name: string, known: string | null) => {
    if (known && roster.some(p => p.id === known)) return known
    const have = roster.find(p => (p.kind ?? 'member') === 'member' && lower(p.name) === lower(name))
    if (have) return have.id
    const p = newPerson(name, 'member')
    roster = [...roster, p]
    snap.roster.push(p.id)
    return p.id
  }
  const tag = (rid: string, pid: string) => {
    const at = routines.findIndex(r => r.id === rid)
    const r = routines[at]
    if (!r) return
    touch(r as PRoutine)
    const cur = ownPeople(r)
    if (!cur.includes(pid)) routines[at] = { ...r, people: [...cur, pid] }
  }
  for (const f of proposal.folders) {
    if (!on.has(f.key)) continue
    for (const it of f.items) {
      const at = routines.findIndex(r => r.id === it.routineId)
      const r = routines[at]
      if (!r) continue
      touch(r as PRoutine)
      routines[at] = { ...r, folder: f.folder }
    }
  }
  for (const p of proposal.people) {
    if (!on.has(p.key)) continue
    const pid = personId(p.person, p.personId)
    for (const rid of p.routineIds) tag(rid, pid)
  }
  for (const p of proposal.programs) {
    if (!on.has(p.key)) continue
    const pid = p.person ? personId(p.person, p.personId) : null
    const id = uid()
    const saved = saveProgram(s, {
      id, name: p.name, at: Date.now(), version: '',
      steps: p.steps.map(st => ({ id: uid(), name: st.name, versions: st.versions.map(v => ({ routineId: v.routineId, label: v.label })) })),
      ...(p.trainDays.length ? { trainDays: p.trainDays } : {}),
      ...(pid ? { people: [pid] } : {}),
    })
    if (saved) snap.programs.push(saved.id)
    if (pid) for (const rid of p.routineIds) tag(rid, pid)
  }
  // Added at the end of the roster as it is (cleanRoster's copy only decides the ids).
  if (snap.roster.length) s.coachPeople = [...(Array.isArray(s.coachPeople) ? s.coachPeople : []), ...roster.filter(p => snap.roster.includes(p.id))]
  snap.routines = [...touched.values()]
  return snap
}

/** Puts back what applyProposal changed (inside one store.update): fields, programs, roster. */
export function undoProposal(s: PState & { coachPeople?: unknown }, snap: ApplySnapshot) {
  const routines = Array.isArray(s.routines) ? s.routines : []
  for (const was of snap.routines) {
    const at = routines.findIndex(r => r.id === was.id)
    const r = routines[at]
    if (!r) continue
    const next: Record<string, unknown> = { ...r }
    if (was.hadFolder) next.folder = was.folder; else delete next.folder
    if (was.hadPeople) next.people = was.people; else delete next.people
    routines[at] = next as typeof r
  }
  if (snap.programs.length) {
    const run = runningProgram(s)
    if (run && snap.programs.includes(run.program.id)) stopProgram(s)
    const all = { ...((s.programmes && typeof s.programmes === 'object') ? s.programmes as Record<string, StepProgram> : {}) }
    for (const id of snap.programs) delete all[id]
    s.programmes = all
  }
  // Only the members Apply added leave; every other entry stays exactly as it is.
  if (snap.roster.length && Array.isArray(s.coachPeople)) s.coachPeople = s.coachPeople.filter((p: unknown) => !(p && typeof p === 'object' && snap.roster.includes(String((p as { id?: unknown }).id))))
}
