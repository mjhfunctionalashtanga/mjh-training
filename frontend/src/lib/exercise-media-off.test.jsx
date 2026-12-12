// @vitest-environment happy-dom
/* MJH Training ships without the Gym visual exercise media (owner decision 2026-12-12,
 * lib/exercise-media-off.js). In such a build (VITE_VITRUVIAN=1, or VITE_NO_EXERCISE_MEDIA=1) no
 * catalogue exercise names a still or an animation at runtime, nothing asks exercise-media/ for a
 * file, every picture slot shows the placeholder an exercise without media always had (the
 * dumbbell tile in a list, nothing above the sets), and a person's own photo or video on a
 * built-in exercise still shows. Fixtures use file NAMES only; no picture is ever read. */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exerciseMediaOff, withoutMedia, MEDIA_FIELDS } from './exercise-media-off.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: { gifSize: 'full' } }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, update: () => {} })
  const useStore = selector => selector(snap())
  useStore.getState = snap
  return { useStore }
})

describe('the flag', () => {
  it('is on for VITE_NO_EXERCISE_MEDIA=1 and for every MJH build (VITE_VITRUVIAN=1), off for upstream', () => {
    expect(exerciseMediaOff({})).toBe(false)
    expect(exerciseMediaOff(undefined)).toBe(false)
    expect(exerciseMediaOff({ VITE_NO_EXERCISE_MEDIA: '1' })).toBe(true)
    expect(exerciseMediaOff({ VITE_VITRUVIAN: '1' })).toBe(true)
    expect(exerciseMediaOff({ VITE_VITRUVIAN: '1', VITE_NO_EXERCISE_MEDIA: '0' })).toBe(false)
    expect(exerciseMediaOff({ VITE_VITRUVIAN: '' })).toBe(false)
  })

  it('withoutMedia drops every field that names a media file', () => {
    const ex = withoutMedia({ id: '0025', n: 'barbell bench press', img: '0025.webp', gif: '0025.mp4', fv: '9025', mv: '0026' })
    expect(ex).toEqual({ id: '0025', n: 'barbell bench press' })
    expect(MEDIA_FIELDS).toEqual(['img', 'gif', 'fv', 'mv'])
  })
})

describe('an MJH build at runtime (the placeholder path)', () => {
  let host, root, fetchSpy
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('VITE_VITRUVIAN', '1')
    mocks.S = { gifSize: 'full' }
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no fetch expected')))
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    fetchSpy.mockRestore()
    vi.unstubAllEnvs()
    vi.resetModules()
  })
  const exercisesMediaRequests = () => fetchSpy.mock.calls.filter(([u]) => String(u).includes('exercise-media'))
  const mediaTags = () => [...host.querySelectorAll('img, video, source')].filter(el => /exercise-media/.test(el.getAttribute('src') || ''))

  it('no catalogue exercise names a still, an animation or a drawing, and the URL helpers name nothing', async () => {
    const { NO_EXERCISE_MEDIA, CATALOGUE, EXIDX, EXDB, imgSrc, gifSrc } = await import('./exercises.js')
    expect(NO_EXERCISE_MEDIA).toBe(true)
    expect(CATALOGUE.length).toBeGreaterThan(5000)
    for (const list of [CATALOGUE, EXDB, Object.values(EXIDX)])
      expect(list.filter(ex => MEDIA_FIELDS.some(k => k in ex)).map(ex => ex.id)).toEqual([])
    // an older copy of a catalogue entry (a saved state, a shared plan) still names nothing
    const stale = { id: '0025', img: '0025.webp', gif: '0025.mp4', fv: '9025' }
    expect(imgSrc(stale, 'male')).toBe('')
    expect(gifSrc(stale, 'female')).toBe('')
  })

  it('a printed plan has text only', async () => {
    const { printPictureSource } = await import('./print-pictures.js')
    const { EXIDX } = await import('./exercises.js')
    expect(printPictureSource({}, '0025')).toBe(null)
    expect(printPictureSource({}, '0025', { ...EXIDX, '0025': { id: '0025', img: '0025.webp' } })).toBe(null)
  })

  it('the list tile and the workout slot show the placeholder and fetch nothing, a stale copy included', async () => {
    const { default: Media, Thumb } = await import('../components/Media.jsx')
    const { hasWorkoutMedia } = await import('../components/WorkoutThumb.jsx')
    const { EXIDX } = await import('./exercises.js')
    const stale = { id: '0025', n: 'barbell bench press', img: '0025.webp', gif: '0025.mp4' }
    for (const ex of [EXIDX['0025'], stale]) {
      act(() => root.render(<><Thumb ex={ex} /><Media ex={ex} minimizable /></>))
      expect(host.querySelector('.thumb.thumb-x')).toBeTruthy()
      expect(host.querySelector('.exmedia')).toBeNull()
      expect(mediaTags()).toEqual([])
      expect(hasWorkoutMedia(ex)).toBe(false)
    }
    await act(async () => { await Promise.resolve() })
    expect(exercisesMediaRequests()).toEqual([])
  })

  it('your own photo or video on a built-in exercise still shows, in the list and in the workout', async () => {
    const own = { kind: 'video', hash: 'a'.repeat(64), mime: 'video/mp4', size: 1000, width: 720, height: 1280, dur: 6 }
    // 'stock' asked for the built-in animation first; there is none, so yours shows anyway
    mocks.S = { gifSize: 'full', exMedia: { '0025': { m: own, show: 'stock' } } }
    const { default: Media, Thumb } = await import('../components/Media.jsx')
    const { EXIDX } = await import('./exercises.js')
    act(() => root.render(<><Thumb ex={EXIDX['0025']} /><Media ex={EXIDX['0025']} /></>))
    // yours, in the workout slot (CustomMedia inside .own-wrap) and as the video's tile in a list
    expect(host.querySelector('.own-wrap .exmedia')).toBeTruthy()
    expect(host.querySelector('.thumb-x [data-icon]').getAttribute('data-icon')).toBe('play')
    // and no switch to an animation that is not there
    expect(host.querySelector('.own-flip')).toBeNull()
    expect(mediaTags()).toEqual([])
  })

  it('the watch is sent no clip and no still', async () => {
    const { clipsFor } = await import('./watch-sync.js')
    expect(clipsFor({ active: { entries: [{ id: '0025' }, { id: '0001' }] } }, {})).toEqual([])
  })
})
