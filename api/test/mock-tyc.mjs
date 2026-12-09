/* A stand-in for theyoga.club (WordPress) for the TYC sign-in tests: core's Application Password
   authorize screen, the plugin's /yogaclub/v1/app/session and /app/conversation, the Training
   Pass route /tyc/v1/me/training-pass (not built on the real site yet: this is its contract), and
   core's introspect/delete for revoking. Never the real site.

   People are { login, password, id, name, email, pass }. `approve` decides what the authorize
   screen does next: true (approve as `as`), false (decline). */
import http from 'node:http';
import crypto from 'node:crypto';

export async function startMockTyc({ people = [] } = {}) {
  const m = {
    people: people.map(p => ({ ...p })),
    approve: true,
    as: null,                 // the login the authorize screen approves as (default: the first person)
    seen: [],                 // every request: { method, path, auth }
    threads: new Map(),       // wp id → rows
    revoked: new Set(),       // revoked passwords
    down: false,              // answer 503 to every REST call
    issued: []                // passwords handed out by the authorize screen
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
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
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
