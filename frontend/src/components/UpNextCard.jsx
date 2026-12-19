// The "Up next" card in the Vitruvian trainer (MJH Training fork, owner 2026-12-18; lib/up-next.ts,
// lib/up-next-cues.ts; docs/dev/vitruvian.md "Up next"): before each exercise and between circuits,
// the exercise (its moving picture, through the app's own Media and its animation quality), how it
// is set up, how the part runs, a few cues, and the rest counting down, the next person's own when
// training together. Shown between sets only; the set starting takes it away. It shows: it never
// starts, stops or arms a set, and Lift to start (Auto) runs beside it as ever.
import Media from './Media.jsx'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'

/**
 * `v`: { exId, name, about, who, where, setup, mode, weight, explain, plan, format, cues: string[], stations: [{ id, name, what }],
 * rest: { text, label, color, stage } | null, restWho: string (taking turns: whose rest it is), ready: string (TV only) }. `children`: what goes under it (Skip rest).
 */
export function UpNextCard({ v, children = null }) {
  if (!v) return null
  const ex = v.exId ? exOr(String(v.exId)) : null
  const media = ex && !ex.missing
  return <section className="un" aria-label={t('Up next')} data-upnext-card={v.exId || 'stations'} style={v.rest ? { '--un-rest': v.rest.color } : undefined}>
    <style>{UN_CSS}</style>
    <div className="un-top">
      <span className="un-eyebrow">{t('Up next')}{v.where ? <span className="un-where" data-upnext-where> · {v.where}</span> : null}</span>
      {/* The ready line names them already. */}
      {/* Taking turns, the rest box names them already. */}
      {v.who && !v.restWho && <span className="un-who" data-upnext-who>{v.who}</span>}
    </div>
    {v.rest && <div className="un-rest" role="timer" aria-live="off" data-upnext-rest={v.rest.stage}>
      {/* The big time says how long: beside it only who ("Sam · Left", "Sam · Left · ready" once it
          is over) and the stage ("Rest", "Rest's up", "Too long"); "ready in 0:42" is for the board and TV. */}
      <span className="un-rest-label">
        {v.restWho && <span className="un-rest-who" data-upnext-rest-who>{v.rest.stage === 'rest' ? v.restWho : t('{0} · ready', v.restWho)}</span>}
        <span className="un-rest-stage" data-upnext-rest-stage>{v.rest.label}</span>
      </span>
      <span className="un-rest-big" data-upnext-rest-time>{v.rest.text}</span>
    </div>}
    <div className={'un-body' + (media ? ' has-media' : '')}>
      {media && <div className="un-media" data-upnext-media><Media ex={ex} compact /></div>}
      <div className="un-main">
        <h2 className="un-name" data-upnext-name>{v.name}</h2>
        {/* The machine's mode, on a Vitruvian exercise only: its name, the weight, its line. */}
        {v.mode && <div className="un-machine" data-upnext-setup={v.setup}>
          <div className="un-mode"><span className="un-tag">Vitruvian</span><span data-upnext-mode>{v.mode}</span>{v.weight ? <span className="un-weight"> · {v.weight}</span> : null}</div>
          {v.explain && <div className="un-explain" data-upnext-explain>{v.explain}</div>}
        </div>}
      </div>
    </div>
    {/* The format, for any exercise: how the part runs, and what that means. */}
    {(v.plan || v.format) && <div className="un-format">
      {/* Each piece kept whole when the line wraps ("About 6 min", not "About 6 / min"). */}
      {v.plan && <div className="un-plan" data-upnext-plan>{v.plan.split(' · ').map((x, i) => <span key={i}>{i ? ' · ' : ''}<span className="un-nowrap">{x}</span></span>)}</div>}
      {v.format && <div className="un-format-line sub" data-upnext-format>{v.format}</div>}
    </div>}
    {v.cues?.length > 0 && <ol className="un-cues" data-upnext-cues={v.cuesFrom || ''}>
      {v.cues.map((c, i) => <li key={i} data-upnext-cue>{c}</li>)}
    </ol>}
    {v.stations?.length > 0 && <ul className="un-stations" data-upnext-stations>
      {v.stations.map((s, i) => <li key={i}><span>{s.name}</span>{s.what ? <span className="sub">{s.what}</span> : null}</li>)}
    </ul>}
    {v.about && !v.cues?.length && <p className="un-about sub">{v.about}</p>}
    {children}
  </section>
}

