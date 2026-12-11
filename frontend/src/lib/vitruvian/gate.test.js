// Machine control must be unreachable while the flag is off, and from anywhere but the trainer
// screen and the machine panel in a workout, both through one hook. The rules, explicitly:
//
// 1. Files outside lib/vitruvian that may import it, and the ONE file each may import:
//      views/VitruvianTest.jsx                 -> readonly.ts       (read-only test screen; exports no frame builder)
//      views/VitruvianTrainer.jsx              -> control.ts        (the trainer screen)
//      components/VitruvianMachine.jsx         -> control.ts        (the machine hook both use: the only way to a session)
//      components/VitruvianWorkoutPanel.jsx    -> control.ts        (the machine panel inside a workout)
//      lib/plan-share.js                       -> settings-shape.ts (pure data: the shared settings on a routine slot)
//    Every screen checks vitruvianEnabled() and a fresh /api/me answer first (screen tests): the
//    test screen wants admin; the trainer and the panel want admin OR "May use the Vitruvian"
//    (user.vitruvian === true, set only by an admin, POST /api/admin/user/vitruvian).
// 2. Which source files may name the frame builders that LOAD the machine (programFrame,
//    echoFrame) or the init preset: FRAME_FILES below, nothing else (tests aside).
// 3. Nothing outside lib/vitruvian but components/VitruvianMachine.jsx (the hook) can start a set: no
//    other file names startSet, changeWeight, createTrainerSession, createVitruvianSession or
//    VitruvianSession. views/Workout.jsx loads the panel lazily, only in a VITE_VITRUVIAN=1 build.
// 4. The doors (readonly.ts, control.ts) export no frame builder, no session class and no raw
//    transport factory; settings-shape.ts imports nothing at all.
// 5. App.jsx loads each screen lazily and only in a VITE_VITRUVIAN=1 build with Web Bluetooth: the
//    read-only test screen for an admin only, the trainer for an admin or a person with the flag;
//    Settings.jsx shows the trainer entry the same way without importing the folder.
// 6. Who may do what is the pass's, from a FRESH /api/me (never the cached store user), and fails
//    closed: the flag alone trains, nothing else; a flag later removed ends the pass; a non-admin
//    pass has no coach tools (no tv/members, no member logging), no cap setting (15 kg per cable at
//    most) and the 5 kg first set per person on each machine. Partner sessions need a pass too.
//    These are tested below and in control-session.test.js ("who may do what"); the screen side
//    (a member renders, a stale cached flag renders nothing, no coach or cap controls for a
//    non-admin) in views/VitruvianTrainer.test.jsx.
// 7. The partner-join screen, the rotation helper and the together components import nothing from
//    the folder: joining a session or planning a rotation can never reach a machine.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const HERE = fileURLToPath(new URL('.', import.meta.url))
/** Files outside lib/vitruvian allowed to import it, and the one module each may import. */
const ALLOWED = {
  'views/VitruvianTest.jsx': '../lib/vitruvian/readonly.ts',
  'views/VitruvianTrainer.jsx': '../lib/vitruvian/control.ts',
  'components/VitruvianMachine.jsx': '../lib/vitruvian/control.ts',
  'components/VitruvianWorkoutPanel.jsx': '../lib/vitruvian/control.ts',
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
/** The build flag on and a Web Bluetooth object present: what is left is the /api/me answer. */
const buildWithBluetooth = () => {
  vi.stubEnv('VITE_VITRUVIAN', '1')
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => { throw new Error('no') } }, configurable: true, writable: true })
}
afterEach(() => {
  vi.unstubAllEnvs()
  Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true, writable: true })
})

