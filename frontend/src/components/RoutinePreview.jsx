// A routine, before it starts (MJH Training fork, owner 2026-12-17: "preview the workout before
// starting it, seeing the movements, the reps, etc"). Both modes, everywhere a routine is picked:
// every movement in order with its sets and reps or time, the Vitruvian load (kg per cable, and the
// weight it is logged as, twice that), tempo, rest and the notes; circuits, intervals and supersets
// as one block with their rounds. The buttons at the foot are the caller's (Start, Start on the
// Vitruvian, Train together…). Large type, every line wraps: nothing is squeezed into one row.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { exerciseNameText } from '../lib/format.js'
import { cleanCircuit } from '../lib/circuit.js'
import { nameWithoutRounds } from '../lib/circuit-copy.js'
import { routineEntries, exerciseTiming, groupTiming, sessionSummary, isGroup } from '../lib/session-timing.js'
import { supersetUnits } from '../lib/history.js'
import { restSecFor } from '../lib/supersetFlow.js'
import { fmtDuration } from '../lib/duration.js'
import { blocksOf, routineTags, isMachineSlot } from '../lib/routine-tags.js'
import { Button } from './ui.jsx'
import { tagLine, exInfoOf, openTagsSheet } from './RoutineFinder.jsx'
import { formatsOf } from '../lib/routine-format.ts'

// The machine's modes by their names on the machine (as the trainer shows them).
const MODE_NAMES = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', tutBeast: 'TUT Beast', eccentricOnly: 'Eccentric', echo: 'Echo' }
const LEVEL_NAMES = { hard: 'Hard', harder: 'Harder', hardest: 'Hardest', epic: 'Epic' }
const kgText = n => String(Math.round(Number(n) * 10) / 10)

/** How much: "3 × 10", "2 × 40 s", per side; reps as a range when the slot has one. */
export function amountOf(e) {
  const sets = Array.isArray(e?.sets) ? e.sets.length : Number(e?.sets) || 1
  const timed = e?.mode === 'time' || (Number(e?.sec) > 0 && !Number(e?.reps))
  const reps = Array.isArray(e?.reps) ? e.reps.length : Number(e?.reps) || 0
  const range = Number(e?.repsMin) > 0 && Number(e?.repsMax) > Number(e?.repsMin) ? `${e.repsMin}–${e.repsMax}` : reps ? String(reps) : ''
  const each = timed ? t('{0} × {1} s', sets, Number(e.sec) || 30) : range ? t('{0} × {1}', sets, range) : t('{0} sets', sets)
  return e?.side ? `${each} · ${t('per side')}` : each
}

/** The machine's settings on a slot, in words, or ''. The logged weight is both cables: twice the per-cable load. */
export function machineOf(e) {
  if (!isMachineSlot(e)) return ''
  const v = e.vitruvian
  const mode = MODE_NAMES[v.mode] || v.mode
  if (v.mode === 'echo') return [mode, LEVEL_NAMES[v.echoLevel] || '', v.reps ? t('{0} reps', v.reps) : ''].filter(Boolean).join(' · ')
  const kg = Number(v.kgPerCable)
  return [mode, kg > 0 ? `${kgText(kg)} ${t('kg per cable')}` : '', kg > 0 ? t('Logged as {0} kg', kgText(kg * 2)) : '', v.reps ? t('{0} reps', v.reps) : ''].filter(Boolean).join(' · ')
}

/** A block's heading: its name, and how it runs ("Intervals · 40 s on, 20 s off · 2 rounds"). */
function blockHead(b) {
  const c = b.sg ? cleanCircuit(b.slots[0]?.sgCircuit) : null
  const how = !c ? (b.slots.length > 1 ? t('Superset') : '')
    : c.mode === 'intervals' ? [t('Intervals'), t('{0} s on, {1} s off', c.work, c.rest), t('{0} rounds', c.rounds)].join(' · ')
      : c.mode === 'circuit' ? [t('Circuit'), t('{0} rounds', c.rounds)].join(' · ')
        : c.mode === 'amrap' ? `AMRAP · ${fmtDuration(c.cap)}`
          : c.mode === 'emom' ? `EMOM · ${c.count} × ${fmtDuration(c.every)}` : ''
  const after = c && c.after > 0 ? `${t('Rest')} ${fmtDuration(c.after)}` : ''
  return { name: c ? nameWithoutRounds(b.name, c) : b.name, how, after }
}

/**
 * The preview. `rt`: the routine; `actions`: [{ label, icon, variant, onClick, attr }] at the foot;
 * `canTag`: the routine is yours to tag (its own tags, stored on it).
 */
