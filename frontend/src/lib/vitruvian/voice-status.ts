// What the trainer's voice start and stop says it is doing (MJH Training fork; docs/dev/vitruvian.md
// "Voice"). Pure: the screen keeps the keeper's state (lib/speech-input.ts keepListening) and asks this
// for the one line to show, so the line never says "listening" when it is not and never stays silent
// about why it is not (builds 13/14: "Not listening right now" with a refused permission behind it).

/** The keeper's state, as the screen tracks it from keepListening's callbacks. */
export type VoicePhase =
  | 'starting'     // a start is being tried (the first one may be showing iOS's permission questions)
  | 'listening'    // the recogniser said it listens
  | 'retrying'     // it ended or failed without being fatal; it tries again (`reason` says why it ended)
  | 'mic'          // the mic button ("Say a weight or an exercise") has the recogniser for now
  | 'blocked'      // speech recognition or the microphone is refused: only Settings can change it
  | 'unavailable'  // no recogniser can listen on this phone right now

export interface VoiceStatusIn {
  phase: VoicePhase
  /** The machine is connected: "start set" can start a set. */
  connected: boolean
  /** 'native' (the iPhone plugin) or 'web' (the browser's recogniser). */
  kind: 'native' | 'web'
  /** iPhone: whether the audio stays on the phone (from the start); null while not known. */
  onDevice: boolean | null
  /** The last failure's raw code ('mic-denied', 'no-input', 'session', 'task 1101', …), '' for none. */
  code: string
  /** Why the last listen ended ('interrupted', 'backgrounded', 'hidden', 'stopped', 'done', 'failed', 'ended'), '' unknown. */
  reason?: string
}

export interface VoiceStatus {
  /** The line, as its English source string (the screen translates it). */
  text: string
  /** The green dot: listening for real. */
  on: boolean
  /** Show an "Open Settings" button (iPhone, permission refused). */
  settings: boolean
  /** A second line saying where the audio goes, as its English source string, or null. */
  away: string | null
  /** The raw code to show small while it is not listening (never empty then); null otherwise. */
  code: string | null
}

// No bare "Not listening right now" (build 15 showed it, connected, with nothing beside it): every way
// of not listening has its own line, and the code or the end's reason shows beside it.
export const VOICE_TEXT = Object.freeze({
  starting: 'Starting to listen…',
  listening: 'Listening for “start set” and “stop”',
  listeningConnect: 'Listening. Connect the machine to start a set by voice.',
  failed: 'Voice could not start listening. Trying again…',
  interrupted: 'Another sound took the microphone. Listening again…',
  background: 'Paused while the app was in the background. Listening again…',
  ended: 'The speech recogniser stopped. Listening again…',
  mic: 'Paused while the mic button listens.',
  blocked: 'Voice needs the microphone and speech recognition. Allow them in Settings, then try again.',
  unavailable: 'Voice start and stop is not available here.',
  awayApple: 'Your iPhone sends this to Apple’s speech service.',
  awayBrowser: 'Your browser sends this to its speech service.',
})

/** The line for a listen that ended and is being tried again, by why it ended. */
function retryText(reason: string, code: string): string {
  if (reason === 'interrupted') return VOICE_TEXT.interrupted
  if (reason === 'backgrounded' || reason === 'hidden') return VOICE_TEXT.background
  if (reason === 'failed' || (code && !reason)) return VOICE_TEXT.failed
  return VOICE_TEXT.ended
}

export function voiceCommandStatus(s: VoiceStatusIn): VoiceStatus {
  const code = s.code ? s.code : null
  const reason = s.reason || ''
  if (s.phase === 'blocked') return { text: VOICE_TEXT.blocked, on: false, settings: s.kind === 'native', away: null, code }
  if (s.phase === 'unavailable') return { text: VOICE_TEXT.unavailable, on: false, settings: false, away: null, code }
  if (s.phase === 'starting') return { text: VOICE_TEXT.starting, on: false, settings: false, away: null, code: null }
  if (s.phase === 'mic') return { text: VOICE_TEXT.mic, on: false, settings: false, away: null, code: null }
  // Never bare: the plugin's code, else why it ended, else "ended".
  if (s.phase === 'retrying') return { text: retryText(reason, s.code), on: false, settings: false, away: null, code: code ?? (reason || 'ended') }
  // Listening. Off the phone, said for as long as it listens (not a one-time note: the mic button's
  // note may have been seen long before this started listening on and on).
  const away = s.kind === 'web' ? VOICE_TEXT.awayBrowser : s.onDevice === false ? VOICE_TEXT.awayApple : null
  return { text: s.connected ? VOICE_TEXT.listening : VOICE_TEXT.listeningConnect, on: true, settings: false, away, code: null }
}
