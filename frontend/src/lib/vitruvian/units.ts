// The trainer's weights in the lifter's unit (owner, 2026-12-11: "The weights are in kg, can we
// get them in pounds. The lbs are set in the admin"). The machine works in kg per cable, and every
// cap, check and frame stays in kg; this converts at the edge only. An lb lifter steps the weight
// in whole pounds (1 lb, 5 lb during the calibration reps), and the kg sent is that many pounds
// exactly. Nothing here ever rounds a weight up past a cap: caps are shown floored, and a stepped
// weight is clamped to the cap in kg after the conversion. Pure; tested in units.test.js.

export type WeightUnit = 'kg' | 'lb'

/** The international pound. */
export const KG_PER_LB = 0.45359237

/** The profile's unit, read the way the rest of the app reads S.unit: lb, else kg. */
export const unitOf = (u: unknown): WeightUnit => (u === 'lb' ? 'lb' : 'kg')

/** The weight steppers' step, in the unit: 0.5 kg (KG_STEP) or 1 lb. */
export const STEP_IN: Readonly<Record<WeightUnit, number>> = Object.freeze({ kg: 0.5, lb: 1 })
/** A change during the calibration reps, in the unit: 2.5 kg (LIVE_STEP_KG) or 5 lb (2.27 kg, under it). */
export const LIVE_STEP_IN: Readonly<Record<WeightUnit, number>> = Object.freeze({ kg: 2.5, lb: 5 })
/** The lightest weight per cable, in the unit: 0.5 kg, or 2 lb (0.91 kg; 1 lb is under 0.5 kg). */
export const MIN_IN: Readonly<Record<WeightUnit, number>> = Object.freeze({ kg: 0.5, lb: 2 })

const EPS = 1e-6
/** A whole pound stored to 4 places in kg reads back a hair under it (33 lb: 32.99989): still that pound. */
const LB_EPS = 1e-3
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4

/** kg as a number in the unit, to the tenth. */
export function kgToUnit(kg: number, unit: WeightUnit): number {
  const v = unit === 'lb' ? kg / KG_PER_LB : kg
  return Math.round(v * 10) / 10
}

/** A number in the unit as kg (4 places: a whole pound comes back as the same pound). */
export function unitToKg(v: number, unit: WeightUnit): number {
  return unit === 'lb' ? r4(v * KG_PER_LB) : v
}

/** "12.5" / "25": kg shown in the unit, to the tenth, no trailing zero. */
export function fmtWeight(kg: number, unit: WeightUnit): string {
  return String(kgToUnit(kg, unit))
}

/**
 * The most a cap allows, in the unit, on the unit's grid: floored, never rounded up (a 15 kg cap is
 * 33 lb, which is 14.97 kg). For kg the cap itself.
 */
export function capInUnit(capKg: number, unit: WeightUnit): number {
  if (unit === 'kg') return capKg
  const n = Math.floor(capKg / KG_PER_LB / STEP_IN.lb + LB_EPS) * STEP_IN.lb
  // The epsilon only forgives the 4-place rounding of a cap set in pounds; never a pound over the cap.
  return unitToKg(n, 'lb') > capKg + EPS ? n - STEP_IN.lb : n
}

/** The grid value nearest to `kg` in the unit (whole pounds for lb), at least the minimum. */
function onGrid(kg: number, unit: WeightUnit): number {
  const step = STEP_IN[unit]
  const n = Math.round((unit === 'lb' ? kg / KG_PER_LB : kg) / step) * step
  return Math.max(MIN_IN[unit], n)
}

/**
 * A weight made one the lifter's steppers could have set: on the unit's grid, at least the minimum,
 * never over `capKg` (it floors to the cap's grid value when the nearest one is over). kg out.
 */
export function snapToUnit(kg: number, unit: WeightUnit, capKg: number): number {
  if (!Number.isFinite(kg)) return unitToKg(MIN_IN[unit], unit)
  const top = capInUnit(capKg, unit)
  const v = Math.min(onGrid(kg, unit), Math.max(MIN_IN[unit], top))
  return Math.min(unitToKg(v, unit), Math.max(capKg, unitToKg(MIN_IN[unit], unit)))
}

/**
 * A planned weight (a routine slot, a class, a member's plan, a starting weight) as an lb lifter's
 * steppers show it: the whole pound at or UNDER it, never more than the plan, never over `capKg`.
 * A plan in kg is on the 0.5 kg grid, finer steps than none: kg comes back as it was (within the cap).
 */
export function floorToUnit(kg: number, unit: WeightUnit, capKg: number): number {
  if (!Number.isFinite(kg)) return unitToKg(MIN_IN[unit], unit)
  if (unit === 'kg') return Math.min(kg, capKg)
  let under = Math.floor(kg / KG_PER_LB + LB_EPS)
  if (unitToKg(under, 'lb') > kg + EPS) under--   // never a pound over the plan
  const lb = Math.max(MIN_IN.lb, Math.min(under, capInUnit(capKg, 'lb')))
  return Math.min(unitToKg(lb, 'lb'), Math.max(capKg, unitToKg(MIN_IN.lb, 'lb')))
}

/**
 * The stepper's next weight: one step (`dir` +1 or -1) on the unit's grid from where it is, at
 * least the minimum, never over `capKg`. kg out.
 */
export function stepWeight(kg: number, dir: 1 | -1, unit: WeightUnit, capKg: number): number {
  const step = STEP_IN[unit]
  return snapToUnit(unitToKg(onGrid(kg, unit) + dir * step, unit), unit, capKg)
}

/** Whether one more step up would pass the cap (the + button is off then). */
export function atCap(kg: number, unit: WeightUnit, capKg: number): boolean {
  return unitToKg(onGrid(kg, unit) + STEP_IN[unit], unit) > capKg + EPS
}

/**
 * A change during the calibration reps: `dir` × LIVE_STEP_IN from the loaded weight, never more
 * than `maxStepKg` up (the session's rule), at least the minimum, never over `capKg`. kg out.
 */
export function liveStep(kg: number, dir: 1 | -1, unit: WeightUnit, capKg: number, maxStepKg: number): number {
  const shown = unit === 'lb' ? kg / KG_PER_LB : kg
  const next = Math.max(MIN_IN[unit], Math.round((shown + dir * LIVE_STEP_IN[unit]) / STEP_IN[unit]) * STEP_IN[unit])
  let out = Math.min(unitToKg(next, unit), capKg)
  if (dir > 0 && out - kg > maxStepKg + EPS) out = kg + maxStepKg
  return r4(out)
}

/** Whether a live step up is possible (within the cap). */
export function liveAtCap(kg: number, unit: WeightUnit, capKg: number): boolean {
  const shown = unit === 'lb' ? kg / KG_PER_LB : kg
  return unitToKg(Math.round((shown + LIVE_STEP_IN[unit]) / STEP_IN[unit]) * STEP_IN[unit], unit) > capKg + EPS
}
