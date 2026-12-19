/* Sign in with The Yoga Club (docs/dev/tyc-signin.md): the routes. server.js spreads `routes` into
 * its table only when TYC_SIGNIN is on and fully configured, so with it off every one of them is
 * the same 404 as any unknown address.
 *
 * The flow is WordPress core's Application Password authorize screen. We send the browser to
 *   {site}/wp-admin/authorize-application.php?app_name=…&app_id=…&success_url=…&reject_url=…
 * with a fresh `state` inside both return addresses, bound to the browser by a short-lived cookie
 * (as the OIDC flow does). On approval WordPress sends the browser to our callback with
 * `user_login` and `password` in the query. The callback uses them at once (identity, then the
 * Training Pass, both asked of the configured site only), seals the password at rest, and
 * redirects away: the password is never logged by us, never audited, never sent to the app, and
 * web/nginx.conf.template keeps this one address out of the access log.
 *
 * The phone app goes the same way through the system browser and comes back on
 * mjhtraining://auth with a one-time code bound to a verifier only the app holds (like
 * /api/oidc/app/redeem), so the WordPress password never travels over a custom scheme another
 * app could claim. */
import crypto from 'node:crypto';
import { WpError, threadRows } from './wp.js';
import { decide, nameFor } from './accounts.js';
import { TYC_APP_RETURNS } from './config.js';
import { OrgError } from '../trainers/org-store.js';
import { TRAINER_DEFAULTS, leadScopes } from '../trainers/scopes.js';
import { currentConsent, consentCurrent } from '../consent.js';

const FLOW_TTL_MS = 10 * 60000;
const HANDOFF_TTL_MS = 2 * 60000;
const MAX_PENDING = 5000;
const MAX_MESSAGE = 2000;
const APP_NAME = 'InTrain'; // the name WordPress shows for the application password (was MJH Training)

const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const s256 = v => crypto.createHash('sha256').update(v).digest('base64url');
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// A Map that forgets (the same as oidc/routes.js): entries expire, and it never grows past MAX_PENDING.
function pending() {
  const m = new Map();
  return {
    put(k, v, ttl, now) {
      for (const [key, e] of m) if (e.exp < now) m.delete(key);
      while (m.size >= MAX_PENDING) m.delete(m.keys().next().value);
      m.set(k, { ...v, exp: now + ttl });
    },
    take(k, now) {
      if (typeof k !== 'string' || !k) return null;
      const e = m.get(k);
      m.delete(k);
      return e && e.exp >= now ? e : null;
    },
    dropFor(uid) { for (const [k, e] of m) if (e.uid === uid) m.delete(k); }
  };
}

