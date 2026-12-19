// A routine handed to the Vitruvian trainer from a preview (MJH Training fork, owner 2026-12-17:
// "pull it up" from the week, then start). Kept in memory for the next time the trainer opens, and
// taken once. It only names what to load: { routineId, person?: { name, uid? }, withMe? } (person:
// Group with them picked. withMe: you are picked too, so the two of you take turns, "Join Sam (take
// turns)"; without it only they are on the machine and you coach, "Coach Sam on the Vitruvian",
// owner 2026-12-18). The trainer loads it the way a tap in its own lists does; it never connects to the
// machine and never starts a set.
let pending = null

// A Strength check (owner, 2026-12-18; lib/strength-check.ts): { strengthCheck: true, person?: { id,
// name } } opens the check's setup on the trainer (a roster person: their sets are kept for them).
export function handToTrainer(h) {
  if (h && h.strengthCheck === true) {
    pending = { strengthCheck: true, ...(h.person?.id && h.person?.name ? { person: { id: String(h.person.id), name: String(h.person.name) } } : {}), at: Date.now() }
    return
  }
  pending = h && h.routineId != null ? { routineId: String(h.routineId), ...(h.person?.name ? { person: { name: String(h.person.name), ...(h.person.uid ? { uid: String(h.person.uid) } : {}) }, ...(h.withMe ? { withMe: true } : {}) } : {}), at: Date.now() } : null
}

/** What was handed, once; null when nothing was or it is older than ten minutes. */
export function takeHandoff(now = Date.now()) {
  const h = pending
  pending = null
  return h && now - h.at < 10 * 60000 ? h : null
}
