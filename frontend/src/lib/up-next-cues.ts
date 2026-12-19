// The cues on the Vitruvian trainer's "Up next" card (MJH Training fork, owner 2026-12-18: "Before
// each part of a routine, explain the exercise"; docs/dev/vitruvian.md "Up next"). Pure.
//
// Three or four short, imperative lines, made from the catalogue's steps (instr/, localized where
// someone translated them) unless the coach wrote the slot's own (`slot.ownCues`, one cue a line),
// which always win. English steps are shortened by rule (fillers out, one clause, a few words);
// any other language takes the first sentences of the steps, trimmed at a word (or, for scripts
// written without spaces, a character) boundary. Deterministic: the same steps give the same cues.

/** At most this many cues on the card (and on the TV). */
export const MAX_CUES = 4
/** A coach's own cue: kept to this many characters (it is spoken and shown on a TV). */
export const OWN_CUE_MAX = 80
const WORDS_MAX = 9
const CHARS_MAX = 72
const CHARS_MAX_DENSE = 36

/** The slot's own cues, cleaned: strings (or one text, a cue a line), trimmed, no blanks, at most MAX_CUES. */
export function cleanOwnCues(v: unknown): string[] {
  const list = typeof v === 'string' ? v.split(/\r?\n/) : Array.isArray(v) ? v : []
  const out: string[] = []
  for (const x of list) {
    if (typeof x !== 'string') continue
    const s = x.replace(/\s+/g, ' ').trim().slice(0, OWN_CUE_MAX).trim()
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= MAX_CUES) break
  }
  return out
}

/** Sentences of a list of steps, in order (Latin, CJK and Devanagari full stops). */
export function sentencesOf(steps: unknown): string[] {
  const list = Array.isArray(steps) ? steps : typeof steps === 'string' ? [steps] : []
  const out: string[] = []
  for (const st of list) {
    if (typeof st !== 'string') continue
    for (const raw of st.split(/(?<=[.!?。！？।])\s*/u)) {
      const s = raw.replace(/\s+/g, ' ').trim()
      if (s) out.push(s)
    }
  }
  return out
}

// English: steps that say nothing about how to move, and the words around the cue.
const SKIP_EN = [
  /^repeat\b/i, /\bdesired number of\b/i, /\bswitch (to the other|sides)\b/i, /\bother (side|arm|leg)\b.*\brepeat\b/i,
  /^(breathe|inhale|exhale)\b/i, /^(choose|select|pick) (a|an|the)\b.*\b(weight|resistance)\b/i,
  // A gym's cable stack is set up by hand; the Vitruvian's handles are just there.
  /^(attach|set|adjust|clip|hook)\b.*\b(pulley|cable|stack|handle|rope|bar|attachment)\b/i,
]
const LEAD_EN = /^(?:(?:slowly|then|now|next|finally|gently|carefully|and)\b[,]?\s+|(?:make sure|be sure|remember|try|continue) (?:to |that you |you )?)+/i
const CUT_EN = /,\s*|\s+(?:while|keeping|making sure|ensuring|as you|so that|until)\s+/i
/** A second try, when no comma or "while" clause did: the words before "and" or "with". */
const CUT2_EN = /\s+(?:and|with)\s+/i
const TRAIL_EN = /\s+(?:and|with|to|of|the|a|an|your|in|on|at|for|from|while|as|into|toward|towards)$/i

const capital = (s: string): string => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s)
const noStop = (s: string): string => s.replace(/[\s.;:!。！？।]+$/u, '')

/** One English sentence as a short cue: the lead words off, its first clause, a few words. */
export function shortenEn(sentence: string): string {
  let s = noStop(sentence.replace(LEAD_EN, ''))
  const words = s.split(' ')
  if (words.length > WORDS_MAX) {
    // The first clause, when it says enough on its own (three words or more).
    const m = CUT_EN.exec(s)
    if (m && m.index > 0 && s.slice(0, m.index).split(' ').length >= 3) s = s.slice(0, m.index)
    else {
      const m2 = CUT2_EN.exec(s)
      if (m2 && m2.index > 0 && s.slice(0, m2.index).split(' ').length >= 3) s = s.slice(0, m2.index)
    }
  }
  let w = s.split(' ')
  if (w.length > WORDS_MAX + 2) {
    w = w.slice(0, WORDS_MAX)
    s = w.join(' ')
    while (TRAIL_EN.test(s)) s = s.replace(TRAIL_EN, '')
  }
  return capital(noStop(s.trim()))
}

/** A sentence in a language with no shortening rules: trimmed at a word boundary (or characters, for dense scripts). */
export function trimSentence(sentence: string): string {
  const s = noStop(sentence.trim())
  const dense = !/\s/.test(s) || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/u.test(s)
  const max = dense ? CHARS_MAX_DENSE : CHARS_MAX
  if ([...s].length <= max) return s
  const chars = [...s].slice(0, max).join('')
  if (dense) return chars
  const at = chars.lastIndexOf(' ')
  return noStop((at > max / 2 ? chars.slice(0, at) : chars).replace(/[,，、]\s*$/u, ''))
}

export interface CueInput {
  /** The catalogue's steps for the exercise (instrFor), in `lang` when `translated`, else English. */
  steps?: unknown
  /** The coach's own cues on the slot (cleanOwnCues), which win. */
  own?: unknown
  /** The app's language ('en', 'de', 'pt-BR', …). */
  lang?: string
  /** Whether `steps` are in `lang` (instrTranslated); English steps are shortened by rule either way. */
  translated?: boolean
}

/** The card's cues: the coach's own, else 3 or 4 made from the steps. `source` says which. */
export function cuesFor({ steps, own, lang = 'en', translated = false }: CueInput): { cues: string[], source: 'own' | 'steps' | 'none', english: boolean } {
  const mine = cleanOwnCues(own)
  if (mine.length) return { cues: mine, source: 'own', english: false }
  const english = String(lang || 'en').toLowerCase().startsWith('en') || !translated
  const sentences = sentencesOf(steps)
  const out: string[] = []
  for (const s of sentences) {
    if (english && SKIP_EN.some(re => re.test(s))) continue
    const c = english ? shortenEn(s) : trimSentence(s)
    if (c && !out.some(x => x.toLocaleLowerCase() === c.toLocaleLowerCase())) out.push(c)
    if (out.length >= (english ? MAX_CUES : 3)) break
  }
  return { cues: out, source: out.length ? 'steps' : 'none', english: english && out.length > 0 }
}
