/* What a finished workout says on the practice calendar at The Yoga Club (docs/dev/tyc-practice.md):
 * its markers (body, breathing, meditation), its focus in Functional Ashtanga words (joint
 * movements and poses, exactly as ashtanga.tech writes them, plus the openGym body parts), a short
 * readable line, and a link to the one FA page it is about.
 *
 * Pure: the vocabulary (api/tyc/fa-vocab.json, generated) and the exercise lookup are passed in,
 * so the API's node tests and the frontend's vitest both run it as it is
 * (frontend/src/lib/tyc-practice-shape.test.js imports this file, the way lib/coach-local.js
 * imports api/coach/core/). Nothing else in the app needs it, so there is no second copy. */

export const MAX_ITEMS = 20;
export const MAX_ITEM = 60;
export const MAX_TITLE = 120;
export const MAX_NOTE = 300;
export const FA_BASE = 'https://ashtanga.tech/functional-ashtanga/';
export const MARKERS = ['body', 'breathing', 'meditation'];

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const str = v => (typeof v === 'string' ? v : '');
const clip = (s, n) => (s.length > n ? s.slice(0, n).trimEnd() : s);

/** A name as a matching key: accents, case and punctuation off; "Joint", "& Foot" and "&" dropped,
 *  "Spinal" read as "Spine" and "Toes" as "Toe", so "Ankle & Foot Joint Dorsiflexion" and
 *  "Ankle Dorsiflexion" are the same movement, and "Hip Joint External Rotation" is "Hip External
 *  Rotation". */
