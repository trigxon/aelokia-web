/**
 * In-page event bus — the browser equivalent of Tauri's event system.
 * The web backend emits `player:snapshot`, `lyrics-partial`, … here and the
 * aliased `@tauri-apps/api/event` delivers them to the frontend stores.
 */
type Handler = (payload: unknown) => void;

class EventBus {
  private handlers = new Map<string, Set<Handler>>();
  seq = 0;

  subscribe<T>(event: string, handler: (payload: T) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    const wrapped = handler as Handler;
    set.add(wrapped);
    return () => set?.delete(wrapped);
  }

  emit<T>(event: string, payload: T): void {
    this.seq += 1;
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (err) {
        // Isolate subscriber errors, like the desktop backend does.
        console.warn(`[bus] ${event} handler failed:`, err);
      }
    }
  }
}

export const eventBus = new EventBus();
