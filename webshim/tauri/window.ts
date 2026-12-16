/**
 * AELOKIA Web — browser replacement for `@tauri-apps/api/window`.
 *
 * There is no native window to control in a browser, so window operations
 * are honest no-ops (or map to browser equivalents where one exists).
 * The web mini player and fullscreen are handled by the app itself.
 */
export interface WindowEventListener {
  (event: { payload: unknown }): void;
}

class BrowserWindowStub {
  async close(): Promise<void> {
    /* no native window in the browser */
  }
  async minimize(): Promise<void> {
    /* no native window in the browser */
  }
  async toggleMaximize(): Promise<void> {
    /* no native window in the browser */
  }
  async isMaximized(): Promise<boolean> {
    return true;
  }
  async setFullscreen(fullscreen: boolean): Promise<void> {
    if (fullscreen) {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        /* browser refused */
      }
    } else if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        /* browser refused */
      }
    }
  }
  async startResizeDragging(_direction?: unknown): Promise<void> {
    /* no native window in the browser */
  }
  async startDragging(): Promise<void> {
    /* no native window in the browser */
  }
  async setAlwaysOnTop(): Promise<void> {
    /* no native window in the browser */
  }
  async onResized(handler: WindowEventListener): Promise<() => void> {
    // Keep the browser informed about viewport size changes instead.
    const cb = () => handler({ payload: undefined });
    window.addEventListener('resize', cb);
    return () => window.removeEventListener('resize', cb);
  }
  async onResizedOnce(handler: WindowEventListener): Promise<void> {
    handler({ payload: undefined });
  }
  async innerSize(): Promise<{ width: number; height: number }> {
    return { width: window.innerWidth, height: window.innerHeight };
  }
}

export function getCurrentWindow(): BrowserWindowStub {
  return new BrowserWindowStub();
}
