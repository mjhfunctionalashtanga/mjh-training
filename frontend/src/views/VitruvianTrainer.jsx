// "Vitruvian trainer": the screen that drives a Vitruvian machine (docs/dev/vitruvian.md).
// Pick an exercise, a mode and a weight, start a set after a 3-2-1 countdown, watch the reps count
// live, STOP unloads. A finished set lands in the history of whoever lifted it.
//
// The only file outside lib/vitruvian that imports the control door, control.ts, and nothing else
// from the folder (gate.test.js). Shown only when ALL hold: the build flag, Web Bluetooth, and a
// fresh /api/me answer saying admin or "May use the Vitruvian" (asked again every 30 s and whenever
// the page comes back; losing it stops the set, disconnects and empties the screen). No Bluetooth
// is touched before Connect.
//
// Who may do what (decided by the pass, control.ts): an admin sets the cap and has coach mode
// (members from GET /api/trainer/tv/members, sets saved into their history); anyone the gate lets
// in may train together: a partner session friends join from their own phone, or guests. Partner
// and group sessions rotate the ONE machine (lib/machine-rotation.ts, components/VitruvianTogether.jsx);
// every set still goes through the full safety flow below, with the 5 kg first set per person per
// machine.
//
// Safety on this screen (the rules themselves live in the session and are tested there):
// STOP is always on screen, and the space bar and Escape stop too; Start runs a cancellable
// countdown and never starts by itself; hiding or closing the page stops and disconnects; a
// reconnect starts idle; weights over the cap are refused before anything is encoded.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useWakeLock } from '../lib/wakelock.js'
import { exerciseNameText } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { cleanCircuit } from '../lib/circuit.js'
import { buildLoggedWorkout, appendLoggedWorkout } from '../lib/log-workout.js'
import {
  newRotation, onMachine, upNext, setStarted, setFinished, setCancelled, skip, adjust, markStation, stationDone, finished,
  board, removePerson, startingKg, lastTopW, slotMatches, routinesWith, stationWorkout,
} from '../lib/machine-rotation.ts'
import { Button, Row, Section, Segmented, Stepper } from '../components/ui.jsx'
import { TogetherSetup, RotationBoard, TOGETHER_CSS } from '../components/VitruvianTogether.jsx'
import {
  controlGate, gateStillHolds, openControlLink, createTrainerSession, trainerPlan, bindControlLifecycle,
  loadTrainerSettings, saveCap, recordLoadedSet, setCapFor, lifterHasRun, effectiveSettings, passIsAdmin, coachTools, partnerTools,
  setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome,
  cleanVitruvianSettings, vitruvianEnabled, bluetoothAvailable,
  TRAINER_MODES, ECHO_LEVELS, DEFAULT_EXERCISE_ID, CAP_BOUNDS, KG_STEP, LIVE_STEP_KG, ECHO_ECC_MAX,
} from '../lib/vitruvian/control.ts'

const GATE_RECHECK_MS = 30_000
const COUNTDOWN_FROM = 3
const PARTNER_POLL_MS = 4000
const OUTBOX_TICK_MS = 5000
const MODE_NAMES = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', eccentricOnly: 'Eccentric', echo: 'Echo' }
const LEVEL_NAMES = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }
/** Set ends that log on their own; the safety stops offer a button instead. */
const AUTO_LOG = new Set(['complete', 'user', 'stall'])

/** The gate: renders nothing until the server says so, and nothing ever otherwise. */
export default function VitruvianTrainer() {
  const [pass, setPass] = useState(null)
  useEffect(() => {
    if (!vitruvianEnabled() || !bluetoothAvailable()) return
    let live = true
    controlGate(() => api('/api/me')).then(p => { if (live) setPass(p) }, () => {})
    return () => { live = false }
  }, [])
  if (!pass) return null
  return <Trainer pass={pass} onGateLost={() => setPass(null)} />
}

