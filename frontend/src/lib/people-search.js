// Finding someone you coach by name (MJH Training fork, owner 2026-12-18: "I want to be able to
// find Sam Rivera by typing his name into a field right there"). One matcher for every people
// search in the app: Coach mode's Home and Members sheet, and the trainer dashboard's member list,
// so the same letters find the same people everywhere.
//
// A name matches when every word typed is the start of one of the name's words, in any order:
// "sam", "riv", "rivera sam", "Sam Rivera" all find "Sam Rivera". Case and accents do not count
// ("jose" finds "José"), nor do hyphens and apostrophes between words ("o'neil", "oneil"). Two letters
// or more also match inside a word ("vera" finds "Rivera", as the trainer dashboard always did),
// ranked after the names they start. Pure.

/** A name as it is compared: lower case, no accents, punctuation turned to spaces. */
export const foldName = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase()
  .replace(/['’`]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()

const wordsOf = s => foldName(s).split(' ').filter(Boolean)

/**
 * How well `name` answers `query`: 0 for no match, higher for a better one (the whole name from its
 * start, then every word a word start, then a match inside a word). An empty query matches all (1).
 */
export function nameScore(name, query) {
  const q = wordsOf(query)
  if (!q.length) return 1
  const words = wordsOf(name)
  if (!words.length) return 0
  const joined = words.join(' ')
  let inside = false
  for (const w of q) {
    if (words.some(x => x.startsWith(w))) continue
    if (w.length >= 2 && (words.some(x => x.includes(w)) || joined.replace(/ /g, '').includes(w))) { inside = true; continue }
    return 0
  }
  if (joined.startsWith(q.join(' '))) return 4
  if (words[0].startsWith(q[0])) return 3
  return inside ? 1 : 2
}

export const matchesName = (name, query) => nameScore(name, query) > 0

/**
 * Everyone you coach whose name answers `query`, best first, then by name:
 *   roster    S.coachPeople (lib/coach-roster.js): members and classes, with or without an account
 *   accounts  the trainer dashboard's members (GET /api/trainer/members: [{ member: { id, name }, ... }])
 * A roster person linked to an account (`uid`) is listed once, as the roster person, with the
 * account's name searched too (they may be "Sam" on the roster and "Sam Rivera" in their app).
 * [{ kind: 'roster', id, name, person, account? } | { kind: 'account', id, name, account }], at most `limit`.
 */
export function searchPeople({ roster = [], accounts = [], query = '', limit = 50 } = {}) {
  const byUid = new Map()
  for (const a of accounts || []) if (a?.member?.id) byUid.set(String(a.member.id), a)
  const out = []
  const linked = new Set()
  for (const p of roster || []) {
    if (!p || !p.id || !p.name) continue
    const account = p.uid ? byUid.get(String(p.uid)) : null
    if (account) linked.add(String(p.uid))
    const score = Math.max(nameScore(p.name, query), account ? nameScore(account.member.name, query) : 0)
    if (score) out.push({ kind: 'roster', id: p.id, name: p.name, person: p, ...(account ? { account } : {}), score })
  }
  for (const [uid, a] of byUid) {
    if (linked.has(uid)) continue
    const score = nameScore(a.member.name, query)
    if (score) out.push({ kind: 'account', id: uid, name: a.member.name || '', account: a, score })
  }
  return out
    .sort((a, b) => b.score - a.score || foldName(a.name).localeCompare(foldName(b.name)))
    .slice(0, limit)
    .map(({ score: _s, ...r }) => r)
}
