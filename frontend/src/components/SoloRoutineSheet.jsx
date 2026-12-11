// Solo's "Run a routine…" sheet on the Vitruvian trainer (MJH Training fork). Two chips at the top
// (owner, 2026-12-11): Vitruvian only, the shelf's workouts by focus, and My routines, your own. The
// last chip is kept (lib/solo-plan.ts soloSheetLists, readSoloFilter). One tap picks and closes.
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { readSoloFilter, writeSoloFilter, soloSheetLists, SOLO_FILTERS } from '../lib/solo-plan.ts'
import { Button } from './ui.jsx'

/** `solo`: the routines Solo can run ({ id, name, today }); `shelf`: the Vitruvian only shelf's classes; `onPick(id)` after close. */
export default function SoloRoutineSheet({ solo, shelf, onPick, close }) {
  const [filter, setFilter] = useState(readSoloFilter)
  const lists = soloSheetLists(solo, shelf)
  const choose = f => { setFilter(f); writeSoloFilter(f) }
  const pick = id => { close(); onPick(id) }
  const label = f => f === 'vitruvian' ? t('Vitruvian only') : t('My routines')
  const item = (id, title, sub) => <button key={`solo-sheet-${id}`} type="button" className="item" onClick={() => pick(id)} data-solo-routine={id}>
    <span className="grow item-open"><span className="tt">{title}</span>{sub ? <span className="sub"> · {sub}</span> : null}</span>
  </button>

  return <div data-solo-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Run a routine')}</h3>
    <div className="row" role="group" aria-label={t('Run a routine')} style={{ gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
      {SOLO_FILTERS.map(f => <Button key={f} size="sm" variant={filter === f ? 'primary' : 'tinted'} aria-pressed={filter === f}
        onClick={() => choose(f)} data-solo-filter={f}>{`${label(f)} · ${lists.counts[f]}`}</Button>)}
    </div>
    {filter === 'vitruvian'
      ? lists.vitruvian.map(g => <section key={`focus-${g.focus}`} aria-label={g.focus} data-solo-focus={g.focus}>
        <h4 className="sec">{g.focus}</h4>
        <div className="list">{g.items.map(c => item(c.id, c.rest))}</div>
      </section>)
      : lists.mine.length ? <div className="list">{lists.mine.map(r => item(r.id, r.name, r.today ? t('Today') : ''))}</div> : null}
    {!lists.counts[filter] && <div className="empty">{t('Nothing here yet.')}</div>}
  </div>
}