export function keyOf(s) {
  return str(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter(w => w && w !== 'joint' && w !== 'foot')
    .map(w => (w === 'spinal' ? 'spine' : w === 'toes' ? 'toe' : w)).join(' ');
}

/** The vocabulary made ready for matching: { movements, poses } each [{ title, slug, key }],
 *  longest key first so "Janu Sirsasana A" is found before "Sirsasana A" could be. */
export function prepareVocab(raw) {
  const prep = arr => list(arr).filter(x => typeof x.title === 'string' && x.title)
    .map(x => ({ title: x.title, slug: str(x.slug), key: keyOf(x.title) }))
    .sort((a, b) => b.key.length - a.key.length);
  return { movements: prep(raw?.movements), poses: prep(raw?.poses) };
}

// The FRC protocol words a custom exercise's name ends in ("Hip Joint Flexion PAILs & RAILs").
const PROTOCOL = /\s+(passive stretch|pnf|pails rails|passive range hold|hovers|lift offs|axials|end range conditioning|cars|passive|second page)\b.*$/;

/** The FA entry a name is exactly (after its protocol words), or that it starts with, as whole
 *  words: never one found inside another name ("Sirsasana A" in "Janu Sirsasana A"). */
function headMatch(name, entries) {
  const k = keyOf(name);
  if (!k) return null;
  const bare = k.replace(PROTOCOL, '');
  for (const e of entries) if (e.key === k || e.key === bare) return e;
  for (const e of entries) if (k.startsWith(e.key + ' ')) return e;
  return null;
}

/** A routine's name, read for FA: "<Pose> · FRC prep (short)", "<Movement> · FRC focus", or just
 *  the pose or movement. → { pose, movement } (each an entry or null). */
export function routineFocus(name, vocab) {
  const head = str(name).split(/\s+[·•|]\s+/)[0].trim();
  if (!head) return { pose: null, movement: null };
  const k = keyOf(head);
  const pose = vocab.poses.find(p => p.key === k) || null;
  const movement = pose ? null : vocab.movements.find(m => m.key === k) || null;
  return { pose, movement };
}

/* ---------- markers ---------- */

const BREATH = /\b(pranayama|breath\w*|ujjayi|kumbhaka|nadi|nadi shodhana|kapalabhati|bhastrika|bhramari|anuloma|viloma|sitali|sheetali|sitkari|surya bhedana|chandra bhedana)\b/;
const MEDITATION = /\b(meditat\w*|dhyana|mindfulness|japa|trataka|body scan|yoga nidra)\b/;
// An Ashtanga practice or class, by how TYC names them: "Led <series>", "Mysore", "Ashtanga" with
// practice, class or series (a word or two between is fine: "Ashtanga primary series"), "Primary
// series", "Intermediate series", a "Counted" class and the "Short form". Bare "Ashtanga",
// "counted" or "short" is not enough, and a name with "FRC" in it is a drill, never a practice.
const SERIES = '(primary|intermediate|advanced|second|third)';
const ASHTANGA = new RegExp([
  `\\bled( (ashtanga|half|full))* ${SERIES}\\b`,
  '\\bmysore\\b',
  '\\bashtanga( [a-z0-9]+){0,2} (practice|class|series)\\b',
  '\\b(primary|intermediate) series\\b',
  `\\bcounted( (ashtanga|half|full|led))* (${SERIES.slice(1, -1)}|class|practice|series|ashtanga)\\b`,
  '\\bashtanga counted\\b',
  '\\bshort form( ashtanga)? (ashtanga|primary|practice|class|series)\\b',
  '\\bashtanga short form\\b',
].join('|'));
const DRILL = /\bfrc\b/;
const plain = s => str(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');

/** One name's kind: 'ashtanga', 'breathing', 'meditation' or null (training, the default). */
export function kindOf(name) {
  const p = ' ' + plain(name) + ' ';
  if (ASHTANGA.test(p) && !DRILL.test(p)) return 'ashtanga';
  if (MEDITATION.test(p)) return 'meditation';
  if (BREATH.test(p)) return 'breathing';
  return null;
}

/**
 * The markers of a session from the names in it.
 *   routines   the routine (and workout) names
 *   exercises  the names of the exercises done
 * An Ashtanga practice (ASHTANGA above: Led <series>, Mysore, Ashtanga practice/class/series,
 * Primary or Intermediate series, Counted, Short form) is all three. A breath or meditation routine
 * or exercise adds its marker; "body" stays unless every name there is breath or meditation work.
 * Nothing at all is "body". Always in the order body, breathing, meditation.
 */
export function markersOf(routines = [], exercises = []) {
  const names = [...routines, ...exercises].filter(n => str(n).trim());
  const kinds = names.map(kindOf);
  if (kinds.includes('ashtanga')) return [...MARKERS];
  const out = new Set();
  if (kinds.includes('breathing')) out.add('breathing');
  if (kinds.includes('meditation')) out.add('meditation');
  // A routine called "Pranayama" with no exercises is breath work only; a strength routine with a
  // breathing drill at the end is still a body session.
  const exKinds = exercises.filter(n => str(n).trim()).map(kindOf);
  const bodyWork = exKinds.length ? exKinds.some(k => k === null) : !out.size;
  if (bodyWork || !out.size) out.add('body');
  return MARKERS.filter(m => out.has(m));
}

/* ---------- the whole entry ---------- */

const done = s => (s?.sides ? s.sides.L?.done === true || s.sides.R?.done === true : s?.done === true);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const uniq = arr => [...new Set(arr.filter(Boolean))];
const capList = arr => uniq(arr.map(x => clip(str(x).trim(), MAX_ITEM))).slice(0, MAX_ITEMS);

/** The calendar date of an instant in `tz` (UTC when unset or not a zone). */
export function dayIn(ms, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
    const g = t => parts.find(p => p.type === t)?.value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch { return new Date(ms).toISOString().slice(0, 10); }
}

/** The day the workout counts for on the member's own calendar: the day the app filed it under
 *  (`d`, the device's local date), else its end or start in the zone the app reports
 *  (reminder.tz), else UTC. */
export function localDateOf(w, state) {
  if (typeof w?.d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(w.d)) return w.d.slice(0, 10);
  const at = num(w?.end) || num(w?.start);
  if (!at) return null;
  return dayIn(at, state?.reminder?.tz || state?.checkin?.tz || null);
}

/** The routine names a workout was started from (routineIds, or the older routineId). */
export function routineNamesOf(w, state) {
  const ids = Array.isArray(w?.routineIds) && w.routineIds.length ? w.routineIds : w?.routineId != null ? [w.routineId] : [];
  const rs = list(state?.routines);
  return uniq(ids.map(id => str(rs.find(r => String(r.id) === String(id))?.name).trim()));
}

/**
 * The calendar entry's own fields for workout `w` of profile `state`:
 *   { local_date, title, duration_min, note, markers, focus: { joints, poses, muscles }, link? }
 * `exercise(id)` answers { n, bp } for a library exercise (the profile's own come from
 * state.customEx, `n`/`bp`, or `name`). Only exercises with a set done count; a workout with none
 * done is read from its routine names alone.
 */
export function practiceShape(w, state, { vocab, exercise = () => null }) {
  const own = new Map(list(state?.customEx).map(c => [String(c.id), c]));
  const lookup = id => {
    const c = own.get(String(id));
    if (c) return { n: str(c.n) || str(c.name), bp: str(c.bp) };
    const l = exercise(String(id));
    return l ? { n: str(l.n), bp: str(l.bp) } : { n: '', bp: '' };
  };
  const entries = list(w?.entries).filter(e => list(e.sets).some(done));
  const exs = entries.map(e => lookup(e.id)).filter(x => x.n);
  const routines = routineNamesOf(w, state);
  const wname = str(w?.name).trim();
  const names = uniq([...routines, ...(wname && !routines.includes(wname) ? [wname] : [])]);

  const rf = names.map(n => routineFocus(n, vocab));
  const poses = uniq([...rf.map(r => r.pose?.title), ...exs.map(x => headMatch(x.n, vocab.poses)?.title)]);
  const joints = uniq([...rf.map(r => r.movement?.title), ...exs.map(x => headMatch(x.n, vocab.movements)?.title)]);
  const muscles = uniq(exs.map(x => x.bp));

  // One FA page the session is about: the routines name exactly one pose (and that pose only), or
  // no pose and exactly one movement.
  const rPoses = uniq(rf.map(r => r.pose?.slug)), rMoves = uniq(rf.map(r => r.movement?.slug));
  const link = rPoses.length === 1 ? `${FA_BASE}?pose=${encodeURIComponent(rPoses[0])}`
    : !rPoses.length && rMoves.length === 1 ? `${FA_BASE}?movements=${encodeURIComponent(rMoves[0])}` : null;

  const start = num(w?.start), end = num(w?.end);
  const focusLine = [...poses, ...joints];
  const noteParts = focusLine.length ? focusLine : uniq(exs.map(x => x.n));
  let note = '';
  for (const p of noteParts) {
    const next = note ? `${note}, ${p}` : p;
    if (next.length > MAX_NOTE) break;
    note = next;
  }
  const title = clip(routines[0] || wname || 'Workout', MAX_TITLE);
  return {
    local_date: localDateOf(w, state),
    title,
    duration_min: start && end && end > start ? Math.max(1, Math.round((end - start) / 60000)) : null,
    ...(note ? { note } : {}),
    markers: markersOf(names, exs.map(x => x.n)),
    focus: { joints: capList(joints), poses: capList(poses), muscles: capList(muscles) },
    ...(link ? { link } : {}),
  };
}
