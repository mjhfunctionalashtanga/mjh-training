// "Share with a friend" (v1.4.4): a routine, or a finished workout as one, goes out as a link
// (lib/routine-link.js) through the phone's share sheet, and a link that comes back in opens a
// preview with "Add to my routines". The routine rides in the link's fragment, so no server ever
// sees it; a routine too big for a link goes as a plan file instead.
// InTrain: links are https://intrain.cc/r#<routine> (lib/routine-link.js), the same sheet has
// "Share to the InTrain Community" (a post copied, the Shared workouts space opened), and
// Plan > Paste a routine link opens any routine link someone pasted.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { todayISO, exerciseNameText, exCount } from '../lib/format.js'
import { EXIDX } from '../lib/exercises.js'
import { exLine } from '../lib/history.js'
import { speedUnitOf } from '../lib/speed.js'
import { nav } from '../lib/nav.js'
import { MOBILE, shareExport } from '../lib/mobile.js'
import { copyText } from '../lib/clipboard.js'
import { buildPlanBundle } from '../lib/plan-share.js'
import { routineLink, routinePayloadFromUrl, routinePayloadFromText, ownPayloadFromLocation, decodePayload, readRoutineBundle, importRoutineLink, FROM_MAX } from '../lib/routine-link.js'
import { communityPost } from '../lib/community-post.ts'
import { formatsOf } from '../lib/routine-format.ts'
import { routineTags } from '../lib/routine-tags.js'
import { SHARED_WORKOUTS_URL } from '../brand.js'
import { libraryLinkFromUrl } from '../lib/library-link.js'
import { classSlugFromUrl, rememberClass, takePendingClass } from '../lib/class-link.ts'
import { openLibraryLink, openClassLink, openInBrowser } from './LibraryLink.jsx'
import { tagLine, exInfoOf } from './RoutineFinder.jsx'
import { Button, Switch, TextField } from './ui.jsx'
import Icon from './Icon.jsx'

const ui = () => useUI.getState()
const toast = m => ui().toast(m)

/* ------------------------------- sending ------------------------------- */

const isDismissed = e => e?.name === 'AbortError' || /cancel/i.test(String(e?.message || e?.errorMessage || ''))

// The phone's own share sheet in the app, the browser's where it has one, else the clipboard.
async function shareLink(url, text, title) {
  if (MOBILE) {
    try {
      const { Share } = await import('@capacitor/share')
      await Share.share({ title, text, url, dialogTitle: t('Share with a friend') })
      return
    } catch (e) { if (isDismissed(e)) return }
  } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try { await navigator.share({ title, text, url }); return } catch (e) { if (isDismissed(e)) return }
  }
  toast(await copyText(text + '\n' + url) ? t('Link copied. Paste it to a friend.') : url)
}

// Too long for a link: the routine alone as a plan file, the way the Plan menu exports one.
async function shareAsPlanFile(st, routine) {
  const bundle = buildPlanBundle({ ...st, routines: [routine], week: {}, programmes: {} }, routine.name || '')
  const json = JSON.stringify(bundle, null, 2)
  const name = 'opengym-routine-' + todayISO() + '.json'
  if (MOBILE) { try { await shareExport(json, name) } catch (e) { /* dismissed */ } return }
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
}

