// The studio door codes Check in shows (MJH Training fork, GET /api/sharing/doors). A keypad code
// is a key to a building, so it is never written into the profile (gym_state_v1), a backup or an
// export: it lives in this module for the session only, keyed by the account it was fetched for,
// and the server decides on every fetch whether that account may still see it.
import { api } from './api.js'

let cache = { uid: null, doors: [] }

/** What we last fetched for `uid` this session, or [] (another account's never counts). */
export const cachedDoors = uid => (uid && cache.uid === uid ? cache.doors : [])

/** Only the shape the card draws: a gym, a digits-only code, one line of instruction. */
export function cleanDoors(list) {
  if (!Array.isArray(list)) return []
  return list.filter(d => d && typeof d.code === 'string' && /^\d{1,12}$/.test(d.code) && d.gym && typeof d.gym.id === 'string')
    .map(d => ({ gymId: d.gym.id, gymName: String(d.gym.name || ''), code: d.code, note: typeof d.note === 'string' ? d.note : '' }))
}

/** Fetches afresh for `uid`. Any refusal (signed out, the feature off, an old server) empties it. */
export async function loadDoors(uid, fetcher = () => api('/api/sharing/doors')) {
  if (!uid) { forgetDoors(); return [] }
  try {
    const doors = cleanDoors((await fetcher())?.doors)
    cache = { uid, doors }
    return doors
  } catch (e) {
    // Offline keeps what this account already had this session; anything the server said clears it.
    if (e && e.status == null && cache.uid === uid) return cache.doors
    forgetDoors()
    return []
  }
}

export function forgetDoors() { cache = { uid: null, doors: [] } }

/** "0000" read as a keypad wants it: groups of up to four, so a long code is easy to follow. */
export const spacedCode = code => String(code || '').replace(/(\d{4})(?=\d)/g, '$1 ')
