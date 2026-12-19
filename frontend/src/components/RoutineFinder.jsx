// Finding a routine (MJH Training fork, owner 2026-12-17): a search box and chip rows (Format, Time,
// Focus, Where, and for a coach Collection) over the routines, in groups with a header each (a person,
// Your own, Vitruvian workouts, Classes, Functional Ashtanga) that open and close. Nothing narrowed:
// only the headers, with their counts (and the groups of the people picked, open). A search or a
// chip: the groups open, a few results each. The same picker serves Home's "Find a routine", the
// Vitruvian trainer's "Run a routine…" and Train Together's circuit; lib/routine-finder.js decides.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { exerciseNameText } from '../lib/format.js'
import { TIME_BUCKETS, routineTags, cleanOwnTags } from '../lib/routine-tags.js'
import { catalogue, filterItems, chipRows, groupItems, narrowed, NO_PICK, ALL, FOCUS_CHIPS, WHERE_CHIPS } from '../lib/routine-finder.js'
import { Button, SearchField } from './ui.jsx'
import FilterChips from './FilterChips.jsx'
import Icon from './Icon.jsx'
import { TYPES, EQUIPMENT, inferType, inferEquipment, peopleOf } from '../lib/routine-meta.ts'
import { cleanRoster } from '../lib/coach-roster.js'

export const FOCUS_LABEL = { upper: () => t('Upper body'), lower: () => t('Lower'), push: () => t('Push'), pull: () => t('Pull'), legs: () => t('Legs'), full: () => t('Full body') }
export const WHERE_LABEL = { studio: () => t('Studio'), home: () => t('At home'), gym: () => t('Gym'), vitruvian: () => t('Vitruvian only') }
export const COLLECTION_LABEL = { members: () => t('Members'), classes: () => t('Classes'), fa: () => t('Functional Ashtanga'), own: () => t('Your own') }
export const TYPE_LABEL = { fa: () => t('Functional Ashtanga'), vitruvian: () => t('Vitruvian'), circuit: () => t('Circuit'), strength: () => t('Strength'), group: () => t('Small group'), other: () => t('Other') }
export const EQUIPMENT_LABEL = { vitruvian: () => t('Vitruvian only'), row: () => t('Rower only'), kbdb: () => t('Kettlebells or dumbbells'), bodyweight: () => t('Body weight only'), mix: () => t('Mix and match') }
/** How a routine runs (lib/routine-format.ts), for its chips and its line. */
export const FORMAT_LABEL = { straight: () => t('Straight sets'), superset: () => t('Supersets'), circuit: () => t('Circuit'), intervals: () => t('Intervals') }
/** "Supersets", "Straight sets + Circuit": the formats a routine holds; three or more are "Mixed formats". */
export function formatLine(formats) {
  const list = (Array.isArray(formats) ? formats : []).map(f => FORMAT_LABEL[f]?.()).filter(Boolean)
  return list.length > 2 ? t('Mixed formats') : list.join(' + ')
}
const GROUP_LABEL = { own: () => t('Your own'), vitruvian: () => t('Vitruvian workouts'), classes: () => t('Classes'), fa: () => t('Functional Ashtanga'), app: () => t('Built into the app') }

/** The exercise lookup the tags read: the library's entry, else your own exercise from `customEx`. */
export function exInfoOf(customEx) {
  const own = new Map((Array.isArray(customEx) ? customEx : []).map(c => [String(c?.id), c]))
  return id => { const e = exOr(id); return e && !e.missing ? e : own.get(String(id)) || null }
}

/**
 * "Supersets · 46 min · Lower · Studio": how it runs (when `formats` is given, lib/routine-format.ts),
 * then the tags (focus: the first two; where: all).
 */
export function tagLine(tags, formats = null) {
  const focus = tags.focus.filter(f => !(f === 'legs' && tags.focus.includes('lower'))).filter(f => !(f === 'upper' && (tags.focus.includes('push') || tags.focus.includes('pull'))))
  return [formatLine(formats), t('{0} min', tags.minutes), ...focus.slice(0, 2).map(f => FOCUS_LABEL[f]?.() || f), ...tags.where.map(w => WHERE_LABEL[w]?.() || w)].filter(Boolean).join(' · ')
}

/** The catalogue of `routines` for this profile, kept while they do not change. */
export function useCatalogue(routines, ctx) {
  const customEx = useStore(s => s.S.customEx)
  const key = `${ctx.coach ? 1 : 0}|${(ctx.people || []).join('\n')}`
  return useMemo(() => catalogue(routines, exInfoOf(customEx), ctx, id => exerciseNameText(exOr(id))), [routines, customEx, key])
}

/** How many results show before "Show more", when narrowed. */
const SHOW = 30

