// The Strength check's setup, a sheet on the Vitruvian trainer (MJH Training fork, owner 2026-12-18;
// lib/strength-check.ts). Pick 1 to 3 moves (the last check's, else the defaults), the Echo level the
// test reps run at, and a short note per move on how the machine is set up, so the next check repeats
// it. Start hands the choice to the trainer, which runs it as a Solo routine. Nothing here reaches
// the machine.
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { exerciseNameText } from '../lib/format.js'
import { exOr } from '../lib/exercises.js'
import { shortName } from '../lib/cable-exercises.ts'
import { isOneSided } from '../lib/machine-sides.ts'
import { DEFAULT_MOVES, BOTH_SIDES_MOVES, LEVELS, MAX_MOVES, WARMUP_SETS, WARMUP_REPS, TEST_REPS, machineSets, cleanSetup } from '../lib/strength-check.ts'
import { Button, Segmented, TextField } from './ui.jsx'
import Icon from './Icon.jsx'

// The Echo level names, as the machine's own levels (own keys, with Echo in them: "Hard" alone is a set's effort elsewhere).
const LEVEL_NAMES = { hard: 'Echo Hard', harder: 'Echo Harder', hardest: 'Echo Hardest', epic: 'Echo Epic' }
const nameOf = id => shortName(exerciseNameText(exOr(String(id))))

/**
 * `setup`: lib/strength-check.ts nextSetup() ({ moves, level, ecc, notes }). `person`: { name } when
 * the check is for a client (their sets are kept for them on your account). `onStart({ moves, level,
 * ecc, notes })` after close.
 */
export default function StrengthCheckSetup({ setup, person = null, onStart, close }) {
  const offered = [...new Map([...setup.moves, ...DEFAULT_MOVES, ...BOTH_SIDES_MOVES.map(id => ({ exId: id, oneSided: false }))]
    .map(m => [String(m.exId), { exId: String(m.exId), oneSided: isOneSided(exOr(String(m.exId))) || !!m.oneSided }])).values()]
  const [picked, setPicked] = useState(() => setup.moves.map(m => String(m.exId)).slice(0, MAX_MOVES))
  const [level, setLevel] = useState(setup.level)
  const [notes, setNotes] = useState(() => ({ ...setup.notes }))
  const moves = picked.map(id => offered.find(m => m.exId === id)).filter(Boolean)
  const toggle = id => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : p.length >= MAX_MOVES ? p : [...p, id]))
  const sameAsLast = setup.moves.length > 0 && level === setup.level
  const start = () => {
    if (!moves.length) return
    close()
    const kept = {}
    for (const m of moves) { const s = cleanSetup(notes[m.exId]); if (s) kept[m.exId] = s }
    onStart({ moves, level, ecc: setup.ecc, notes: kept })
  }
  return <div className="sc-setup" data-sc-setup-sheet>
    <h3 style={{ marginBottom: 4 }}>{person ? t('Strength check for {0}', person.name) : t('Strength check')}</h3>
    <p className="sub" style={{ marginTop: 0 }}>{t('The same every time, so checks compare: {0} light warm-up sets of {1} reps, then {2} all-out reps per side at one Echo level.', WARMUP_SETS, WARMUP_REPS, TEST_REPS)}</p>

    <h4 className="sec">{t('Moves (up to {0})', MAX_MOVES)}</h4>
    <div className="list" data-sc-moves>
      {offered.map(m => {
        const on = picked.includes(m.exId)
        return <button key={m.exId} type="button" className="item" aria-pressed={on} onClick={() => toggle(m.exId)} data-sc-move-pick={m.exId}
          disabled={!on && picked.length >= MAX_MOVES}>
          <Icon name={on ? 'checkCircle' : 'plus'} />
          <span className="grow"><span className="tt">{nameOf(m.exId)}</span><span className="sub"> · {m.oneSided ? t('Each side') : t('Both cables, left against right')}</span></span>
        </button>
      })}
    </div>

    <h4 className="sec">{t('Echo level for the test')}</h4>
    <Segmented of={t('Echo level for the test')} value={level} onChange={setLevel} options={LEVELS.map(l => ({ value: l, label: t(LEVEL_NAMES[l]) }))} />
    <p className="sub">{sameAsLast ? t('The same level as last time.') : setup.moves.length ? t('Not the level of the last check, so the two will not be compared.') : t('Keep this level for every check.')}</p>

    {moves.length > 0 && <>
      <h4 className="sec">{t('Setup notes')}</h4>
      {moves.map(m => <label key={m.exId} className="sc-note-f" style={{ display: 'block', marginBottom: 8 }}>
        <span className="sub">{nameOf(m.exId)}</span>
        <TextField value={notes[m.exId] || ''} maxLength={120} placeholder={t('Seat, strap, stance, where your feet go')}
          onChange={e => setNotes(n => ({ ...n, [m.exId]: e.target.value }))} data-sc-note={m.exId} />
      </label>)}
    </>}

    <p className="sub">{t('{0} sets on the machine, each starting with its 3 Form check reps.', machineSets(moves))}</p>
    <Button variant="primary" icon="dumbbell" onClick={start} disabled={!moves.length} data-sc-go>{t('Start the check')}</Button>
  </div>
}
