#!/usr/bin/env node
// Prints what "Pick for me" builds from a few made-up workouts (src/lib/pick-for-me-samples.test-helper.js)
// for each equipment pick and time, so a coach can read every swap. Writes nothing.
//
//   node scripts/pick-for-me-sample.mjs            every workout, every pick, at 45 min, plus the time table
//   node scripts/pick-for-me-sample.mjs --all      every pick at every time, in full
//   node scripts/pick-for-me-sample.mjs --md       the same as the default, as Markdown for docs/dev/pick-for-me.md
import { EXDB } from '../src/lib/exercises-data.js'
import { buildVariant, isGroupWorkout, MINUTE_CHOICES } from '../src/lib/pick-for-me.ts'
import { makeLibrary } from '../src/lib/movement-model.ts'
import { SAMPLES, PICKS, STRENGTH_DAY as STRENGTH, UPPER_DAY as UPPER, GLUTE_DAY as GLUTES, CLASS_DAY as CLASS } from '../src/lib/pick-for-me-samples.test-helper.js'

const all = process.argv.includes('--all')
const md = process.argv.includes('--md')
const lib = makeLibrary(EXDB)
const nm = id => lib.movement(String(id))?.name ?? String(id)
// Each pick, then body weight with a pull-up bar, then for a class the same Vitruvian pick for one
// person alone (a class keeps one machine station per circuit).
const runsOf = w => [
  ...PICKS.map(equipment => ({ equipment })),
  { equipment: ['bodyweight'], kit: ['pullupBar'] },
  ...(isGroupWorkout(w) ? [{ equipment: ['vitruvian'], group: false, note: 'one person alone' }] : []),
]
const labelOf = r => `${r.equipment.join(' + ')}${r.kit?.length ? ' + pull-up bar' : ''}${r.note ? ` (${r.note})` : ''}`
const out = []
const say = s => out.push(s)

const clockLine = s => {
  const c = s.sgCircuit
  if (!c || s !== s) return ''
  if (c.mode === 'amrap') return `  {AMRAP ${c.cap / 60} min}`
  if (c.mode === 'emom') return `  {EMOM ${c.count} min}`
  if (c.mode === 'intervals') return `  {${c.work}/${c.rest} s × ${c.rounds}${c.after ? `, ${c.after} s after` : ''}}`
  return ''
}
const slotLine = s => {
  const rx = s.mode === 'time' ? `${s.sets ?? 1} × ${s.sec} s` : s.mode === 'cardio' ? `${s.sets ?? 1} × ${s.min} min` : `${s.sets ?? 1} × ${s.vitruvian?.reps && !s.reps ? s.vitruvian.reps : s.reps ?? '?'}`
  const side = s.side ? ' (per side total)' : ''
  const where = s.sg ? `[${s.sgName || s.sg}${s.sgCircuit?.rounds && s.sgCircuit.mode === 'circuit' ? `, ${s.sgCircuit.rounds} rounds` : ''}${s.sgRest && !s.sgCircuit ? `, rest ${s.sgRest} s` : ''}] ` : ''
  const rig = lib.movement(String(s.id))?.rig
  const vit = s.vitruvian ? ` · Vitruvian ${s.vitruvian.mode}` : ''
  const set = rig ? ` · ${rig.rig}${rig.bench ? ', bench' : ''}` : ''
  const tempo = s.tempo ? ` · tempo ${s.tempo}` : ''
  return `${where}${nm(s.id)}: ${rx}${side}${vit}${set}${tempo}`
}

for (const w of SAMPLES) {
  say(md ? `\n### ${w.name}\n` : `\n=== ${w.name}`)
  say(md ? '```' : '')
  for (const s of w.ex) say(`  ${slotLine(s)}`)
  say(md ? '```' : '')
  if (isGroupWorkout(w)) say(md ? '\nA class: one Vitruvian station per circuit unless it says one person alone.' : '  (a class: one Vitruvian station per circuit)')
  for (const run of runsOf(w)) {
    const times = all ? MINUTE_CHOICES : [45]
    for (const minutes of times) {
      const v = buildVariant(w, { ...run, minutes, exercises: EXDB })
      const head = `${v.workout.name}${run.note ? ` (${run.note})` : ''}`
      say(md ? `\n**${head}** (${v.minutes.before} → ${v.minutes.after} min, ${v.minutes.fit})\n` : `\n--- ${head}  (${v.minutes.before} → ${v.minutes.after} min, ${v.minutes.fit})`)
      if (md) say('```')
      if (!v.swaps.length) say('  (nothing to swap)')
      for (const sw of v.swaps) say(`  ${sw.reason === 'none' ? '!! ' : ''}${sw.text}`)
      if (v.dropped.length) say(`  dropped to fit: ${v.dropped.map(nm).join(', ')}`)
      if (all) for (const s of v.workout.ex) say(`    ${slotLine(s)}`)
      if (md) say('```')
    }
  }
  // The time table: each pick at each time.
  say(md ? '\nTime fitting (estimated minutes for 20 / 30 / 45 / 60):\n' : '\n  time fitting:')
  if (md) say('| Pick | 20 | 30 | 45 | 60 |\n|---|---|---|---|---|')
  for (const run of runsOf(w)) {
    const cells = MINUTE_CHOICES.map(m => {
      const v = buildVariant(w, { ...run, minutes: m, exercises: EXDB })
      const rounds = [...new Set(v.workout.ex.filter(s => s.sgCircuit?.rounds && s.sgCircuit.mode === 'circuit').map(s => `${s.sgName}:${s.sgCircuit.rounds}`))]
      const sets = v.workout.ex.filter(s => !s.sgCircuit).map(s => s.sets ?? 1).join('/')
      return `${v.minutes.after}${v.minutes.fit === 'ok' ? '' : ' (' + v.minutes.fit + ')'} ${rounds.length ? 'rounds ' + rounds.map(r => r.split(':')[1]).join('/') : 'sets ' + sets}${v.dropped.length ? ` −${v.dropped.length}` : ''}`
    })
    say(md ? `| ${labelOf(run)} | ${cells.join(' | ')} |` : `  ${labelOf(run).padEnd(34)} ${cells.join('  |  ')}`)
  }
}
// How × With × Duration: the workout restructured, in full.
const COMBOS = [
  [STRENGTH, 'superset', 'presets', 45], [UPPER, 'superset', 'vitruvian', 30], [STRENGTH, 'amrap', 'none', 20],
  [GLUTES, 'emom', 'presets', 30], [GLUTES, 'amrap', 'vitruvian', 45], [CLASS, 'timed', 'none', 45], [UPPER, 'sets', 'none', 15],
]
say(md ? '\n## How × With × Duration\n' : '\n\n##### How × With × Duration')
for (const [w, how, wi, minutes] of COMBOS) {
  const v = buildVariant(w, { how, with: wi, minutes, exercises: EXDB })
  say(md ? `\n**${v.workout.name}** (from "${w.name}": how ${how}, with ${wi}; ${v.minutes.before} → ${v.minutes.after} min, ${v.minutes.fit})\n` : `\n--- ${v.workout.name}  (how ${how}, with ${wi}; ${v.minutes.before} → ${v.minutes.after} min, ${v.minutes.fit})`)
  if (md) say('```')
  for (const s of v.workout.ex) say(`  ${slotLine(s)}${clockLine(s)}`)
  if (v.dropped.length) say(`  dropped to fit: ${v.dropped.map(nm).join(', ')}`)
  if (md) say('```')
}
console.log(out.join('\n'))
