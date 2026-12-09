// Machine control must be unreachable while the flag is off, and from anywhere but the admin
// trainer screen. The rules, explicitly:
//
// 1. Files outside lib/vitruvian that may import it, and the ONE file each may import:
//      views/VitruvianTest.jsx      -> readonly.ts       (read-only test screen; exports no frame builder)
//      views/VitruvianTrainer.jsx   -> control.ts        (admin trainer screen; the only way to a session)
//      lib/plan-share.js            -> settings-shape.ts (pure data: the shared settings on a routine slot)
//    Both screens check vitruvianEnabled() and a fresh admin /api/me answer first (screen tests).
// 2. Which source files may name the frame builders that LOAD the machine (programFrame,
//    echoFrame) or the init preset: FRAME_FILES below, nothing else (tests aside).
// 3. Nothing outside lib/vitruvian but views/VitruvianTrainer.jsx can start a set: no other file
//    names startSet, changeWeight, createTrainerSession, createVitruvianSession or VitruvianSession.
// 4. The doors (readonly.ts, control.ts) export no frame builder, no session class and no raw
//    transport factory; settings-shape.ts imports nothing at all.
// 5. App.jsx loads each screen lazily and only in a VITE_VITRUVIAN=1 build, for an admin with Web
//    Bluetooth; Settings.jsx shows the entry the same way without importing the folder.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const HERE = fileURLToPath(new URL('.', import.meta.url))
/** Files outside lib/vitruvian allowed to import it, and the one module each may import. */
const ALLOWED = {
  'views/VitruvianTest.jsx': '../lib/vitruvian/readonly.ts',
  'views/VitruvianTrainer.jsx': '../lib/vitruvian/control.ts',
  'lib/plan-share.js': './vitruvian/settings-shape.ts',
}
/** The only non-test files that may name the frame builders that load the cables. */
const FRAME_FILES = ['lib/vitruvian/protocol.ts', 'lib/vitruvian/safety.ts', 'lib/vitruvian/session.ts', 'lib/vitruvian/control-transport.ts']
const SET_STARTERS = /\b(startSet|changeWeight|createTrainerSession|createVitruvianSession|VitruvianSession)\b/

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p, out) }
    else if (/\.(m?js|jsx|ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}
const rel = p => relative(SRC, p).split(sep).join('/')
const isTest = p => /\.test\.(js|jsx|ts|tsx)$|test-helper\.js$/.test(p)
const specsOf = src => [...src.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2])
const FILES = walk(SRC)

describe('Vitruvian gate', () => {
  it('nothing outside lib/vitruvian imports it but the three allowed files', () => {
    const offenders = FILES
      .filter(p => !p.startsWith(HERE))
      .filter(p => !isTest(p)) // tests drive the fakes; they ship in no build
      .filter(p => specsOf(readFileSync(p, 'utf8')).some(s => /vitruvian\//i.test(s)))
      .map(rel)
      .filter(p => !(p in ALLOWED))
    expect(offenders).toEqual([])
  })

  it('each allowed file imports exactly its one module from the folder', () => {
    for (const [file, only] of Object.entries(ALLOWED)) {
      const specs = specsOf(readFileSync(join(SRC, file), 'utf8')).filter(s => /vitruvian\//i.test(s))
      expect(specs, file).toEqual([only])
    }
  })

  it('the flag is off in this test run unless stubbed', async () => {
    const { vitruvianEnabled } = await import('./flag.ts')
    expect(vitruvianEnabled()).toBe(false)
  })

  it('only the listed files name the frame builders that load the cables', () => {
    const naming = FILES.filter(p => !isTest(p))
      .filter(p => /\b(programFrame|echoFrame|initPresetFrame)\b/.test(readFileSync(p, 'utf8')))
      .map(rel).sort()
    expect(naming).toEqual([...FRAME_FILES].sort())
  })

  it('nothing outside lib/vitruvian but the trainer screen can start a set', () => {
    const starters = FILES.filter(p => !p.startsWith(HERE) && !isTest(p))
      .filter(p => SET_STARTERS.test(readFileSync(p, 'utf8')))
      .map(rel)
    expect(starters).toEqual(['views/VitruvianTrainer.jsx'])
  })

  it('the doors export no frame builder, no session class and no raw transport', async () => {
    const banned = ['programFrame', 'echoFrame', 'initPresetFrame', 'officialStopFrame', 'testerStartFrame', 'testerStopFrame',
      'VitruvianSession', 'createVitruvianSession', 'webBluetoothTransport', 'webBluetoothControlTransport',
      'WebBluetoothReadOnlyTransport', 'WebBluetoothControlTransport', 'FakeTransport', 'checkPlan']
    for (const door of ['./readonly.ts', './control.ts']) {
      const m = await import(door)
      for (const name of banned) expect(m, `${door} ${name}`).not.toHaveProperty(name)
    }
    const ro = readFileSync(join(HERE, 'readonly.ts'), 'utf8')
    expect(ro).not.toMatch(/from '\.\/(session|safety|control|control-transport)\.ts'/)
    expect(ro).not.toMatch(/\b(programFrame|echoFrame|initPresetFrame)\b/)
    const shape = readFileSync(join(HERE, 'settings-shape.ts'), 'utf8')
    expect(specsOf(shape)).toEqual([])
  })

  it('a session from the control door needs the pass its gate made', async () => {
    const { createTrainerSession, openControlLink } = await import('./control.ts')
    expect(() => createTrainerSession(null, {}, { capKg: 15, devices: {} })).toThrow(/admins/)
    expect(() => createTrainerSession({ control: true }, {}, { capKg: 15, devices: {} })).toThrow(/admins/)
    expect(() => openControlLink({ admin: true }, { capKg: 15 })).toThrow(/admins/)
  })

  it('App.jsx loads both screens lazily, only in a VITE_VITRUVIAN=1 build, for an admin with Web Bluetooth', () => {
    const src = readFileSync(join(SRC, 'App.jsx'), 'utf8')
    for (const [name, path] of [['VitruvianTest', '/vitruvian-test'], ['VitruvianTrainer', '/vitruvian']]) {
      const lines = src.split('\n').filter(l => l.includes(`views/${name}.jsx`))
      expect(lines, name).toHaveLength(1)
      expect(lines[0]).toMatch(new RegExp(`import\\.meta\\.env\\.VITE_VITRUVIAN === '1' \\? lazy\\(\\(\\) => import\\('\\./views/${name}\\.jsx'\\)\\) : null`))
      expect(src).toMatch(new RegExp(`\\{${name} && user\\?\\.admin && webBluetooth\\(\\) && <Route path="${path}"`))
    }
  })

  it('the Settings entry shows only for the flag, an admin and Web Bluetooth, and just navigates', () => {
    const src = readFileSync(join(SRC, 'views/Settings.jsx'), 'utf8')
    const lines = src.split('\n').filter(l => l.includes("nav('/vitruvian')"))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) expect(l).toMatch(/import\.meta\.env\.VITE_VITRUVIAN === '1' && user\.admin && webBluetooth\(\) &&/)
  })
})
