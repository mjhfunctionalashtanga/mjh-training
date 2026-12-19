// Machine control must be unreachable while the flag is off, and from anywhere but the trainer
// screen and the machine panel in a workout, both through one hook. The rules, explicitly:
//
// 1. Files outside lib/vitruvian that may import it, and the ONE file each may import:
//      views/VitruvianTest.jsx                 -> readonly.ts       (read-only test screen; exports no frame builder)
//      views/VitruvianTrainer.jsx              -> control.ts        (the trainer screen)
//      components/VitruvianMachine.jsx         -> control.ts        (the machine hook both use: the only way to a session)
//      components/VitruvianWorkoutPanel.jsx    -> control.ts        (the machine panel inside a workout)
//      lib/plan-share.js                       -> settings-shape.ts (pure data: the shared settings on a routine slot)
//    Every screen checks vitruvianEnabled() first (screen tests): the read-only test screen also
//    wants a fresh /api/me saying admin; the trainer and the panel are open to everyone with the flag
//    and Bluetooth (owner, 2026-12-12), after the one-time safety notes.
// 2. Which source files may name the frame builders that LOAD the machine (programFrame,
//    echoFrame) or the init preset: FRAME_FILES below, nothing else (tests aside).
// 3. Nothing outside lib/vitruvian but components/VitruvianMachine.jsx (the hook) can start a set: no
//    other file names startSet, changeWeight, createTrainerSession, createVitruvianSession or
//    VitruvianSession. views/Workout.jsx loads the panel lazily, only in a VITE_VITRUVIAN=1 build.
// 4. The doors (readonly.ts, control.ts) export no frame builder, no session class and no raw
//    transport factory; settings-shape.ts imports nothing at all.
// 5. App.jsx loads each screen lazily and only in a VITE_VITRUVIAN=1 build with Web Bluetooth: the
//    read-only test screen for an admin only, the trainer for everyone, signed in or not;
//    Settings.jsx and Home.jsx show the trainer entry the same way without importing the folder.
// 6. Training is everyone's; ACTING FOR OTHERS is the pass's, from a FRESH /api/me (never the cached
//    store user), and fails closed: coach mode (tv/members, member logging) for an admin only,
//    logging for people let in to a live session for any signed-in account (owner, 2026-12-12: no
//    more "May use the Vitruvian"; the server checks the session, the host and the person); with no
//    account or no answer, none of it. An old `vitruvian` field counts for nothing. The server's answer later
//    moves that role and never ends a set. Tested below and in control-session.test.js ("who may do
//    what"); the screen side in views/VitruvianTrainer.test.jsx.
// 7. The join screen (also the old partner links), the rotation helper and the together components import nothing from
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
    expect(() => createTrainerSession(null, {})).toThrow(/gate/)
    expect(() => createTrainerSession({ control: true }, {})).toThrow(/gate/)
    expect(() => openControlLink({ admin: true }, {})).toThrow(/gate/)
  })

  it('App.jsx loads both screens lazily, only in a VITE_VITRUVIAN=1 build with Web Bluetooth: the test screen for admins, the trainer for everyone', () => {
    const src = readFileSync(join(SRC, 'App.jsx'), 'utf8')
    for (const [name, path] of [['VitruvianTest', '/vitruvian-test'], ['VitruvianTrainer', '/vitruvian']]) {
      const lines = src.split('\n').filter(l => l.includes(`views/${name}.jsx`))
      expect(lines, name).toHaveLength(1)
      expect(lines[0]).toMatch(new RegExp(`import\\.meta\\.env\\.VITE_VITRUVIAN === '1' \\? lazy\\(\\(\\) => import\\('\\./views/${name}\\.jsx'\\)\\) : null`))
    }
    // the read-only test screen: admins only
    expect(src).toMatch(/\{VitruvianTest && user\?\.admin && webBluetooth\(\) && <Route path="\/vitruvian-test"/)
    // the trainer: everyone, signed in or not (owner, 2026-12-12)
    expect(src).toMatch(/\{VitruvianTrainer && webBluetooth\(\) && <Route path="\/vitruvian"/)
    // the kept link is let go on signing out or another account, never because a flag changed
    expect(src).not.toMatch(/vitMay/)
  })

  it('the Settings and Home entries show for the build flag and Bluetooth, for everyone, and just navigate', () => {
    const src = readFileSync(join(SRC, 'views/Settings.jsx'), 'utf8')
    const lines = src.split('\n').filter(l => l.includes("nav('/vitruvian')"))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) expect(l).toMatch(/import\.meta\.env\.VITE_VITRUVIAN === '1' && webBluetooth\(\) &&/)
    const home = readFileSync(join(SRC, 'views/Home.jsx'), 'utf8')
    expect(home).toMatch(/const vitruvianHere = \(\) => import\.meta\.env\.VITE_VITRUVIAN === '1' &&/)
    expect(home).toMatch(/\{vitruvianHere\(\) && \(/)
    expect(specsOf(home).filter(x => /vitruvian\//i.test(x))).toEqual([])
  })

  it('the join screen, the rotation helper and the together components import nothing from the folder', () => {
    for (const f of ['lib/machine-rotation.ts', 'components/VitruvianTogether.jsx', 'lib/together.ts', 'lib/together-clock.ts', 'components/TogetherSession.jsx', 'components/TogetherHeart.jsx', 'views/TogetherJoin.jsx']) {
      const src = readFileSync(join(SRC, f), 'utf8')
      expect(specsOf(src).filter(s => /vitruvian\//i.test(s)), f).toEqual([])
      expect(src, f).not.toMatch(SET_STARTERS)
    }
  })

  it('the read-only test screen stays admin-only: a signed-in user (even with an old vitruvian field) does not open it', async () => {
    buildWithBluetooth()
    const { readOnlyGate } = await import('./readonly.ts')
    expect(await readOnlyGate(async () => ({ user: { id: 'u1', vitruvian: true } }))).toBe(null)
    expect(await readOnlyGate(async () => ({ user: { id: 'u1', admin: true } }))).not.toBe(null)
  })

  it('the trainer gate: everyone trains (no account, no answer); live-session logging for anyone signed in, coach mode for admin only', async () => {
    buildWithBluetooth()
    const { controlGate, passIsAdmin, passRole, coachTools, partnerTools } = await import('./control.ts')
    // any signed-in user, an old `vitruvian` field or not, and `admin` only when exactly true
    for (const me of [{ user: { id: 'u1' } }, { user: { id: 'u1', vitruvian: true } }, { user: { id: 'u1', vitruvian: false } }, { user: { id: 'u1', admin: 'true' } }]) {
      const pass = await controlGate(async () => me)
      expect(passRole(pass), JSON.stringify(me)).toBe('account')
      expect(passIsAdmin(pass)).toBe(false)
      expect(coachTools(pass, async () => ({}))).toBe(null)
      expect(partnerTools(pass, async () => ({}))).not.toBe(null)
    }
    for (const me of [{ user: {} }, { user: { id: '' } }, { vitruvian: true }, { user: null }, null]) {
      const pass = await controlGate(async () => me)
      expect(pass, JSON.stringify(me)).not.toBe(null)
      expect(passRole(pass), JSON.stringify(me)).toBe('open')
      expect(coachTools(pass, async () => ({}))).toBe(null)
      expect(partnerTools(pass, async () => ({}))).toBe(null)
    }
    expect(passRole(await controlGate(async () => { throw new Error('offline') }))).toBe('open')
    // an unpaired phone: the server is never asked
    expect(passRole(await controlGate(null))).toBe('open')
    // the flag off: nothing, for anyone
    vi.stubEnv('VITE_VITRUVIAN', '0')
    expect(await controlGate(async () => ({ user: { id: 'u1', admin: true } }))).toBe(null)
    expect(await controlGate(null)).toBe(null)
  })
})
