/* The together session's leaderboard points (MJH Training fork, docs/dev/partner-session.md,
 * "Leaderboard"). Pure, tested in test/together-score.test.js. The server works the board out from
 * the set results it holds and sends it in every snapshot, so every screen shows the same numbers.
 *
 * One set scores:
 *   - 1 point a working rep;
 *   - 1 point per 100 kg moved (reps × the load of a rep, both cables; an Echo set's load is the one
 *     the machine measured);
 *   - an Echo set: 1 point per 10 kg of its peak (both cables);
 *   - the heart: each minute of the set scores its heart-rate zone, 1 to 5 (the zone is worked out
 *     on the lifter's own phone; no reading, nothing).
 * A person's points are the sum over their sets, rounded at the end. Ties share a rank.
 * Weights are kg internally; every screen shows them in its own unit. */

export const POINTS = Object.freeze({ perRep: 1, perKgMoved: 1 / 100, perKgEchoPeak: 1 / 10, perZoneMinute: 1 });

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The points of one set, unrounded, with its parts. */
export function setPoints(r) {
  const reps = Math.max(0, Math.round(num(r?.reps)));
  const loadKg = Math.max(0, num(r?.loadKg));
  const moved = reps * loadKg;
  const echo = r?.mode === 'echo' ? Math.max(0, num(r?.echoPeakKg)) : 0;
  const zone = Math.max(0, Math.min(5, Math.round(num(r?.zone))));
  const minutes = Math.max(0, num(r?.sec)) / 60;
  const heart = zone * minutes * POINTS.perZoneMinute;
  return {
    reps, moved, echo, heart,
    points: reps * POINTS.perRep + moved * POINTS.perKgMoved + echo * POINTS.perKgEchoPeak + heart,
  };
}

/**
 * The board: one row per person who has a set or is in the session, highest first.
 * `people`: [{ key, name, where }]; `results`: Map or object key -> [result].
 */
export function leaderboard(people, results) {
  const get = k => (results instanceof Map ? results.get(k) : results?.[k]) || [];
  const rows = (people || []).map(p => {
    const sets = get(p.key);
    let reps = 0, moved = 0, echoPeak = 0, heart = 0, points = 0;
    for (const r of sets) {
      const s = setPoints(r);
      reps += s.reps; moved += s.moved; heart += s.heart; points += s.points;
      if (s.echo > echoPeak) echoPeak = s.echo;
    }
    return {
      key: p.key, name: p.name, where: p.where, ...(p.num ? { num: p.num } : {}), sets: sets.length, reps,
      movedKg: Math.round(moved), echoPeakKg: Math.round(echoPeak * 10) / 10,
      heartPoints: Math.round(heart), points: Math.round(points),
    };
  });
  rows.sort((a, b) => b.points - a.points || b.reps - a.reps || String(a.name).localeCompare(String(b.name)));
  let rank = 0, prev = null;
  rows.forEach((r, i) => { if (r.points !== prev) { rank = i + 1; prev = r.points; } r.rank = rank; });
  return rows;
}

/*
 * "Most improved" (owner, 2026-12-11: both boards, side by side). Ported from the unmerged
 * mjh-leaderboard branch (frontend/src/lib/leaderboard.ts personScore), the improved view only,
 * so that branch can be retired: everyone is measured against themselves.
 *   - A set's work is reps × its load (both cables), or just reps when it carries no load.
 *   - Its yardstick is the person's own best set of the same exercise from BEFORE the session
 *     (`best`, worked out on their own phone from their own history, same units as the work).
 *     With none (a guest, a friend, a new exercise, or a best in other units than the work), the
 *     person's first set of that exercise this session is the yardstick.
 *   - A person's number is their best single set against its yardstick, as + or - %: 0 is "as good
 *     as your best", +12 is 12 % better. Someone with no set has none and goes last.
 */
export function setWork(r) {
  const reps = Math.max(0, Math.round(num(r?.reps)));
  const loadKg = Math.max(0, num(r?.loadKg));
  return loadKg > 0 ? { work: reps * loadKg, loaded: true } : { work: reps, loaded: false };
}

/** One person's improvement in %, or null with no set that did any work. */
export function improvedPct(sets) {
  const firstOf = new Map();
  let bestRatio = null;
  for (const r of sets || []) {
    const { work, loaded } = setWork(r);
    if (!(work > 0)) continue;
    const ex = typeof r.exId === 'string' && r.exId ? r.exId : '';
    const k = `${ex}\n${loaded ? 'kg' : 'reps'}`;
    if (!firstOf.has(k)) firstOf.set(k, work);
    // A best is reps × kg; a set without a load is compared with its own first set instead.
    const best = loaded && ex && num(r.best) > 0 ? num(r.best) : firstOf.get(k);
    const ratio = work / Math.max(1, best);
    if (bestRatio === null || ratio > bestRatio) bestRatio = ratio;
  }
  return bestRatio === null ? null : Math.round(bestRatio * 100) - 100;
}

/** The "Most improved" board: highest first, nobody without a set ranked last. Ties share a rank. */
export function improvedBoard(people, results) {
  const get = k => (results instanceof Map ? results.get(k) : results?.[k]) || [];
  const rows = (people || []).map(p => {
    const sets = get(p.key);
    return { key: p.key, name: p.name, where: p.where, ...(p.num ? { num: p.num } : {}), sets: sets.length, improvedPct: improvedPct(sets) };
  });
  const v = r => (r.improvedPct === null ? -Infinity : r.improvedPct);
  rows.sort((a, b) => v(b) - v(a) || String(a.name).localeCompare(String(b.name)) || (a.key < b.key ? -1 : 1));
  let rank = 0, prev;
  rows.forEach((r, i) => { if (i === 0 || v(r) !== prev) { rank = i + 1; prev = v(r); } r.rank = rank; });
  return rows;
}
