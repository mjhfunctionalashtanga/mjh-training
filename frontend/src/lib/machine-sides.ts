// One-sided exercises on ONE Vitruvian (MJH Training fork, docs/dev/vitruvian.md, "Sides"): a
// cable lunge, a single-arm row, a single-leg RDL is done one side at a time, so each set is a
// Left and then a Right. Pure, beside its test; the trainer screen (views/VitruvianTrainer.jsx)
// shows and says what this decides, and runs every side through the same safety flow as any set.
//
// Training together (lib/machine-rotation.ts), two orders (the coach's setting S.vitSidesMode,
// changeable on the board for the session, and per routine slot as `vitruvian.sides`):
//   both       "Both sides, then switch": A left, A right, then B left, B right. The default.
//   alternate  "Alternate by side": A left, B left, A right, B right.
//   programmed "As programmed" (owner 2026-12-19): the routine lists each side as its own exercise,
//              so the app splits nothing by name; only a slot marked per side (`side: true`) splits,
//              and then as "both".
// A side is half of a set: `sets` (and a group round) counts only once the Right is done, so
// "3 of 3", the rounds and who is done mean what they always meant. Each person keeps their own
// weight for both sides. Two-sided exercises take the rotation's own turns, untouched.
//
// The rotation carries which side each person does next (`sideNext`, by id; absent is Left): every
// function of machine-rotation.ts copies the rotation with a spread, so it rides along.
import { isOneLimb } from './exercises.js'
import { onMachine, setFinished, skip, board, type Rotation, type Person, type BoardRow } from './machine-rotation.ts'

export type Side = 'L' | 'R'
export type SidesMode = 'both' | 'alternate' | 'programmed'
export const SIDES_MODES: readonly SidesMode[] = Object.freeze(['both', 'alternate', 'programmed'])
export type SidedRotation = Rotation & { sideNext?: Record<string, Side> }

/** A known order, else the default "Both sides, then switch". */
export const cleanSidesMode = (v: unknown): SidesMode => (v === 'alternate' || v === 'programmed' ? v : 'both')
const isMode = (v: unknown): v is SidesMode => v === 'both' || v === 'alternate'

// ---------------------------------------------------------------------------------------------
// Which exercises are one-sided

/**
 * Cable moves done one side at a time, by name, beyond the catalogue's own "single arm / one leg /
 * unilateral" (exercises.js isOneLimb): a lunge or split squat, a step-up, a pistol, a kickback, a
 * woodchop, a Pallof press, a side bend, a hip abduction. "Alternate" moves are not: both sides go
 * in one set, turn about.
 */
const ONE_LIMB_NAME = /\b(single|one)[\s-]*(arm|leg|hand|handed|legged|armed)\b|\bunilateral\b|\bipsilateral\b/i
const ONE_SIDED_MOVE = /\blunges?\b|\bsplit[\s-]squats?\b|\bbulgarian\b|\bstep[\s-]?ups?\b|\bpistol\b|\bcurtsy\b|\bkick[\s-]?backs?\b|\bwood[\s-]?chops?\b|\bchop\b|\bpallof\b|\bside[\s-]bend\b|\bside leg\b|\bhip (abduction|adduction)\b/i
const NOT_ONE_SIDED = /\balternat(e|ing)\b|stretch|\broll(er|ball)?\b|two to one|single leg (push|plank)|leg push up/i
/** Both arms at once, by name ("two arm tricep kickback", a rope kickback). */
const BOTH_ARMS = /\btwo[\s-]arms?\b|\brope\b/i

interface ExLike { n?: unknown, name?: unknown, custom?: unknown, bp?: unknown }
interface SlotLike { side?: unknown, vitruvian?: { sides?: unknown } | null }

/**
 * Whether an exercise is done one side at a time. The routine slot's own "per side" switch
 * (`side: true`) says yes; a slot override (`vitruvian.sides`) says yes too; otherwise the name.
 */
