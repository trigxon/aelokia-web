/**
 * AELOKIA Web — browser replacement for `@tauri-apps/api/event`.
 * Backend events (`player:snapshot`, …) are delivered over an in-page bus.
 */
import { eventBus } from '../backend/bus';

export type UnlistenFn = () => void;

export async function listen<T>(
  event: string,
  handler: (event: { event: string; id: number; payload: T }) => void
): Promise<UnlistenFn> {
  return eventBus.subscribe<T>(event, (payload) =>
    handler({ event, id: Number(eventBus.seq), payload })
  );
}

export async function emit(event: string, payload?: unknown): Promise<void> {
  eventBus.emit(event, payload);
}
