// Voice entry on the trainer's lift view (MJH Training fork, owner 2026-12-11): what was said, as a
// weight and/or an exercise. "twenty kilos", "fifteen", "15 kg per cable", "40 pounds", "belt squat",
// "seated row, twelve kilos". Pure: no recognition here (lib/speech-input.js hears it), no machine.
//
// It only ever FILLS IN the idle lift view. Nothing here starts, stops or changes a set; the weight
// it finds still goes through the screen's maximum (safety.ts clampKgPerCable) and the plan check, and
// the person still taps Start.
//
// Languages: each one is a table (VOICE_LANGS) of number words, unit words and the filler words to
// drop before the rest is searched as an exercise name. English only for now; a new language is a
// new table, the parsing is shared. A language without a table is read as English.

const LB_TO_KG = 0.45359237

export interface VoiceLang {
  /** Whole numbers said as one word: zero..nineteen, and the tens. */
  numbers: Readonly<Record<string, number>>
  /** Words that multiply what came before by 100 ("one hundred"). */
  hundred: readonly string[]
  /** "and" inside a number ("a hundred and five", "twelve and a half"). */
  and: readonly string[]
  /** "a" before "half" or "hundred". */
  a: readonly string[]
  half: readonly string[]
  /** "point" in "twelve point five". */
  point: readonly string[]
  kg: readonly string[]
  lb: readonly string[]
  /** Phrases after a weight that mean it is per cable (dropped) or for both together (halved). */
  perCable: readonly string[]
  total: readonly string[]
  /** Words dropped before the rest is searched as an exercise. */
  fillers: readonly string[]
  /** Voice commands (parseVoiceCommand): the whole utterance must be one of these to start. */
  startSet: readonly string[]
  /** Any of these words anywhere in an utterance is STOP. */
  stop: readonly string[]
}

const EN_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}

export const VOICE_LANGS: Readonly<Record<string, VoiceLang>> = Object.freeze({
  en: Object.freeze({
    numbers: EN_NUMBERS,
    hundred: ['hundred'],
    and: ['and'],
    a: ['a', 'an'],
    half: ['half'],
    point: ['point', 'dot'],
    kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes', 'k', 'kay', 'keys'],
    lb: ['lb', 'lbs', 'pound', 'pounds'],
    perCable: ['per cable', 'a cable', 'each cable', 'per side', 'a side', 'each side', 'per handle', 'a handle', 'each handle', 'each', 'per arm', 'a piece'],
    total: ['in total', 'total', 'altogether', 'combined', 'both cables', 'for both', 'on both'],
    fillers: ['set', 'sets', 'the', 'a', 'an', 'to', 'please', 'make', 'it', 'use', 'do', 'with', 'at', 'for', 'and', 'of', 'is',
      'um', 'uh', 'erm', 'okay', 'ok', 'change', 'exercise', 'weight', 'put', 'on', 'let', 'lets', "let's", 'me', 'i', 'want',
      'start', 'stop', 'go', 'now', 'then', 'next', 'switch', 'pick', 'choose'],
    startSet: ['start set', 'start the set'],
    stop: ['stop'],
  }),
})

/** The table for an app language ('de-DE', 'en', 'pt-BR'), English when there is none. */
export function voiceLangFor(code: string | null | undefined): VoiceLang {
  const base = String(code || 'en').toLowerCase().split(/[-_]/)[0] || 'en'
  return VOICE_LANGS[base] ?? (VOICE_LANGS.en as VoiceLang)
}

/**
 * The language to recognise in: the app's, where it has a table here, else English ('en-US'), since
 * that is the only language the words are read in (a German recogniser would write "zwanzig").
 */
export function voiceRecognitionLang(appLang: string | null | undefined): string {
  const base = String(appLang || '').toLowerCase().split(/[-_]/)[0] || ''
  return base && Object.hasOwn(VOICE_LANGS, base) ? String(appLang) : 'en-US'
}

