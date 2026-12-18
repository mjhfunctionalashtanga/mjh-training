// The Vitruvian inside a workout (MJH Training fork, docs/dev/vitruvian.md, "In the workout").
// While a routine runs in the normal workout player, a slot that carries Vitruvian settings
// (`target.vitruvian`, the shared settings shape) gets a machine panel: its mode, weight and reps
// already loaded, Connect, and a big Start. Start runs the cancellable 3-2-1, the set runs and
// counts its reps, and the finished set fills THAT set row (weight = kg per cable × 2, the working
// reps, marked `src: 'vitruvian'` + `vit`) and goes through the workout's own "set done": the rest
// timer, or the circuit / EMOM / interval clock, moves on exactly as a tap would move it.
//
// Loaded by views/Workout.jsx lazily, only in a VITE_VITRUVIAN=1 build, only while the workout has
// such a slot. Renders nothing unless the trainer's gate passes (the flag, Web Bluetooth or the iPhone
// plugin; open to everyone since 2026-12-12), and shows the one-time safety notes as its card until
// "I understand". Your own sets only, so the server's answer changes nothing here.
// Every set goes through the machine hook (components/VitruvianMachine.jsx) and so through the
// control door's limits: the protocol's 100 kg per cable (no per-person caps), the live-change
// limits, the status bits, telemetry loss, hidden page and leaving.
//
// Never starts by itself: one Start tap per set, never chained by a timer, a rest's end or a
// circuit step. STOP is on screen whenever the machine is connected or counting down (in front of
// the circuit player and any sheet), and space and Escape stop then too, and do nothing else on
// the page. A set ended by a safety stop is not filled in: "Log these reps" offers it.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useCircuit } from '../store/useCircuit.js'
import { runStep, nextWorkAfter, logStation } from '../lib/circuit.js'
import { exerciseNameText } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { Button, Stepper } from './ui.jsx'
import { useVitruvianPass, useVitruvianSafety, SafetyNotes, useVitruvianMachine, RepCounter, StopButton, alarmText, fmtKg, CoachFlash } from './VitruvianMachine.jsx'
import { tempoOf } from '../lib/tempo.js'
import { cleanVitruvianSettings, settingsOfResult, TRAINER_MODES, KG_STEP, LIVE_STEP_KG, ECHO_ECC_MAX, ECHO_ECC_WARN_ABOVE, ECHO_ECC_DEFAULT, unitOf, unitToKg, fmtWeight, floorToUnit, stepWeight, atCap, liveStep, liveAtCap, LIVE_STEP_IN, MIN_IN } from '../lib/vitruvian/control.ts'

const MODE_NAMES = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', eccentricOnly: 'Eccentric', echo: 'Echo' }
const LEVEL_NAMES = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }
/** Set ends that fill the row on their own (as the trainer logs them); the safety stops offer a button. */
const AUTO_FILL = new Set(['complete', 'user', 'stall'])
const LB_PER_KG = 1 / 0.45359237

/** A slot's settings when this trainer can run them (its modes, a rep target), else null. */
export function runnableSettings(x) {
  const v = cleanVitruvianSettings(x)
  return v && TRAINER_MODES.includes(v.mode) && !v.justLift ? v : null
}

/** kg in the profile's unit (state keeps weights in it), to the tenth. */
export const kgIn = (kg, unit) => (unit === 'lb' ? Math.round(kg * LB_PER_KG * 10) / 10 : Math.round(kg * 10) / 10)

/**
 * The machine slot in front of you, or null when it is not a Vitruvian one:
 * - a circuit clock running for this workout: its work step now (or the next one, in a rest or
 *   get ready, or an EMOM minute already done), `circuit: {m, r}`;
 * - otherwise the current exercise (`active.cur`) and its first open work row `i` (-1: none open).
 */
