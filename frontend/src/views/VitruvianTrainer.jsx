// "Vitruvian trainer": the admin screen that drives a Vitruvian machine (docs/dev/vitruvian.md).
// Pick an exercise, a mode and a weight, start a set after a 3-2-1 countdown, watch the reps count
// live, STOP unloads. A finished set lands in the normal workout history.
//
// The only file outside lib/vitruvian that imports the control door, control.ts, and nothing else
// from the folder (gate.test.js). Shown only when ALL hold: the build flag, Web Bluetooth, and a
// fresh /api/me admin answer (asked again every 30 s and whenever the page comes back; losing it
// stops the set, disconnects and empties the screen). No Bluetooth is touched before Connect.
//
// Safety on this screen (the rules themselves live in the session and are tested there):
// STOP is always on screen, and the space bar and Escape stop too; Start runs a cancellable
// countdown and never starts by itself; hiding or closing the page stops and disconnects; a
// reconnect starts idle; weights over the cap are refused before anything is encoded.
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useWakeLock } from '../lib/wakelock.js'
import { exerciseNameText } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { buildLoggedWorkout, appendLoggedWorkout } from '../lib/log-workout.js'
import { Button, Row, Section, Segmented, Stepper } from '../components/ui.jsx'
import {
  controlGate, gateStillHolds, openControlLink, createTrainerSession, trainerPlan, bindControlLifecycle,
  loadTrainerSettings, saveCap, recordLoadedSet, setCapFor, deviceHasRun, setLogInput, settingsOfResult, markLoggedWorkout,
  cleanVitruvianSettings, vitruvianEnabled, bluetoothAvailable,
  TRAINER_MODES, ECHO_LEVELS, DEFAULT_EXERCISE_ID, CAP_BOUNDS, KG_STEP, LIVE_STEP_KG, ECHO_ECC_MAX,
} from '../lib/vitruvian/control.ts'

const GATE_RECHECK_MS = 30_000
const COUNTDOWN_FROM = 3
const MODE_NAMES = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', eccentricOnly: 'Eccentric', echo: 'Echo' }
const LEVEL_NAMES = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }
/** Set ends that log on their own; the safety stops offer a button instead. */
const AUTO_LOG = new Set(['complete', 'user', 'stall'])

/** The gate: renders nothing until the server says admin, and nothing ever otherwise. */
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

