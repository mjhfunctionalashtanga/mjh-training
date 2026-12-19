// Made-up workouts for "Pick for me" (pick-for-me.test.js and scripts/pick-for-me-sample.mjs): the
// kinds the coach writes, with catalogue ids only. No real person's routine.

const vit = (mode, reps, kg = 10) => (mode === 'echo'
  ? { v: 1, mode, reps, echoLevel: 'hard', eccentricPct: 100 }
  : { v: 1, mode, reps, kgPerCable: kg })

/** A Vitruvian strength day: a warm-up, five machine lifts, a superset, a plank. */
export const STRENGTH_DAY = {
  id: 'rt-strength-a',
  name: 'Strength A · Studio · 45 min',
  ex: [
    { id: '4633', sets: 1, reps: 6, side: true, sg: 'w', sgName: 'Warm-up' },
    { id: '3094', sets: 1, mode: 'time', sec: 60, sg: 'w', sgName: 'Warm-up' },
    { id: '6544', sets: 4, reps: 10, restSec: 90, vitruvian: vit('oldSchool', 10, 20) },
    { id: '0151', sets: 3, reps: 8, restSec: 90, vitruvian: vit('tut', 8, 15) },
    { id: '0861', sets: 3, reps: 10, restSec: 90, vitruvian: vit('echo', 10) },
    { id: '6552', sets: 3, reps: 10, restSec: 90, vitruvian: vit('oldSchool', 10, 25) },
    { id: '0178', sets: 3, reps: 12, restSec: 30, sg: 's1', sgName: 'Arms', sgRest: 60, vitruvian: vit('pump', 12, 4) },
    { id: '0868', sets: 3, reps: 12, restSec: 30, sg: 's1', sgName: 'Arms', sgRest: 60, vitruvian: vit('oldSchool', 12, 8) },
    { id: '0463', sets: 3, mode: 'time', sec: 45, restSec: 45 },
  ],
}

const station = (id, more = {}) => ({ id, sets: 3, mode: 'time', sec: 40, ...more })
const circuit = (sg, name) => ({ sg, sgName: name, sgCircuit: { mode: 'circuit', rounds: 3, gap: 20, after: 60 } })

/** A 45-minute class: 3 circuits × 4 stations, a Vitruvian station in each. */
export const CLASS_DAY = {
  id: 'rt-class-003',
  name: 'Class 003 · Studio · 45 min',
  ex: [
    station('6544', { ...circuit('c1', 'Circuit 1'), mode: 'reps', reps: 10, vitruvian: vit('oldSchool', 10, 15) }),
    station('0549', circuit('c1', 'Circuit 1')),
    station('0662', circuit('c1', 'Circuit 1')),
    station('3094', circuit('c1', 'Circuit 1')),
    station('0861', { ...circuit('c2', 'Circuit 2'), mode: 'reps', reps: 10, vitruvian: vit('oldSchool', 10, 15) }),
    station('0381', { ...circuit('c2', 'Circuit 2'), side: true }),
    station('0630', circuit('c2', 'Circuit 2')),
    station('0463', circuit('c2', 'Circuit 2')),
    station('0219', { ...circuit('c3', 'Circuit 3'), mode: 'reps', reps: 10, vitruvian: vit('oldSchool', 10, 8) }),
    station('1459', circuit('c3', 'Circuit 3')),
    station('3893', circuit('c3', 'Circuit 3')),
    station('0276', circuit('c3', 'Circuit 3')),
  ],
}

/** A glute day: machine, barbell, dumbbells, a band. */
export const GLUTE_DAY = {
  id: 'rt-glutes-a',
  name: 'Sam · Glutes A · Gym',
  ex: [
    { id: '6607', sets: 2, reps: 20, restSec: 30, sg: 'w', sgName: 'Warm-up' },
    { id: '1060', sets: 4, reps: 8, weight: 80, restSec: 120 },
    { id: '2290', sets: 3, reps: 20, side: true, weight: 12, restSec: 90 },
    { id: '2744', sets: 3, reps: 12, restSec: 60, vitruvian: vit('tut', 12, 20) },
    { id: '4421', sets: 3, reps: 24, side: true, restSec: 30, sg: 's1', sgName: 'Finisher', sgRest: 45, vitruvian: vit('oldSchool', 12, 5) },
    { id: '11266', sets: 3, reps: 30, side: true, restSec: 30, sg: 's1', sgName: 'Finisher', sgRest: 45, vitruvian: vit('oldSchool', 15, 4) },
    { id: '1206', sets: 3, reps: 12, restSec: 60 },
  ],
}

/** An upper day, push and pull: barbell, machine, dumbbells, gym cables. */
export const UPPER_DAY = {
  id: 'rt-upper-b',
  name: 'Upper Push Pull B',
  ex: [
    { id: '0025', sets: 4, reps: 6, weight: 70, restSec: 150 },
    { id: '4957', sets: 4, reps: 10, restSec: 90, vitruvian: vit('oldSchool', 10, 20) },
    { id: '0314', sets: 3, reps: 10, weight: 22, restSec: 90 },
    { id: '0189', sets: 3, reps: 20, side: true, restSec: 60, vitruvian: vit('eccentricOnly', 10, 15) },
    { id: '0227', sets: 3, reps: 12, restSec: 30, sg: 's1', sgName: 'Chest and back', sgRest: 60 },
    { id: '7591', sets: 3, reps: 15, restSec: 30, sg: 's1', sgName: 'Chest and back', sgRest: 60 },
    { id: '0430', sets: 3, reps: 12, weight: 14, restSec: 30, sg: 's2', sgName: 'Arms', sgRest: 60 },
    { id: '0313', sets: 3, reps: 12, weight: 12, restSec: 30, sg: 's2', sgName: 'Arms', sgRest: 60 },
    { id: '1202', sets: 3, reps: 20, side: true, restSec: 45 },
  ],
}

export const SAMPLES = [STRENGTH_DAY, CLASS_DAY, GLUTE_DAY, UPPER_DAY]

/** The equipment picks the sample prints, each at every time. */
export const PICKS = [['vitruvian'], ['weights'], ['bodyweight'], ['rowing'], ['weights', 'rowing'], ['vitruvian', 'weights']]