/** The recogniser's text as plain words: lower case, "15kg" split, "12,5" a decimal point, no punctuation. */
export function voiceWords(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/[^\p{L}\p{N}.'\s]+/gu, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

interface NumberSpan { value: number, start: number, end: number }

/** A number said at `i` (digits or words), and where it ends (exclusive); null when there is none. */
function numberAt(w: readonly string[], i: number, L: VoiceLang): NumberSpan | null {
  const isNum = (x: string | undefined): boolean => x !== undefined && Object.hasOwn(L.numbers, x)
  const start = i
  let value: number | null = null
  let j = i
  const digits = /^\d+(\.\d+)?$/
  if (j < w.length && digits.test(w[j] ?? '')) { value = Number(w[j]); j++ }
  else if (L.a.includes(w[j] ?? '') && L.hundred.includes(w[j + 1] ?? '')) { value = 100; j += 2 }
  else if (isNum(w[j])) {
    // "one hundred and five", "twenty five", "twelve"
    let v = L.numbers[w[j] as string] as number
    j++
    if (L.hundred.includes(w[j] ?? '')) {
      v *= 100; j++
      if (L.and.includes(w[j] ?? '') && isNum(w[j + 1])) j++
      if (isNum(w[j])) { v += L.numbers[w[j] as string] as number; j++ }
    }
    const last = L.numbers[w[j - 1] as string]
    if (v % 10 === 0 && v % 100 >= 20 && last !== undefined && last >= 20 && isNum(w[j]) && (L.numbers[w[j] as string] as number) < 10) {
      v += L.numbers[w[j] as string] as number; j++
    }
    value = v
  }
  if (value === null) return null
  // "point five", "and a half", "a half"
  if (L.point.includes(w[j] ?? '') && (digits.test(w[j + 1] ?? '') || isNum(w[j + 1]))) {
    const d = digits.test(w[j + 1] ?? '') ? (w[j + 1] as string) : String(L.numbers[w[j + 1] as string])
    value = Number(`${Math.trunc(value)}.${d.replace('.', '')}`)
    j += 2
  } else if (L.and.includes(w[j] ?? '') && L.a.includes(w[j + 1] ?? '') && L.half.includes(w[j + 2] ?? '')) {
    value += 0.5; j += 3
  } else if (L.a.includes(w[j] ?? '') && L.half.includes(w[j + 1] ?? '')) {
    value += 0.5; j += 2
  }
  return Number.isFinite(value) ? { value, start, end: j } : null
}

/** Whether the phrase (one or more words) starts at `i`; its length, else 0. */
function phraseAt(w: readonly string[], i: number, phrases: readonly string[]): number {
  let best = 0
  for (const p of phrases) {
    const parts = p.split(' ')
    if (parts.every((x, k) => w[i + k] === x)) best = Math.max(best, parts.length)
  }
  return best
}

export interface VoiceEntry {
  /** kg per cable as said (pounds converted, a total halved), not yet capped or rounded. */
  kgPerCable?: number
  /** The exercise found from the words left, by the caller's finder. */
  exerciseId?: string
  /** The weight as said: the number and its unit ('kg', 'lb', or '' when none was said). */
  said?: { value: number, unit: 'kg' | 'lb' | '', total: boolean }
}

export interface VoiceEntryOptions {
  /** App language ('en', 'de-DE'…); English when it has no table. */
  lang?: string
  /** The exercise a name means (the cable picker's list and the app's search), or null. */
  findExercise?: (query: string) => string | null
}

/**
 * What a transcript asks for: { kgPerCable?, exerciseId? }. A number with a unit is the weight; a
 * number with none is the weight only at the end of what was said ("seated row twelve") or on its own
 * ("fifteen"), so "one arm row" stays an exercise. Pounds are converted; "40 kg total" is 20 per
 * cable. The other words, fillers dropped, are searched as an exercise.
 */
export function parseVoiceEntry(text: string, opts: VoiceEntryOptions = {}): VoiceEntry {
  const L = voiceLangFor(opts.lang)
  const w = voiceWords(text)
  const used = new Array<boolean>(w.length).fill(false)
  const spans: Array<NumberSpan & { unit: 'kg' | 'lb' | '', unitEnd: number }> = []
  for (let i = 0; i < w.length;) {
    const n = numberAt(w, i, L)
    if (!n) { i++; continue }
    let unit: 'kg' | 'lb' | '' = ''
    let k = n.end
    // "k g" said as two letters
    if (w[k] === 'k' && w[k + 1] === 'g') { unit = 'kg'; k += 2 }
    else if (L.kg.includes(w[k] ?? '')) { unit = 'kg'; k++ }
    else if (L.lb.includes(w[k] ?? '')) { unit = 'lb'; k++ }
    spans.push({ ...n, unit, unitEnd: k })
    i = k
  }
  const out: VoiceEntry = {}
  // The weight: the last number with a unit; else a bare number that ends the utterance or is all of it.
  let pick = [...spans].reverse().find(s => s.unit !== '')
  if (!pick) {
    const last = spans[spans.length - 1]
    if (last && last.end === w.length) pick = last
  }
  if (pick && pick.value > 0) {
    let end = pick.unitEnd
    let total = false
    const tl = phraseAt(w, end, L.total)
    const pl = tl ? 0 : phraseAt(w, end, L.perCable)
    if (tl) { total = true; end += tl } else if (pl) end += pl
    let kg = pick.unit === 'lb' ? pick.value * LB_TO_KG : pick.value
    if (total) kg /= 2
    out.kgPerCable = Math.round(kg * 100) / 100
    out.said = { value: pick.value, unit: pick.unit, total }
    for (let k = pick.start; k < end; k++) used[k] = true
  }
  const rest = w.filter((x, k) => !used[k] && !L.fillers.includes(x))
  const query = rest.join(' ').trim()
  if (opts.findExercise && /\p{L}{3,}/u.test(query)) {
    const id = opts.findExercise(query)
    if (id) out.exerciseId = id
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Voice commands (owner, 2026-12-11): a setting, "Voice start and stop", off unless switched on.
// An EXTRA way to start and stop: the STOP button, the space bar and Escape stay exactly as they
// are. The screen decides whether a command may act (connected, idle, a valid weight for "start
// set"; a countdown or a set running for "stop") and then calls the same start and STOP the buttons
// call; this only says which command was said.

export type VoiceCommand = 'start' | 'stop'

/**
 * The command in an utterance, or null.
 *   stop   the word "stop" anywhere ("stop", "Stop!", "okay stop it now"): acted on at once, interim
 *          results included, so it reacts fast;
 *   start  the whole utterance is "start set" or "start the set", nothing more: "start", "go",
 *          "let's go", "start set five" or a sentence around it are not. Acted on a final result only.
 * Stop wins over start.
 */
export function parseVoiceCommand(text: string, lang?: string): VoiceCommand | null {
  const L = voiceLangFor(lang)
  const w = voiceWords(text)
  if (w.some(x => L.stop.includes(x))) return 'stop'
  const said = w.join(' ')
  return L.startSet.includes(said) ? 'start' : null
}

/** The setting, from the synced profile: on only when it is exactly true. */
export function voiceCommandsOf(S: { vitVoiceCommands?: unknown } | null | undefined): boolean {
  return S?.vitVoiceCommands === true
}

/**
 * How many times "stop" is in an utterance. A recogniser's interim text grows as the person goes on
 * talking, so the screen acts only when this goes UP: a "stop" heard once is not heard again with
 * every word after it (and cannot cancel the next countdown).
 */
export function stopWordsIn(text: string, lang?: string): number {
  const L = voiceLangFor(lang)
  return voiceWords(text).filter(x => L.stop.includes(x)).length
}
