// Machine control must be unreachable while the flag is off. Today that holds because nothing in
// the app imports lib/vitruvian at all. When a screen does, it must check vitruvianEnabled()
// (lib/vitruvian/flag.ts) first and be listed here, with a test that it renders nothing with the
// flag off.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const HERE = fileURLToPath(new URL('.', import.meta.url))
/** Files outside lib/vitruvian allowed to import it (each must gate on vitruvianEnabled()). */
const ALLOWED = []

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
})
