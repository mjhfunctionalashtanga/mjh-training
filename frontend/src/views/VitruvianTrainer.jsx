// "Vitruvian trainer": the screen that drives a Vitruvian machine (docs/dev/vitruvian.md).
// Pick an exercise, a mode and a weight, start a set after a 3-2-1 countdown, watch the reps count
// live, STOP unloads. A finished set lands in the history of whoever lifted it.
//
// Imports the control door, control.ts, and nothing else from the folder (gate.test.js); the link,
// the session, the countdown, STOP and the leaving rules live in the machine hook it shares with the
// workout's panel (components/VitruvianMachine.jsx). Shown when the build flag is on and there is
// Web Bluetooth (or the iPhone plugin): open to everyone using the app, with or without a server
// account (owner, 2026-12-12), after the one-time safety notes. The server never ends a set: on a
// paired account /api/me is asked again every 30 s only for what you may do for others. No
// Bluetooth is touched before Connect.
//
// Who may do what (decided by the pass, control.ts): an admin has coach mode
// (members from GET /api/trainer/tv/members, sets saved into their history); an admin or "May use
// the Vitruvian" files sets for people let in to the studio with the live session's code (one code,
// from their own phone); anyone may train with guests on this phone. The live session needs an account. Partner
// and group sessions rotate the ONE machine (lib/machine-rotation.ts, components/VitruvianTogether.jsx);
// every set still goes through the full safety flow below. No per-person weight caps (owner,
// 2026-12-11): the one ceiling is the protocol's 100 kg per cable.
//
// Safety on this screen (the rules themselves live in the session and are tested there):
// STOP is always on screen, and the space bar and Escape stop too; Start runs a cancellable
// countdown; Auto (in a plan, after a set that ended normally) sends the next set's frame only once
// the handles are seen lifted, and STOP, the page hidden, leaving or any fault ends it; hiding or closing the page stops and disconnects; a
// reconnect starts idle; weights over 100 kg per cable are refused before anything is encoded.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { nav } from '../lib/nav.js'
import Icon from '../components/Icon.jsx'
import { t, getLang, useLang, instrFor, instrTranslated, descFor } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exerciseNameText } from '../lib/format.js'
import { exOr, allExercises, searchExercises, imgSrc, isCustomEx, figureOf } from '../lib/exercises.js'
import { cableExercises, cableExerciseFinder, shortName } from '../lib/cable-exercises.ts'
import { speechInputKind, createSpeechListener, speechLeavesDevice, keepListening, openSpeechSettings } from '../lib/speech-input.ts'
import { speechLang, hush } from '../lib/speech.js'
import { cleanCircuit } from '../lib/circuit.js'
import { buildLoggedWorkout, appendLoggedWorkout } from '../lib/log-workout.js'
import {
  newRotation, onMachine, setStarted, setCancelled, skip, adjust, markStation, stationDone, finished, MAX_PEOPLE,
  board, removePerson, addPerson, startingKg, slotMatches, routinesWith, stationWorkout,
  whoIsWhere,
} from '../lib/machine-rotation.ts'
import { isOneSided, splitsSides, sidesModeFor, sideOf, sidedFinish, sidedUpNext, sidedBoard, resetSide, ownSideAfter, classSide, repsPerSide, markSide, sidePhrase } from '../lib/machine-sides.ts'
import { Button, Row, Section, Segmented, Stepper, Switch } from '../components/ui.jsx'
import { TogetherSetup, RotationBoard, AddSomeone, TOGETHER_CSS } from '../components/VitruvianTogether.jsx'
import { useTogether, useClockStep, TogetherPanel, TogetherTurn, TogetherBoard, TogetherWaiting, TogetherClock, TOGETHER_SESSION_CSS } from '../components/TogetherSession.jsx'
import { clockSegments } from '../lib/together-clock.ts'
import { tvTogether, resultOf, studioOf, bestSetWork, displayName, joinerHeart, hrOfReadings } from '../lib/together.ts'
import { classesOf, routinePlanOf, nextClass, findClasses, shelvesOf, supersetCount, LAST_CLASS_KEY } from '../lib/trainer-classes.ts'
import { cableExercisePicker } from '../components/CableExercisePicker.jsx'
import { useVitruvianPass, useVitruvianSafety, SafetyNotes, useVitruvianMachine, RangeBar, RepCounter, StopButton, CableBars, alarmText, fmtKg, CoachFlash, CoachCuesSetting, CoachCuesSlot, sayCue } from '../components/VitruvianMachine.jsx'
import { LiftCamera, useTrainerTV, useRecordAudio } from '../components/LiftCamera.jsx'
import { useQuickRest, QuickRestPanel, QuickRestChips, restLabel } from '../components/QuickRest.jsx'
import { countParts, liftPhase, PHASE_COLORS, fmtElapsed, TV_ROTATIONS, readTvRotation, writeTvRotation, heartView, ZONE_COLORS } from '../lib/lift-camera.ts'
import { liveHeartRate, onLiveHeartRate } from '../lib/phone-workout.js'
import { isTrainerSession, canJoin, newTrainerSession, doneRows, sessionIdle, sessionEntryOf, appendToSession } from '../lib/trainer-session.ts'
import { honestEnd } from '../lib/forgotten-workout.js'
import { soloRoutines, soloSteps, startRun, afterSet, nextStep, runFinished, shelfChips, filterShelf, shelfPicked, SHELF_ALL } from '../lib/solo-plan.ts'
import { checkRoutine, checkRowOf, markCheck, checksOf, nextSetup, CHECK_ROUTINE_ID, newCheckId, TEST_REPS } from '../lib/strength-check.ts'
import StrengthCheckSetup from '../components/StrengthCheckSetup.jsx'
import StrengthCheckCard from '../components/StrengthCheckCard.jsx'
import FilterChips from '../components/FilterChips.jsx'
import SoloRoutineSheet from '../components/SoloRoutineSheet.jsx'
import { useCatalogue } from '../components/RoutineFinder.jsx'
import { previewRoutine } from '../components/RoutinePreview.jsx'
import { useAppMode } from '../components/app-mode.js'
import { groupItems, ownOnly } from '../lib/routine-finder.js'
import { memberNames, memberNamed, routinesOf, cleanRoster } from '../lib/coach-roster.js'
import { withSet, cleanCoachLog } from '../lib/coach-log.js'
import { planWeight, setsFromWorkouts, setsFromCoachLog, setsFromLines, lastEcho, slotSavedAtOf, modeFamily } from '../lib/vit-weights.ts'
import { collectionOf } from '../lib/routine-tags.js'
import { takeHandoff } from '../lib/trainer-handoff.js'
// The three ways in (owner, 2026-12-11): Just Lift (internally 'quick') · Solo · Group; the last one chosen is kept.
import { WAYS, readWay, writeWay } from '../lib/vitruvian-way.js'
import { effectiveRoutines } from '../lib/history.js'
import { todayISO } from '../lib/format.js'
import { markDiscarded } from '../lib/watch-sync.js'
import { finishWorkoutNow } from '../sheets.jsx'
import { unlock } from '../lib/sound.js'
import { UpNextCard } from '../components/UpNextCard.jsx'
import { JoinQrCard, studioJoinLink } from '../components/JoinQrCard.jsx'
import { cuesFor, cleanOwnCues } from '../lib/up-next-cues.ts'
import { planLine, formatExplainer, setsText, modeExplainer, restStarted, restEnded, restLeftOf, restClockOf, readyLine, introText, speakUpNextOf } from '../lib/up-next.ts'
import {
  coachTools, partnerTools,
  setLogInput, settingsOfResult, markLoggedWorkout, remoteWorkoutOf, logOutcome, echoLoadOf, markEchoLoad,
  cleanVitruvianSettings,
  REP_SOUNDS, repSoundsOf, countAtOf, coachCuesOf, cablesForTv, slotCoachOf,
  TRAINER_MODES, ECHO_LEVELS, DEFAULT_EXERCISE_ID, KG_STEP, LIVE_STEP_KG, ECHO_ECC_MAX, ECHO_ECC_WARN_ABOVE, ECHO_ECC_DEFAULT,
  JUST_LIFT_ID, isJustLift, withJustLift, justLiftExercise, nameLift, workoutOf, stillUnnamed, parseVoiceEntry, clampKgPerCable,
  unitOf, unitToKg, fmtWeight, snapToUnit, floorToUnit, stepWeight, atCap, liveStep, liveAtCap, LIVE_STEP_IN, MIN_IN,
  parseVoiceCommand, voiceCommandsOf, stopWordsIn, voiceRecognitionLang, voiceCommandStatus, classPosition, soloPosition, positionLine,
  autoStep, AUTO_OFF, AUTO_MIN_GAP_MS, endedNormally, quickEndedNormally, restLeft, fmtRest, classPartRest, soloStepRest, readAuto, writeAuto,
} from '../lib/vitruvian/control.ts'

/** "Save to a routine…": the routines that contain the current exercise; one tap saves there. */
function SaveToRoutineSheet({ targets, onPick }) {
  return <div data-save-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Save to a routine')}</h3>
    <div className="list">
      {targets.map(x => <button key={`save-${x.routineId}-${x.slot}`} type="button" className="item" onClick={() => onPick(x)} data-save-target={x.routineId}>
        <span className="grow item-open"><span className="tt">{x.name}</span></span>
      </button>)}
    </div>
    <p className="sub" style={{ marginTop: 10 }}>{t('Settings saved on a routine slot travel with the routine, so any of your devices can run the set.')}</p>
  </div>
}

const OUTBOX_TICK_MS = 5000
/** The TV's cable bars: at most this often (about 10 a second). */
const TV_CABLES_MS = 100
/** Sets for someone else that wait to be saved, kept on this device (per signed-in person). */
const OUTBOX_KEY = 'mjh_vitruvian_outbox_v1'
const MODE_NAMES = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', eccentricOnly: 'Eccentric', echo: 'Echo' }
const LEVEL_NAMES = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }
// The same, translated, for the Strength check's lines (own keys, with Echo in them: "Hard" alone is a set's effort elsewhere).
const ECHO_LEVEL_T = { hard: 'Echo Hard', harder: 'Echo Harder', hardest: 'Echo Hardest', epic: 'Echo Epic' }
const SOUND_NAMES = { off: () => t('Off'), tones: () => t('Tones'), voice: () => t('Voice') }
const TV_ROTATION_NAMES = { off: () => t('Off'), left: () => t('Rotate left'), right: () => t('Rotate right') }
/** Set ends that log on their own; the safety stops offer a button instead. */
const AUTO_LOG = new Set(['complete', 'user', 'stall', 'rest'])
/** From this many classes on, the list gets a search box and a "Next class" row instead of every class. */
const CLASS_SEARCH_FROM = 9
const CLASS_LIST_MAX = 12
/** The one-line note that what is said leaves the device: shown the first time only. */
const VOICE_NOTE_KEY = 'mjh_vitruvian_voice_note_v1'
const voiceNoteSeen = () => { try { return localStorage.getItem(VOICE_NOTE_KEY) === '1' } catch { return false } }
const markVoiceNoteSeen = () => { try { localStorage.setItem(VOICE_NOTE_KEY, '1') } catch { /* shown again next time */ } }
const readLastClass = () => { try { return localStorage.getItem(LAST_CLASS_KEY) } catch { return null } }
const writeLastClass = id => { try { localStorage.setItem(LAST_CLASS_KEY, id) } catch { /* the pointer just does not move */ } }

/**
 * `value`, changed at most once every `ms` (the newest one, on a trailing timer): what the TV gets
 * of a reading that changes every sample. null passes at once (the set is over).
 */
function useAtMostEvery(value, ms) {
  const [out, setOut] = useState(value)
  const lastAt = useRef(0)
  const timer = useRef(null)
  const latest = useRef(value)
  latest.current = value
  useEffect(() => {
    if (value === out) return undefined
    const wait = value === null ? 0 : ms - (Date.now() - lastAt.current)
    if (wait <= 0) { lastAt.current = Date.now(); setOut(value); return undefined }
    if (timer.current === null) timer.current = setTimeout(() => { timer.current = null; lastAt.current = Date.now(); setOut(latest.current) }, wait)
    return undefined
  }, [value, out, ms])
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])
  return out
}

/** The trainer settings sheet: what the screen hands it, drawn again whenever the screen draws. */
function TrainerSettingsSheet({ view, bus }) {
  const [, redraw] = useReducer(x => x + 1, 0)
  useEffect(() => bus.sub(redraw), [bus])
  return <div className="vt-settings" data-trainer-settings-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Trainer settings')}</h3>
    {view.current?.()}
  </div>
}

/**
 * The gate: nothing without the build flag and Bluetooth; then the one-time safety notes until "I
 * understand" (owner, 2026-12-12: open to everyone using the app); then the trainer.
 */
