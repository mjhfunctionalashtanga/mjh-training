// Coach mode or Training mode (MJH Training fork, lib/coach-roster.js): the mode shown on this
// device. Someone who does not coach (not an admin, not a trainer) is always in Training mode.
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { canCoach, readMode, writeMode, shownMode } from '../lib/coach-roster.js'

/** [mode shown, set it, this account coaches]. */
export function useAppMode() {
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const coach = canCoach(user, config)
  const [kept, setKept] = useState(readMode)
  const set = m => { writeMode(m); setKept(m) }
  return [shownMode(kept, coach), set, coach]
}
