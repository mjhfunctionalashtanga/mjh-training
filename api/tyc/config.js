/* Sign in with The Yoga Club (theyoga.club, a WordPress site): the settings, read once from the
 * environment (docs/dev/tyc-signin.md). Off unless TYC_SIGNIN is on AND everything it needs is
 * set; with it off every /api/tyc route answers 404 and /api/config says nothing about it, so
 * the instance behaves exactly like upstream openGym. */

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// The phone app comes back here and nowhere else, with a one-time code (never the WP password).
export const TYC_APP_RETURNS = Object.freeze(['mjhtraining://auth']);
export const TYC_LABEL = 'The Yoga Club';

export function tycConfig(env, { origin, trainers }) {
  const problems = [];
  if (!on(env.TYC_SIGNIN)) return { enabled: false, problems };
  let site = String(env.TYC_SITE || '').trim().replace(/\/+$/, '');
  let u = null;
  try { u = site ? new URL(site) : null; } catch { /* reported below */ }
  if (!u) problems.push('TYC_SITE is not set or not a URL');
  // Basic auth with a member's app password goes to this address: https only, except a local
  // test server.
  else if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.has(u.hostname))) problems.push('TYC_SITE must be https');
  else site = u.origin + u.pathname.replace(/\/+$/, '');
  const appId = String(env.TYC_APP_ID || '').trim();
  if (!UUID.test(appId)) problems.push('TYC_APP_ID must be a UUID');
  const gymId = String(env.TYC_GYM_ID || '').trim();
  if (!ID.test(gymId)) problems.push('TYC_GYM_ID is not set');
  const trainerUid = String(env.TYC_TRAINER_UID || '').trim();
  if (!ID.test(trainerUid)) problems.push('TYC_TRAINER_UID is not set');
  if (!trainers) problems.push('TRAINERS=on is needed (the gym and the trainer connection live there)');
  const base = String(origin || '').replace(/\/+$/, '');
  const hours = Math.max(1, +(env.TYC_RECHECK_HOURS || 24) || 24);
  return {
    enabled: problems.length === 0,
    problems,
    site, appId, gymId, trainerUid,
    label: TYC_LABEL,
    messages: on(env.TYC_MESSAGES),
    // Link a first sign-in to an existing profile by e-mail. Off: openGym keeps no "verified" flag
    // on its own addresses, so only a provider-verified one (OIDC) can ever match (accounts.js).
    linkByEmail: on(env.TYC_EMAIL_LINKING),
    callback: base + '/api/tyc/callback',
    appBase: base,
    recheckMs: hours * 3600000,
    // How often the server looks for passes due a re-check. Tests shorten it.
    sweepMs: Math.max(50, +(env.TYC_SWEEP_MS || 3600000) || 3600000)
  };
}
