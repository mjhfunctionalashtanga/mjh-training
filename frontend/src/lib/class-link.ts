// A class card's QR code (MJH Training fork): one printed class, one link, the whole class lands
// in the person's account as a routine. The link names the class by its slug only:
//
//   https://training.example/#/class/class-001
//
// The app reads the slug and fetches the class's plan file from ITS OWN server, never from a
// place the link names: <origin><base>classes/plans/<slug>.opengym-plan.json, a folder the server
// serves beside the app (docs/SELF_HOSTING.md, "Extra static files"). The file is a plan file like
// any other (lib/plan-share.js parsePlan), so it opens in the usual import sheet, with Add.
//
// A hash, because nginx sends every path that is not a file back to the app's root
// (web/nginx.conf.template) and the hash survives that; the phone camera opens it in the browser.
// Someone who is not signed in yet: the slug waits in localStorage (two hours) through the sign-in
// or sign-up, including a round trip to another site, and the import opens once they are in.
import { appBase } from './app-base.js'

export const CLASS_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/
export const CLASS_PLANS_PATH = 'classes/plans/'
export const PENDING_CLASS_KEY = 'gym_pending_class_v1'
export const PENDING_CLASS_TTL_MS = 2 * 60 * 60 * 1000
const HASH_RE = /^#\/class\/([^/?#]+)\/?$/

interface Loc { origin: string, pathname: string }
interface Store { getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem(k: string): void }

// app-base.js is JavaScript: its parameter reads as a whole Location, though it only uses pathname.
const baseOf = (loc: Loc): string => appBase(loc as unknown as Location)
const here = (): Loc | null => (typeof location === 'undefined' ? null : location)
const cleanSlug = (s: unknown): string | null => {
  if (typeof s !== 'string') return null
  const v = s.trim().toLowerCase()
  return CLASS_SLUG_RE.test(v) ? v : null
}

/** The link a class card prints: this app's address plus #/class/<slug>. */
export function classLink(slug: string, loc: Loc | null = here()): string | null {
  const s = cleanSlug(slug)
  if (!s || !loc) return null
  return `${loc.origin}${baseOf(loc)}#/class/${s}`
}

/**
 * The slug of a class link into THIS app (same origin, same base), or null. A class link that
 * names another server is not read: its plan would come from a place this app does not know.
 */
export function classSlugFromUrl(raw: unknown, loc: Loc | null = here()): string | null {
  if (typeof raw !== 'string' || raw.length > 512 || !loc) return null
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.origin !== loc.origin) return null
  const base = baseOf(loc)
  if (u.pathname !== base && u.pathname !== base + 'index.html') return null
  const m = HASH_RE.exec(u.hash)
  return m ? cleanSlug(decodeURIComponent(m[1] ?? '')) : null
}

/** Where the class's plan file is: always this app's own server. */
export function classPlanUrl(slug: string, loc: Loc | null = here()): string | null {
  const s = cleanSlug(slug)
  if (!s || !loc) return null
  return `${loc.origin}${baseOf(loc)}${CLASS_PLANS_PATH}${s}.opengym-plan.json`
}

/** The class as the routines-library fetcher takes it (lib/library-link.js fetchLibraryRoutine). */
export function classFetchLink(slug: string, loc: Loc | null = here()) {
  const planUrl = classPlanUrl(slug, loc)
  const pageUrl = classLink(slug, loc)
  if (!planUrl || !pageUrl) return null
  return { kind: 'routine' as const, slug: cleanSlug(slug) as string, planUrl, pageUrl, browserUrl: pageUrl }
}

const storage = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** Keeps a scanned class until the person is signed in. */
export function rememberClass(slug: string, now = Date.now(), st: Store | null = storage()): boolean {
  const s = cleanSlug(slug)
  if (!s || !st) return false
  try { st.setItem(PENDING_CLASS_KEY, JSON.stringify({ slug: s, at: now })); return true } catch { return false }
}

/** The class waiting to be opened (once), or null; one older than two hours is dropped. */
export function takePendingClass(now = Date.now(), st: Store | null = storage()): string | null {
  if (!st) return null
  let v: unknown = null
  try { v = JSON.parse(st.getItem(PENDING_CLASS_KEY) || 'null') } catch { v = null }
  try { st.removeItem(PENDING_CLASS_KEY) } catch { /* it just stays until the next take */ }
  if (!v || typeof v !== 'object') return null
  const { slug, at } = v as { slug?: unknown, at?: unknown }
  if (typeof at !== 'number' || !(now - at >= 0 && now - at <= PENDING_CLASS_TTL_MS)) return null
  return cleanSlug(slug)
}
