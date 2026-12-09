// Machine control must be unreachable while the flag is off. One file outside lib/vitruvian may
// import it: the hidden read-only test screen (views/VitruvianTest.jsx), and only through the
// read-only door, readonly.ts, which exports no frame builder and no session. The screen checks
// vitruvianEnabled() and an admin /api/me answer first (screen.test.jsx: it renders nothing
// otherwise). App.jsx loads the screen lazily and only in a flagged build.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const HERE = fileURLToPath(new URL('.', import.meta.url))
/** Files outside lib/vitruvian allowed to import it (each must gate on vitruvianEnabled()). */
const ALLOWED = ['views/VitruvianTest.jsx', 'lib/plan-share.js'] // plan-share: settings-shape.ts only (pure data)

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(m?js|jsx|ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

describe('Vitruvian gate', () => {
  it('nothing outside lib/vitruvian imports it', () => {
    const offenders = walk(SRC)
      .filter(p => !p.startsWith(HERE))
      .filter(p => /vitruvian\//i.test(readFileSync(p, 'utf8')))
      .map(p => relative(SRC, p).split(sep).join('/'))
      .filter(p => !ALLOWED.includes(p))
    expect(offenders).toEqual([])
  })

  it('the flag is off in this test run unless stubbed', async () => {
    const { vitruvianEnabled } = await import('./flag.ts')
    expect(vitruvianEnabled()).toBe(false)
  })

  it('the screen imports only readonly.ts from the folder', () => {
    const src = readFileSync(join(SRC, 'views/VitruvianTest.jsx'), 'utf8')
    const specs = [...src.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2])
    expect(specs.filter(s => /vitruvian\//i.test(s))).toEqual(['../lib/vitruvian/readonly.ts'])
  })

  it('readonly.ts exports no frame builder and no session, and does not import them', async () => {
    const m = await import('./readonly.ts')
    const banned = ['programFrame', 'echoFrame', 'initPresetFrame', 'officialStopFrame', 'testerStartFrame', 'testerStopFrame',
      'VitruvianSession', 'createVitruvianSession', 'webBluetoothTransport', 'WebBluetoothReadOnlyTransport', 'FakeTransport']
    for (const name of banned) expect(m, name).not.toHaveProperty(name)
    const src = readFileSync(join(HERE, 'readonly.ts'), 'utf8')
    expect(src).not.toMatch(/from '\.\/(session|safety)\.ts'/)
    expect(src).not.toMatch(/\b(programFrame|echoFrame|initPresetFrame)\b/)
  })

  it('App.jsx loads the screen lazily and only in a VITE_VITRUVIAN=1 build', () => {
    const src = readFileSync(join(SRC, 'App.jsx'), 'utf8')
    const lines = src.split('\n').filter(l => /VitruvianTest\.jsx/.test(l))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/import\.meta\.env\.VITE_VITRUVIAN === '1' \? lazy\(\(\) => import\('\.\/views\/VitruvianTest\.jsx'\)\) : null/)
    expect(src).toMatch(/\{VitruvianTest && user\?\.admin && webBluetooth\(\) && <Route path="\/vitruvian-test"/)
  })
})