export function isOneSided(ex: ExLike | null | undefined, slot: SlotLike | null | undefined = null): boolean {
  if (slot && slot.side === true) return true
  if (slot && slot.vitruvian && isMode(slot.vitruvian.sides)) return true
  if (!ex) return false
  if (!ex.custom && isOneLimb(ex)) return true
  const name = String(ex.n ?? ex.name ?? '')
  if (!name || NOT_ONE_SIDED.test(name)) return false
  return ONE_LIMB_NAME.test(name) || (ONE_SIDED_MOVE.test(name) && !BOTH_ARMS.test(name))
}

/**
 * The order for this session: the board's toggle when it was used, else the routine slot's own
 * (`vitruvian.sides`), else the coach's setting (`S.vitSidesMode`), else both sides then switch.
 */
export function sidesModeFor(opts: { session?: unknown, slot?: SlotLike | null, setting?: unknown }): SidesMode {
  if (isMode(opts.session)) return opts.session
  const own = opts.slot?.vitruvian?.sides
  if (isMode(own)) return own
  return cleanSidesMode(opts.setting)
}

/**
 * Whether this slot's exercise is split into a Left and a Right under `mode`: always, except "As
 * programmed", where only a slot the routine itself marks per side (`side: true`) is split.
 */
export function splitsSides(mode: SidesMode, slot: SlotLike | null | undefined): boolean {
  return mode !== 'programmed' || slot?.side === true
}

// ---------------------------------------------------------------------------------------------
// The turn order

/** The side a person does next (Left unless their Left is done). */
export const sideOf = (r: SidedRotation | null | undefined, id: string): Side => (r?.sideNext?.[id] === 'R' ? 'R' : 'L')

/** The side of the person on the machine now, or null when nobody is on. */
export const sideNow = (r: SidedRotation | null | undefined): Side | null => {
  const p = r ? onMachine(r) : null
  return p ? sideOf(r, p.id) : null
}

const withSide = (r: SidedRotation, id: string, side: Side): SidedRotation => {
  const next = { ...(r.sideNext || {}) }
  if (side === 'L') delete next[id]
  else next[id] = side
  return { ...r, sideNext: next }
}

/** A person's pending side forgotten (their exercise changed): they start again on the Left. */
export const resetSide = (r: SidedRotation, id: string): SidedRotation => (r.sideNext?.[id] ? withSide(r, id, 'L') : r)

/**
 * The person on finished a set (a side, when `oneSided`). Two-sided, or no working rep: exactly
 * machine-rotation's setFinished. One-sided:
 *   Left done   their Right is next. 'both': they stay on. 'alternate': the next person goes on
 *               (as Skip would move it, nothing counted yet); with nobody else, they stay on.
 *   Right done  the set counts (setFinished: sets + 1, a group round, the turn moves on) and
 *               they start on the Left next time.
 * The last reps and weight show after either side.
 */
export function sidedFinish(r: SidedRotation, result: { reps: number, kgPerCable: number | null }, opts: { mode: SidesMode, oneSided: boolean }): SidedRotation {
  const cur = onMachine(r)
  const reps = Math.max(0, Math.floor(Number(result.reps) || 0))
  if (!cur || !opts.oneSided || reps < 1) return setFinished(r, result)
  if (sideOf(r, cur.id) === 'R') return setFinished(withSide(r, cur.id, 'L'), result) as SidedRotation
  const shown: SidedRotation = {
    ...withSide(r, cur.id, 'R'),
    running: false,
    people: r.people.map((p, i) => (i === r.on ? { ...p, lastReps: reps, lastKg: result.kgPerCable ?? p.lastKg } : p)),
  }
  return opts.mode === 'alternate' ? skip(shown) as SidedRotation : shown
}

/**
 * Who goes after the person on now, and on which side (null when nobody else is waiting). With
 * sides this may be the same person ("Up next: Sam · Right"). `side` is null for a two-sided
 * exercise. `oneSided(p)`: whether that person's exercise is one-sided.
 */
