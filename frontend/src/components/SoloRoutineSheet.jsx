// Solo's "Run a routine…" sheet on the Vitruvian trainer (MJH Training fork). Two chips at the top
// (owner, 2026-12-11): Vitruvian only, the shelf's workouts by focus, and My routines, your own. The
// last chip is kept (lib/solo-plan.ts soloSheetLists, readSoloFilter). One tap picks and closes.
// Vitruvian only has its own sticky bar (owner, 2026-12-11: "a small filter on the top of the
// Vitruvian routines for the grouping, like you did for the body parts"): a search and the cable
// picker's chip rows, by focus and by length, each with its count (shelfChips). The search narrows
// within the chips picked; both are kept while the sheet is open.
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { readSoloFilter, writeSoloFilter, soloSheetLists, SOLO_FILTERS, shelfChips, filterShelf, searchShelf, SHELF_ALL } from '../lib/solo-plan.ts'
import { Button, SearchField } from './ui.jsx'
import FilterChips from './FilterChips.jsx'

/** `solo`: the routines Solo can run ({ id, name, today }); `shelf`: the Vitruvian only shelf's classes; `onPick(id)` after close. */
export default function SoloRoutineSheet({ solo, shelf, onPick, close }) {
  const [filter, setFilter] = useState(readSoloFilter)
  const [q, setQ] = useState('')
  const [pick, setPick] = useState(SHELF_ALL)
  const lists = soloSheetLists(solo, shelf)
  const choose = f => { setFilter(f); writeSoloFilter(f) }
  const pickRoutine = id => { close(); onPick(id) }
  const label = f => f === 'vitruvian' ? t('Vitruvian only') : t('My routines')
  const item = (id, title, sub) => <button key={`solo-sheet-${id}`} type="button" className="item" onClick={() => pickRoutine(id)} data-solo-routine={id}>
    <span className="grow item-open"><span className="tt">{title}</span>{sub ? <span className="sub"> · {sub}</span> : null}</span>
  </button>

  const shelfAll = lists.vitruvian.flatMap(g => g.items)
  const found = searchShelf(shelfAll, q)
  const chips = shelfChips(shelfAll, found, pick)
  const keep = new Set(filterShelf(found, pick).map(c => c.id))
  const groups = lists.vitruvian.map(g => ({ ...g, items: g.items.filter(c => keep.has(c.id)) })).filter(g => g.items.length)
  const vitruvian = filter === 'vitruvian'

  return <div data-solo-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Run a routine')}</h3>
    <div className="row" role="group" aria-label={t('Run a routine')} style={{ gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
      {SOLO_FILTERS.map(f => <Button key={f} size="sm" variant={filter === f ? 'primary' : 'tinted'} aria-pressed={filter === f}
        onClick={() => choose(f)} data-solo-filter={f}>{`${label(f)} · ${lists.counts[f]}`}</Button>)}
    </div>
    {vitruvian && lists.counts.vitruvian > 0 && <div className="picker-search cxp-bar" data-shelf-bar>
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')}
        placeholder={t('Search Vitruvian workouts')} aria-label={t('Search Vitruvian workouts')} data-shelf-search />
      <FilterChips chips={chips.focus} picked={pick.focus} onPick={k => setPick(p => ({ ...p, focus: k }))}
        labelOf={k => k === 'all' ? t('All') : k} label={t('Focus')} attr="shelf-focus" />
      <FilterChips chips={chips.minutes} picked={pick.minutes} onPick={k => setPick(p => ({ ...p, minutes: k }))}
        labelOf={k => k === 'all' ? t('All') : t('{0} min', k)} label={t('Duration')} attr="shelf-minutes" />
    </div>}
    {vitruvian
      ? groups.map(g => <section key={`focus-${g.focus}`} aria-label={g.focus} data-solo-focus={g.focus}>
        <h4 className="sec">{g.focus}</h4>
        <div className="list">{g.items.map(c => item(c.id, c.rest))}</div>
      </section>)
      : lists.mine.length ? <div className="list">{lists.mine.map(r => item(r.id, r.name, r.today ? t('Today') : ''))}</div> : null}
    {!lists.counts[filter] && <div className="empty">{t('Nothing here yet.')}</div>}
    {vitruvian && lists.counts.vitruvian > 0 && !groups.length && <div className="empty" data-shelf-none>{t('No class matches that.')}</div>}
  </div>
}
