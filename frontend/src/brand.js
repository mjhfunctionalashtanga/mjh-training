// InTrain (was MJH Training): the fork's brand in one place (docs/dev/mjh-brand.md lists every file that reads it).
// Free and open source (AGPL v3), built on openGym by Duarte Santos.
// openGym is the upstream project this app is built on; credits, licence and help text keep its name.
// Imports nothing, so lib/format.js and lib/accent.js can read it without a cycle.

export const APP_NAME = 'InTrain'
// The word mark in two parts: the first in the text colour, the second in the brand orange.
export const WORDMARK = ['In', 'Train']
// The app's website, printed on shared cards and printouts (not a server the app talks to).
export const WEBSITE = 'intrain.cc'
// The InTrain Community, and its space where people post routines ("Share to the InTrain
// Community" in components/RoutineShare.jsx copies a post and opens this page).
export const COMMUNITY_URL = 'https://intrain.cc/community'
export const SHARED_WORKOUTS_URL = 'https://intrain.cc/community/space/shared-workouts/home'
export const UPSTREAM_NAME = 'openGym'
export const UPSTREAM_AUTHOR = 'Duarte Santos'
// This app's own source (AGPL v3 asks that users of a modified version can get its source).
export const SOURCE_URL = 'https://github.com/mjhfunctionalashtanga/mjh-training'

// Michael's orange (michaeljoelhall.com accent #e47b02), a preset swatch beside openGym's own and
// the one a new profile starts on. `ink` is the text on a filled button: his darkest text colour,
// 5.0:1 on the orange. The light-theme text shade lives in index.css (--acc-ink, 4.9:1 on the page).
export const BRAND_ACCENT = { key: 'mjh', hex: '#e47b02', ink: '#1f2933', name: 'InTrain orange' }

// The phone app's own URL scheme (iOS Info.plist CFBundleURLSchemes, GymLink.scheme in
// ios/App/App/WidgetViews.swift). Upstream's is 'opengym'; links in that form are still read
// (Android and openGym's own pages still send them). docs/dev/mjh-ios.md.
export const APP_SCHEME = 'mjhtraining'

// The server the phone app's "Connect to my server" starts with, so a client only types the
// pairing code (views/MobileOnboarding.jsx ConnectSheet). Any other address can still be typed.
export const DEFAULT_SERVER = 'https://training.mjh.yoga'

// Settings → About links to these (App Store guideline 5.1.1). Served from frontend/public/.
export const PRIVACY_URL = 'https://training.mjh.yoga/privacy/'
export const SUPPORT_URL = 'https://training.mjh.yoga/support/'

// openGym features the InTrain app hides (App Store 1.0, docs/dev/mjh-ios.md "Hidden in MJH
// Training"): they lead back to openGym rather than to this app.
// - appIcons: the alternate home-screen icons are openGym's mark in other colours.
// - nfc: a sticker holds an opengym.ch link, so a tap opens openGym, not this app.
// - routineLinks: was hidden while "Share with a friend" links went through opengym.ch/r. Shown
//   again (2026-12-19): links are https://intrain.cc/r#<routine> now (lib/routine-link.js, the page
//   is website-intrain/r/index.html), and the same rule shows "Share to the InTrain Community".
// - garmin: the Garmin link talks to openGym's own Connect IQ watch app.
// - whatsNew: the "New in 1.4.6" card at start lists openGym's release notes, not this app's.
export const HIDDEN = { appIcons: true, nfc: true, routineLinks: false, garmin: true, whatsNew: true }
