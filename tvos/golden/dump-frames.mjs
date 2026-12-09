// Golden frames for the Apple TV app (docs/dev/mjh-tvos.md, "Golden tests").
//
// Loads workoutmachineappfree's protocol.js and modes.js, unmodified, the way its index.html does
// (plain scripts sharing one global scope), builds every frame for a table of inputs, and writes
// them to tvos/MJHTVTests/Fixtures/frames.json. The Swift tests (ProtocolGoldenTests) must produce
// the same bytes for every row.
//
//   node tvos/golden/dump-frames.mjs <path to workoutmachineappfree> [out.json]
//
// No npm install: only node's own vm, fs and path.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const ref = process.argv[2]
if (!ref) { console.error('usage: node dump-frames.mjs <workoutmachineappfree dir> [out.json]'); process.exit(2) }
const out = process.argv[3] || new URL('../MJHTVTests/Fixtures/frames.json', import.meta.url).pathname

const ctx = vm.createContext({})
for (const f of ['modes.js', 'protocol.js']) vm.runInContext(fs.readFileSync(path.join(ref, f), 'utf8'), ctx, { filename: f })
// Top-level const/function live in the context's script scope, not on the sandbox object: read
// them through an expression evaluated there.
const R = vm.runInContext('({ buildInitCommand, buildInitPreset, buildProgramParams, buildEchoControl, buildColorScheme, PredefinedColorSchemes })', ctx)
const hex = u8 => Array.from(u8).map(b => b.toString(16).padStart(2, '0')).join('')

// Where each frame comes from in the reference (file:line), so a reader can check the port.
const SRC = {
  init: 'protocol.js:4-6 buildInitCommand (sent by device.js:252-257 sendInit, and as STOP by device.js:270-279)',
  preset: 'protocol.js:9-46 buildInitPreset (device.js:262-264, 50 ms after init)',
  program: 'protocol.js:49-119 buildProgramParams + modes.js:87-169 getModeProfile (app.js:1196-1302 startProgram, device.js:282-318)',
  echo: 'protocol.js:122-168 buildEchoControl + modes.js:52-84 getEchoParams (app.js:1339-1416 startEcho, device.js:327-340)',
  color: 'protocol.js:171-198 buildColorScheme + modes.js:172-236 PredefinedColorSchemes (device.js:349-367)',
}

const rows = []
rows.push({ kind: 'init', src: SRC.init, input: {}, hex: hex(R.buildInitCommand()) })
rows.push({ kind: 'preset', src: SRC.preset, input: {}, hex: hex(R.buildInitPreset()) })

// app.js:1196-1260: mode = baseMode, effectiveKg = perCableKg + 10, reps 0 for Just Lift.
const program = (mode, perCableKg, reps, isJustLift, progressionKg) => {
  const params = { mode, baseMode: mode, isJustLift, reps: isJustLift ? 0 : reps, perCableKg, effectiveKg: perCableKg + 10.0, progressionKg }
  rows.push({ kind: 'program', src: SRC.program, input: { mode, perCableKg, reps: params.reps, isJustLift, progressionKg }, hex: hex(R.buildProgramParams(params)) })
}
for (const mode of [0, 1, 2, 3, 4]) {
  for (const kg of [0, 0.5, 5, 7.5, 12.3, 15, 22.25, 100]) program(mode, kg, 10, false, 0)
  for (const reps of [1, 3, 8, 12, 30, 100]) program(mode, 5, reps, false, 0)
  for (const prog of [0.1, -0.1, 0.5, -2.5, 3, -3]) program(mode, 10, 8, false, prog)
  for (const kg of [5, 7.5, 14.5]) program(mode, kg, 0, true, 0)
  program(mode, 5, 0, true, 0.5)
}

// app.js:1339-1365: level 0..3, warmupReps 3, targetReps 0 for Just Lift.
const echo = (level, eccentricPct, targetReps, isJustLift) => {
  const params = { level, eccentricPct, warmupReps: 3, targetReps: isJustLift ? 0 : targetReps, isJustLift }
  rows.push({ kind: 'echo', src: SRC.echo, input: { level, eccentricPct, targetReps: params.targetReps, isJustLift }, hex: hex(R.buildEchoControl(params)) })
}
for (const level of [0, 1, 2, 3]) {
  for (const ecc of [0, 50, 75, 100, 125, 150]) echo(level, ecc, 2, false)
  for (const reps of [0, 1, 5, 8, 30]) echo(level, 100, reps, false)
  echo(level, 100, 0, true)
  echo(level, 75, 0, true)
}

for (const [key, s] of Object.entries(R.PredefinedColorSchemes)) {
  rows.push({ kind: 'color', src: SRC.color, input: { scheme: key, brightness: s.brightness }, hex: hex(R.buildColorScheme(s.brightness, s.colors)) })
}

fs.writeFileSync(out, JSON.stringify({ reference: 'workoutmachineappfree (protocol.js, modes.js), unmodified', count: rows.length, frames: rows }, null, 1) + '\n')
console.log(`${rows.length} frames -> ${out}`)