export function machineSlot(active, run) {
  if (!active?.entries?.length) return null
  const wid = active.id ?? null
  if (run && !run.ended && (run.wid == null || run.wid === wid)) {
    const step = runStep(run)
    const focus = step && step.k === 'work' && !(step.emom && run.split) ? step : nextWorkAfter(run.cfg, run.stations, run.i)
    if (!focus || focus.k !== 'work') return null
    const st = run.stations[focus.m]
    const e = st ? active.entries[st.idx] : null
    const settings = runnableSettings(e?.target?.vitruvian)
    return settings ? { wid, idx: st.idx, exId: e.id, i: -1, settings, circuit: { m: focus.m, r: focus.r } } : null
  }
  const idx = active.cur ?? 0
  const e = active.entries[idx]
  const settings = runnableSettings(e?.target?.vitruvian)
  if (!settings) return null
  const i = (e.sets || []).findIndex(x => !x.done && !isWarmupRow(x))
  return { wid, idx, exId: e.id, i, settings, circuit: null }
}

/**
 * A finished machine set into a running circuit: the clock's "Done" when it is still on that very
 * work step (and not paused, ended or already split), so it moves on as a tap would; then the row
 * the station logs carries the machine's numbers. Never a second Done: a clock that moved on
 * already logged the row, which only takes the numbers. False when the circuit is not there.
 */
export function fillCircuitSet(spot, { kg, r, vit, sec }) {
  const c = useCircuit.getState()
  const run = c.run
  const A = useStore.getState().S.active
  if (!A || (A.id ?? null) !== spot.wid || String(A.entries[spot.idx]?.id) !== String(spot.exId)) return false
  if (!run || (run.wid != null && run.wid !== spot.wid)) return false
  const st = run.stations[spot.circuit.m]
  if (!st || st.idx !== spot.idx) return false
  const now = runStep(run)
  if (!run.ended && run.paused == null && !run.split && now?.k === 'work' && now.m === spot.circuit.m && now.r === spot.circuit.r) c.done()
  let ok = false
  useStore.getState().update(s => {
    const A2 = s.active
    if (!A2 || (A2.id ?? null) !== spot.wid) return
    const row = logStation(A2.entries, st, spot.circuit.r, { reps: r, w: kgIn(kg, s.unit), sec, at: Date.now() })
    if (!row) return
    row.r = r
    row.w = kgIn(kg, s.unit)
    row.src = 'vitruvian'
    row.vit = { ...vit }
    ok = true
  })
  return ok
}

/** The gate first (the build flag and Bluetooth), then the one-time safety notes as the panel's card. */
export default function VitruvianWorkoutPanel({ onFill }) {
  const [pass] = useVitruvianPass()
  const [safe, acceptSafety] = useVitruvianSafety()
  if (!pass) return null
  if (!safe) return <div className="card" data-vit-panel-safety><SafetyNotes compact onAccept={acceptSafety} /></div>
  return <MachineDock pass={pass} onFill={onFill} />
}