function ShareRoutine({ routine, close, community = false }) {
  const st = useStore(s => s.S)
  const user = useStore(s => s.user)
  const [weights, setWeights] = useState(false)
  const [named, setNamed] = useState(false)
  const [from, setFrom] = useState(user?.name || '')
  const [busy, setBusy] = useState(false)
  const name = routine.name || t('Routine')
  // Every link is https://intrain.cc/r#... (that page opens the app or the browser), also from a
  // web app on a server: built ahead, so a tap on the community button copies and opens at once,
  // still inside the tap (a browser refuses both once an await has come in between).
  const opts = () => ({ weights, from: named ? from : '' })
  const [ready, setReady] = useState(null)
  useEffect(() => {
    let live = true
    setReady(null)
    routineLink(st, routine, opts()).then(l => { if (live) setReady(l) }, () => { if (live) setReady({ failed: true }) })
    return () => { live = false }
  }, [weights, named, from])
  const go = async () => {
    setBusy(true)
    try {
      const link = ready && !ready.failed ? ready : await routineLink(st, routine, opts())
      close()
      if (link.tooLong) {
        toast(t('That one’s too big for a link, so it goes as a plan file.'))
        await shareAsPlanFile(st, routine)
        return
      }
      await shareLink(link.url, t('Here’s my {0} on InTrain 💪', name), name)
    } catch {
      setBusy(false)
      toast(t('Couldn’t make a link for this one.'))
    }
  }
  const toCommunity = async () => {
    const link = ready && !ready.failed ? ready : await routineLink(st, routine, opts()).catch(() => ({ failed: true }))
    if (link.failed) { toast(t('Couldn’t make a link for this one.')); return }
    if (link.tooLong) {
      close()
      toast(t('That one’s too big for a link, so it goes as a plan file.'))
      await shareAsPlanFile(st, routine)
      return
    }
    const copied = copyText(routinePost(st, routine, link.url))
    openInBrowser(SHARED_WORKOUTS_URL)
    close()
    toast(await copied ? t('Post copied. Paste it in Shared workouts.') : link.url)
  }
  // Opened from a "Share to the InTrain Community" row: the same sheet with the community post first.
  const post = <>
    <Button variant={community ? 'primary' : 'tinted'} icon="chat" disabled={busy || !ready} onClick={toCommunity}>{t('Share to the InTrain Community')}</Button>
    <div className="dim small" style={{ margin: '6px 2px 0', lineHeight: 1.4 }}>{t('Copies a post with the link and opens Shared workouts. You paste it and post it.')}</div>
  </>
  return <>
    <h3>{community ? t('Share to the InTrain Community') : t('Share with a friend')}</h3>
    <div className="dim small" style={{ marginBottom: 14, lineHeight: 1.4 }}>
      {t('A link to “{0}”. Your friend taps it and adds it to their own InTrain. The routine rides inside the link, no server in between.', name)}
    </div>
    <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', gap: 12 }}>
      <div><div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Include my weights')}</div><div className="small dim">{t('Off: just sets, reps and rest. They pick their own weights.')}</div></div>
      <Switch checked={weights} onChange={setWeights} aria-label={t('Include my weights')} />
    </div>
    <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', borderBottom: named ? 'none' : '1px solid var(--sep)', gap: 12 }}>
      <div><div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Your name')}</div><div className="small dim">{t('So they know who it’s from.')}</div></div>
      <Switch checked={named} onChange={setNamed} aria-label={t('Your name')} />
    </div>
    {named && <input className="input" style={{ margin: '4px 0 12px' }} maxLength={FROM_MAX} value={from}
      placeholder={t('Your name')} aria-label={t('Your name')} onChange={e => setFrom(e.target.value)} />}
    <div style={{ height: 14 }} />
    {community && <>{post}<div style={{ height: 10 }} /></>}
    <Button variant={community ? 'tinted' : 'primary'} icon="share" disabled={busy} onClick={go}>{t('Share link')}</Button>
    {!community && <><div style={{ height: 8 }} />{post}</>}
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/** The community post for a routine and its link (lib/community-post.ts): its name, how it runs
 *  ("Supersets · 45 min · Upper body"), its exercises, the link. */
export function routinePost(st, routine, url) {
  const custom = new Map((st.customEx || []).map(c => [c.id, c]))
  const nameOf = id => (custom.has(id) ? custom.get(id).n || id : exerciseNameText(EXIDX[id] || { id, n: id }))
  let summary = ''
  try { summary = tagLine(routineTags(routine, exInfoOf(st.customEx)), formatsOf(routine)) } catch { /* a routine the tags can't read: no line */ }
  return communityPost({ name: routine.name || t('Routine'), summary, names: (routine.ex || []).map(e => nameOf(e.id)), url })
}

/** The share sheet for a routine ({ name, ex: [...] }, saved or built from a workout); `community`
 *  puts "Share to the InTrain Community" first (its own row in the routine and workout menus). */
export const shareRoutineSheet = (routine, { community = false } = {}) => ui().openSheet(close => <ShareRoutine routine={routine} close={close} community={community} />)

/* ------------------------------- receiving ------------------------------- */

function RoutinePreview({ parsed, close }) {
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const r = parsed.routines[0]
  const custom = new Map((parsed.customEx || []).map(c => [c.id, c]))
  // A friend's own exercise reads exactly as they typed it ("am Turm"); catalogue names arrive
  // cased from exerciseNameText, so the row needs no capitalize of its own (1.4.5 UX round, P10).
  const nameOf = id => (custom.has(id) ? custom.get(id).n || id : exerciseNameText(EXIDX[id] || { id, n: id }))
  const speedUnit = speedUnitOf(st)
  const add = () => {
    let id
    update(s => { id = importRoutineLink(s, parsed) })
    close()
    toast(t('Added to your routines'))
    if (id) nav('/plan/r/' + id)
  }
  return <>
    <h3>{r.name || t('Shared routine')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {parsed.from ? t('From {0}', parsed.from) + ' · ' : ''}{exCount(r.ex.length)}
    </div>
    <div className="list" style={{ marginBottom: 12 }}>
      {r.ex.map((e, i) => <div key={i} className="item">
        <div className="grow">
          <div className="tt">{nameOf(e.id)}{e.sg && r.ex[i + 1]?.sg === e.sg ? <Icon name="link" style={{ fontSize: 'var(--fs-caption)', marginInlineStart: 6, opacity: .6 }} /> : null}</div>
          <div className="ss">{exLine(e, parsed.unit, speedUnit)}</div>
        </div>
      </div>)}
    </div>
    {parsed.dropped > 0 && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 12, lineHeight: 1.4 }}>
      {t(parsed.dropped === 1
        ? '{0} exercise in the file isn’t in your library and was left out.'
        : '{0} exercises in the file aren’t in your library and were left out.', parsed.dropped)}
    </div>}
    <div className="dim small" style={{ marginBottom: 14, lineHeight: 1.4 }}>{t('Added as a new routine. Nothing you already have is touched.')}</div>
    <Button variant="primary" icon="plus" onClick={add}>{t('Add to my routines')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

const LINK_ERRORS = {
  'too-new': () => t('This link is from a newer InTrain. Update the app to open it.'),
  'no-inflate': () => t('This browser can’t open this link. Try it in the InTrain app.'),
  empty: () => t('Nothing in this routine works here, sorry.'),
}

// Plan > Paste a routine link: an intrain.cc/r link, an older opengym.ch/r one, mjhtraining://r,
// a server's own #/r/ link, or a whole community post with the link in it.
function PasteRoutineLink({ close }) {
  const [text, setText] = useState('')
  const open = () => {
    const payload = routinePayloadFromText(text)
    if (!payload) { toast(t('That isn’t a routine link.')); return }
    close()
    openRoutinePayload(payload)
  }
  return <>
    <h3>{t('Paste a routine link')}</h3>
    <div className="dim small" style={{ marginBottom: 12, lineHeight: 1.4 }}>{t('A link from a friend or a post in the InTrain Community. You see the routine before you add it.')}</div>
    <TextField value={text} onChange={e => setText(e.target.value)} placeholder="https://intrain.cc/r#…" aria-label={t('Paste a routine link')}
      inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} onKeyDown={e => { if (e.key === 'Enter') open() }} />
    <div style={{ height: 12 }} />
    <Button variant="primary" icon="link" disabled={!text.trim()} onClick={open}>{t('Open')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/** Plan > Paste a routine link. */
export const pasteRoutineLinkSheet = () => ui().openSheet(close => <PasteRoutineLink close={close} />)

let lastOpened = { payload: null, at: 0 }

/** Opens the preview for a link's payload (or says why not). Resolves true when it opened. */
export async function openRoutinePayload(payload, now = Date.now()) {
  if (!payload) return false
  // The cold-start link can arrive twice (getLaunchUrl and the retained appUrlOpen event).
  if (lastOpened.payload === payload && now - lastOpened.at < 5000) return false
  lastOpened = { payload, at: now }
  try {
    const data = await decodePayload(payload)
    const parsed = readRoutineBundle(data, useStore.getState().S.unit || 'kg')
    ui().openSheet(close => <RoutinePreview parsed={parsed} close={close} />)
    return true
  } catch (e) {
    toast((LINK_ERRORS[e?.code] || (() => t('This routine link is broken or cut off.')))())
    return false
  }
}

// A web app opened at <server>/#/r/<payload> (the website's "Open in the web app", a self-hosted
// server's own link) or <server>/#<payload> (a hand-made <server>/r#<payload>, #1337): read before
// the router turns the unknown route into /home, and the address put back on the plan.
const BOOT = (() => {
  try {
    // A class card's QR (lib/class-link.ts): kept in localStorage, so it waits through a sign-in
    // or sign-up that leaves the page, and opens once the app is set up.
    const cls = classSlugFromUrl(globalThis.location?.href || '')
    if (cls) {
      rememberClass(cls)
      history.replaceState(history.state, '', location.pathname + location.search + '#/plan')
      return null
    }
    const p = ownPayloadFromLocation(globalThis.location?.href || '')
    if (p && /^#(\/r\/)?\d/.test(globalThis.location.hash)) history.replaceState(history.state, '', location.pathname + location.search + '#/plan')
    return p ? { payload: p } : null
  } catch { return null }
})()

// The instance's routines library, for a link into a library that is not opengym.ch's.
const libraryIndex = () => import('../lib/routine-library.js').then(m => m.indexUrl()).catch(() => null)

/** What an incoming link asks for: a friend's routine ({ payload }), a library one ({ link }), or null. */
export function incomingLink(url, indexAddress = null) {
  const payload = routinePayloadFromUrl(url)
  if (payload) return { payload }
  const link = libraryLinkFromUrl(url, indexAddress)
  return link ? { link } : null
}
const openIncoming = item => (item.payload ? openRoutinePayload(item.payload) : item.classSlug ? openClassLink(item.classSlug) : openLibraryLink(item.link))

/**
 * Listens for routine links for the whole app: the one the web app opened with, a later
 * #/r/... in the address bar, and in the phone apps mjhtraining://r#..., https://intrain.cc/r#...
 * and upstream's opengym://r#... and https://opengym.ch/r#...
 * plus a whole library routine, https://opengym.ch/routines/<slug>/ (lib/library-link.js).
 * One that arrives before the app is set up waits until it is.
 */
export function useRoutineLinks(ready) {
  const readyRef = useRef(ready)
  const pending = useRef(BOOT)
  readyRef.current = ready
  useEffect(() => {
    const take = item => {
      if (readyRef.current) openIncoming(item)
      else pending.current = item
    }
    const got = url => {
      const item = incomingLink(url)
      if (item) { take(item); return !!item.payload }
      // Not opengym.ch's library: maybe the one this instance's Coach reads.
      if (MOBILE && /^https?:/i.test(url)) libraryIndex().then(at => { const it = at && incomingLink(url, at); if (it) take(it) })
      return false
    }
    const onHash = () => {
      const cls = classSlugFromUrl(location.href)
      if (cls) {
        if (readyRef.current) take({ classSlug: cls }); else rememberClass(cls)
        try { history.replaceState(history.state, '', location.pathname + location.search + '#/plan') } catch { /* fine */ }
        return
      }
      const own = ownPayloadFromLocation(location.href)
      if (own ? (take({ payload: own }), true) : got(location.href)) { try { history.replaceState(history.state, '', location.pathname + location.search + '#/plan') } catch { /* fine */ } }
    }
    window.addEventListener('hashchange', onHash)
    const handles = []
    let gone = false
    if (MOBILE) {
      import('@capacitor/app').then(({ App }) => {
        Promise.resolve(App.addListener('appUrlOpen', e => { if (e?.url) got(String(e.url)) }))
          .then(h => { if (gone) h?.remove?.(); else handles.push(h) }).catch(() => {})
        Promise.resolve(App.getLaunchUrl?.()).then(r => { if (!gone && r?.url) got(String(r.url)) }).catch(() => {})
      }).catch(() => {})
    }
    return () => {
      gone = true
      window.removeEventListener('hashchange', onHash)
      handles.splice(0).forEach(h => { try { h?.remove?.() } catch { /* gone already */ } })
    }
  }, [])
  useEffect(() => {
    if (!ready) return
    // A class scanned before signing in, maybe on an earlier load of the page.
    const cls = takePendingClass()
    if (cls) setTimeout(() => openIncoming({ classSlug: cls }), 0)
    if (!pending.current) return
    const item = pending.current
    pending.current = null
    setTimeout(() => openIncoming(item), 0)
  }, [ready])
}

export function _resetRoutineLinksForTests() { lastOpened = { payload: null, at: 0 } }
