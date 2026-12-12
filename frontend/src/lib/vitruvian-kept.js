// The Vitruvian link kept between screens (MJH Training fork; docs/dev/vitruvian.md "Staying
// connected"). Owner, 2026-12-12: leaving the trainer kept disconnecting the machine; he wants it to
// stay connected until he taps Disconnect, so he can look around the app and come back. And people
// share one machine by taking turns from their own phones, so Disconnect lets go of it for real.
//
// This file holds the link and its session as opaque objects (it imports nothing from
// lib/vitruvian, so Home and App can show and end it without loading the machine code). The machine
// hook (components/VitruvianMachine.jsx) fills it, adopts it on the next mount, and empties it on
// Disconnect, a dropped link, the gate lost, or the page let go (session.ts bindKeptLifecycle:
// 10 minutes hidden, or the app closed). Signing out lets go too (App.jsx).
import { useEffect, useState } from 'react'

const kept = { link: null, session: null, device: '', handler: null, unbindLife: null, onHidden: null }
const fns = new Set()
const tell = () => { for (const f of [...fns]) { try { f() } catch { /* a listener never gets in the way */ } } }

/** The kept link's slots, for the machine hook only. */
export const keptSlots = kept

/** Something changed (connected, gone): the indicators draw again. */
export const keptChanged = tell

/** The kept machine, connected: { device }; null otherwise. */
export function keptVitruvian() {
  return kept.session && kept.link?.connected ? { device: kept.device } : null
}

/** Forgets the link (it is gone, or about to be): nothing is sent. */
export function forgetVitruvian() {
  try { kept.unbindLife?.() } catch { /* already unbound */ }
  kept.session = null
  kept.device = ''
  kept.unbindLife = null
  tell()
}

/** Lets go of the machine (sign-out, Disconnect from outside the trainer): the release, then the disconnect. */
export async function letGoVitruvian(reason = 'user') {
  const s = kept.session
  const l = kept.link
  forgetVitruvian()
  try { if (s) await s.shutdown(reason); else await l?.disconnect?.() } catch { /* already gone */ }
}

/** The kept machine for a screen outside the trainer (Home's "Connected" line). */
export function useKeptVitruvian() {
  const [, bump] = useState(0)
  useEffect(() => { const f = () => bump(n => n + 1); fns.add(f); return () => { fns.delete(f) } }, [])
  return keptVitruvian()
}
