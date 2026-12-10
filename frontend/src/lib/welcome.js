// A new account's welcome (MJH Training fork): the link a trainer sends a new client,
// <origin>/#/join?invite=CODE, signs them up with the code filled in; the server then keeps, for
// that account alone, the trainer code to connect with and (for a client link) their plan file
// (GET /api/welcome). This imports the plan once, the way a plan file is imported from the Plan
// menu (lib/plan-share.js: routines added with fresh ids, the week applied when the file has one),
// saves it, and only then tells the server it is done, which deletes the plan there.
import { parsePlan, mergePlan } from './plan-share.js'

/**
 * The invite code in a link, or ''. Read from `#/join?invite=…` (or a plain `?invite=`), and
 * forgiving about what a text message adds around it: a full stop after the link, spaces, case.
 */
export function inviteFromHref(href) {
  const s = String(href || '')
  const m = /[?&]invite=([^&#]*)/i.exec(s)
  if (!m) return ''
  let v = m[1]
  try { v = decodeURIComponent(v) } catch { /* keep it raw */ }
  return v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)
}

/** The invite code when the address is the join link (`#/join?invite=…`), else ''. */
export const joinInvite = hash => (/^#\/join(?:[?/.]|$)/.test(String(hash || '')) ? inviteFromHref(hash) : '')

const DONE_KEY = uid => 'gym_welcome_in_' + uid
const storage = () => { try { return globalThis.localStorage || null } catch { return null } }

const inFlight = new Map()

/**
 * Fetch, import and finish the welcome of account `uid`, once (concurrent callers share one run).
 * Resolves to null when there was nothing, else { kind, from, trainerCode, added } where `added`
 * is the number of routines imported now (0 for a studio code, or a plan already in).
 *  deps: getWelcome() → { welcome }, markDone(), getState() → S, update(fn), pushState(),
 *        saved() → whether the last push reached the account (optional, default yes)
 * Nothing is marked done if the read fails or the plan did not reach the account yet; a plan
 * that was merged but not yet marked done is not merged a second time on the next run (it is
 * remembered on this device), only saved and marked done.
 */
export function importWelcome(uid, deps) {
  if (!uid) return Promise.resolve(null)
  if (inFlight.has(uid)) return inFlight.get(uid)
  const run = (async () => {
    const { welcome } = (await deps.getWelcome()) || {}
    if (!welcome) return null
    const kind = welcome.kind === 'studio' ? 'studio' : 'client'
    let added = 0
    const store = storage()
    const already = !!store?.getItem(DONE_KEY(uid))
    let save = already
    if (welcome.plan && !already) {
      let bundle = null
      // A file the app cannot read is left out rather than retried for ever: the trainer can
      // still send it the ordinary way.
      try { bundle = parsePlan(welcome.plan, deps.getState().unit || 'kg') } catch { bundle = null }
      if (bundle && bundle.routineCount > 0) {
        deps.update(s => mergePlan(s, bundle, { schedule: bundle.scheduledDays > 0 }))
        try { store?.setItem(DONE_KEY(uid), '1') } catch { /* private mode: the server's done is the guard */ }
        added = bundle.routineCount
        save = true
      }
    }
    if (save) {
      // Saved to the account before the server forgets the file.
      await deps.pushState()
      if (deps.saved && !deps.saved()) throw Object.assign(new Error('not saved yet'), { code: 'not-saved' })
    }
    await deps.markDone()
    try { store?.removeItem(DONE_KEY(uid)) } catch { /* fine */ }
    return { kind, from: welcome.from || '', trainerCode: welcome.trainerCode || '', added }
  })()
  inFlight.set(uid, run)
  const clear = () => { inFlight.delete(uid) }
  run.then(clear, clear)
  return run
}

/** The trainer page with the code filled in (MyTrainer opens the consent sheet from it). */
export const trainerPath = code => '/settings/trainer?code=' + encodeURIComponent(code)
