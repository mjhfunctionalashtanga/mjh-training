import { describe, expect, it, vi } from 'vitest'
import { takeTycReturn, tycArrival, clearTycArrival, tycOn, tycLabel, tycMessagesOn, tycErrorText, startTycSignIn, messageLength, MAX_MESSAGE, tycRequestError } from './tyc.ts'
import { pageVisible } from '../views/settings-pages.js'

describe('lib/tyc', () => {
  it('reads what the callback put in the address bar once, and tidies it', () => {
    const hist = { state: { a: 1 }, replaceState: vi.fn() }
    const back = takeTycReturn({ search: '?tyc=signed-in&x=1', pathname: '/gym/', hash: '#/settings/tyc' }, hist)
    expect(back).toEqual({ ok: 'signed-in' })
    expect(hist.replaceState).toHaveBeenCalledWith({ a: 1 }, '', '/gym/?x=1#/settings/tyc')
    expect(tycArrival()).toEqual({ ok: 'signed-in' })
    clearTycArrival()
    expect(tycArrival()).toBe(null)
    expect(takeTycReturn({ search: '?tyc-error=no-pass', pathname: '/', hash: '#/' }, hist)).toEqual({ error: 'no-pass' })
    expect(takeTycReturn({ search: '?oidc=signed-in', pathname: '/', hash: '' }, hist)).toBe(null)
    expect(takeTycReturn({ search: '', pathname: '/', hash: '' }, hist)).toBe(null)
  })

  it('is off without config.tyc', () => {
    expect(tycOn(null)).toBe(false)
    expect(tycOn({})).toBe(false)
    expect(tycOn({ tyc: { label: 'The Yoga Club' } })).toBe(true)
    expect(tycLabel({ tyc: {} })).toBe('The Yoga Club')
    expect(tycMessagesOn({ tyc: { label: 'x' } })).toBe(false)
    expect(tycMessagesOn({ tyc: { label: 'x', messages: true } })).toBe(true)
  })

  it('leaves for the start route relative to where the app is served', () => {
    const go = vi.fn()
    startTycSignIn(go)
    expect(go.mock.calls[0][0]).toMatch(/\/api\/tyc\/start$/)
  })

  it('says why, politely, for each refusal', () => {
    expect(tycErrorText('no-pass', 'The Yoga Club')).toMatch(/Training Pass members of The Yoga Club/)
    expect(tycErrorText('state')).toMatch(/another go/)
    expect(tycErrorText('link-needed', 'The Yoga Club')).toMatch(/already uses that e-mail/)
    expect(tycErrorText('anything-else', 'The Yoga Club')).toMatch(/could not be reached/)
    expect(tycRequestError({ data: { code: 'tyc-reconnect' } })).toMatch(/Sign in with The Yoga Club again/)
    expect(tycRequestError({ data: { code: 'too-long' } })).toMatch(/too long/)
  })

  it('Settings shows The Yoga Club only to a linked profile, and Messages only when on', () => {
    const base = { tyc: true, tycMessages: true, user: { id: 'u', tyc: true } }
    expect(pageVisible('tyc', base)).toBe(true)
    expect(pageVisible('tyc-messages', base)).toBe(true)
    expect(pageVisible('tyc-messages', { ...base, tycMessages: false })).toBe(false)
    const passkey = { ...base, user: { id: 'u_admin' } }
    expect(pageVisible('tyc', passkey)).toBe(false)
    expect(pageVisible('tyc-messages', passkey)).toBe(false)
    expect(pageVisible('tyc', { ...base, tyc: false })).toBe(false)
    expect(pageVisible('tyc', { ...base, user: null })).toBe(false)
  })

  it('counts characters the way a person does', () => {
    expect(messageLength('hi 👋')).toBe(4)
    expect(MAX_MESSAGE).toBe(2000)
  })
})
