// Sign in with The Yoga Club (theyoga.club, WordPress). The server does the protocol (api/tyc/,
// docs/dev/tyc-signin.md); in a browser this only leaves for /api/tyc/start and reads what the
// callback put in the address bar on the way back. Plus the member's side of /api/tyc: the link,
// the consent screen's Connect, Disconnect, and the studio's message thread.
// Nothing here runs unless /api/config carries `tyc` (TYC_SIGNIN=on on the server).
import { t } from './i18n-core.js'
import { appBase } from './app-base.js'
import { api } from './api.js'

export interface TycConfig { label?: string, messages?: boolean }
type Scopes = Record<string, string>
export interface Consent { kind: string, v: number, hash: string, text: string }
export interface TycConnectPreview {
  trainer: { id: string, name: string }
  gym: { id: string, name: string, contact: string, leads: string[] } | null
  leadMode: 'row' | 'mirror' | 'none'
  defaults: Scopes
  leadDefaults: Scopes | null
  consent: Consent
}
export interface TycStatus {
  linked: boolean
  label: string
  pass?: boolean
  checkedAt?: number | null
  reconnect?: boolean
  messages?: boolean
  /** The server sends finished workouts to the practice calendar (TYC_PRACTICE); the member's
   *  own switch is `tycPractice` in their profile, off unless they turn it on. */
  practice?: boolean
  revokeUrl?: string
  connection?: { id: string, status: string, paused: string | null, trainer: { id: string, name: string } } | null
  connect?: TycConnectPreview | null
}
export interface TycMessage { id: string, direction: 'in' | 'out', body: string, at: number | null, author?: string }

// The same limit WordPress keeps (and the server checks again).
export const MAX_MESSAGE = 2000

export const tycOn = (config: { tyc?: TycConfig } | null | undefined): boolean => !!config?.tyc
export const tycLabel = (config: { tyc?: TycConfig } | null | undefined): string => String(config?.tyc?.label || 'The Yoga Club')
export const tycMessagesOn = (config: { tyc?: TycConfig } | null | undefined): boolean => !!config?.tyc?.messages

/** Leaves for theyoga.club's authorize screen. */
export function startTycSignIn(go: (url: string) => void = url => window.location.assign(url)): void {
  go(appBase() + 'api/tyc/start')
}

// What the last trip to theyoga.club came back with, read once at boot. The address bar is tidied
// straight away, so a reload or a shared link never says it again.
let arrival: { ok?: string, error?: string } | null = null
export function takeTycReturn(
  loc: { search: string, pathname: string, hash: string } | null = typeof location !== 'undefined' ? location : null,
  hist: { state: unknown, replaceState: (s: unknown, u: string, url: string) => void } | null = typeof history !== 'undefined' ? history : null
): { ok?: string, error?: string } | null {
  if (!loc || !loc.search) return null
  const q = new URLSearchParams(loc.search)
  const ok = q.get('tyc'), err = q.get('tyc-error')
  if (!ok && !err) return null
  arrival = err ? { error: err.slice(0, 40) } : { ok: (ok || '').slice(0, 40) }
  q.delete('tyc'); q.delete('tyc-error')
  const rest = q.toString()
  try { hist?.replaceState(hist.state, '', loc.pathname + (rest ? '?' + rest : '') + (loc.hash || '')) } catch { /* the address stays, nothing else breaks */ }
  return arrival
}
export const tycArrival = () => arrival
export const clearTycArrival = (): void => { arrival = null }

/** Why the sign-in did not work, in the UI language. */
export function tycErrorText(code: string, label = 'The Yoga Club'): string {
  switch (code) {
    case 'no-pass': return t('This app is for Training Pass members of {0}. If you have one and still see this, ask the studio.', label)
    case 'link-needed': return t('A profile here already uses that e-mail. Sign in to it another way, then link {0} in Settings.', label)
    case 'disabled': return t('This account has been disabled.')
    case 'cancelled': return t('Sign-in cancelled. No harm done.')
    case 'state': return t('That sign-in took too long or came from another tab. Give it another go.')
    case 'throttled': return t('Too many attempts. Try again in a minute.')
    default: return t('{0} could not be reached. Try again in a moment.', label)
  }
}

const post = (path: string, body?: unknown) => api(path, { method: 'POST', body: JSON.stringify(body || {}) })

export const tycStatus = (): Promise<TycStatus> => api('/api/tyc/status')
export const tycConnect = ({ scopes, leadScopes, consent, lang }: { scopes: Scopes, leadScopes: Scopes | null, consent: Consent, lang: string }) =>
  post('/api/tyc/connect', { scopes, leadScopes, consent: { v: consent.v, hash: consent.hash }, lang })
export const tycDecline = () => post('/api/tyc/decline')
export const tycDisconnect = (): Promise<{ ok: boolean, revoked: boolean, revokeUrl: string }> => post('/api/tyc/disconnect')
export const tycThread = (): Promise<{ messages: TycMessage[], max: number }> => api('/api/tyc/conversation')
export const tycSend = (message: string): Promise<{ ok: boolean, messages: TycMessage[] }> => post('/api/tyc/conversation', { message })

/** Characters as a person counts them (an emoji is one), against MAX_MESSAGE. */
export const messageLength = (s: string): number => [...s].length

/** Why a request to /api/tyc came back refused, in the app's words. */
export function tycRequestError(e: { data?: { code?: string }, message?: string } | null | undefined): string {
  const code = e?.data?.code
  if (code === 'tyc-reconnect') return t('Sign in with {0} again to keep this connected.', 'The Yoga Club')
  if (code === 'tyc-down') return t('{0} could not be reached. Try again in a moment.', 'theyoga.club')
  if (code === 'rate-limited') return t('That is a lot of messages. Try again later.')
  if (code === 'too-long') return t('That message is too long.')
  if (code === 'no-pass') return t('This is for Training Pass members.')
  return e?.message || t('Something went wrong.')
}
