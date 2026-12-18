// The one-page progress report and the Share text (lib/progress-print.js).
import { describe, it, expect } from 'vitest'
import { progressModel, fromProjection, fromCoachLog } from './progress.js'
import { progressPrintHTML, summaryText, liftUnit, rangeLabel } from './progress-print.js'

const TODAY = '2026-12-18'
const w = (d, kg, prs = []) => ({ id: 'w' + d, d, name: 'Lower', prs, entries: [{ id: '0043', sets: [{ w: kg, r: 5, done: true }] }] })
const list = [w('2026-12-16', 100, ['0043']), w('2026-12-09', 97.5), w('2026-11-20', 95)]
const nameOf = id => ({ '0043': 'Back squat', '0861': 'Seated row' }[id] || id)

describe('the report', () => {
  const m = progressModel({ sessions: fromProjection(list), range: '12w', today: TODAY, planned: 2, streak: 4, bodyweight: [{ d: '2026-11-01', w: 80 }, { d: '2026-12-15', w: 79 }] })
  it('says who, the range, the headline, the lift, the weeks, the records and the body weight', () => {
    const html = progressPrintHTML(m, { name: 'Sam <b>', nameOf, unit: 'kg', coach: 'Jo' })
    expect(html).toContain('Sam &lt;b&gt;')
    expect(html).not.toContain('Sam <b>')
    expect(html).toContain('Last 12 weeks')
    expect(html).toContain('+5 kg')
    expect(html).toContain('Back squat')
    expect(html).toContain('Sessions per week')
    expect(html).toContain('100 kg × 5')
    expect(html).toContain('Body weight')
    expect(html).toContain('Jo')
    expect((html.match(/<svg class="chart"/g) || []).length).toBe(3)   // the lift, the weeks, the body weight
  })

  it('shares a short text', () => {
    const txt = summaryText(m, { name: 'Sam', nameOf, unit: 'kg' })
    expect(txt.split('\n')).toEqual([
      'Sam · Progress report · Last 12 weeks',
      '3 sessions (Planned 24)',
      expect.stringMatching(/^Back squat \+5 kg · Since /),
      'New best: Back squat 100 kg × 5',
      'Body weight −1 kg',
    ])
  })

  it('says a machine lift per cable', () => {
    const s = fromCoachLog([{ d: '2026-12-10', unit: 'kg', entries: [{ id: '0861', vitruvian: { mode: 'pump' }, sets: [{ sid: 'a', w: 24, r: 10, done: true }] }] }])
    const mm = progressModel({ sessions: s, today: TODAY })
    expect(liftUnit(mm.lifts[0], 'kg')).toBe('kg/cable')
    expect(liftUnit(mm.lifts[0], 'lb')).toBe('lb/cable')
    expect(progressPrintHTML(mm, { name: 'Alex', nameOf, unit: 'kg' })).toContain('12 kg/cable × 10')
    expect(rangeLabel('all')).toBe('All time')
  })
})