/**
 * The picker. `items`: the catalogue (or part of it); `onOpen(item)`: a result tapped;
 * `row(item, title, sub)`: a result of your own (Train Together's radio rows); `collections`: the
 * Collection chips (a coach); `first`: names of people picked, their groups first and open;
 * `barFrom`: below this many routines, a plain list without search or chips; `attr`: the data
 * attribute each default row carries (`data-<attr>="<id>"`).
 */
export function RoutineFinder({ items, onOpen, row = null, collections = false, first = [], barFrom = 8, attr = 'finder-routine', placeholder }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState(NO_PICK)
  const [opened, setOpened] = useState(() => new Set())
  const [more, setMore] = useState(false)
  const bar = items.length >= barFrom
  const found = bar ? filterItems(items, q, pick) : items
  const narrow = narrowed(q, pick)
  const chips = bar ? chipRows(items, q, pick, { collections }) : null
  const groups = groupItems(found, { first })
  const lowerFirst = first.map(n => String(n).toLowerCase())
  const isOpen = g => !bar || narrow || groups.length === 1 || opened.has(g.key) || (g.person && lowerFirst.includes(g.person.toLowerCase()))
  const toggle = key => setOpened(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n })
  // Under its person's or the shelf's header, a name without the part the header already says.
  const titleOf = it => (it.person ? it.name.split(' · ').slice(1).join(' · ') || it.name
    : it.group === 'vitruvian' ? it.name.replace(/^Vitruvian · /, '') : it.name)
  const draw = it => (row ? row(it, titleOf(it), tagLine(it.tags, it.formats))
    : <button key={it.id} type="button" className="item rf-item" onClick={() => onOpen?.(it)} {...{ [`data-${attr}`]: it.id }}>
      <span className="grow item-open"><span className="tt">{titleOf(it)}</span><span className="ss">{tagLine(it.tags, it.formats)}</span></span>
      <Icon name="chevronRight" className="chev" />
    </button>)
  let budget = narrow && !more ? SHOW : Infinity
  const shownGroups = groups.map(g => {
    if (!isOpen(g)) return { ...g, shown: [] }
    const shown = g.items.slice(0, Math.max(0, budget))
    budget -= shown.length
    return { ...g, shown }
  })
  const cut = narrow && !more && found.length > SHOW
  const set = (k, v) => { setPick(p => ({ ...p, [k]: v })); setMore(false) }
  return <div className="rf" data-routine-finder>
    <style>{FINDER_CSS}</style>
    {bar && <div className="picker-search cxp-bar rf-bar" data-finder-bar>
      <SearchField value={q} onChange={e => { setQ(e.target.value); setMore(false) }} onClear={() => setQ('')}
        placeholder={placeholder || t('Search routines or exercises')} aria-label={placeholder || t('Search routines or exercises')} data-finder-search />
      <FilterChips chips={chips.format} picked={pick.format} onPick={k => set('format', k)} labelOf={k => k === ALL ? t('All') : FORMAT_LABEL[k]?.() || k} label={t('Format')} attr="finder-format" />
      <FilterChips chips={chips.time} picked={String(pick.time)} onPick={k => set('time', k)} labelOf={k => k === ALL ? t('All') : t('{0} min', k)} label={t('Time')} attr="finder-time" />
      <FilterChips chips={chips.focus} picked={pick.focus} onPick={k => set('focus', k)} labelOf={k => k === ALL ? t('All') : FOCUS_LABEL[k]?.() || k} label={t('Focus')} attr="finder-focus" />
      <FilterChips chips={chips.where} picked={pick.where} onPick={k => set('where', k)} labelOf={k => k === ALL ? t('All') : WHERE_LABEL[k]?.() || k} label={t('Where')} attr="finder-where" />
      <FilterChips chips={chips.collection} picked={pick.collection} onPick={k => set('collection', k)} labelOf={k => k === ALL ? t('All') : COLLECTION_LABEL[k]?.() || k} label={t('Collection')} attr="finder-collection" />
    </div>}
    {shownGroups.map(g => {
      const label = g.person || GROUP_LABEL[g.key]?.() || g.key
      const open = isOpen(g)
      return <section key={g.key} className="rf-group" aria-label={label} data-finder-group={g.person || g.key}>
        {(bar && groups.length > 1) ? <button type="button" className="rf-head" aria-expanded={open} onClick={() => toggle(g.key)} data-finder-head={g.person || g.key}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} /><span className="rf-hname">{label}</span><span className="dim">{g.items.length}</span>
        </button> : groups.length > 1 ? <h4 className="sec">{label}</h4> : null}
        {g.shown.length > 0 && <div className="list">{g.shown.map(draw)}</div>}
      </section>
    })}
    {cut && <Button size="sm" variant="ghost" onClick={() => setMore(true)} data-finder-more>{t('Show more')}</Button>}
    {!found.length && <div className="empty" data-finder-none>{items.length ? t('Nothing matches that.') : t('Nothing here yet.')}</div>}
  </div>
}

