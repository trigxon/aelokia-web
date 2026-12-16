/**
 * AELOKIA Web — browser replacement for Tauri's `Channel` class
 * (`@tauri-apps/api/core`). Streaming command updates (artist pages) are
 * delivered through this channel directly in-page.
 */
export class Channel<T = unknown> {
  private handler: ((data: T) => void) | null = null;
  readonly id = Math.floor(Math.random() * 2 ** 32);

  constructor(onmessage?: (data: T) => void) {
    if (onmessage) this.handler = onmessage;
  }

  set onmessage(fn: ((data: T) => void) | null) {
    this.handler = fn;
  }

  get onmessage(): ((data: T) => void) | null {
    return this.handler;
  }

  /** Web-backend delivery path (not part of the Tauri API surface). */
  emit(data: T): void {
    try {
      this.handler?.(data);
    } catch (err) {
      console.warn('[channel] handler failed:', err);
    }
  }

  toJSON(): Record<string, unknown> {
    return { __TAURI_CHANNEL__: this.id };
  }
}
