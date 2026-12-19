// A Strength check's summary on a set row (MJH Training fork, owner 2026-12-18; the app's
// frontend/src/lib/strength-check.ts writes it): `sc` = { id, i, role: 'w' | 't', lvl, ecc, sd?,
// setup?, m?, cab?: { L, R } }, each figure set { peak, mean, rom, spd, curve: 21 numbers, reps }.
// Kept on a member's projected sets (projections.js) and on sets a coach logs for them (ops.js
// logSet), so their coach's Progress sees the check. Only these fields, only numbers and short
// words, bounded; anything else is dropped, and a row that is not one comes back null.
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const WORD = /^[a-z]{1,12}$/;
const ID = /^[A-Za-z0-9_.:-]{1,40}$/;

function figures(v) {
  if (!isMap(v) || !fin(v.peak, 0, 2000) || !fin(v.mean, 0, 2000)) return null;
  const curve = Array.isArray(v.curve) && v.curve.length === 21 && v.curve.every(x => fin(x, 0, 2000)) ? v.curve.map(x => Math.round(x * 10) / 10) : [];
  return {
    peak: Math.round(v.peak * 10) / 10, mean: Math.round(v.mean * 10) / 10,
    rom: fin(v.rom, 0, 1e6) ? Math.round(v.rom) : 0, spd: fin(v.spd, 0, 1e6) ? Math.round(v.spd) : 0,
    curve, reps: fin(v.reps, 0, 30) ? Math.round(v.reps) : 0,
  };
}

/** The cleaned `sc`, or null. */
export function cleanCheckRow(v) {
  if (!isMap(v) || typeof v.id !== 'string' || !ID.test(v.id) || (v.role !== 'w' && v.role !== 't')) return null;
  const out = { id: v.id, i: fin(v.i, 0, 9) ? Math.floor(v.i) : 0, role: v.role, lvl: typeof v.lvl === 'string' && WORD.test(v.lvl) ? v.lvl : 'harder', ecc: fin(v.ecc, 0, 150) ? Math.round(v.ecc) : 100 };
  if (v.sd === 'L' || v.sd === 'R') out.sd = v.sd;
  if (typeof v.setup === 'string' && v.setup.trim()) out.setup = v.setup.replace(/\s+/g, ' ').trim().slice(0, 120);
  const m = figures(v.m);
  if (m) out.m = m;
  const L = figures(v.cab?.L), R = figures(v.cab?.R);
  if (L && R) out.cab = { L, R };
  return out;
}