const UN_CSS = `
.un { --un-rest: var(--acc); position: relative; min-width: 0; max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere; border-radius: 22px; padding: 16px 18px 18px; margin: 8px 0 14px;
  background: var(--surface, rgba(127,127,127,.08)); border: 1px solid var(--sep, rgba(127,127,127,.25)); }
.un-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.un-eyebrow { min-width: 0; font-size: 13px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--acc); }
.un-where { letter-spacing: 0; text-transform: none; font-weight: 700; color: var(--label-2, inherit); }
.un-who { flex: none; max-width: 60%; font-size: 17px; font-weight: 800; border-radius: 999px; padding: 4px 12px; background: color-mix(in srgb, var(--acc) 14%, transparent); color: var(--acc); overflow-wrap: anywhere; text-align: end; }
.un-rest { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-radius: 16px; padding: 10px 16px; margin: 4px 0 12px;
  background: color-mix(in srgb, var(--un-rest) 16%, transparent); border: 2px solid var(--un-rest); transition: background-color .4s, border-color .4s; }
.un-rest-label { flex: 1 1 140px; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 18px; font-weight: 800; color: var(--un-rest); overflow-wrap: anywhere; }
.un-rest-who { font-size: 20px; }
.un-rest-stage { font-size: 15px; font-weight: 700; opacity: .9; }
.un-rest-big { margin-inline-start: auto; font-size: 54px; font-weight: 800; line-height: 1; color: var(--un-rest); font-variant-numeric: tabular-nums; }
.un-body { display: grid; gap: 14px; align-items: center; }
.un-body.has-media { grid-template-columns: minmax(96px, 34%) 1fr; }
.un-media .exmedia { margin: 0; border-radius: 14px; overflow: hidden; max-height: 200px; }
.un-media img, .un-media video { max-height: 200px; object-fit: contain; }
.un-main { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.un-name { margin: 0; font-size: 28px; line-height: 1.12; font-weight: 800; overflow-wrap: anywhere; }
.un-machine { display: flex; flex-direction: column; gap: 4px; }
.un-mode { font-size: 18px; font-weight: 700; display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; }
.un-tag { font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; border-radius: 6px; padding: 2px 7px;
  color: var(--acc); border: 1.5px solid color-mix(in srgb, var(--acc) 55%, transparent); }
.un-weight { font-weight: 600; }
.un-explain { font-size: 16px; line-height: 1.35; font-style: italic; opacity: .85; }
.un-format { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--sep, rgba(127,127,127,.25)); }
.un-plan { font-size: 16px; font-weight: 700; }
.un-nowrap { white-space: nowrap; }
.un-format-line { font-size: 14px; line-height: 1.35; margin-top: 2px; }
.un-cues { list-style: none; counter-reset: un; margin: 14px 0 0; padding: 0; display: grid; gap: 8px; }
.un-cues li { counter-increment: un; display: grid; grid-template-columns: 28px 1fr; gap: 10px; align-items: baseline; font-size: 19px; line-height: 1.3; font-weight: 600; }
.un-cues li::before { content: counter(un); display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%;
  font-size: 14px; font-weight: 800; background: color-mix(in srgb, var(--acc) 16%, transparent); color: var(--acc); }
.un-stations { list-style: none; margin: 12px 0 0; padding: 0; }
.un-stations li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--sep, rgba(127,127,127,.25)); font-size: 18px; }
.un-about { margin: 10px 0 0; }
@media (max-width: 380px) { .un-body.has-media { grid-template-columns: 1fr; } .un-media { max-width: 220px; } }
@media (min-width: 700px) { .un-name { font-size: 34px; } .un-cues li { font-size: 21px; } .un-rest-big { font-size: 64px; } }
`
