/**
 * AELOKIA Web — browser replacement for `@tauri-apps/api/core`.
 *
 * The desktop frontend invokes Rust commands through Tauri's `invoke()`.
 * In the browser every command is routed to the AELOKIA web backend
 * (`webshim/backend/*`) which implements the same command surface with
 * Web Audio, IndexedDB, LRCLIB and the Audius public API.
 */
import { webInvoke } from '../backend/registry';
import '../backend'; // registers every browser backend command
import { Channel } from './channel';

export { Channel };
export type UnlistenFn = () => void;

export function isTauriRuntime(): boolean {
  return true;
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return webInvoke<T>(cmd, args);
}

// The frontend's `ipc.ts` probes for this global to decide whether a backend
// exists. The AELOKIA web backend *is* the backend, so expose it.
declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__AELOKIA_WEB__ = true;
}
if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
  window.__TAURI_INTERNALS__ = { invoke: (cmd: string, args?: Record<string, unknown>) => webInvoke(cmd, args) };
}
