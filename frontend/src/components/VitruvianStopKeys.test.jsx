// @vitest-environment happy-dom
// The STOP bar's "Space or Esc" hint shows only where a hardware keyboard is likely: a browser with
// a fine pointer, never the phone apps (owner, build 7: the iPhone showed it). The keys themselves
// work everywhere (VitruvianTrainer.test.jsx "STOP").
import { afterEach, describe, expect, it, vi } from 'vitest'

const pointer = fine => { window.matchMedia = q => ({ matches: q === '(pointer: fine)' ? fine : false, media: q, addEventListener() {}, removeEventListener() {} }) }
const load = async mobile => {
  vi.resetModules()
  vi.stubEnv('VITE_MOBILE', mobile ? '1' : '')
  return import('./VitruvianMachine.jsx')
}
const realMatchMedia = window.matchMedia
afterEach(() => { vi.unstubAllEnvs(); window.matchMedia = realMatchMedia })

describe('the STOP key hint', () => {
  it('a browser with a fine pointer (mouse, trackpad): shown', async () => {
    pointer(true)
    const { keyboardLikely } = await load(false)
    expect(keyboardLikely()).toBe(true)
  })
  it('a touch screen (coarse pointer): hidden', async () => {
    pointer(false)
    const { keyboardLikely } = await load(false)
    expect(keyboardLikely()).toBe(false)
  })
  it('the phone apps (MOBILE): hidden, whatever the pointer says', async () => {
    pointer(true)
    const { keyboardLikely } = await load(true)
    expect(keyboardLikely()).toBe(false)
  })
  it('no matchMedia: hidden', async () => {
    window.matchMedia = undefined
    const { keyboardLikely } = await load(false)
    expect(keyboardLikely()).toBe(false)
  })
})
