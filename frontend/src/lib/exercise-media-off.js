// MJH Training fork: a build without the Gym visual exercise stills and animations.
//
// The media are licensed to openGym (NOTICE.md, "Exercise media"); MJH Training ships without them
// (owner decision 2026-12-12). A build leaves them out when VITE_NO_EXERCISE_MEDIA is 1, and every
// MJH build is one: VITE_VITRUVIAN=1 is set only by the fork's own builds (the web image from `mjh`,
// mjh-ios.yml, the release scripts), so it turns this on too unless VITE_NO_EXERCISE_MEDIA=0 says
// otherwise. Upstream sets neither, so for openGym nothing changes.
//
// One rule for every reader: the page (import.meta.env, lib/exercises.js), the build scripts and
// the Dockerfile (process.env: scripts/catalogue/stage-media.mjs, scripts/check-app-media.mjs) and
// vite.config.js. Plain JavaScript, no import.meta here, so Node can import it as it is.
export function exerciseMediaOff(env) {
  const e = env || {}
  if (e.VITE_NO_EXERCISE_MEDIA === '1') return true
  if (e.VITE_NO_EXERCISE_MEDIA === '0') return false
  return e.VITE_VITRUVIAN === '1'
}

// The fields of a catalogue entry that name a media file: the still, the animation and the drawing
// on the other figure (lib/exercises.js imgSrc / gifSrc). Without them an exercise shows what a
// built-in without media always showed: the dumbbell tile in a list, nothing above the sets.
export const MEDIA_FIELDS = ['img', 'gif', 'fv', 'mv']
export function withoutMedia(ex) {
  if (!ex || typeof ex !== 'object') return ex
  for (const k of MEDIA_FIELDS) delete ex[k]
  return ex
}
