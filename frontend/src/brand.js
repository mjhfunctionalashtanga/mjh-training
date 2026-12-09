// MJH Training: the fork's brand in one place (docs/dev/mjh-brand.md lists every file that reads it).
// openGym is the upstream project this app is built on; credits, licence and help text keep its name.
// Imports nothing, so lib/format.js and lib/accent.js can read it without a cycle.

export const APP_NAME = 'MJH Training'
export const APP_SHORT = 'MJH'
export const UPSTREAM_NAME = 'openGym'

// Michael's orange (michaeljoelhall.com accent #e47b02), a preset swatch beside openGym's own and
// the one a new profile starts on. `ink` is the text on a filled button: his darkest text colour,
// 5.0:1 on the orange. The light-theme text shade lives in index.css (--acc-ink, 4.9:1 on the page).
export const BRAND_ACCENT = { key: 'mjh', hex: '#e47b02', ink: '#1f2933', name: 'MJH orange' }

// The phone app's own URL scheme (iOS Info.plist CFBundleURLSchemes, GymLink.scheme in
// ios/App/App/WidgetViews.swift). Upstream's is 'opengym'; links in that form are still read
// (Android and openGym's own pages still send them). docs/dev/mjh-ios.md.
export const APP_SCHEME = 'mjhtraining'

// The server the phone app's "Connect to my server" starts with, so a client only types the
// pairing code (views/MobileOnboarding.jsx ConnectSheet). Any other address can still be typed.
export const DEFAULT_SERVER = 'https://training.mjh.yoga'
