import { describe, it, expect } from 'vitest'
import { classLink, classSlugFromUrl, classPlanUrl, classFetchLink, rememberClass, takePendingClass, PENDING_CLASS_KEY, PENDING_CLASS_TTL_MS } from './class-link.ts'
import { routeScannedText } from './scan-route.js'

const loc = { origin: 'https://gym.example', pathname: '/' }
const sub = { origin: 'https://gym.example', pathname: '/myGym/index.html' }
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m } }

describe('class card links', () => {
  it('a card links to this app with the slug behind the hash', () => {
    expect(classLink('class-001', loc)).toBe('https://gym.example/#/class/class-001')
    expect(classLink('Class-001', sub)).toBe('https://gym.example/myGym/#/class/class-001')
    expect(classLink('../etc', loc)).toBe(null)
  })
  it('reads only links into this same app', () => {
    expect(classSlugFromUrl('https://gym.example/#/class/class-001', loc)).toBe('class-001')
    expect(classSlugFromUrl('https://gym.example/index.html#/class/class-042/', loc)).toBe('class-042')
    expect(classSlugFromUrl('https://gym.example/myGym/#/class/x1', sub)).toBe('x1')
    // another server, another base, another scheme, a path in the slug, junk
    expect(classSlugFromUrl('https://evil.example/#/class/class-001', loc)).toBe(null)
    expect(classSlugFromUrl('http://gym.example/#/class/class-001', loc)).toBe(null)
    expect(classSlugFromUrl('https://gym.example/other/#/class/class-001', loc)).toBe(null)
    expect(classSlugFromUrl('https://gym.example/#/class/a/b', loc)).toBe(null)
    expect(classSlugFromUrl('https://gym.example/#/class/%2e%2e', loc)).toBe(null)
    expect(classSlugFromUrl('https://gym.example/#/plan', loc)).toBe(null)
    expect(classSlugFromUrl(42, loc)).toBe(null)
  })
  it('the plan file always comes from this server\'s classes folder', () => {
    expect(classPlanUrl('class-001', loc)).toBe('https://gym.example/classes/plans/class-001.opengym-plan.json')
    expect(classPlanUrl('class-001', sub)).toBe('https://gym.example/myGym/classes/plans/class-001.opengym-plan.json')
    expect(classFetchLink('class-001', loc)).toEqual({ kind: 'routine', slug: 'class-001', planUrl: 'https://gym.example/classes/plans/class-001.opengym-plan.json',
      pageUrl: 'https://gym.example/#/class/class-001', browserUrl: 'https://gym.example/#/class/class-001' })
    expect(classFetchLink('no/slash', loc)).toBe(null)
  })
  it('waits through a sign-in, once, for two hours', () => {
    const st = mem()
    expect(rememberClass('class-007', 1000, st)).toBe(true)
    expect(takePendingClass(2000, st)).toBe('class-007')
    expect(takePendingClass(3000, st)).toBe(null)
    rememberClass('class-007', 1000, st)
    expect(takePendingClass(1000 + PENDING_CLASS_TTL_MS + 1, st)).toBe(null)
    expect(st.m.has(PENDING_CLASS_KEY)).toBe(false)
    st.setItem(PENDING_CLASS_KEY, '{"slug":"../x","at":1}')
    expect(takePendingClass(2, st)).toBe(null)
    st.setItem(PENDING_CLASS_KEY, 'not json')
    expect(takePendingClass(2, st)).toBe(null)
  })
  it('a scanned class card of this server routes to the class', () => {
    expect(routeScannedText('https://gym.example/#/class/class-003', { loc })).toEqual({ kind: 'class', slug: 'class-003' })
    expect(routeScannedText('https://other.example/#/class/class-003', { loc }).kind).toBe('unknown')
  })
})