function Trainer({ pass, onGateLost }) {
  const update = useStore(s => s.update)
  const routines = useStore(s => s.S.routines)
  const toast = msg => { try { useUI.getState().toast(msg) } catch { /* no toast host */ } }
  const linkRef = useRef(null)
  const sessionRef = useRef(null)
  const countdownRef = useRef(null)
  const [settings, setSettings] = useState(() => loadTrainerSettings())
  const [linkState, setLinkState] = useState('idle')
  const [device, setDevice] = useState('')
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState('disconnected')
  const [alarm, setAlarm] = useState(null)
  const [exId, setExId] = useState(DEFAULT_EXERCISE_ID)
  const [mode, setMode] = useState('oldSchool')
  const [kg, setKg] = useState(5)
  const [reps, setReps] = useState(10)
  const [echoLevel, setEchoLevel] = useState('hard')
  const [ecc, setEcc] = useState(75)
  const [countdown, setCountdown] = useState(null)
  const [count, setCount] = useState({ warmup: 0, working: 0, target: 0, source: 'position' })
  const [live, setLive] = useState(null)
  const [loadedKg, setLoadedKg] = useState(null)
  const [last, setLast] = useState(null)
  const [problem, setProblem] = useState('')
  const connected = linkState === 'connected' && !!sessionRef.current
  const running = state === 'running' || state === 'starting'
  useWakeLock(connected)

  const user = useStore(s => s.user)
  const cap = setCapFor(settings, device)
  const firstSet = !!device && !deviceHasRun(settings, device)

  // ---------------------------------------------------------------------------------------------
  // STOP: first thing, from anywhere. Cancels a countdown; sends the release whatever the state.

  const stop = () => {
    if (countdownRef.current) { clearInterval(countdownRef.current.timer); countdownRef.current = null; setCountdown(null) }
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

  // The admin gate, asked again: every 30 s while connected, and when the page comes back.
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

  const choice = () => ({ lifterId: user?.id || 'admin', lifterName: user?.name || 'Admin', mode, reps, kgPerCable: kg, echoLevel, eccentricPct: ecc })

  const start = () => {
    const s = sessionRef.current
    if (!s || !connected || running || countdownRef.current) return
    setAlarm(null)
    setLast(null)
    const r = trainerPlan(choice(), settings, device)
    if (r.errors) {
      setProblem(r.errors[0] === 'echo-first-set' ? t('The first set on a machine is Old School at 5 kg per cable or less. Echo comes after.')
        : t('That is over the limit for this set: {0} kg per cable.', fmtKg(cap)))
      return
    }
    let c
    // Checked against every limit here, before a frame exists; nothing is sent yet.
    try { c = s.prepareSet(r.plan) } catch (e) { setProblem(e?.message || String(e)); return }
    setProblem('')
    let n = COUNTDOWN_FROM
    setCountdown(n)
    const timer = setInterval(() => {
      n--
      if (n > 0) { setCountdown(n); return }
      clearInterval(timer)
      countdownRef.current = null
      setCountdown(null)
      if (!s.confirm(c)) { setProblem(t('The set was cancelled.')); return }
      setCount({ warmup: 0, working: 0, target: c.reps, source: 'position' })
      setLive(null)
      setLoadedKg(c.kgPerCable)
      s.startSet(c).then(() => {
        if (s.state === 'running') setSettings(recordLoadedSet(device))
      }, e => setProblem(e?.message || String(e)))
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
  // Logging

  const logResult = r => {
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

  const exRef = useRef(exId)
  exRef.current = exId
  const onFinished = r => {
    const res = { ...r, exId: exRef.current, logged: false }
    if (AUTO_LOG.has(r.reason) && r.working >= 1) res.logged = logResult(res)
    setLast(res)
  }

  const logLast = () => { if (last && !last.logged && logResult(last)) setLast({ ...last, logged: true }) }

  // ---------------------------------------------------------------------------------------------
  // Settings from and to a routine slot (the shared shape, any device can run it)

  const planned = (routines || []).flatMap(rt => (rt?.ex || []).map((e, i) => ({ rt, e, i })))
    .filter(x => cleanVitruvianSettings(x.e?.vitruvian) && TRAINER_MODES.includes(x.e.vitruvian.mode) && !x.e.vitruvian.justLift)
  const usePlanned = ({ e }) => {
    const v = cleanVitruvianSettings(e.vitruvian)
    setExId(e.id); setMode(v.mode); setReps(v.reps)
    if (v.mode === 'echo') { setEchoLevel(v.echoLevel); setEcc(Math.min(ECHO_ECC_MAX, v.eccentricPct)) } else setKg(v.kgPerCable)
  }
  const saveToRoutines = () => {
    const v = cleanVitruvianSettings(mode === 'echo' ? { mode, reps, echoLevel, eccentricPct: ecc } : { mode, reps, kgPerCable: kg })
    if (!v) return
    let n = 0
    update(st => { for (const rt of st.routines || []) for (const e of rt?.ex || []) if (e?.id === exId) { e.vitruvian = { ...v }; n++ } })
    toast(n ? t('Saved on {0} routine slots', n) : t('No routine has this exercise yet.'))
  }

  const pickExercise = () => {
    import('../sheets.jsx').then(m => {
      const picker = m.exercisePicker(ex => { picker?.close?.(); setExId(ex.id) }, { title: t('Exercise') })
    }, () => {})
  }

  const saveAdminCap = v => {
    try { setSettings(saveCap(v)) } catch { /* the stepper keeps it in range */ }
  }

  // ---------------------------------------------------------------------------------------------

  const exName = exerciseNameText(exOr(exId))
  const inWarmup = running && sessionRef.current?.inWarmup
  const stateText = connected ? t('Connected') : linkState === 'connecting' ? t('Connecting…') : t('Not connected')
  const target = count.target || reps

  return <div className="narrow vt" data-vitruvian-trainer>
    <style>{CSS}</style>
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

    {countdown !== null && <div className="vt-count" data-countdown={countdown}>
      <div className="vt-count-n">{countdown}</div>
      <Button onClick={cancelCountdown} data-cancel>{t('Cancel')}</Button>
    </div>}

    {running ? <div className="vt-live" data-live>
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
        <b>{t('{0} reps', last.working)}{last.kgPerCable !== null ? ` · ${fmtKg(last.kgPerCable)} ${t('kg per cable')}` : ''}</b>
        <div className="sub">{last.logged ? t('Logged to your history as {0}.', exerciseNameText(exOr(last.exId))) : last.working >= 1 ? '' : t('No working reps to log.')}</div>
        {!last.logged && last.working >= 1 && <Button onClick={logLast} data-log>{t('Log these reps')}</Button>}
      </div>}

      <Section title={t('Set')}>
        <Row icon="dumbbell" iconTint="var(--acc)" title={t('Exercise')} value={exName} accessory="chevron" onClick={pickExercise} />
        <div className="vt-pad">
          <Segmented options={TRAINER_MODES.map(m => ({ value: m, label: MODE_NAMES[m] }))} value={mode} onChange={setMode} />
        </div>
        {mode === 'echo' ? <div className="vt-pad">
          <Segmented options={ECHO_LEVELS.map(l => ({ value: l, label: LEVEL_NAMES[l] }))} value={echoLevel} onChange={setEchoLevel} />
          <Stepper label={t('Eccentric load')} unit="%" value={ecc} step={5} min={0} max={ECHO_ECC_MAX} decimal={false} onChange={v => setEcc(Math.round(v))} />
          <p className="sub">{t('Echo carries no set weight: the machine matches the load to the lifter, so the weight cap does not limit it.')}</p>
        </div> : <div className="vt-kg">
          <button className="vt-kg-b" onClick={() => setKg(v => Math.max(KG_STEP, v - KG_STEP))} aria-label={t('Less weight')}>−</button>
          <div className="vt-kg-v"><b data-kg>{fmtKg(kg)}</b><span className="sub">{t('kg per cable')} · {t('{0} kg total', fmtKg(kg * 2))}</span></div>
          <button className="vt-kg-b" onClick={() => setKg(v => Math.min(cap, v + KG_STEP))} disabled={kg + KG_STEP > cap} aria-label={t('More weight')}>+</button>
        </div>}
        {mode !== 'echo' && <p className="sub vt-center">{firstSet ? t('First set on this machine: {0} kg per cable at most.', fmtKg(cap)) : t('Limit: {0} kg per cable.', fmtKg(cap))}</p>}
        <Stepper label={t('Reps')} value={reps} step={1} min={1} max={30} decimal={false} onChange={v => setReps(Math.round(v))} />
        <div className="vt-pad">
          <Button variant="primary" className="vt-start" onClick={start} disabled={!connected || countdown !== null} data-start>{t('Start set')}</Button>
        </div>
      </Section>

      <Section title={t('Plans')} footer={t('Settings saved on a routine slot travel with the routine, so any of your devices can run the set.')}>
        {planned.map(x => <Row key={`${x.rt.id}-${x.i}`} icon="list" title={exerciseNameText(exOr(x.e.id))} subtitle={x.rt.name} onClick={() => usePlanned(x)} accessory="chevron" />)}
        <Row icon="download" title={t('Save these settings to the routines with this exercise')} onClick={saveToRoutines} accessory="chevron" />
      </Section>

      <Section title={t('Admin limits')} footer={t('Saved in this browser. A machine new to this browser starts at 5 kg per cable.')}>
        <Stepper label={t('Weight cap per cable')} unit="kg" value={settings.capKg} step={0.5} min={CAP_BOUNDS.min} max={CAP_BOUNDS.max} onChange={saveAdminCap} disabled={connected} />
        {connected && <p className="sub">{t('Disconnect to change the cap.')}</p>}
      </Section>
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
.vt-mono { font-family: ui-monospace, Menlo, monospace; }
.vt-pad { padding: 10px 14px; }
.vt-center { text-align: center; }
.vt-count { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; background: color-mix(in srgb, var(--bg, #000) 88%, transparent); }
.vt-count-n { font-size: 160px; font-weight: 800; color: var(--acc); line-height: 1; font-variant-numeric: tabular-nums; }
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
