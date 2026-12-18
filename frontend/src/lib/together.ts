// Together sessions on the client (MJH Training fork, docs/dev/partner-session.md): the studio and
// people at home in one live session. The api calls, the channel (a long poll through lib/api.js),
// the queue of set results that waits out a server that cannot be reached, the live count, and what
// the screen and the TV show of a snapshot.
//
// DISPLAY ONLY. This file imports nothing from lib/vitruvian (gate.test.js checks), and nothing here
// can start, change or stop a machine: a snapshot is drawn, never acted on. "Your turn" is a word on
// the screen; the lifter presses Start on their own phone, which runs the full safety flow there.
// A channel that fails (no answer, a redeploy, 401, the session gone) only stops the channel.

import { tvClock, type Clock, type TvClock } from './together-clock.ts'

// ---------------------------------------------------------------------------------------------
// The shapes (api/together.js)

export type Where = 'studio' | 'remote'
/**
 * `name` is empty for a studio person whose name people at home may not see (no consent): `num` is
 * then their number this session, shown as "Studio lifter 2" (displayName). `nameShown`: the host's
 * answer only, whether people at home see it.
 */
export interface TogetherPerson { key: string, name: string, where: Where, num?: number, status?: string, station?: string, stationIndex?: number, gone?: boolean, ref?: string, nameShown?: boolean }
export interface TogetherLive { phase: 'countdown' | 'calibrating' | 'working', reps: number, of?: number, warmup?: boolean, kgPerCable?: number, mode?: string, bpm?: number, zone?: number }
/** `exId` and `best` (the lifter's own best set of it before the session, reps × kg) feed "Most improved". */
export interface TogetherResult { id: string, at: number, reps: number, loadKg?: number, mode: string, echoPeakKg?: number, bpm?: number, zone?: number, sec?: number, exId?: string, best?: number }
export interface BoardRow { key: string, name: string, where: Where, num?: number, rank: number, points: number, sets: number, reps: number, movedKg: number, echoPeakKg: number, heartPoints: number }
export interface ImprovedRow { key: string, name: string, where: Where, num?: number, rank: number, sets: number, improvedPct: number | null }
/** `where`: what the person said when they asked: here in the studio (the host's machine) or at home (their own). */
export type JoinWhere = 'studio' | 'home'
export interface Waiting { wk: string, name: string, at: number, where?: JoinWhere }
/**
 * Someone let in to the studio (the host's answer only): added to the host's rotation by `id`, their
 * sets saved to their history. `heart`: their heart rate while they share it from their own phone
 * ("Share my heart rate"), with how old it was (ms) when the answer was written.
 */
export interface JoinerHeart { bpm: number, zone?: number, age: number }
export interface Joiner { id: string, firstName: string, unit: 'kg' | 'lb', heart?: JoinerHeart }
export interface TogetherClass { name: string, part: number, parts: number, round: number, rounds: number, stations: string[] }
/**
 * `remote`: let in from home (their own machine); `studio`: let in to take turns on the host's machine
 * (their phone only shows; the host's phone posts for them). `waiting`: asked to join, the host has not
 * answered; `declined`: the host said "Not now".
 */
export interface Snapshot {
  id: string, rev: number, ended: boolean, expires: number, host: string, role: 'host' | 'remote' | 'studio' | 'waiting' | 'declined', you: string | null,
  /** Waiting or declined: where they said they are. */
  where?: JoinWhere,
  code?: string, url?: string, waiting?: Waiting[], joiners?: Joiner[], people: TogetherPerson[], order: string[], turn: string | null, turnAt: number,
  cls: TogetherClass | null, live: Record<string, TogetherLive>, board: BoardRow[], improved?: ImprovedRow[],
  /** The shared circuit clock (lib/together-clock.ts), and the server's ms as the answer was written. */
  clock?: Clock | null, now?: number,
}
/** `nameOk`: the host says people at home may see this name (for this session). */
export interface StudioPerson { ref: string, name: string, status?: string, station?: string, stationIndex?: number, nameOk?: boolean }

