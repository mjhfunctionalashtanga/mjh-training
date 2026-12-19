// The intrain.cc/r page (website-intrain/r/index.html) decodes a routine link on its own, with a
// hand copy of decodePayload. This loads the page's own decoder and feeds it links routineLink()
// built, so the two cannot drift apart unnoticed.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { routineLink, routineLinkBundle, encodePayload, decodePayload, routinePayloadFromUrl } from './routine-link.js'

const page = readFileSync(fileURLToPath(new URL('../../../website-intrain/r/index.html', import.meta.url)), 'utf8')
const src = /\/\* decoder:start[\s\S]*?\*\/([\s\S]*?)\/\* decoder:end \*\//.exec(page)?.[1]
const decodeRoutinePayload = new Function(src + '\nreturn decodeRoutinePayload')()

const S = { unit: 'kg', week: {}, customEx: [], routines: [] }
const push = { id: 'r1', name: 'Push Day 💪 Ärger', ex: [
  { id: '0025', sets: 3, reps: 8, weight: 80, restSec: 120 },
  { id: '0463', sets: 3, reps: 12, sg: 'a', sgName: 'Arms' },
  { id: '0334', sets: 3, reps: 15, sg: 'a', sgName: 'Arms' },
  { id: '8221', sets: 2, mode: 'time', sec: 45 },
] }

describe('the intrain.cc/r page decodes what the app builds', () => {
  it('finds its decoder', () => { expect(typeof decodeRoutinePayload).toBe('function') })

  it('a compressed link, exactly as the app reads it', async () => {
    const link = await routineLink(S, push, { weights: true, from: 'Robin' })
    expect(link.url.startsWith('https://intrain.cc/r#1.d.')).toBe(true)
    const payload = new URL(link.url).hash.slice(1)
    expect(await decodeRoutinePayload(payload)).toEqual(await decodePayload(payload))
    expect((await decodeRoutinePayload(payload)).routines[0].name).toBe('Push Day 💪 Ärger')
  })

  it('the plain form too', async () => {
    const payload = await encodePayload(routineLinkBundle(S, push), { compress: false })
    expect(payload.startsWith('1.j.')).toBe(true)
    expect(await decodeRoutinePayload(payload)).toEqual(await decodePayload(payload))
  })

  it('refuses what the app refuses', async () => {
    await expect(decodeRoutinePayload('2.d.abc')).rejects.toBe('new')
    await expect(decodeRoutinePayload('1.x.abc')).rejects.toBe('new')
    await expect(decodeRoutinePayload('1.j.bm9wZQ')).rejects.toBe('bad')
    await expect(decodeRoutinePayload('hello')).rejects.toBe('bad')
    await expect(decodeRoutinePayload('1.d.AAAA')).rejects.toBe('bad')
    expect(routinePayloadFromUrl('https://intrain.cc/r#1.j.e30')).toBe('1.j.e30')
  })

  it('sends the payload only to the app and the web app, in the fragment', () => {
    expect(page).toContain("'mjhtraining://r#' + payload")
    expect(page).toContain("'https://training.mjh.yoga/#/r/' + payload")
    expect(page).toContain('href="https://intrain.cc/"')
    expect(page).not.toMatch(/<script[^>]+src=/)
    expect(page).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon/)
  })
})
