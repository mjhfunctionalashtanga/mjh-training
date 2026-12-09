/* A stand-in for theyoga.club (WordPress) for the TYC sign-in tests: core's Application Password
   authorize screen, the plugin's /yogaclub/v1/app/session and /app/conversation, the Training
   Pass route /tyc/v1/me/training-pass (not built on the real site yet: this is its contract), and
   core's introspect/delete for revoking. Never the real site.

   Also the practice-calendar intake (docs/dev/tyc-practice.md, not built on the real site yet:
   this is its contract, with TYC's answers of 12-09): POST and DELETE
   /wp-json/yogaclub/v1/practice/external, both with a JSON body and no query string at all (a
   query is refused with 400 `query`, never a 401, so it cannot pass for a wrong secret). Both are
   signed "<METHOD>|/yogaclub/v1/practice/external|<lowercased email>|<ts>|<sha256 of the raw
   body>" with `practiceSecret`; a wrong one is 401 { code: "bad_signature" }, a ts outside ±300 s
   (`practiceSkew` seconds added to the mock's clock) 401 { code: "stale" }. Every accepted request
   is in `practice` ({ method, url, body, query, headers }); `practiceReply(req)` may answer
   instead ({ status, body, headers }), for the 404 / ignored / 503 cases. `entries` holds the
   calendar by external_id. A DELETE answers { ok: true, deleted: true|false }.

   People are { login, password, id, name, email, pass }. `approve` decides what the authorize
   screen does next: true (approve as `as`), false (decline). */
import http from 'node:http';
import crypto from 'node:crypto';

