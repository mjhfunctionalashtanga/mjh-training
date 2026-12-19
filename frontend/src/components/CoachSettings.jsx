// Coach settings (MJH Training fork, owner 2026-12-18): the gear on Coach mode's Home. After a
// session the coach found adding a client buried in Settings → Admin. So the coach's own things sit
// one tap from Coach mode:
//
// 2026-12-19 (owner): Add a client, Members and the trainer dashboard moved onto Coach mode's Home;
// this sheet keeps only the coaching defaults below. History:
//   Add a client: the SAME "New client" sheet as Admin (components/AdminNewClient.jsx: a plan from
//     your routines or a file, then the link, QR code and card to print). Admins only, as in Admin
//     (it posts to /api/admin/invites/client). Admin keeps its button too.
//   Members: the roster sheet of Coach mode (people, their weekly days).
//   Trainer dashboard: /trainer, when this account is a trainer or a lead (as in Settings).
//   Coaching defaults (the Vitruvian build): the coaching cues (S.vitCoachCues, the same setting as
//     in the trainer), the sides on one-sided exercises (S.vitSidesMode, lib/sides-mode.ts) and
//     saying what is next before each exercise (S.vitSpeakUpNext, lib/up-next.ts).
// Both settings sync like any other (one plain setting each).
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { coachCuesSetting, sidesModeOf } from '../lib/sides-mode.ts'
import { speakUpNextOf } from '../lib/up-next.ts'
import { Row, Section, Segmented } from './ui.jsx'

const ui = () => useUI.getState()
const vitruvianBuild = () => import.meta.env.VITE_VITRUVIAN === '1'

/** Admin's New client sheet, loaded on the tap (it brings the QR code and the plan file reader). */
export async function openNewClient() {
  const { NewClientSheet } = await import('./AdminNewClient.jsx')
  ui().openSheet(close => <NewClientSheet close={close} />, { locked: true })
}

function CoachSettingsSheet() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const cues = coachCuesSetting(S)
  const sides = sidesModeOf(S)
  const sideOptions = [{ value: 'both', label: t('Both sides, then switch') }, { value: 'alternate', label: t('Alternate by side') }, { value: 'programmed', label: t('As programmed') }]
  return <div data-coach-settings-sheet>
    <h3 style={{ marginBottom: 10 }}>{t('Coach settings')}</h3>
    {vitruvianBuild() && <Section title={t('Coaching defaults')} footer={t('Training together on a one-sided exercise: each person does both sides before the next person, or everyone does one side, then everyone the other.')}>
      <div className="cs-pad" data-coach-defaults>
        <div className="cs-label">{t('Coaching cues')}</div>
        <Segmented options={[{ value: 'on', label: t('On') }, { value: 'up', label: t('Up! only') }, { value: 'off', label: t('Off') }]} value={cues}
          onChange={v => update(st => { st.vitCoachCues = v })} />
        <div className="cs-label">{t('Sides on one-sided exercises')}</div>
        {/* Chips that wrap, never a segmented control: long words in some languages got squeezed. */}
        <div className="chips fit">
          {sideOptions.map(o => <button key={o.value} type="button" className={'chip nocap' + (sides === o.value ? ' on' : '')} aria-pressed={sides === o.value}
            data-sides={o.value} onClick={() => update(st => { st.vitSidesMode = o.value })}>{o.label}</button>)}
        </div>
        {sides === 'programmed' && <div className="sub" data-sides-programmed>{t('As programmed: the routine lists each side on its own, so nothing is split.')}</div>}
        {/* Where the trainer says each rep's number (rep-cues.ts countAtOf, read here without the
            folder: missing is at the top). */}
        <div className="cs-label">{t('Say the count')}</div>
        <div data-count-at-default><Segmented options={[{ value: 'top', label: t('At the top') }, { value: 'bottom', label: t('At the bottom') }]} value={S.vitCountAt === 'bottom' ? 'bottom' : 'top'}
          onChange={v => update(st => { st.vitCountAt = v })} /></div>
        <div className="cs-label">{t('Say what is next')}</div>
        <div data-speak-up-next-default><Segmented options={[{ value: 'off', label: t('Off') }, { value: 'on', label: t('On') }]} value={speakUpNextOf(S) ? 'on' : 'off'}
          onChange={v => update(st => { st.vitSpeakUpNext = v === 'on' })} /></div>
      </div>
    </Section>}
    <style>{CS_CSS}</style>
  </div>
}

/** Whether there is anything to set: the coaching voice lives in the Vitruvian build. */
export const hasCoachSettings = () => vitruvianBuild()
/** The sheet: the coaching voice (cues, sides, the count, what is next). */
export const openCoachSettings = () => ui().openSheet(() => <CoachSettingsSheet />)

const CS_CSS = `
.cs-pad { padding: 4px 0; display: flex; flex-direction: column; gap: 8px; }
.cs-label { font-size: 15px; font-weight: 600; color: var(--label-2); margin-top: 4px; }
`