/** A person's name as shown: their first name, or "Studio lifter N" when people at home may not see it. */
export function displayName(p: { name?: string, num?: number } | null | undefined, t: (s: string, ...a: Array<string | number>) => string): string {
  if (!p) return ''
  if (p.name) return p.name
  return p.num ? t('Studio lifter {0}', p.num) : t('Studio lifter')
}
/** A person still waiting for the host, or told "not now": nothing of the class is theirs to see. */
export const isWaiting = (s: Snapshot | null): boolean => !!s && (s.role === 'waiting' || s.role === 'declined')

type ApiFn = (path: string, opts?: { method?: string, body?: string, timeout?: number }) => Promise<unknown>

/** The long poll's wait, seconds (the server holds at most 25). */
export const WAIT_SEC = 20
/** Retry after a failed poll: 2, 4, 8 ... 30 s. */
export const BACKOFF_MS = Object.freeze([2000, 4000, 8000, 16000, 30000])
/** A remote person's joined session, kept on this device until it ends or they leave. */
export const JOINED_KEY = 'mjh_together_joined_v1'
/** Set results waiting to reach the session, per signed-in person. */
export const QUEUE_KEY = 'mjh_together_results_v1'

// ---------------------------------------------------------------------------------------------
// The api

export function togetherApi(api: ApiFn) {
  const at = (id: string): string => `/api/together/sessions/${encodeURIComponent(id)}`
  const post = (p: string, body: unknown) => api(p, { method: 'POST', body: JSON.stringify(body ?? {}) })
  return {
    create: () => post('/api/together/sessions', {}) as Promise<Snapshot>,
    /** `where`: the joiner's own answer, here in the studio or at home (asked on the join screen). */
    join: (code: string, confirm = false, where?: JoinWhere) => post('/api/together/join', { code, ...(confirm ? { confirm: true } : {}), ...(where ? { where } : {}) }) as Promise<{ ok: boolean, joined: boolean, waiting?: boolean, self?: boolean, id?: string, you?: string, where?: JoinWhere, host: string, expires: number }>,
    /** The snapshot; with `since`, held up to `wait` seconds until it changes. */
    get: (id: string, since?: number, wait = 0) => api(`${at(id)}${since ? `?since=${since}&wait=${wait}` : ''}`, { timeout: (wait + 10) * 1000 }) as Promise<Snapshot>,
    people: (id: string, body: { studio?: StudioPerson[], order?: string[], cls?: TogetherClass | null }) => post(`${at(id)}/people`, body) as Promise<Snapshot>,
    turn: (id: string, body: { key?: string | null, next?: boolean }) => post(`${at(id)}/turn`, body) as Promise<Snapshot>,
    /** The host: the shared clock (start with the plan's steps, pause, resume, skip, stop). */
    clock: (id: string, body: { action: 'start' | 'pause' | 'resume' | 'skip' | 'stop', segs?: unknown[], part?: number, parts?: number }) => post(`${at(id)}/clock`, body) as Promise<Snapshot>,
    /** The host: "Let in" (true) or "Not now" (false) for someone waiting. */
    admit: (id: string, wk: string, admit: boolean) => post(`${at(id)}/admit`, { wk, admit }) as Promise<Snapshot>,
    live: (id: string, key: string | null, live: TogetherLive | null) => post(`${at(id)}/live`, { ...(key ? { key } : {}), live }),
    result: (id: string, key: string | null, result: TogetherResult) => post(`${at(id)}/results`, { ...(key ? { key } : {}), result }),
    /** A studio joiner's own phone: their heart rate now (null: taken back). */
    heart: (id: string, h: { bpm: number, zone?: number } | null) => post(`${at(id)}/heart`, h ? { bpm: h.bpm, ...(h.zone ? { zone: h.zone } : {}) } : { bpm: null }),
    leave: (id: string) => post(`${at(id)}/leave`, {}),
    end: (id: string) => post(`${at(id)}/end`, {}),
  }
}
export type TogetherApi = ReturnType<typeof togetherApi>