export function tycRoutes(d) {
  const { cfg, wp, store, org, perms, log, notify, json, readBody, readSession, audit, auditFail, saveDb, publicUser, userById } = d;
  const now = d.now || Date.now;
  const flows = pending();
  const handoffs = pending();
  const FLOW_COOKIE = d.secure ? '__Host-gymtyc' : 'gymtyc';
  const flowCookie = v => `${FLOW_COOKIE}=${v}; Path=/; Max-Age=${FLOW_TTL_MS / 1000}; HttpOnly;${d.secure ? ' Secure;' : ''} SameSite=Lax`;
  const clearFlowCookie = `${FLOW_COOKIE}=; Path=/; Max-Age=0; HttpOnly;${d.secure ? ' Secure;' : ''} SameSite=Lax`;
  // The callback's own address carried the password: nothing about it may travel on or be kept.
  const NO_LEAK = { 'Cache-Control': 'no-store', Pragma: 'no-cache', 'Referrer-Policy': 'no-referrer' };
  const throttled = req => (d.throttle ? d.throttle(req) : 0);
  // Messages: WordPress allows 20 an hour; the same here, so a loop never reaches it.
  const sends = d.messageWindow;

  function redirect(res, location, cookies = []) {
    res.writeHead(302, { Location: location, ...NO_LEAK, ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  }
  // The consent screen when there is a connection to offer, the app itself otherwise.
  const webLanding = (q, offer = false) => `${cfg.appBase}/?${q}#/${offer ? 'settings/tyc' : ''}`;
  function finishError(res, flow, code) {
    if (flow?.mode === 'app') return redirect(res, `${flow.app.ret}?error=${encodeURIComponent(code)}&astate=${encodeURIComponent(flow.app.astate)}`, [clearFlowCookie]);
    redirect(res, `${cfg.appBase}/?tyc-error=${encodeURIComponent(code)}#/`, [clearFlowCookie]);
  }

  /** WordPress's authorize screen, with `state` inside both ways back. */
  function authorizeUrl(state) {
    const back = new URL(cfg.callback);
    back.searchParams.set('state', state);
    const no = new URL(back);
    no.searchParams.set('rejected', '1');
    const u = new URL(cfg.site + '/wp-admin/authorize-application.php');
    u.searchParams.set('app_name', APP_NAME);
    u.searchParams.set('app_id', cfg.appId);
    u.searchParams.set('success_url', back.toString());
    u.searchParams.set('reject_url', no.toString());
    return u.toString();
  }

  /* ---------- the pass, the link and the gym ---------- */
  const tycOf = u => (u && u.tyc && u.tyc.site === cfg.site ? u.tyc : null);
  // The gym membership a pass brings (org-store's own claim-roles path, rows marked source 'tyc',
  // so nothing an admin gave by hand is touched). Only the membership: the trainer connection and
  // its consent wait for the member's Connect.
  function joinGym(user) {
    try { org.syncClaimRoles(user.id, { staff: [], freeTrainer: false, memberOf: [cfg.gymId] }, 'tyc'); }
    catch (e) { console.error('tyc: could not add the gym membership', e.message); }
  }
  /** What a pass check found, onto the profile. Only a 200 decides the pass; a revoked password
   *  means it cannot be checked any more, which pauses too; a network error changes nothing. */
  function notePass(user, outcome) {
    const t = user.tyc;
    const was = t.pass;
    if (outcome.kind === 'ok') { t.pass = outcome.pass; t.checkedAt = now(); delete t.reconnect; }
    else if (outcome.kind === 'auth') { t.pass = null; t.reconnect = true; t.checkedAt = now(); }
    else if (outcome.kind === 'gone') { t.pass = null; t.reconnect = true; }
    if (was === true && t.pass !== true) {
      t.passEndedAt = now();
      audit(d.systemReq, 'tyc.pass.paused', { user, msg: outcome.kind === 'ok' ? 'no-pass' : 'cannot-check' });
    }
    if (was !== true && t.pass === true) { delete t.passEndedAt; joinGym(user); }
    return was !== t.pass;
  }

  /** Re-check one member's pass with the password kept for them. Returns whether anything changed. */
  async function recheck(user) {
    if (!tycOf(user)) return false;
    const cred = store.get(user.id);
    if (!cred) return notePass(user, { kind: 'gone' });
    try {
      const r = await wp.trainingPass(cred.login, cred.password);
      if (r.userId !== user.tyc.id) return notePass(user, { kind: 'auth' });
      return notePass(user, { kind: 'ok', pass: r.pass });
    } catch (e) {
      if (e instanceof WpError && e.code === 'auth') return notePass(user, { kind: 'auth' });
      return false;
    }
  }
  /** Every linked member whose last check is a day old (TYC_RECHECK_HOURS). Run by a timer. */
  let sweeping = false;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    let changed = false;
    try {
      for (const u of d.db().users) {
        const t = tycOf(u);
        if (!t || u.disabled || (t.checkedAt && now() - t.checkedAt < cfg.recheckMs)) continue;
        if (t.reconnect && !store.has(u.id)) continue;
        if (await recheck(u)) changed = true;
      }
    } finally {
      sweeping = false;
      if (changed) saveDb();
    }
  }

  /** Identity, pass, account. { user } or { refuse: code }. Never lets the password reach a log. */
  async function signIn(req, login, password) {
    let who, pass;
    try {
      who = await wp.session(login, password);
      pass = await wp.trainingPass(login, password);
    } catch (e) {
      const code = e instanceof WpError && e.code === 'auth' ? 'auth' : 'provider';
      if (code === 'auth') d.strike?.(req);
      auditFail(req, 'auth.tyc.fail', { ok: false, msg: code });
      return { refuse: code };
    }
    // Both answers have to be about the same WordPress account.
    if (pass.userId !== who.id) { auditFail(req, 'auth.tyc.fail', { ok: false, msg: 'mismatch' }); return { refuse: 'provider' }; }
    const db = d.db();
    const verdict = decide(db, who, pass.pass, { site: cfg.site, linkByEmail: cfg.linkByEmail, normalizeEmail: d.normalizeEmail });
    if (verdict.kind === 'refuse') {
      audit(req, 'auth.tyc.denied', { ok: false, ...(verdict.user ? { user: verdict.user } : {}), msg: verdict.code });
      return { refuse: verdict.code };
    }
    let user = verdict.user;
    const email = who.email ? d.normalizeEmail(who.email) || undefined : undefined;
    if (verdict.kind === 'create') {
      // Never claimFirstAdmin: a Training Pass makes a member, never the instance's admin.
      user = { id: rand(12), name: nameFor(who, n => d.nameTaken(n)), created: new Date(now()).toISOString(),
        tyc: { site: cfg.site, id: who.id, ...(email ? { email } : {}), linked: now(), pass: null } };
      db.users.push(user);
      audit(req, 'auth.tyc.create', { user });
    } else if (verdict.kind === 'link') {
      user.tyc = { site: cfg.site, id: who.id, ...(email ? { email } : {}), linked: now(), pass: null };
      audit(req, 'auth.tyc.link', { user, msg: 'email' });
    } else if (email) user.tyc.email = email;
    // A fresh app password each sign-in: the newest one is the one kept.
    store.put(user.id, { login, password });
    notePass(user, { kind: 'ok', pass: pass.pass });
    if (pass.pass) joinGym(user);
    saveDb();
    audit(req, 'auth.tyc.ok', { user, msg: pass.pass ? 'pass' : 'no-pass' });
    return { user };
  }

  /* ---------- the consent screen ---------- */
  const trainer = () => userById(cfg.trainerUid);
  function gymCard() {
    const g = org.gym(cfg.gymId);
    if (!g) return null;
    const leads = org.get().staff.filter(s => s.gymId === g.id && s.role === 'lead' && !s.until).map(s => userById(s.userId)?.name).filter(Boolean);
    return { id: g.id, name: g.name, contact: g.contact || '', leads };
  }
  const tycGrant = uid => org.get().grants.find(g => g.memberId === uid && g.kind === 'trainer' && g.granteeId === cfg.trainerUid
    && g.gymId === cfg.gymId && g.status !== 'ended') || null;
  // The trainer can still take members in this gym: there, not disabled, a trainer of it.
  const trainerReady = () => { const tr = trainer(); return !!tr && !tr.disabled && perms.can(tr, 'trainer:invite', { gymId: cfg.gymId }).ok; };

  function status(user) {
    const t = tycOf(user);
    if (!t) return { linked: false, label: cfg.label };
    const g = tycGrant(user.id);
    const tr = trainer();
    const creds = store.has(user.id);
    const out = {
      linked: true, label: cfg.label, pass: t.pass === true, checkedAt: t.checkedAt || null,
      reconnect: !!t.reconnect || !creds, messages: cfg.messages && creds,
      revokeUrl: cfg.site + '/wp-admin/profile.php#application-passwords-section',
      // The practice calendar is offered (TYC_PRACTICE): the switch itself is in the profile.
      ...(d.practice ? { practice: true } : {}),
      connection: g ? { id: g.id, status: g.status, paused: d.pausedWhy(g), trainer: { id: cfg.trainerUid, name: tr?.name || '' } } : null,
      connect: null
    };
    if (!g && t.pass === true && trainerReady() && user.id !== cfg.trainerUid) {
      out.connect = {
        trainer: { id: cfg.trainerUid, name: tr.name }, gym: gymCard(), leadMode: org.leadMode,
        defaults: TRAINER_DEFAULTS, leadDefaults: org.leadMode !== 'none' ? leadScopes(org.leadMode, TRAINER_DEFAULTS) : null,
        consent: currentConsent('trainer')
      };
    }
    return out;
  }

  const guard = fn => async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    try { await fn(req, res, user); }
    catch (e) {
      if (e instanceof OrgError) return json(res, e.status, { error: e.message, code: e.code, ...(e.extra || {}) });
      // Never `e` itself into a log line here: a WordPress error is a code, anything else is ours.
      console.error('tyc route', e instanceof WpError ? e.code : e?.message);
      if (!res.headersSent) json(res, 500, { error: 'server error' });
    }
  };
  // WordPress said no to the kept password. Never our own 401: the app reads that as signed out.
  function wpFailed(res, user, e) {
    if (e instanceof WpError && e.code === 'auth') {
      user.tyc.reconnect = true;
      saveDb();
      return json(res, 409, { error: 'sign in with The Yoga Club again', code: 'tyc-reconnect' });
    }
    if (e instanceof WpError && e.code === 'limit') return json(res, 429, { error: 'that is a lot of messages, try again later', code: 'rate-limited' });
    return json(res, 502, { error: 'theyoga.club could not be reached', code: 'tyc-down' });
  }
  const messagesGuard = fn => guard(async (req, res, user) => {
    if (!cfg.messages) return json(res, 404, { error: 'not found' });
    if (!tycOf(user)) return json(res, 404, { error: 'not linked to theyoga.club', code: 'tyc-not-linked' });
    const cred = store.get(user.id);
    if (!cred) return json(res, 409, { error: 'sign in with The Yoga Club again', code: 'tyc-reconnect' });
    return fn(req, res, user, cred);
  });

  const routes = {
    'GET /api/tyc/start': async (req, res) => {
      const q = new URL(req.url, 'http://x').searchParams;
      const mode = q.get('mode') || 'web';
      if (!['web', 'app'].includes(mode)) return json(res, 400, { error: 'unknown mode' });
      let app = null;
      if (mode === 'app') {
        const ret = q.get('return') || '';
        const challenge = q.get('challenge') || '';
        const astate = q.get('astate') || '';
        if (!TYC_APP_RETURNS.includes(ret)) return json(res, 400, { error: 'that return address is not allowed', code: 'tyc-return' });
        if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || !/^[A-Za-z0-9_-]{16,128}$/.test(astate)) return json(res, 400, { error: 'bad app parameters', code: 'tyc-app' });
        app = { ret, challenge, astate };
      }
      if (throttled(req)) return finishError(res, { mode, app }, 'throttled');
      const state = rand(), binding = rand();
      flows.put(state, { mode, app, bind: s256(binding) }, FLOW_TTL_MS, now());
      redirect(res, authorizeUrl(state), [flowCookie(binding)]);
    },

    // WordPress comes back here. Everything from the query is read once into locals and the
    // address itself is never logged (the server logs route keys, never URLs).
    'GET /api/tyc/callback': async (req, res) => {
      let flow = null;
      try {
        const q = new URL(req.url, 'http://x').searchParams;
        if (throttled(req)) return finishError(res, null, 'throttled');
        flow = flows.take(q.get('state'), now());
        const bound = flow && (d.cookieValues(req, FLOW_COOKIE) || []).some(v => sameText(s256(v), flow.bind));
        if (!flow || !bound) {
          d.strike?.(req);
          auditFail(req, 'auth.tyc.fail', { ok: false, msg: 'state' });
          return finishError(res, flow && bound ? flow : null, 'state');
        }
        if (q.get('rejected') === '1' || q.get('success') === 'false') {
          auditFail(req, 'auth.tyc.fail', { ok: false, msg: 'declined' });
          return finishError(res, flow, 'cancelled');
        }
        const login = q.get('user_login') || '';
        const password = q.get('password') || '';
        if (!login || !password || login.length > 200 || password.length > 200) return finishError(res, flow, 'provider');
        const out = await signIn(req, login, password);
        if (out.refuse) return finishError(res, flow, out.refuse);
        if (flow.mode === 'app') {
          const code = rand();
          handoffs.put(code, { uid: out.user.id, challenge: flow.app.challenge, at: now() }, HANDOFF_TTL_MS, now());
          return redirect(res, `${flow.app.ret}?code=${code}&astate=${encodeURIComponent(flow.app.astate)}`, [clearFlowCookie]);
        }
        redirect(res, webLanding('tyc=signed-in', !!status(out.user).connect), [clearFlowCookie, ...d.sessionCookie(out.user)]);
      } catch (e) {
        // Nothing from this request reaches the server's own error log (it would print the key and `e`).
        console.error('tyc callback failed', e instanceof WpError ? e.code : e?.name || 'error');
        if (!res.headersSent) finishError(res, flow, 'provider');
      }
    },

    // The phone trades its one-time code and its verifier for the same bearer a pairing gives.
    'POST /api/tyc/app/redeem': async (req, res) => {
      const body = await readBody(req);
      if (throttled(req)) return json(res, 429, { error: 'too many attempts, try again later', code: 'locked' });
      const h = handoffs.take(typeof body.code === 'string' ? body.code : '', now());
      const verifier = typeof body.verifier === 'string' ? body.verifier : '';
      const user = h && d.db().users.find(u => u.id === h.uid);
      if (!h || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !sameText(s256(verifier), h.challenge) || !user || user.disabled) {
        d.strike?.(req);
        auditFail(req, 'auth.tyc.fail', { ok: false, msg: 'app-redeem' });
        return json(res, 400, { error: 'that sign-in has expired, try again', code: 'tyc-invalid' });
      }
      audit(req, 'auth.tyc.app', { user });
      json(res, 200, { token: d.makeSession(user, 'b'), user: publicUser(user) });
    },

    'GET /api/tyc/status': guard(async (req, res, user) => json(res, 200, status(user))),

    // The consent screen's Connect. The trainer's confirm step is taken for them here, and only
    // here: the Training Pass is what they would be checking. The member's log and the audit log
    // both say so.
    'POST /api/tyc/connect': guard(async (req, res, user) => {
      const body = await readBody(req);
      const t = tycOf(user);
      if (!t) return json(res, 404, { error: 'not linked to theyoga.club', code: 'tyc-not-linked' });
      if (t.pass !== true) return json(res, 403, { error: 'this is for Training Pass members', code: 'no-pass' });
      if (user.id === cfg.trainerUid) return json(res, 400, { error: 'that is you', code: 'self' });
      if (!trainerReady()) return json(res, 503, { error: 'the trainer is not set up on this server yet', code: 'tyc-setup' });
      if (!consentCurrent('trainer', body.consent)) return json(res, 409, { error: 'the consent text changed, please read it again', code: 'consent-outdated', consent: currentConsent('trainer') });
      const tr = trainer();
      // The code-shaped row org.connect expects: this trainer, this gym. Nothing is stored for it.
      const ticket = { ownerId: tr.id, gymId: cfg.gymId, uses: 0 };
      const { grant, lead } = org.connect({ memberId: user.id, code: ticket, scopes: body.scopes, leadPicked: body.leadScopes, lang: body.lang, source: 'tyc' });
      org.answer(tr.id, grant.id, true);
      const self = { kind: 'self', id: user.id, name: user.name };
      const actor = { kind: 'trainer', id: tr.id, name: tr.name };
      const gName = org.gym(cfg.gymId)?.name;
      log.append(user.id, { ev: 'grant.create', actor: self, grantId: grant.id, peer: { kind: 'trainer', id: tr.id, name: tr.name }, msg: 'via The Yoga Club Training Pass' });
      if (lead) log.append(user.id, { ev: 'gym.lead', actor: self, grantId: lead.id, peer: { kind: 'gym', id: cfg.gymId, name: gName } });
      log.append(user.id, { ev: 'grant.accept', actor, grantId: grant.id, msg: 'auto-accepted: Training Pass' });
      audit(req, 'tyc.connect', { user, target: tr, msg: 'auto-accepted: Training Pass' });
      notify.notice(user.id, 'connected', { from: actor, names: [tr.name], grantId: grant.id });
      json(res, 200, { ok: true, id: grant.id, status: 'active', leadId: lead?.id || null });
    }),

    // "Not now": nothing is made; the member's own log says so, and the screen can come back.
    'POST /api/tyc/decline': guard(async (req, res, user) => {
      if (!tycOf(user)) return json(res, 404, { error: 'not linked to theyoga.club', code: 'tyc-not-linked' });
      const tr = trainer();
      log.append(user.id, { ev: 'invite.decline', actor: { kind: 'self', id: user.id, name: user.name }, peer: { kind: 'trainer', id: cfg.trainerUid, name: tr?.name || '' } });
      json(res, 200, { ok: true });
    }),

    // Settings → "Disconnect theyoga.club": the kept password is revoked at WordPress where it can
    // be and deleted here either way. The link stays, so signing in with The Yoga Club again works;
    // until then the pass cannot be checked and the trainer connection is paused.
    'POST /api/tyc/disconnect': guard(async (req, res, user) => {
      const t = tycOf(user);
      if (!t) return json(res, 200, { ok: true, revoked: false });
      const cred = store.get(user.id);
      let revoked = false;
      if (cred) { try { revoked = await wp.revoke(cred.login, cred.password); } catch { revoked = false; } }
      store.remove(user.id);
      handoffs.dropFor(user.id);
      notePass(user, { kind: 'gone' });
      saveDb();
      audit(req, 'tyc.disconnect', { user, msg: revoked ? 'revoked' : 'deleted' });
      json(res, 200, { ok: true, revoked, revokeUrl: cfg.site + '/wp-admin/profile.php#application-passwords-section' });
    }),

    'GET /api/tyc/conversation': messagesGuard(async (req, res, user, cred) => {
      let d0;
      try { d0 = await wp.conversation(cred.login, cred.password); }
      catch (e) { return wpFailed(res, user, e); }
      json(res, 200, { messages: threadRows(d0), max: MAX_MESSAGE });
    }),

    'POST /api/tyc/conversation': messagesGuard(async (req, res, user, cred) => {
      const body = await readBody(req);
      const message = typeof body.message === 'string' ? body.message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
      if (!message) return json(res, 400, { error: 'write something first', code: 'empty' });
      if ([...message].length > MAX_MESSAGE) return json(res, 400, { error: `at most ${MAX_MESSAGE} characters`, code: 'too-long', max: MAX_MESSAGE });
      const wait = sends ? sends.take(user.id) : 0;
      if (wait) return json(res, 429, { error: 'that is a lot of messages, try again later', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
      let d0;
      try { d0 = await wp.send(cred.login, cred.password, message); }
      catch (e) { return wpFailed(res, user, e); }
      json(res, 200, { ok: true, messages: threadRows(d0) });
    })
  };

  // "Sign out everywhere" and account deletion: a code still on its way must not outlive them.
  const forget = uid => handoffs.dropFor(uid);
  const publicConfig = () => ({ label: cfg.label, ...(cfg.messages ? { messages: true } : {}) });
  return { routes, recheck, sweep, forget, publicConfig, status };
}
