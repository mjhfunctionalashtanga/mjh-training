import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { webauthnOK, passkeyLogin, passkeyRegister, passkeyError, bio } from '../lib/api.js'
import { hasData } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { DEMO, REPO } from '../lib/demo.js'
import { guestAllowed } from '../lib/guest.js'
import { useState, useRef, useEffect } from 'react'
import BrandLogo from '../components/BrandLogo.jsx'
import LanguageChip from '../components/LanguageChip.jsx'
import { Button, Segmented } from '../components/ui.jsx'
import { askAddDeviceData } from '../sheets.jsx'
import { passwordOn, PasswordRegisterForm, openPasswordSignIn } from '../components/PasswordAuth.jsx'
import { openDeviceLinkRedeem } from '../components/Passkeys.jsx'
import { openLostAccess } from '../components/LostAccess.jsx'
import { oidcOn, oidcOnly, oidcLabel, startWebSignIn, oidcArrival, clearOidcArrival, oidcErrorText } from '../lib/oidc.js'
import { MOBILE } from '../lib/mobile.js'
import { tycOn, tycLabel, startTycSignIn, tycArrival, clearTycArrival, tycErrorText } from '../lib/tyc.ts'
import { joinInvite } from '../lib/welcome.js'
import { holdWelcome, afterSignUp, releaseWelcome, leaveJoin } from '../components/Welcome.jsx'

// A trainer's link (#/join?invite=CODE, lib/welcome.js) opens sign-up with the code filled in.
// The code is sent even before the instance's config says whether it needs one.
const USED_LINK = () => t('This link was already used. If that was you, sign in instead.')

function RegisterSheet({ close, linkCode = '' }) {
  const { setUser, pushState, pullState, loadConfig } = useStore()
  const config = useStore(s => s.config)
  const [name, setName] = useState('')
  const [code, setCode] = useState(linkCode)
  const inviteOnly = !!config?.invite_only
  // A password is offered only where the instance allows it (#118), and is the only choice in a
  // browser that cannot make a passkey. Where both work, the passkey stays the first one.
  const pwOn = passwordOn(config)
  const [how, setHow] = useState(webauthnOK() ? 'passkey' : 'password')
  const ref = useRef(null)
  useEffect(() => { setTimeout(() => ref.current?.focus(), 250) }, [])
  // Boot already fetched this; retry here only if that attempt failed, so the invite field still
  // appears on an instance whose config arrived late rather than never.
  useEffect(() => { loadConfig() }, [loadConfig])
  const go = async () => {
    const n = name.trim()
    if (!n) { useUI.getState().toast(t('Enter a name')); return }
    if (inviteOnly && !code.trim()) { useUI.getState().toast(t('An invite code is required')); return }
    holdWelcome()
    try {
      const u = await passkeyRegister(n, code.trim())
      leaveJoin(); setUser(u); close()
      if (hasData(useStore.getState().S)) { await pushState(); useUI.getState().toast(t('Profile created, and this device’s data moved into it')) }
      else { await pullState(); useUI.getState().toast(t('Welcome, {0}', u.name)) }
      afterSignUp()
    } catch (e) {
      releaseWelcome()
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') useUI.getState().toast(linkCode && e?.data?.code === 'invite' ? USED_LINK() : passkeyError(e, t('Registration failed')))
    }
  }
  const choose = pwOn && webauthnOK() && <>
    <Segmented options={[{ value: 'passkey', label: t('Passkey'), icon: 'fingerprint' }, { value: 'password', label: t('Password'), icon: 'key' }]}
      value={how} onChange={setHow} />
    <div style={{ height: 12 }} />
  </>
  if (pwOn && how === 'password') return <>
    <h3>{t('Create your profile')}</h3>
    {choose}
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Pick a name and a password. You sign in with both.')}</div>
    <PasswordRegisterForm close={close} inviteOnly={inviteOnly} name={name} setName={setName} code={code} setCode={setCode} fromLink={!!linkCode} />
  </>
  return <>
    <h3>{t('Create your profile')}</h3>
    {choose}
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Pick a name, then confirm with {0}. The passkey lives on your device, so no password needed.', bio())}</div>
    <input ref={ref} className="input" placeholder={t('Your name')} maxLength={40} value={name} onChange={e => setName(e.target.value)} />
    {inviteOnly && <>
      <div style={{ height: 10 }} />
      <input className="input" placeholder={t('Invite code')} maxLength={40} value={code}
        onChange={e => setCode(e.target.value.toUpperCase())} style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
      <div className="dim small" style={{ marginTop: 6 }}>{t('This app is invite-only. Enter the code you were given.')}</div>
    </>}
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={go}>{t('Create passkey')}</Button>
  </>
}