const codeOf = (e: unknown): string => String((e as { data?: { code?: unknown } })?.data?.code ?? '')

/**
 * The session is over for this device: only our own server's words for it (`no-session`, `ended`).
 * A bare 401, 404 or 403 may be a proxy's page or Cloudflare Access mid-redeploy (commit 07cf71ba8):
 * that is "ask again later", never "forget the session".
 */
export const sessionGone = (e: unknown): boolean => ['no-session', 'ended'].includes(codeOf(e))
/** Our server's words for a result it will never take. Anything else: keep it and send it again. */
const NEVER = new Set(['no-session', 'ended', 'not-yours', 'bad-result', 'full', 'not-host', 'waiting'])

// ---------------------------------------------------------------------------------------------
// The channel: one long poll after another. Never touches anything but the snapshot it hands on.

export interface Channel { stop(): void, poke(): void }
export function createChannel(o: {
  get: (since: number | undefined, wait: number) => Promise<Snapshot>,
  onSnap: (s: Snapshot) => void,
  onEnd: (why: 'ended' | 'gone') => void,
  /** Every answer's server time (`now`), changed or not: the clock's offset estimate. */
  onTime?: (serverNow: number) => void,
  wait?: number,
  setTimer?: (fn: () => void, ms: number) => unknown,
  clearTimer?: (h: unknown) => void,
}): Channel {
  const wait = o.wait ?? WAIT_SEC
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let stopped = false
  let rev: number | undefined
  let fails = 0
  let timer: unknown = null
  let gen = 0
  const loop = (): void => {
    if (stopped) return
    const mine = ++gen
    let p: Promise<Snapshot>
    try { p = Promise.resolve(o.get(rev, rev ? wait : 0)) } catch (e) { p = Promise.reject(e) }
    p.then(s => {
      if (stopped || mine !== gen) return
      fails = 0
      if (s && typeof s.now === 'number' && o.onTime) { try { o.onTime(s.now) } catch { /* only an estimate */ } }
      if (s && typeof s.rev === 'number') {
        const changed = s.rev !== rev
        rev = s.rev
        if (changed) { try { o.onSnap(s) } catch { /* a drawing problem is not the channel's */ } }
        if (s.ended) { stopped = true; o.onEnd('ended'); return }
      }
      loop()
    }, e => {
      if (stopped || mine !== gen) return
      if (sessionGone(e)) { stopped = true; o.onEnd('gone'); return }
      const ms = BACKOFF_MS[Math.min(fails, BACKOFF_MS.length - 1)] as number
      fails++
      timer = setTimer(() => { timer = null; loop() }, ms)
    })
  }
  loop()
  return {
    stop() { stopped = true; if (timer !== null) clearTimer(timer); timer = null },
    /** Ask again now (after a post of our own, or the page coming back). */
    poke() { if (stopped) return; if (timer !== null) { clearTimer(timer); timer = null } rev = undefined; loop() },
  }
}

// ---------------------------------------------------------------------------------------------
// The result queue: a set's result waits on this device until the session has it (same id every
// time, so the server keeps it once). Like the trainer's outbox (commit 07cf71ba8): a server that
// cannot be reached never touches a set; the result goes again later.

/** `ref` with `host`: the studio person, whose key is looked up when it is sent (it may not be known yet). */
export interface QueuedResult { sid: string, key?: string | null, ref?: string | null, host?: boolean, result: TogetherResult }
interface StorageLike { getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem(k: string): void }

