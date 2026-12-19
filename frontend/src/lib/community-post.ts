// "Share to the InTrain Community" (components/RoutineShare.jsx): a routine as a post ready to
// paste in the community's Shared workouts space (brand.js SHARED_WORKOUTS_URL). The app copies
// it and opens the space; the person pastes and posts it themselves, so nothing goes anywhere
// without them. The post is plain text, so it reads the same wherever it lands:
//
//   Push Day
//   Supersets · 45 min · Upper body
//
//   • Bench press
//   • Overhead press
//   ...
//   +3 more
//
//   https://intrain.cc/r#1.d.q1Yqzk...
import { t } from './i18n-core.js'

/** How many exercise names the post lists before "+N more". */
export const POST_NAMES_MAX = 12

export interface CommunityPostParts {
  /** The routine's name. */
  name: string
  /** One line on how it runs, lib/routine-format.ts formatsOf through RoutineFinder tagLine. */
  summary?: string
  /** The exercise names, in order. */
  names: string[]
  /** The routine link, https://intrain.cc/r#<payload> (lib/routine-link.js). */
  url: string
}

const oneLine = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim()

/** The post's text. */
export function communityPost({ name, summary = '', names, url }: CommunityPostParts, max: number = POST_NAMES_MAX): string {
  const list = (Array.isArray(names) ? names : []).map(oneLine).filter(Boolean)
  const shown = list.slice(0, max).map(n => '• ' + n)
  if (list.length > max) shown.push(t('+{0} more', list.length - max))
  const head = [oneLine(name) || t('Shared routine'), oneLine(summary)].filter(Boolean)
  return [head.join('\n'), shown.join('\n'), url].filter(Boolean).join('\n\n')
}
