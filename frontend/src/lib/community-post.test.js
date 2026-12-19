import { describe, it, expect } from 'vitest'
import { communityPost, POST_NAMES_MAX } from './community-post.ts'

const url = 'https://intrain.cc/r#1.d.q1YqzkxRslIqS8wpTVWqBQA'

describe('the community post', () => {
  it('name, the line on how it runs, the exercises, the link', () => {
    expect(communityPost({ name: 'Push Day', summary: 'Supersets · 45 min · Upper body', names: ['Bench press', 'Overhead press'], url })).toBe(
      'Push Day\nSupersets · 45 min · Upper body\n\n• Bench press\n• Overhead press\n\n' + url)
  })
  it('lists twelve exercises, then how many more', () => {
    const names = Array.from({ length: 15 }, (_, i) => 'Move ' + (i + 1))
    const text = communityPost({ name: 'Long one', names, url })
    expect(POST_NAMES_MAX).toBe(12)
    expect(text).toContain('• Move 12\n+3 more\n\n' + url)
    expect(text).not.toContain('Move 13')
    expect(text.startsWith('Long one\n\n• Move 1\n')).toBe(true)
  })
  it('keeps each part on one line and skips what is empty', () => {
    expect(communityPost({ name: '  Pull\n day ', summary: '', names: ['Row\nseated', '', '  '], url })).toBe('Pull day\n\n• Row seated\n\n' + url)
    expect(communityPost({ name: '', names: [], url })).toBe('Shared routine\n\n' + url)
  })
})