function MachineDock({ pass, onFill }) {
  const active = useStore(s => s.S.active)
  const user = useStore(s => s.user)
  const run = useCircuit(s => s.run)
  const sheetsOpen = useUI(s => (s.sheets || []).length > 0)
  const meId = user?.id || 'me'
  const pendingRef = useRef(null)
  const [last, setLast] = useState(null)
  /** Changes made here to one slot's numbers (kept while you stay on that exercise). */
  const [adj, setAdj] = useState({ key: '', kg: null, reps: null, ecc: null })

  // ---------------------------------------------------------------------------------------------
  // Filling the row

  /** The result into its row; true when it went in. `spot` is where the set was started. */
  const fill = res => {
    const reps = Math.floor(res.working)
    if (!(reps >= 1) || !res.spot) return false
    // Exact to 4 places: an lb lifter's 33 lb per cable fills 66 lb, not 65.9 (the row rounds to its tenth).
    const kg = res.kgPerCable === null ? 0 : Math.round(res.kgPerCable * 2 * 1e4) / 1e4
    const vit = settingsOfResult(res)
    const sec = Math.max(1, Math.round((res.endedAt - res.startedAt) / 1000))
    const ok = res.spot.circuit ? fillCircuitSet(res.spot, { kg, r: reps, vit, sec }) : !!onFill?.(res.spot, { kg, r: reps, vit })
    return ok
  }

  const machine = useVitruvianMachine({
    pass,
    onFinished: r => {
      const p = pendingRef.current
      pendingRef.current = null
      const res = { ...r, spot: p?.spot ?? null, filled: false }
      if (AUTO_FILL.has(r.reason) && r.working >= 1) res.filled = fill(res)
      setLast(res)
    },
    onCancelled: () => { pendingRef.current = null },
    // Space and Escape stop only while something can be loaded; otherwise they are the workout's.
    captureKeys: 'loaded',
    exclusiveKeys: true,
  })
  const { connected, linkState, device, busy, running, alarm, setAlarm, countdown, count, loadedKg, problem, setProblem } = machine

  const slot = machineSlot(active, run)
  const key = slot ? `${slot.wid}|${slot.idx}|${slot.exId}` : ''
  const a = adj.key === key ? adj : { key, kg: null, reps: null, ecc: null }
  const cap = machine.capFor(meId)
  const v = slot?.settings
  // Your own sets: the weights in your unit (S.unit); the machine and the caps stay in kg.
  const unit = useStore(s => unitOf(s.S.unit))
  const W = kgv => fmtWeight(kgv, unit)
  const perCable = unit === 'lb' ? t('lb per cable') : t('kg per cable')
  const choice = v ? {
    mode: v.mode,
    reps: a.reps ?? v.reps,
    kgPerCable: v.mode === 'echo' ? null : a.kg ?? (unit === 'lb' ? floorToUnit(v.kgPerCable, 'lb', cap) : Math.max(KG_STEP, Math.min(cap, v.kgPerCable))),
    echoLevel: v.echoLevel ?? 'hard',
    eccentricPct: Math.min(ECHO_ECC_MAX, a.ecc ?? v.eccentricPct ?? ECHO_ECC_DEFAULT),
  } : null
  const change = p => setAdj({ ...a, key, ...p })

  const start = () => {
    if (!slot || !choice || !machine.canStart) return
    setAlarm(null)
    setLast(null)
    const spot = { wid: slot.wid, idx: slot.idx, exId: slot.exId, i: slot.i, circuit: slot.circuit }
    machine.start({
      lifter: { id: meId, name: user?.name || t('Me') },
      choice: { ...choice, kgPerCable: choice.kgPerCable ?? 0 },
      onArmed: () => { pendingRef.current = { spot } },
      unit,
      // Coaching cues: the slot's own switch (`vitruvian.cues`) and the exercise's tempo (or the set's).
      coach: { cues: slot.settings.cues ?? null, tempo: (() => { const e = active?.entries?.[slot.idx]; return e ? tempoOf(e.target, slot.i >= 0 ? e.sets?.[slot.i] : null) : null })() },
    })
  }

  const logLast = () => {
    if (!last || last.filled) return
    let ok = fill(last)
    // The row it was started for is gone (the exercise moved or was removed): the same exercise
    // in front of you now takes it, nothing else.
    if (!ok && slot && String(slot.exId) === String(last.spot?.exId)) ok = fill({ ...last, spot: { wid: slot.wid, idx: slot.idx, exId: slot.exId, i: slot.i, circuit: slot.circuit } })
    if (ok) { setLast({ ...last, filled: true }); try { useUI.getState().toast(t('Set logged')) } catch { /* no toast host */ } }
    else setProblem(t('Could not log this set.'))
  }

  const loaded = connected || countdown !== null || running
  const shown = !!(slot || loaded || last || alarm)
  // A sheet over the workout, with no set counting down or running: the panel folds to STOP alone,
  // so the sheet keeps its room (owner, 2026-12-10: after a set, Done did nothing on the iPhone, as
  // the panel lay over the buttons that leave). The circuit player keeps the whole panel: a
  // station's machine set is started from there.
  const compact = sheetsOpen && !running && countdown === null
  const boxRef = useRef(null)
  // The panel's height on the page (--vwp-h): sheets and the circuit player stand on top of it,
  // never under it, so their buttons (Done, Finish, Back to the workout) stay reachable.
  useLayoutEffect(() => {
    const root = typeof document !== 'undefined' ? document.documentElement : null
    if (!root) return
    const el = boxRef.current
    const put = () => root.style.setProperty('--vwp-h', `${el ? Math.ceil(el.getBoundingClientRect().height) : 0}px`)
    put()
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(put) : null
    ro?.observe(el)
    return () => { ro?.disconnect(); root.style.removeProperty('--vwp-h') }
  })
  if (!shown || (compact && !loaded && !alarm)) return null

  const stateText = connected ? t('Connected') : linkState === 'connecting' ? t('Connecting…') : t('Not connected')
  const inWarmup = machine.inWarmup
  const body = compact ? <div className="vwp vwp-compact" ref={boxRef} data-vitruvian-workout data-compact role="region" aria-label={t('Vitruvian trainer')}>
    <style>{CSS}</style>
    {alarm && <div role="alert" className="vt-alarm" data-alarm={alarm.kind}><b>{alarmText(alarm)}</b></div>}
    {loaded && <StopButton className="vt-stop vwp-stop" data-vit-stop onStop={machine.stop} />}
  </div> : <div className="vwp" ref={boxRef} data-vitruvian-workout role="region" aria-label={t('Vitruvian trainer')}>
    <style>{CSS}</style>
    <div className="vwp-status">
      <span className={'vt-dot' + (connected ? ' on' : '')} aria-hidden="true" />
      <b>{stateText}</b>{device && <span className="sub"> · {device}</span>}
      {connected
        ? <Button size="sm" onClick={machine.disconnect} disabled={running || countdown !== null}>{t('Disconnect')}</Button>
        : <Button variant="primary" size="sm" onClick={machine.connect} disabled={busy} data-vit-connect>{busy ? t('Connecting…') : t('Connect')}</Button>}
    </div>

    {alarm && <div role="alert" className="vt-alarm" data-alarm={alarm.kind}>
      <b>{alarmText(alarm)}</b>
      {alarm.bits && <span className="vt-mono"> {alarm.bits.join(' + ')}</span>}
      <button className="vt-x" onClick={() => setAlarm(null)} aria-label={t('Dismiss')}>×</button>
    </div>}
    {problem && <div className="vt-problem" role="status">{problem}</div>}

    {running ? <div className="vwp-live" data-vit-live>
      <RepCounter count={count} warmupTarget={machine.warmupTarget} numAttr="data-vit-reps" />
      {running && <CoachFlash flash={machine.coachFlash} />}
      {loadedKg !== null && <div className="vt-kg">
        <button className="vt-kg-b" onClick={() => machine.changeLive(liveStep(loadedKg, -1, unit, cap, LIVE_STEP_KG))} disabled={!inWarmup || loadedKg <= unitToKg(MIN_IN[unit], unit) + 1e-6} aria-label={t('Less weight')}>−</button>
        <div className="vt-kg-v"><b data-vit-live-kg>{W(loadedKg)}</b><span className="sub">{perCable}</span></div>
        <button className="vt-kg-b" onClick={() => machine.changeLive(liveStep(loadedKg, 1, unit, cap, LIVE_STEP_KG))} disabled={!inWarmup || liveAtCap(loadedKg, unit, cap)} aria-label={t('More weight')}>+</button>
      </div>}
      {loadedKg !== null && inWarmup && <div className="sub vt-center">{unit === 'lb' ? t('During the calibration reps only, {0} lb at a time.', LIVE_STEP_IN.lb) : t('During the calibration reps only, {0} kg at a time.', fmtKg(LIVE_STEP_KG))}</div>}
    </div> : <>
      {last && <div className="vt-last" data-vit-last>
        <b>{t('{0} reps', last.working)}{last.kgPerCable !== null ? ` · ${W(last.kgPerCable)} ${perCable}` : ''}</b>
        <div className="sub">{last.filled ? t('Set logged') : last.working >= 1 ? '' : t('No working reps to log.')}</div>
        {!last.filled && last.working >= 1 && <Button onClick={logLast} data-vit-log>{t('Log these reps')}</Button>}
      </div>}
      {slot && choice && <div className="vwp-set" data-vit-slot={slot.idx}>
        <div className="vwp-what"><b>{exerciseNameText(exOr(slot.exId))}</b> · {MODE_NAMES[choice.mode] || choice.mode}{choice.mode === 'echo' ? ` · ${LEVEL_NAMES[choice.echoLevel] || choice.echoLevel}` : ''}</div>
        {choice.mode === 'echo'
          ? <>
            <Stepper label={t('Eccentric load')} unit="%" value={choice.eccentricPct} step={5} min={0} max={ECHO_ECC_MAX} decimal={false} onChange={x => change({ ecc: Math.round(x) })} />
            {choice.eccentricPct > ECHO_ECC_WARN_ABOVE && <p className="sub" data-ecc-warn>{t('Above 100% the way down is heavier than the way up. Build up slowly.')}</p>}
          </>
          : <>
            <div className="vt-kg">
              <button className="vt-kg-b" onClick={() => change({ kg: stepWeight(choice.kgPerCable, -1, unit, cap) })} aria-label={t('Less weight')}>−</button>
              <div className="vt-kg-v"><b data-vit-kg>{W(choice.kgPerCable)}</b><span className="sub">{perCable} · {unit === 'lb' ? t('{0} lb total', W(choice.kgPerCable * 2)) : t('{0} kg total', W(choice.kgPerCable * 2))}</span></div>
              <button className="vt-kg-b" onClick={() => change({ kg: stepWeight(choice.kgPerCable, 1, unit, cap) })} disabled={atCap(choice.kgPerCable, unit, cap)} aria-label={t('More weight')}>+</button>
            </div>
          </>}
        <Stepper label={t('Reps')} value={choice.reps} step={1} min={1} max={30} decimal={false} onChange={x => change({ reps: Math.round(x) })} />
        <Button variant="primary" className="vt-start" onClick={start} disabled={!connected || countdown !== null} data-vit-start>{t('Start set')}</Button>
      </div>}
    </>}

    {loaded && <StopButton className="vt-stop vwp-stop" data-vit-stop onStop={machine.stop} />}

    {countdown !== null && <div className="vt-count vwp-count" data-vit-countdown={countdown}>
      <div className="vt-count-n">{countdown}</div>
      <Button onClick={machine.stop} data-vit-cancel>{t('Cancel')}</Button>
      <StopButton className="vt-stop vwp-stop" onStop={machine.stop} />
    </div>}
  </div>
  // On document.body, above the circuit player (z 95) and the sheets (z 100): STOP is never covered.
  return <>
    <div className="vwp-spacer" aria-hidden="true" />
    {typeof document !== 'undefined' ? createPortal(body, document.body) : body}
  </>
}

