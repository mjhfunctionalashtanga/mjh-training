// MJH fork: POST /api/workouts/append (docs/dev/mjh-tvos.md, "Saving sets").
//
// The Apple TV app saves a finished Vitruvian set without ever holding the whole profile: it sends
// the set, and the server files it into the stored document as one more workout. The TV cannot
// PUT /api/data safely: Foundation does not keep the document's key order, and sync-stamps.js
// compares records as JSON text, so a round trip through Swift would read as an edit of every
// record and win them all over the other devices' newer edits.
//
// The workout is the one the web's Vitruvian trainer files for the same set
// (frontend/src/lib/vitruvian/log-set.ts setLogInput, then lib/log-workout.js buildLoggedWorkout
// and appendLoggedWorkout, with the set row marked by settings-shape.ts markVitruvianRow): named
// "Vitruvian", one entry, one done set of the working reps at kg per cable x 2 (0 for Echo), the
// row carrying `src: 'vitruvian'` and the settings as `vit`. Two things the web does are left out
// here, because the API cannot import the frontend's exercise library (CLAUDE.md, "Code that exists
// twice on purpose"): PR badges (`prs` stays empty) and the confirmed weight (`exWeights`). A
// muscle snapshot is only made for a custom exercise, which the TV does not pick.
//
// Pure: server.js reads the document, calls appendSet, and commits the result through the same
// commitState a PUT uses, with nothing awaited in between.

const LB_TO_KG = 0.45359237;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const EXERCISE = /^[A-Za-z0-9_.-]{1,64}$/;
const MODES = ['oldSchool', 'pump', 'tut', 'tutBeast', 'eccentricOnly', 'echo'];
const ECHO_LEVELS = ['hard', 'harder', 'hardest', 'epic'];
const MODE_LABELS = { oldSchool: 'Old School', pump: 'Pump', tut: 'TUT', tutBeast: 'TUT Beast', eccentricOnly: 'Eccentric Only', echo: 'Echo' };
const DAY_MS = 86400000;

const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** settings-shape.ts cleanVitruvianSettings: the shared shape, or null. */
export function cleanVitruvianSettings(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  if (x.v !== undefined && x.v !== 1) return null;
  if (!MODES.includes(x.mode)) return null;
  const out = { v: 1, mode: x.mode };
  if (x.justLift === true) out.justLift = true;
  else {
    const reps = num(x.reps);
    if (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 30) return null;
    out.reps = reps;
  }
  if (x.mode === 'echo') {
    const ecc = num(x.eccentricPct);
    if (!ECHO_LEVELS.includes(x.echoLevel) || ecc === null || !Number.isInteger(ecc) || ecc < 0 || ecc > 150) return null;
    out.echoLevel = x.echoLevel;
    out.eccentricPct = ecc;
  } else {
    const kg = num(x.kgPerCable);
    if (kg === null || kg < 0.5 || kg > 100 || Math.round(kg * 2) !== kg * 2) return null;
    out.kgPerCable = kg;
    const prog = num(x.progressionKg);
    if (prog !== null && prog !== 0) {
      if (prog < -3 || prog > 3) return null;
      out.progressionKg = prog;
    }
  }
  return out;
}

const fmtKg = kg => String(Math.round(kg * 10) / 10);

/**
 * The workout for one set, or { error }. `body`: { id, d, start, end, exercise, reps,
 * kgPerCable?, vit, note? }. `unit` is the profile's ('kg' | 'lb'); `now` the server's clock.
 */
export function buildSetWorkout(body, { unit = 'kg', now = Date.now() } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'set required' };
  const { id, d, exercise } = body;
  if (typeof id !== 'string' || !ID.test(id)) return { error: 'id must be 6-64 letters, digits, - or _' };
  if (typeof d !== 'string' || !ISO.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) return { error: 'd must be YYYY-MM-DD' };
  if (typeof exercise !== 'string' || !EXERCISE.test(exercise)) return { error: 'exercise must be an exercise id' };
  const start = num(body.start), end = num(body.end);
  if (start === null || end === null || end < start || end - start > 6 * 3600000) return { error: 'start and end must be ms, end after start, at most 6 h' };
  // The device's clock may be a little ahead; a set a day in the future, or older than a year, is not one just done.
  if (end > now + DAY_MS || start < now - 366 * DAY_MS) return { error: 'the set is not from the last year' };
  const reps = num(body.reps);
  if (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 100) return { error: 'reps must be a whole number 1-100' };
  const vit = cleanVitruvianSettings(body.vit);
  if (!vit) return { error: 'vit must be the Vitruvian settings shape' };
  let kgPerCable = null;
  if (vit.mode !== 'echo') {
    kgPerCable = num(body.kgPerCable);
    if (kgPerCable === null || kgPerCable < 0 || kgPerCable > 100) return { error: 'kgPerCable must be 0-100' };
  }
  const kg = kgPerCable === null ? 0 : Math.round(kgPerCable * 2 * 10) / 10;
  // lib/log-workout.js rowOf: a weight given in kg lands in the profile's unit, to 0.1.
  const w = unit === 'lb' ? Math.round(kg / LB_TO_KG * 10) / 10 : kg;
  const label = vit.mode === 'echo' ? `Echo ${vit.echoLevel[0].toUpperCase()}${vit.echoLevel.slice(1)}` : MODE_LABELS[vit.mode];
  const fallbackNote = kgPerCable === null ? `Vitruvian · ${label}` : `Vitruvian · ${label} · ${fmtKg(kgPerCable)} kg per cable`;
  const note = (typeof body.note === 'string' && body.note.trim() ? body.note.trim() : fallbackNote).slice(0, 500);
  const row = { w, r: reps, done: true, src: 'vitruvian', vit };
  const workout = {
    id, d, start, end,
    routineIds: [], routineId: null,
    name: 'Vitruvian',
    bw: null,
    entries: [{ id: exercise, sets: [row], topW: w || null, target: { id: exercise } }],
    prs: [],
    note,
    vol: w * reps,
  };
  return { workout };
}

/** lib/backfill.js insertChronological. */
export function insertChronological(workouts, w) {
  const key = x => [x.d || '', x.start || 0];
  const [d, s] = key(w);
  let i = workouts.length;
  while (i > 0) {
    const [pd, ps] = key(workouts[i - 1]);
    if (pd < d || (pd === d && ps <= s)) break;
    i--;
  }
  return [...workouts.slice(0, i), w, ...workouts.slice(i)];
}

/**
 * The document with the workout filed (a new object; `doc` is not touched), or
 * { duplicate: true } when a workout with that id is already there (a retry of a saved set).
 * As appendLoggedWorkout: a set logged into the past, or before a later workout, carries its own
 * stamp (sync-merge.js stampWorkout); the document's `_ts` moves forward.
 */
export function appendSet(doc, workout, { now = Date.now() } = {}) {
  const S = JSON.parse(JSON.stringify(doc));
  const list = Array.isArray(S.workouts) ? S.workouts : [];
  if (list.some(x => x && x.id === workout.id)) return { duplicate: true };
  const w = JSON.parse(JSON.stringify(workout));
  const later = list.some(x => x && (x.d > w.d || (x.d === w.d && (Number(x.start) || 0) > w.start)));
  if (later) w._ts = now;
  S.workouts = insertChronological(list, w);
  S._ts = Math.max(now, (Number(S._ts) || 0) + 1);
  return { state: S, workout: w };
}
