/* The member's theyoga.club application password, kept so the server can re-check the Training
 * Pass every day and send messages as them. DATA_DIR/tyc/<uid>.json, 0600, written
 * temp-then-rename, sealed with the integrations' AES-256-GCM helper (integrations/crypto.js),
 * with the user id and field bound in as associated data: copied into another profile's file it
 * does not open. Never in db.json, never in a log or the audit log, never sent to the client.
 *
 * "Disconnect theyoga.club" in Settings deletes the file; so does deleting the account. */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../durable.js';
import { deriveKey, seal, open } from '../integrations/crypto.js';

const okUid = uid => typeof uid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(uid);

export function createTycStore({ dataDir, secret }) {
  const dir = path.join(dataDir, 'tyc');
  const key = deriveKey(secret);
  const file = uid => path.join(dir, uid + '.json');
  const aad = (uid, field) => `tyc|${uid}|${field}`;

  return {
    /** Keeps (or replaces) the credential. */
    put(uid, { login, password }) {
      if (!okUid(uid)) throw new Error('tyc store: bad uid');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const doc = { v: 1, login: seal(key, login, aad(uid, 'login')), password: seal(key, password, aad(uid, 'password')), saved: Date.now() };
      atomicWrite(file(uid), JSON.stringify(doc), 0o600);
    },
    /** { login, password } or null (none kept, or it no longer opens: a changed ./data/secret). */
    get(uid) {
      if (!okUid(uid)) return null;
      let doc;
      try { doc = JSON.parse(fs.readFileSync(file(uid), 'utf8')); } catch { return null; }
      const login = open(key, doc?.login, aad(uid, 'login'));
      const password = open(key, doc?.password, aad(uid, 'password'));
      return login && password ? { login, password } : null;
    },
    has(uid) { return okUid(uid) && fs.existsSync(file(uid)); },
    remove(uid) {
      if (!okUid(uid)) return false;
      try { fs.unlinkSync(file(uid)); return true; } catch { return false; }
    }
  };
}