export function createResultQueue(o: { storageKey: string, send: (q: QueuedResult) => Promise<unknown>, storage?: StorageLike | null }) {
  const storage = o.storage === undefined ? (globalThis.localStorage ?? null) : o.storage
  let items: QueuedResult[] = []
  try { const kept = JSON.parse(storage?.getItem(o.storageKey) || '[]'); if (Array.isArray(kept)) items = kept.filter(x => x && x.sid && x.result?.id) } catch { items = [] }
  const keep = () => {
    try { if (items.length) storage?.setItem(o.storageKey, JSON.stringify(items)); else storage?.removeItem(o.storageKey) } catch { /* memory only */ }
  }
  let flight: Promise<number> | null = null
  const flush = (): Promise<number> => {
    if (flight) return flight
    flight = (async () => {
      for (const q of items.slice()) {
        try {
          await o.send(q)
          items = items.filter(x => x !== q)
        } catch (e) {
          // The session is over, or the result is one it will never take (our server said so):
          // dropped. Anything else (no answer, 5xx, a proxy's page, 401, 429) waits for the next flush.
          if (NEVER.has(codeOf(e))) items = items.filter(x => x !== q)
        }
      }
      keep()
      return items.length
    })().finally(() => { flight = null })
    return flight
  }
  return {
    add(q: QueuedResult) { if (!items.some(x => x.sid === q.sid && x.result.id === q.result.id)) items.push(q); keep(); return flush() },
    flush,
    /** Drops what waits for one session (it ended). */
    dropSession(sid: string) { items = items.filter(x => x.sid !== sid); keep() },
    get size() { return items.length },
  }
}

// ---------------------------------------------------------------------------------------------
// The live count: fire and forget, one in flight, the newest wins; an error is only a missed frame.

