// The one-page progress report (MJH Training fork): what the Progress tab shows for one person
// (lib/progress.js progressModel), on paper or as a PDF the coach texts the client. The page shell,
// the print path and the chart drawing are the performance report's (lib/print-doc.js,
// lib/report-print.js), so it prints the same everywhere; this file only lays the page out.
// Also the short text summary the Share button sends.
import { t } from './i18n-core.js'
import { fmtNum, fmtDate } from './format.js'
import { esc, printShell, printDocument, paperDate } from './print-doc.js'
import { barChartSVG, lineChartSVG, CHART_CSS } from './report-print.js'
import { liftLine } from './progress.js'

/** The range in words: "Last 4 weeks", "All time". */
export const rangeLabel = key => ({ '4w': t('Last 4 weeks'), '12w': t('Last 12 weeks'), '6m': t('Last 6 months'), all: t('All time') }[key] || t('Last 12 weeks'))

/** A lift's weight unit: the person's, or per cable on the Vitruvian ("12 kg/cable", as the trainer board says it). */
export const liftUnit = (lift, unit) => (lift?.machine ? (unit === 'lb' ? t('lb/cable') : t('kg/cable')) : unit)

const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmtNum(Math.abs(v))

/** The headline in words: "Bench press +4 kg since 28 Oct". */
export function headlineText(h, nameOf, unit) {
  if (!h) return ''
  return `${nameOf(h.id)} ${signed(h.change)} ${liftUnit(h, unit)} · ${t('Since {0}', fmtDate(h.from))}`
}

/** The text a Share sends: who, the range, sessions against the plan, the headline, the newest records. */
export function summaryText(m, { name, nameOf, unit }) {
  const lines = [`${name} · ${t('Progress report')} · ${rangeLabel(m.range.key)}`]
  lines.push(t('{0} sessions', m.trainingDays) + (m.planned && m.range.key !== 'all' ? ` (${t('Planned')} ${fmtNum(Math.round(m.planned * m.range.days / 7))})` : ''))
  if (m.headline) lines.push(headlineText(m.headline, nameOf, unit))
  for (const r of m.records.slice(0, 3)) lines.push(`${t('New best')}: ${nameOf(r.id)} ${fmtNum(r.w)} ${liftUnit(r, unit)}${r.r ? ' × ' + r.r : ''}`)
  if (m.bodyweight?.change != null) lines.push(`${t('Body weight')} ${signed(m.bodyweight.change)} ${unit}`)
  return lines.join('\n')
}

const CSS = CHART_CSS + `
  .hero { display: block; margin: 2pt 0 12pt; }
  .hero-k { font-size: 8pt; color: var(--muted); }
  .hero-v { font-size: 26pt; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
  .hero-s { font-size: 9pt; color: var(--ink-2); }
  .tiles { display: block; font-size: 0; margin: 0 0 4pt; }
  .tile { display: inline-block; vertical-align: top; width: 25%; padding: 6pt 8pt 6pt 0; font-size: 9pt; }
  .tile-l { font-size: 7.5pt; color: var(--muted); }
  .tile-v { font-size: 14pt; font-weight: 700; line-height: 1.2; }
  .tile-s { font-size: 7.5pt; color: var(--faint); }
  .lift { display: block; margin: 0 0 8pt; }
  .lift-h { display: block; margin-bottom: 2pt; }
  .lift-n { font-weight: 600; font-size: 10pt; }
  .lift-c { color: var(--muted); font-size: 8.5pt; }
  .lift-c b { color: var(--lime-ink); font-weight: 700; }
  .cols { display: block; font-size: 0; }
  .col { display: inline-block; vertical-align: top; width: 50%; padding-inline-end: 10pt; font-size: 9.5pt; }
  .tag { font-size: 7pt; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); font-weight: 700; padding-inline-start: 4pt; }
`

/**
 * The page. `m` is progressModel's answer; `nameOf(id)` an exercise's name; `unit` the person's.
 * At most three lifts, the weekly bars, the records and the body weight: one page.
 */
