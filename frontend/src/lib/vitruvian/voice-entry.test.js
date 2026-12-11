// Voice entry: a transcript as { kgPerCable?, exerciseId? } (voice-entry.ts), the exercise found in
// the cable picker's own list with the app's search, and the weight made to fit the set's cap.
import { describe, it, expect } from 'vitest'
import { parseVoiceEntry, parseVoiceCommand, voiceCommandsOf, stopWordsIn, voiceRecognitionLang, voiceWords, voiceLangFor, VOICE_LANGS } from './voice-entry.ts'
import { clampKgPerCable } from './safety.ts'
import { cableExercises, cableExerciseFinder } from '../cable-exercises.ts'
import { allExercises, searchExercises } from '../exercises.js'

const find = cableExerciseFinder(cableExercises(allExercises({ customEx: [] })), searchExercises)
const parse = text => parseVoiceEntry(text, { lang: 'en', findExercise: find })
const kg = text => parse(text).kgPerCable

describe('the weight', () => {
  it.each([
    ['twenty kilos', 20],
    ['fifteen', 15],
    ['15 kg per cable', 15],
    ['15kg', 15],
    ['Twelve and a half kilos.', 12.5],
    ['twelve point five', 12.5],
    ['12.5 kg', 12.5],
    ['12,5 kg', 12.5],
    ['twenty five kilograms each side', 25],
    ['a hundred kilos', 100],
    ['seven and a half', 7.5],
    ['40 kg total', 20],
    ['forty kilos in total', 20],
    ['10 k g', 10],
  ])('%s → %s kg per cable', (text, want) => {
    expect(kg(text)).toBe(want)
  })

  it('pounds are converted to kg', () => {
    expect(kg('20 pounds')).toBeCloseTo(9.07, 2)
    expect(kg('twenty lbs')).toBeCloseTo(9.07, 2)
    expect(parse('20 lb').said).toEqual({ value: 20, unit: 'lb', total: false })
  })

  it('a number inside an exercise name is not a weight', () => {
    const r = parse('one arm row')
    expect(r.kgPerCable).toBeUndefined()
    expect(r.exerciseId).toBeTruthy()
  })

  it('nothing to set from words that are neither', () => {
    expect(parse('')).toEqual({})
    expect(parse('um okay')).toEqual({})
    expect(kg('zero kilos')).toBeUndefined()
  })
})

describe('the exercise: the cable picker list, searched like the picker', () => {
  it('belt squat is the squat belt move (2950)', () => {
    expect(parse('belt squat')).toEqual({ exerciseId: '2950' })
  })

  it('seated row, twelve kilos: the cable seated row (0861) at 12', () => {
    expect(parse('seated row, twelve kilos')).toMatchObject({ exerciseId: '0861', kgPerCable: 12 })
    expect(parse('Seated row 12')).toMatchObject({ exerciseId: '0861', kgPerCable: 12 })
  })

  it('only what the picker offers: a pulldown or a barbell lift is never picked', () => {
    const offered = new Set(cableExercises(allExercises({ customEx: [] })).map(x => String(x.ex.id)))
    for (const text of ['lat pulldown', 'barbell bench press', 'cable curl', 'squat']) {
      const id = parse(text).exerciseId
      if (id) expect(offered.has(id)).toBe(true)
    }
    expect(parse('cable curl').exerciseId).toBe('0868')
  })

  it('"start set" and "stop" are never read as an exercise or a weight', () => {
    expect(parse('start set')).toEqual({})
    expect(parse('stop')).toEqual({})
    expect(parse('Stop!')).toEqual({})
  })
})

describe('the weight through the cap (safety.ts clampKgPerCable)', () => {
  it('within the cap: snapped to 0.5 kg', () => {
    expect(clampKgPerCable(12, 15)).toEqual({ kg: 12, clamped: false })
    expect(clampKgPerCable(9.07, 15)).toEqual({ kg: 9, clamped: false })
    expect(clampKgPerCable(12.3, 15)).toEqual({ kg: 12.5, clamped: false })
  })

  it('over the cap: held to it, and said', () => {
    expect(clampKgPerCable(20, 5)).toEqual({ kg: 5, clamped: true })
    expect(clampKgPerCable(500, 100)).toEqual({ kg: 100, clamped: true })
    expect(clampKgPerCable(30, 1000)).toEqual({ kg: 30, clamped: false })
    expect(clampKgPerCable(200, 1000)).toEqual({ kg: 100, clamped: true })
  })

  it('nothing for what is not a positive number', () => {
    for (const v of [0, -5, NaN, Infinity, '10']) expect(clampKgPerCable(v, 15)).toBeNull()
  })
})

describe('languages', () => {
  it('English is the table; an app language without one reads as English', () => {
    expect(Object.keys(VOICE_LANGS)).toContain('en')
    expect(voiceLangFor('de-DE')).toBe(VOICE_LANGS.en)
    expect(voiceLangFor('en-GB')).toBe(VOICE_LANGS.en)
  })

  it('words: lower case, units split from digits, punctuation gone', () => {
    expect(voiceWords('Seated row, 12kg!')).toEqual(['seated', 'row', '12', 'kg'])
    expect(voiceWords('12,5 KG.')).toEqual(['12.5', 'kg'])
  })
})

describe('voice commands (parseVoiceCommand)', () => {
  it.each([
    ['start set', 'start'],
    ['Start set.', 'start'],
    ['START THE SET', 'start'],
    ['start the set!', 'start'],
    ['start', null],
    ['go', null],
    ["let's go", null],
    ['start set five', null],
    ['please start set', null],
    ['set start', null],
    ['stop', 'stop'],
    ['STOP!', 'stop'],
    ['okay stop it now', 'stop'],
    ['start set stop', 'stop'],
    ['stopwatch', null],
    ['', null],
  ])('%j → %s', (text, want) => {
    expect(parseVoiceCommand(text, 'en')).toBe(want)
  })

  it('the setting is on only when it is exactly true', () => {
    expect(voiceCommandsOf({})).toBe(false)
    expect(voiceCommandsOf(null)).toBe(false)
    expect(voiceCommandsOf({ vitVoiceCommands: 'true' })).toBe(false)
    expect(voiceCommandsOf({ vitVoiceCommands: 1 })).toBe(false)
    expect(voiceCommandsOf({ vitVoiceCommands: true })).toBe(true)
  })
})

describe('stop words and the recognition language', () => {
  it('counts every "stop", so a growing utterance only acts on a new one', () => {
    expect(stopWordsIn('stop')).toBe(1)
    expect(stopWordsIn('stop the music')).toBe(1)
    expect(stopWordsIn('Stop! stop.')).toBe(2)
    expect(stopWordsIn('stopwatch')).toBe(0)
  })
  it('listens in English unless the app language has its own word table', () => {
    expect(voiceRecognitionLang('en-GB')).toBe('en-GB')
    expect(voiceRecognitionLang('de')).toBe('en-US')
    expect(voiceRecognitionLang('it-IT')).toBe('en-US')
    expect(voiceRecognitionLang('')).toBe('en-US')
  })
})