export function createLiveSender<T>(send: (l: T) => Promise<unknown>) {
  let flight = false
  let pending: { l: T } | null = null
  let last = ''
  const go = (l: T): void => {
    flight = true
    let p: Promise<unknown>
    try { p = Promise.resolve(send(l)) } catch (e) { p = Promise.reject(e) }
    p.catch(() => { /* a missed frame */ }).finally(() => {
      flight = false
      if (pending) { const n = pending; pending = null; go(n.l) }
    })
  }
  return {
    push(l: T) {
      const k = JSON.stringify(l)
      if (k === last) return
      last = k
      if (flight) { pending = { l }; return }
      go(l)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// From the trainer to the channel

/** A plain finished set, as the trainer has it (the machine's result; no import of its type). */
export interface PlainSet { mode: string, kgPerCable: number | null, working: number, startedAt: number, endedAt: number, peakKg?: number, avgKg?: number, target?: number | null }

/**
 * One finished set as a result for the session: load in kg for both cables (Echo: the measured mean).
 * `exId` and `best` for "Most improved": `best` only for the lifter's OWN set on their own device,
 * from their own history (bestSetWork); never the host's history for someone else's set.
 */
export function resultOf(r: PlainSet, o: { id: string, bpm?: number | null, zone?: number | null, exId?: string | null, best?: number | null }): TogetherResult {
  const echo = r.mode === 'echo' && r.kgPerCable === null
  const perCable = echo ? Number(r.avgKg) || 0 : Number(r.kgPerCable) || 0
  const sec = r.endedAt > r.startedAt ? Math.round((r.endedAt - r.startedAt) / 1000) : 0
  return {
    id: o.id, at: r.endedAt || Date.now(), reps: Math.max(0, Math.round(r.working || 0)),
    loadKg: Math.round(perCable * 2 * 100) / 100,
    mode: r.target === null && !echo ? 'justLift' : r.mode,
    ...(echo && Number(r.peakKg) > 0 ? { echoPeakKg: Math.round(Number(r.peakKg) * 2 * 100) / 100 } : {}),
    ...(o.bpm ? { bpm: o.bpm } : {}), ...(o.zone ? { zone: o.zone } : {}),
    ...(sec ? { sec: Math.min(900, sec) } : {}),
    ...(o.exId ? { exId: String(o.exId) } : {}),
    ...(o.exId && typeof o.best === 'number' && o.best > 0 ? { best: Math.round(o.best * 10) / 10 } : {}),
  }
}

const LB = 0.45359237
const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/**
 * The person's best set of `exId` before `before` (ms: the session's start, so a set already filed
 * this session never measures itself), from their own history (`S.workouts`): reps × kg, the logged
 * weight as it stands (both cables for a Vitruvian set), lb converted. Warm-ups and undone rows do
 * not count. Null: none. Ported from mjh-leaderboard's lib/leaderboard.ts bestSetWork.
 */
export function bestSetWork(workouts: unknown, exId: string, o: { before: number, unit?: string }): number | null {
  if (!Array.isArray(workouts) || !exId) return null
  const beforeDay = dayOf(o.before)
  let best: number | null = null
  for (const w of workouts as Array<Record<string, unknown> | null>) {
    if (!w || typeof w !== 'object') continue
    const ts = typeof w.start === 'number' ? w.start : typeof w.end === 'number' ? w.end : null
    if (ts !== null ? ts >= o.before : !(typeof w.d === 'string' && w.d < beforeDay)) continue
    for (const e of (Array.isArray(w.entries) ? w.entries : []) as Array<Record<string, unknown> | null>) {
      if (!e || String(e.id) !== String(exId) || !Array.isArray(e.sets)) continue
      for (const st of e.sets as Array<Record<string, unknown> | null>) {
        if (!st || st.done !== true || st.warmup === true || st.phase === 'warmup') continue
        const reps = Number(st.r)
        const raw = Number(st.w)
        if (!(reps > 0) || !(raw > 0)) continue
        const work = reps * (o.unit === 'lb' ? raw * LB : raw)
        if (best === null || work > best) best = Math.round(work * 10) / 10
      }
    }
  }
  return best
}

/** The rotation board (lib/machine-rotation.ts board()) as the studio people for the session. */
export function studioOf<R extends { id: string, name: string, status: string }>(rows: R[] | null, me: { id: string, name: string }, stationOf?: (r: R) => { index: number, name: string } | null): StudioPerson[] {
  if (!rows || !rows.length) return [{ ref: me.id, name: me.name }]
  return rows.map(r => {
    const st = stationOf ? stationOf(r) : null
    return { ref: r.id, name: r.name, status: r.status, ...(st ? { station: st.name, stationIndex: st.index } : {}) }
  })
}

// ---------------------------------------------------------------------------------------------
// What a snapshot says

export const personOf = (s: Snapshot | null, key: string | null | undefined): TogetherPerson | null =>
  (s && key ? s.people.find(p => p.key === key) ?? null : null)
/** The studio person behind one of the host's refs (the rotation's id). */
export const keyOfRef = (s: Snapshot | null, ref: string | null | undefined): string | null =>
  (s && ref ? s.people.find(p => p.where === 'studio' && p.ref === ref && !p.gone)?.key ?? null : null)

/** A remote person whose turn it is, on their own phone: the prompt to press Start themselves. */
/**
 * The people let in to the studio, as the host's setup lists them (a chip each, kind 'partner'): first
 * name and unit only, cleaned, at most 5. Only the host's answer has them. A snapshot can only offer a
 * chip: what the host picks and starts is the host's own tap (it never changes a running rotation).
 */
export function joinersOf(s: Snapshot | null): Joiner[] {
  if (!s || s.role !== 'host' || s.ended || !Array.isArray(s.joiners)) return []
  const out: Joiner[] = []
  for (const j of s.joiners) {
    if (!j || typeof j.id !== 'string' || !j.id || j.id.length > 80 || out.some(x => x.id === j.id)) continue
    const name = typeof j.firstName === 'string' ? j.firstName.trim().slice(0, 40) : ''
    const heart = cleanJoinerHeart(j.heart)
    out.push({ id: j.id, firstName: name || 'Partner', unit: j.unit === 'lb' ? 'lb' : 'kg', ...(heart ? { heart } : {}) })
    if (out.length >= 5) break
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// A studio joiner's shared heart rate (owner, 2026-12-18). Their own phone sends it (createHeartShare
// below); the host's phone shows it for them when they are on the machine, exactly where the host's
// own heart rate goes (the live count, the TV, their set's bpm and zone). DISPLAY ONLY, like the rest.

/** How often a joiner's phone sends its reading. */
export const HEART_SHARE_MS = 5000
/** A reading older than this (on the phone that measured it, or as the host sees it) is not shown or sent. */
export const HEART_FRESH_MS = 20000
/** The joiner's own choice, "Share my heart rate", per signed-in person on this device ('1': on). Off by default. */
export const HEART_SHARE_KEY = 'mjh_together_heart_v1'

const intIn = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : NaN
  return n >= lo && n <= hi ? n : null
}
function cleanJoinerHeart(h: unknown): JoinerHeart | null {
  if (!h || typeof h !== 'object') return null
  const o = h as Record<string, unknown>
  const bpm = intIn(o.bpm, 30, 250)
  const age = intIn(o.age, 0, 3600000)
  if (bpm === null || age === null) return null
  const zone = intIn(o.zone, 1, 5)
  return { bpm, ...(zone !== null ? { zone } : {}), age }
}

/**
 * A studio joiner's heart rate as the host shows it now, or null: only theirs (by account id), only
 * while fresh. `serverNow`: the server's time on this device (the clock's offset), so the age keeps
 * counting between answers.
 */
export function joinerHeart(s: Snapshot | null, uid: string | null | undefined, serverNow: number): { bpm: number, zone: number | null } | null {
  if (!uid) return null
  const j = joinersOf(s).find(x => x.id === uid)
  if (!j?.heart || typeof s?.now !== 'number') return null
  const age = serverNow - (s.now - j.heart.age)
  if (!(age <= HEART_FRESH_MS)) return null
  return { bpm: j.heart.bpm, zone: j.heart.zone ?? null }
}

/** What a joiner's phone sends from its reading (`{ bpm, at }`, phone-workout.js liveHeartRate), or null when it is not fresh. */
export function heartToSend(reading: { bpm?: unknown, at?: unknown } | null | undefined, now: number, zoneOf: (bpm: number) => number | null): { bpm: number, zone?: number } | null {
  const bpm = intIn(reading?.bpm, 30, 250)
  const at = typeof reading?.at === 'number' ? reading.at : NaN
  if (bpm === null || !(now - at <= HEART_FRESH_MS) || at - now > 5000) return null
  const zone = intIn(zoneOf(bpm), 1, 5)
  return { bpm, ...(zone !== null ? { zone } : {}) }
}

/** The answers after which a joiner's phone stops sharing for that session: it is over, or they are not in the studio. */
export const heartStops = (e: unknown): boolean => ['no-session', 'ended', 'not-yours'].includes(codeOf(e))

/** `{ avg, max }` of the readings the host saw during a set (lib/heart-rate.js's shape), or null. */
export function hrOfReadings(list: number[]): { avg: number, max: number } | null {
  const ok = list.filter(b => Number.isFinite(b) && b >= 25 && b <= 250)
  if (!ok.length) return null
  return { avg: Math.round(ok.reduce((a, b) => a + b, 0) / ok.length), max: Math.round(Math.max(...ok)) }
}

export const yourTurn = (s: Snapshot | null): boolean => !!s && !s.ended && s.role === 'remote' && !!s.you && s.turn === s.you

/** Whoever lifts now (a live set), the turn holder first; null between sets. */
export function lifting(s: Snapshot | null): { person: TogetherPerson, live: TogetherLive } | null {
  if (!s) return null
  const keys = Object.keys(s.live || {})
  const k = keys.includes(s.turn ?? '') ? s.turn as string : keys[0]
  const person = personOf(s, k)
  const live = k ? s.live[k] : undefined
  return person && live ? { person, live } : null
}

// ---------------------------------------------------------------------------------------------
// The TV (lib/lift-camera.ts TvState.together; TrainerTVPlugin.swift). Strings only: the native
// side lays out the slots and decides nothing. Multi-view from the start: the lifter big, the coach
// tile when the coach camera is on (optional: absent, the strip closes up), the people at home as
// tiles; stacked on a vertical TV. Phase 1 has no video:
// each tile is a placeholder that phase 2 fills with a picture.

export type TvTileRole = 'lifter' | 'coach' | 'partner'
export interface TvTile { role: TvTileRole, name: string, note: string }
export interface TvBoardRow { rank: string, name: string, points: string, reps: string, moved: string, echo: string, heart: string, home: boolean }
export interface TvImprovedRow { rank: string, name: string, pct: string, sets: string, home: boolean }
/** Who's where: "Lea", "Station 2 · Bench" (or Vitruvian, Up next, At home). */
export interface TvWhere { name: string, at: string }
export interface TvTogether {
  /** lift: a set on this machine (the TV's own panel is the lifter tile); turn: someone at home lifts; board: between sets. */
  view: 'lift' | 'turn' | 'board'
  title: string
  sub: string
  turn: { name: string, big: string, of: string, line: string, kg: string, heart: { text: string, color: string | null } | null } | null
  tiles: TvTile[]
  heads: { name: string, points: string, reps: string, moved: string, echo: string, heart: string, work: string, improved: string, pct: string, sets: string }
  /** "Most work": the points board. */
  board: TvBoardRow[]
  /** "Most improved": against each person's own best. Landscape shows both side by side, a vertical TV stacks them. */
  improved: TvImprovedRow[]
  /** The shared circuit clock (the TV counts to `endsAt` by itself), or null. */
  clock: TvClock | null
  /** Who's where, from the studio rotation (the host publishes it on every change) and the people at home. */
  where: TvWhere[]
}

export interface TvWords {
  t: (s: string, ...a: Array<string | number>) => string
  /** kg (both cables) in the viewer's unit, e.g. "1 240 kg". */
  fmtLoad: (kg: number) => string
  /** kg per cable in the viewer's unit with its word, e.g. "12.5 kg per cable". */
  fmtPerCable: (kg: number) => string
  modeName: (m: string) => string
  zoneColor: (z: number) => string | null
}

/** The class line. With the clock running, its round is the clock's (one source of truth). */
export function classLine(c: TogetherClass | null, t: TvWords['t'], clock?: TvClock | null): string {
  if (!c) return ''
  const parts = [c.name]
  if (c.parts > 1) parts.push(t('Circuit {0} of {1}', c.part, c.parts))
  if (clock) { if (clock.round) parts.push(clock.round) } else if (c.round > 0) parts.push(t('Round {0} of {1}', c.round, c.rounds))
  return parts.join(' · ')
}

/**
 * Who's where, from what this viewer may see (names already anonymised by the server): the studio
 * people by the rotation's status and station, then the people at home. Done and gone left out.
 */
export function whereRows(s: Snapshot | null, t: TvWords['t']): TvWhere[] {
  if (!s || isWaiting(s)) return []
  return s.people.filter(p => !p.gone && p.status !== 'done').map(p => ({
    name: displayName(p, t),
    at: p.where === 'remote' ? t('At home')
      : p.status === 'on' ? 'Vitruvian'
      : p.station ? t('Station {0} · {1}', (p.stationIndex ?? 0) + 1, p.station)
      : p.status === 'next' ? t('Up next') : t('Waiting for the machine'),
  }))
}

/** "+12 %", "−4 %", "0 %", or "" with no set. */
export const fmtPct = (p: number | null | undefined): string => (typeof p !== 'number' ? '' : p > 0 ? `+${p} %` : p < 0 ? `−${-p} %` : '0 %')

export function boardRows(s: Snapshot | null, w: Pick<TvWords, 'fmtLoad' | 't'>): TvBoardRow[] {
  return (s?.board || []).map(r => ({
    rank: String(r.rank), name: displayName(r, w.t), points: String(r.points), reps: String(r.reps),
    moved: r.movedKg ? w.fmtLoad(r.movedKg) : '', echo: r.echoPeakKg ? w.fmtLoad(r.echoPeakKg) : '',
    heart: r.heartPoints ? String(r.heartPoints) : '', home: r.where === 'remote',
  }))
}

export function improvedRows(s: Snapshot | null, w: Pick<TvWords, 't'>): TvImprovedRow[] {
  return (s?.improved || []).map(r => ({
    rank: r.improvedPct === null ? '' : String(r.rank), name: displayName(r, w.t), pct: fmtPct(r.improvedPct), sets: String(r.sets), home: r.where === 'remote',
  }))
}

/**
 * The TV's together part, or null with no session. `localLifting`: a countdown or a set runs on this
 * device's machine (the TV's own panel then shows it big). `coach`: the coach tile's name, or null
 * for no coach tile: the coach (back) camera is a toggle, off by default (owner, 2026-12-11), and
 * with it off only the lifter camera runs, so the tile is not there and the strip closes up.
 */
export function tvTogether(s: Snapshot | null, o: { localLifting: boolean, coach: string | null, offset?: { offset: number }, serverNow?: number }, w: TvWords): TvTogether | null {
  if (!s || s.ended || isWaiting(s)) return null
  const { t } = w
  const clock = s.clock && o.offset && typeof o.serverNow === 'number' ? tvClock(s.clock, o.offset, o.serverNow, t) : null
  const now = lifting(s)
  const remoteNow = now && now.person.where === 'remote' ? now : null
  const view: TvTogether['view'] = o.localLifting ? 'lift' : remoteNow ? 'turn' : 'board'
  const up = personOf(s, s.turn)
  const big = view === 'turn' ? remoteNow?.person.key : null
  const homeTiles: TvTile[] = s.people.filter(p => p.where === 'remote' && !p.gone && p.key !== big).map(p => {
    const l = s.live[p.key]
    return { role: 'partner', name: displayName(p, t), note: l ? t('Reps {0}', l.reps) : s.turn === p.key ? t('Up next') : t('At home') }
  })
  let turn: TvTogether['turn'] = null
  if (remoteNow && view === 'turn') {
    const l = remoteNow.live
    const color = l.zone ? w.zoneColor(l.zone) : null
    turn = {
      name: displayName(remoteNow.person, t),
      big: String(l.reps),
      of: l.of ? `/ ${l.of}` : '',
      line: l.phase === 'countdown' ? t('Get ready') : l.warmup ? t('Form check') : t('Reps'),
      kg: [l.kgPerCable ? w.fmtPerCable(l.kgPerCable) : '', l.mode ? w.modeName(l.mode) : ''].filter(Boolean).join(' · '),
      heart: l.bpm ? { text: `♥ ${l.bpm}`, color } : null,
    }
  }
  return {
    view,
    title: view === 'turn' && turn ? t('{0}’s turn', turn.name) : view === 'board' ? t('Leaderboard') : '',
    sub: [classLine(s.cls, t, clock), view === 'board' && up ? t('Up next: {0}', displayName(up, t)) : ''].filter(Boolean).join(' · '),
    turn,
    tiles: [
      ...(view === 'turn' && turn ? [{ role: 'lifter' as const, name: turn.name, note: t('Video comes in the next update') }] : []),
      ...(o.coach ? [{ role: 'coach' as const, name: o.coach, note: t('Coach') }] : []),
      ...homeTiles,
    ],
    heads: { name: t('Name'), points: t('Points'), reps: t('Reps'), moved: t('Moved'), echo: t('Echo peak'), heart: t('Heart'), work: t('Most work'), improved: t('Most improved'), pct: t('vs your best'), sets: t('Sets') },
    board: boardRows(s, w),
    improved: improvedRows(s, w),
    clock,
    where: whereRows(s, t),
  }
}