export function sidedUpNext(r: SidedRotation, opts: { mode: SidesMode, oneSided: (p: Person) => boolean }): { person: Person, side: Side | null } | null {
  const cur = onMachine(r)
  if (!cur) return null
  const after = sidedFinish(r, { reps: 1, kgPerCable: cur.lastKg }, { mode: opts.mode, oneSided: opts.oneSided(cur) })
  const nxt = onMachine(after)
  if (!nxt) return null
  // A two-sided set moves on to someone else; nobody else (single, or the rest done) is no "next".
  if (nxt.id === cur.id && !opts.oneSided(cur)) return null
  return { person: nxt, side: opts.oneSided(nxt) ? sideOf(after, nxt.id) : null }
}

/** The rotation board with sides: the "Up next" row is the sided one, and the on and next rows carry their side. */
export function sidedBoard(r: SidedRotation, opts: { mode: SidesMode, oneSided: (p: Person) => boolean }): Array<BoardRow & { side: Side | null }> {
  const next = sidedUpNext(r, opts)
  const cur = onMachine(r)
  return board(r).map(row => {
    const p = r.people.find(x => x.id === row.id)
    const sided = !!p && opts.oneSided(p)
    let status = row.status
    if (status === 'next' && next?.person.id !== row.id) status = r.pattern === 'group' && p && p.sets > p.rounds ? 'stations' : 'rest'
    if (status === 'rest' && next && next.person.id === row.id && cur?.id !== row.id) status = 'next'
    const side = sided && (status === 'on' || status === 'next') ? sideOf(r, row.id) : null
    return { ...row, status, side }
  })
}

// ---------------------------------------------------------------------------------------------
// One person on their own (Solo, or a class lifted alone): Left, Right, then the next set.

/** The side after a set of `side` with working reps: Right after Left, Left (the next set) after Right. */
export const ownSideAfter = (side: Side, working: number): Side => (Number(working) >= 1 ? (side === 'L' ? 'R' : 'L') : side)

/** A class's one-sided move is already two slots (trainer-classes.ts `superset.side` 1 and 2): its side. */
export const classSide = (part: { superset?: { side?: number } | null } | null | undefined): Side | null =>
  part?.superset?.side === 1 ? 'L' : part?.superset?.side === 2 ? 'R' : null

/**
 * Machine reps for one side of a slot with no machine settings: the slot's `reps` on a "per side"
 * slot is the total across both sides (history.js `side`), so a side is half of it (rounded up).
 */
export const repsPerSide = (reps: number, slot: SlotLike | null | undefined): number =>
  slot && slot.side === true ? Math.max(1, Math.ceil((Number(reps) || 0) / 2)) : reps

// ---------------------------------------------------------------------------------------------
// Logging

const SIDE_NOTE: Record<Side, string> = { L: 'Left side', R: 'Right side' }

/**
 * A logged one-sided set marked with its side: each row gets `side: 'L' | 'R'` (the model's own
 * per-side row tag, shown as Left / Right in the workout), and the note says it (a server that
 * keeps only known set fields still has it there). Mutates and returns the workout; a null side
 * changes nothing.
 */
export function markSide<W extends { note?: unknown, entries?: Array<{ sets?: object[] }> }>(workout: W, side: Side | null | undefined): W {
  if (!workout || (side !== 'L' && side !== 'R')) return workout
  for (const e of workout.entries ?? []) e.sets = (e.sets ?? []).map(row => ({ ...row, side }))
  if (typeof workout.note === 'string' && !workout.note.includes(SIDE_NOTE[side])) workout.note = workout.note ? `${workout.note} · ${SIDE_NOTE[side]}` : SIDE_NOTE[side]
  return workout
}

/** What the voice says between sets: "{name}, left side" for someone in a rotation, else "Left side". */
export function sidePhrase(side: Side, name: string | null | undefined): { text: string, args?: string[] } {
  if (name) return { text: side === 'L' ? '{0}, left side' : '{0}, right side', args: [name] }
  return { text: side === 'L' ? 'Left side' : 'Right side' }
}
