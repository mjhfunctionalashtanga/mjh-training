/* The calls to theyoga.club's REST API, made as the member with their WordPress application
 * password (Basic auth). Only ever to the configured TYC_SITE: the `site_url` WordPress hands
 * back after the authorize screen is never used as an address.
 *
 * Errors carry a short code and nothing else. The password, the login and the Authorization
 * header never go into an Error, so nothing that logs one can leak them:
 *   auth   401/403: the app password was revoked or is wrong
 *   down   network error, timeout, 5xx
 *   bad    a 2xx that is not the expected shape, or another 4xx
 *   limit  429 (WordPress's own message budget) */

export class WpError extends Error {
  constructor(code, status = 0) { super('theyoga.club: ' + code); this.code = code; this.status = status; }
}

const TIMEOUT_MS = 10000;

export function createWp({ site, fetch: f = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  const basic = (login, password) => 'Basic ' + Buffer.from(`${login}:${password}`, 'utf8').toString('base64');

  async function call(path, { login, password, method = 'GET', body } = {}) {
    let r;
    try {
      r = await f(site + path, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: basic(login, password),
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        // A redirect would carry the Authorization header somewhere nobody configured.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch { throw new WpError('down'); }
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    if (r.status === 401 || r.status === 403) throw new WpError('auth', r.status);
    if (r.status === 429) throw new WpError('limit', r.status);
    if (r.status >= 500) throw new WpError('down', r.status);
    if (r.status < 200 || r.status >= 300) throw new WpError('bad', r.status);
    if (!data || typeof data !== 'object') throw new WpError('bad', r.status);
    return data;
  }

  return {
    /** Who the app password belongs to: { id, name, email, avatar }. */
    async session(login, password) {
      const d = await call('/wp-json/yogaclub/v1/app/session', { login, password });
      const u = d.user;
      if (!u || !Number.isInteger(u.id) || u.id <= 0) throw new WpError('bad');
      return {
        id: u.id,
        name: typeof u.name === 'string' ? u.name : '',
        email: typeof u.email === 'string' ? u.email : '',
        avatar: typeof u.avatar_url === 'string' ? u.avatar_url : ''
      };
    },
    /** { userId, pass } from /tyc/v1/me/training-pass. Only `training_pass: true` is a pass. */
    async trainingPass(login, password) {
      const d = await call('/wp-json/tyc/v1/me/training-pass', { login, password });
      if (!Number.isInteger(d.user_id)) throw new WpError('bad');
      return { userId: d.user_id, pass: d.training_pass === true };
    },
    async conversation(login, password) {
      return call('/wp-json/yogaclub/v1/app/conversation', { login, password });
    },
    async send(login, password, message) {
      return call('/wp-json/yogaclub/v1/app/conversation', { login, password, method: 'POST', body: { message } });
    },
    /** Revokes this very app password (WordPress core: introspect, then delete by uuid). */
    async revoke(login, password) {
      const me = await call('/wp-json/wp/v2/users/me/application-passwords/introspect', { login, password });
      if (typeof me.uuid !== 'string' || !/^[0-9a-f-]{36}$/i.test(me.uuid)) throw new WpError('bad');
      const out = await call('/wp-json/wp/v2/users/me/application-passwords/' + me.uuid, { login, password, method: 'DELETE' });
      return out.deleted === true;
    }
  };
}

/** WordPress's conversation answer, as the app's rows. The route's exact shape is not pinned down
 *  yet (docs/dev/tyc-signin.md), so this reads the likely spellings and drops anything else. */
export function threadRows(d) {
  const list = Array.isArray(d) ? d
    : Array.isArray(d?.messages) ? d.messages
      : Array.isArray(d?.rows) ? d.rows
        : Array.isArray(d?.items) ? d.items
          : Array.isArray(d?.thread?.messages) ? d.thread.messages : [];
  const out = [];
  for (const m of list.slice(-500)) {
    if (!m || typeof m !== 'object') continue;
    const body = [m.body, m.message, m.text, m.content].find(v => typeof v === 'string');
    if (body === undefined) continue;
    const dir = m.direction === 'out' ? 'out' : 'in';
    const when = [m.created_at, m.created, m.at, m.date, m.time].find(v => typeof v === 'string' || typeof v === 'number');
    const at = typeof when === 'number' ? (when < 1e12 ? when * 1000 : when) : when ? Date.parse(when.includes('T') || when.endsWith('Z') ? when : when.replace(' ', 'T') + 'Z') : NaN;
    out.push({
      id: String(m.id ?? out.length),
      direction: dir,
      body: body.slice(0, 4000),
      at: Number.isFinite(at) ? at : null,
      ...(dir === 'out' && typeof m.author === 'string' ? { author: m.author.slice(0, 80) } : {})
    });
  }
  return out;
}