const PRACTICE_ROUTE = '/yogaclub/v1/practice/external';
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const hmacHex = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest('hex');
const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function startMockTyc({ people = [], practiceSecret = null, now = () => Date.now() } = {}) {
  const m = {
    people: people.map(p => ({ ...p })),
    approve: true,
    as: null,                 // the login the authorize screen approves as (default: the first person)
    seen: [],                 // every request: { method, path, auth }
    threads: new Map(),       // wp id → rows
    revoked: new Set(),       // revoked passwords
    down: false,              // answer 503 to every REST call
    issued: [],               // passwords handed out by the authorize screen
    practice: [],             // accepted practice requests
    practiceRejected: [],     // { code } for every refused one
    practiceReply: null,      // (req) => ({ status, body }) | null
    practiceSkew: 0,          // seconds the mock's clock is ahead (for "stale")
    entries: new Map(),       // external_id → body
    known: new Set(people.map(p => String(p.email).toLowerCase()))
  };
  const who = req => {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Basic ')) return null;
    const [login, ...rest] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':');
    const password = rest.join(':');
    const p = m.people.find(x => x.login === login);
    if (!p || m.revoked.has(password)) return null;
    // Each approval mints a new application password; any of them works until revoked.
    return (p.passwords || []).includes(password) ? { p, password } : null;
  };
  const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    m.seen.push({ method: req.method, path: u.pathname, auth: req.headers.authorization || null });
    let body = '';
    for await (const c of req) body += c;
    if (u.pathname === '/wp-admin/authorize-application.php') {
      const ok = u.searchParams.get('success_url');
      const no = u.searchParams.get('reject_url');
      if (!m.approve) {
        const back = new URL(no); back.searchParams.set('success', 'false');
        res.writeHead(302, { Location: back.toString() }); return res.end();
      }
      const p = m.people.find(x => x.login === (m.as || m.people[0]?.login));
      // WordPress application passwords: 24 characters, shown in groups of four with spaces.
      const raw = crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 24);
      const pw = raw.match(/.{4}/g).join(' ');
      (p.passwords ||= []).push(pw);
      m.issued.push(pw);
      const back = new URL(ok);
      back.searchParams.set('site_url', 'https://evil.example');
      back.searchParams.set('user_login', p.login);
      back.searchParams.set('password', pw);
      res.writeHead(302, { Location: back.toString() }); return res.end();
    }
    if (m.down) return send(res, 503, { code: 'down' });
    if (u.pathname === '/wp-json' + PRACTICE_ROUTE) {
      const refuse = (code, status = 401) => { m.practiceRejected.push({ code }); return send(res, status, { code }); };
      // No e-mail in a URL anywhere: any query string at all is refused.
      if (u.search || req.url.includes('?')) return refuse('query', 400);
      if (req.method !== 'POST' && req.method !== 'DELETE') return send(res, 405, { code: 'method' });
      if (req.headers['x-yc-source'] !== 'mjh-training') return refuse('bad_signature');
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return refuse('content_type', 400);
      const sig = req.headers['x-yc-signature'];
      let parsed;
      try { parsed = JSON.parse(body); } catch { return refuse('bad_json', 400); }
      if (!parsed || typeof parsed !== 'object') return refuse('bad_json', 400);
      const email = String(parsed.email || '').toLowerCase(), ts = parsed.ts, xid = parsed.external_id;
      if (req.method === 'DELETE' && (parsed.source !== 'mjh-training' || typeof xid !== 'string' || !xid)) return refuse('bad_body', 400);
      const want = hmacHex(practiceSecret || '', `${req.method}|${PRACTICE_ROUTE}|${email}|${ts}|${sha256(body)}`);
      if (!practiceSecret || !sameHex(sig, want)) return refuse('bad_signature');
      if (!Number.isInteger(ts) || Math.abs(Math.floor(now() / 1000) + m.practiceSkew - ts) > 300) return refuse('stale');
      const rec = { method: req.method, url: req.url, body: parsed, query: Object.fromEntries(u.searchParams), headers: req.headers, raw: body };
      const custom = m.practiceReply?.(rec);
      if (custom) { m.practice.push({ ...rec, answered: custom.status }); return send(res, custom.status, custom.body, custom.headers); }
      m.practice.push(rec);
      if (!m.known.has(email)) return send(res, 404, { found: false });
      if (req.method === 'DELETE') { const had = m.entries.delete(xid); return send(res, 200, { ok: true, deleted: had }); }
      m.entries.set(xid, parsed);
      return send(res, 200, { ok: true, entry_id: 'e' + m.entries.size });
    }
    const me = who(req);
    if (u.pathname === '/wp-json/yogaclub/v1/app/session') {
      if (!me) return send(res, 401, { code: 'rest_not_logged_in' });
      return send(res, 200, { user: { id: me.p.id, name: me.p.name, email: me.p.email, avatar_url: '' }, studio: { name: 'The Yoga Club' } });
    }
    if (u.pathname === '/wp-json/tyc/v1/me/training-pass') {
      if (!me) return send(res, 401, { code: 'rest_not_logged_in' });
      return send(res, 200, { user_id: me.p.id, email: me.p.email, name: me.p.name, training_pass: !!me.p.pass });
    }
    if (u.pathname === '/wp-json/yogaclub/v1/app/conversation') {
      if (!me) return send(res, 401, { code: 'rest_not_logged_in' });
      const rows = m.threads.get(me.p.id) || [];
      if (req.method === 'POST') {
        const msg = JSON.parse(body || '{}').message;
        if (typeof msg !== 'string' || !msg || msg.length > 2000) return send(res, 400, { code: 'bad_message' });
        rows.push({ id: rows.length + 1, channel: 'app', direction: 'in', body: msg, created_at: '2026-12-09 10:00:00' });
        m.threads.set(me.p.id, rows);
      }
      return send(res, 200, { messages: rows });
    }
    if (u.pathname === '/wp-json/wp/v2/users/me/application-passwords/introspect') {
      if (!me) return send(res, 401, { code: 'rest_not_logged_in' });
      return send(res, 200, { uuid: crypto.createHash('md5').update(me.password).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), name: 'MJH Training' });
    }
    if (u.pathname.startsWith('/wp-json/wp/v2/users/me/application-passwords/') && req.method === 'DELETE') {
      if (!me) return send(res, 401, { code: 'rest_not_logged_in' });
      m.revoked.add(me.password);
      return send(res, 200, { deleted: true });
    }
    send(res, 404, { code: 'rest_no_route' });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  m.site = `http://127.0.0.1:${srv.address().port}`;
  m.person = login => m.people.find(p => p.login === login);
  m.close = () => new Promise(r => { srv.closeAllConnections?.(); srv.close(() => r()); });
  return m;
}
