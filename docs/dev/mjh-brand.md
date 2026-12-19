# InTrain brand layer (formerly MJH Training)

The `mjh` branch is openGym with a light rebrand: people see "InTrain" (renamed from "MJH Training"
on 2026-12-19; website intrain.cc, web app app.intrain.cc, training.mjh.yoga keeps working), the
elephant icon and the orange (#e47b02). InTrain is free and open source (AGPL v3), for anyone: on
the device with no account, signed in to the owner's server, or connected to their own server. Everything else stays upstream's, so the weekly upstream merge stays
small. This file lists every file the rebrand touches. If an upstream merge conflicts in one of
them, keep upstream's change and put the MJH line back.

## The one place to change the brand

`frontend/src/brand.js` (fork-only, never conflicts): `APP_NAME`, `WORDMARK` (the two-part word
mark on cards and printouts, "In" + "Train"), `WEBSITE`, `UPSTREAM_NAME`, `UPSTREAM_AUTHOR`,
`SOURCE_URL` and `BRAND_ACCENT` (key `mjh`, kept because profiles store it; swatch name "InTrain orange"). The code reads it from there.

## Files touched

| File | What changed | Conflict risk |
|---|---|---|
| `frontend/src/brand.js` | new: the brand constants | none (fork-only) |
| `frontend/src/components/MjhLogo.jsx` | new: icon and "InTrain" lockup for sign-in and welcome | none (fork-only) |
| `frontend/src/components/BrandLogo.jsx` | default export renamed `OpenGymLogo`; the default now re-exports `MjhLogo` (last two lines) | low |
| `frontend/src/lib/format.js` | imports `BRAND_ACCENT`; three lines after `ACCENT_INK` add the `mjh` preset (last swatch in the picker) | low, unless upstream edits the accent lists |
| `frontend/src/lib/accent.js` | imports `BRAND_ACCENT`; `NEW_ACCENT = BRAND_ACCENT.key`. `DEFAULT_ACCENT` stays `'lime'`, so existing profiles are not recoloured | low |
| `frontend/src/index.css` | one block after the light `--on-acc` rules: `[data-accent="mjh"]` and its light `--acc-ink` | low |
| `frontend/src/locales/*.js` (all 26) | one line, `'InTrain orange'`, right after each pack's `'Orange'` line. pt-BR has it as an override so the pt inheritance fingerprint holds | low, one line each |
| `frontend/src/views/Home.jsx` | the heading with no one signed in shows `APP_NAME` | low |
| `frontend/src/views/Settings.jsx` | imports `APP_NAME`/`UPSTREAM_NAME`; About adds "InTrain is built on openGym by Duarte Santos." above the openGym version, licence and media credits (kept as they are) | low |
| `frontend/index.html` | `<title>`, description, `apple-mobile-web-app-title` (head tags only) | low |
| `frontend/src/lib/routine-link.js` (+ test) | `LINK_BASE` is `https://${WEBSITE}/r`; reads `intrain.cc/r` and `APP_SCHEME://r` besides upstream's forms; `withScheme`, `routinePayloadFromText` | medium, upstream owns the file |
| `frontend/src/components/RoutineShare.jsx` (+ test) | `SHARED_WORKOUTS_URL`: "Share to the InTrain Community" in the share sheet; links always intrain.cc/r; `pasteRoutineLinkSheet` | medium |
| `frontend/src/views/Plan.jsx` | `HIDDEN.routineLinks`: Plan > Paste a routine link | low, one menu row |
| `website-intrain/r/index.html` | new: the intrain.cc/r page (`landing-decoder.test.js` checks its decoder) | none (fork-only) |
| `frontend/public/manifest.json` | name, short name, description, `theme_color`/`background_color` `#1f2933` | low |
| `frontend/public/sw.js` | the push notification's fallback title | low |
| `frontend/public/icon-180.png`, `icon-512.png`, `badge-96.png` | the elephant mark (binary: on conflict always keep ours) | binary |
| `frontend/src/lib/accent.migration.test.js` | pins `NEW_ACCENT` to `'mjh'`; the fresh-profile checks compare with `NEW_ACCENT` instead of `'brand'` | low |
| `frontend/src/design-review.test.js` | adds `'mjh'` to the list of presets with a light-theme text ink | low |
| `docs/dev/mjh-brand.md` | this file | none |

The iPhone app (bundle ids, URL scheme, icon, default server `brand.js` `DEFAULT_SERVER`, the
`APP_SCHEME` the widget links use) has its own list: [mjh-ios.md](mjh-ios.md).

## Left as openGym on purpose

- Credits, About, the licence line, the NOTICE media attribution and links to the upstream repo.
- The many translated sentences that say "openGym" (help text, Coach, watches, Garmin). They are
  locale keys that tests check; renaming them would touch thousands of lines in every merge.
- The boot screen in `index.html`: its barbell animation and its "openGym could not start" messages.
  Those messages sit in an inline script whose hash is pinned in the Content-Security-Policy
  (`src/lib/csp.test.js`, `web/`), so changing a word there would block the script in production.
- The Android shell, `website/`,
  the server, storage keys and internal identifiers.
- `public/app-icons/` (the phone apps' alternative icons, drawn by `frontend/scripts/app-icons.mjs`).
  That script does not write `public/icon-*.png` or `badge-96.png`, so it never overwrites ours.

## The colour

`#e47b02` is drawn as is in both themes, with `#1f2933` text on filled buttons (5.0:1 at rest,
3.2:1 pressed). As words in the light theme it reads only 2.6:1 on the page, so light-theme text
in the accent uses `#a85200` (4.9:1 on the page, 5.4:1 on white), the ink upstream's Orange preset
already uses. In the dark theme the orange is the text colour as well (5.8:1 on a card).

The light-theme fill stays the true brand orange, 2.6:1 on the page and 2.9:1 on white. That is
under the 3:1 the app asks of a user's own colour for icons and switches (upstream's Orange preset
is lower still, 1.8:1). If it ever needs to clear 3:1, the app's own rule
(`readableIn('#e47b02', 'light')` in `lib/accent.js`) gives `#d07002`: 3.1:1 on the page and 6.0:1
with black text. Set it as a light `--acc` in the `mjh` block of `index.css`.

## The icons

Made from `~/mjh-training/brand/logo.jpg` (the elephant block only, no "MJH YOGA" text) by
`~/mjh-training/brand/make-icons.py` (Pillow), padded on the logo's own brown `#a77f66`:
`icon-180.png` (mark about 80 % of the tile), `icon-512.png` (`any maskable`, the whole mark inside
the central 80 % circle) and `badge-96.png` (the cream elephant head and trunk, white on clear,
for the status bar).
