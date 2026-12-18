#!/usr/bin/env node
// Prints the tags the app works out for every routine in a plan file (src/lib/routine-tags.js), so
// a coach can glance over them: time, focus, where and collection, with "?" on each guess. Reads the
// file, prints to the terminal, writes nothing.
//
//   node scripts/routine-tags.mjs path/to/plan.opengym-plan.json [more files…] [--coach] [--member Sam ...] [--low]
//
// --coach        sort the routines the way Coach mode does
// --member NAME  a member on the roster (repeat it): "NAME · …" routines are theirs; the rest are
//                your own. Without any, the names that look like people are listed as suggestions.
// --low          only the routines with a guess in them
import { readFileSync } from 'node:fs'
import { EXDB } from '../src/lib/exercises-data.js'
import { routineTags, collectionOf, personPrefixes } from '../src/lib/routine-tags.js'

const args = process.argv.slice(2)
const files = []
let coach = false, onlyLow = false
const people = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--coach') coach = true
  else if (args[i] === '--low') onlyLow = true
  else if (args[i] === '--member') people.push(args[++i] || '')
  else files.push(args[i])
}
if (!files.length) {
  console.error('Usage: node scripts/routine-tags.mjs <plan.json> [more…] [--coach] [--member NAME ...] [--low]')
  process.exit(1)
}

const catalogue = new Map(EXDB.map(e => [String(e.id), e]))
const routines = []
const custom = new Map()
for (const f of files) {
  const plan = JSON.parse(readFileSync(f, 'utf8'))
  for (const c of plan.customEx || []) custom.set(String(c.id), c)
  for (const rt of plan.routines || []) routines.push(rt)
}
const exInfo = id => custom.get(id) || catalogue.get(id) || null
const ctx = { coach, people: people.filter(Boolean) }

const mark = (tag, low) => (low.includes(tag) ? '?' : '')
let shown = 0, unsure = 0
for (const rt of routines) {
  const tg = routineTags(rt, exInfo)
  const col = collectionOf(rt, ctx)
  if (tg.low.length) unsure++
  if (onlyLow && !tg.low.length) continue
  shown++
  const time = `${tg.minutes} min (${tg.bucket})${mark('minutes', tg.low)}`
  const focus = (tg.focus.join('+') || '-') + mark('focus', tg.low)
  const where = (tg.where.join('+') || '-') + mark('where', tg.low)
  const group = col.person ? `${col.collection}:${col.person}` : col.collection
  console.log(`${time.padEnd(16)} ${focus.padEnd(18)} ${where.padEnd(20)} ${group.padEnd(16)} ${rt.name}`)
}
if (coach && !ctx.people.length) {
  const named = [...personPrefixes(routines)].filter(([, n]) => n >= 2).map(([p, n]) => `${p} (${n})`)
  if (named.length) console.log(`Names that look like people (add them with --member): ${named.join(', ')}`)
}
console.log(`\n${shown} shown, ${unsure} of ${routines.length} with a guess (marked ?). Set a routine's own tags in the app to fix one.`)