describe('Vitruvian gate', () => {
  it('nothing outside lib/vitruvian imports it but the allowed files', () => {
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

  it('nothing outside lib/vitruvian but the machine hook can start a set', () => {
    const starters = FILES.filter(p => !p.startsWith(HERE) && !isTest(p))
      .filter(p => SET_STARTERS.test(readFileSync(p, 'utf8')))
      .map(rel)
    expect(starters).toEqual(['components/VitruvianMachine.jsx'])
  })

  it('the workout loads the machine panel lazily, only in a VITE_VITRUVIAN=1 build, and nothing else of it', () => {
    const src = readFileSync(join(SRC, 'views/Workout.jsx'), 'utf8')
    const lines = src.split('\n').filter(l => /\bimport\b/.test(l) && /Vitruvian(WorkoutPanel|Machine)\.jsx|vitruvian\//i.test(l))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^const VitruvianWorkoutPanel = import\.meta\.env\.VITE_VITRUVIAN === '1' \? lazy\(\(\) => import\('\.\.\/components\/VitruvianWorkoutPanel\.jsx'\)\) : null$/)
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

  it('App.jsx loads both screens lazily, only in a VITE_VITRUVIAN=1 build with Web Bluetooth: the test screen for admins, the trainer for admins or the flag', () => {
    const src = readFileSync(join(SRC, 'App.jsx'), 'utf8')
    for (const [name, path] of [['VitruvianTest', '/vitruvian-test'], ['VitruvianTrainer', '/vitruvian']]) {
      const lines = src.split('\n').filter(l => l.includes(`views/${name}.jsx`))
      expect(lines, name).toHaveLength(1)
      expect(lines[0]).toMatch(new RegExp(`import\\.meta\\.env\\.VITE_VITRUVIAN === '1' \\? lazy\\(\\(\\) => import\\('\\./views/${name}\\.jsx'\\)\\) : null`))
    }
    // the read-only test screen: admins only
    expect(src).toMatch(/\{VitruvianTest && user\?\.admin && webBluetooth\(\) && <Route path="\/vitruvian-test"/)
    // the trainer: an admin, or the "May use the Vitruvian" flag
    expect(src).toMatch(/\{VitruvianTrainer && \(user\?\.admin \|\| user\?\.vitruvian\) && webBluetooth\(\) && <Route path="\/vitruvian"/)
  })

  it('the Settings entry shows only for the build flag, an admin or the Vitruvian flag, and Web Bluetooth, and just navigates', () => {
    const src = readFileSync(join(SRC, 'views/Settings.jsx'), 'utf8')
    const lines = src.split('\n').filter(l => l.includes("nav('/vitruvian')"))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) expect(l).toMatch(/import\.meta\.env\.VITE_VITRUVIAN === '1' && \(user\.admin \|\| user\.vitruvian\) && webBluetooth\(\) &&/)
  })

  it('the partner-join screen, the rotation helper and the together components import nothing from the folder', () => {
    for (const f of ['views/PartnerJoin.jsx', 'lib/machine-rotation.ts', 'components/VitruvianTogether.jsx', 'lib/together.ts', 'components/TogetherSession.jsx', 'views/TogetherJoin.jsx']) {
      const src = readFileSync(join(SRC, f), 'utf8')
      expect(specsOf(src).filter(s => /vitruvian\//i.test(s)), f).toEqual([])
      expect(src, f).not.toMatch(SET_STARTERS)
    }
  })

  it('the read-only test screen stays admin-only: the flag alone does not open it', async () => {
    buildWithBluetooth()
    const { readOnlyGate } = await import('./readonly.ts')
    expect(await readOnlyGate(async () => ({ user: { id: 'u1', vitruvian: true } }))).toBe(null)
    expect(await readOnlyGate(async () => ({ user: { id: 'u1', admin: true } }))).not.toBe(null)
  })

  it('the trainer gate: the flag trains, nothing else does, and only true counts', async () => {
    buildWithBluetooth()
    const { controlGate, passIsAdmin, coachTools, saveCap } = await import('./control.ts')
    const member = await controlGate(async () => ({ user: { id: 'u1', vitruvian: true } }))
    expect(member).not.toBe(null)
    expect(passIsAdmin(member)).toBe(false)
    for (const me of [{ user: { id: 'u1' } }, { user: { id: 'u1', vitruvian: 'true' } }, { user: { id: 'u1', vitruvian: 1 } }, { user: null }, null]) {
      expect(await controlGate(async () => me), JSON.stringify(me)).toBe(null)
    }
    expect(await controlGate(async () => { throw new Error('offline') })).toBe(null)
    // a non-admin pass: no coach mode, no cap setting
    expect(coachTools(member, async () => ({}))).toBe(null)
    expect(() => saveCap(member, 40, null)).toThrow(/admins/)
  })
})
