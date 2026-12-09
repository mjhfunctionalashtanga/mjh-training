// Settings → Account → The Yoga Club (docs/dev/tyc-signin.md): the Training Pass, the consent
// screen that connects a pass holder with the studio's trainer, the way to Messages, and
// "Disconnect theyoga.club". Only there when the server offers it (config.tyc) and signed in.
// After a first sign-in with The Yoga Club the app lands here, so the consent screen is the first
// thing a new member sees. The member picks what is shared; the server records the consent.
// When the server offers it (TYC_PRACTICE, docs/dev/tyc-practice.md), the member's own switch for
// the practice calendar: `tycPractice` in the profile, synced and stamped like any setting, off
// unless they turn it on.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, baseLang } from '../lib/i18n.js'
import { leadScopes, sharesNothing } from '../lib/sharing-scopes.js'
import { consentWords } from '../lib/sharing-api.js'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, Button, Switch } from '../components/ui.jsx'
import { ScopeRows } from './MyTrainer.jsx'
import { tycStatus, tycConnect, tycDecline, tycDisconnect, startTycSignIn, tycRequestError } from '../lib/tyc.ts'

/** The consent screen: who, which gym, what each side may, and the consent text. Connect is the
 *  member's yes; the trainer's confirm is taken by the server for this path only. */
export function TycConsent({ preview, lang, done }) {
  const toast = useUI(s => s.toast)
  const [scopes, setScopes] = useState(preview.defaults)
  const [lead, setLead] = useState(preview.leadDefaults)
  const [busy, setBusy] = useState(false)
  const [later, setLater] = useState(false)
  const mode = preview.leadMode
  const hasLead = !!preview.gym && mode !== 'none'
  const shownLead = hasLead ? leadScopes(mode, scopes, mode === 'row' ? lead : null) : null
  const nothing = sharesNothing(scopes)
  const name = preview.trainer.name
  const yes = () => {
    setBusy(true)
    tycConnect({ scopes, leadScopes: shownLead, consent: preview.consent, lang })
      .then(() => { toast(t('Connected. {0} sees what you picked.', name)); done() })
      .catch(e => { setBusy(false); toast(tycRequestError(e)) })
  }
  const no = () => { tycDecline().catch(() => {}); setLater(true) }
  if (later) return <Section footer={t('You can connect any time from here.')}>
    <Row icon="personCircle" iconTint="var(--acc)" title={t('Connect with {0}?', name)} accessory="chevron" onClick={() => setLater(false)} />
  </Section>
  return <div className="tyc-consent">
    <h3>{t('Connect with {0}?', name)}</h3>
    <p className="intg-lead" style={{ marginBottom: 6 }}>{t('Your Training Pass connects you with {0}. Pick what {0} sees, then tap Connect.', name)}
      {preview.gym ? <><br />{t('Trainer at {0}', preview.gym.name)}</> : null}
      {preview.gym?.contact ? <><br />{t('Responsible: {0}', preview.gym.contact)}</> : null}</p>
    <Section title={t('{0} can', name)} footer={t('{0} sees only what is on here.', name)}>
      <ScopeRows scopes={scopes} onChange={setScopes} />
    </Section>
    {hasLead && shownLead && <Section title={preview.gym?.leads?.length ? t('Gym lead ({0})', preview.gym.leads.join(', ')) : t('Gym lead')}
      footer={t('The gym lead only ever sees, never changes. Switch off what they should not see.')}>
      <ScopeRows scopes={shownLead} onChange={setLead} cap="view" ceiling={scopes} />
    </Section>}
    <p className="intg-lead">{consentWords(preview.consent)}</p>
    {nothing && <p className="intg-problem" role="alert" style={{ marginBottom: 10 }}>{t('Share at least one thing, or tap Not now.')}</p>}
    <Button variant="primary" disabled={busy || nothing} onClick={yes}>{t('Connect')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={no} disabled={busy}>{t('Not now')}</Button>
  </div>
}

export default function TycPage() {
  const lang = useStore(s => s.S.lang) || baseLang(navigator.language || 'en')
  const label = useStore(s => s.config?.tyc?.label) || 'The Yoga Club'
  const practice = useStore(s => s.S.tycPractice === true)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const load = () => { tycStatus().then(r => { setD(r); setErr(null) }).catch(e => setErr(tycRequestError(e))) }
  useEffect(load, [])

  const disconnect = () => confirmSheet({
    title: t('Disconnect theyoga.club?'),
    message: t('This server deletes the app password it keeps for you, and your connection with your trainer pauses. You can also revoke it on theyoga.club: Users, Profile, Application Passwords.'),
    confirmText: t('Disconnect'), danger: true,
    onConfirm: () => tycDisconnect()
      .then(() => { toast(t('Disconnected. Sign in with {0} again any time.', label)); load() })
      .catch(e => toast(tycRequestError(e))),
  })

  if (err && !d) return <Section footer={err}><Row icon="reset" title={t('Try again')} onClick={load} accessory="chevron" /></Section>
  if (!d) return <div className="muted small" style={{ padding: 16 }}>{t('Loading…')}</div>
  if (!d.linked) return <Section footer={t('Sign out and sign in with {0} to link this profile.', label)}>
    <Row icon="info" iconTint="var(--grey)" title={t('This profile is not linked to {0}.', label)} />
  </Section>

  const c = d.connection
  const trainerName = c?.trainer.name || ''
  const connLine = !c ? null
    : c.paused ? t('Paused: your Training Pass could not be confirmed. Nothing is shared while it is.')
      : t('Connected with {0}', trainerName)
  return <>
    {d.reconnect && <Section footer={t('Sign in with {0} again to keep this connected.', label)}>
      <Row icon="shield" iconTint="var(--orange)" title={t('Sign in with {0}', label)} accessory="chevron" onClick={() => startTycSignIn()} />
    </Section>}
    {d.connect && <TycConsent preview={d.connect} lang={lang} done={load} />}
    <Section title={label}>
      <Row icon="star" iconTint={d.pass ? 'var(--green)' : 'var(--grey)'} title={t('Training Pass')} value={d.pass ? t('Active') : t('Not active')} />
      {connLine && <Row icon="personCircle" iconTint={c?.paused ? 'var(--orange)' : 'var(--acc)'} title={connLine}
        subtitle={t('What is shared: Settings, Trainer & gym.')} accessory="chevron" onClick={() => nav('/settings/trainer')} />}
      {d.messages && <Row icon="chat" iconTint="var(--blue)" title={t('Messages')} subtitle={t('Write to the studio. Replies come here.')} accessory="chevron" onClick={() => nav('/settings/tyc-messages')} />}
    </Section>
    {d.practice && <Section footer={t('Each workout you finish goes there with its day, name, length and focus. Nothing is sent while this is off.')}>
      <Row icon="calendar" iconTint="var(--acc)" title={t('Show my training on my practice calendar at {0}', label)}>
        <Switch aria-label={t('Show my training on my practice calendar at {0}', label)} checked={practice} onChange={v => update(s => { s.tycPractice = v })} />
      </Row>
    </Section>}
    {!d.reconnect && <Section footer={t('This server deletes the app password it keeps for you, and your connection with your trainer pauses. You can also revoke it on theyoga.club: Users, Profile, Application Passwords.')}>
      <Row icon="signOut" iconTint="var(--red)" title={t('Disconnect theyoga.club')} danger onClick={disconnect} />
    </Section>}
  </>
}
