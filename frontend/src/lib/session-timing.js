// How long between sets, sides and rounds, in words (owner, 2026-12-19: "it just needs to tell the
// user how long between sets/sides/rest"). Only the numbers the workout screen really times: the
// rest after a set is restSecFor (the exercise's own rest, else the profile's S.restSec, the
// group's rest after a superset round), the break between the sides of a per-side set is
// sideRestFor, and a circuit's gap between stations and its round rest are what the clock runs
// (lib/circuit.js). Nothing here guesses: a value the app does not time is not said.
//
// `entries` are session entries ({ id, sg, target, sets }) or a routine's slots wrapped the same
// way (routineEntries below), so the previews and the workout screen read the same rules.
import { t } from './i18n-core.js'
import { restSecFor, sideRestFor, SWITCH_SIDES_SEC } from './supersetFlow.js'
import { supersetMeta } from './superset-meta.js'
import { circuitOf, circuitEvery } from './circuit.js'
import { fmtClock } from './circuit-copy.js'
import { modeOf, isPerSide } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { exCount } from './format.js'

/** A routine's slots as entries: the slot is the target, its `sg` the group. */
export const routineEntries = ex => (Array.isArray(ex) ? ex : []).filter(Boolean).map(e => ({ id: e.id, sg: e.sg || null, target: e }))

const cfgOf = e => ({ ...(e?.target || {}), id: e?.id })

/** A pyramid with a rest per set: the rest is the plan's, set by set, not one number. */
const restBySet = target => Array.isArray(target?.pyramid) && target.pyramid.length > 0 && Array.isArray(target.pyramidRest) && target.pyramidRest.some(v => Number(v) > 0)

/** How many work sets: a session's rows (a timed per-side hold has a row per side), else the slot's. */
function workSets(e) {
  if (Array.isArray(e?.sets)) {
    const work = e.sets.filter(s => !isWarmupRow(s))
    return work.filter(s => s.side !== 'R').length
  }
  const v = e?.target?.sets
  return Array.isArray(v) ? v.length : Math.max(1, Number(v) || 1)
}

/** A group of exercises, or a circuit of one: the unit's timing is the group's line. */
export const isGroup = (entries, unit) => (unit?.length || 0) > 1 || !!circuitOf(entries, unit, { onTarget: true })

/**
 * One exercise's line: "Rest 1:30 between sets"; for a per-side exercise "Each side · switch
 * sides, then rest 1:30" (or "Each side · 0:10 to switch sides, then rest 1:30" when the app
 * pauses between them). `inGroup`: the exercise is part of a superset or circuit, whose line
 * says the rest; only the sides are said here. '' for cardio and anything with nothing to time.
 */
export function exerciseTiming(entries, idx, defaultRestSec, { inGroup = false, groupRest = 0 } = {}) {
  const e = entries?.[idx]
  if (!e) return ''
  const cfg = cfgOf(e)
  const mode = modeOf(cfg)
  if (mode === 'cardio') return ''
  const timed = mode === 'time'
  const sides = isPerSide(cfg)
  if (inGroup) {
    if (!sides) return ''
    const pause = sideRestFor(e.target, { timed, restAfter: groupRest, switchSec: SWITCH_SIDES_SEC }) || 0
    return pause > 0 ? t('Each side · {0} to switch sides', fmtClock(pause)) : t('Each side')
  }
  if (restBySet(e.target)) return sides ? t('Each side · rest as planned for each set') : t('Rest as planned for each set')
  const rest = restSecFor(entries, [idx], defaultRestSec)
  if (sides) {
    const pause = sideRestFor(e.target, { timed, restAfter: rest, switchSec: SWITCH_SIDES_SEC }) || 0
    if (pause > 0) return rest > 0 ? t('Each side · {0} to switch sides, then rest {1}', fmtClock(pause), fmtClock(rest)) : t('Each side · {0} to switch sides', fmtClock(pause))
    return rest > 0 ? t('Each side · switch sides, then rest {0}', fmtClock(rest)) : t('Each side')
  }
  if (workSets(e) < 2) return ''
  return rest > 0 ? t('Rest {0} between sets', fmtClock(rest)) : t('No rest timer between sets')
}

/**
 * A superset's or circuit's line: "Go straight to the next exercise · rest 1:30 after each round".
 * What ticking its sets times (the workout screen has no other rule for a group): no rest between
 * its exercises, then restSecFor after the round (the group's own rest, else the longest of its
 * exercises', else the profile's; a circuit never takes the profile's, supersetFlow.js
 * circuitRoundRest, so "3 rounds, no rest" reads "no rest between rounds", as the player runs it).
 * A circuit's gap between stations is the clock's only (components/CircuitPlayer.jsx); its break
 * after the last round (`after`) is timed by the ticks too (supersetFlow.js circuitRestAfter), but it
 * is a break before the next block, not between rounds, so neither is said here. A circuit named
 * "every 2 min × 6" (lib/circuit.js circuitEvery) says its interval: a round every 2:00, the rest
 * is what is left of it. An EMOM rests what is left of each interval; AMRAP and timed intervals say
 * their clock in the heading, intervals add their round rest when the group has one. '' when there
 * is nothing more.
 */
export function groupTiming(entries, unit, defaultRestSec) {
  if (!unit?.length) return ''
  const circ = circuitOf(entries, unit, { onTarget: true })
  if (circ?.mode === 'emom') return t('Rest for what’s left of each interval')
  if (circ?.mode === 'amrap' || circ?.program === 'runwalk') return ''
  if (circ?.mode === 'intervals') {
    const roundRest = supersetMeta(entries, unit, { onTarget: true }).rest
    return roundRest > 0 ? t('Rest {0} after each round', fmtClock(roundRest)) : ''
  }
  if (unit.length < 2 && !circ) return ''
  const every = circuitEvery(supersetMeta(entries, unit, { onTarget: true }).name, circ)
  if (every) return t('A round every {0} · rest for what’s left', fmtClock(every))
  const rest = restSecFor(entries, unit, defaultRestSec)
  // A circuit of one exercise: just its rounds.
  if (unit.length < 2) return rest > 0 ? t('Rest {0} after each round', fmtClock(rest)) : t('No rest between rounds')
  return rest > 0 ? t('Go straight to the next exercise · rest {0} after each round', fmtClock(rest)) : t('Go straight to the next exercise · no rest between rounds')
}

/**
 * The session in a line: "6 exercises · rest 1:30 between sets · about 45 min". The rest is said
 * only when every straight-set exercise rests the same; `minutes` is the caller's estimate (or
 * null to leave it out).
 */
export function sessionSummary(entries, units, defaultRestSec, minutes = null) {
  const list = Array.isArray(entries) ? entries : []
  const rests = new Set()
  for (const u of units || []) {
    if (isGroup(list, u)) continue
    const e = list[u[0]]
    if (!e || modeOf(cfgOf(e)) === 'cardio' || restBySet(e.target)) continue
    rests.add(restSecFor(list, u, defaultRestSec))
  }
  const one = rests.size === 1 ? [...rests][0] : 0
  return [
    exCount(list.length),
    one > 0 ? t('rest {0} between sets', fmtClock(one)) : '',
    minutes > 0 ? t('about {0} min', minutes) : '',
  ].filter(Boolean).join(' · ')
}
