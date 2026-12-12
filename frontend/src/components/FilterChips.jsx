// One row of filter chips with counts (MJH Training fork): the cable picker's target areas and
// attachments, and the Vitruvian only shelf's focus and length. `chips`: [{ key, count }], 'all'
// first; `labelOf(key)` its words. `attr` names the data attributes (data-<attr>-chips on the row,
// data-<attr>-chip on each chip, data-<attr>-count on its count), `value` the row's own.

/** `picked`: the chip on; `onPick(key)`; `label`: the row's name for screen readers. */
export default function FilterChips({ chips, picked, onPick, labelOf, label, attr, value = '' }) {
  if (!chips?.length) return null
  return <div className="chips cxp-chips" role="group" aria-label={label} {...{ [`data-${attr}-chips`]: value }}>
    {chips.map(c => <button key={c.key} type="button" className={'chip nocap' + (c.key === picked ? ' on' : '')}
      aria-pressed={c.key === picked} onClick={() => onPick(c.key)} {...{ [`data-${attr}-chip`]: c.key }}>
      {labelOf(c.key)} <span className="dim" {...{ [`data-${attr}-count`]: '' }}>{c.count}</span>
    </button>)}
  </div>
}
