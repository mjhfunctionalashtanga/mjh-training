// The Vitruvian link kept between screens (owner, 2026-12-12): shown while connected, let go for real.
import { describe, expect, it, vi } from 'vitest'
import { keptSlots, keptVitruvian, letGoVitruvian, forgetVitruvian } from './vitruvian-kept.js'

describe('the kept Vitruvian link', () => {
  it('is shown only while its link is connected', () => {
    expect(keptVitruvian()).toBeNull()
    keptSlots.link = { connected: true }
    keptSlots.session = { shutdown: vi.fn(async () => null) }
    keptSlots.device = 'Vee_TEST1'
    expect(keptVitruvian()).toEqual({ device: 'Vee_TEST1' })
    keptSlots.link.connected = false
    expect(keptVitruvian()).toBeNull()
    forgetVitruvian()
  })
  it('letting go (sign-out) sends the release and the disconnect, and forgets it', async () => {
    const unbind = vi.fn()
    const session = { shutdown: vi.fn(async () => null) }
    Object.assign(keptSlots, { link: { connected: true }, session, device: 'Vee_TEST1', unbindLife: unbind })
    await letGoVitruvian('user')
    expect(session.shutdown).toHaveBeenCalledWith('user')
    expect(unbind).toHaveBeenCalled()
    expect(keptVitruvian()).toBeNull()
  })
})