export function RoutinePreview({ rt, actions = [], canTag = true }) {
  const customEx = useStore(s => s.S.customEx)
  const live = useStore(s => (s.S.routines || []).find(r => r && String(r.id) === String(rt?.id))) || rt
  if (!live) return null
  const restSec = useStore(s => s.S.restSec)
  const tags = routineTags(live, exInfoOf(customEx))
  const blocks = blocksOf(live)
  // How long between sets, sides and rounds (owner, 2026-12-19), as the workout screen will time
  // them (lib/session-timing.js). The minutes are already in the tag line above.
  const entries = routineEntries(live.ex)
  const units = supersetUnits(entries)
  const summary = entries.length ? sessionSummary(entries, units, restSec) : ''
  return <div className="rp" data-routine-preview={live.id}>
    <style>{PREVIEW_CSS}</style>
    <h3 className="rp-name">{live.name}</h3>
    <div className="rp-tags" data-preview-tags>
      <span>{tagLine(tags, formatsOf(live))}</span>
      {canTag && <Button size="sm" variant="ghost" onClick={() => openTagsSheet(live)} data-edit-tags>{t('Change tags')}</Button>}
    </div>
    {summary && <div className="rp-sum" data-preview-summary>{summary}</div>}
    {!blocks.length && <p className="sub">{t('No exercises in it yet. You can add them once it runs.')}</p>}
    <ol className="rp-blocks" aria-label={t('In this workout')}>
      {blocks.map((b, bi) => {
        const h = blockHead(b)
        const grouped = b.slots.length > 1 || !!b.sg
        // blocksOf and supersetUnits walk the same slots, so a block's first index finds its unit.
        const unit = units.find(u => u[0] === entryIndex(live.ex, b.idx[0])) || []
        const inGroup = unit.length > 0 && isGroup(entries, unit)
        const gLine = inGroup ? groupTiming(entries, unit, restSec) : ''
        return <li key={bi} className={'rp-block' + (grouped ? ' grouped' : '')} data-preview-block={bi}>
          {grouped && (h.name || h.how) && <div className="rp-bhead">
            {h.name && <b>{h.name}</b>}{h.how && <span className="rp-how" data-block-how>{h.how}</span>}
          </div>}
          {gLine && <div className="rp-timing" data-block-timing>{gLine}</div>}
          <ol className="rp-slots">
            {b.slots.map((e, i) => {
              const machine = machineOf(e)
              const k = entryIndex(live.ex, b.idx[i])
              const timing = k < 0 ? '' : inGroup
                ? exerciseTiming(entries, k, restSec, { inGroup: true, groupRest: restSecFor(entries, unit, restSec) })
                : exerciseTiming(entries, k, restSec)
              const tempo = e.tempo ? t('Tempo {0}', String(e.tempo)) : ''
              return <li key={b.idx[i]} className="rp-slot" data-preview-slot={b.idx[i]}>
                <div className="rp-ex">{exerciseNameText(exOr(String(e.id)))}</div>
                <div className="rp-amount" data-amount>{[amountOf(e), tempo].filter(Boolean).join(' · ')}</div>
                {timing && <div className="rp-timing" data-slot-timing>{timing}</div>}
                {machine && <div className="rp-machine" data-machine>{machine}</div>}
                {e.note && <div className="rp-note">{e.note}</div>}
              </li>
            })}
          </ol>
          {h.after && <div className="rp-after sub">{h.after}</div>}
        </li>
      })}
    </ol>
    <div className="rp-actions">
      {actions.map((a, i) => <Button key={i} variant={a.variant || (i ? 'tinted' : 'primary')} icon={a.icon} onClick={a.onClick} {...(a.attr ? { [`data-${a.attr}`]: '' } : {})}>{a.label}</Button>)}
    </div>
  </div>
}

/** Where slot `i` of `ex` (holes included, as blocksOf counts) sits among the slots that are there. */
function entryIndex(ex, i) {
  const list = Array.isArray(ex) ? ex : []
  if (!list[i]) return -1
  let n = 0
  for (let j = 0; j < i; j++) if (list[j]) n++
  return n
}

/** The preview in a sheet. `actions(close)` builds the buttons with the sheet's close. */
export function previewRoutine(rt, actions = () => [], opts = {}) {
  useUI.getState().openSheet(close => <RoutinePreview rt={rt} actions={actions(close)} {...opts} />)
}

const PREVIEW_CSS = `
.rp-name { margin: 0 0 4px; font-size: 22px; line-height: 1.25; overflow-wrap: anywhere; }
.rp-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; color: var(--label-2); font-size: 16px; margin-bottom: 10px; }
.rp-blocks, .rp-slots { list-style: none; margin: 0; padding: 0; }
.rp-block { margin: 0 0 12px; }
.rp-block.grouped { border-inline-start: 3px solid var(--acc); padding-inline-start: 12px; }
.rp-bhead { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; font-size: 17px; margin-bottom: 4px; }
.rp-how { color: var(--label-2); font-size: 15px; }
.rp-slot { padding: 8px 0; border-top: 1px solid var(--line, rgba(127,127,127,.2)); }
.rp-slot:first-child { border-top: 0; }
.rp-ex { font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.rp-amount { font-size: 17px; line-height: 1.35; overflow-wrap: anywhere; }
.rp-machine { font-size: 16px; color: var(--acc); line-height: 1.35; overflow-wrap: anywhere; }
.rp-note { font-size: 15px; color: var(--label-2); line-height: 1.4; margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere; }
.rp-after { margin-top: 4px; }
.rp-sum { font-size: 16px; color: var(--label-2); line-height: 1.4; margin-bottom: 10px; overflow-wrap: anywhere; }
.rp-timing { font-size: 15px; color: var(--label-2); line-height: 1.4; overflow-wrap: anywhere; }
.rp-actions { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
`
