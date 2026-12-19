// The rest timer between Quick sets (owner, 2026-12-17; lib/vitruvian/quick-rest.ts,
// docs/dev/vitruvian.md "Quick's rest timer"). A Quick set ends: the rest counts down in green, is up
// at 0:00 (amber, a short tone, or "Rest’s up" with Voice) and goes red ("Too long") past it. The
// next set (a tap, a voice start or Auto's grab) clears it. It shows and sounds only: it never starts
// a set, never changes the load and never sends anything to the machine.
import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Segmented } from './ui.jsx'
import { sayCue, playTones, restView, restChipText, readQuickRest, writeQuickRest, QUICK_REST_CHOICES, QUICK_REST_UP_TONES } from './VitruvianMachine.jsx'

const LABELS = { rest: () => t('Rest'), up: () => t('Rest’s up'), over: () => t('Too long') }
export const restLabel = stage => (LABELS[stage] || LABELS.rest)()

/** A word being spoken right now (the web's speech; the apps' own voice cannot be asked): the tone waits. */
const speaking = () => { try { return !!(typeof window !== 'undefined' && window.speechSynthesis?.speaking) } catch { return false } }

/**
 * `on`: Quick, your own set; `inSet`: a countdown or a set running (it clears the timer); `sounds`:
 * the rep sounds (Voice says the words at 0:00, otherwise a short tone). `begin(at)` when a set ends.
 */
export function useQuickRest({ on, inSet, sounds }) {
  const [len, setLen] = useState(readQuickRest)
  const [from, setFrom] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const cued = useRef(null)
  const soundsRef = useRef(sounds)
  soundsRef.current = sounds
  const active = on && !inSet && from !== null
  // The next set, or leaving Quick: gone, not paused.
  useEffect(() => { if (from !== null && (inSet || !on)) setFrom(null) }, [inSet, on])
  // A wall clock, drawn again only when the second or the stage changes.
  useEffect(() => {
    if (!active) return undefined
    let shown = ''
    const step = () => {
      const at = Date.now()
      const v = restView(from, len, at)
      const k = `${v.text}|${v.stage}`
      if (k !== shown) { shown = k; setNow(at) }
      // 0:00, once per rest; never over a word being spoken (it waits for the next tick).
      if (v.stage !== 'rest' && cued.current !== from && !speaking()) {
        cued.current = from
        if (v.sec > -5) {
          try { if (soundsRef.current === 'voice') sayCue({ text: 'Rest’s up' }, true); else playTones(QUICK_REST_UP_TONES) } catch { /* sound is an extra */ }
        }
      }
    }
    step()
    const iv = setInterval(step, 250)
    return () => clearInterval(iv)
  }, [active, from, len])
  const pick = sec => { setLen(sec); writeQuickRest(sec) }
  return {
    view: active ? restView(from, len, Math.max(now, from)) : null,
    len,
    pick,
    begin: at => { cued.current = null; setFrom(at); setNow(at) },
    clear: () => setFrom(null),
  }
}

/** The length to rest, kept on this device: 60 · 90 · 2:00 · 3:00. */
export function QuickRestChips({ len, onPick }) {
  return <div className="qr-chips" data-quick-rest-pick={len}>
    <span className="sub">{t('Rest between sets')}</span>
    <Segmented options={QUICK_REST_CHOICES.map(s => ({ value: s, label: restChipText(s) }))} value={len} onChange={v => onPick(Number(v))} />
  </div>
}

/** The big timer on the lift view: the time, the word, the colour (green, amber, red). */
export function QuickRestPanel({ view, len, onPick, onDone }) {
  if (!view) return null
  return <div className="qr" role="timer" aria-live="off" data-quick-rest={view.stage} style={{ '--qr': view.color }}>
    <style>{QR_CSS}</style>
    <div className="qr-label" data-quick-rest-label>{restLabel(view.stage)}</div>
    <div className="qr-big" data-quick-rest-time>{view.text}</div>
    <QuickRestChips len={len} onPick={onPick} />
    {onDone && <button type="button" className="btn sm" onClick={onDone} data-quick-rest-done>{t('Hide timer')}</button>}
  </div>
}

const QR_CSS = `
.qr { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; border-radius: 20px; padding: 16px 20px; margin: 8px 0 12px;
  background: color-mix(in srgb, var(--qr) 16%, transparent); border: 3px solid var(--qr); transition: background-color .4s, border-color .4s; }
.qr-label { font-size: 22px; font-weight: 800; color: var(--qr); text-transform: uppercase; letter-spacing: .04em; }
.qr-big { font-size: 72px; font-weight: 800; line-height: 1; color: var(--qr); font-variant-numeric: tabular-nums; }
.qr-chips { display: flex; flex-direction: column; gap: 6px; width: 100%; max-width: 420px; }
`
