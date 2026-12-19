// The Vitruvian trainer's three ways in (owner, 2026-12-11): Quick (shown as Just Lift) · Solo ·
// Group; the last one chosen is kept on this device. Its own module so the Start button and Home's
// Just Lift can open the trainer in its quick way without loading the trainer's screen.
export const WAYS = ['quick', 'solo', 'group']
export const WAY_KEY = 'mjh_vitruvian_way_v1'
export const readWay = () => { try { const v = localStorage.getItem(WAY_KEY); return WAYS.includes(v) ? v : 'solo' } catch { return 'solo' } }
export const writeWay = v => { try { localStorage.setItem(WAY_KEY, v) } catch { /* for this visit */ } }
