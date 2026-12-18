import { describe, it, expect } from 'vitest'
import { cuesFor, cleanOwnCues, shortenEn, trimSentence, sentencesOf, MAX_CUES, OWN_CUE_MAX } from './up-next-cues.ts'

// Steps as the catalogue writes them (instr/en.js), for a cable goblet squat and a cable lunge.
const GOBLET = [
  'Attach a handle or rope to a low pulley and hold it against your chest.',
  'Step back until there is tension and set your feet shoulder-width apart.',
  'Sit your hips down and back, keeping your chest tall.',
  'Lower until your thighs are about parallel to the floor.',
  'Push through your feet to stand up.',
  'Keep your elbows pointing down throughout.',
]
const LUNGE = [
  'Hold a low cable handle at your chest and stand facing away from the stack.',
  'Take a big step forward.',
  'Drop your back knee toward the floor.',
  'Keep your front knee stable over the ankle.',
  'Push back to the start and switch legs.',
]

describe('Up next cues', () => {
  it('shortens English steps into 3 or 4 crisp cues, skipping the gym-stack setup', () => {
    expect(cuesFor({ steps: GOBLET }).cues).toEqual([
      'Step back until there is tension',
      'Sit your hips down and back',
      'Lower until your thighs are about parallel to the floor',
      'Push through your feet to stand up',
    ])
    expect(cuesFor({ steps: LUNGE }).cues).toEqual([
      'Hold a low cable handle at your chest',
      'Take a big step forward',
      'Drop your back knee toward the floor',
      'Keep your front knee stable over the ankle',
    ])
  })

  it('drops filler steps and lead words', () => {
    const r = cuesFor({ steps: ['Stand tall with the handles at your sides.', 'Slowly curl the handles up.', 'Make sure to keep your elbows still.', 'Repeat for the desired number of repetitions.'] })
    expect(r.cues).toEqual(['Stand tall with the handles at your sides', 'Curl the handles up', 'Keep your elbows still'])
    expect(r.source).toBe('steps')
  })

  it('cuts a long sentence at its first clause, else at a word boundary without a dangling word', () => {
    expect(shortenEn('Pull the handle toward your lower ribs, squeezing your shoulder blades together.')).toBe('Pull the handle toward your lower ribs')
    expect(shortenEn('Sit at a cable row station with your feet on the platform and your knees slightly bent.')).toBe('Sit at a cable row station')
    expect(shortenEn('Brace hard push the floor away drive the hips through finish tall squeeze glutes hold briefly.')).toBe('Brace hard push the floor away drive the hips')
  })

  it('is deterministic', () => {
    expect(cuesFor({ steps: GOBLET })).toEqual(cuesFor({ steps: GOBLET }))
  })

  it('the coach\'s own cues win, cleaned: one a line, trimmed, at most four, capped in length', () => {
    const own = 'Back foot on the bench\n\n  Drop straight down \nDrive through the front heel\nDrive through the front heel\nFive\nSix'
    expect(cuesFor({ steps: GOBLET, own }).cues).toEqual(['Back foot on the bench', 'Drop straight down', 'Drive through the front heel', 'Five'])
    expect(cuesFor({ steps: GOBLET, own: ['A', 'B'] }).source).toBe('own')
    expect(cleanOwnCues(['x'.repeat(200)])[0]).toHaveLength(OWN_CUE_MAX)
    expect(cleanOwnCues([1, null, 'ok'])).toEqual(['ok'])
    expect(cleanOwnCues(undefined)).toEqual([])
    expect(cleanOwnCues(Array.from({ length: 9 }, (_, i) => `c${i}`))).toHaveLength(MAX_CUES)
  })

  it('another language: the first sentences, trimmed, never the English rules', () => {
    const zh = ['将把手或绳索装在低位滑轮上，握住并拉到胸前。', '后退到绳索绷紧，双脚与肩同宽站好。', '髋部向后向下坐，保持胸口上提。', '下蹲至大腿大约与地面平行。']
    const r = cuesFor({ steps: zh, lang: 'zh', translated: true })
    expect(r.cues).toEqual(['将把手或绳索装在低位滑轮上，握住并拉到胸前', '后退到绳索绷紧，双脚与肩同宽站好', '髋部向后向下坐，保持胸口上提'])
    expect(r.english).toBe(false)
    const de = ['Halte den Griff vor der Brust und stelle die Füße schulterbreit auf, die Knie leicht gebeugt und den Rücken die ganze Zeit gerade.', 'Setze dich nach hinten ab.']
    const d = cuesFor({ steps: de, lang: 'de', translated: true }).cues
    expect(d[0].length).toBeLessThanOrEqual(72)
    expect(d[0]).toBe(trimSentence(de[0]))
    expect(d[0].endsWith(' ')).toBe(false)
    expect(d[1]).toBe('Setze dich nach hinten ab')
  })

  it('English steps in another language\'s app are still shortened and marked English (not spoken)', () => {
    const r = cuesFor({ steps: GOBLET, lang: 'de', translated: false })
    expect(r.english).toBe(true)
    expect(r.cues[0]).toBe('Step back until there is tension')
  })

  it('splits on Latin, CJK and Devanagari full stops; nothing in, nothing out', () => {
    expect(sentencesOf(['One. Two!', 'तीन। चार।'])).toEqual(['One.', 'Two!', 'तीन।', 'चार।'])
    expect(cuesFor({ steps: [] })).toEqual({ cues: [], source: 'none', english: false })
    expect(cuesFor({}).cues).toEqual([])
  })
})