export default function Login() {
  const { setUser, adoptProfile, setGuest } = useStore()
  const config = useStore(s => s.config)
  const canGuest = guestAllowed(config)
  const pwOn = passwordOn(config)
  // Opened from a trainer's link: sign-up comes up at once, the code already in it.
  const [linkCode] = useState(() => joinInvite(globalThis.location?.hash))
  const register = (code = linkCode) => useUI.getState().openSheet(close => <RegisterSheet close={close} linkCode={code} />)
  // Once: React's dev double run of effects (StrictMode) must not stack a second sheet on it.
  useEffect(() => { if (linkCode && !DEMO && !useUI.getState().sheets?.length) register() }, [])
  // The link pasted into a tab that already shows this screen (just signed out, say) only changes
  // the hash: open sign-up for it then too, or the code never reaches the form.
  useEffect(() => {
    const f = () => { const code = joinInvite(globalThis.location?.hash); if (code && !DEMO && !useUI.getState().sheets?.length) register(code) }
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  // Sign in with the identity provider (OIDC): first where the server offers it, the only button
  // with OIDC_ONLY, where passkeys are left for admins one tap further down.
  const sso = oidcOn(config)
  const ssoOnly = oidcOnly(config)
  const label = oidcLabel(config)
  const [ssoBack] = useState(() => oidcArrival()?.error || null)
  const [leaving, setLeaving] = useState(false)
  const [adminWay, setAdminWay] = useState(false)
  useEffect(() => { if (ssoBack) clearOidcArrival() }, [ssoBack])
  // Back from the provider with the browser's back button: the page comes out of the cache as it
  // was left, so the button wakes up again.
  useEffect(() => { const f = () => setLeaving(false); window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [])
  const ssoGo = () => { setLeaving(true); startWebSignIn() }
  const ssoButton = sso && <>
    <Button variant="primary" icon="shield" onClick={ssoGo} disabled={leaving} aria-busy={leaving || undefined}>
      {leaving ? t('Off to {0}…', label) : t('Sign in with {0}', label)}
    </Button>
    <div style={{ height: 10 }} />
  </>
  const ssoNote = ssoBack && ssoBack !== 'cancelled' && <div className="card small" role="alert" style={{ textAlign: 'start', marginBottom: 14, color: 'var(--red)' }}>{oidcErrorText(ssoBack, label)}</div>
  // Sign in with The Yoga Club (TYC_SIGNIN, lib/tyc.ts): for the studio's Training Pass members.
  // It sits above the passkey buttons, which stay exactly as they are (the admin's way in).
  // Web only for now: the phone apps' way back (mjhtraining://auth) is not wired yet.
  const tyc = tycOn(config) && !MOBILE
  const tycName = tycLabel(config)
  const [tycBack] = useState(() => tycArrival()?.error || null)
  useEffect(() => { if (tycBack) clearTycArrival() }, [tycBack])
  const [tycLeaving, setTycLeaving] = useState(false)
  useEffect(() => { const f = () => setTycLeaving(false); window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [])
  const tycGo = () => { setTycLeaving(true); startTycSignIn() }
  const tycButton = tyc && <>
    <Button variant="primary" icon="star" onClick={tycGo} disabled={tycLeaving} aria-busy={tycLeaving || undefined}>
      {tycLeaving ? t('Off to {0}…', tycName) : t('Sign in with {0}', tycName)}
    </Button>
    <div style={{ height: 10 }} />
  </>
  const tycNote = tycBack && tycBack !== 'cancelled' && <div className="card small" role="alert" style={{ textAlign: 'start', marginBottom: 14, color: 'var(--red)' }}>{tycErrorText(tycBack, tycName)}</div>
  const signIn = async () => {
    try { const u = await passkeyLogin(); setUser(u, { adopt: true }); await adoptProfile(askAddDeviceData); useUI.getState().toast(t('Welcome back, {0}', u.name)) }
    catch (e) { if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') useUI.getState().toast(passkeyError(e, t('Sign-in failed'))) }
  }
  const head = <>
    {/* #1037: the language before anything else, in the corner where it stays out of the way. */}
    <LanguageChip />
    {/* The official lockup (assets/logo), not an icon from the app's set. */}
    <h1 style={{ margin: '0 0 10px', display: 'flex', justifyContent: 'center' }}><BrandLogo size={36} /></h1>
  </>
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center' }

  // Demo build: no backend to sign in against — the only way in is the local guest profile.
  if (DEMO) return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 30 }}>{t('Live demo. Everything stays in this browser.')}</div>
      <Button variant="primary" icon="play" onClick={() => setGuest(true)}>{t('Start the demo')}</Button>
      <div className="card small muted" style={{ textAlign: 'start', marginTop: 16 }}>
        {t('This demo runs entirely in your browser on example data. Nothing is sent anywhere. Passkey sign-in and sync across your devices come with the openGym server, which you get by self-hosting it.')}
      </div>
      <div className="dim small" style={{ marginTop: 22, lineHeight: 1.6 }}>
        <a href={REPO} target="_blank" rel="noopener">{t('Self-host it in a minute →')}</a>
      </div>
    </div>
  )

  if (ssoOnly) return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('Your workouts. Your weights. Your profile.')}</div>
      {ssoNote}
      {tycNote}
      {tycButton}
      {ssoButton}
      {canGuest && <Button variant="ghost" className="dim" onClick={() => setGuest(true)}>{t('Continue without account')}</Button>}
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>{t('This server signs everyone in with {0}. New here? Signing in makes your profile.', label)}</div>
      {/* The break-glass way: an admin's passkey still works when the provider is down. */}
      {webauthnOK() && (adminWay
        ? <><div style={{ height: 14 }} /><Button icon="fingerprint" onClick={signIn}>{t('Sign in with passkey')}</Button></>
        : <Button variant="ghost" className="dim" onClick={() => setAdminWay(true)} style={{ marginTop: 10 }}>{t('Admin? Use your passkey')}</Button>)}
    </div>
  )

  return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('Your workouts. Your weights. Your profile.')}</div>
      {ssoNote}
      {tycNote}
      {tycButton}
      {ssoButton}
      {webauthnOK() ? <>
        <Button variant={sso || tyc ? undefined : 'primary'} icon="fingerprint" onClick={signIn}>{t('Sign in with passkey')}</Button>
        <div style={{ height: 10 }} />
        {pwOn && <><Button icon="key" onClick={() => openPasswordSignIn()}>{t('Sign in with password')}</Button><div style={{ height: 10 }} /></>}
        <Button icon="plusCircle" onClick={() => register()}>{t('Create new profile')}</Button>
        {/* Already signed in on another device: a code from there gives this one a passkey of
            its own (#95), instead of a new, empty profile. */}
        <div style={{ height: 10 }} />
        <Button variant="ghost" className="dim" icon="qr" onClick={openDeviceLinkRedeem}>{t('Use a code from your other device')}</Button>
        {/* No device signs you in any more (#584): what to try, and where a recovery code goes. */}
        <Button variant="ghost" className="dim" onClick={openLostAccess}>{t('Lost access?')}</Button>
        {canGuest && <div style={{ height: 4 }} />}
      </> : pwOn ? <>
        {sso && <div style={{ height: 4 }} />}
        {/* Plain http on a LAN address, or a browser without passkey support: the password is
            the way in, and the only way to create a profile from here. */}
        <div className="card small muted" style={{ textAlign: 'start', marginBottom: 14 }}>{t("This browser doesn't support passkeys. Sign in with your name and password instead.")}</div>
        <Button variant="primary" icon="key" onClick={() => openPasswordSignIn()}>{t('Sign in with password')}</Button>
        <div style={{ height: 10 }} />
        <Button icon="plusCircle" onClick={() => register()}>{t('Create new profile')}</Button>
        <Button variant="ghost" className="dim" onClick={openLostAccess}>{t('Lost access?')}</Button>
        {canGuest && <div style={{ height: 10 }} />}
      </> : sso || tyc ? null : <div className="card small muted" style={{ textAlign: 'start' }}>{canGuest
        ? t("This browser doesn't do passkeys, but you can still use openGym locally on this device.")
        // Without passkeys and without the guest entrance there is no way in from this browser,
        // so say that plainly instead of offering a local profile that cannot be created.
        : t("This browser doesn't support passkeys, and this instance requires an account. Try a browser or device with passkey support.")}</div>}
      {canGuest && <Button variant="ghost" className="dim" onClick={() => setGuest(true)}>{t('Continue without account')}</Button>}
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>{pwOn ? t('Passkeys use {0}. A password works too, where passkeys do not.', bio()) : t('Passkeys use {0}. No passwords to remember.', bio())}<br />{t('Each profile keeps its own plan, workouts & body weight.')}</div>
    </div>
  )
}