export function progressPrintHTML(m, { name, nameOf, unit, coach = '' }) {
  const lu = l => liftUnit(l, unit)
  const facts = [rangeLabel(m.range.key), `${paperDate(m.range.from)} – ${paperDate(m.range.to)}`]
  const planned = m.planned ? Math.round(m.planned * Math.min(28, m.range.days) / 7) : null
  const tile = (l, v, s = '') => `<div class="tile"><div class="tile-l">${esc(l)}</div><div class="tile-v">${esc(v)}</div>${s ? `<div class="tile-s">${esc(s)}</div>` : ''}</div>`
  const hero = m.headline
    ? `<div class="hero keep"><div class="hero-k">${esc(nameOf(m.headline.id))}</div><div class="hero-v">${esc(signed(m.headline.change) + ' ' + lu(m.headline))}</div>`
      + `<div class="hero-s">${esc(t('Since {0}', fmtDate(m.headline.from)))} · ${esc(fmtNum(m.headline.top) + ' ' + lu(m.headline))}</div></div>`
    : ''
  const tiles = `<div class="tiles keep">${[
    tile(t('Sessions'), fmtNum(m.trainingDays), rangeLabel(m.range.key)),
    tile(t('Last 4 weeks'), planned ? `${m.last4} / ${planned}` : String(m.last4), planned ? t('done of planned') : ''),
    m.streak != null ? tile(t('Streak'), t('{0} wk', m.streak)) : '',
    tile(t('Records'), String(m.records.length)),
  ].join('')}</div>`

  // The headline's lift first, as on the screen, then the most trained.
  const first = m.headline?.key
  const lifts = [...m.lifts.filter(l => l.key === first), ...m.lifts.filter(l => l.key !== first)].filter(l => liftLine(l, 'top').length > 0).slice(0, 3).map(l => {
    const pts = liftLine(l, 'top')
    const change = l.change != null ? `<b>${esc(signed(l.change) + ' ' + lu(l))}</b> · ` : ''
    const chart = pts.length > 1 ? lineChartSVG(pts, { h: 92, from: new Date(m.range.from + 'T12:00:00').getTime(), to: new Date(m.range.to + 'T12:00:00').getTime(), labels: [[new Date(m.range.from + 'T12:00:00').getTime(), fmtDate(m.range.from)], [new Date(m.range.to + 'T12:00:00').getTime(), fmtDate(m.range.to)]] }) : ''
    return `<div class="lift keep"><div class="lift-h"><span class="lift-n">${esc(nameOf(l.id))}</span>${l.machine ? '<span class="tag">Vitruvian</span>' : ''}`
      + `<div class="lift-c">${change}${esc(t('Top set'))} ${esc(fmtNum(l.last.top) + ' ' + lu(l))}${l.last.topReps ? ' × ' + l.last.topReps : ''} · ${esc(t('{0} sessions', l.n))}</div></div>${chart}</div>`
  }).join('')

  const bars = m.weeks.buckets.map(b => ({ label: m.weeks.unit === 'week' ? fmtDate(b.key) : fmtDate(b.key).replace(/^\d+\s*/, ''), value: b.sessions, title: String(b.sessions) }))
  const weekTitle = m.weeks.unit === 'week' ? t('Sessions per week') : t('Sessions per month')

  const records = m.records.length
    ? `<table><thead><tr><th>${esc(t('Date'))}</th><th>${esc(t('Exercise'))}</th><th class="num">${esc(t('Top set'))}</th></tr></thead><tbody>${m.records.slice(0, 8).map(r =>
      `<tr><td>${esc(fmtDate(r.d))}</td><td>${esc(nameOf(r.id))}</td><td class="num">${esc(fmtNum(r.w) + ' ' + lu(r))}${r.r ? ' × ' + r.r : ''}</td></tr>`).join('')}</tbody></table>`
    : `<div class="none">${esc(t('No new records in this range.'))}</div>`

  const bw = m.bodyweight
  const bwBlock = bw ? `<div class="keep"><div class="sec-h">${esc(t('Body weight'))}</div><div class="lift-c">${esc(fmtNum(bw.points[bw.points.length - 1].y) + ' ' + unit)}${bw.change != null ? ' · ' + esc(signed(bw.change) + ' ' + unit) : ''}</div>`
    + (bw.points.length > 1 ? lineChartSVG(bw.points, { h: 80 }) : '') + '</div>' : ''

  const body = hero + tiles
    + (lifts ? `<div class="sec-h">${esc(t('Exercise progress'))}</div>${lifts}` : '')
    + `<div class="cols"><div class="col keep"><div class="sec-h">${esc(weekTitle)}</div>${barChartSVG(bars, { w: 330, h: 130 })}</div>`
    + `<div class="col keep"><div class="sec-h">${esc(t('Records'))}</div>${records}</div></div>`
    + bwBlock
  return printShell({ title: name, kicker: t('Progress report'), facts, owner: coach, body, css: CSS })
}

export function printProgress(m, opts) {
  return printDocument(progressPrintHTML(m, opts), `${opts.name} · ${t('Progress report')}`)
}
