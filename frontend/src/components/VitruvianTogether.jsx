// Partner and group training on the Vitruvian trainer (docs/dev/vitruvian.md, "Partner and group
// training"): picking who trains and the rotation board. Presentation
// only. It imports nothing from lib/vitruvian and starts nothing: views/VitruvianTrainer.jsx owns
// the machine and runs every set through its safety flow; the rotation itself is
// lib/machine-rotation.ts.
import { t } from '../lib/i18n.js'
import { Button, Section, Segmented, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'
import { MAX_PEOPLE } from '../lib/machine-rotation.ts'
import { RoutineFinder } from './RoutineFinder.jsx'

const statusText = s => (s === 'on' ? t('On the machine') : s === 'next' ? t('Up next') : s === 'stations' ? t('At the stations') : s === 'rest' ? t('Resting') : t('Done'))

/**
 * Who trains. `candidates`: [{ id, name, kind }] (Me, coached members, people let in to the studio
 * with the live session's code, guests); `picked`: ids. Members appear only for an admin
 * (`onLoadMembers` is null otherwise). The code itself is the live session's (TogetherSession.jsx
 * TogetherPanel, "Start a session"): one button, one code, for the studio and home.
 * The circuit chooser is the shared picker (components/RoutineFinder.jsx, owner 2026-12-17): with
 * many circuit routines a search and chips, in groups by person; the routines of the people picked
 * come first (`circuitFirst`: their names). `circuitItems`: the circuits' catalogue items;
 * `onPreviewCircuit(id)`: the eye on a row, the routine's preview.
 */
export function TogetherSetup({
  candidates, picked, onToggle, pattern, onPattern, setsEach, onSetsEach, circuits, circuitId, onCircuit,
  onLoadMembers, membersLoaded, onAddGuest, onStart, problem,
  circuitItems = null, circuitFirst = [], circuitCollections = false, onPreviewCircuit = null,
}) {
  const n = picked.length
  const group = n >= 2
  return <Section title={t('Train together')} footer={t('One machine, so sets take turns. Each person keeps their own weight.')}>
    <div className="vt-pad" data-together>
      <div className="vt-chips">
        {candidates.map(c => <button key={c.id} type="button" className={'vt-chip' + (picked.includes(c.id) ? ' on' : '')} aria-pressed={picked.includes(c.id)}
          data-person={c.id} onClick={() => onToggle(c.id)} disabled={!picked.includes(c.id) && n >= MAX_PEOPLE}>{c.name}</button>)}
      </div>
      <div className="vt-row">
        {onLoadMembers && !membersLoaded && <Button size="sm" onClick={onLoadMembers} data-load-members>{t('Load my members')}</Button>}
        <Button size="sm" onClick={onAddGuest} data-add-guest>{t('Add a guest')}</Button>
      </div>
      {group && <Segmented options={[{ value: 'partner', label: t('Partner') }, { value: 'group', label: t('Group circuit') }]} value={pattern} onChange={onPattern} />}
      {group && pattern === 'group' && (circuits.length
        // A plain list, one row per routine (build 10: a segmented control squeezed every routine name into
        // one row, the words drawn over each other, unreadable).
        ? <div className="vt-circuits" role="radiogroup" aria-label={t('Circuit')} data-circuits>
          <RoutineFinder items={circuitItems || circuits.map(c => ({ id: c.id, name: c.name, group: 'own', person: null, tags: { focus: [], where: [] } }))}
            first={circuitFirst} collections={circuitCollections} barFrom={7} placeholder={t('Search circuits')}
            row={(it, title) => {
              const c = circuits.find(x => x.id === it.id)
              const on = it.id === circuitId
              return <div key={it.id} className="vt-crow">
                <button type="button" role="radio" className="item" aria-checked={on} onClick={() => onCircuit(it.id)} data-circuit={it.id}>
                  <span className="grow item-open"><span className="tt">{title}</span>{c?.rounds ? <span className="ss">{t('{0} rounds', c.rounds)}</span> : null}</span>
                  {on && <Icon name="check" className="chev" />}
                </button>
                {onPreviewCircuit && <button type="button" className="iconbtn vt-eye" aria-label={t('Preview {0}', title)} onClick={() => onPreviewCircuit(it.id)} data-circuit-preview={it.id}><Icon name="list" /></button>}
              </div>
            }} />
        </div>
        : <p className="sub">{t('A group circuit takes its other stations from one of your circuit routines. Make one first.')}</p>)}
      {n >= 1 && <Stepper label={group && pattern === 'group' ? t('Rounds') : t('Sets each')} value={setsEach} step={1} min={1} max={20} decimal={false} onChange={v => onSetsEach(Math.round(v))} />}
      {problem && <p className="vt-problem" role="status">{problem}</p>}
      <Button variant="primary" className="vt-start" onClick={onStart} disabled={n < 1} data-together-start>{t('Start training')}</Button>
    </div>
  </Section>
}

const SIDES_ORDER = [
  { value: 'both', label: () => t('Both sides, then switch') },
  { value: 'alternate', label: () => t('Alternate by side') },
]

/**
 * The rotation board: who is on, who is next, each person's sets and last reps; group stations to
 * tick. `sides` (a one-sided exercise, lib/machine-sides.ts): { mode, onMode, disabled }, the order
 * for this session, one tap. A row's `side` ('L' | 'R') shows beside its status.
 */
export function RotationBoard({ rows, stations, stationName, onMark, isMarked, onSkip, onEnd, canSkip, upNextText, onNowText, waitingText, sides = null, weightLine = null, restOf = null }) {
  return <div className="vt-board" data-board>
    {onNowText && <div className="vt-on" data-on-now>{onNowText}</div>}
    {upNextText && <div className="vt-next" data-up-next>{upNextText}</div>}
    {waitingText && <div className="vt-next" data-waiting>{waitingText}</div>}
    {sides && <div className="vt-sides" role="radiogroup" aria-label={t('Sides')} data-sides-order={sides.mode}>
      <span className="sub">{t('Sides')}</span>
      {SIDES_ORDER.map(o => <button key={o.value} type="button" role="radio" aria-checked={sides.mode === o.value} className={'vt-chip small' + (sides.mode === o.value ? ' on' : '')}
        disabled={sides.disabled} onClick={() => sides.onMode(o.value)} data-sides={o.value}>{o.label()}</button>)}
    </div>}
    <ul className="vt-rows">
      {rows.map(r => <li key={r.id} className={'vt-brow ' + r.status} data-board-row={r.id} data-status={r.status}>
        <span className="vt-bname">{r.name}</span>
        {/* Who's where (owner, 2026-12-11): in a group circuit, the station a person is at now, in place of "At the stations". */}
        <span className="vt-bstat" data-where={r.station ?? ''}>{r.station !== null && r.station !== undefined && stations[r.station] && r.status !== 'on'
          ? t('Station {0} · {1}', r.station + 1, stationName(stations[r.station])) : statusText(r.status)}{r.side ? ` · ${r.side === 'L' ? t('Left') : t('Right')}` : ''}</span>
        <span className="vt-bsets">{t('{0} of {1}', r.sets, r.of)}</span>
        <span className="vt-blast">{r.lastReps != null ? t('Last: {0} reps', r.lastReps) : ''}</span>
        {/* Each person's own rest since they got off the machine (lib/up-next.ts): green, amber, red. */}
        {restOf && r.status !== 'done' && r.status !== 'on' && restOf(r.id) ? <span className="vt-brest" data-board-rest={r.id} data-rest-stage={restOf(r.id).stage}
          style={{ '--vt-rest': restOf(r.id).color }}>{restOf(r.id).label} {restOf(r.id).text}</span> : null}
        {/* Real weights, built on (lib/vit-weights.ts): "Last time 18 kg × 10 · Today 19 kg". */}
        {weightLine && r.status !== 'done' && weightLine(r.id) ? <span className="vt-bweight sub" data-weight-line={r.id}>{weightLine(r.id)}</span> : null}
        {stations.length > 0 && r.status !== 'done' && <span className="vt-bstations">
          {stations.map((s, i) => <button key={i} type="button" className={'vt-chip small' + (isMarked(r.id, i) ? ' on' : '')} aria-pressed={isMarked(r.id, i)}
            data-station={`${r.id}:${i}`} onClick={() => onMark(r.id, i)}>{stationName(s)}</button>)}
        </span>}
      </li>)}
    </ul>
    <div className="vt-row">
      <Button size="sm" onClick={onSkip} disabled={!canSkip} data-skip>{t('Skip')}</Button>
      <Button size="sm" onClick={onEnd} data-end-session>{t('End session')}</Button>
    </div>
  </div>
}

export const TOGETHER_CSS = `
.vt-circuits { margin: 8px 0; }
.vt-circuits .tt { white-space: normal; overflow-wrap: anywhere; }
.vt-crow { display: flex; align-items: stretch; }
.vt-crow .item { flex: 1; min-width: 0; }
.vt-eye { align-self: center; min-width: 44px; min-height: 44px; }
.vt-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 10px; }
.vt-chip { border: 1px solid var(--line, rgba(127,127,127,.4)); background: none; color: inherit; border-radius: 999px; padding: 10px 16px; font-size: 18px; font-weight: 600; min-height: 44px; }
.vt-chip.small { padding: 6px 12px; font-size: 15px; min-height: 36px; }
.vt-chip.on { background: var(--acc); border-color: var(--acc); color: #fff; }
.vt-chip:disabled { opacity: .4; }
.vt-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
.vt-partner { display: flex; gap: 14px; align-items: center; margin: 10px 0; flex-wrap: wrap; }
.vt-code { font-size: 40px; font-weight: 800; letter-spacing: .12em; font-variant-numeric: tabular-nums; }
.vt-board { border-radius: 20px; padding: 14px 16px; margin: 8px 0 14px; background: var(--card, rgba(127,127,127,.08)); }
.vt-on { font-size: 34px; font-weight: 800; line-height: 1.15; }
.vt-next { font-size: 22px; font-weight: 600; opacity: .8; margin-top: 4px; }
.vt-sides { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 2px; }
.vt-rows { list-style: none; margin: 12px 0 4px; padding: 0; }
.vt-brow { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1.2fr; gap: 8px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line, rgba(127,127,127,.25)); font-size: 20px; }
.vt-brow.on { color: var(--acc); font-weight: 800; }
.vt-brow.done { opacity: .5; }
.vt-bname { font-weight: 700; }
.vt-bweight { grid-column: 1 / -1; font-size: 17px; margin-top: -4px; }
.vt-brest { grid-column: 1 / -1; justify-self: start; border-radius: 999px; padding: 2px 12px; font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums;
  color: var(--vt-rest); background: color-mix(in srgb, var(--vt-rest) 16%, transparent); border: 1.5px solid var(--vt-rest); }
.vt-bstations { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; }
`