/** Change a routine's tags by hand (stored on the routine as `tags`), or go back to the worked-out ones. */
function TagsSheet({ rt, close }) {
  const update = useStore(s => s.update)
  const customEx = useStore(s => s.S.customEx)
  const auto = routineTags({ ...rt, tags: null }, exInfoOf(customEx))
  const own = cleanOwnTags(rt.tags) || {}
  const [minutes, setMinutes] = useState(own.minutes || null)
  const [focus, setFocus] = useState(own.focus || null)
  const [where, setWhere] = useState(own.where || null)
  const shownFocus = focus || auto.focus, shownWhere = where || auto.where
  // What it is, what it needs and who it is for (lib/routine-meta.ts): plain fields of the routine.
  const roster = useStore(s => s.S.coachPeople)
  const members = cleanRoster(roster).filter(p => p.kind === 'member')
  const exInfo = exInfoOf(customEx)
  const autoType = inferType(rt, exInfo), autoEq = inferEquipment(rt, exInfo)
  const [type, setType] = useState(TYPES.includes(rt.type) ? rt.type : null)
  const [equipment, setEquipment] = useState(EQUIPMENT.includes(rt.equipment) ? rt.equipment : null)
  const [people, setPeople] = useState(() => peopleOf(rt, members).map(p => p.id))
  const peopleBefore = peopleOf(rt, members).map(p => p.id)
  const flip = (list, v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const save = tags => {
    update(st => {
      const r = (st.routines || []).find(x => x && String(x.id) === String(rt.id))
      if (!r) return
      const clean = cleanOwnTags(tags)
      if (clean) r.tags = clean; else delete r.tags
      if (tags && type && type !== autoType) r.type = type; else if ('type' in r) delete r.type
      if (tags && equipment && equipment !== autoEq) r.equipment = equipment; else if ('equipment' in r) delete r.equipment
      // People only when changed here: a routine named for someone keeps reading its name.
      if (tags && JSON.stringify(people) !== JSON.stringify(peopleBefore)) r.people = people
    })
    close()
  }
  const chip = (on, label, onClick, a) => <button key={a} type="button" className={'chip nocap' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick} data-tag-chip={a}>{label}</button>
  return <div data-tags-sheet>
    <h3 style={{ marginBottom: 4 }}>{t('Change tags')}</h3>
    <p className="sub" style={{ marginTop: 0 }}>{rt.name}</p>
    <h4 className="sec">{t('Type')}</h4>
    <div className="chips fit">{TYPES.map(x => chip((type || autoType) === x, TYPE_LABEL[x](), () => setType(x), `type-${x}`))}</div>
    <h4 className="sec">{t('Equipment')}</h4>
    <div className="chips fit">{EQUIPMENT.map(x => chip((equipment || autoEq) === x, EQUIPMENT_LABEL[x](), () => setEquipment(x), `equipment-${x}`))}</div>
    {members.length > 0 && <>
      <h4 className="sec">{t('For')}</h4>
      <div className="chips fit">{members.map(p => chip(people.includes(p.id), p.name, () => setPeople(flip(people, p.id)), `person-${p.id}`))}</div>
    </>}
    <h4 className="sec">{t('Time')}</h4>
    <div className="chips fit">{TIME_BUCKETS.map(m => chip((minutes || auto.bucket) === m, t('{0} min', m), () => setMinutes(m), `time-${m}`))}</div>
    <h4 className="sec">{t('Focus')}</h4>
    <div className="chips fit">{FOCUS_CHIPS.map(f => chip(shownFocus.includes(f), FOCUS_LABEL[f](), () => setFocus(flip(shownFocus, f)), `focus-${f}`))}</div>
    <h4 className="sec">{t('Where')}</h4>
    <div className="chips fit">{WHERE_CHIPS.map(w => chip(shownWhere.includes(w), WHERE_LABEL[w](), () => setWhere(flip(shownWhere, w)), `where-${w}`))}</div>
    <div className="rp-actions" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
      <Button variant="primary" onClick={() => save({ minutes: minutes || undefined, focus: focus || undefined, where: where || undefined })} data-tags-save>{t('Save')}</Button>
      {(rt.tags || rt.type || rt.equipment) && <Button variant="ghost" onClick={() => save(null)} data-tags-auto>{t('Use the tags worked out for it')}</Button>}
    </div>
  </div>
}
export const openTagsSheet = rt => useUI.getState().openSheet(close => <TagsSheet rt={rt} close={close} />)

const FINDER_CSS = `
.rf-bar { margin-bottom: 8px; }
.rf-head { display: flex; align-items: center; gap: 8px; width: 100%; background: none; border: 0; color: inherit; font: inherit; font-size: 17px; font-weight: 700; padding: 12px 4px; min-height: 44px; text-align: start; }
.rf-hname { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.rf-item .tt { white-space: normal; overflow-wrap: anywhere; }
.rf-item .ss { display: block; white-space: normal; }
`
