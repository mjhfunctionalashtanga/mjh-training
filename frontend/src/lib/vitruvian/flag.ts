// The Vitruvian machine-control flag. OFF by default.
//
// A build-time flag, like DEMO (lib/demo.js) and MOBILE (lib/mobile.js): only a build made with
// VITE_VITRUVIAN=1 has it on. It is deliberately not a Settings → Modules switch: a module that is
// missing from a profile counts as on (lib/modules.js), and a person must never be able to reach
// machine control from the app. With the flag off, a session and the real transports refuse to be
// created, so no frame can be sent; nothing in the app imports this folder yet anyway
// (gate.test.js checks that).
//
// Read on every call, not once at load, so tests can switch it with vi.stubEnv.

/** Whether this build may control a Vitruvian machine. */
export function vitruvianEnabled(): boolean {
  // Written out as import.meta.env.VITE_… on purpose: Vite and vitest only rewrite that literal
  // form (a cast around import.meta hides it from them), the same form as lib/demo.js. tsconfig
  // has no Vite client types ("types": []), hence the ignore; ts-ignore rather than
  // ts-expect-error so adding them later does not break the type check.
  // @ts-ignore
  return import.meta.env.VITE_VITRUVIAN === '1'
}

export class VitruvianDisabledError extends Error {
  constructor() {
    super('Vitruvian machine control is off in this build (VITE_VITRUVIAN is not 1)')
    this.name = 'VitruvianDisabledError'
  }
}

/** Throws VitruvianDisabledError unless the flag is on. */
export function assertVitruvianEnabled(): void {
  if (!vitruvianEnabled()) throw new VitruvianDisabledError()
}
