/**
 * Command router — the browser equivalent of Tauri's `invoke_handler`.
 * Backend modules register handlers for the exact command names the
 * LastWave Desktop Rust backend exposed; the frontend stays untouched.
 *
 * Unknown commands resolve to `null` (the same value the desktop IPC layer
 * returns when a backend capability is absent), so the UI degrades gracefully
 * instead of crashing.
 */

export type CommandHandler = (args: Record<string, any>) => Promise<unknown> | unknown;

const handlers = new Map<string, CommandHandler>();
let backendReady: Promise<void> | null = null;

export function registerCommand(name: string, handler: CommandHandler): void {
  handlers.set(name, handler);
}

export function registerCommands(map: Record<string, CommandHandler>): void {
  for (const [name, handler] of Object.entries(map)) {
    handlers.set(name, handler);
  }
}

/** Installed by webshim/tauri/core.ts → webshim/backend/index.ts. */
export function setBackendLoader(loader: () => Promise<void>): void {
  backendReady = loader();
}

export async function webInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (backendReady) {
    try {
      await backendReady;
    } catch (err) {
      console.warn('[backend] init failed:', err);
      backendReady = null;
    }
  }
  const handler = handlers.get(cmd);
  if (!handler) {
    // Mirrors the desktop `ipcInvoke` fallback: absent capability → null.
    console.debug(`[backend] unhandled command: ${cmd}`);
    return null as unknown as T;
  }
  try {
    return (await handler(args ?? {})) as T;
  } catch (err) {
    // The desktop backend rejects with plain strings (Rust `Result::Err(String)`).
    throw err instanceof Error ? err.message : String(err);
  }
}