const CSS = `
#modal-root, .cp-screen { bottom: var(--vwp-h, 0px); }
#modal-root .sheet { max-height: min(90vh, calc(100dvh - var(--sat) - 8px - var(--vwp-h, 0px) - var(--native-kb, 0px))); }
#modal-root .sheet:has(.picker-search), #modal-root .sheet:has(.kb-lift) { max-height: min(90vh, calc(100dvh - var(--sat) - 8px - var(--vwp-h, 0px) - var(--native-kb, 0px)), calc(var(--picker-visual-height, 100vh) - var(--sat) - 8px)); }
#modal-root .center { max-height: calc(100dvh - 2 * var(--sat) - 24px - var(--vwp-h, 0px)); }
.vwp-compact .vt-stop { min-height: 64px; font-size: 28px; }
.vwp { position: fixed; left: 0; right: 0; bottom: 0; z-index: 150; max-height: 62vh; overflow-y: auto; padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  background: var(--bg, #fff); border-top: 1px solid var(--line, rgba(127,127,127,.25)); box-shadow: 0 -6px 24px rgba(0,0,0,.18); }
.vwp > * { max-width: 720px; margin-left: auto; margin-right: auto; }
.vwp-spacer { height: calc(var(--vwp-h, 40vh) + 16px); }
.vwp-status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vwp-status .btn { margin-left: auto; }
.vwp-what { margin: 8px 0 0; text-align: center; }
.vwp .vt-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--line, #bbb); }
.vwp .vt-dot.on { background: var(--green, #2a2); }
.vwp .vt-alarm { position: relative; background: var(--red, #c00); color: #fff; border-radius: 12px; padding: 12px 40px 12px 14px; margin: 8px auto; }
.vwp .vt-x { position: absolute; right: 8px; top: 6px; background: none; border: 0; color: inherit; font-size: 22px; }
.vwp .vt-problem { border: 1px solid var(--orange, #e47b02); color: var(--orange, #e47b02); border-radius: 12px; padding: 10px 12px; margin: 8px auto; }
.vwp .vt-mono { font-family: ui-monospace, Menlo, monospace; }
.vwp .vt-center { text-align: center; }
.vwp .vt-reps { display: flex; justify-content: center; align-items: baseline; gap: 10px; }
.vwp .vt-reps-n { font-size: 80px; font-weight: 800; line-height: 1; color: var(--acc); font-variant-numeric: tabular-nums; }
.vwp .vt-reps-of { font-size: 28px; opacity: .6; }
.vwp .vt-kg { display: flex; align-items: center; justify-content: center; gap: 18px; padding: 8px; }
.vwp .vt-kg-b { width: 56px; height: 56px; border-radius: 50%; border: 0; font-size: 30px; font-weight: 700; background: color-mix(in srgb, var(--acc) 18%, transparent); color: var(--acc); }
.vwp .vt-kg-b:disabled { opacity: .35; }
.vwp .vt-kg-v { display: flex; flex-direction: column; align-items: center; min-width: 120px; }
.vwp .vt-kg-v b { font-size: 40px; font-variant-numeric: tabular-nums; }
.vwp .vt-start { width: 100%; min-height: 56px; font-size: 19px; margin-top: 8px; }
.vwp .vt-last { border-radius: 16px; padding: 10px 14px; margin: 8px auto; background: color-mix(in srgb, var(--acc) 12%, transparent); }
.vwp .vt-stop { touch-action: manipulation; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; max-width: 720px; margin: 10px auto 0; min-height: 88px; border: 0; border-radius: 20px; background: var(--red, #d00); color: #fff; font-size: 36px; font-weight: 900; letter-spacing: .06em; box-shadow: 0 6px 24px rgba(200,0,0,.35); }
.vwp > .vt-stop { position: sticky; bottom: 0; z-index: 1; }
.vwp .vt-stop-k { pointer-events: none; font-size: 13px; font-weight: 600; letter-spacing: 0; opacity: .85; }
.vwp .vt-count { position: fixed; inset: 0; z-index: 151; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 20px; background: color-mix(in srgb, var(--bg, #000) 92%, transparent); }
.vwp .vt-count-n { font-size: 160px; font-weight: 800; color: var(--acc); line-height: 1; font-variant-numeric: tabular-nums; }
`
