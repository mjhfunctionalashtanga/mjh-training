/* Who a theyoga.club sign-in is, in openGym terms. Pure, like oidc/accounts.js, so every rule has
 * a unit test (test/tyc-accounts.test.js).
 *
 * The identity is (site, WordPress user id), never an e-mail. A sign-in finds the profile linked
 * to it; a first one makes a new profile, but only for a Training Pass holder (the pass is the
 * invite, so INVITE_ONLY does not apply here). An e-mail that matches an existing profile is
 * never a reason to make a second one: it is linked only with TYC_EMAIL_LINKING on and only when
 * that profile's address is a verified one (an identity provider vouched for it), otherwise the
 * sign-in is refused with `link-needed`, the way OIDC does it. */

export const linkedTo = (db, site, wpId) => db.users.find(u => u.tyc && u.tyc.site === site && u.tyc.id === wpId) || null;

/**
 * What to do with a sign-in whose identity and pass WordPress just confirmed.
 *   { kind: 'existing', user }   linked already (also without a pass: their data is theirs; the
 *                                connection to the trainer stays paused until the pass is back)
 *   { kind: 'link', user }       link to this profile by its verified e-mail
 *   { kind: 'create' }           a new profile
 *   { kind: 'refuse', code }     'disabled' | 'no-pass' | 'link-needed'
 */
export function decide(db, wpUser, pass, { site, linkByEmail = false, normalizeEmail = e => e } = {}) {
  const known = linkedTo(db, site, wpUser.id);
  if (known) return known.disabled ? { kind: 'refuse', code: 'disabled', user: known } : { kind: 'existing', user: known };
  // Before anything about e-mail: someone without the pass learns nothing about who is here.
  if (!pass) return { kind: 'refuse', code: 'no-pass' };
  const email = wpUser.email ? normalizeEmail(wpUser.email) : null;
  const holder = email ? db.users.find(u => u.email === email || u.oidc?.email === email || u.tyc?.email === email) || null : null;
  if (holder) {
    // openGym's own sign-in e-mail (PASSWORD_LOGIN) is never verified; an identity provider's is.
    const verified = holder.oidc?.email === email || holder.emailVerified === true;
    if (linkByEmail && verified && !holder.tyc && !holder.disabled) return { kind: 'link', user: holder };
    return { kind: 'refuse', code: 'link-needed' };
  }
  return { kind: 'create' };
}

/** A name for a new profile: what WordPress calls them, made unique. */
export function nameFor(wpUser, taken) {
  const pick = [wpUser.name, typeof wpUser.email === 'string' ? wpUser.email.split('@')[0] : ''].find(v => typeof v === 'string' && v.trim());
  const base = String(pick || 'Yogi').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 36) || 'Yogi';
  if (!taken(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken(`${base} ${i}`)) return `${base} ${i}`;
  return base + ' ' + Date.now().toString(36).slice(-4);
}

/** Why a TYC grant does nothing right now, or null. Pausing is derived, never stored: a grant made
 *  through the Training Pass holds only while the member's last pass check said yes. */
export const tycHeld = (g, member) => (g?.source === 'tyc' && member?.tyc?.pass !== true ? 'pass-ended' : null);
