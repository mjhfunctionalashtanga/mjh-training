// The Strength check card (MJH Training fork, owner 2026-12-18; lib/strength-check.ts): the latest
// check's numbers per move, its force curve, left against right, the change since the last check
// with the same setup, and every check side by side. Drawn the same for your own Stats, a member's
// Progress tab and a roster client's Progress sheet. It only shows; starting a check is the
// caller's (`onStart`, shown only where the trainer can be reached).
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtNum } from '../lib/format.js'
import { lrDiff, compareCheck, CURVE_POINTS } from '../lib/strength-check.ts'
import { handToTrainer } from '../lib/trainer-handoff.js'
import { nav } from '../lib/nav.js'
import { useUI } from '../store/useUI.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import './Progress.css'
import './StrengthCheckCard.css'

/** Where the trainer can be reached (the same gate as App.jsx's /vitruvian route): the Start buttons show only there. */
export const trainerHere = () => import.meta.env.VITE_VITRUVIAN === '1' &&
  ((typeof navigator !== 'undefined' && !!navigator.bluetooth) || (import.meta.env.VITE_MOBILE === '1' && globalThis.Capacitor?.getPlatform?.() === 'ios'))

/** Opens the trainer on the check's setup: yours, or `person`'s ({ id, name }, a roster client). It never connects or starts a set. */
export function goStrengthCheck(person = null) {
  handToTrainer({ strengthCheck: true, ...(person ? { person } : {}) })
  try { useUI.getState().closeAll() } catch { /* no sheet open */ }
  nav('/vitruvian')
}

