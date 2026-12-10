// A new account's welcome (MJH Training fork, lib/welcome.js): after signing up with a trainer's
// link, the plan from the trainer goes into the Plan tab once, and the trainer page opens with the
// trainer's code filled in, where the new member picks what to share (the trainer then confirms).
import { useEffect } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { nav } from '../lib/nav.js'
import { welcomeGet, welcomeDone } from '../lib/api.js'
import { importWelcome, trainerPath } from '../lib/welcome.js'
import { Button } from './ui.jsx'

// Signing up pulls (or pushes) the account's data right after the account exists; a plan merged
// before that pull would be overwritten by it. So the sign-up holds the welcome until it is done.
let held = false
const finished = new Set()

export function holdWelcome() { held = true }

/** The account exists: the join link is left behind before the app shows it signed in. */
export function leaveJoin() {
  if (String(globalThis.location?.hash || '').startsWith('#/join')) nav('/home', { replace: true })
}
/** The sign-up is through: let go of the hold and start the welcome. */
export function afterSignUp() {
  held = false
  leaveJoin()
  return startWelcome()
}
/** A sign-up that failed: only the hold goes. */
export function releaseWelcome() { held = false }

export async function startWelcome() {
  const st = useStore.getState()
  const uid = st.user?.id
  // Not while a sign-in still decides what this device's copy is (the adoption question): a push
  // waits for that, and the plan must be in the account before the server lets go of it.
  if (!uid || !st.user?.welcome || held || st.sync?.held || finished.has(uid)) return null
  let r
  try {
    r = await importWelcome(uid, {
      getWelcome: welcomeGet,
      markDone: welcomeDone,
      getState: () => useStore.getState().S,
      update: fn => useStore.getState().update(fn),
      pushState: () => useStore.getState().pushState(),
      saved: () => { const y = useStore.getState().sync; return !y || (!y.held && !y.lastError) },
    })
  } catch { return null }   // offline or the like: the next start tries again
  finished.add(uid)
  if (!r) return null
  if (r.added > 0) useUI.getState().toast(r.from ? t('Your plan from {0} is in your Plan tab', r.from) : t('Your plan is in your Plan tab'))
  if (r.trainerCode) {
    // The trainer page is only there once the server's answer for this session is in.
    await useStore.getState().refreshConfig?.()
    nav(trainerPath(r.trainerCode))
  }
  return r
}

/** Starts the welcome for an account that has one, once the app is set up (boot, a reload). */
export function useWelcome(ready) {
  const uid = useStore(s => s.user?.id)
  const waiting = useStore(s => !!s.user?.welcome)
  const syncHeld = useStore(s => !!s.sync?.held)
  useEffect(() => { if (ready && uid && waiting && !syncHeld) startWelcome() }, [ready, uid, waiting, syncHeld])
}

/** The join link opened by someone already signed in: nothing to do, and nothing breaks. */
export function JoinSignedIn() {
  return <div className="narrow" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '60vh', textAlign: 'center' }}>
    <h2 style={{ marginBottom: 8 }}>{t('You already have an account')}</h2>
    <div className="muted" style={{ marginBottom: 22 }}>{t('This link is for making a new account. You are signed in already, so you are all set.')}</div>
    <Button variant="primary" icon="house" onClick={() => nav('/home', { replace: true })}>{t('Go to Home')}</Button>
  </div>
}

export function _resetWelcomeForTests() { held = false; finished.clear() }