const fmtKg = v => (Math.round(v * 10) / 10).toString()
const pct = f => (typeof f === 'number' ? Math.round(f * 100) : null)
const secs = ms => (Math.round(ms / 100) / 10).toFixed(1)
const newId = () => `vt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

function RangeBar({ label, fraction }) {
  const p = pct(fraction)
  return <div className="vt-range" data-range={label}>
    <span className="vt-range-l">{label}</span>
    <span className="vt-range-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? undefined}>
      <span className="vt-range-fill" style={{ width: `${p ?? 0}%` }} />
    </span>
    <span className="vt-range-v">{p === null ? '–' : `${p}%`}</span>
  </div>
}

/** The newest logged top weight of an exercise in one's own history (both cables together, profile unit). */
function ownTopW(workouts, exId) {
  for (let i = (workouts || []).length - 1; i >= 0; i--) {
    const e = (workouts[i]?.entries || []).find(x => String(x?.id) === String(exId))
    const w = e ? Math.max(0, ...(e.sets || []).filter(s => s?.done).map(s => Number(s.w) || 0)) : 0
    if (w > 0) return w
  }
  return null
}

/** The first routine slot of `exId` carrying runnable Vitruvian settings, with where it is. */
function slotSettings(routines, exId) {
  for (const rt of routines || []) {
    const ex = rt?.ex || []
    for (let i = 0; i < ex.length; i++) {
      if (String(ex[i]?.id) !== String(exId)) continue
      const v = cleanVitruvianSettings(ex[i]?.vitruvian)
      if (v && TRAINER_MODES.includes(v.mode) && !v.justLift) return { v, routineId: rt.id, slot: i }
    }
  }
  return null
}

function Trainer({ pass, onGateLost }) {
  const update = useStore(s => s.update)
  const routines = useStore(s => s.S.routines)
  const toast = msg => { try { useUI.getState().toast(msg) } catch { /* no toast host */ } }
  const isAdmin = passIsAdmin(pass)
  const coach = useMemo(() => coachTools(pass, api), [pass])
  const partnerApi = useMemo(() => partnerTools(pass, api), [pass])
  const linkRef = useRef(null)
  const sessionRef = useRef(null)
  const countdownRef = useRef(null)
  const [settings, setSettings] = useState(() => loadTrainerSettings())
  const [linkState, setLinkState] = useState('idle')
  const [device, setDevice] = useState('')
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState('disconnected')
  const [alarm, setAlarm] = useState(null)
  // Your own set, when nobody else is training.
  const [exId, setExId] = useState(DEFAULT_EXERCISE_ID)
  const [mode, setMode] = useState('oldSchool')
  const [kg, setKg] = useState(5)
  const [reps, setReps] = useState(10)
  const [echoLevel, setEchoLevel] = useState('hard')
  const [ecc, setEcc] = useState(75)
  /** The routine slot your settings came from: the only slot "Save" writes to. */
  const [fromSlot, setFromSlot] = useState(null)
  const [countdown, setCountdown] = useState(null)
  const [count, setCount] = useState({ warmup: 0, working: 0, target: 0, source: 'position' })
  const [live, setLive] = useState(null)
  const [loadedKg, setLoadedKg] = useState(null)
  const [last, setLast] = useState(null)
  const [problem, setProblem] = useState('')
  // Training together
  const [rot, setRot] = useState(null)
  const rotRef = useRef(null)
  rotRef.current = rot
  const [members, setMembers] = useState(null)
  const [partner, setPartner] = useState(null)
  const partnerRef = useRef(null)
  partnerRef.current = partner
  const [guests, setGuests] = useState([])
  const [picked, setPicked] = useState([])
  const [pattern, setPattern] = useState('partner')
  const [setsEach, setSetsEach] = useState(3)
  const [circuitId, setCircuitId] = useState('')
  const [setupProblem, setSetupProblem] = useState('')
  const [lines, setLines] = useState([])
  const [waiting, setWaiting] = useState(0)
  const peopleData = useRef(new Map())
  const outbox = useRef([])
  const stationLogged = useRef(new Set())
  const pendingRef = useRef(null)
  const connected = linkState === 'connected' && !!sessionRef.current
  const running = state === 'running' || state === 'starting'
  useWakeLock(connected)

  const user = useStore(s => s.user)
  const meId = user?.id || 'me'
  const eff = effectiveSettings(pass, settings)
  const cur = rot ? onMachine(rot) : null
  const lifterId = cur ? cur.id : meId
  const val = cur ? cur.choice : { exId, mode, kgPerCable: kg, reps, echoLevel, eccentricPct: ecc }
  const cap = setCapFor(eff, device, lifterId)
  const firstSet = !!device && !lifterHasRun(eff, device, lifterId)
  const say = (text, kind = 'info') => setLines(ls => [...ls.slice(-4), { id: Math.random(), text, kind }])

  /** One change to the settings of whoever is on (you, when nobody else trains). */
  const patch = p => {
    const c = rotRef.current ? onMachine(rotRef.current) : null
    if (c) { setRot(r => adjust(r, c.id, p)); return }
    if ('exId' in p) setExId(p.exId)
    if ('mode' in p) setMode(p.mode)
    if ('kgPerCable' in p) setKg(p.kgPerCable)
    if ('reps' in p) setReps(p.reps)
    if ('echoLevel' in p) setEchoLevel(p.echoLevel)
    if ('eccentricPct' in p) setEcc(p.eccentricPct)
    if ('exId' in p && !('routineId' in p)) setFromSlot(null)
    if ('routineId' in p) setFromSlot(p.routineId ? { routineId: p.routineId, slot: p.slot } : null)
  }

  // ---------------------------------------------------------------------------------------------
  // STOP: first thing, from anywhere. Cancels a countdown; sends the release whatever the state.

  const stop = () => {
    if (countdownRef.current) {
      clearInterval(countdownRef.current.timer); countdownRef.current = null; setCountdown(null)
      if (rotRef.current) setRot(r => setCancelled(r))
    }
    sessionRef.current?.cancelConfirmation()
    const s = sessionRef.current
    if (s && linkRef.current?.connected) void s.stop('user')
  }
  const stopRef = useRef(stop)
  stopRef.current = stop

  useEffect(() => {
    const typing = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    const down = e => {
      if (e.key !== ' ' && e.key !== 'Escape' && e.code !== 'Space') return
      // Space on a focused button would click it on keyup: never while anything can be loaded.
      if (!typing(e.target) || countdownRef.current || sessionRef.current?.state === 'running') e.preventDefault()
      stopRef.current()
    }
    const up = e => { if ((e.key === ' ' || e.code === 'Space') && !typing(e.target)) e.preventDefault() }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true) }
  }, [])

  // ---------------------------------------------------------------------------------------------
  // Connect, the session, leaving

  const dropSession = () => {
    if (countdownRef.current) { clearInterval(countdownRef.current.timer); countdownRef.current = null }
    setCountdown(null)
    sessionRef.current = null
    setState('disconnected')
    setLive(null)
    setLoadedKg(null)
    if (rotRef.current) setRot(r => setCancelled(r))
  }

  const connect = async () => {
    if (busy || connected) return
    setBusy(true)
    setProblem('')
    try {
      const st = loadTrainerSettings()
      setSettings(st)
      if (!linkRef.current) {
        linkRef.current = openControlLink(pass, {
          capKg: st.capKg,
          onEvent: e => {
            if (e.kind === 'state') setLinkState(e.state)
            if (e.kind === 'device') setDevice(e.name)
            if (e.kind === 'state' && e.state === 'disconnected') dropSession()
          },
        })
      }
      await linkRef.current.connect()
      const s = createTrainerSession(pass, linkRef.current, st)
      s.on('state', setState)
      s.on('alarm', a => setAlarm(a))
      s.on('reps', r => setCount(r))
      s.on('live', l => { setLive(l); setLoadedKg(l.kgPerCable) })
      s.on('finished', r => onFinished(r))
      sessionRef.current = s
      setState(s.state)
      setLinkState('connected')
      // workoutmachineappfree's connect sequence: 0A 00 00 00, 50 ms, the init preset.
      await s.initialize()
    } catch (e) {
      setProblem(e?.message || String(e))
    } finally { setBusy(false) }
  }

  const disconnect = async () => {
    const s = sessionRef.current
    if (s) await s.shutdown('user')
    else await linkRef.current?.disconnect()
    dropSession()
  }

  // Page hidden, frozen or closed: stop when the link is up, then disconnect (session rule).
  useEffect(() => {
    if (!connected) return
    return bindControlLifecycle(sessionRef.current, () => dropSession())
  }, [connected])

  // Leaving the screen: the same, and a countdown in progress never fires.
  const clearCountdown = () => { if (countdownRef.current) { clearInterval(countdownRef.current.timer); countdownRef.current = null } }
  useEffect(() => () => { clearCountdown(); void (sessionRef.current ? sessionRef.current.shutdown('user') : linkRef.current?.disconnect()) }, [])

  // The gate, asked again: every 30 s while connected, and when the page comes back.
  useEffect(() => {
    let live = true
    const check = async () => {
      const ok = await gateStillHolds(pass, () => api('/api/me'))
      if (ok || !live) return
      clearCountdown()
      sessionRef.current?.cancelConfirmation()
      if (sessionRef.current) await sessionRef.current.shutdown('gate-lost')
      else await linkRef.current?.disconnect()
      onGateLost()
    }
    const iv = setInterval(check, GATE_RECHECK_MS)
    const onVis = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { live = false; clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
  }, [pass])

  // ---------------------------------------------------------------------------------------------
  // A set

  const start = () => {
    const s = sessionRef.current
    if (!s || !connected || running || countdownRef.current) return
    const r0 = rotRef.current
    const who = r0 ? onMachine(r0) : null
    if (r0 && !who) return
    setAlarm(null)
    setLast(null)
    const lifter = who ? { id: who.id, name: who.name } : { id: meId, name: user?.name || t('Me') }
    const r = trainerPlan({ lifterId: lifter.id, lifterName: lifter.name, mode: val.mode, reps: val.reps, kgPerCable: val.kgPerCable, echoLevel: val.echoLevel, eccentricPct: val.eccentricPct }, eff, device)
    if (r.errors) {
      setProblem(r.errors[0] === 'echo-first-set' ? t('The first set on a machine is Old School at 5 kg per cable or less. Echo comes after.')
        : t('That is over the limit for this set: {0} kg per cable.', fmtKg(cap)))
      return
    }
    let c
    // Checked against every limit here, before a frame exists; nothing is sent yet.
    try { c = s.prepareSet(r.plan) } catch (e) { setProblem(e?.message || String(e)); return }
    setProblem('')
    // Who this set is for, and the id its workout keeps through every retry.
    pendingRef.current = {
      who: who ? { id: who.id, name: who.name, kind: who.kind, unit: who.unit } : { id: meId, name: lifter.name, kind: 'me', unit: 'kg' },
      exId: val.exId, routineId: who ? who.choice.routineId ?? null : fromSlot?.routineId ?? null, workoutId: newId(),
    }
    if (r0) setRot(x => setStarted(x))
    let n = COUNTDOWN_FROM
    setCountdown(n)
    const timer = setInterval(() => {
      n--
      if (n > 0) { setCountdown(n); return }
      clearInterval(timer)
      countdownRef.current = null
      setCountdown(null)
      if (!s.confirm(c)) { setProblem(t('The set was cancelled.')); if (rotRef.current) setRot(x => setCancelled(x)); return }
      setCount({ warmup: 0, working: 0, target: c.reps, source: 'position' })
      setLive(null)
      setLoadedKg(c.kgPerCable)
      s.startSet(c).then(() => {
        if (s.state === 'running') setSettings(recordLoadedSet(device, lifter.id))
      }, e => { setProblem(e?.message || String(e)); if (rotRef.current) setRot(x => setCancelled(x)) })
    }, 1000)
    countdownRef.current = { timer }
  }

  const cancelCountdown = () => stop()

  const changeLive = async next => {
    const s = sessionRef.current
    if (!s) return
    try { await s.changeWeight(next); setLoadedKg(next) } catch (e) { setProblem(e?.message || String(e)) }
  }

  // ---------------------------------------------------------------------------------------------
  // Logging: your own history, a coached member's, a friend's in a partner session; guests not at all

  /** Into the signed-in person's own history (this device's state, synced as usual). */
  const logOwn = r => {
    const now = Date.now()
    const input = setLogInput(r, r.exId, now)
    if (!input) return false
    const S = useStore.getState().S
    const built = buildLoggedWorkout(S, input, { now })
    if (built.problems) { setProblem(t('Could not log this set.')); return false }
    markLoggedWorkout(built.workout, settingsOfResult(r))
    update(st => { appendLoggedWorkout(st, built, { now, allowDuplicate: true }) })
    toast(t('Set logged'))
    return true
  }

  /** Sends one item to someone else's history; what happens on each answer is logOutcome's. */
  const deliver = item => {
    item.send().then(() => {
      outbox.current = outbox.current.filter(x => x !== item)
      setWaiting(outbox.current.length)
      say(t('Saved for {0}', item.name), 'ok')
    }, e => {
      const o = logOutcome(e)
      outbox.current = outbox.current.filter(x => x !== item)
      if (o.kind === 'retry') { item.nextAt = Date.now() + (o.retryAfterSec || 30) * 1000; outbox.current.push(item) }
      else if (o.kind === 'own') { if (item.own && item.own()) say(t('Logging for {0} is off, so this set went into your own history.', item.name), 'warn'); else say(t('Not saved for {0}.', item.name), 'bad') }
      else {
        say(t('Not saved for {0}.', item.name), 'bad')
        if (o.code === 'not-shared' && rotRef.current) setRot(r => removePerson(r, item.personId))
      }
      setWaiting(outbox.current.length)
    })
  }
  // Waiting items go again with the SAME workout id, so a retry never files a set twice.
  useEffect(() => {
    const iv = setInterval(() => {
      const due = outbox.current.filter(x => x.nextAt <= Date.now())
      for (const item of due) { item.nextAt = Infinity; deliver(item) }
    }, OUTBOX_TICK_MS)
    return () => clearInterval(iv)
  }, [])

  const sendFor = (who, workout, own) => {
    let send = null
    if (who.kind === 'member' && coach) send = () => coach.log(who.id, workout)
    else if (who.kind === 'partner' && partnerApi && partnerRef.current) { const sid = partnerRef.current.id; send = () => partnerApi.log(sid, who.id, workout) }
    if (!send) { say(t('Not saved for {0}.', who.name), 'bad'); return false }
    const item = { send, own, name: who.name, personId: who.id, nextAt: Infinity }
    outbox.current.push(item)
    setWaiting(outbox.current.length)
    deliver(item)
    return true
  }

  /** Files a finished set for the person it was for. True when it was filed (or is on its way). */
  const fileSet = (res, p) => {
    const who = p?.who || { id: meId, name: user?.name || t('Me'), kind: 'me', unit: 'kg' }
    if (who.kind === 'me') return logOwn(res)
    if (who.kind === 'guest') { say(t('Guest sets are not saved. Make an account to keep these.'), 'info'); return false }
    const workout = remoteWorkoutOf(res, { id: p.workoutId, exerciseId: res.exId, unit: who.unit, routineId: p.routineId })
    if (!workout) return false
    // Coach mode only: a member whose switch is off gets the set kept in the coach's own history.
    return sendFor(who, workout, who.kind === 'member' ? () => logOwn(res) : null)
  }

  const exRef = useRef(exId)
  exRef.current = val.exId
  const onFinished = r => {
    const p = pendingRef.current
    pendingRef.current = null
    const res = { ...r, exId: p?.exId ?? exRef.current, logged: false, pending: p }
    if (AUTO_LOG.has(r.reason) && r.working >= 1) res.logged = fileSet(res, p)
    if (rotRef.current) setRot(x => setFinished(x, { reps: r.working, kgPerCable: r.kgPerCable }))
    setLast(res)
  }

  const logLast = () => { if (last && !last.logged && fileSet(last, last.pending)) setLast({ ...last, logged: true }) }

  // ---------------------------------------------------------------------------------------------
  // Settings from and to ONE routine slot (the shared shape, any device can run it)

  const planned = (routines || []).flatMap(rt => (rt?.ex || []).map((e, i) => ({ rt, e, i })))
    .filter(x => cleanVitruvianSettings(x.e?.vitruvian) && TRAINER_MODES.includes(x.e.vitruvian.mode) && !x.e.vitruvian.justLift)
  const usePlanned = ({ rt, e, i }) => {
    const v = cleanVitruvianSettings(e.vitruvian)
    patch({ exId: e.id, mode: v.mode, reps: v.reps, routineId: rt.id, slot: i, ...(v.mode === 'echo' ? { echoLevel: v.echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v.eccentricPct) } : { kgPerCable: v.kgPerCable }) })
  }
  // A coached member's own routine slots (single coached member): their settings, never saved back.
  const memberSlots = cur && cur.kind === 'member' ? (peopleData.current.get(cur.id)?.routines || []).flatMap(rt => (rt?.ex || []).map((e, i) => ({ rt, e, i })))
    .filter(x => cleanVitruvianSettings(x.e?.vitruvian) && TRAINER_MODES.includes(x.e.vitruvian.mode) && !x.e.vitruvian.justLift) : []
  const nameOf = (id, who = cur) => (who && peopleData.current.get(who.id)?.exNames?.[id]) || exerciseNameText(exOr(id))

  const saveSlot = (routineId, slot) => {
    const v = cleanVitruvianSettings(mode === 'echo' ? { mode, reps, echoLevel, eccentricPct: ecc } : { mode, reps, kgPerCable: kg })
    if (!v || !slotMatches(useStore.getState().S.routines, routineId, slot, exId)) { toast(t('No routine has this exercise yet.')); return }
    let name = ''
    update(st => {
      const rt = (st.routines || []).find(r => r?.id === routineId)
      if (rt && rt.ex?.[slot] && String(rt.ex[slot].id) === String(exId)) { rt.ex[slot].vitruvian = { ...v }; name = rt.name || '' }
    })
    setFromSlot({ routineId, slot })
    toast(t('Saved on {0}', name))
  }
  // Your own set only: never onto your routines for someone else's.
  const canSave = !rot || (cur && cur.kind === 'me' && rot.pattern === 'single')
  const saveTargets = fromSlot && slotMatches(routines, fromSlot.routineId, fromSlot.slot, exId)
    ? [{ routineId: fromSlot.routineId, slot: fromSlot.slot, name: (routines || []).find(r => r?.id === fromSlot.routineId)?.name || '' }]
    : routinesWith(routines, exId)

  const pickExercise = () => {
    import('../sheets.jsx').then(m => {
      const picker = m.exercisePicker(ex => { picker?.close?.(); patch({ exId: ex.id }) }, { title: t('Exercise') })
    }, () => {})
  }

  const saveAdminCap = v => {
    try { setSettings(saveCap(pass, v)) } catch { /* the stepper keeps it in range; non-admins never see it */ }
  }

  // ---------------------------------------------------------------------------------------------
  // Training together: who, how, and the rotation

  const meCand = { id: meId, name: t('Me'), kind: 'me', unit: useStore.getState().S.unit === 'lb' ? 'lb' : 'kg' }
  const candidates = [
    meCand,
    ...(members || []).map(m => ({ id: m.id, name: m.firstName, kind: 'member', unit: m.unit === 'lb' ? 'lb' : 'kg' })),
    ...(partner?.people || []).map(p => ({ id: p.id, name: p.firstName, kind: 'partner', unit: p.unit === 'lb' ? 'lb' : 'kg' })),
    ...guests,
  ]
  const circuits = (routines || []).filter(rt => (rt?.ex || []).some(e => cleanCircuit(e?.sgCircuit))).map(rt => ({ id: rt.id, name: rt.name || '' }))

  const loadMembers = async () => {
    if (!coach) return
    try {
      const r = await coach.members(localDay())
      const list = Array.isArray(r?.members) ? r.members : []
      for (const m of list) peopleData.current.set(m.id, { routines: m.routines, workouts: m.workouts, exNames: m.exNames || {} })
      setMembers(list)
      if (!list.length) setSetupProblem(t('Nobody is connected to you as their coach yet.'))
    } catch (e) {
      setSetupProblem(e?.data?.code === 'trainers-off' || e?.status === 404 ? t('Coach mode needs trainers switched on, and you as a trainer.') : (e?.message || String(e)))
    }
  }

  const startPartner = async () => {
    if (!partnerApi) return
    try { setPartner(await partnerApi.create()) } catch (e) { setSetupProblem(e?.message || String(e)) }
  }
  const endPartner = async () => {
    const p = partner
    setPartner(null)
    setPicked(ids => ids.filter(id => !(p?.people || []).some(x => x.id === id)))
    if (p && partnerApi) { try { await partnerApi.end(p.id) } catch { /* it ends by itself within 3 h */ } }
  }
  // Who joined: asked while the session is open.
  useEffect(() => {
    if (!partner?.id || !partnerApi) return
    const iv = setInterval(async () => {
      try { const p = await partnerApi.get(partner.id); setPartner(x => (x && x.id === p.id ? p : x)) } catch { /* next time */ }
    }, PARTNER_POLL_MS)
    return () => clearInterval(iv)
  }, [partner?.id])

  const addGuest = () => {
    const n = guests.length + 1
    const g = { id: `guest:${Date.now().toString(36)}${n}`, name: t('Guest {0}', n), kind: 'guest', unit: 'kg' }
    setGuests(gs => [...gs, g])
    setPicked(ids => (ids.length < 6 ? [...ids, g.id] : ids))
  }
  const toggle = id => setPicked(ids => (ids.includes(id) ? ids.filter(x => x !== id) : ids.length < 6 ? [...ids, id] : ids))

  /** A person's starting settings for `exId`: their own routine slot, else their last top weight, else 5 kg; within their cap. */
  const choiceFor = c => {
    const data = c.kind === 'me' ? { routines, workouts: null } : peopleData.current.get(c.id) || {}
    const own = slotSettings(data.routines, exId)
    const top = c.kind === 'me' ? ownTopW(useStore.getState().S.workouts, exId) : lastTopW(data.workouts, exId)
    const v = own?.v
    const kgStart = startingKg({ slotKg: v?.kgPerCable ?? null, lastTopW: top, unit: c.unit, cap: setCapFor(eff, device, c.id) })
    return {
      exId, mode: v ? v.mode : mode, reps: v?.reps ?? reps, kgPerCable: kgStart, echoLevel: v?.echoLevel ?? echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v?.eccentricPct ?? ecc),
      // Only your own slot is ever a place to save to.
      routineId: c.kind === 'me' ? own?.routineId ?? null : null, slot: c.kind === 'me' ? own?.slot ?? null : null,
    }
  }

  const startTogether = () => {
    setSetupProblem('')
    const people = picked.map(id => candidates.find(c => c.id === id)).filter(Boolean)
    if (!people.length) return
    const pat = people.length === 1 ? 'single' : pattern
    let stations = []
    let circuitName = ''
    if (pat === 'group') {
      const rt = (routines || []).find(r => r?.id === circuitId) || (routines || []).find(r => r?.id === circuits[0]?.id)
      if (!rt) { setSetupProblem(t('A group circuit takes its other stations from one of your circuit routines. Make one first.')); return }
      circuitName = rt.name || ''
      stations = (rt.ex || []).filter(e => e?.id != null && String(e.id) !== String(exId)).map(e => ({ id: String(e.id), reps: Number(e.reps) || Number(e.repsMax) || Number(e.repsMin) || 0, sec: Number(e.sec) || 0 }))
      peopleData.current.set('__circuit', { name: circuitName, routineId: rt.id })
    }
    try {
      setRot(newRotation({ pattern: pat, people: people.map(c => ({ id: c.id, name: c.name, kind: c.kind, unit: c.unit, choice: choiceFor(c) })), setsEach, stations }))
      stationLogged.current = new Set()
    } catch (e) { setSetupProblem(e?.message || String(e)) }
  }
  const endTogether = () => { setRot(null); setLast(null) }

  /** A ticked station is logged for that person, once per round and station. */
  const mark = (personId, idx) => {
    const r = rotRef.current
    if (!r) return
    const p = r.people.find(x => x.id === personId)
    if (!p) return
    const was = stationDone(p, idx)
    setRot(x => markStation(x, personId, idx))
    const key = `${personId}|${p.rounds}|${idx}`
    if (was || stationLogged.current.has(key)) return
    stationLogged.current.add(key)
    const station = r.stations[idx]
    const circuit = peopleData.current.get('__circuit') || {}
    const at = Date.now()
    if (p.kind === 'guest') return
    if (p.kind === 'me') {
      const S = useStore.getState().S
      const input = { date: localDay(), unit: S.unit === 'lb' ? 'lb' : 'kg', durationMin: 1, name: circuit.name || 'Circuit', note: '',
        exercises: [{ exercise: station.id, sets: [station.reps > 0 ? { reps: station.reps } : { seconds: station.sec }] }] }
      const built = !(station.reps > 0 || station.sec > 0) ? { problems: ['nothing to log'] } : buildLoggedWorkout(S, input, { now: at })
      if (built.problems) { say(t('Not saved for {0}.', p.name), 'bad'); return }
      update(st => { appendLoggedWorkout(st, built, { now: at, allowDuplicate: true }) })
      return
    }
    const data = peopleData.current.get(p.id) || {}
    const slot = (data.routines || []).flatMap(rt => rt?.ex || []).find(e => String(e?.id) === station.id)
    const w = Number(slot?.w ?? slot?.weight) || 0
    const workout = stationWorkout({ id: newId(), station, w, name: circuit.name || 'Circuit', at })
    if (workout) sendFor(p, workout, null)
    else say(t('Not saved for {0}.', p.name), 'bad')
  }

  // ---------------------------------------------------------------------------------------------

  const exName = nameOf(val.exId)
  const inWarmup = running && sessionRef.current?.inWarmup
  const stateText = connected ? t('Connected') : linkState === 'connecting' ? t('Connecting…') : t('Not connected')
  const target = count.target || val.reps
  const describe = p => (p.choice.mode === 'echo' ? `${p.choice.reps} × ${MODE_NAMES.echo}` : `${p.choice.reps} × ${fmtKg(p.choice.kgPerCable)} kg/cable, ${MODE_NAMES[p.choice.mode] || p.choice.mode}`)
  const next = rot ? upNext(rot) : null
  const together = rot && rot.pattern !== 'single'

  return <div className="narrow vt" data-vitruvian-trainer>
    <style>{CSS + TOGETHER_CSS}</style>
    <div className="hdr"><h1 style={{ margin: 0 }}>{t('Vitruvian trainer')}</h1></div>

    <div className="vt-status">
      <span className={'vt-dot' + (connected ? ' on' : '')} aria-hidden="true" />
      <b>{stateText}</b>{device && <span className="sub"> · {device}</span>}
      {connected
        ? <Button size="small" onClick={disconnect} disabled={running}>{t('Disconnect')}</Button>
        : <Button variant="primary" size="small" onClick={connect} disabled={busy} data-connect>{busy ? t('Connecting…') : t('Connect')}</Button>}
    </div>

    {alarm && <div role="alert" className="vt-alarm" data-alarm={alarm.kind}>
      <b>{alarm.kind === 'status-bit' ? t('The machine raised a warning. The set was stopped.') : alarm.kind === 'telemetry-lost' ? t('No readings from the machine. Stop sent.') : alarm.kind === 'release-not-delivered' ? t('The stop did not reach the machine. Press STOP again and check the machine by hand.') : alarm.kind === 'link-lost-during-set' ? t('The connection dropped during a set. Check the machine by hand before anyone lifts.') : t('The connection to the machine dropped.')}</b>
      {alarm.bits && <span className="vt-mono"> {alarm.bits.join(' + ')}</span>}
      <button className="vt-x" onClick={() => setAlarm(null)} aria-label={t('Dismiss')}>×</button>
    </div>}
    {problem && <div className="vt-problem" role="status">{problem}</div>}
    {lines.map(l => <div key={l.id} className={'vt-line ' + l.kind} role="status" data-line={l.kind}>{l.text}</div>)}
    {waiting > 0 && <div className="vt-line warn" data-waiting-count={waiting}>{t('{0} sets waiting to be saved', waiting)}</div>}

    {countdown !== null && <div className="vt-count" data-countdown={countdown}>
      {cur && <div className="vt-count-who">{cur.name}</div>}
      <div className="vt-count-n">{countdown}</div>
      <Button onClick={cancelCountdown} data-cancel>{t('Cancel')}</Button>
    </div>}

    {rot && <RotationBoard
      rows={board(rot)}
      stations={rot.stations}
      stationName={s => nameOf(s.id, null)}
      isMarked={(id, i) => { const p = rot.people.find(x => x.id === id); return !!p && stationDone(p, i) }}
      onMark={mark}
      canSkip={!running && countdown === null && !!cur && rot.people.length > 1}
      onSkip={() => setRot(r => skip(r))}
      onEnd={endTogether}
      onNowText={cur ? t('On now: {0}', cur.name) : finished(rot) ? t('Everyone is done. Nice work.') : ''}
      upNextText={next ? t('Up next: {0}, {1}', next.name, describe(next)) : ''}
      waitingText={!cur && !finished(rot) ? t('Nobody can take the machine yet: finish your stations.') : ''}
    />}

    {running ? <div className="vt-live" data-live>
      {cur && <div className="vt-live-who">{cur.name}</div>}
      <div className="vt-reps" aria-live="polite">
        <span className="vt-reps-n" data-reps>{count.working}</span>
        <span className="vt-reps-of">/ {target}</span>
      </div>
      <div className="sub vt-center">
        {count.warmup < 3 ? t('Warm-up {0} of {1}', count.warmup, 3) : t('Working reps')}
        {' · '}{count.source === 'machine' ? t('counted by the machine') : t('counted from the handles')}
      </div>
      <RangeBar label={t('Left')} fraction={live?.rangeA ?? null} />
      <RangeBar label={t('Right')} fraction={live?.rangeB ?? null} />
      <div className="vt-stats">
        <div><span className="sub">{t('Tempo')}</span><b>{live?.tempo ? t('{0} s up · {1} s down', secs(live.tempo.upMs), secs(live.tempo.downMs)) : '–'}</b></div>
        <div><span className="sub">{t('Peak load')}</span><b>{live ? `${fmtKg(live.peakKg)} kg` : '–'}</b></div>
      </div>
      {loadedKg !== null && <div className="vt-kg vt-kg-live">
        <button className="vt-kg-b" onClick={() => changeLive(Math.max(KG_STEP, loadedKg - LIVE_STEP_KG))} disabled={!inWarmup} aria-label={t('Less weight')}>−</button>
        <div className="vt-kg-v"><b>{fmtKg(loadedKg)}</b><span className="sub">{t('kg per cable')}</span></div>
        <button className="vt-kg-b" onClick={() => changeLive(loadedKg + LIVE_STEP_KG)} disabled={!inWarmup || loadedKg + LIVE_STEP_KG > cap} aria-label={t('More weight')}>+</button>
      </div>}
      {loadedKg !== null && <div className="sub vt-center">{inWarmup ? t('During the warm-up only, {0} kg at a time.', fmtKg(LIVE_STEP_KG)) : t('The weight is set for this set.')}</div>}
    </div> : <>
      {last && <div className="vt-last" data-last>
        <b>{last.pending?.who && last.pending.who.kind !== 'me' ? `${last.pending.who.name} · ` : ''}{t('{0} reps', last.working)}{last.kgPerCable !== null ? ` · ${fmtKg(last.kgPerCable)} ${t('kg per cable')}` : ''}</b>
        <div className="sub">{last.logged && (!last.pending || last.pending.who.kind === 'me') ? t('Logged to your history as {0}.', exerciseNameText(exOr(last.exId))) : last.working >= 1 ? '' : t('No working reps to log.')}</div>
        {!last.logged && last.working >= 1 && last.pending?.who?.kind !== 'guest' && <Button onClick={logLast} data-log>{t('Log these reps')}</Button>}
      </div>}

      {(!rot || cur) && <Section title={cur ? t('Set for {0}', cur.name) : t('Set')}>
        {!together && <Row icon="dumbbell" iconTint="var(--acc)" title={t('Exercise')} value={exName} accessory="chevron" onClick={pickExercise} />}
        {together && <div className="vt-pad sub">{exName}</div>}
        <div className="vt-pad">
          <Segmented options={TRAINER_MODES.map(m => ({ value: m, label: MODE_NAMES[m] }))} value={val.mode} onChange={m => patch({ mode: m })} />
        </div>
        {val.mode === 'echo' ? <div className="vt-pad">
          <Segmented options={ECHO_LEVELS.map(l => ({ value: l, label: LEVEL_NAMES[l] }))} value={val.echoLevel} onChange={l => patch({ echoLevel: l })} />
          <Stepper label={t('Eccentric load')} unit="%" value={val.eccentricPct} step={5} min={0} max={ECHO_ECC_MAX} decimal={false} onChange={v => patch({ eccentricPct: Math.round(v) })} />
          <p className="sub">{t('Echo carries no set weight: the machine matches the load to the lifter, so the weight cap does not limit it.')}</p>
        </div> : <div className="vt-kg">
          <button className="vt-kg-b" onClick={() => patch({ kgPerCable: Math.max(KG_STEP, val.kgPerCable - KG_STEP) })} aria-label={t('Less weight')}>−</button>
          <div className="vt-kg-v"><b data-kg>{fmtKg(val.kgPerCable)}</b><span className="sub">{t('kg per cable')} · {t('{0} kg total', fmtKg(val.kgPerCable * 2))}</span></div>
          <button className="vt-kg-b" onClick={() => patch({ kgPerCable: Math.min(cap, val.kgPerCable + KG_STEP) })} disabled={val.kgPerCable + KG_STEP > cap} aria-label={t('More weight')}>+</button>
        </div>}
        {val.mode !== 'echo' && <p className="sub vt-center">{firstSet ? t('First set on this machine: {0} kg per cable at most.', fmtKg(cap)) : t('Limit: {0} kg per cable.', fmtKg(cap))}</p>}
        <Stepper label={t('Reps')} value={val.reps} step={1} min={1} max={30} decimal={false} onChange={v => patch({ reps: Math.round(v) })} />
        <div className="vt-pad">
          <Button variant="primary" className="vt-start" onClick={start} disabled={!connected || countdown !== null || (rot && !cur)} data-start>{cur ? t('Start set for {0}', cur.name) : t('Start set')}</Button>
        </div>
      </Section>}

      {!rot && <Section title={t('Plans')} footer={t('Settings saved on a routine slot travel with the routine, so any of your devices can run the set.')}>
        {planned.map(x => <Row key={`${x.rt.id}-${x.i}`} icon="list" title={exerciseNameText(exOr(x.e.id))} subtitle={x.rt.name} onClick={() => usePlanned(x)} accessory="chevron" />)}
        {canSave && saveTargets.map(s => <Row key={`save-${s.routineId}-${s.slot}`} icon="download" title={t('Save these settings to {0}', s.name)} onClick={() => saveSlot(s.routineId, s.slot)} accessory="chevron" />)}
      </Section>}
      {rot && cur && cur.kind === 'member' && memberSlots.length > 0 && <Section title={t('Their plans')}>
        {memberSlots.map(x => <Row key={`${x.rt.id}-${x.i}`} icon="list" title={nameOf(x.e.id)} subtitle={x.rt.name} accessory="chevron"
          onClick={() => { const v = cleanVitruvianSettings(x.e.vitruvian); patch({ exId: x.e.id, mode: v.mode, reps: v.reps, ...(v.mode === 'echo' ? { echoLevel: v.echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v.eccentricPct) } : { kgPerCable: Math.min(cap, v.kgPerCable) }) }) }} />)}
      </Section>}

      {!rot && <TogetherSetup
        candidates={candidates} picked={picked} onToggle={toggle}
        pattern={pattern} onPattern={setPattern} setsEach={setsEach} onSetsEach={setSetsEach}
        circuits={circuits} circuitId={circuitId || circuits[0]?.id || ''} onCircuit={setCircuitId}
        onLoadMembers={coach ? loadMembers : null} membersLoaded={!!members}
        partner={partner} onStartPartner={startPartner} onEndPartner={endPartner} onAddGuest={addGuest}
        onStart={startTogether} problem={setupProblem}
      />}

      {isAdmin && <Section title={t('Admin limits')} footer={t('Saved in this browser. A person new to a machine starts at 5 kg per cable.')}>
        <Stepper label={t('Weight cap per cable')} unit="kg" value={settings.capKg} step={0.5} min={CAP_BOUNDS.min} max={CAP_BOUNDS.max} onChange={saveAdminCap} disabled={connected} />
        {connected && <p className="sub">{t('Disconnect to change the cap.')}</p>}
      </Section>}
    </>}

    <div className="vt-stop-bar">
      <button className="vt-stop" data-stop onClick={stop}>{t('STOP')}<span className="vt-stop-k">{t('Space or Esc')}</span></button>
    </div>
  </div>
}

const CSS = `
.vt { padding-bottom: 140px; }
.vt-status { display: flex; align-items: center; gap: 8px; margin: 8px 0 12px; flex-wrap: wrap; }
.vt-status .btn { margin-left: auto; }
.vt-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--line, #bbb); }
.vt-dot.on { background: var(--green, #2a2); }
.vt-alarm { position: relative; background: var(--red, #c00); color: #fff; border-radius: 12px; padding: 12px 40px 12px 14px; margin: 8px 0; }
.vt-x { position: absolute; right: 8px; top: 6px; background: none; border: 0; color: inherit; font-size: 22px; }
.vt-problem { border: 1px solid var(--orange, #e47b02); color: var(--orange, #e47b02); border-radius: 12px; padding: 10px 12px; margin: 8px 0; }
.vt-line { border-radius: 12px; padding: 8px 12px; margin: 6px 0; font-size: 17px; background: var(--card, rgba(127,127,127,.08)); }
.vt-line.ok { color: var(--green, #2a2); }
.vt-line.warn { color: var(--orange, #e47b02); }
.vt-line.bad { color: var(--red, #c00); }
.vt-mono { font-family: ui-monospace, Menlo, monospace; }
.vt-pad { padding: 10px 14px; }
.vt-center { text-align: center; }
.vt-count { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; background: color-mix(in srgb, var(--bg, #000) 88%, transparent); }
.vt-count-n { font-size: 160px; font-weight: 800; color: var(--acc); line-height: 1; font-variant-numeric: tabular-nums; }
.vt-count-who, .vt-live-who { font-size: 44px; font-weight: 800; text-align: center; }
.vt-live { border-radius: 20px; padding: 18px 16px; margin: 8px 0 16px; background: var(--card, rgba(127,127,127,.08)); }
.vt-reps { display: flex; justify-content: center; align-items: baseline; gap: 10px; }
.vt-reps-n { font-size: 112px; font-weight: 800; line-height: 1; color: var(--acc); font-variant-numeric: tabular-nums; }
.vt-reps-of { font-size: 32px; opacity: .6; }
.vt-range { display: grid; grid-template-columns: 56px 1fr 48px; gap: 10px; align-items: center; margin: 12px 0; }
.vt-range-track { height: 14px; border-radius: 7px; background: var(--line, rgba(127,127,127,.25)); overflow: hidden; }
.vt-range-fill { display: block; height: 100%; background: var(--acc); transition: width .1s linear; }
.vt-range-v { text-align: right; font-variant-numeric: tabular-nums; }
.vt-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0; }
.vt-stats > div { display: flex; flex-direction: column; gap: 2px; }
.vt-kg { display: flex; align-items: center; justify-content: center; gap: 18px; padding: 14px; }
.vt-kg-b { width: 64px; height: 64px; border-radius: 50%; border: 0; font-size: 34px; font-weight: 700; background: color-mix(in srgb, var(--acc) 18%, transparent); color: var(--acc); }
.vt-kg-b:disabled { opacity: .35; }
.vt-kg-v { display: flex; flex-direction: column; align-items: center; min-width: 120px; }
.vt-kg-v b { font-size: 48px; font-variant-numeric: tabular-nums; }
.vt-start { width: 100%; min-height: 56px; font-size: 19px; }
.vt-last { border-radius: 16px; padding: 12px 14px; margin: 8px 0; background: color-mix(in srgb, var(--acc) 12%, transparent); }
.vt-stop-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 60; padding: 10px 14px calc(10px + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--bg, #fff) 30%); }
.vt-stop { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; max-width: 720px; margin: 0 auto; min-height: 96px; border: 0; border-radius: 20px; background: var(--red, #d00); color: #fff; font-size: 38px; font-weight: 900; letter-spacing: .06em; box-shadow: 0 6px 24px rgba(200,0,0,.35); }
.vt-stop-k { font-size: 13px; font-weight: 600; letter-spacing: 0; opacity: .85; }
`
