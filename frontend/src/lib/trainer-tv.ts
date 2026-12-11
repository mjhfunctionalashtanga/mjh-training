// The TV view's native side, as the page sees it (iPhone app: ios/App/App/TrainerTVPlugin.swift;
// docs/dev/vitruvian.md "Camera mirror and the TV"). When the phone mirrors to an Apple TV (or any
// external display), the plugin puts its own full-screen view there: the camera and the count, big.
// The page sends what to draw (lib/lift-camera.ts TvState) at rep events; the native side decides
// nothing about a set. Absent everywhere but the iPhone app: no TV view, the camera stays the page's.
import { registerPlugin } from '@capacitor/core'
import type { TvState } from './lift-camera.ts'

interface PluginHandle { remove(): Promise<void> | void }
export interface TrainerTVPlugin {
  status(): Promise<{ supported: boolean, connected: boolean }>
  update(s: TvState): Promise<void>
  /** The TV's own camera (one AVCaptureSession; the page's getUserMedia is off meanwhile). */
  camera(o: { on: boolean, facing: 'user' | 'environment' }): Promise<{ on: boolean }>
  startRecording(o: { audio: boolean }): Promise<{ recording: boolean }>
  /** The finished file, not yet in Photos (saveRecording does that once the set is over). */
  stopRecording(): Promise<{ path?: string }>
  saveRecording(o: { path: string }): Promise<{ saved: boolean }>
  addListener(ev: 'display', fn: (e: { connected: boolean }) => void): Promise<PluginHandle> | PluginHandle
  addListener(ev: 'camera', fn: (e: { state: string }) => void): Promise<PluginHandle> | PluginHandle
}

interface CapacitorGlobal { getPlatform?(): string, isPluginAvailable?(name: string): boolean }
const PLUGIN_NAME = 'TrainerTV'
let plugin: TrainerTVPlugin | null = null
let testPlugin = false

/** Tests pass a fake (null: back to the real one). */
export function setTrainerTVPlugin(p: TrainerTVPlugin | null): void { plugin = p; testPlugin = !!p }

/**
 * The plugin, or null outside the iPhone app. Never returned from an async function: a Capacitor
 * proxy is a thenable.
 */
export function trainerTV(): TrainerTVPlugin | null {
  if (testPlugin) return plugin
  // @ts-ignore: no Vite client types in tsconfig (see lib/vitruvian/flag.ts)
  if (import.meta.env.VITE_MOBILE !== '1') return null
  try {
    const cap = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor
    if (!(cap?.getPlatform?.() === 'ios' && typeof cap.isPluginAvailable === 'function' && cap.isPluginAvailable(PLUGIN_NAME))) return null
  } catch { return null }
  return (plugin ??= registerPlugin<TrainerTVPlugin>(PLUGIN_NAME))
}