const LB = 2.20462262
/** Which side is weaker, said whole (one sentence per case, so each language can say it its own way). */
const WEAKER = {
  L: 'Left is {0}% weaker than right.', R: 'Right is {0}% weaker than left.',
  Lc: 'The left cable is {0}% weaker than the right.', Rc: 'The right cable is {0}% weaker than the left.',
}
// The Echo level names, as the machine's own levels (own keys, with Echo in them: "Hard" alone is a set's effort elsewhere).
const LEVEL_NAMES = { hard: 'Echo Hard', harder: 'Echo Harder', hardest: 'Echo Hardest', epic: 'Echo Epic' }
const inUnit = (kg, unit) => (unit === 'lb' ? Math.round(kg * LB * 10) / 10 : Math.round(kg * 10) / 10)
const signedPct = v => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v))}%`

/** Force against how far through the lift (0 to 100 %): one line per side, or both cables added. */
export function CheckCurve({ lines, unit, label }) {
  const W = 300, H = 120, PAD = 4
  const shown = lines.filter(l => l.curve && l.curve.length === CURVE_POINTS)
  if (!shown.length) return null
  const max = Math.max(1, ...shown.flatMap(l => l.curve)) * 1.08
  const x = k => PAD + (k * (W - 2 * PAD)) / (CURVE_POINTS - 1)
  const y = v => H - PAD - (v / max) * (H - 2 * PAD)
  return <figure className="sc-curve" data-sc-curve>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75].map(f => <line key={f} x1={PAD} x2={W - PAD} y1={y(max * f)} y2={y(max * f)} className="sc-grid" />)}
      {shown.map(l => <polyline key={l.key} points={l.curve.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
        className={'sc-line sc-' + l.key} fill="none" vectorEffect="non-scaling-stroke" data-sc-line={l.key} />)}
    </svg>
    <figcaption className="sc-axis"><span>0%</span><span>{t('How far through the lift')}</span><span>100%</span></figcaption>
    {shown.length > 1 && <div className="sc-legend">{shown.map(l => <span key={l.key}><i className={'sc-' + l.key} />{l.name} · {fmtNum(inUnit(Math.max(...l.curve), unit))} {unit}</span>)}</div>}
  </figure>
}

function Change({ v }) {
  if (v == null) return null
  return <span className={'pg-delta ' + (v > 0 ? 'up' : v < 0 ? 'down' : '')} data-sc-change={v}>
    {v !== 0 && <Icon name={v > 0 ? 'arrowUp' : 'arrowDown'} />}{signedPct(v)}
  </span>
}

/** One move of a check: the figures per side, L/R, the change since last time and the curve. */
function Move({ mv, change, unit, nameOf }) {
  const sides = mv.oneSided ? [['L', t('Left')], ['R', t('Right')]] : [['both', t('Both cables')], ['L', t('Left cable')], ['R', t('Right cable')]]
  const diff = lrDiff(mv.L, mv.R)
  const lines = mv.oneSided
    ? [{ key: 'L', name: t('Left'), curve: mv.L?.curve }, { key: 'R', name: t('Right'), curve: mv.R?.curve }]
    : [{ key: 'both', name: t('Both cables'), curve: mv.both?.curve }]
  const name = nameOf(mv.exId)
  return <div className="sc-move" data-sc-move={mv.exId}>
    <div className="sc-move-h">
      <span className="sc-move-n">{name}</span>
      <span className="pg-tag">{t(LEVEL_NAMES[mv.lvl] || mv.lvl)}</span>
    </div>
    <div className="sc-table" role="table" aria-label={name}>
      <div className="sc-tr sc-th" role="row">
        <span role="columnheader" />
        <span role="columnheader">{t('Peak')}</span>
        <span role="columnheader">{t('Mean')}</span>
        <span role="columnheader">{t('Range')}</span>
        <span role="columnheader">{t('Top speed')}</span>
      </div>
      {sides.map(([k, label]) => {
        const m = mv[k]
        if (!m) return null
        const ch = change && !change.differentSetup ? change[k] : null
        return <div className="sc-tr" role="row" key={k} data-sc-side={k}>
          <span role="rowheader" className="sc-side">{label}</span>
          <span role="cell" className="sc-num"><b data-sc-peak={k}>{fmtNum(inUnit(m.peak, unit))}</b> {unit}<Change v={ch?.peak ?? null} /></span>
          <span role="cell" className="sc-num">{fmtNum(inUnit(m.mean, unit))} {unit}</span>
          <span role="cell" className="sc-num">{fmtNum(m.rom)}</span>
          <span role="cell" className="sc-num">{fmtNum(m.spd)}</span>
        </div>
      })}
    </div>
    {diff && <p className={'sc-lr' + (diff.flag ? ' flag' : '')} data-sc-lr={diff.pct} data-sc-flag={diff.flag ? 'yes' : 'no'}>
      {diff.flag && <Icon name="warning" />}
      {diff.weaker ? t(WEAKER[`${diff.weaker}${mv.oneSided ? '' : 'c'}`], fmtNum(diff.pct)) : t('Left and right are even.')}
      {diff.flag ? ` ${t('A gap of 10% or more is worth working on.')}` : ''}
    </p>}
    {change?.differentSetup && <p className="sc-note" data-sc-setup-changed>{t('Set up differently from the check on {0}, so not compared.', fmtDate(change.from.d))}</p>}
    {change && !change.differentSetup && <p className="sc-note">{t('Compared with {0}.', fmtDate(change.from.d))}</p>}
    <CheckCurve lines={lines} unit={unit} label={t('Force over the lift, {0}', name)} />
    {mv.setup && <p className="sc-note" data-sc-setup>{t('Setup')}: {mv.setup}</p>}
  </div>
}

/** Every check side by side: each move's peak (the weaker side for a one-sided move shows too). */
function History({ checks, unit, nameOf }) {
  const ids = [...new Set(checks.flatMap(c => c.moves.map(m => m.exId)))]
  const fig = m => (m.oneSided ? [m.L, m.R].filter(Boolean).map(x => fmtNum(inUnit(x.peak, unit))).join(' / ') : m.both ? fmtNum(inUnit(m.both.peak, unit)) : '')
  return <div className="sc-hist" data-sc-history>
    <h4>{t('Every check')}</h4>
    <div className="sc-hist-s">
      <table>
        <thead><tr><th />{checks.map(c => <th key={c.id}>{fmtDate(c.d)}</th>)}</tr></thead>
        <tbody>{ids.map(id => <tr key={id}>
          <th>{nameOf(id)}</th>
          {checks.map(c => { const m = c.moves.find(x => x.exId === id); return <td key={c.id}>{m ? fig(m) : '–'}</td> })}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="sc-note">{t('Peak force in {0}; left / right for one-sided moves.', unit)}</p>
  </div>
}

/**
 * `checks`: lib/strength-check.ts checksOf(), oldest first. `unit` kg or lb. `nameOf(exId)`.
 * `onStart`: shown as "Start a strength check" (null where the trainer cannot be reached). `name`:
 * whose checks, for the empty line ("" for your own).
 */
export default function StrengthCheckCard({ checks, unit = 'kg', nameOf, onStart = null, name = '', pickId = null }) {
  const [sel, setSel] = useState(pickId)
  const cur = checks.find(c => c.id === sel) || checks[checks.length - 1] || null
  const changes = cur ? compareCheck(cur, checks) : []
  return <section className="pg-card sc" data-strength-check>
    <header className="pg-card-h">
      <h3>{t('Strength check')}</h3>
      {checks.length > 0 && <span className="pg-count">{checks.length}</span>}
    </header>
    {!cur ? <div className="sc-empty" data-sc-empty>
      <p className="pg-empty">{name ? t('{0} has no strength check yet. It takes about 15 minutes on the Vitruvian and sets a baseline to measure from.', name)
        : t('No strength check yet. It takes about 15 minutes on the Vitruvian and sets a baseline to measure from.')}</p>
    </div> : <>
      <div className="pg-lift-s" data-sc-date>{fmtDate(cur.d)}{checks.length > 1 && cur.id === checks[checks.length - 1].id ? ` · ${t('Latest')}` : ''}</div>
      {checks.length > 1 && <div className="chips pg-chips" role="group" aria-label={t('Strength check')}>
        {checks.map(c => <button key={c.id} type="button" className={'chip nocap' + (c.id === cur.id ? ' on' : '')} aria-pressed={c.id === cur.id} onClick={() => setSel(c.id)} data-sc-pick={c.id}>{fmtDate(c.d)}</button>)}
      </div>}
      {cur.moves.map((mv, i) => <Move key={mv.exId + mv.i} mv={mv} change={changes[i]} unit={unit} nameOf={nameOf} />)}
      {checks.length > 1 && <History checks={checks} unit={unit} nameOf={nameOf} />}
      <p className="sc-honest" data-sc-honest>{t('Force readings from the machine for this movement and setup, best of 3 all-out reps on the lifting part. Not a clinic measure of joint torque. Range and top speed are the machine’s own position readings, for comparing checks.')}</p>
    </>}
    {onStart && <Button variant={cur ? 'tinted' : 'primary'} icon="dumbbell" onClick={onStart} data-sc-start>{t('Start a strength check')}</Button>}
  </section>
}
