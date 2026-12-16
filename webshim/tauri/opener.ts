/**
 * AELOKIA Web — browser replacement for `@tauri-apps/plugin-opener`.
 * External links open in a new browser tab.
 */
export async function openUrl(url: string, _openExternal?: boolean): Promise<void> {
  if (typeof window === 'undefined') return;
  const parsed = new URL(String(url), window.location.href);
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
    window.open(parsed.href, '_blank', 'noopener,noreferrer');
  }
}

export async function openPath(path: string): Promise<void> {
  await openUrl(path);
}

export async function revealItemInDir(_path: string): Promise<void> {
  /* no filesystem in the browser */
}
