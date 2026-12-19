// Solo's "Run a routine…" sheet on the Vitruvian trainer (MJH Training fork). Two chips at the top
// (owner, 2026-12-11): Vitruvian only, the shelf's workouts by focus, and My routines, your own. The
// last chip is kept (lib/solo-plan.ts soloSheetLists, readSoloFilter). One tap picks and closes.
// Vitruvian only has its own sticky bar (owner, 2026-12-11: "a small filter on the top of the
// Vitruvian routines for the grouping, like you did for the body parts"): a search and the cable
// picker's chip rows, by focus and by length, each with its count (shelfChips). The search narrows
// within the chips picked; both are kept while the sheet is open.
// My routines (owner, 2026-12-17: some 250 routines in one list, a client's sessions not to be found)
// is the shared picker (components/RoutineFinder.jsx): search, Time / Focus / Where chips, groups by
// person and collection; today's first. Each row runs on one tap, and its eye opens the preview
// with Run at its foot. Training mode lists only your own (no members, no classes).
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { readSoloFilter, writeSoloFilter, soloSheetLists, SOLO_FILTERS, shelfChips, filterShelf, searchShelf, SHELF_ALL } from '../lib/solo-plan.ts'
import { Button, SearchField } from './ui.jsx'
import FilterChips from './FilterChips.jsx'
import Icon from './Icon.jsx'
import { RoutineFinder, useCatalogue, tagLine } from './RoutineFinder.jsx'
import { previewRoutine } from './RoutinePreview.jsx'
import { ownOnly } from '../lib/routine-finder.js'

/**
 * `solo`: the routines Solo can run ({ id, name, today }); `shelf`: the Vitruvian only shelf's classes;
 * `onPick(id)` after close. `routines`: the profile's routines (for the tags and the preview);
 * `ctx`: { coach, ownName, people } for the groups; `training`: Training mode, your own only.
 */
export default function SoloRoutineSheet({ solo, shelf, onPick, close, routines = [], ctx = {}, training = false }) {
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
      : lists.mine.length ? <MineList mine={lists.mine} routines={routines} ctx={ctx} training={training} onRun={pickRoutine} /> : null}
    {!lists.counts[filter] && <div className="empty">{t('Nothing here yet.')}</div>}
    {vitruvian && lists.counts.vitruvian > 0 && !groups.length && <div className="empty" data-shelf-none>{t('No class matches that.')}</div>}
  </div>
}

/** My routines: today's first, then the picker over the rest. */
function MineList({ mine, routines, ctx, training, onRun }) {
  const ids = new Set(mine.map(r => r.id))
  const rts = (routines || []).filter(r => r && ids.has(String(r.id)))
  const all = useCatalogue(rts, ctx)
  const items = training ? ownOnly(all) : all
  const today = mine.filter(r => r.today)
  const preview = rt => previewRoutine(rt, c => [{ label: t('Run this routine'), icon: 'play', attr: 'preview-run', onClick: () => { c(); onRun(String(rt.id)) } }])
  const row = (id, title, sub) => <div key={`solo-sheet-${id}`} className="rf-run">
    <button type="button" className="item" onClick={() => onRun(id)} data-solo-routine={id}>
      <span className="grow item-open"><span className="tt">{title}</span>{sub ? <span className="ss">{sub}</span> : null}</span>
    </button>
    <button type="button" className="iconbtn rf-eye" aria-label={t('Preview {0}', title)} data-solo-preview={id}
      onClick={() => { const rt = rts.find(r => String(r.id) === id); if (rt) preview(rt) }}><Icon name="list" /></button>
  </div>
  const todayIds = new Set(today.map(r => r.id))
  return <>
    {today.length > 0 && <div className="list" data-solo-today>{today.map(r => row(r.id, r.name, t('Today')))}</div>}
    <RoutineFinder items={items.filter(it => !todayIds.has(it.id))} collections={!!ctx.coach && !training}
      row={(it, title) => row(it.id, title, tagLine(it.tags, it.formats))} />
    <style>{`.rf-run { display: flex; align-items: stretch; } .rf-run .item { flex: 1; min-width: 0; } .rf-run .tt { white-space: normal; overflow-wrap: anywhere; } .rf-run .ss { display: block; white-space: normal; } .rf-eye { align-self: center; min-width: 44px; min-height: 44px; }`}</style>
  </>
}
