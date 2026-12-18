// What a tap on a calendar day can change (MJH Training fork, owner 2026-12-18), on the keys the
// rest of the app already reads: a date's own plan (S.dayPlan: a routine, 'rest', or a loop session
// pinned to the date, lib/queue.js) and a program step's version (lib/step-programs.ts). The program
// keeps its order: a day given another workout, or a session moved, never skips a step.
import { chooseVersion } from './step-programs.ts'
import type { PState } from './step-programs.ts'
import type { PlannedItem } from './plan-calendar.ts'
import { queueOf, queueRemaining } from './queue.js'
import { todayISO } from './format.js'

type DState = PState & { dayPlan?: Record<string, string> }
const planOf = (s: DState) => (s.dayPlan && typeof s.dayPlan === 'object' ? s.dayPlan : (s.dayPlan = {}))

/** `routineId` planned on `iso` (whatever the day held), or 'rest'. */
export function planOn(s: DState, iso: string, routineId: string) { planOf(s)[iso] = routineId }
/** The date back to the weekly plan and the loop. */
export function clearDay(s: DState, iso: string) { delete planOf(s)[iso] }

/** Whether `item` on `iso` can move to another day: a day's own plan, a weekday's, or a loop session still to do. */
export function canMove(s: DState, item: PlannedItem, today = todayISO()): boolean {
  if (item.from === 'day' || item.from === 'week') return true
  return !!queueOf(s) && (queueRemaining(s, today) as string[]).includes(item.routineId)
}

/**
 * Moves `item` from `fromIso` to `toIso`. A loop session is pinned to the new day (the loop goes on
 * in its order around it); a date's own plan moves with its date; a weekday's routine leaves its
 * day (a rest that day) for the new one. False when it cannot move (a later round's session).
 */
export function moveItem(s: DState, fromIso: string, toIso: string, item: PlannedItem, today = todayISO()): boolean {
  if (fromIso === toIso || !canMove(s, item, today)) return false
  const plan = planOf(s)
  if (item.from === 'day') delete plan[fromIso]
  else if (item.from === 'week') plan[fromIso] = 'rest'
  else if (plan[fromIso] === item.routineId) delete plan[fromIso]
  plan[toIso] = item.routineId
  return true
}

/**
 * Something else on `iso` in place of `item`: another version of the same step changes that step's
 * version (the program runs it from now on); any other routine is that day's own plan.
 */
export function swapDay(s: DState, iso: string, item: PlannedItem | null, routineId: string, today = todayISO(), now = Date.now()): 'version' | 'day' {
  if (item?.step && chooseVersion(s, item.step.programId, item.step.stepId, routineId, today, now)) return 'version'
  planOn(s, iso, routineId)
  return 'day'
}