export default function VitruvianTrainer() {
  const [pass] = useVitruvianPass()
  const [safe, acceptSafety] = useVitruvianSafety()
  if (!pass) return null
  if (!safe) return <div className="narrow vt" data-vitruvian-trainer-safety>
    <style>{CSS}</style>
    <div className="hdr vt-hdr">
      <button type="button" className="iconbtn" data-exit data-back="/home" onClick={() => nav('/home')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <h1 style={{ margin: 0 }}>{t('Vitruvian trainer')}</h1>
    </div>
    <SafetyNotes onAccept={acceptSafety} />
  </div>
  return <Trainer pass={pass} />
}

const secs = ms => (Math.round(ms / 100) / 10).toFixed(1)

/** A stations-only part's exercises by name: one name, or "3 exercises". */
const stationsTitle = st => (st.length === 1 ? shortName(exerciseNameText(exOr(st[0].id))) : t('{0} exercises', st.length))
/**
 * Where a class is (classPosition). A handed routine (trainer-classes.ts routinePlanOf) counts by
 * kind: "Circuit 2 of 3" among its circuits, "Exercise 1 of 2" among its plain machine exercises; a
 * plain group with nothing on the machine is "Warm-up" before the first machine part, else its name
 * (a plain superset's) or its exercises.
 */
const partPosition = (cls, part) => {
  const p = cls?.parts?.[part]
  if (!cls?.handed || !p?.pos) return classPosition(cls, part)
  const k = p.pos.kind
  return k === 'circuit' ? (p.pos.of > 1 ? t('Circuit {0} of {1}', p.pos.n, p.pos.of) : p.name || t('Circuit {0} of {1}', 1, 1))
    : k === 'exercise' ? t('Exercise {0} of {1}', p.pos.n, p.pos.of)
      : k === 'warmup' ? t('Warm-up') : p.name || stationsTitle(p.stations)
}

/** Where a class is: "Circuit 2 of 3" (a superset's set: "A1 · Round 2 of 3", "A1 · Side 1 · Round 2 of 3"), its name, and Next (null while a set runs). */
function ClassPartBar({ cls, part, onNext, onList, listLabel, auto = null }) {
  const p = cls.parts[part]
  const more = part + 1 < cls.parts.length
  const ss = p?.superset
  // A handed routine (trainer-classes.ts routinePlanOf): Next exercise unless a circuit is next.
  const nx = cls.parts[part + 1]
  const nextLabel = ss ? t('Next set') : cls.handed && nx?.pos && nx.pos.kind !== 'circuit' ? t('Next exercise') : t('Next circuit')
  const title = ss ? [ss.tag, ss.side ? t('Side {0}', ss.side) : '', t('Round {0} of {1}', ss.round, ss.rounds)].filter(Boolean).join(' · ') : cls.parts.length > 1 ? partPosition(cls, part) : cls.name
  // The name after the position, unless the position already is the name.
  return <div className="vt-part" data-class-part={part + 1}>
    {onList && <Button size="sm" icon="chevronLeft" onClick={onList} data-class-list aria-label={listLabel || t('Classes')} />}
    <div className="vt-part-t"><b>{title}</b>{p?.name && p.name !== title ? <span className="sub"> · {p.name}</span> : null}</div>
    {auto}
    {more && <Button size="sm" onClick={onNext || undefined} disabled={!onNext} data-next-circuit>{nextLabel}</Button>}
  </div>
}

/**
 * A handed routine's stations-only part (trainer-classes.ts routinePlanOf): its exercises with their
 * reps or time (a plain slot's sets, a circuit's rounds), as the routine has them. Nothing here
 * touches the machine; Next (the part bar above) moves on, Done ends the last one.
 */
function StationsOnlyCard({ part, nameOf, people = null, onDone = null }) {
  const what = s => {
    const n = s.sets > 1 ? s.sets : 0
    return s.reps > 0 ? (n ? t('{0} × {1}', n, s.reps) : t('{0} reps', s.reps)) : s.sec > 0 ? (n ? t('{0} × {1} s', n, s.sec) : t('{0} s', s.sec)) : ''
  }
  return <div className="vt-board" data-stations-only={part.stations.length}>
    <div className="sub" data-stations-only-note>{[t('No machine in this part.'), part.rounds > 1 ? t('{0} rounds', part.rounds) : '', people?.length ? people.join(', ') : ''].filter(Boolean).join(' · ')}</div>
    <ul className="vt-rows">
      {part.stations.map((s, i) => <li key={i} className="vt-srow" data-stations-only-row={s.id}>
        <span className="vt-bname">{nameOf(s.id)}</span><span className="sub">{what(s)}</span>
      </li>)}
    </ul>
    {onDone && <Button variant="primary" className="vt-start" onClick={onDone} data-finish>{t('Done')}</Button>}
  </div>
}

/** Auto (owner, 2026-12-12): on the set bar beside Next set, kept on this device, on unless switched off. */
function AutoSwitch({ on, onChange, disabled }) {
  return <label className="vt-auto-sw" data-auto-switch-row>
    <Switch checked={on} onChange={v => onChange(!!v)} disabled={disabled} aria-label={t('Auto')} data-auto-switch />
    <span>{t('Auto')}</span>
  </label>
}
const newId = () => `vt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
/** Trainer screens mounted right now: a session ends on leaving only when none is (StrictMode mounts twice). */
let trainersMounted = 0
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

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

function Trainer({ pass }) {
  const update = useStore(s => s.update)
  const routines = useStore(s => s.S.routines)
  // Coach mode or Training mode (components/app-mode.js): which routines the pickers list.
  const [appMode, , coaches] = useAppMode()
  const coachPeople = useStore(s => s.S.coachPeople)
  const finderCtx = { coach: coaches, people: memberNames(coachPeople) }
  const toast = msg => { try { useUI.getState().toast(msg) } catch { /* no toast host */ } }
  // Your own set, when nobody else is training.
  const [exId, setExId] = useState(DEFAULT_EXERCISE_ID)
  const [mode, setMode] = useState('oldSchool')
  const [kg, setKg] = useState(5)
  const [reps, setReps] = useState(10)
  /** Just Lift's reps: "No limit" (the default, an open set) or the reps below. */
  const [justLiftOpen, setJustLiftOpen] = useState(true)
  const [echoLevel, setEchoLevel] = useState('hard')
  const [ecc, setEcc] = useState(ECHO_ECC_DEFAULT)
  /** The routine slot your settings came from: the only slot "Save" writes to. */
  const [fromSlot, setFromSlot] = useState(null)
  const [last, setLast] = useState(null)
  // Training together
  const [rot, setRot] = useState(null)
  const rotRef = useRef(null)
  rotRef.current = rot
  const [members, setMembers] = useState(null)
  const [guests, setGuests] = useState([])
  const [picked, setPicked] = useState([])
  const [pattern, setPattern] = useState('partner')
  const [setsEach, setSetsEach] = useState(3)
  // Sides (lib/machine-sides.ts): a one-sided exercise (a cable lunge, a single-arm row) is a Left
  // and a Right per set. Taking turns, the order is the board's toggle for this session, else the
  // routine slot's own, else the coach's setting (S.vitSidesMode), else both sides then switch.
  const sidesSetting = useStore(s => s.S.vitSidesMode)
  const [sessionSides, setSessionSides] = useState(null)
  /** Your own side next (Solo, or a set on your own): Left, then Right, then the next set. */
  const [ownSide, setOwnSide] = useState('L')
  const [circuitId, setCircuitId] = useState('')
  /** The class loaded with one tap, and which of its circuits: { id, part }. */
  const [classSel, setClassSel] = useState(null)
  /**
   * The people training together while a handed routine's stations-only part is on (no machine, so
   * no rotation): { people, pattern }. Next takes them on to the next machine part as they are.
   */
  const [held, setHeld] = useState(null)
  /**
   * The way in (owner, 2026-12-11): 'quick' (straight to lifting, no exercise or plan: Just Lift),
   * 'solo' (your own plan: a routine or today's, set by set, or one exercise) or 'group' (a class,
   * the Vitruvian only shelf, training together). Kept between visits.
   */
  const [way, setWay] = useState(readWay)
  /** In Group: the class list ('classes') or the class loaded ('lift'). */
  const [view, setView] = useState('lift')
  /** Solo: the routine being run and where in it (lib/solo-plan.ts), or null. */
  const [solo, setSolo] = useState(null)
  /**
   * The Strength check being run (owner, 2026-12-18; lib/strength-check.ts), or null: { id, routine,
   * moves, level, ecc, notes, person }. Its routine runs in Solo like any other, never saved to the
   * routines; `person` ({ id, name }, a roster client): their sets are kept for them on your account.
   */
  const [check, setCheck] = useState(null)
  const checkRef = useRef(null)
  checkRef.current = check
  /** The check's slot for where a Solo run is (null: not the check's run). */
  const checkStepOf = run => {
    const c = checkRef.current
    if (!c || !run || run.shelf || run.routineId !== CHECK_ROUTINE_ID) return null
    const st = soloSteps(c.routine, () => true)[run.step]
    return st ? c.routine.ex[st.slot] || null : null
  }
  /** The search on each shelf of the class list: { [shelf]: text }. */
  const [classQuery, setClassQuery] = useState({})
  /** The Vitruvian only shelf's chips (focus and length), kept while the screen is open. */
  const [shelfPick, setShelfPick] = useState(SHELF_ALL)
  const [lastClass, setLastClass] = useState(readLastClass)
  const [setupProblem, setSetupProblem] = useState('')
  const [lines, setLines] = useState([])
  const [waiting, setWaiting] = useState(0)
  const peopleData = useRef(new Map())
  /** Each person's weight plan for an exercise (lib/vit-weights.ts), by `${id}|${exId}`: the board's
   *  "Last time … · Today …" and the slot "Save … weights" may write to. Filled by choiceFor. */
  const weightPlans = useRef(new Map())
  /** What each person lifted this session (training together), the last set per exercise: what
   *  "Save … weights" writes. Emptied when a session starts. */
  const liftedNow = useRef(new Map())
  const [weightsSaved, setWeightsSaved] = useState(() => new Set())
  const outbox = useRef([])
  const stationLogged = useRef(new Set())
  const pendingRef = useRef(null)
  /** Quick's rest timer: started when a set ends (set below, from useQuickRest). */
  const quickRestBegin = useRef(null)
  // Auto (owner, 2026-12-12; lib/vitruvian/auto.ts): the chain through a routine, a class or a shelf
  // workout. `autoOn` is the switch (kept, on unless switched off); `auto` where the chain is.
  const [autoOn, setAutoOnState] = useState(readAuto)
  const autoOnRef = useRef(autoOn)
  autoOnRef.current = autoOn
  const [auto, setAuto] = useState(AUTO_OFF)
  const autoDo = ev => setAuto(a => autoStep(a, ev))
  const cancelAuto = () => setAuto(a => (a.phase === 'off' ? a : AUTO_OFF))
  /** Lets the first set start by lifting the handles again (Auto): only ever after a user's tap (below). */
  const rearmRef = useRef(() => {})
  const rearmFirstLift = () => rearmRef.current()
  /** A handed routine's stations-only part is on (set where the part is read, below). */
  const stationsPartRef = useRef(false)
  /** A routine handed over from Coach mode: nothing arms until a tap on this screen (Start stays the coach's). */
  const firstLiftHold = useRef(false)
  /** A UI handler that changes the plan or the exercise by hand: the chain ends first. */
  const manual = fn => (...args) => { cancelAuto(); return fn?.(...args) }
  const machine = useVitruvianMachine({
    pass,
    onFinished: (r, extra) => onFinished(r, extra),
    // A set that was armed or starting and did not run: the rotation does not count it.
    onCancelled: () => { cancelAuto(); if (rotRef.current) setRot(x => setCancelled(x)) },
    // STOP (the button, space, Escape, voice) ends Auto's chain, whatever it was doing.
    onStop: () => cancelAuto(),
  })
  const { connected, linkState, device, busy, running, alarm, setAlarm, countdown, count, live, loadedKg, problem, setProblem, connect, disconnect, stop, changeLive } = machine
  // Acting for others (owner, 2026-12-12): coach mode for an admin, logging for people let in to a
  // live session for anyone signed in (no more "May use the Vitruvian"); null with no account. Drawn again when a
  // paired account's re-check changes the role (machine.roleKey); the set itself never depends on it.
  const coach = useMemo(() => coachTools(pass, api), [pass, machine.roleKey])
  const partnerApi = useMemo(() => partnerTools(pass, api), [pass, machine.roleKey])

  const user = useStore(s => s.user)
  const repSounds = useStore(s => repSoundsOf(s.S))
  // Where each rep's number is said (owner 2026-12-18): at its top (the default) or at its bottom.
  const countAt = useStore(s => countAtOf(s.S))
  const meId = user?.id || 'me'
  // The live session across the studio and people at home (components/TogetherSession.jsx): display
  // only. It is handed what happened on this machine; nothing it hears comes back to the machine.
  const sess = useTogether({ api, meId })
  // The live session this phone hosts: the studio joiners' sets go into their history through it.
  const sessRef = useRef(null)
  sessRef.current = sess.isOwner && sess.snap?.role === 'host' && !sess.snap.ended ? sess.snap.id : null
  const cur = rot ? onMachine(rot) : null
  const lifterId = cur ? cur.id : meId
  const val = cur ? cur.choice : { exId, mode, kgPerCable: kg, reps, echoLevel, eccentricPct: ecc }
  const cap = machine.capFor(lifterId)
  // Weights on screen in the lifter's unit (the profile's S.unit for you and your guests, a member's
  // or a friend's own); the machine, the caps and the checks stay in kg (lib/vitruvian/units.ts).
  const myUnit = useStore(s => unitOf(s.S.unit))
  const unit = cur ? unitOf(cur.unit) : myUnit
  const W = kgv => fmtWeight(kgv, unit)
  const perCable = unit === 'lb' ? t('lb per cable') : t('kg per cable')
  const say = (text, kind = 'info') => setLines(ls => [...ls.slice(-4), { id: Math.random(), text, kind }])
  // The Up next card's words come from the exercise details, loaded on first need: drawn again then.
  useLang()
  // Each person's own rest (owner 2026-12-18; lib/up-next.ts): who got off the machine when, and
  // how long they rest. Solo is one person (you). It shows and, with Auto, arms the lift for
  // whoever is up once THEIR rest is over; it never starts a set.
  const [rests, setRestsState] = useState({})
  const restsRef = useRef(rests)
  const setRests = fn => { const next = fn(restsRef.current); if (next !== restsRef.current) { restsRef.current = next; setRestsState(next) } }

  /** One change to the settings of whoever is on (you, when nobody else trains). */
  const patch = p0 => {
    const c = rotRef.current ? onMachine(rotRef.current) : null
    // A planned weight on an lb screen: the whole pound at or under it (never more than the plan or
    // the cap). The steppers and voice already hand whole pounds, which this leaves as they are.
    const u = c ? unitOf(c.unit) : unitOf(useStore.getState().S.unit)
    const p = 'kgPerCable' in p0 && u === 'lb' && typeof p0.kgPerCable === 'number'
      ? { ...p0, kgPerCable: floorToUnit(p0.kgPerCable, 'lb', machine.capFor(c ? c.id : meId)) } : p0
    // Another exercise: its sides start again on the Left.
    if (c) { setRot(r => { const a = adjust(r, c.id, p); return 'exId' in p && a !== r ? resetSide(a, c.id) : a }); return }
    if ('exId' in p) { setExId(p.exId); setOwnSide('L') }
    if ('mode' in p) setMode(p.mode)
    if ('kgPerCable' in p) setKg(p.kgPerCable)
    if ('reps' in p) setReps(p.reps)
    if ('echoLevel' in p) setEchoLevel(p.echoLevel)
    if ('eccentricPct' in p) setEcc(p.eccentricPct)
    if ('exId' in p && !('routineId' in p)) setFromSlot(null)
    if ('routineId' in p) setFromSlot(p.routineId ? { routineId: p.routineId, slot: p.slot } : null)
  }

  // ---------------------------------------------------------------------------------------------
  // A set (the machine hook checks the plan, counts down and starts; this decides who it is for)

  /**
   * Start tapped (or Just Lift, `{ justLift: true }`: your own set, no exercise, the same flow).
   * `{ voice: true }`: "start set" said aloud: the same checks, sent at once without the 3-2-1.
   */
  const start = opts => {
    if (!machine.canStart) return
    // A stations-only part: no machine in it. A tap, a voice "start set" and Auto's grab all stop here.
    if (stationsPartRef.current) return
    // A tap or a voice start while Auto waits: that set runs now, and the chain starts again when it ends.
    if (opts?.auto !== true) cancelAuto()
    const r0 = rotRef.current
    const who = r0 ? onMachine(r0) : null
    if (r0 && !who) return
    // Quick is Just Lift: no exercise, no plan, the weight, mode and reps on screen.
    const justLift = (opts?.justLift === true || wayRef.current === 'quick') && !r0
    setAlarm(null)
    setLast(null)
    // The Up next intro still being said is cut (the set's own words come next).
    cutIntro()
    // A Strength check step runs exactly as the protocol says: Echo, its reps, its level (lib/strength-check.ts).
    const cstep = !r0 && !justLift && wayRef.current === 'solo' ? checkStepOf(soloRef.current) : null
    const cnow = cstep ? checkRef.current : null
    const lifter = who ? { id: who.id, name: who.name } : cnow?.person ? { id: `sc:${cnow.person.id}`, name: cnow.person.name } : { id: meId, name: user?.name || t('Me') }
    machine.start({
      lifter,
      choice: cstep ? { mode: 'echo', reps: cstep.vitruvian.reps, open: false, kgPerCable: val.kgPerCable, echoLevel: cstep.vitruvian.echoLevel, eccentricPct: cstep.vitruvian.eccentricPct }
        : { mode: val.mode, reps: val.reps, open: justLift && justLiftOpen, kgPerCable: val.kgPerCable, echoLevel: val.echoLevel, eccentricPct: val.eccentricPct },
      unit,
      // A voice "start set" and Auto's grab: no 3-2-1 (the "Go" cue instead); every check still runs.
      countdown: opts?.voice !== true && opts?.auto !== true,
      // Coaching cues: the exercise's own switch and tempo from the lifter's routine slot (coach-cues.ts).
      coach: justLift ? null : slotCoachOf(!who || who.kind === 'me' ? routines : peopleData.current.get(who.id)?.routines,
        val.exId, who ? (who.choice?.routineId != null ? { routineId: who.choice.routineId, slot: who.choice.slot } : null) : fromSlot),
      onArmed: () => {
        // Your own set (alone, or your turn in a rotation) runs inside the session workout, so the
        // phone's workout session (live heart rate) is already on while you lift.
        const mine = (!who || who.kind === 'me') && !cnow?.person
        // "Don't log this": no session workout is opened or joined for it either.
        const noLog = mine && noLogRef.current
        const sessionId = !mine || noLog ? null : ensureSession()
        // Who this set is for, and the id its workout keeps through every retry.
        pendingRef.current = {
          sessionId,
          ...(noLog ? { noLog: true } : {}),
          who: who ? { id: who.id, name: who.name, kind: who.kind, unit: who.unit }
            : cnow?.person ? { id: lifter.id, name: lifter.name, kind: 'guest', unit: myUnit } : { id: meId, name: lifter.name, kind: 'me', unit: myUnit },
          // The Strength check's tag: which check, which move, warm-up or test, its level and setup.
          ...(cstep ? { check: { id: cnow.id, i: cstep.sc.i, role: cstep.sc.role, lvl: cstep.vitruvian.echoLevel, ecc: cstep.vitruvian.eccentricPct, setup: cnow.notes?.[cstep.id] || '', personId: cnow.person?.id ?? null } } : {}),
          exId: justLift ? JUST_LIFT_ID : val.exId,
          routineId: justLift ? null : who ? who.choice.routineId ?? null : fromSlot?.routineId ?? null, workoutId: newId(),
          // The side this set is (a one-sided exercise): logged with it. `sided`: Left and Right are
          // this trainer's turns (not a class's two slots), so a Left is half a set.
          ...(!justLift && sideNowRef.current.side ? { side: sideNowRef.current.side, sided: sideNowRef.current.sided } : {}),
        }
        if (r0) setRot(x => setStarted(x))
        setRests(rs => restEnded(rs, pendingRef.current?.who?.id ?? meId))
      },
    })
  }


  const cancelCountdown = () => stop()

  // ---------------------------------------------------------------------------------------------
  // Logging: your own history, a coached member's, a friend's in a partner session; a guest who is a
  // member on your roster kept for them on your account (S.coachLog); other guests not at all

  // ---------------------------------------------------------------------------------------------
  // The session workout (owner, 2026-12-11, option a; lib/trainer-session.ts): your sets go into ONE
  // workout in progress, started with your first set and finished when you leave or after 20 minutes
  // without a set. A workout already running is joined and left for its own Finish.

  /** The session your next set goes into: the one running, or a new one. Null when there can be none. */
  const ensureSession = () => {
    const A = useStore.getState().S.active
    if (A && isTrainerSession(A) && sessionIdle(A)) endSession('idle')
    const now = useStore.getState().S.active
    if (now) return canJoin(now) ? now.id : null
    const id = newId()
    update(st => { st.active = newTrainerSession({ id, workoutView: st.workoutView || 'cards' }) })
    return id
  }
  /** Finishes the session the trainer started: saved (with its summary) when it has a set, else dropped. */
  const endSession = how => {
    const A = useStore.getState().S.active
    if (!A || !isTrainerSession(A)) return
    if (!doneRows(A)) {
      try { markDiscarded(A.id) } catch { /* no watch */ }
      update(st => { if (st.active?.id === A.id) st.active = null })
      return
    }
    if (how !== 'idle') { finishWorkoutNow(); return }
    // Ended by itself while you are still on the screen: saved, and you stay here. The summary's
    // way out goes home, so it is not shown; History has it, with Reopen.
    finishWorkoutNow({ end: honestEnd(A), auto: 'idle' })
    useUI.getState().closeAll()
    toast(t('Workout saved'))
  }
  /** Adds one set's rows to the session `sessionId`, if it is still the workout running. */
  const joinSession = (sessionId, input, at, mark) => {
    const A = useStore.getState().S.active
    if (!sessionId || !A || A.id !== sessionId || !canJoin(A)) return null
    const entry = sessionEntryOf(useStore.getState().S, input, { at, mark })
    if (!entry) return false
    let added = false
    update(st => { if (st.active?.id === sessionId) added = appendToSession(st.active, entry) })
    return added
  }
  // Leaving the trainer finishes its session; 20 minutes without a set does too (also one left
  // from before, the app closed mid-session: it is picked up when you come back sooner).
  const inSetRef = useRef(false)
  useEffect(() => {
    trainersMounted++
    const A = useStore.getState().S.active
    if (A && isTrainerSession(A) && sessionIdle(A)) endSession('idle')
    const iv = setInterval(() => {
      const B = useStore.getState().S.active
      if (!inSetRef.current && B && isTrainerSession(B) && sessionIdle(B)) endSession('idle')
    }, 30000)
    return () => {
      clearInterval(iv)
      trainersMounted--
      setTimeout(() => { if (!trainersMounted) endSession('leave') }, 0)
    }
  }, [])

  /** Where logOwn last put a set (name-lift.ts LiftWhere): a Quick set can be named afterwards. */
  const ownLogRef = useRef(null)
  /**
   * Into the signed-in person's own history: into the session workout when the set was started in
   * it (`p.sessionId`), else as a workout of its own (a member's set kept for the coach, a set that
   * ended after the session did).
   */
  const logOwn = (r, p = null) => {
    ownLogRef.current = null
    const now = Date.now()
    // In your unit (S.unit): logged exactly as your steppers showed it.
    const input = setLogInput(r, r.exId, now, unitOf(useStore.getState().S.unit))
    if (!input) return false
    // A one-sided exercise's side, on the row (Left / Right in the workout).
    const side = p?.side ?? r?.pending?.side ?? null
    if (p?.sessionId) {
      if (isJustLift(r.exId)) update(st => { st.customEx = withJustLift(st.customEx) })
      const at = Number.isFinite(r.endedAt) && r.endedAt > 0 ? Math.min(now, r.endedAt) : now
      const joined = joinSession(p.sessionId, input, at, w => { markLoggedWorkout(w, settingsOfResult(r)); markEchoLoad(w, echoLoadOf(r, input.unit)); markSide(w, side); markCheck(w, p.sc) })
      if (joined === true) { ownLogRef.current = { workoutId: p.sessionId, at }; toast(t('Set logged')); return true }
      if (joined === false) { setProblem(t('Could not log this set.')); return false }
    }
    const S0 = useStore.getState().S
    // Just Lift: filed under the profile's own "Vitruvian lift", added the first time.
    const jl = isJustLift(r.exId)
    const S = jl ? { ...S0, customEx: withJustLift(S0.customEx) } : S0
    const built = buildLoggedWorkout(S, input, { now })
    if (built.problems) { setProblem(t('Could not log this set.')); return false }
    if (jl) built.customEx = [...(built.customEx || []), justLiftExercise()]
    markLoggedWorkout(built.workout, settingsOfResult(r))
    markEchoLoad(built.workout, echoLoadOf(r, input.unit))
    markSide(built.workout, side)
    markCheck(built.workout, p?.sc)
    update(st => { appendLoggedWorkout(st, built, { now, allowDuplicate: true }) })
    ownLogRef.current = built.workout?.id ? { workoutId: built.workout.id, at: null } : null
    toast(t('Set logged'))
    return true
  }

  // The outbox is kept on this device (owner, 2026-12-11: a redeploy mid-session): a set for someone
  // else that could not be saved yet waits here, also across leaving the screen or closing the app,
  // and goes again with the SAME workout id next time this person opens the trainer.
  const outboxKey = `${OUTBOX_KEY}:${meId}`
  const keepOutbox = () => {
    try {
      const keep = outbox.current.map(x => x.saved).filter(Boolean)
      if (keep.length) localStorage.setItem(outboxKey, JSON.stringify(keep))
      else localStorage.removeItem(outboxKey)
    } catch { /* kept in memory only */ }
  }
  /**
   * How an outbox item is sent, from what is kept of it; null for an item that is sent nowhere (an old
   * partner session's `ps_` id). The tools are read when it is SENT (refs): a set queued for someone
   * else is never dropped because the role is missing for now (the first /api/me unanswered, or a
   * 401 since, 2026-12-12); it waits, kept on the device, and goes with the same
   * id once the role is back.
   */
  const coachRef = useRef(coach)
  coachRef.current = coach
  const partnerRef = useRef(partnerApi)
  partnerRef.current = partnerApi
  const notNow = () => Promise.reject(Object.assign(new Error('Not allowed to log for others right now'), { status: 0, code: 'role' }))
  const senderOf = sv => sv.kind === 'member' ? () => (coachRef.current ? coachRef.current.log(sv.personId, sv.workout) : notNow())
    // Someone let in to the studio (one code, owner 2026-12-11): through the live session it was saved
    // for. An item kept from before (an old partner session's `ps_` id) is not sent anywhere.
    : sv.kind === 'partner' && typeof sv.sid === 'string' && sv.sid.startsWith('ts_') ? () => (partnerRef.current ? partnerRef.current.log(sv.sid, sv.personId, sv.workout) : notNow())
    : null

  /** Sends one item to someone else's history; what happens on each answer is logOutcome's. */
  const deliver = item => {
    let sent
    try { sent = Promise.resolve(item.send()) } catch (e) { sent = Promise.reject(e) }
    sent.then(() => {
      outbox.current = outbox.current.filter(x => x !== item)
      setWaiting(outbox.current.length)
      keepOutbox()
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
      keepOutbox()
    }).catch(() => { /* a screen update failed after the answer: never a crash */ })
  }
  // Waiting items go again with the SAME workout id, so a retry never files a set twice.
  useEffect(() => {
    // What a previous visit could not save, first.
    let kept = []
    try { kept = JSON.parse(localStorage.getItem(outboxKey) || '[]') } catch { kept = [] }
    for (const sv of Array.isArray(kept) ? kept : []) {
      const send = sv && sv.workout ? senderOf(sv) : null
      if (!send) continue
      outbox.current.push({ send, own: sv.ownRes ? () => logOwn(sv.ownRes) : null, name: sv.name, personId: sv.personId, saved: sv, nextAt: Date.now() })
    }
    if (outbox.current.length) setWaiting(outbox.current.length)
    const iv = setInterval(() => {
      const due = outbox.current.filter(x => x.nextAt <= Date.now())
      for (const item of due) { item.nextAt = Infinity; deliver(item) }
    }, OUTBOX_TICK_MS)
    return () => clearInterval(iv)
  }, [])

  const sendFor = (who, workout, own, ownRes = null) => {
    // A coached member is only ever on the machine through coach mode: their set always waits for
    // the coach role (even if a re-check just took it away), never dropped.
    const sv = who.kind === 'member' ? { kind: 'member', personId: who.id, name: who.name, workout, ownRes }
      : who.kind === 'partner' && partnerApi && sessRef.current ? { kind: 'partner', personId: who.id, name: who.name, sid: sessRef.current, workout }
      : null
    const send = sv ? senderOf(sv) : null
    if (!send) { say(t('Not saved for {0}.', who.name), 'bad'); return false }
    const item = { send, own, name: who.name, personId: who.id, saved: sv, nextAt: Infinity }
    outbox.current.push(item)
    setWaiting(outbox.current.length)
    keepOutbox()
    deliver(item)
    return true
  }

  /** The roster member a guest is (handed from Coach mode, or named like one), or null. */
  const rosterGuest = who => (who?.kind === 'guest' ? memberNamed(useStore.getState().S.coachPeople, who.name) : null)
  /** A roster member's set, kept on your account under their name (S.coachLog). */
  const keepForMember = (cp, workout, unit) => {
    if (!workout) return false
    update(st => { st.coachLog = withSet(st.coachLog, cp.id, workout, unit) })
    say(t('Kept for {0} on your account.', cp.name), 'ok')
    return true
  }

  /** Files a finished set for the person it was for. True when it was filed (or is on its way). */
  const fileSet = (res, p) => {
    const who = p?.who || { id: meId, name: user?.name || t('Me'), kind: 'me', unit: myUnit }
    // "Don't log this" (owner, 2026-12-11): your own sets go nowhere, not even the session workout.
    if (who.kind === 'me' && p?.noLog) return false
    // A Strength check set: its tag, and for a test set the numbers from what the machine read (the
    // set's trace), on each row it is filed with (lib/strength-check.ts).
    if (p?.check) p.sc = checkRowOf({ ...p.check, sd: p.side ?? null }, res.trace || null, p.side === 'L' || p.side === 'R')
    if (p?.check?.personId) {
      // A roster client's check: kept for them on your account (S.coachLog), like their other sets.
      const cp = cleanRoster(useStore.getState().S.coachPeople).find(x => x.id === p.check.personId)
      if (!cp) { say(t('Not saved for {0}.', who.name), 'bad'); return false }
      const workout = markCheck(markSide(remoteWorkoutOf(res, { id: p.workoutId || newId(), exerciseId: res.exId, unit: who.unit, routineId: null }), p.side), p.sc)
      return keepForMember(cp, workout, who.unit)
    }
    if (who.kind === 'me') return logOwn(res, p)
    if (who.kind === 'guest') {
      // A guest who is a member on your roster (Coach mode: a client with no account): kept for them
      // on your account (lib/coach-log.js), never in your own workouts. Anyone else: not saved.
      const cp = rosterGuest(who)
      if (!cp) { say(t('Guest sets are not saved. Make an account to keep these.'), 'info'); return false }
      const workout = markCheck(markSide(remoteWorkoutOf(res, { id: p.workoutId || newId(), exerciseId: res.exId, unit: who.unit, routineId: p.routineId }), p.side), p?.sc)
      return keepForMember(cp, workout, who.unit)
    }
    const workout = markSide(remoteWorkoutOf(res, { id: p.workoutId, exerciseId: res.exId, unit: who.unit, routineId: p.routineId }), p.side)
    if (!workout) return false
    // A studio joiner who shares their heart rate: the readings seen during the set go with it into
    // their history (lib/heart-rate.js's { avg, max }), nothing else of it is kept.
    if (who.kind === 'partner') {
      const hr = hrAcc.current.id === who.id ? hrOfReadings(hrAcc.current.list) : null
      if (hr) for (const e of workout.entries || []) for (const st of e.sets || []) st.hr = hr
    }
    // Coach mode only: a member whose switch is off gets the set kept in the coach's own history.
    return sendFor(who, workout, who.kind === 'member' ? () => logOwn(res) : null, who.kind === 'member' ? res : null)
  }

  const exRef = useRef(exId)
  exRef.current = val.exId
  /** The shared heart readings of the studio joiner on the machine during the set running (or last run). */
  const hrAcc = useRef({ id: null, list: [] })
  const onFinished = (r, extra) => {
    const p = pendingRef.current
    pendingRef.current = null
    const res = { ...r, exId: p?.exId ?? exRef.current, logged: false, pending: p }
    // What the machine read during the set (components/VitruvianMachine.jsx), for a Strength check's numbers.
    if (p?.check && Array.isArray(extra?.trace)) res.trace = extra.trace
    if (AUTO_LOG.has(r.reason) && r.working >= 1) res.logged = fileSet(res, p)
    delete res.trace
    // Training together, a weight mode: the weight this person really lifted, for "Save … weights".
    if (res.logged && p?.who && rotRef.current && typeof r.kgPerCable === 'number' && r.kgPerCable > 0 && !isJustLift(res.exId)) {
      const wp = weightPlans.current.get(`${p.who.id}|${res.exId}`)
      // By slot too: the same exercise in two parts of a routine is two slots to save.
      liftedNow.current.set(`${p.who.id}|${res.exId}|${wp?.saveTo ? `${wp.saveTo.routineId}|${wp.saveTo.slot}` : ''}`, { personId: p.who.id, kind: p.who.kind, name: wp?.name || p.who.name, exId: res.exId, kgPerCable: r.kgPerCable, mode: r.mode, saveTo: wp?.saveTo || null })
    }
    // Quick (owner, 2026-12-17): an open set rested at the bottom ('rest') goes on too (quick-rest.ts).
    const quick = wayRef.current === 'quick' && !rotRef.current
    const normal = endedNormally(r) || (quick && quickEndedNormally(r))
    // Sides: a Left with working reps is half a set. The Right comes next (the same person, or the
    // next person's Left when alternating); the plan, the set count and the class move on after the Right.
    const halfway = !!p?.sided && p.side === 'L' && r.working >= 1
    // Their own rest starts now, as they get off the machine (not after a Left: the Right follows).
    if (r.working >= 1 && !halfway && wayRef.current !== 'quick') {
      const len = restAfter(r, res)
      if (len != null) setRests(rs => restStarted(rs, p?.who?.id ?? meId, Date.now(), len))
    }
    // Auto: what follows this set (its rest, or a tap for the next person), read BEFORE the plan moves on.
    let autoNext = autoOnRef.current && normal ? autoNextAfter(r, res, halfway) : null
    // A Quick set logged as "Vitruvian lift": it can be named afterwards (and so can earlier ones).
    if (res.logged && isJustLift(res.exId) && (!p || p.who.kind === 'me') && ownLogRef.current) {
      const where = ownLogRef.current
      res.where = where
      setUnnamed(list => [...list, { key: `${where.workoutId}:${where.at ?? ''}`, where, working: r.working, kgPerCable: r.kgPerCable, mode: r.mode ?? null, at: Date.now() }])
    }
    // The live session gets the set after it is logged; a failure there never touches the set.
    if (AUTO_LOG.has(r.reason) && r.working >= 1) {
      try {
        // The heart only when it is this lifter's own (yours, or a joiner's shared one): never across people.
        const h0 = heartRef.current
        const h = h0 && h0.of === (p?.who?.id ?? meId) ? h0 : null
        // "Most improved": the exercise, and the best before the session only for your OWN set, from
        // your own history (never this device's history for someone else's set: they get the
        // first-set yardstick instead).
        const own = !p || p.who?.kind === 'me'
        const exId = res.exId && !isJustLift(res.exId) ? res.exId : null
        const S0 = useStore.getState().S
        const best = own && exId && sess.since ? bestSetWork(S0.workouts, exId, { before: sess.since, unit: S0.unit }) : null
        sess.addResult(p?.who?.id ?? meId, resultOf(r, { id: p?.workoutId || newId(), bpm: h?.live ? h.bpm : null, zone: h?.live ? h.zone : null, exId, best }))
      } catch { /* the session is an extra */ }
    }
    if (!rotRef.current && p?.sided) setOwnSide(ownSideAfter(p.side, r.working))
    if (res.logged && !halfway && !rotRef.current && wayRef.current === 'solo' && (!p || p.who.kind === 'me' || !!p.check)) soloAfterSet()
    const sideOpts = { mode: sidesModeRef.current, oneSided: !!p?.sided }
    const rotAfter = rotRef.current ? sidedFinish(rotRef.current, { reps: r.working, kgPerCable: r.kgPerCable }, sideOpts) : null
    if (rotRef.current) setRot(x => sidedFinish(x, { reps: r.working, kgPerCable: r.kgPerCable }, sideOpts))
    // What is said between sets: whose side is next ("Sam, right side"), or "Right side" on your own.
    if (r.working >= 1 && !autoNext?.classNext) {
      const nx = rotAfter ? onMachine(rotAfter) : null
      if (rotAfter && nx && !finished(rotAfter) && oneSidedRef.current(nx)) sayTurn(sideOf(rotAfter, nx.id), nx.name)
      else if (!rotAfter && halfway) sayTurn('R', null)
    }
    // Group never stepped on to the next set or circuit by itself; with Auto it does, with the same Next set.
    if (autoNext && !halfway && ((!rotRef.current && wayRef.current === 'group') || autoNext.classNext)) nextCircuit()
    // Onto a stations-only part (a handed routine's): the board shows it and the chain ends there.
    if (autoNext?.stationsNext) autoNext = null
    // The band the last set learned is only the lift's yardstick for the same person on the same
    // exercise, and the same side (the other side may sit on the other cable).
    lastSetKey.current = `${p?.who?.id ?? meId}|${res.exId}|${p?.side ?? ''}`
    // The rest is information, not a lock (owner 2026-12-18: "It can interrupt their rest if it wants
    // to"): Lift to start arms for whoever is up as soon as the machine is free, after Auto's usual
    // short gap; the rest keeps counting on the card and the board and stops when they grab. A
    // group circuit with stations still asks "Arm for <Name>"; Quick keeps its own rest timer.
    if (autoNext && !autoNext.tap && !quick) autoNext = { ...autoNext, restSec: 0 }
    autoDo({ type: 'set-ended', at: Date.now(), normal, next: autoNext })
    // Quick's rest timer: after any set with reps in (a STOP too); it only shows and sounds.
    if (quick && AUTO_LOG.has(r.reason) && r.working >= 1) quickRestBegin.current?.(Date.now())
    setLast(res)
  }

  /**
   * Auto: what follows a set that ended normally, or null when the plan ends here (or is not a
   * plan). A routine slot rests as the workout would (soloStepRest), a class or shelf part as its
   * circuit's steps say (classPartRest). Training together: the same person next rests, someone else
   * needs a tap ("Arm for <Name>"), nobody up yet (stations) waits for one.
   */
  /** Who lifted what in the last set: its learned bottom band is used only for the same again. */
  const lastSetKey = useRef('')
  const autoNextAfter = (r, res, halfway = false) => {
    const nx = autoNextAfterPlan(r, res, halfway)
    // A handed routine's next part has nothing on the machine: moved on to (its stations show), no
    // rest and no "Lift to start" after it; the chain ends (onFinished).
    return nx?.classNext || (nx && !rotRef.current && wayRef.current === 'group')
      ? (selClass?.parts[classSel.part + 1]?.stationsOnly ? { ...nx, restSec: 0, stationsNext: true } : nx) : nx
  }
  const autoNextAfterPlan = (r, res, halfway = false) => {
    const S = useStore.getState().S
    const rtOf = id => (S.routines || []).find(x => String(x?.id) === String(id)) || null
    // A handed routine's plain exercise rests as the workout would (its slot), a circuit as its steps say.
    const partRest = () => (selClass && selPart ? (selPart.plain ? soloStepRest(rtOf(selClass.id), selPart.slot, Number(S.restSec) || 0) : classPartRest(rtOf(selClass.id), selPart)) : 0)
    const r0 = rotRef.current
    if (r0) {
      const ownRests = !r0.stations.length
      const was = onMachine(r0)
      const after = sidedFinish(r0, { reps: r.working, kgPerCable: r.kgPerCable }, { mode: sidesModeRef.current, oneSided: !!res.pending?.sided })
      if (finished(after)) {
        // A class's machine set (a superset's, or a handed routine's plain exercise: no stations) done
        // by everyone: the next one, the same people (nextCircuit), first one first. A circuit with
        // stations waits for its stations and the host's Next circuit, as before (its last round's
        // stations are ticked after the set).
        if (!(selClass && circuitId === selClass.id && selPart && !selPart.stations.length && classSel.part + 1 < selClass.parts.length)) return null
        const first = r0.people[0]
        if (was && first && first.id === was.id) return { restSec: partRest(), classNext: true }
        // Taking turns (no stations): the lift arms for the first person, no tap (their rest only shows; onFinished).
        return ownRests && first ? { restSec: restLeftOf(restsRef.current, first.id, Date.now()), who: first.name, classNext: true } : { restSec: 0, tap: true, who: first?.name ?? null, classNext: true }
      }
      const nxt = onMachine(after)
      if (!nxt) return { restSec: 0, tap: true, who: null }
      // The same person on their other side: straight on (the short gap only), not a full rest.
      if (was && nxt.id === was.id) return { restSec: halfway ? 0 : selClass && circuitId === selClass.id ? partRest() : Number(S.restSec) || 0 }
      // Someone else (owner 2026-12-18): taking turns, the lift arms for them without a tap (their
      // own rest shows on the card and board; onFinished arms after the short gap, mid-rest); a group
      // circuit with stations still waits for "Arm for <Name>".
      return ownRests ? { restSec: restLeftOf(restsRef.current, nxt.id, Date.now()), who: nxt.name } : { restSec: 0, tap: true, who: nxt.name }
    }
    // Quick: "Lift to start" after the short gap; the rest timer (QuickRest.jsx) runs beside it.
    if (wayRef.current === 'quick') return { restSec: 0 }
    // Your Left is in: the Right, straight on (the short gap only), where Auto runs.
    if (halfway) return autoHereRef.current ? { restSec: 0 } : null
    const run = soloRef.current
    if (wayRef.current === 'solo' && run) {
      if (!res.logged) return null
      if (run.shelf) return selClass && selClass.id === run.routineId && classSel.part + 1 < selClass.parts.length ? { restSec: partRest() } : null
      const rt = soloList.find(x => x.id === run.routineId)
      if (!rt || runFinished(afterSet(run, rt.steps), rt.steps)) return null
      const st = rt.steps[run.step]
      return st ? { restSec: soloStepRest(rtOf(rt.id), st.slot, Number(S.restSec) || 0) } : null
    }
    if (wayRef.current === 'group' && selClass && classSel.part + 1 < selClass.parts.length) return { restSec: partRest() }
    return null
  }

  /**
   * The rest after a set that just ended (before the plan moves on), for the Up next card and each
   * person's own clock: taking turns, the part's or the profile's rest; on your own, what Auto would
   * rest (the slot's, the part's). Null when nothing follows, and in a group circuit with stations.
   */
  const restAfter = (r, res) => {
    const S = useStore.getState().S
    const r0 = rotRef.current
    if (r0) {
      if (r0.stations.length) return null
      const rtOf = id => (S.routines || []).find(x => String(x?.id) === String(id)) || null
      return selClass && circuitId === selClass.id && selPart
        ? (selPart.plain ? soloStepRest(rtOf(selClass.id), selPart.slot, Number(S.restSec) || 0) : classPartRest(rtOf(selClass.id), selPart))
        : Number(S.restSec) || 0
    }
    const nx = autoNextAfterPlan(r, res, false)
    return nx && !nx.tap ? nx.restSec : null
  }

  const logLast = () => { if (last && !last.logged && fileSet(last, last.pending)) setLast({ ...last, logged: true }) }

  // ---------------------------------------------------------------------------------------------
  // "Name this lift" (owner, 2026-12-11): a Quick set is "Vitruvian lift"; afterwards, if you like, the
  // cable picker names it, and that one logged row moves to the exercise (name-lift.ts). Optional,
  // never needed to go on lifting. Your own sets are written on this device (the outbox is only for
  // other people's), so it works offline and syncs like any edit.
  const [unnamed, setUnnamed] = useState([])
  const [unnamedOpen, setUnnamedOpen] = useState(false)
  const workoutsNow = useStore(s => s.S.workouts)
  const activeNow = useStore(s => s.S.active)
  const openUnnamed = useMemo(() => unnamed.filter(u => stillUnnamed({ active: activeNow, workouts: workoutsNow }, u.where)), [unnamed, activeNow, workoutsNow])
  const nameSet = item => cableExercisePicker({ current: null, onPick: ex => {
    let moved = false
    update(st => { moved = nameLift(workoutOf(st, item.where), item.where, String(ex.id)) })
    if (!moved) return
    setUnnamed(list => list.filter(u => u.key !== item.key))
    setLast(l => (l?.where && `${l.where.workoutId}:${l.where.at ?? ''}` === item.key ? { ...l, exId: String(ex.id), where: null } : l))
    toast(t('Named: {0}', shortName(exerciseNameText(exOr(String(ex.id))))))
  } })
  const lastUnnamed = last?.where ? openUnnamed.find(u => u.key === `${last.where.workoutId}:${last.where.at ?? ''}`) || null : null
  const earlierUnnamed = openUnnamed.filter(u => u !== lastUnnamed)

  // "Don't log this" (owner, 2026-12-11): Quick and Train together, your own sets saved nowhere (no
  // history, no session workout, no PRs). Off each time the trainer opens; changed between sets.
  const [noLog, setNoLog] = useState(false)
  const noLogRef = useRef(false)
  noLogRef.current = noLog
  const [nameHidden, setNameHidden] = useState('')
  const noLogRow = <div className="vt-pad vt-nolog" data-no-log-row>
    <Switch checked={noLog} onChange={v => { if (!inSetRef.current) setNoLog(!!v) }} disabled={running || countdown !== null} aria-label={t('Don’t log this')} data-no-log />
    <span>{t('Don’t log this')}</span>
    <span className="sub">{noLog ? t('Your sets are not saved anywhere.') : t('For a set you do not want in your history.')}</span>
  </div>

  // ---------------------------------------------------------------------------------------------
  // Settings from and to ONE routine slot (the shared shape, any device can run it)

  // (The list of every machine slot of every routine is gone, owner 2026-12-10: members don't care
  // which routine an exercise came from. A class still loads its slot through usePlanned.)
  const usePlanned = ({ rt, e, i }) => {
    const v = cleanVitruvianSettings(e.vitruvian)
    patch({ exId: e.id, mode: v.mode, reps: v.reps, routineId: rt.id, slot: i, ...(v.mode === 'echo' ? { echoLevel: v.echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v.eccentricPct) } : { kgPerCable: v.kgPerCable }) })
  }
  // A coached member's own routine slots (single coached member): their settings, never saved back.
  const memberSlots = cur && cur.kind === 'member' ? (peopleData.current.get(cur.id)?.routines || []).flatMap(rt => (rt?.ex || []).map((e, i) => ({ rt, e, i })))
    .filter(x => cleanVitruvianSettings(x.e?.vitruvian) && TRAINER_MODES.includes(x.e.vitruvian.mode) && !x.e.vitruvian.justLift) : []
  // Shown without a leading "Cable" or "Vitruvian" (owner, 2026-12-12: "it doesn't need to say Cable on
  // the Vitruvian"; lib/cable-exercises.ts shortName, the picker's). Display only: the library name and
  // what is logged stay as they are.
  const nameOf = (id, who = cur) => shortName((who && peopleData.current.get(who.id)?.exNames?.[id]) || exerciseNameText(exOr(id)))

  const saveSlot = (routineId, slot) => {
    // The shared shape is in 0.5 kg steps: whole pounds go in as the nearest (log-set.ts settingsOfResult).
    const v = cleanVitruvianSettings(mode === 'echo' ? { mode, reps, echoLevel, eccentricPct: ecc } : { mode, reps, kgPerCable: Math.max(0.5, Math.round(kg * 2) / 2) })
    if (!v || !slotMatches(useStore.getState().S.routines, routineId, slot, exId)) { toast(t('No routine has this exercise yet.')); return }
    let name = ''
    update(st => {
      const rt = (st.routines || []).find(r => r?.id === routineId)
      // The slot's coaching cues switch (coach-cues.ts) and its sides order (machine-sides.ts) stay:
      // they are not on the lift view's settings.
      if (rt && rt.ex?.[slot] && String(rt.ex[slot].id) === String(exId)) {
        const { cues, sides } = rt.ex[slot].vitruvian || {}
        rt.ex[slot].vitruvian = { ...v, ...(cues ? { cues } : {}), ...(sides === 'both' || sides === 'alternate' ? { sides } : {}) }
        name = rt.name || ''
      }
    })
    setFromSlot({ routineId, slot })
    toast(t('Saved on {0}', name))
  }
  // Your own set only: never onto your routines for someone else's.
  const canSave = !rot || (cur && cur.kind === 'me' && rot.pattern === 'single')
  const saveTargets = fromSlot && slotMatches(routines, fromSlot.routineId, fromSlot.slot, exId)
    ? [{ routineId: fromSlot.routineId, slot: fromSlot.slot, name: (routines || []).find(r => r?.id === fromSlot.routineId)?.name || '' }]
    : routinesWith(routines, exId)

  /** The routines that hold the exercise on screen, in a sheet; a tap saves there as before. */
  const openSaveSheet = () => {
    const targets = saveTargets
    useUI.getState().openSheet(close => <SaveToRoutineSheet targets={targets} onPick={x => { close(); saveSlot(x.routineId, x.slot) }} />)
  }

  /** The cable exercises the machine can do (components/CableExercisePicker.jsx): one tap sets it. */
  const pickExercise = () => cableExercisePicker({ current: val.exId, onPick: ex => patch({ exId: ex.id }) })

  // ---------------------------------------------------------------------------------------------
  // Training together: who, how, and the rotation

  const meCand = { id: meId, name: t('Me'), kind: 'me', unit: myUnit }
  const candidates = [
    meCand,
    ...(members || []).map(m => ({ id: m.id, name: m.firstName, kind: 'member', unit: m.unit === 'lb' ? 'lb' : 'kg' })),
    // The people let in to the studio with the session's code (they take turns on this machine; their
    // sets go to their own history). A chip each: picking them and Start stay the host's taps.
    ...sess.joiners.map(p => ({ id: p.id, name: p.firstName, kind: 'partner', unit: p.unit })),
    ...guests,
  ]
  const circuits = (routines || []).filter(rt => (rt?.ex || []).some(e => cleanCircuit(e?.sgCircuit))).map(rt => ({ id: rt.id, name: rt.name || '', rounds: (rt.ex || []).map(e => cleanCircuit(e?.sgCircuit)?.rounds).find(Boolean) || 0 }))
  // The shared picker (owner, 2026-12-17): the circuits searchable and in groups by person, the
  // routines of the people picked first. Training mode: your own only.
  const circuitRoutines = useMemo(() => (routines || []).filter(rt => (rt?.ex || []).some(e => cleanCircuit(e?.sgCircuit))), [routines])
  const circuitAll = useCatalogue(circuitRoutines, finderCtx)
  const circuitItems = appMode === 'coach' ? circuitAll : ownOnly(circuitAll)
  const pickedNames = picked.map(id => candidates.find(c => c.id === id)).filter(c => c && c.kind !== 'me').map(c => c.name)
  const circuitShown = groupItems(circuitItems, { first: pickedNames }).flatMap(g => g.items)
  const circuitFirstId = circuitShown[0]?.id || circuits[0]?.id || ''
  const previewOf = (id, actions) => { const rt = (routines || []).find(r => r?.id === id); if (rt) previewRoutine(rt, actions) }
  // Classes (lib/trainer-classes.ts): routines made only of circuits, one after the other, each
  // with exactly one machine slot. A client's routine with a warm-up block is not a class.
  const isMachineSlot = e => !!cleanVitruvianSettings(e?.vitruvian) && TRAINER_MODES.includes(e.vitruvian.mode) && !e.vitruvian.justLift
  const classes = classesOf(routines, isMachineSlot)
  // What the machine can run, as Solo reads it: a cable exercise, or machine settings saved on the slot.
  const cableIds = useMemo(() => new Set(cableExercises(allExercises({ customEx: useStore.getState().S.customEx, exMerged: useStore.getState().S.exMerged })).map(c => String(c.ex.id))), [routines])
  const canRunSlot = e => isMachineSlot(e) || cableIds.has(String(e?.id))
  // A routine that is not a class, handed over to train together (lib/trainer-classes.ts
  // routinePlanOf): run whole, as a class's parts. Only through classSel, which only useClass sets.
  const selClass = classSel ? classes.find(c => c.id === classSel.id)
    || routinePlanOf((routines || []).find(r => r && String(r.id) === classSel.id), canRunSlot, isMachineSlot) : null
  const selPart = selClass ? selClass.parts[classSel.part] || null : null
  /** A handed routine's stations-only part is on: nothing is loaded, nothing starts or arms (start(), autoHere). */
  const onStationsPart = !!selPart?.stationsOnly
  stationsPartRef.current = onStationsPart
  /** The machine settings of a class circuit's machine slot, as a person's starting point. */
  const partBase = (cls, part) => {
    const rt = (routines || []).find(r => r?.id === cls.id)
    const p = cls.parts[part]
    const v = cleanVitruvianSettings(rt?.ex?.[p.slot]?.vitruvian)
    return { exId: p.exId, v, routineId: cls.id, slot: p.slot }
  }
  /** A machine superset on your own: the dial you last set on each of its slots, so A1 round 2
   *  comes back at A1 round 1's weight, not the slot's (Foundation) one. Emptied with a new class. */
  const supersetDial = useRef(new Map())
  /** One tap: the machine exercise and settings of circuit `part`, Group circuit, its stations and rounds. */
  const useClass = (cls, part = 0) => {
    const rt = (routines || []).find(r => r?.id === cls.id)
    const p = cls.parts[part]
    if (!rt || !p) return
    // A stations-only part (a handed routine's warm-up, a circuit with no machine): nothing loads.
    if (p.stationsOnly) { setCircuitId(cls.id); setClassSel({ id: cls.id, part }); return }
    const e = rt.ex[p.slot]
    if (isMachineSlot(e)) usePlanned({ rt, e, i: p.slot })
    // A cable slot with no machine settings (a handed routine's): the exercise and its reps, as Solo loads it.
    else patch({ exId: String(e.id), routineId: rt.id, slot: p.slot, ...(Number(e.reps) > 0 ? { reps: Math.min(30, repsPerSide(Number(e.reps), e)) } : {}) })
    const kept = p.superset && !rotRef.current ? supersetDial.current.get(`${cls.id}|${p.slot}`) : null
    if (kept) patch(kept)
    // A machine superset's set has no stations: people together take turns on it (partner).
    setPattern(p.stations.length ? 'group' : 'partner')
    setCircuitId(cls.id)
    setSetsEach(p.rounds)
    setClassSel({ id: cls.id, part })
  }
  /** A class picked from the list: loaded, and back to the lift view with it. */
  const pickClass = cls => { rearmFirstLift(); supersetDial.current.clear(); setHeld(null); useClass(cls); setView('lift') }
  // A set, its countdown or a session keeps its view: a rotation is Group.
  const shownWay = rot ? 'group' : way
  const wayRef = useRef(shownWay)
  wayRef.current = shownWay

  // ---------------------------------------------------------------------------------------------
  // Sides (lib/machine-sides.ts): which exercise is one-sided, which side is up, in what order.

  /** A class (or a shelf workout run in Solo) is what is loaded. */
  const classOn = !!selPart && (shownWay === 'group' || (shownWay === 'solo' && !!solo?.shelf && selClass?.id === solo.routineId))
  /** A class's one-sided move is already two slots (Side 1, Side 2): the side is the class's, not expanded again. */
  const partSide = classOn && String(selPart.exId) === String(val.exId) ? classSide(selPart) : null
  const slotAt = (routineId, i) => {
    if (String(routineId) === CHECK_ROUTINE_ID && checkRef.current) return checkRef.current.routine.ex[i] ?? null
    const rt = (useStore.getState().S.routines || []).find(x => x && String(x.id) === String(routineId))
    return rt?.ex?.[i] ?? null
  }
  /** The routine slot a set's settings came from (null: none, or someone else's): its "per side" switch and its own order. */
  const planSlotFor = p => {
    const ex0 = p ? p.choice.exId : val.exId
    if (classOn && selClass && String(selPart.exId) === String(ex0)) return slotAt(selClass.id, selPart.slot)
    const ref = p ? (p.kind === 'me' && p.choice.routineId != null ? { routineId: p.choice.routineId, slot: p.choice.slot } : null) : fromSlot
    return ref ? slotAt(ref.routineId, ref.slot) : null
  }
  /** Whether a person's exercise (null: your own set) is done one side at a time, as this trainer's turns. */
  const oneSidedFor = p => {
    const ex0 = p ? p.choice?.exId : val.exId
    if (!ex0 || isJustLift(ex0) || (!p && shownWay === 'quick')) return false
    if (classOn && classSide(selPart) && String(selPart.exId) === String(ex0)) return false
    const ex = exOr(String(ex0))
    const name = p ? peopleData.current.get(p.id)?.exNames?.[ex0] : null
    const slot = planSlotFor(p)
    // "As programmed" (Coach settings): the routine lists each side, so only a slot marked per side splits.
    if (!splitsSides(sidesModeFor({ session: sessionSides, slot, setting: sidesSetting }), slot)) return false
    return isOneSided(ex.missing ? (name ? { n: name, custom: true } : null) : ex, slot)
  }
  const sidesMode = sidesModeFor({ session: sessionSides, slot: planSlotFor(cur), setting: sidesSetting })
  const sideOpts = { mode: sidesMode, oneSided: oneSidedFor }
  /** The side of the set about to run (or running): the person on's, yours, or the class part's. */
  const curSided = cur ? oneSidedFor(cur) : oneSidedFor(null)
  const curSide = partSide || (curSided ? (cur ? sideOf(rot, cur.id) : ownSide) : null)
  const sideWord = sd => (sd === 'L' ? t('Left') : t('Right'))
  const sidesModeRef = useRef(sidesMode)
  sidesModeRef.current = sidesMode
  const oneSidedRef = useRef(oneSidedFor)
  oneSidedRef.current = oneSidedFor
  const sideNowRef = useRef({ side: null, sided: false })
  sideNowRef.current = { side: curSide, sided: !partSide && curSided }
  /** Says whose side is up between sets, with Voice rep sounds only: "Sam, left side", or "Right side" on your own. */
  const sayTurn = (side, name) => { if (repSoundsOf(useStore.getState().S) === 'voice') sayCue(sidePhrase(side, name), true) }
  const pickWay = w => {
    if (!WAYS.includes(w)) return
    if (w !== way) rearmFirstLift()
    setWay(w)
    writeWay(w)
    if (w === 'group') setView(classes.length && !selClass ? 'classes' : 'lift')
  }

  // Solo: your routines (today's first) with the slots the machine can run: a cable exercise, or
  // machine settings saved on the slot (canRunSlot, above). One tap loads the first; each logged set moves it on.
  const soloList = useMemo(() => {
    let today = []
    try { today = effectiveRoutines(useStore.getState().S, todayISO()).map(r => String(r.id)) } catch { today = [] }
    const list = soloRoutines(routines, e => isMachineSlot(e) || cableIds.has(String(e.id)), today).map(r => ({ ...r, today: today.includes(r.id) }))
    // The Strength check running: its own routine first (never one of your routines, never saved).
    return check ? [{ id: CHECK_ROUTINE_ID, name: check.routine.name, steps: soloSteps(check.routine, () => true), today: false }, ...list] : list
  }, [routines, cableIds, check])
  const soloRt = solo ? soloList.find(r => r.id === solo.routineId) || null : null
  /** Loads a step of the routine being run onto the screen (the slot's machine settings, or its reps). */
  const applyStep = run => {
    const rt = soloList.find(r => r.id === run?.routineId)
    const st = rt?.steps[run.step]
    if (!st) return
    const v = cleanVitruvianSettings(st.vitruvian)
    const capNow = machine.capFor(meId)
    if (v && TRAINER_MODES.includes(v.mode) && !v.justLift) {
      patch({ exId: st.exId, routineId: rt.id, slot: st.slot, mode: v.mode, reps: v.reps, ...(v.mode === 'echo' ? { echoLevel: v.echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v.eccentricPct) } : { kgPerCable: Math.min(capNow, v.kgPerCable) }) })
    } else {
      // A "per side" slot's reps are both sides together: one side on the machine is half of them.
      patch({ exId: st.exId, routineId: rt.id, slot: st.slot, ...(st.reps ? { reps: Math.min(30, repsPerSide(st.reps, slotAt(rt.id, st.slot))) } : {}) })
    }
  }
  /** The Vitruvian only shelf's classes (the ones Group lists there). */
  const shelfClasses = shelvesOf(classes).find(sh => sh.key === 'vitruvian')?.items || []
  // A shelf workout runs the way Group runs it (useClass, nextCircuit: A1, A2, round by round, sides);
  // each set you lift moves it on.
  const pickSolo = rt => {
    rearmFirstLift()
    const cls = shelfClasses.find(c => c.id === rt.id)
    if (cls) { supersetDial.current.clear(); useClass(cls, 0); setSolo({ ...startRun(cls.id), shelf: true }); return }
    const run = startRun(rt.id); setSolo(run); applyStep(run)
  }
  const openSoloSheet = () => {
    const list = soloList
    const shelf = shelfClasses
    useUI.getState().openSheet(close => <SoloRoutineSheet solo={list} shelf={shelf} close={close}
      routines={routines} ctx={finderCtx} training={appMode !== 'coach'}
      onPick={id => { const rt = list.find(r => r.id === id) || shelf.find(c => c.id === id); if (rt) { cancelAuto(); pickSolo(rt) } }} />)
  }
  const soloNext = () => { if (!solo || inSetRef.current) return; const run = nextStep(solo); setSolo(run); applyStep(run) }
  /** A set of yours was logged while a routine runs: the next set, or the next exercise. */
  const soloAfterSet = () => {
    const run = soloRef.current
    if (run?.shelf) { if (selClass?.id === run.routineId) nextCircuit(); return }
    const rt = run ? soloList.find(r => r.id === run.routineId) : null
    if (!rt) return
    const next = afterSet(run, rt.steps)
    setSolo(next)
    if (next.step !== run.step) applyStep(next)
  }
  const soloRef = useRef(solo)
  soloRef.current = solo

  // ---------------------------------------------------------------------------------------------
  // The Strength check (owner, 2026-12-18; lib/strength-check.ts, docs/dev/vitruvian.md "Strength
  // check"): a setup sheet, then its routine in Solo, set by set, each filed as always with the
  // check's tag; when its last set is in, the result.

  /** The checks so far: yours (history and the session running), or a roster client's kept sets. */
  const checksFor = person => {
    const S = useStore.getState().S
    return person ? checksOf(cleanCoachLog(S.coachLog)[person.id] || []) : checksOf(S.workouts, S.active ? [S.active] : [])
  }
  const startCheck = cfg => {
    cancelAuto()
    const routine = checkRoutine(cfg.moves, { level: cfg.level, ecc: cfg.ecc, name: t('Strength check') })
    setWay('solo')
    writeWay('solo')
    setCheckLoad(true)
    setCheck({ id: newCheckId(), routine, moves: cfg.moves, level: cfg.level, ecc: cfg.ecc, notes: cfg.notes || {}, person: cfg.person || null })
  }
  const openCheckSetup = (person = null) => {
    useUI.getState().openSheet(close => <StrengthCheckSetup setup={nextSetup(checksFor(person))} person={person} close={close}
      onStart={cfg => startCheck({ ...cfg, person })} />)
  }
  /** Loaded once its routine is in the Solo list (the render after startCheck). */
  const [checkLoad, setCheckLoad] = useState(false)
  useEffect(() => {
    if (!checkLoad || !check) return
    setCheckLoad(false)
    const rt = soloList.find(r => r.id === CHECK_ROUTINE_ID)
    if (rt) pickSolo(rt)
  }, [checkLoad, check])
  /** The last set of the check is in: the result, then the check is over. */
  useEffect(() => {
    if (!check || !solo || solo.routineId !== CHECK_ROUTINE_ID || solo.shelf) return
    if (!runFinished(solo, soloSteps(check.routine, () => true))) return
    const { id, person } = check
    setCheck(null)
    setSolo(null)
    const list = checksFor(person)
    useUI.getState().openSheet(() => <div data-sc-result={id}>
      <StrengthCheckCard checks={list} unit={myUnit} pickId={id} name={person?.name || ''} nameOf={x => shortName(exerciseNameText(exOr(String(x))))} />
    </div>)
  }, [solo, check])
  /** Next circuit of the class: before the start it just loads; during a group session the same people go on. */
  const nextCircuit = () => {
    if (!selClass || classSel.part + 1 >= selClass.parts.length) return
    const was = selClass.parts[classSel.part]
    if (was?.superset && !rotRef.current) supersetDial.current.set(`${selClass.id}|${was.slot}`, mode === 'echo' ? { mode, reps, echoLevel, eccentricPct: ecc } : { mode, reps, kgPerCable: kg })
    const part = classSel.part + 1
    useClass(selClass, part)
    const r0 = rotRef.current
    const on = r0 || held
    if (!on) return
    const p = selClass.parts[part]
    // A stations-only part (a handed routine's): the people are kept, the machine's rotation ends
    // (nothing is on it); its Next takes them on to the next machine part.
    if (p.stationsOnly) {
      if (r0) setHeld({ people: r0.people.map(c => ({ id: c.id, name: c.name, kind: c.kind, unit: c.unit })), pattern: r0.pattern })
      setRot(null)
      stationLogged.current = new Set()
      setLast(null)
      return
    }
    const base = partBase(selClass, part)
    try {
      // No stations: taking turns. Stations: the circuit, unless the host chose Partner on a circuit
      // (a handed routine's plain exercise, or a part with no machine, before it: those had none).
      const plainBefore = !was?.stations.length || !!was?.stationsOnly
      // One person: Group on a circuit when it is someone you coach (as startTogether), else set after set.
      const one = on.people.length === 1
      const pat = one ? (p.stations.length && on.people[0].kind !== 'me' ? 'group' : 'single')
        : on.pattern === 'single' ? 'single' : !p.stations.length ? 'partner' : on.pattern === 'group' || plainBefore ? 'group' : 'partner'
      if (pat === 'group') peopleData.current.set('__circuit', { name: selClass.name, routineId: selClass.id })
      setRot(newRotation({ pattern: pat, people: on.people.map(c => ({ id: c.id, name: c.name, kind: c.kind, unit: c.unit, choice: choiceFor(c, base) })), setsEach: p.rounds, stations: p.stations }))
      setHeld(null)
      stationLogged.current = new Set()
      setLast(null)
    } catch (e) { setSetupProblem(e?.message || String(e)) }
  }
  // Shelves (owner, 2026-12-11): the classes, then "Vitruvian only" (lib/trainer-classes.ts shelvesOf),
  // each with its own search and "Next class" once it holds CLASS_SEARCH_FROM or more.
  // The Vitruvian only shelf also has the chip rows (lib/solo-plan.ts shelfChips): the search narrows
  // within the chips picked, and a chip picked lists its workouts without a search.
  // Training mode: a member's routines that happen to be shaped like a class ("Sam · … · Studio") are
  // not in the list (the roster says whose they are, lib/routine-tags.js collectionOf). The classes
  // and the Vitruvian shelf stay: Group is for them. A routine handed over still loads (`classes`).
  const listedClasses = appMode === 'coach' ? classes
    : classes.filter(c => collectionOf((routines || []).find(r => r && String(r.id) === String(c.id)) || { name: c.name }, finderCtx).collection !== 'members')
  const shelves = shelvesOf(listedClasses).map(sh => {
    const q = classQuery[sh.key] || ''
    const many = sh.items.length >= CLASS_SEARCH_FROM
    const vit = sh.key === 'vitruvian'
    const pick = vit ? shelfPick : SHELF_ALL
    const searched = q.trim() ? findClasses(sh.items, q) : sh.items
    const chips = vit ? shelfChips(sh.items, searched, pick) : { focus: [], minutes: [] }
    const picked = shelfPicked(pick)
    const narrowed = filterShelf(searched, pick)
    const shown = !many ? narrowed : q.trim() ? narrowed.slice(0, CLASS_LIST_MAX) : picked ? narrowed : []
    return { ...sh, q, many, chips, picked, upcoming: nextClass(sh.items, lastClass), shown }
  })
  const classSubtitle = c => {
    const ss = supersetCount(c)
    return [shortName(exerciseNameText(exOr(c.parts[0].exId))), ss ? t('{0} supersets', ss) : c.parts.length > 1 ? t('{0} circuits', c.parts.length) : ''].filter(Boolean).join(' · ')
  }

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

  // A routine handed over from Coach mode or Find a routine (lib/trainer-handoff.js, owner
  // 2026-12-17): loaded once as the screen opens, the way a tap in its own lists loads it. With a
  // person: Group, the class or circuit loaded and that person picked (a guest with their name: a
  // roster member's sets are kept for them on your account, S.coachLog; their own account instead
  // once coach mode has it). It never
  // connects to the machine and never starts a set: Connect and Start stay the coach's taps.
  useEffect(() => {
    const h = takeHandoff()
    if (!h) return
    // A Strength check (Progress, Home, a client's page): its setup sheet, nothing loads before Start.
    if (h.strengthCheck) { openCheckSetup(h.person || null); return }
    const rt = (routines || []).find(r => r && String(r.id) === h.routineId)
    if (!rt) return
    const cls = classes.find(c => c.id === String(rt.id)) || null
    const goGroup = (plan = null) => { setWay('group'); writeWay('group'); if (cls || plan) pickClass(cls || plan); else { setView('lift'); if (circuits.some(c => String(c.id) === String(rt.id))) { setPattern('group'); setCircuitId(rt.id) } } }
    if (h.person) {
      // Not a class (owner 2026-12-18, "Train together with Sam"): the whole routine, as a class's
      // parts (routinePlanOf) run by the same Group flow: a circuit with its stations and rounds, a
      // plain exercise taking turns for its sets, then the next, Next circuit or Auto moving on.
      // withMe ("Join Sam (take turns)"): you are picked first, then them. Without ("Coach Sam on the
      // Vitruvian", owner 2026-12-18): only them; their sets are kept for them, none in your history.
      goGroup(!cls ? routinePlanOf(rt, canRunSlot, isMachineSlot) : null)
      if (h.withMe) setPicked(ids => (ids.includes(meId) ? ids : [meId, ...ids]))
      // Picked at once by name; a member's own account takes the place once the coach tools are
      // there (they come with the first /api/me, after the screen opens; the effect below).
      const g = addGuest(h.person.name)
      if (h.person.uid) handedMember.current = { uid: h.person.uid, guestId: g.id }
      return
    }
    const run = soloList.find(r => r.id === String(rt.id)) || shelfClasses.find(c => c.id === String(rt.id))
    if (run) { setWay('solo'); writeWay('solo'); pickSolo(run); firstLiftHold.current = true; return }
    if (cls) { goGroup(); return }
    toast(t('Nothing in this routine runs on the machine.'))
  }, [])

  /** A member handed over with their account (Coach mode): swapped in for their named guest once coach mode is here. */
  const handedMember = useRef(null)
  useEffect(() => {
    const hm = handedMember.current
    if (!hm || !coach) return undefined
    handedMember.current = null
    let live = true
    void (async () => {
      try {
        const r = await coach.members(localDay())
        const list = Array.isArray(r?.members) ? r.members : []
        const m = list.find(x => x.id === hm.uid)
        if (!live || !m) return
        for (const x of list) peopleData.current.set(x.id, { routines: x.routines, workouts: x.workouts, exNames: x.exNames || {} })
        setMembers(list)
        setGuests(gs => gs.filter(x => x.id !== hm.guestId))
        setPicked(ids => (ids.includes(m.id) ? ids.filter(x => x !== hm.guestId) : ids.map(x => (x === hm.guestId ? m.id : x))))
      } catch { /* stays their named guest */ }
    })()
    return () => { live = false }
  }, [coach])

  // Someone let in to the studio: picked for the next start (a chip the host can untick), as the old
  // partner session's friends were once they joined. Someone who left: unpicked. Only the setup's
  // picks: a running rotation is never changed by what the session says.
  const joinerIds = sess.joiners.map(j => j.id).join('\n')
  const seenJoiners = useRef(new Set())
  useEffect(() => {
    const now = sess.joiners.map(j => j.id)
    const fresh = now.filter(id => !seenJoiners.current.has(id))
    for (const id of fresh) seenJoiners.current.add(id)
    setPicked(ids => {
      let next = ids.filter(id => !(seenJoiners.current.has(id) && !now.includes(id)))
      for (const id of fresh) if (!next.includes(id) && next.length < 6) next = [...next, id]
      return next.length === ids.length && next.every((x, i) => x === ids[i]) ? ids : next
    })
  }, [joinerIds])

  const addGuest = (name = '') => {
    const n = guests.length + 1
    // A guest has no profile: the weights show in yours. A name when one came with a routine from
    // Coach mode (a client with no account: a roster member's sets are kept for them on your account).
    const g = { id: `guest:${Date.now().toString(36)}${n}`, name: typeof name === 'string' && name ? name : t('Guest {0}', n), kind: 'guest', unit: myUnit }
    setGuests(gs => [...gs, g])
    setPicked(ids => (ids.length < 6 ? [...ids, g.id] : ids))
    return g
  }
  const toggle = id => setPicked(ids => (ids.includes(id) ? ids.filter(x => x !== id) : ids.length < 6 ? [...ids, id] : ids))

  /** A person's starting settings for `exId`: what they really lifted last time, built on (lib/vit-weights.ts), else their routine slot, else 5 kg; within their cap. */
  // `base`: a class circuit's machine slot (partBase). Your own settings then come from THAT slot,
  // never from the first routine that happens to have the same exercise (another class).
  // Each person's plan (last time, today, where Save writes) goes into weightPlans for the board.
  const choiceFor = (c, base = null) => {
    const ex0 = base ? base.exId : exId
    const S0 = useStore.getState().S
    const data = c.kind === 'me' ? { routines, workouts: null } : peopleData.current.get(c.id) || {}
    const own = c.kind === 'me' && base?.v ? { v: base.v, routineId: base.routineId, slot: base.slot } : slotSettings(data.routines, ex0)
    const v = own?.v || base?.v
    const capC = machine.capFor(c.id)
    const mode0 = v ? v.mode : mode
    // Where their past sets are: your history, a roster member's kept sets, a linked member's lines.
    const cp = rosterGuest(c)
    const today = localDay()
    const past = (c.kind === 'me' ? setsFromWorkouts(S0.workouts, ex0, unitOf(c.unit))
      : cp ? setsFromCoachLog(cleanCoachLog(S0.coachLog)[cp.id], ex0)
        : c.kind === 'member' ? setsFromLines(data.workouts, ex0, unitOf(c.unit)) : []).filter(x => x.d !== today)
    // The slot the weight would come from (and Save writes to): your own; a roster member's routine
    // of yours when the loaded one is named for them; never a linked member's or a class's for a guest.
    const slotRt = own?.routineId ? (c.kind === 'me' ? routines : data.routines)?.find(r => r?.id === own.routineId)
      : base?.routineId ? (routines || []).find(r => r?.id === base.routineId) : null
    const slotIdx = own?.routineId ? own.slot : base?.slot
    const slotCfg = slotRt?.ex?.[slotIdx] || null
    // Only a slot that is this person's own may outrank what they lifted or take their weights: your
    // own routine (not a class's, which every guest starts from, nor a roster member's), a roster
    // member's routine of yours named for them, a linked member's own routine (no save time, no Save).
    const mineOnly = c.kind === 'me' && !!slotRt && collectionOf(slotRt, { coach: true, people: memberNames(S0.coachPeople) }).collection === 'own'
    const forThem = !!cp && !!base?.routineId && routinesOf(routines, cp.name).some(r => r.id === base.routineId)
    const saveTo = mineOnly && own?.routineId ? { routineId: own.routineId, slot: own.slot }
      : forThem ? { routineId: base.routineId, slot: base.slot } : null
    const ownSlot = mineOnly || forThem || (c.kind === 'member' && !!own?.routineId)
    let kgStart
    let echo = null
    if (mode0 === 'echo') {
      echo = lastEcho(past)
      kgStart = floorToUnit(startingKg({ slotKg: v?.kgPerCable ?? null, lastTopW: null, unit: c.unit, cap: capC }), unitOf(c.unit), capC)
      weightPlans.current.delete(`${c.id}|${ex0}`)
    } else {
      const wp = planWeight({
        exId: ex0, mode: mode0, sets: past, unit: unitOf(c.unit), cap: capC,
        slotKg: v?.kgPerCable ?? null, slotSavedAt: ownSlot ? slotSavedAtOf(slotRt) : null,
        slot: slotCfg ? { sets: slotCfg.sets, reps: v?.reps ?? slotCfg.reps, repsMin: slotCfg.repsMin, prog: slotCfg.prog, inc: slotCfg.inc } : (v?.reps ? { reps: v.reps } : null),
        routineProg: slotRt?.prog ?? null, progDefault: S0.progDefault ?? null,
      })
      kgStart = floorToUnit(wp.todayKg, unitOf(c.unit), capC)
      weightPlans.current.set(`${c.id}|${ex0}`, { plan: wp, todayKg: kgStart, saveTo, name: cp ? cp.name : c.name, kind: c.kind, unit: unitOf(c.unit) })
    }
    return {
      exId: ex0, mode: mode0, reps: v?.reps ?? reps, kgPerCable: kgStart,
      echoLevel: echo?.echoLevel ?? v?.echoLevel ?? echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, echo?.eccentricPct ?? v?.eccentricPct ?? ecc),
      // Only your own slot is ever a place to save to.
      routineId: c.kind === 'me' ? own?.routineId ?? null : null, slot: c.kind === 'me' ? own?.slot ?? null : null,
    }
  }

  const startTogether = () => {
    setSetupProblem('')
    const people = picked.map(id => candidates.find(c => c.id === id)).filter(Boolean)
    if (!people.length) return
    // One person: set after set, unless it is someone you coach through a circuit (owner 2026-12-18,
    // "Coach Sam on the Vitruvian"): then Group, so their stations are ticked and kept for them.
    // Only on a loaded circuit with stations (a class's or a handed routine's part): Group's switch
    // hides below two people, so `pattern` alone may be left over from before.
    const coachedCircuit = !!(selClass && selClass.id === circuitId && selPart?.stations?.length) && pattern === 'group'
    const pat = people.length === 1 ? (coachedCircuit && people[0].kind !== 'me' ? 'group' : 'single') : pattern
    // A handed routine's stations-only part first (its warm-up): the people are set, nothing is on
    // the machine; Next takes them to the first machine part. Started by this tap, as below.
    if (onStationsPart && selClass && circuitId === selClass.id) {
      setHeld({ people: people.map(c => ({ id: c.id, name: c.name, kind: c.kind, unit: c.unit })), pattern: pat })
      liftedNow.current = new Map()
      setWeightsSaved(new Set())
      rearmFirstLift()
      return
    }
    let stations = []
    let circuitName = ''
    if (pat === 'group') {
      const rt = (routines || []).find(r => r?.id === circuitId) || (routines || []).find(r => r?.id === circuitFirstId)
      if (!rt) { setSetupProblem(t('A group circuit takes its other stations from one of your circuit routines. Make one first.')); return }
      circuitName = rt.name || ''
      // A class's circuit: only that circuit's stations (its machine slot by place, not by id).
      const cls = selClass && selClass.id === rt.id && selPart && String(selPart.exId) === String(exId) ? selClass : null
      stations = cls ? selPart.stations
        : (rt.ex || []).filter(e => e?.id != null && String(e.id) !== String(exId)).map(e => ({ id: String(e.id), reps: Number(e.reps) || Number(e.repsMax) || Number(e.repsMin) || 0, sec: Number(e.sec) || 0 }))
      peopleData.current.set('__circuit', { name: circuitName, routineId: rt.id })
      if (cls && classes.some(c => c.id === cls.id)) { writeLastClass(cls.id); setLastClass(cls.id) }
    }
    // A class circuit's machine slot; a handed routine's part also when taking turns (its slot's weight).
    const base = (pat === 'group' || selPart?.plain) && selClass && selClass.id === circuitId && selPart && String(selPart.exId) === String(exId) ? partBase(selClass, classSel.part) : null
    try {
      const r = newRotation({ pattern: pat, people: people.map(c => ({ id: c.id, name: c.name, kind: c.kind, unit: c.unit, choice: choiceFor(c, base) })), setsEach, stations })
      setRot(r)
      stationLogged.current = new Set()
      liftedNow.current = new Map()
      setWeightsSaved(new Set())
      // Started by this tap: the first set may start by lifting the handles (Auto), and who is on says their side.
      rearmFirstLift()
      const first = onMachine(r)
      if (first && oneSidedFor(first)) sayTurn('L', first.name)
    } catch (e) { setSetupProblem(e?.message || String(e)) }
  }
  /**
   * "Save {name}'s weights" (owner 2026-12-18), only on that tap: the weight each exercise was last
   * lifted at this session goes into the slot it came from (your own routine's; a roster member's
   * routine of yours). Only the kg per cable changes, in the shape's 0.5 kg steps; the mode, reps,
   * cues and sides stay. Not an Echo slot, not a slot set to another mode family.
   */
  const saveWeights = personId => {
    const items = [...liftedNow.current.values()].filter(x => x.personId === personId && x.saveTo)
    const names = new Set()
    update(st => {
      for (const x of items) {
        if (!slotMatches(st.routines, x.saveTo.routineId, x.saveTo.slot, x.exId)) continue
        const rt = st.routines.find(r => r?.id === x.saveTo.routineId)
        const e = rt.ex[x.saveTo.slot]
        const v = cleanVitruvianSettings(e.vitruvian)
        if (!v || v.mode === 'echo' || modeFamily(v.mode) !== modeFamily(x.mode)) continue
        e.vitruvian = { ...e.vitruvian, kgPerCable: Math.max(0.5, Math.round(x.kgPerCable * 2) / 2) }
        names.add(rt.name || '')
      }
    })
    setWeightsSaved(s0 => new Set([...s0, personId]))
    toast(names.size ? t('Saved on {0}', [...names].join(', ')) : t('No routine has this exercise yet.'))
  }
  /** Who "Save … weights" is offered for: one row a person who lifted a weight this session. */
  const saveRows = () => {
    const by = new Map()
    for (const x of liftedNow.current.values()) {
      const was = by.get(x.personId)
      by.set(x.personId, { personId: x.personId, kind: x.kind, name: x.name, canSave: !!(was?.canSave || x.saveTo) })
    }
    return [...by.values()].filter(x => x.canSave || x.kind === 'member')
  }
  /** The board's weight line for one person: "Last time 18 kg × 10 · Today 19 kg". */
  const weightLine = id => {
    const p = rot?.people.find(x => x.id === id)
    if (!p || p.choice.mode === 'echo') return ''
    const wp = weightPlans.current.get(`${id}|${p.choice.exId}`)
    const u = unitOf(p.unit)
    const w = kgv => `${fmtWeight(kgv, u)} ${u}`
    const last = wp?.plan.last ? (wp.plan.last.reps != null ? t('Last time {0} × {1}', w(wp.plan.last.kgPerCable), wp.plan.last.reps) : t('Last time {0}', w(wp.plan.last.kgPerCable))) : ''
    const why = !wp ? '' : wp.plan.capped ? t("the machine's most") : wp.plan.kind === 'deload' ? t('eased back') : wp.plan.kind === 'slot' && wp.plan.last ? t('from the routine') : ''
    return [last, t('Today {0}', w(p.choice.kgPerCable)), why].filter(Boolean).join(' · ')
  }
  const saveBlock = saveRows().length > 0 ? <div className="vt-row" data-save-weights>
    {saveRows().map(x => (x.canSave
      ? <Button key={x.personId} onClick={() => saveWeights(x.personId)} disabled={weightsSaved.has(x.personId)} data-save-weights-for={x.personId}>
        {x.kind === 'me' ? t('Save my weights') : t("Save {0}'s weights", x.name)}</Button>
      : <span key={x.personId} className="sub" data-weights-not-saved={x.personId}>{t("{0}'s routine is in their own app: change it there.", x.name)}</span>))}
  </div> : null
  /**
   * "+ Add someone" (owner 2026-12-18, "pop in another person"): the person goes into the turns at
   * once, last in the order, mid-workout too (lib/machine-rotation.ts addPerson; a one-sided move
   * starts them on the Left). Their weights as at Start: their history, built on (choiceFor). On a
   * stations-only part they join the people kept for the next machine part. Only this tap adds
   * anyone: the live session's joiners are offered here, never put in by themselves. It does not end
   * Auto (owner 2026-12-18): the chain goes on for whoever is up (its "Arm for {name}" names the new
   * person when they are); a machine that was waiting for nobody with the chain already ended gets
   * "Lift to start" armed again for the new order. A roster client linked to an account comes in as
   * that account (loaded first when Load my members was not tapped), so their sets go to it.
   */
  const joinIn = c => {
    if (!c) return
    setPicked(ids => (ids.includes(c.id) ? ids : [...ids, c.id]))
    const person = { id: c.id, name: c.name, kind: c.kind, unit: c.unit }
    const r0 = rotRef.current
    if (r0) {
      if (r0.people.some(x => x.id === c.id) || r0.people.length >= MAX_PEOPLE) return
      // The loaded part's slot, as Start takes it (a circuit's machine slot; a handed routine's plain exercise).
      const base = (r0.pattern === 'group' || selPart?.plain) && selClass && selClass.id === circuitId && selPart && String(selPart.exId) === String(exId) ? partBase(selClass, classSel.part) : null
      const choice = choiceFor(c, base)
      const waited = r0.on < 0 && !r0.running
      setRot(r => (r ? addPerson(r, { ...person, choice }) : r))
      if (waited) rearmFirstLift()
    } else if (held) {
      if (held.people.some(x => x.id === c.id) || held.people.length >= MAX_PEOPLE) return
      setHeld(h => (h ? { ...h, pattern: h.pattern === 'single' ? 'partner' : h.pattern, people: [...h.people, person] } : h))
    } else return
    say(t('{0} joins the turns.', c.name), 'ok')
  }
  const onTurns = rot ? rot.people : held ? held.people : []
  const inTurns = id => onTurns.some(x => x.id === id)
  // Who may come in: you, your members with an account (once loaded), the people let in with the
  // session's code, guests named today, then the clients on your roster not listed already (they
  // come in by name, their sets kept for them on your account, as a handed client does).
  const addable = (() => {
    const out = candidates.filter(c => !inTurns(c.id)).map(c => ({ id: c.id, name: c.name }))
    const names = new Set(candidates.map(c => c.name.toLowerCase()))
    const ids = new Set(candidates.map(c => c.id))
    for (const cp of cleanRoster(useStore.getState().S.coachPeople)) {
      if (cp.kind !== 'member' || names.has(cp.name.toLowerCase()) || (cp.uid && ids.has(cp.uid))) continue
      out.push({ id: `roster:${cp.id}`, name: cp.name, roster: true, ...(cp.uid ? { uid: cp.uid } : {}) })
    }
    return out
  })()
  /** A roster client linked to an account (cp.uid), added before "Load my members": that account, loaded first. */
  const pendingJoin = useRef(null)
  useEffect(() => {
    const c = pendingJoin.current
    if (!c || !members) return
    pendingJoin.current = null
    joinIn(c)
  }, [members])
  const joinLinked = async (cp, name) => {
    try {
      const r = await coach.members(localDay())
      const list = Array.isArray(r?.members) ? r.members : []
      const m = list.find(x => x.id === cp.uid)
      if (m) {
        for (const x of list) peopleData.current.set(x.id, { routines: x.routines, workouts: x.workouts, exNames: x.exNames || {} })
        pendingJoin.current = { id: m.id, name: m.firstName || name, kind: 'member', unit: m.unit === 'lb' ? 'lb' : 'kg' }
        setMembers(list)
        return
      }
    } catch { /* below: by name */ }
    joinIn(addGuest(name))
  }
  const addFromList = p => {
    if (!p.roster) { joinIn(candidates.find(c => c.id === p.id)); return }
    const cp = p.uid && coach ? { uid: p.uid } : null
    if (cp) void joinLinked(cp, p.name)
    else joinIn(addGuest(p.name))
  }
  const addSomeone = (rot ? !finished(rot) : !!held) ? <AddSomeone
    people={addable} onAdd={addFromList} onAddGuest={name => joinIn(addGuest(name))}
    onLoadMembers={coach ? loadMembers : null} membersLoaded={!!members}
    scan={user && (!sess.joined || sess.role === 'host') ? { live: sess.joined, onStart: () => sess.start() } : null}
    full={onTurns.length >= MAX_PEOPLE}
  /> : null
  const endTogether = () => { setRot(null); setHeld(null); setLast(null); setSessionSides(null); setRests(() => ({})) }
  /** Skip: the next person on, and their side said. */
  const skipTurn = () => {
    const r = rotRef.current
    if (!r) return
    const after = skip(r)
    setRot(after)
    const p = after !== r ? onMachine(after) : null
    if (p && p.id !== onMachine(r)?.id && oneSidedFor(p)) sayTurn(sideOf(after, p.id), p.name)
  }
  /** Leaves the trainer, from any state: STOP first (it cancels a countdown and releases a set; it
   *  never waits on the machine), then home. The link stays connected (lib/vitruvian-kept.js). */
  const leave = () => {
    try { stop() } catch { /* leaving never waits on the machine */ }
    nav('/home')
  }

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
    if (p.kind === 'guest') {
      const cp = rosterGuest(p)
      const workout = cp ? stationWorkout({ id: newId(), station, w: 0, name: circuit.name || 'Circuit', at }) : null
      if (workout) keepForMember(cp, workout, p.unit)
      return
    }
    if (p.kind === 'me') {
      const S = useStore.getState().S
      const input = { date: localDay(), unit: S.unit === 'lb' ? 'lb' : 'kg', durationMin: 1, name: circuit.name || 'Circuit', note: '',
        exercises: [{ exercise: station.id, sets: [station.reps > 0 ? { reps: station.reps } : { seconds: station.sec }] }] }
      if (!(station.reps > 0 || station.sec > 0)) { say(t('Not saved for {0}.', p.name), 'bad'); return }
      // Your station joins the session workout, like your sets on the machine.
      const joined = joinSession(ensureSession(), input, at, null)
      if (joined === true) return
      if (joined === false) { say(t('Not saved for {0}.', p.name), 'bad'); return }
      const built = buildLoggedWorkout(S, input, { now: at })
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

  // ---------------------------------------------------------------------------------------------
  // Voice entry (owner, 2026-12-11): the mic fills in the weight and/or the exercise of the IDLE lift
  // view, nothing more. It never starts, stops or changes a set: it is off while a set or its
  // countdown runs, a result that arrives then is dropped, the weight goes through the set's cap
  // (clampKgPerCable, safety.ts) and the plan check still runs at Start (a tap, or Auto's grab).

  const voiceKind = useMemo(() => speechInputKind(), [])
  const [micOn, setMicOn] = useState(false)
  const [heardNow, setHeardNow] = useState('')
  const [heard, setHeard] = useState(null)
  const [voiceNote, setVoiceNote] = useState('')
  const micRef = useRef(null)
  const inSet = running || countdown !== null
  inSetRef.current = inSet
  const voiceNow = useRef({})
  voiceNow.current = { inSet, cap, val, fromSlot, unit, together: !!rot && rot.pattern !== 'single' }
  const customEx = useStore(s => s.S.customEx)
  const exMerged = useStore(s => s.S.exMerged)
  const findCable = useMemo(() => cableExerciseFinder(cableExercises(allExercises({ customEx, exMerged })), searchExercises), [customEx, exMerged])

  /** What was heard, put on the screen: the weight capped, the exercise from the picker's list. */
  const applyHeard = text => {
    const now = voiceNow.current
    if (now.inSet) return
    const r = parseVoiceEntry(text, { lang: speechLang(), findExercise: now.together ? null : findCable })
    const p = {}
    let clamped = false
    if (r.kgPerCable !== undefined) {
      const c = clampKgPerCable(r.kgPerCable, now.cap, KG_STEP)
      if (c) { p.kgPerCable = now.unit === 'lb' ? snapToUnit(r.kgPerCable, 'lb', now.cap) : c.kg; clamped = c.clamped }
    }
    if (r.exerciseId && !now.together) { p.exId = r.exerciseId; cancelAuto() }
    // Undo puts back only what voice changed (a weight alone keeps the exercise and its routine slot).
    const prev = {}
    if ('kgPerCable' in p) prev.kgPerCable = now.val.kgPerCable
    if ('exId' in p) { prev.exId = now.val.exId; prev.fromSlot = now.fromSlot }
    if ('kgPerCable' in p || 'exId' in p) patch(p)
    setHeard({ text, kg: p.kgPerCable ?? null, exId: p.exId ?? null, clamped, prev: 'kgPerCable' in p || 'exId' in p ? prev : null })
  }
  const undoHeard = () => {
    if (!heard?.prev || voiceNow.current.inSet) return
    const { exId: x, kgPerCable: k, fromSlot: fs } = heard.prev
    patch({
      ...(k !== undefined ? { kgPerCable: k } : {}),
      ...(x !== undefined ? { exId: x, ...(fs ? { routineId: fs.routineId, slot: fs.slot } : { routineId: null }) } : {}),
    })
    setHeard(null)
  }
  /** The mic button holds the recogniser (the voice commands give it up meanwhile). */
  const [micHeld, setMicHeld] = useState(false)
  const keeperRef = useRef(null)
  const stopMic = () => { const l = micRef.current; micRef.current = null; l?.stop(); setMicOn(false); setMicHeld(false) }
  const tapMic = async () => {
    if (micRef.current) { stopMic(); return }
    if (!voiceKind || voiceNow.current.inSet) return
    // One recogniser at a time: the voice commands let go first, at once (not on the next render).
    const k = keeperRef.current
    keeperRef.current = null
    k?.stop()
    setMicHeld(true)
    const lang = voiceRecognitionLang(speechLang())
    setHeardNow('')
    let done = false
    const l = createSpeechListener(voiceKind, {
      lang,
      onResult: (text, final) => {
        if (micRef.current !== l || done) return
        setHeardNow(text)
        if (final && text) { done = true; stopMic(); applyHeard(text) }
      },
      onState: on => { if (micRef.current === l) { setMicOn(on); if (!on) { micRef.current = null; setMicHeld(false) } } },
      // Every failure says so (build 10 failed silently: "voice doesn't work").
      onError: e => setProblem(e === 'not-allowed' ? t('Voice needs the microphone and speech recognition. Allow them in Settings, then try again.') : t('Voice could not start listening. Try again.')),
    })
    micRef.current = l
    try { await l.start() } catch { if (micRef.current === l) stopMic() }
    if (!voiceNoteSeen() && await speechLeavesDevice(voiceKind, lang)) {
      markVoiceNoteSeen()
      setVoiceNote(voiceKind === 'web' ? t('Your browser sends this to its speech service.') : t('Your iPhone sends this to Apple’s speech service.'))
    }
  }
  // A set or its countdown begins: the mic stops, and nothing it hears after counts.
  useEffect(() => { if (inSet) stopMic() }, [inSet])
  useEffect(() => () => { micRef.current?.stop(); micRef.current = null }, [])

  // ---------------------------------------------------------------------------------------------
  // Camera mirror and the TV (owner, 2026-12-11; components/LiftCamera.jsx). The camera only
  // watches: it starts and stops nothing, and turning it ON waits for no set to be running (its
  // one-time camera question must never cover STOP). The TV gets the same count at rep events.
  const [cameraOn, setCameraOn] = useState(false)
  const [recAudio, setRecAudio] = useRecordAudio(msg => setProblem(msg))
  const [facing, setFacing] = useState('user')
  const [tvRotation, setTvRotation] = useState(readTvRotation)
  const [setStart, setSetStart] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => { setSetStart(running ? Date.now() : 0) }, [running])
  useEffect(() => {
    if (!running || !cameraOn) return undefined
    const iv = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [running, cameraOn])
  // The heart (owner, 2026-12-11): live-tiles heartNow over the workout in progress (S.active) and the
  // iPhone workout session's live reading (phone-workout.js); none of the two, nothing shown. Your
  // sets run inside the session workout (above), so the phone's session is on while you lift
  // (Apple Health on, iOS 26, heart-rate headphones).
  const activeWorkout = useStore(s => s.S.active)
  const birthYear = useStore(s => s.S.birthYear)
  const [liveHr, setLiveHr] = useState(() => liveHeartRate())
  useEffect(() => {
    const off = onLiveHeartRate(() => setLiveHr(liveHeartRate()))
    // A reading goes stale after a minute without a new one (liveHeartRate).
    const iv = setInterval(() => setLiveHr(liveHeartRate()), 5000)
    return () => { off(); clearInterval(iv) }
  }, [])
  const ownHeart = heartView(activeWorkout, liveHr, { birthYear }, Date.now())
  // Whose heart shows (owner, 2026-12-18): this phone's reading is the host's own, so it shows only
  // for the host's own sets. A studio joiner on the machine shows THEIR shared heart rate ("Share my
  // heart rate" on their own phone, lib/together.ts joinerHeart; the zone from their own birth year,
  // worked out on their phone). Anyone else on the machine (a joiner not sharing, a member, a guest,
  // a client logged for) shows none, and their set gets no bpm, zone or heart points.
  const joinerHr = cur?.kind === 'partner' ? joinerHeart(sess.snap, cur.id, sess.offset.now()) : null
  const heart = !cur || cur.kind === 'me' ? ownHeart
    : joinerHr ? { bpm: joinerHr.bpm, live: true, text: `♥ ${joinerHr.bpm}`, zone: joinerHr.zone, color: joinerHr.zone ? ZONE_COLORS[joinerHr.zone] ?? null : null }
      : null
  const heartRef = useRef(null)
  // Kept with whose it is: a set's result takes it only for that same lifter.
  heartRef.current = heart ? { ...heart, of: cur ? cur.id : meId } : null
  // A joiner's readings during their set, for the set's heart rate in their history (fileSet).
  useEffect(() => { if (running) hrAcc.current = { id: cur?.id ?? null, list: [] } }, [running])
  useEffect(() => {
    if (running && cur?.kind === 'partner' && joinerHr && hrAcc.current.id === cur.id) hrAcc.current.list.push(joinerHr.bpm)
  }, [running, joinerHr?.bpm, sess.snap?.rev])
  const parts = countParts(count, machine.warmupTarget)
  const phase = liftPhase({ running, countdown, calibrating: parts.calibrating })
  const kgShown = running ? loadedKg : val.mode === 'echo' ? null : val.kgPerCable
  // Echo sets its load itself (owner, 2026-12-11: "It would be nice to see the weight being pushed on
  // Echo"): the machine's measured load, per cable in the lifter's unit, with the set's best peak.
  // The screen follows every reading (the poll is 100 ms, so about 10 a second); the TV gets it at
  // most once a second, like the heart rate.
  const echoRunning = running && val.mode === 'echo' && loadedKg === null
  const echoKgText = echoRunning && live ? `${W(live.loadKg ?? 0)} ${perCable} · ${t('best {0}', W(live.peakKg ?? 0))}` : null
  const echoKgTv = useAtMostEvery(echoKgText, 1000)
  // Who's where (owner, 2026-12-11): a group circuit's people and their stations, on the TV between
  // turns (one line each; machine-rotation.ts whoIsWhere). Not during a countdown or a set.
  const whereText = rot && rot.pattern === 'group' && !running && countdown === null
    ? whoIsWhere(rot).filter(w => w.at !== 'done').map(w => `${w.name}: ${w.at === 'machine' ? 'Vitruvian' : w.at === 'station' ? t('Station {0} · {1}', w.station + 1, nameOf(rot.stations[w.station].id, null)) : t('Waiting for the machine')}`).join('\n')
    : ''
  // Where the run is (owner, 2026-12-12: "The next set when I start doesn't show what the round or row
  // or position is"): the set bar's position, kept on during the countdown and the set, on the lift
  // view, the camera overlay and the TV (lib/vitruvian/position-line.ts). Between sets the bar says it.
  const runPos = rot ? (selClass && circuitId === selClass.id ? partPosition(selClass, classSel.part) : '')
    : shownWay === 'group' && selClass ? partPosition(selClass, classSel.part)
      : shownWay === 'solo' && solo?.shelf && selClass?.id === solo.routineId ? classPosition(selClass, classSel.part)
        : shownWay === 'solo' && soloRt && !solo.shelf ? soloPosition(solo, soloRt.steps) : ''
  const inSetNow = running || countdown !== null
  const runLine = inSetNow && (runPos || (shownWay !== 'quick' && val.exId)) ? positionLine(runPos, shownWay !== 'quick' && val.exId ? nameOf(val.exId) : '') : ''
  // Quick's rest timer (components/QuickRest.jsx): on the lift view, and in the count's place on the
  // camera and the TV between sets (the time, its word, green / amber / red).
  const quickRest = useQuickRest({ on: shownWay === 'quick' && !rot, inSet: inSetNow, sounds: repSounds })
  quickRestBegin.current = quickRest.begin

  // ---------------------------------------------------------------------------------------------
  // Up next (owner 2026-12-18: "Before each part of a routine, explain the exercise"; components/
  // UpNextCard.jsx, lib/up-next.ts, lib/up-next-cues.ts). Between sets, in a plan (a Solo routine or
  // shelf workout, a Group class or handed routine, training together): the exercise, how it is set
  // up, how the part runs, a few cues, and the rest counting down (the person up's own rest when
  // training together). Gone when a set or its countdown starts; Lift to start (Auto) runs beside it.
  const [, setRestTick] = useState(0)
  const restsOn = Object.keys(rests).length > 0 && !inSetNow
  useEffect(() => {
    if (!restsOn) return undefined
    const iv = setInterval(() => setRestTick(n => n + 1), 500)
    return () => clearInterval(iv)
  }, [restsOn])
  const nowMs = Date.now()
  const speakUpNext = useStore(s => speakUpNextOf(s.S))
  const routineOf = id => (routines || []).find(r => r && String(r.id) === String(id)) || null
  const soloStep = shownWay === 'solo' && soloRt && !solo.shelf && !runFinished(solo, soloRt.steps) ? soloRt.steps[solo.step] || null : null
  /** A class part (or a handed routine's) is what the next set runs. */
  const classHere = classOn && (!rot || (!!selClass && circuitId === selClass.id))
  const stationsHere = shownWay === 'group' && onStationsPart && !!selPart
  const upExId = stationsHere ? selPart.stations[0]?.id || '' : val.exId && !isJustLift(val.exId) ? String(val.exId) : ''
  // Which screen Group shows: the class list or the lift view (declared here, the TV reads the card).
  const shownView = rot || running || countdown !== null || shownWay !== 'group' || !classes.length ? 'lift' : view
  const upShown = shownView === 'lift' && !inSetNow && shownWay !== 'quick' && !!upExId && (!rot || (!!cur && !finished(rot)))
    && (!!rot || !!held || !!soloStep || classHere || stationsHere)
  const upSlot = !upShown ? null : stationsHere ? (routineOf(selClass.id)?.ex || []).find(e => String(e?.id) === upExId) || null : planSlotFor(cur)
  const upGroupCfg = upShown && (classHere || stationsHere) && selPart?.sg ? cleanCircuit((routineOf(selClass.id)?.ex || []).find(e => e?.sg === selPart.sg)?.sgCircuit) : null
  // Stations off the machine: a clock group's format, else plain slots one after the other (straight sets).
  const upKind = stationsHere ? (upGroupCfg ? 'stations' : 'straight') : classHere && selPart.superset ? 'superset' : classHere && !selPart.plain && (selPart.stations.length > 0 || !!upGroupCfg) ? 'circuit' : 'straight'
  /** The rest the plan has after each set (each round, a circuit's), as Auto would rest it. */
  const upRest = (() => {
    if (!upShown) return 0
    const S0 = useStore.getState().S
    const dflt = Number(S0.restSec) || 0
    if ((upKind === 'circuit' || upKind === 'stations') && upSlot) return Number(upSlot.sgRest) || 0
    if (classHere) return selPart.plain ? soloStepRest(routineOf(selClass.id), selPart.slot, dflt) : classPartRest(routineOf(selClass.id), selPart)
    if (soloStep) return soloStepRest(routineOf(soloRt.id), soloStep.slot, dflt)
    return rot ? dflt : 0
  })()
  const upStation = stationsHere ? selPart.stations[0] : null
  const upSets = rot ? rot.setsEach : stationsHere ? (upGroupCfg ? selPart.rounds : upStation?.sets || selPart.rounds) : classHere ? (selPart.superset ? 1 : selPart.rounds) : soloStep ? soloStep.sets : 1
  const upReps = upStation ? upStation.reps : val.reps
  const upSec = upStation ? upStation.sec : 0
  const upPeople = rot ? rot.people.length : held ? held.people.length : 1
  const upEx = upShown ? exOr(upExId) : null
  const upCues = upEx ? cuesFor({ steps: upEx.missing ? [] : instrFor(upEx), own: upSlot?.ownCues, lang: getLang(), translated: instrTranslated(upEx) }) : null
  const upWho = stationsHere ? '' : cur ? (curSide ? `${cur.name} · ${sideWord(curSide)}` : cur.name) : curSide ? sideWord(curSide) : ''
  const upWeight = val.mode === 'echo' ? LEVEL_NAMES[val.echoLevel] || '' : `${W(val.kgPerCable)} ${perCable}`
  // The weight as the trainer shows it for the mode today (owner 2026-12-18: no "up to" or "max" wording for
  // TUT and Pump).
  // The machine's mode (owner 2026-12-18: "All of these are vitruvian modes"): its name, the weight
  // and its line, for an exercise on the Vitruvian only; never on a station off the machine.
  const upMode = stationsHere ? '' : MODE_NAMES[val.mode] || ''
  const upSetup = upMode ? ['Vitruvian', upMode, upWeight].filter(Boolean).join(' · ') : ''
  // The format (any exercise): the plan line and what it means, with the part's numbers.
  const upPlan = upShown ? {
    kind: upKind, sets: upSets, reps: upReps, sec: upSec, restSec: upRest, circuit: upKind === 'superset' ? null : upGroupCfg,
    stations: classHere || stationsHere ? selPart.stations.length - (stationsHere ? 1 : 0) : rot ? rot.stations.length : 0, people: upPeople,
    members: upKind === 'superset' ? (routineOf(selClass.id)?.ex || []).filter(e => e?.sg === selPart.sg).length : 0,
  } : null
  // The rest: the person up's own (taking turns), yours on your own; none in a circuit with stations.
  const restWho = !upShown ? null : rot ? (rot.stations.length ? null : cur) : held ? null : { id: meId, name: '' }
  const upClock = restWho ? restClockOf(rests, restWho.id, nowMs) : null
  const upReady = rot && cur && upClock ? readyLine(upWho, restLeftOf(rests, cur.id, nowMs)) : ''
  const upNext = upShown ? {
    exId: upExId,
    name: nameOf(upExId, stationsHere ? null : cur),
    who: upWho,
    where: stationsHere ? partPosition(selClass, classSel.part) : runPos,
    setup: upSetup,
    mode: upMode,
    weight: upMode ? upWeight : '',
    explain: upMode ? modeExplainer(val.mode) : '',
    plan: planLine(upPlan),
    // A superset's rounds are the group's, not this one set's.
    format: formatExplainer(upKind === 'superset' ? { ...upPlan, sets: selPart.superset?.rounds || 1 } : upPlan),
    cues: upCues.cues,
    cuesFrom: upCues.source,
    about: upEx.missing ? '' : descFor(upEx),
    rest: upClock,
    ready: upReady,
    restWho: rot && cur && upClock ? upWho : '',
    // Every station of a stations-only part, with what each one is.
    stations: stationsHere && selPart.stations.length > 1 ? selPart.stations.map(x => ({ id: x.id, name: nameOf(x.id, null), what: setsText(x.sets || 1, x.reps, x.sec) })) : [],
    // The TV shows the still the app ships (180 px), from the app's own files; never a custom one.
    image: !upEx.missing && !isCustomEx(upEx) && upEx.img ? imgSrc(upEx, figureOf(useStore.getState().S)) : '',
  } : null
  // Said once per exercise (a new part, a new step), never between the sides or the people taking
  // turns on it: "Next: goblet squat. TUT, 3 sets of 8, 90 seconds rest." (and the first cue). Queued behind "Done"
  // and "Sam, left side"; cut when a set starts (start(), below).
  const upKey = upNext ? [classHere || stationsHere ? `${selClass.id}:${classSel.part}` : soloStep ? `${solo.routineId}:${solo.step}` : rot ? 'rot' : '', upExId].join('|') : ''
  const introTimer = useRef(null)
  const introAt = useRef(0)
  const spokenKey = useRef('')
  const introRef = useRef('')
  // A circuit (or a machine superset's first set) is said as the part: "Next: circuit 2, 3 rounds.
  // First: goblet squat."
  const upGroup = !upNext ? null
    : upKind === 'superset' ? (selPart.superset && selPart.superset.round === 1 && /1$/.test(selPart.superset.tag) && selPart.superset.side !== 2
      ? { kind: 'superset', n: selPart.superset.tag.replace(/\d+$/, ''), rounds: selPart.superset.rounds } : null)
    : upKind === 'circuit' || (upKind === 'stations' && upGroupCfg) ? { kind: 'circuit', n: selPart?.pos?.kind === 'circuit' ? selPart.pos.n : (classSel?.part ?? 0) + 1, rounds: selPart?.rounds || 1 }
    : null
  introRef.current = upNext ? introText({
    name: upNext.name, mode: upMode, sets: upSets, reps: upReps, sec: upSec, restSec: upRest, group: upGroup,
    // The first cue only with the trainer's voice cues on; the catalogue's only in the language
    // being spoken, the coach's own always.
    cues: coachCuesOf(useStore.getState().S) !== 'off' && (upCues.source === 'own' || !upCues.english || getLang().startsWith('en')) ? upCues.cues : [],
  }) : ''
  const cutIntro = () => {
    if (introTimer.current) { clearTimeout(introTimer.current); introTimer.current = null }
    if (introAt.current && Date.now() - introAt.current < 30_000) { introAt.current = 0; try { hush() } catch { /* nothing to stop */ } }
  }
  useEffect(() => {
    if (!upKey || !speakUpNext || upKey === spokenKey.current) return
    spokenKey.current = upKey
    if (introTimer.current) clearTimeout(introTimer.current)
    introTimer.current = setTimeout(() => {
      introTimer.current = null
      if (inSetRef.current || !introRef.current) return
      introAt.current = Date.now()
      sayCue({ text: introRef.current }, true)
    }, 700)
  }, [upKey, speakUpNext])
  useEffect(() => { if (inSetNow && introTimer.current) { clearTimeout(introTimer.current); introTimer.current = null } }, [inSetNow])
  useEffect(() => () => { if (introTimer.current) clearTimeout(introTimer.current) }, [])

  const liftView = {
    big: countdown !== null ? String(countdown) : String(parts.big),
    of: countdown === null && parts.of !== null ? `/ ${parts.of}` : '',
    line: parts.line,
    kg: kgShown !== null && kgShown !== undefined ? `${W(kgShown)} ${perCable}` : '',
    mode: MODE_NAMES[val.mode] || '',
    // The side of a one-sided exercise, on the camera and the TV too: "Sam · Left", or "Left" on your own.
    who: cur ? (curSide ? `${cur.name} · ${sideWord(curSide)}` : cur.name) : curSide ? sideWord(curSide) : '',
    phase,
    color: PHASE_COLORS[phase],
    heart: heart ? { text: heart.text, color: heart.color, live: heart.live } : null,
    // Between turns, who is where (a group circuit); during the countdown and the set, where the run is.
    where: whereText || runLine,
    // A coaching cue flashed for a moment (coach-cues.ts), for training without sound.
    cue: running ? machine.coachFlash?.text || '' : '',
    ...(quickRest.view ? { big: quickRest.view.text, of: '', line: restLabel(quickRest.view.stage), color: quickRest.view.color } : {}),
    // Up next between sets: the rest in the count's place (its time, its word, green / amber / red).
    ...(upNext ? { big: upClock ? upClock.text : '', of: '', line: upClock ? upReady || upClock.label : '', kg: '', mode: '', ...(upClock ? { color: upClock.color } : {}) } : {}),
  }
  // The camera shows only in the lift view (the same rule as shownView, below).
  const liftShown = !!(rot || running || countdown !== null || way !== 'group' || !classes.length || view === 'lift')
  // The cable bars on the TV: the newest reading at most every 100 ms (smooth, and cheap: the
  // trainer screen itself is not drawn again for it). Off between sets.
  // The live session: this machine's count to the others (the newest, one at a time), and the TV's
  // together part (whose turn, the leaderboard between sets, the multi-view slots).
  const sessionLive = running || countdown !== null ? {
    phase: countdown !== null ? 'countdown' : parts.calibrating ? 'calibrating' : 'working',
    reps: countdown !== null ? 0 : parts.calibrating ? count.warmup : count.working,
    ...(parts.calibrating ? { warmup: true, of: machine.warmupTarget } : count.target ? { of: count.target } : {}),
    ...(running && loadedKg !== null ? { kgPerCable: loadedKg } : !running && val.mode !== 'echo' ? { kgPerCable: val.kgPerCable } : {}),
    mode: val.mode,
    ...(heart?.live ? { bpm: heart.bpm, ...(heart.zone ? { zone: heart.zone } : {}) } : {}),
  } : null
  const sessionLiveKey = JSON.stringify(sessionLive)
  useEffect(() => { sess.pushLive(lifterId, sessionLive) }, [sessionLiveKey, lifterId, sess.snap?.id])
  // The coach tile goes with the coach (back) camera: a toggle, off by default, built with the
  // video in phase 2 (docs/dev/partner-session.md). Off: no coach tile, and the strip closes up.
  const coachCamOn = false
  const coachName = sess.snap?.role === 'remote' ? sess.snap.host : String(user?.name || '').trim().split(/\s+/)[0] || t('Coach')
  // The shared clock's step: re-renders at each step's end only, so the TV's words follow it.
  const clockServerNow = useClockStep(sess.snap, sess.offset)
  const clockStepKey = sess.snap?.clock ? JSON.stringify([sess.snap.clock.idx, sess.snap.clock.anchor, sess.snap.clock.paused, Math.round(clockServerNow / 1000)]) : ''
  const tvTogetherState = useMemo(() => tvTogether(sess.snap, { localLifting: running || countdown !== null, coach: coachCamOn ? coachName : null, offset: sess.offset, serverNow: clockServerNow }, {
    t, fmtLoad: kgv => `${fmtWeight(kgv, myUnit)} ${myUnit}`, fmtPerCable: kgv => `${fmtWeight(kgv, myUnit)} ${myUnit === 'lb' ? t('lb per cable') : t('kg per cable')}`,
    modeName: m => MODE_NAMES[m] || '', zoneColor: z => ZONE_COLORS[z] ?? null,
  }), [sess.snap, running || countdown !== null, myUnit, user?.name, clockStepKey])
  // The join QR while setting up who trains (owner 2026-12-18: "not between sets, but when setting
  // up"): Group, before Start training, on the phone and the TV; gone once training starts.
  // Not once a set was lifted (a class run in Group has no rotation to tell): nothing new between
  // sets. Before a class's first set it shows beside the Up next card (on the TV, over it).
  const setupShown = shownWay === 'group' && !running && countdown === null && !rot && !held && !last
  const joinHost = sess.snap?.role === 'host' && !sess.snap.ended && sess.snap.code ? { code: sess.snap.code, url: sess.snap.url || '' } : null
  // Who is in so far: the people picked, and the studio people let in who are not picked yet (one
  // name each: a let-in person's chip carries their ref as its id).
  const joinNames = [...new Set([...pickedNames, ...(sess.snap?.people || []).filter(p => p.where === 'studio' && !p.gone && p.ref !== meId && !picked.includes(p.ref)).map(p => displayName(p, t))].filter(Boolean))]
  const joinTv = setupShown && joinHost && joinHost.url ? { title: t('Scan to log your sets'), code: joinHost.code, link: studioJoinLink(joinHost.url), names: joinNames } : null
  const tv = useTrainerTV({ joinQr: joinTv, active: true, camera: cameraOn && liftShown, facing, rotation: tvRotation, ...liftView, ...(echoKgText !== null ? { kg: echoKgTv || '' } : {}), setStart, together: tvTogetherState,
    // The Up next card, big, between sets (TrainerTVPlugin.swift): null during a set.
    upNext: upNext ? { name: upNext.name, who: upNext.who, where: upNext.where, setup: upNext.setup, explain: upNext.explain, plan: upNext.plan, format: upNext.format, cues: upNext.cues, image: upNext.image } : null })
  const overlay = { ...liftView, where: runLine, ...(echoKgText !== null ? { kg: echoKgText } : {}), time: running && setStart ? fmtElapsed(Math.max(clock, setStart) - setStart) : '' }
  useEffect(() => {
    const push = tv.pushCables
    if (!running || !tv.available) { push(null); return undefined }
    let last = 0
    let timer = null
    const send = () => { timer = null; last = Date.now(); push(cablesForTv(machine.cables.get())) }
    const off = machine.cables.subscribe(() => {
      const wait = TV_CABLES_MS - (Date.now() - last)
      if (wait <= 0) send()
      else if (timer === null) timer = setTimeout(send, wait)
    })
    return () => { off(); if (timer !== null) clearTimeout(timer) }
  }, [running, tv.available])
  const pickTvRotation = v => { setTvRotation(v); writeTvRotation(v) }

  const exName = nameOf(val.exId)
  const inWarmup = machine.inWarmup
  // STOP shows while there is a link to act on (owner, 2026-12-11: "STOP doesn't do much anyway. The
  // Vitruvian isn't even connected."): from the moment Connect is tapped (busy), while connecting,
  // connected or reconnecting, and during a countdown or a set. A link that drops mid-set keeps it
  // (droppedInSet) until the next connect, so nobody loses STOP at the moment it may matter; its
  // release still goes down whatever link object exists. Space and Escape are the machine's own
  // (VitruvianMachine captureKeys) and do not depend on the button showing.
  const droppedInSet = useRef(false)
  if (inSet) droppedInSet.current = true
  else if (connected || busy || linkState === 'connecting') droppedInSet.current = false
  const stopShown = busy || inSet || connected || linkState === 'connecting' || linkState === 'reconnecting' || droppedInSet.current
  const stateText = connected ? t('Connected') : linkState === 'connecting' ? t('Connecting…') : t('Not connected')
  const describe = p => (p.choice.mode === 'echo' ? `${p.choice.reps} × ${MODE_NAMES.echo}` : `${p.choice.reps} × ${fmtWeight(p.choice.kgPerCable, unitOf(p.unit))} ${unitOf(p.unit)}/cable, ${MODE_NAMES[p.choice.mode] || p.choice.mode}`)
  // Up next, with sides: the same person on their Right ("both"), or the next person ("alternate").
  const sNext = rot ? sidedUpNext(rot, sideOpts) : null
  const nextSide = sNext ? sNext.side || (partSide && sNext.person.id !== cur?.id ? partSide : null) : null
  /** The board's Sides toggle: people taking turns on a one-sided exercise (not a class's two slots). */
  const sidesShown = !!rot && rot.pattern !== 'single' && !partSide && rot.people.some(p => oneSidedFor(p))
  const together = rot && rot.pattern !== 'single'

  // The live session, the host's side: the studio people (the rotation, or just you) and the class
  // on, and the turn following this machine unless someone at home has it. Data out only.
  // Where each studio person is: at a station, the first one they have not ticked this round.
  const stationOf = r => {
    if (r.status !== 'stations' || !rot) return null
    const p = rot.people.find(x => x.id === r.id)
    const i = rot.stations.findIndex((_, k) => !(p?.stationsDone || []).includes(k))
    return i >= 0 ? { index: i, name: nameOf(rot.stations[i].id, null) } : null
  }
  const studioNow = studioOf(rot ? board(rot) : null, { id: meId, name: user?.name || t('Me') }, stationOf)
  const clsNow = rot && selClass && circuitId === selClass.id ? {
    name: selClass.name, part: classSel.part + 1, parts: selClass.parts.length,
    round: rot.pattern === 'group' ? Math.min(rot.setsEach, Math.min(...rot.people.map(p => p.rounds)) + 1) : 0, rounds: rot.setsEach,
    stations: rot.stations.map(x => nameOf(x.id, null)),
  // A handed routine's stations-only part, people training: the part (its name) and its stations.
  } : held && onStationsPart && selClass && circuitId === selClass.id ? {
    name: [selClass.name, partPosition(selClass, classSel.part), selPart.name].filter((x, i, a) => x && a.indexOf(x) === i).join(' · '),
    part: classSel.part + 1, parts: selClass.parts.length, round: 0, rounds: selPart.rounds,
    stations: selPart.stations.map(x => nameOf(x.id, null)),
  } : null
  const studioKey = JSON.stringify([studioNow, clsNow])
  const isHostSession = sess.snap?.role === 'host'
  useEffect(() => { if (isHostSession) sess.publishStudio(studioNow, clsNow) }, [studioKey, isHostSession, sess.snap?.id, sess.namesKey])
  useEffect(() => { if (isHostSession && (cur || inSet)) sess.followStudio(lifterId) }, [cur?.id, inSet, isHostSession])
  // The shared clock (phase 1b): the class circuit on the rotation, as steps (lib/circuit.js), for
  // the host's Start the clock. The clock only follows the circuit: a step ending never changes the
  // rotation, the lifter or the turn (the direction is circuit to clock, never back).
  const clockPlan = () => {
    // A plain exercise or a plain stations-only group has no circuit clock (a circuit with no machine has one).
    if (!clsNow || !selPart || selPart.plain || (selPart.stationsOnly && !selPart.sg)) return null
    const rt = (routines || []).find(r => String(r.id) === selClass.id)
    const slots = (rt?.ex || []).filter(e => e?.sg === selPart.sg)
    const cfg = cleanCircuit(slots[0]?.sgCircuit)
    const segs = clockSegments(cfg, slots.map(e => ({ name: nameOf(String(e.id), null), sec: Number(e.sec) || 0 })), t)
    return segs.length ? { segs, part: classSel.part + 1, parts: selClass.parts.length } : null
  }
  // The class or the rotation ended (it was on, now it is not): so does the clock.
  const hadClass = useRef(false)
  useEffect(() => {
    const on = !!clsNow
    if (hadClass.current && !on && isHostSession && sess.isOwner && sess.snap?.clock) sess.clock('stop')
    hadClass.current = on
  }, [!!clsNow, isHostSession])

  // ---------------------------------------------------------------------------------------------
  // Voice start and stop (owner, 2026-12-11): a setting, off unless switched on (S.vitVoiceCommands,
  // synced). While it is on and the lift view shows, a recogniser listens on and on (re-armed with a
  // backoff, lib/speech-input.ts keepListening) for two things only:
  //   "stop" anywhere in what is said, interim results too: during a countdown or a set, the same
  //     stop() as the STOP button, at once. An EXTRA way to stop: the button, space and Escape are
  //     untouched and never wait on voice.
  //   "start set" / "start the set" as the whole utterance, final results only: when connected,
  //     idle, and the weight is within the set's cap, the same start() as the Start button, so the
  //     plan check runs as for a tap; the set is then sent at once with a "Go" (owner, 2026-12-11:
  //     "I don't think I need the countdown when I say start set"). "start" or "go" alone do nothing.
  const commandsOn = useStore(s => voiceCommandsOf(s.S))
  // The keeper's state (lib/vitruvian/voice-status.ts says the one line for it): 'starting', 'listening',
  // 'retrying', 'blocked' (a refused permission), 'unavailable'; `cmdCode` the last failure's raw code.
  const [cmdPhase, setCmdPhase] = useState('starting')
  const [cmdCode, setCmdCode] = useState('')
  /** Why the last listen ended ('interrupted', 'backgrounded', 'hidden', 'stopped', 'failed', …): the status says it. */
  const [cmdReason, setCmdReason] = useState('')
  const [cmdOnDevice, setCmdOnDevice] = useState(null)
  const cmdListening = cmdPhase === 'listening'
  /** Bumped to start the keeper again (back from Settings after a refusal). */
  const [cmdRetry, setCmdRetry] = useState(0)
  const voiceMayStart = connected && machine.canStart && countdown === null && !running && (!rot || !!cur)
    && (val.mode === 'echo' || (val.kgPerCable >= KG_STEP && val.kgPerCable <= cap))
  const onCommand = useRef(null)
  /** "stop"s already acted on in the utterance being heard: only a NEW one stops (stopWordsIn). */
  const stopsHeard = useRef(0)
  onCommand.current = (text, final) => {
    const n = stopWordsIn(text)
    const fresh = n > stopsHeard.current
    stopsHeard.current = final ? 0 : n
    const c = parseVoiceCommand(text)
    // Auto resting or waiting for the lift counts too: "stop" ends the chain (and sends the release).
    if (c === 'stop') { if (fresh && (running || countdown !== null || autoRef.current.phase !== 'off')) stop(); return }
    if (c === 'start' && final && voiceMayStart) start({ voice: true })
  }
  useEffect(() => {
    if (!commandsOn || !voiceKind || shownView !== 'lift') return
    // The mic button has the recogniser: say so (build 15 showed a bare "Not listening right now" here).
    if (micHeld) { setCmdPhase('mic'); return }
    setCmdPhase('starting')
    let fatal = false
    /** This keeper is being torn down (the effect's cleanup): its own "off" end is not news. */
    let gone = false
    // Switched on, it starts at once: on the iPhone that start asks iOS for speech recognition and the
    // microphone while they are undecided, so the questions come right after the tap.
    const k = keepListening(voiceKind, {
      lang: voiceRecognitionLang(speechLang()),
      onResult: (text, final) => onCommand.current?.(text, final),
      onStarting: () => { if (!fatal) setCmdPhase(p => p === 'listening' ? p : 'starting') },
      onState: (on, reason, info) => {
        stopsHeard.current = 0
        if (fatal || gone) return
        if (on) {
          setCmdPhase('listening'); setCmdCode(''); setCmdReason('')
          if (typeof info?.onDevice === 'boolean') setCmdOnDevice(info.onDevice)
          else if (voiceKind === 'native') void speechLeavesDevice(voiceKind, voiceRecognitionLang(speechLang())).then(away => setCmdOnDevice(!away))
        } else {
          // Every end says why (voice-status.ts): its reason, and its code when it has one.
          setCmdReason(reason || 'ended'); setCmdCode(info?.code || ''); setCmdPhase('retrying')
        }
      },
      onFailure: code => { if (!fatal && !gone) { setCmdCode(code); setCmdPhase('retrying') } },
      onError: (e, code) => { fatal = true; setCmdCode(code || e); setCmdPhase(e === 'not-allowed' ? 'blocked' : 'unavailable') },
    })
    keeperRef.current = k
    return () => { gone = true; if (keeperRef.current === k) keeperRef.current = null; k.stop() }
  }, [commandsOn, voiceKind, shownView, micHeld, cmdRetry])
  // Back from Settings (or any return to the app) after a refusal or "not available": try once more.
  const cmdPhaseRef = useRef(cmdPhase)
  cmdPhaseRef.current = cmdPhase
  useEffect(() => {
    if (!commandsOn || !voiceKind) return undefined
    const onVis = () => {
      if (document.visibilityState === 'visible' && (cmdPhaseRef.current === 'blocked' || cmdPhaseRef.current === 'unavailable')) setCmdRetry(n => n + 1)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [commandsOn, voiceKind])
  const cmdStatus = voiceKind ? voiceCommandStatus({ phase: cmdPhase, connected, kind: voiceKind, onDevice: cmdOnDevice, code: cmdCode, reason: cmdReason }) : null

  // ---------------------------------------------------------------------------------------------
  // Auto (owner, 2026-12-12; lib/vitruvian/auto.ts, grab.ts): after a set that ended normally the
  // plan has already moved on (the same Next set as a tap); the rest counts down on a wall clock,
  // then "Lift to start" watches the handles and a grab sends that step's frame (start({ auto }),
  // the voice-start path: every plan check, no 3-2-1, a "Go"). The first set of a run too (below):
  // Quick, a Solo routine or shelf workout, and Group once people train together.
  const autoRef = useRef(auto)
  autoRef.current = auto
  const startRef = useRef(null)
  startRef.current = start
  const [autoNow, setAutoNow] = useState(() => Date.now())
  // Where Auto applies: a Solo routine or shelf workout, a Group class, or training together.
  // Never on a handed routine's stations-only part: nothing is on the machine there.
  const autoHere = !(shownWay === 'group' && onStationsPart) && (!!rot || (shownWay === 'quick') || (shownWay === 'solo' && !!solo && (!!solo.shelf ? selClass?.id === solo.routineId : !!soloRt))
    || (shownWay === 'group' && !!selClass && view === 'lift'))
  const autoHereRef = useRef(autoHere)
  autoHereRef.current = autoHere
  const setAutoOn = v => { setAutoOnState(v); writeAuto(v); if (!v) cancelAuto(); else rearmFirstLift() }
  const autoSwitch = autoHere ? <AutoSwitch on={autoOn} onChange={setAutoOn} /> : null
  // The rest: a wall clock, so a late timer never stretches it.
  useEffect(() => {
    if (auto.phase !== 'resting') return undefined
    const tickAuto = () => { const now = Date.now(); setAutoNow(now); autoDo({ type: 'tick', at: now }) }
    tickAuto()
    const iv = setInterval(tickAuto, 250)
    return () => clearInterval(iv)
  }, [auto.phase, auto.endsAt])
  // "Lift to start": the idle handle watch, only while waiting, connected, idle and with someone on.
  const liftReady = auto.phase === 'waiting' && connected && !running && countdown === null && (!rot || !!cur)
  useEffect(() => {
    if (!liftReady) return undefined
    // The last set's learned band only for the same person on the same exercise; else the detector
    // learns where the handles settle (a band from another move could sit well above the rest).
    const same = lastSetKey.current === `${lifterId}|${val.exId}|${curSide ?? ''}`
    return machine.watchForLift({
      // Quick has no exercise to match: the detector always learns where the handles settle.
      range: same && wayRef.current !== 'quick' ? undefined : null,
      onGrab: () => { autoDo({ type: 'grab' }); startRef.current?.({ auto: true }) },
      // Ended any other way (STOP, hidden, a disconnect, a set started by hand): so is the chain.
      onEnd: () => cancelAuto(),
    })
  }, [liftReady])
  // The first set (owner, 2026-12-17 for Quick: "getting on the machine starts the reps"; 2026-12-18
  // for Solo and Group: there is voice and the handles start it, so no big Start set first): "Lift to
  // start" once the link can take a set, armed ONCE. Quick: always. Solo: a routine or shelf workout
  // picked. Group: once people train together (Start training), for whoever is on now; a class
  // loaded with nobody picked yet waits for a tap, as people are still being set up. STOP, hidden,
  // an alarm or Cancel end it and it stays ended (a Start tap still works). It arms again only after
  // something the user did: a Connect tap, the way, a routine, a class or Start training picked, or
  // Auto switched on again; never because the link came back by itself, and never after a set
  // (a set, a countdown or the chain running counts as armed). After a set that ended normally the
  // chain goes on as everywhere.
  const firstLiftHere = autoHere && (shownWay === 'quick' ? !rot : shownWay === 'solo' ? !rot : !!rot)
  const firstLiftArmed = useRef(false)
  /** When the first set's short gap ends (its rest is not a rest: no "Resting" shows for it). */
  const firstLiftEnds = useRef(0)
  rearmRef.current = () => { firstLiftArmed.current = false; firstLiftHold.current = false }
  useEffect(() => { if (!firstLiftHere || !autoOn) firstLiftArmed.current = false }, [firstLiftHere, autoOn])
  useEffect(() => { if (inSet || auto.phase !== 'off') firstLiftArmed.current = true }, [inSet, auto.phase])
  useEffect(() => {
    if (!firstLiftHere || !autoOn || !connected || alarm || !machine.canStart || firstLiftArmed.current || firstLiftHold.current) return
    if (inSet || auto.phase !== 'off' || (rot && !cur)) return
    firstLiftArmed.current = true
    const at = Date.now()
    firstLiftEnds.current = at + AUTO_MIN_GAP_MS
    autoDo({ type: 'lift-to-start', at })
  }, [firstLiftHere, autoOn, connected, alarm, machine.canStart, inSet, auto.phase, !!cur])
  /** The first set's short gap: the handles settle; "Lift to start" follows. */
  const firstGap = auto.phase === 'resting' && auto.endsAt === firstLiftEnds.current
  /** "Lift to start" is how the next set starts: Start set stays, smaller, for a tap. */
  const liftStarts = auto.phase === 'waiting' || firstGap
  // Off, out of a plan, the page hidden, an alarm, the link gone: the chain ends and stays ended.
  useEffect(() => { if (!autoOn || !autoHere) cancelAuto() }, [autoOn, autoHere])
  useEffect(() => { if (alarm) cancelAuto() }, [alarm])
  useEffect(() => { if (!connected) cancelAuto() }, [connected])
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'hidden') cancelAuto() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', onVis)
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onVis) }
  }, [])
  const autoWhere = auto.phase !== 'off' ? positionLine(runPos, val.exId ? nameOf(val.exId) : '') : ''
  const autoPanel = auto.phase !== 'off' && !inSet ? <div className="vt-auto" role="status" data-auto={auto.phase}>
    {/* Who is up (and on which side): the next person to arm, or whoever the lift starts for. */}
    {cur && (auto.phase === 'tap' || liftStarts) && <div className="vt-live-who" data-auto-who>{curSide ? `${cur.name} · ${sideWord(curSide)}` : cur.name}</div>}
    {!cur && curSide && liftStarts && <div className="vt-live-who" data-auto-who>{curSide === 'L' ? t('Left side') : t('Right side')}</div>}
    {autoWhere && <div className="vt-run-where" data-auto-where>{autoWhere}</div>}
    {auto.phase === 'resting' && shownWay !== 'quick' && !firstGap && <>
      {/* The Up next card above has the big rest timer: here it is one quiet line. */}
      <div className={upNext?.rest ? 'vt-auto-what sub' : 'vt-auto-big'} data-auto-rest={restLeft(auto, autoNow)}>{t('Resting · {0}', fmtRest(restLeft(auto, autoNow)))}</div>
      <Button onClick={() => autoDo({ type: 'skip-rest' })} data-skip-rest>{t('Skip rest')}</Button>
    </>}
    {(auto.phase === 'waiting' || auto.phase === 'resting') && <div className="vt-auto-what" data-auto-what>
      {[val.mode === 'echo' ? '' : `${W(val.kgPerCable)} ${perCable}`, MODE_NAMES[val.mode] || '', val.mode === 'echo' ? '' : shownWay === 'quick' && justLiftOpen ? t('No limit') : t('{0} reps', val.reps)].filter(Boolean).join(' · ')}
    </div>}
    {auto.phase === 'waiting' && <>
      <div className="vt-auto-big" data-lift-to-start>{t('Lift to start')}</div>
      <div className="sub">{t('Rest the handles at the bottom, then lift.')}</div>
    </>}
    {auto.phase === 'tap' && (cur
      ? <Button variant="primary" className="vt-start" onClick={() => autoDo({ type: 'arm' })} data-auto-arm>{t('Arm for {0}', cur.name)}</Button>
      : <div className="sub" data-auto-nobody>{t('Waiting for the next person.')}</div>)}
    <Button size="sm" onClick={cancelAuto} data-auto-cancel>{t('Cancel')}</Button>
  </div> : null

  // Start set, one element (owner, 2026-12-11: "Turning on the camera doesn't make it clear that I then
  // also need to click Start Set"): with the camera on it moves to right under the picture, above
  // Back camera / Record; otherwise it ends the Set card. The same start(), the same guards.
  // While "Lift to start" waits (Auto), lifting the handles is the call to action: Start set stays,
  // smaller, for a tap (and is the one way in with Auto off).
  const startSmall = liftStarts && !inSet
  const startButton = <Button variant={startSmall ? 'tinted' : 'primary'} className={'vt-start' + (startSmall ? ' vt-start-small' : '')} onClick={() => start()} disabled={!connected || countdown !== null || (rot && !cur)} data-start data-start-small={startSmall ? '' : undefined}>{cur ? t('Start set for {0}', cur.name) : t('Start set')}</Button>
  // A handed routine's stations-only part: its stations, then Next; no set, no Start (start() refuses too).
  const stationsShown = shownWay === 'group' && !rot && onStationsPart
  const startUnderCamera = cameraOn && shownView === 'lift' && (!rot || !!cur) && !stationsShown
  // One microphone (owner, 2026-12-11: "voice may not work when the camera is on"): the camera's
  // picture never takes it (cameraConstraints audio: false; the TV's capture adds a mic only for
  // sound), but a recording with sound opens a second capture of it (WebKit's getUserMedia, or the
  // TV's AVCaptureSession), which can take it from the recogniser. While voice start and stop is on
  // in the iPhone app, a recording is made without sound, and the settings say so.
  const voiceHoldsMic = commandsOn && voiceKind === 'native'
  const recordSound = recAudio && !voiceHoldsMic
  /** The quick Voice switch beside Start: the same setting as "Voice start and stop" below. */
  const toggleVoice = () => {
    const on = !commandsOn
    // Inside the tap: the audio context starts here, so a voice start's "Go" tone can play later (iOS).
    if (on && repSounds === 'tones') { try { unlock(true) } catch { /* no audio */ } }
    if (on) setCmdRetry(n => n + 1)
    update(st => { st.vitVoiceCommands = on })
  }

  // ---------------------------------------------------------------------------------------------
  // Trainer settings (owner, 2026-12-11: "Those options should be in a settings button"): the
  // sections that set how the trainer behaves live in one sheet behind the header's gear, so the lift
  // view keeps only what is used while lifting. Each is the same state as before; the sheet draws
  // from this render (settingsView, re-drawn on every render of the screen while it is open). The
  // gear is off during a countdown or a set, and a set that starts (a voice "start set") closes it,
  // so nothing ever covers STOP.
  const settingsView = useRef(null)
  settingsView.current = () => <>
      {/* Voice entry: says a weight and/or an exercise into the idle screen; never starts a set. */}
      {voiceKind && <Section title={t('Voice')}>
        <div className="vt-pad vt-voice" data-voice>
          <Button variant={micOn ? 'primary' : 'tinted'} icon="mic" onClick={tapMic} disabled={inSet} aria-pressed={micOn} data-mic>
            {micOn ? t('Listening…') : t('Say a weight or an exercise')}
          </Button>
          {micOn && heardNow && <span className="sub" data-heard-now>“{heardNow}”</span>}
          {voiceNote && <p className="sub" data-voice-note>{voiceNote}</p>}
          {heard && !micOn && <div className="vt-heard" role="status" data-heard>
            <span>{t('Heard: “{0}”', heard.text)}{heard.prev ? ' → ' : ''}
              {[heard.exId ? nameOf(heard.exId) : '', heard.kg !== null ? `${W(heard.kg)} ${perCable}` : ''].filter(Boolean).join(', ')}</span>
            {heard.clamped && <span className="sub" data-heard-clamped>{t('That is the limit for this set.')}</span>}
            {!heard.prev && <span className="sub">{t('Nothing to set from that.')}</span>}
            {heard.prev && <Button size="sm" onClick={undoHeard} disabled={inSet} data-heard-undo>{t('Undo')}</Button>}
          </div>}
        </div>
      </Section>}
      {/* Rep sounds: one of Off, Tones, Voice (lib/vitruvian/rep-cues.ts), in the synced profile. */}
      <Section title={t('Rep sounds')}>
        <div className="vt-pad" data-rep-sounds>
          <Segmented options={REP_SOUNDS.map(m => ({ value: m, label: SOUND_NAMES[m]() }))} value={repSounds} onChange={m => update(s => { s.vitRepSounds = m })} />
        </div>
      </Section>
      {repSounds !== 'off' && <Section title={t('Say the count')} footer={t('At the top: you hear each number as the rep turns around. When the top can’t be told, it is said at the bottom.')}>
        <div className="vt-pad" data-count-at>
          <Segmented options={[{ value: 'top', label: t('At the top') }, { value: 'bottom', label: t('At the bottom') }]} value={countAt} onChange={v => update(s => { s.vitCountAt = v })} />
        </div>
      </Section>}
      {/* Up next said aloud (lib/up-next.ts speakUpNextOf): unset, on with Voice rep sounds. */}
      <Section title={t('Say what is next')} footer={t('Before each exercise, the trainer says its name, the plan and a few cues.')}>
        <div className="vt-pad" data-speak-up-next>
          <Segmented options={[{ value: 'off', label: t('Off') }, { value: 'on', label: t('On') }]} value={speakUpNext ? 'on' : 'off'} onChange={v => update(st => { st.vitSpeakUpNext = v === 'on' })} />
        </div>
      </Section>
      <CoachCuesSetting />
      {/* No calibration-reps setting (build 5 had "Warm-up reps" 1/2/3): the machine always does 3,
          and a frame saying fewer made a 10-rep set let go after 8 (safety.ts MACHINE_WARMUP_REPS). */}

      {/* Voice start and stop: off unless switched on, in the synced profile. */}
      {voiceKind && <Section title={t('Voice start and stop')} footer={t('Say “start set” to start the set at once, with no 3-2-1, or “stop” to stop. Voice is an extra: the STOP button, the space bar and Escape always stop, and are the sure way.')}>
        <div className="vt-pad" data-voice-commands-setting>
          <Segmented options={[{ value: 'off', label: t('Off') }, { value: 'on', label: t('On') }]} value={commandsOn ? 'on' : 'off'} onChange={v => update(st => { st.vitVoiceCommands = v === 'on' })} />
        </div>
      </Section>}

      {/* Recording with sound: a setting kept on this device; the camera's own bar has Record only. */}
      <Section title={t('Camera')} footer={recAudio && voiceHoldsMic ? t('While voice start and stop is on, videos record without sound, so the microphone stays with voice.') : recAudio ? t('With sound, “stop” said aloud may not be heard while it records. The STOP button always stops.') : t('Videos stay on this device. Nothing is uploaded.')}>
        <div className="vt-pad" data-record-audio-setting>
          <Segmented options={[{ value: 'off', label: t('Sound off') }, { value: 'on', label: t('Sound on') }]} value={recAudio ? 'on' : 'off'} onChange={v => setRecAudio(v === 'on')} />
        </div>
      </Section>
      {/* The TV view (iPhone app): a TV hung on its side shows it upright and filling the screen. */}
      {tv.available && <Section title={t('Vertical TV')} footer={t('When your iPhone mirrors to a TV, the TV shows the camera and the count, big. For a TV mounted on its side, turn the picture to match.')}>
        <div className="vt-pad" data-tv-rotation>
          <Segmented options={TV_ROTATIONS.map(v => ({ value: v, label: TV_ROTATION_NAMES[v]() }))} value={tvRotation} onChange={pickTvRotation} />
        </div>
      </Section>}
    </>
  const settingsBus = useMemo(() => { const fns = new Set(); return { sub: f => { fns.add(f); return () => fns.delete(f) }, ping: () => { for (const f of fns) f() } } }, [])
  useEffect(() => { settingsBus.ping() })
  const settingsSheet = useRef(null)
  const openSettings = () => {
    if (inSet || settingsSheet.current) return
    const h = useUI.getState().openSheet(() => <TrainerSettingsSheet view={settingsView} bus={settingsBus} />)
    settingsSheet.current = h
    const off = useUI.subscribe(st => { if (!st.sheets.some(x => x.id === h.id)) { off(); if (settingsSheet.current === h) settingsSheet.current = null } })
  }
  useEffect(() => { if (inSet && settingsSheet.current) { const h = settingsSheet.current; settingsSheet.current = null; h.close() } }, [inSet])
  useEffect(() => () => { settingsSheet.current?.close(); settingsSheet.current = null }, [])

  // Group between sets: who is lifting comes first, the set after (see the render below).
  const peopleFirst = shownWay === 'group' && !running && countdown === null
  const togetherSetup = <TogetherSetup
    candidates={candidates} picked={picked} onToggle={toggle}
    pattern={pattern} onPattern={setPattern} setsEach={setsEach} onSetsEach={setSetsEach}
    circuits={circuits} circuitId={circuitId || circuitFirstId} onCircuit={setCircuitId}
    circuitItems={circuitItems} circuitFirst={pickedNames} circuitCollections={appMode === 'coach'}
    onPreviewCircuit={id => previewOf(id, c => [{ label: t('Use this circuit'), icon: 'check', attr: 'preview-use', onClick: () => { c(); setCircuitId(id) } }])}
    onLoadMembers={coach ? loadMembers : null} membersLoaded={!!members}
    onAddGuest={() => addGuest()}
    onStart={manual(startTogether)} problem={setupProblem}
  />
  return <div className={'narrow vt' + (stopShown ? ' vt-has-stop' : '')} data-vitruvian-trainer>
    <style>{CSS + TOGETHER_CSS + TOGETHER_SESSION_CSS + (stopShown ? STOP_ROOM_CSS : '')}</style>
    {/* The way out, in every state (owner, 2026-12-10: after a set on the iPhone there was none:
        no browser back in the app, and STOP's bar covered the tab bar). Sticky, above the
        countdown; leaving sends STOP first, then goes home without waiting for the machine. */}
    <div className="hdr vt-hdr">
      <button type="button" className="iconbtn" data-exit data-back="/home" onClick={leave} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <h1 style={{ margin: 0 }}>{t('Vitruvian trainer')}</h1>
      <button type="button" className="iconbtn vt-gear" aria-label={t('Trainer settings')} onClick={openSettings} disabled={inSet} data-trainer-settings><Icon name="gear" /></button>
      {/* A round icon button beside the title (owner, 2026-12-11: the full "Camera" button ran off a phone's edge). */}
      {shownView === 'lift' && <button type="button" className={`iconbtn vt-cam-b${cameraOn ? ' on' : ''}`} aria-label={t('Camera')} aria-pressed={cameraOn}
        onClick={() => setCameraOn(on => !on)} disabled={!cameraOn && inSet} data-camera><Icon name="camera" /></button>}
    </div>

    {cameraOn && shownView === 'lift' && <LiftCamera facing={facing} onFacing={setFacing} onClose={() => setCameraOn(false)}
      overlay={overlay} inSet={inSet} nativeCamera={tv.connected} tv={tv.plugin} audio={recordSound}
      bars={running ? <CableBars cables={machine.cables} className="lc-cables" /> : null}
      action={startUnderCamera && !inSet ? <div className="vt-cam-start" data-start-under-camera>
        {startButton}
        {voiceKind && <Button variant={commandsOn ? 'primary' : 'tinted'} icon="mic" className="vt-voice-q" aria-pressed={commandsOn} onClick={toggleVoice} data-voice-quick>{t('Voice')}</Button>}
        {commandsOn && voiceKind && <div className="vt-voice-hint sub" data-voice-hint={cmdListening ? 'listening' : 'off'}>
          <span className={'vt-dot' + (cmdListening ? ' on' : '')} aria-hidden="true" />{cmdListening && connected ? t('Say “start set” or “stop”') : t(cmdStatus.text)}{!cmdListening && cmdStatus.code ? <span className="vt-mono" data-voice-hint-code> ({cmdStatus.code})</span> : null}
        </div>}
      </div> : null} />}

    {/* The three ways in (owner, 2026-12-11): Quick · Solo · Group, always at the top so it is
        clear where you are; the last one is kept. A set, its countdown or a session keeps its view. */}
    <div className="vt-views" role="group">
      {WAYS.map(w => <Button key={w} variant={shownWay === w ? 'primary' : 'tinted'} icon={w === 'quick' ? 'bolt' : w === 'solo' ? 'person' : 'personCircle'} aria-pressed={shownWay === w}
        onClick={manual(() => pickWay(w))} disabled={shownWay !== w && (!!rot || !!held || running || countdown !== null)} data-way={w}>{w === 'quick' ? t('Just Lift') : w === 'solo' ? t('Solo') : t('Group')}</Button>)}
    </div>

    <div className="vt-status">
      <span className={'vt-dot' + (connected ? ' on' : '')} aria-hidden="true" />
      <b>{stateText}</b>{device && <span className="sub"> · {device}</span>}
      {noLog && <span className="vt-nolog-badge" data-not-logging>{t('Not logging')}</span>}
      {connected
        ? <Button size="sm" onClick={disconnect} disabled={running}>{t('Disconnect')}</Button>
        : <Button variant="primary" size="sm" onClick={() => { rearmFirstLift(); return connect() }} disabled={busy} data-connect>{busy ? t('Connecting…') : t('Connect')}</Button>}
    </div>

    {/* Voice start and stop: what it is doing right now, never "listening" when it is not, and off in one tap. */}
    {commandsOn && voiceKind && shownView === 'lift' && <div className={'vt-listen' + (cmdListening ? ' on' : '')} role="status" data-voice-commands={cmdListening ? 'listening' : 'off'}>
      <Icon name="mic" />
      <span className="vt-listen-t" data-voice-status={cmdPhase}>{t(cmdStatus.text)}
        {cmdStatus.away && <span className="sub" data-voice-away> {t(cmdStatus.away)}</span>}
        {/* The plugin's last failure, small, only while it is not listening: what to read back from the phone. */}
        {cmdStatus.code && <span className="sub vt-mono" data-voice-code> ({cmdStatus.code})</span>}</span>
      {cmdStatus.settings && <Button size="sm" onClick={() => { void openSpeechSettings() }} data-voice-settings>{t('Open Settings')}</Button>}
      <Button size="sm" onClick={() => update(st => { st.vitVoiceCommands = false })} data-voice-commands-off>{t('Turn off')}</Button>
    </div>}

    {alarm && <div role="alert" className="vt-alarm" data-alarm={alarm.kind}>
      <b>{alarmText(alarm)}</b>
      {alarm.bits && <span className="vt-mono"> {alarm.bits.join(' + ')}</span>}
      <button className="vt-x" onClick={() => setAlarm(null)} aria-label={t('Dismiss')}>×</button>
    </div>}
    {problem && <div className="vt-problem" role="status">{problem}</div>}
    {lines.map(l => <div key={l.id} className={'vt-line ' + l.kind} role="status" data-line={l.kind}>{l.text}</div>)}
    {waiting > 0 && <div className="vt-line warn" data-waiting-count={waiting}>{t('{0} sets waiting to be saved', waiting)}</div>}
    {/* Group, people first (owner, 2026-12-11: "you set up who's lifting first, then put in the
        weights"): the live session (code, Let in) and Train together, right under the way switch and
        the connection line; the class, the exercise and the weights come after. Not during a set or
        its countdown: those keep their own view. */}
    {peopleFirst && <div style={{ display: 'contents' }} data-people-first>
      <TogetherPanel account={!!user} tg={sess} waiting clock={!(sess.snap && shownView === 'lift')} plan={clockPlan} codeShown={!setupShown} startShown={!(setupShown && !!user)} />
      {setupShown && <JoinQrCard host={joinHost} canStart={!!user && !sess.joined} names={joinNames} onStart={() => sess.start()} />}
      {!rot && !held && togetherSetup}
    </div>}
    {/* The live session: whose turn, or "Your turn" for someone at home (words only: Start is theirs). */}
    {sess.snap && shownView === 'lift' && !peopleFirst && <TogetherWaiting tg={sess} />}
    {sess.snap && shownView === 'lift' && <TogetherTurn snap={sess.snap} />}
    {sess.snap && shownView === 'lift' && <TogetherClock tg={sess} plan={clockPlan} compact />}

    {countdown !== null && <div className="vt-count" data-countdown={countdown}>
      {(cur || curSide) && <div className="vt-count-who" data-count-who>{liftView.who}</div>}
      {runLine && <div className="vt-run-where" data-count-where>{runLine}</div>}
      <div className="vt-count-n">{countdown}</div>
      <Button onClick={cancelCountdown} data-cancel>{t('Cancel')}</Button>
    </div>}

    {rot && <RotationBoard
      rows={sidedBoard(rot, sideOpts)}
      stations={rot.stations}
      stationName={s => nameOf(s.id, null)}
      isMarked={(id, i) => { const p = rot.people.find(x => x.id === id); return !!p && stationDone(p, i) }}
      onMark={mark}
      canSkip={!running && countdown === null && !!cur && rot.people.length > 1}
      onSkip={manual(skipTurn)}
      onEnd={manual(endTogether)}
      onNowText={cur ? t('On now: {0}', curSide ? `${cur.name} · ${sideWord(curSide)}` : cur.name) : finished(rot) ? t('Everyone is done. Nice work.') : ''}
      upNextText={sNext ? t('Up next: {0}, {1}', nextSide ? `${sNext.person.name} · ${sideWord(nextSide)}` : sNext.person.name, describe(sNext.person)) : ''}
      sides={sidesShown ? { mode: sidesMode, onMode: m => setSessionSides(m), disabled: running || countdown !== null } : null}
      waitingText={!cur && !finished(rot) ? t('Nobody can take the machine yet: finish your stations.') : ''}
      weightLine={weightLine}
      restOf={rot.stations.length ? null : id => restClockOf(rests, id, nowMs)}
    />}
    {rot && countdown === null && addSomeone}

    {/* Done when nothing is left: the session, or a class's last circuit (before that, Next circuit
        goes on; the back above still leaves at any time). */}
    {rot && finished(rot) && !running && countdown === null && !(selClass && circuitId === selClass.id && classSel.part + 1 < selClass.parts.length) && <div className="vt-pad">
      {saveBlock}
      <Button variant="primary" className="vt-start" onClick={() => { endTogether(); leave() }} data-finish>{t('Done')}</Button>
    </div>}

    {rot && selClass && selClass.parts.length > 1 && circuitId === selClass.id ? <ClassPartBar cls={selClass} part={classSel.part} onNext={running || countdown !== null ? null : manual(nextCircuit)} auto={autoSwitch} />
      : rot && <div className="vt-part vt-auto-row" data-auto-rot>{autoSwitch}</div>}

    {shownWay === 'quick' && !rot && <QuickRestPanel view={quickRest.view} len={quickRest.len} onPick={quickRest.pick} onDone={quickRest.clear} />}
    <UpNextCard v={upNext} />
    {autoPanel}

    {running ? <div className="vt-live" data-live>
      <CableBars cables={machine.cables} className="vt-live-cables" />
      {(cur || curSide) && <div className="vt-live-who">{liftView.who}</div>}
      {runLine && <div className="vt-run-where" data-live-where>{runLine}</div>}
      <RepCounter count={count} warmupTarget={machine.warmupTarget} numAttr="data-reps" />
      <CoachFlash flash={machine.coachFlash} />
      <div className="sub vt-center">
        {count.source === 'machine' ? t('counted by the machine') : t('counted from the handles')}
        {count.target == null && <>{' · '}{t('Rest the handles at the bottom to finish.')}</>}
      </div>
      {echoRunning && <div className="vt-echo" data-echo-load>
        <span className="sub">{t('Load now')}</span>
        <div className="vt-echo-now"><b data-echo-load-now>{live ? W(live.loadKg ?? 0) : '–'}</b> <span className="sub">{perCable}</span></div>
        <div className="vt-echo-peaks">
          <span>{t('Rep peak')} <b data-echo-rep-peak>{live ? W(live.repPeakKg ?? 0) : '–'}</b></span>
          <span>{t('Best peak')} <b data-echo-best>{live ? W(live.peakKg ?? 0) : '–'}</b></span>
        </div>
      </div>}
      <RangeBar label={t('Left')} fraction={live?.rangeA ?? null} />
      <RangeBar label={t('Right')} fraction={live?.rangeB ?? null} />
      <div className="vt-stats">
        <div><span className="sub">{t('Tempo')}</span><b>{live?.tempo ? t('{0} s up · {1} s down', secs(live.tempo.upMs), secs(live.tempo.downMs)) : '–'}</b></div>
        <div><span className="sub">{t('Peak load')}</span><b>{live ? `${W(live.peakKg)} ${unit}` : '–'}</b></div>
      </div>
      {loadedKg !== null && <div className="vt-kg vt-kg-live">
        <button className="vt-kg-b" onClick={() => changeLive(liveStep(loadedKg, -1, unit, cap, LIVE_STEP_KG))} disabled={!inWarmup || loadedKg <= unitToKg(MIN_IN[unit], unit) + 1e-6} aria-label={t('Less weight')}>−</button>
        <div className="vt-kg-v"><b data-live-kg>{W(loadedKg)}</b><span className="sub">{perCable}</span></div>
        <button className="vt-kg-b" onClick={() => changeLive(liveStep(loadedKg, 1, unit, cap, LIVE_STEP_KG))} disabled={!inWarmup || liveAtCap(loadedKg, unit, cap)} aria-label={t('More weight')}>+</button>
      </div>}
      {loadedKg !== null && <div className="sub vt-center">{inWarmup ? (unit === 'lb' ? t('During the calibration reps only, {0} lb at a time.', LIVE_STEP_IN.lb) : t('During the calibration reps only, {0} kg at a time.', fmtKg(LIVE_STEP_KG))) : t('The weight is set for this set.')}</div>}
    </div> : <>
      {last && <div className="vt-last" data-last>
        <b>{last.pending?.who && last.pending.who.kind !== 'me' ? `${last.pending.who.name} · ` : ''}{t('{0} reps', last.working)}{last.kgPerCable !== null ? ` · ${fmtWeight(last.kgPerCable, unitOf(last.pending?.who?.unit ?? myUnit))} ${unitOf(last.pending?.who?.unit ?? myUnit) === 'lb' ? t('lb per cable') : t('kg per cable')}` : ''}</b>
        <div className="sub">{last.pending?.noLog ? t('Not logged: Don’t log this is on.') : last.logged && (!last.pending || last.pending.who.kind === 'me') ? t('Logged to your history as {0}.', exerciseNameText(exOr(last.exId))) : last.working >= 1 ? '' : t('No working reps to log.')}</div>
        {!last.logged && !last.pending?.noLog && last.working >= 1 && (last.pending?.who?.kind !== 'guest' || !!rosterGuest(last.pending.who)) && <Button onClick={logLast} data-log>{t('Log these reps')}</Button>}
        {/* What was that? Optional: naming it is never needed to go on lifting. */}
        {lastUnnamed && !inSet && nameHidden !== lastUnnamed.key && <div className="vt-name" data-name-lift-row>
          <span className="sub">{t('What was that?')}</span>
          <Button size="sm" variant="tinted" onClick={() => nameSet(lastUnnamed)} data-name-lift>{t('Name this lift')}</Button>
          <button type="button" className="vt-x vt-name-x" onClick={() => setNameHidden(lastUnnamed.key)} aria-label={t('Dismiss')} data-name-dismiss>×</button>
        </div>}
      </div>}

      {!inSet && earlierUnnamed.length > 0 && <div className="vt-unnamed" data-unnamed>
        <Button size="sm" onClick={() => setUnnamedOpen(o => !o)} aria-expanded={unnamedOpen} data-unnamed-toggle>{t('Unnamed lifts ({0})', openUnnamed.length)}</Button>
        {unnamedOpen && <div className="list">
          {openUnnamed.map(u => <button key={u.key} type="button" className="item" onClick={() => nameSet(u)} data-unnamed-item={u.key}>
            <span className="grow item-open"><span className="tt">{t('{0} reps', u.working)}{u.kgPerCable !== null ? ` · ${fmtWeight(u.kgPerCable, myUnit)} ${myUnit === 'lb' ? t('lb per cable') : t('kg per cable')}` : ''}</span>
              <span className="ss">{new Date(u.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></span>
            <span className="sub">{t('Name this lift')}</span>
          </button>)}
        </div>}
      </div>}

      {/* MJH Training fork: a class is a circuit routine with one machine slot. One tap loads the
          machine's exercise and settings from that slot, and the routine's other exercises as the
          group circuit's stations with its rounds; then people are added and Start training. */}
      {shownView === 'classes' && !rot && shelves.map(sh => <Section key={sh.key} title={sh.key === 'vitruvian' ? t('Vitruvian only') : t('Classes')} footer={sh.key === 'classes' ? t('One tap loads the machine exercise and the stations. Then add people and tap Start training.') : undefined} className={`vt-shelf-${sh.key}`}>
        {(sh.many || sh.chips.focus.length > 0 || sh.chips.minutes.length > 0) && <div className="vt-pad vt-shelf-bar cxp-bar" data-shelf-bar={sh.key}>
          {sh.many && <input className="input" type="search" value={sh.q} onChange={e => { const v = e.target.value; setClassQuery(q => ({ ...q, [sh.key]: v })) }} placeholder={t('Search classes: number, focus or level')} aria-label={t('Search classes: number, focus or level')} data-class-search={sh.key} />}
          <FilterChips chips={sh.chips.focus} picked={shelfPick.focus} onPick={k => setShelfPick(p => ({ ...p, focus: k }))}
            labelOf={k => k === 'all' ? t('All') : k} label={t('Focus')} attr="shelf-focus" />
          <FilterChips chips={sh.chips.minutes} picked={shelfPick.minutes} onPick={k => setShelfPick(p => ({ ...p, minutes: k }))}
            labelOf={k => k === 'all' ? t('All') : t('{0} min', k)} label={t('Duration')} attr="shelf-minutes" />
        </div>}
        {sh.many && sh.upcoming && !sh.q.trim() && !sh.picked && <Row key="class-next" icon="list" title={t('Next class: {0}', sh.upcoming.name)} subtitle={classSubtitle(sh.upcoming)} onClick={manual(() => pickClass(sh.upcoming))} accessory="chevron" className="vt-next-class" />}
        {sh.shown.map(c => <Row key={`class-${c.id}`} icon="list" title={c.name} subtitle={classSubtitle(c)} onClick={manual(() => pickClass(c))} accessory="chevron" />)}
        {(sh.q.trim() || sh.picked) && !sh.shown.length && <div className="vt-pad sub" data-shelf-none>{t('No class matches that.')}</div>}
      </Section>)}
      {shownWay === 'group' && !rot && selClass && (shownView === 'lift' || selClass.parts.length > 1) && <ClassPartBar cls={selClass} part={classSel.part} onNext={manual(nextCircuit)} onList={shownView === 'lift' && classes.length ? manual(() => setView('classes')) : null} auto={shownView === 'lift' ? autoSwitch : null} />}
      {stationsShown && shownView === 'lift' && held && classSel.part + 1 >= selClass.parts.length && saveBlock}
      {stationsShown && shownView === 'lift' && <StationsOnlyCard part={selPart} nameOf={id => nameOf(id, null)}
        people={held ? held.people.map(c => c.name) : null}
        onDone={held && classSel.part + 1 >= selClass.parts.length ? manual(() => { endTogether(); leave() }) : null} />}
      {stationsShown && shownView === 'lift' && held && !rot && addSomeone}

      {shownView === 'lift' && <>
      {/* Solo: a routine (today's first) run set by set, or no routine: one exercise, below. */}
      {shownWay === 'solo' && !rot && (solo?.shelf && selClass?.id === solo.routineId ? <div style={{ display: 'contents' }} data-solo-run={solo.routineId}>
        <ClassPartBar cls={selClass} part={classSel.part} onNext={inSet ? null : manual(nextCircuit)} onList={inSet ? null : manual(() => setSolo(null))} listLabel={t('Your routines')} auto={autoSwitch} />
      </div> : soloRt && !solo.shelf ? <div className="vt-part" data-solo-run={soloRt.id}>
        <Button size="sm" icon="chevronLeft" onClick={manual(() => setSolo(null))} disabled={inSet} aria-label={t('Your routines')} data-solo-list />
        <div className="vt-part-t"><b>{soloRt.name}</b><span className="sub" data-solo-where> · {runFinished(solo, soloRt.steps) ? t('Done')
          : `${t('Exercise {0} of {1}', solo.step + 1, soloRt.steps.length)} · ${t('Set {0} of {1}', solo.done + 1, soloRt.steps[solo.step].sets)}`}</span></div>
        {autoSwitch}
        {solo.step + 1 < soloRt.steps.length && <Button size="sm" onClick={manual(soloNext)} disabled={inSet} data-solo-next>{t('Next exercise')}</Button>}
      </div> : soloList.length > 0 && <Section>
        {/* Today's routine is one tap; every other is in a sheet (no row per routine on the screen). */}
        {soloList.filter(r => r.today).map(r => <div key={`solo-${r.id}`} data-solo-routine={r.id}><Row icon="calendar" title={r.name} subtitle={t('Today')} onClick={manual(() => pickSolo(r))} accessory="chevron" /></div>)}
        <div data-solo-pick><Row icon="list" title={t('Run a routine…')} onClick={openSoloSheet} accessory="chevron" /></div>
      </Section>)}
      {/* The Strength check (lib/strength-check.ts): where you are in its protocol, or the way in. */}
      {shownWay === 'solo' && !rot && soloRt?.id === CHECK_ROUTINE_ID && checkStepOf(solo) && (() => {
        const st = checkStepOf(solo)
        const lvl = t(ECHO_LEVEL_T[st.vitruvian.echoLevel] || st.vitruvian.echoLevel)
        return <div className="vt-pad" data-check-step={st.sc.role}>
          <b>{st.sc.role === 'w' ? t('Warm-up {0} of {1}', solo.done + 1, st.sets) : t('Test: {0} all-out reps', TEST_REPS)}</b>
          <span className="sub"> · {st.sc.role === 'w' ? t('Easy, about half effort. {0}.', lvl) : t('As hard and fast as you can on the way up. {0}, the same every check.', lvl)}</span>
          {check?.person && <div className="sub" data-check-for>{t('For {0}: kept for them on your account.', check.person.name)}</div>}
        </div>
      })()}
      {shownWay === 'solo' && !rot && !solo && <Section>
        <div data-sc-open><Row icon="gauge" title={t('Strength check')} subtitle={t('About 15 minutes: a baseline to measure from.')} onClick={manual(() => openCheckSetup())} accessory="chevron" /></div>
      </Section>}
      {(!rot || cur) && !stationsShown && <Section title={cur ? t('Set for {0}', cur.name) : t('Set')}>
        {!together && shownWay !== 'quick' && <Row icon="dumbbell" iconTint="var(--acc)" title={t('Exercise')} value={exName} accessory="chevron" onClick={manual(pickExercise)} className="vt-ex-row" />}
        {/* Quick is Just Lift (owner, 2026-12-11): your own set with the weight, mode and reps below
            and no exercise; logged as "Vitruvian lift". Start set runs it: the same countdown, caps
            and STOP. */}
        {!rot && shownWay === 'quick' && <div className="vt-pad vt-just" data-quick>
          <span className="sub">{justLiftOpen ? t('No exercise and no rep target: lift until you rest the handles at the bottom for 5 seconds, or press STOP.') : t('No exercise: the weight, mode and reps below.')}</span>
          {/* Just Lift's reps: no limit (an open set, the default) or the number below. */}
          <div data-just-lift-reps><Segmented options={[{ value: 'open', label: t('No limit') }, { value: 'reps', label: t('{0} reps', val.reps) }]}
            value={justLiftOpen ? 'open' : 'reps'} onChange={v => setJustLiftOpen(v === 'open')} /></div>
          {!quickRest.view && <QuickRestChips len={quickRest.len} onPick={quickRest.pick} />}
          {autoSwitch}
        </div>}
        {!rot && shownWay === 'quick' && noLogRow}
        {together && <div className="vt-pad sub">{exName}</div>}
        {/* A one-sided exercise on your own: which side this set is (Left, then Right, then the next set). */}
        {!rot && curSide && <div className="vt-side" data-side={curSide}>{curSide === 'L' ? t('Left side') : t('Right side')}</div>}
        <div className="vt-pad">
          <Segmented options={TRAINER_MODES.map(m => ({ value: m, label: MODE_NAMES[m] }))} value={val.mode} onChange={m => patch({ mode: m })} />
        </div>
        {val.mode === 'echo' ? <div className="vt-pad">
          <Segmented options={ECHO_LEVELS.map(l => ({ value: l, label: LEVEL_NAMES[l] }))} value={val.echoLevel} onChange={l => patch({ echoLevel: l })} />
          <Stepper label={t('Eccentric load')} unit="%" value={val.eccentricPct} step={5} min={0} max={ECHO_ECC_MAX} decimal={false} onChange={v => patch({ eccentricPct: Math.round(v) })} />
          {val.eccentricPct > ECHO_ECC_WARN_ABOVE && <p className="sub" data-ecc-warn>{t('Above 100% the way down is heavier than the way up. Build up slowly.')}</p>}
          <p className="sub">{t('Echo carries no set weight: the machine matches the load to the lifter.')}</p>
        </div> : <div className="vt-kg">
          <button className="vt-kg-b" onClick={() => patch({ kgPerCable: stepWeight(val.kgPerCable, -1, unit, cap) })} aria-label={t('Less weight')}>−</button>
          <div className="vt-kg-v"><b data-kg>{W(val.kgPerCable)}</b><span className="sub">{perCable} · {unit === 'lb' ? t('{0} lb total', W(val.kgPerCable * 2)) : t('{0} kg total', W(val.kgPerCable * 2))}</span></div>
          <button className="vt-kg-b" onClick={() => patch({ kgPerCable: stepWeight(val.kgPerCable, 1, unit, cap) })} disabled={atCap(val.kgPerCable, unit, cap)} aria-label={t('More weight')}>+</button>
        </div>}
        <Stepper label={t('Reps')} value={val.reps} step={1} min={1} max={30} decimal={false} onChange={v => patch({ reps: Math.round(v) })} />
        {!startUnderCamera && <div className="vt-pad">{startButton}</div>}
      </Section>}

      {/* One button (owner, 2026-12-11), hidden when no routine has this exercise; the sheet lists them. */}
      {shownWay !== 'quick' && !rot && canSave && saveTargets.length > 0 && <Section>
        <Row icon="download" title={t('Save to a routine…')} onClick={openSaveSheet} accessory="chevron" />
      </Section>}
      {/* The exercise's own coaching cues switch, on the routine slot its settings came from. */}
      {shownWay !== 'quick' && !rot && fromSlot && !running && <CoachCuesSlot routineId={fromSlot.routineId} slot={fromSlot.slot} exId={exId} />}
      {rot && cur && cur.kind === 'member' && memberSlots.length > 0 && <Section title={t('Their plans')}>
        {memberSlots.map(x => <Row key={`${x.rt.id}-${x.i}`} icon="list" title={nameOf(x.e.id)} subtitle={x.rt.name} accessory="chevron"
          onClick={() => { cancelAuto(); const v = cleanVitruvianSettings(x.e.vitruvian); patch({ exId: x.e.id, mode: v.mode, reps: v.reps, ...(v.mode === 'echo' ? { echoLevel: v.echoLevel, eccentricPct: Math.min(ECHO_ECC_MAX, v.eccentricPct) } : { kgPerCable: Math.min(cap, v.kgPerCable) }) }) }} />)}
      </Section>}

      {shownWay === 'group' && (!rot || !!cur) && noLogRow}
      {sess.snap && shownView === 'lift' && <TogetherBoard snap={sess.snap} fmtLoad={kgv => `${fmtWeight(kgv, myUnit)} ${myUnit}`} compact />}
      {!peopleFirst && (shownWay === 'group' || sess.joined || sess.ended) && <TogetherPanel account={!!user} tg={sess} waiting={!(sess.snap && shownView === 'lift')} clock={!(sess.snap && shownView === 'lift')} plan={clockPlan} />}

      {!peopleFirst && shownWay === 'group' && !rot && togetherSetup}

      </>}
    </>}

    {/* A compact red pill in the bottom-right corner (owner, 2026-12-11: the full-width bar "is using all
        that real estate"; the lifter cannot reach the phone mid-set and the machine lets go when held
        still, so the on-screen STOP is the coach's). Same StopButton: pointerdown, the click swallowed,
        writeUrgent and its retries; 44 pt high at least. */}
    {stopShown && <div className="vt-stop-bar" data-stop-bar>
      <StopButton onStop={stop} data-stop />
    </div>}
  </div>
}

/** Room kept for the STOP pill while it shows: the page ends above it, and the sheets and the toast
 *  stand above it, so it never covers a control and nothing covers it. */
const STOP_ROOM_CSS = `
.vt.vt-has-stop { padding-bottom: calc(80px + env(safe-area-inset-bottom)); }
#modal-root, .cp-screen { bottom: calc(72px + env(safe-area-inset-bottom)); }
#modal-root .sheet { max-height: min(90vh, calc(100dvh - var(--sat) - 8px - 72px - env(safe-area-inset-bottom) - var(--native-kb, 0px))); }
#modal-root .sheet:has(.picker-search), #modal-root .sheet:has(.kb-lift) { max-height: min(90vh, calc(100dvh - var(--sat) - 8px - 72px - env(safe-area-inset-bottom) - var(--native-kb, 0px)), calc(var(--picker-visual-height, 100vh) - var(--sat) - 8px)); }
#modal-root .center { max-height: calc(100dvh - 2 * var(--sat) - 24px - 72px - env(safe-area-inset-bottom)); }
#toast { bottom: calc(80px + env(safe-area-inset-bottom)); }
`

const CSS = `
.vt-srow { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line, rgba(127,127,127,.25)); font-size: 20px; }
.vt { padding-bottom: 24px; }
.vt-hdr { position: sticky; top: var(--sat, 0px); z-index: 55; justify-content: flex-start; align-items: center; margin: 0 -4px 6px; padding: 6px 4px; background: var(--bg, #fff); }
/* The Vitruvian only shelf's search and chips stay under the header while its list scrolls (the cable picker's bar). */
.vt-shelf-bar { position: sticky; top: calc(var(--sat, 0px) + 58px); z-index: 4; background: var(--surface, var(--bg, #fff)); padding-top: 8px; padding-bottom: 8px; box-shadow: none; }
/* .sect-b clips with overflow: hidden, which would make it the bar's scroll box (never sticking); clip keeps the corners without that. */
.vt-shelf-vitruvian .sect-b { overflow: clip; }
.vt-gear { margin-left: auto; flex: none; }
.vt-cam-b { flex: none; }
.vt-cam-b.on { background: var(--orange); color: #fff; }
.vt-hdr h1 { min-width: 0; }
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
.vt-pad .input { width: 100%; box-sizing: border-box; }
.vt-views { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin: 0 0 12px; }
.vt-views .btn { min-height: 56px; font-size: 18px; font-weight: 700; justify-content: center; }
.vt-part-t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.vt-part > .btn { flex: none; width: auto; }
.vt-part { display: flex; align-items: center; justify-content: space-between; gap: 10px; border-radius: 14px; padding: 10px 14px; margin: 8px 0; background: color-mix(in srgb, var(--acc) 12%, transparent); font-size: 17px; }
.vt-center { text-align: center; }
.vt-count { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; background: color-mix(in srgb, var(--bg, #000) 88%, transparent); }
.vt-count-n { font-size: 160px; font-weight: 800; color: var(--acc); line-height: 1; font-variant-numeric: tabular-nums; }
.vt-count-who, .vt-live-who { font-size: 44px; font-weight: 800; text-align: center; }
/* The exercise's name is never cut with "…" (owner, 2026-12-12): it wraps, and on a phone it goes under "Exercise". */
.vt .vt-ex-row > .lrow-v { white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: break-word; }
@media (max-width: 600px) {
  .vt .lrow.vt-ex-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 12px; row-gap: 3px; }
  .vt .vt-ex-row > .lrow-i { grid-column: 1; grid-row: 1 / span 2; }
  .vt .vt-ex-row > .lrow-m { grid-column: 2; grid-row: 1; }
  .vt .vt-ex-row > .lrow-v { grid-column: 2; grid-row: 2; max-width: none; text-align: start; color: var(--label); }
  .vt .vt-ex-row > .lrow-c { grid-column: 3; grid-row: 1 / span 2; }
}
.vt-run-where { font-size: 26px; font-weight: 800; line-height: 1.2; text-align: center; color: var(--acc); overflow-wrap: anywhere; }
.vt-live { position: relative; border-radius: 20px; padding: 18px 22px; margin: 8px 0 16px; background: var(--card, rgba(127,127,127,.08)); }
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
.vt-echo { text-align: center; margin: 10px 0 4px; }
.vt-echo-now b { font-size: 56px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--acc); }
.vt-echo-peaks { display: flex; justify-content: center; gap: 18px; font-size: 18px; font-variant-numeric: tabular-nums; }
.vt-cam-start { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0 0; }
.vt-cam-start .vt-start { flex: 1; width: auto; min-width: 0; }
.vt-voice-q { flex: none; min-height: 56px; }
.vt-voice-hint { flex-basis: 100%; display: flex; align-items: center; gap: 6px; }
.vt-listen { display: flex; align-items: center; gap: 8px; border-radius: 12px; padding: 8px 12px; margin: 6px 0; font-size: 16px; background: var(--card, rgba(127,127,127,.08)); opacity: .75; }
.vt-listen.on { opacity: 1; color: var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); }
.vt-listen-t { flex: 1; min-width: 0; }
.vt-voice { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.vt-voice .btn { min-height: 48px; font-size: 17px; }
.vt-heard { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; border-radius: 12px; padding: 8px 12px; background: color-mix(in srgb, var(--acc) 12%, transparent); font-size: 17px; }
.vt-just { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.vt-just .btn { min-height: 48px; font-size: 17px; font-weight: 700; }
.vt-nolog { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.vt-nolog .sub { flex-basis: 100%; }
.vt-nolog-badge { border-radius: 999px; padding: 2px 10px; font-size: 14px; font-weight: 700; background: color-mix(in srgb, var(--orange, #e47b02) 18%, transparent); color: var(--orange, #e47b02); }
.vt-name { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
.vt-name-x { position: static; margin-left: auto; }
.vt-unnamed { margin: 6px 0; }
.vt-last { border-radius: 16px; padding: 12px 14px; margin: 8px 0; background: color-mix(in srgb, var(--acc) 12%, transparent); }
.vt-auto-sw { display: inline-flex; align-items: center; gap: 6px; flex: none; font-size: 15px; font-weight: 600; }
.vt-auto-row { justify-content: flex-end; }
.vt-auto { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; border-radius: 20px; padding: 18px 22px; margin: 8px 0 16px; background: color-mix(in srgb, var(--acc) 12%, transparent); }
.vt-auto-what { font-size: 20px; font-weight: 700; }
.vt-auto-big { font-size: 44px; font-weight: 800; line-height: 1.1; color: var(--acc); font-variant-numeric: tabular-nums; }
.vt-auto .vt-start { max-width: 420px; }
.vt-start.vt-start-small { min-height: 44px; font-size: 16px; font-weight: 600; }
.vt-side { display: inline-block; border-radius: 999px; padding: 4px 14px; margin: 0 14px 4px; font-size: 18px; font-weight: 800; color: var(--acc); background: color-mix(in srgb, var(--acc) 14%, transparent); }
.vt-stop-bar { position: fixed; right: max(12px, env(safe-area-inset-right)); bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 160; padding: 4px; }
.vt-stop { touch-action: manipulation; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 96px; min-height: 48px; padding: 6px 20px; border: 0; border-radius: 999px; background: var(--red, #d00); color: #fff; font-size: 20px; font-weight: 900; letter-spacing: .06em; box-shadow: 0 4px 16px rgba(200,0,0,.35); }
.vt-stop-k { pointer-events: none; font-size: 11px; font-weight: 600; letter-spacing: 0; opacity: .85; }
`
