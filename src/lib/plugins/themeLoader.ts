const PALETTE_STYLE_ID = 'ak-active-palette';
const THEME_STYLE_ID = 'ak-active-theme';
const SNIPPETS_STYLE_ID = 'ak-active-snippets';

function setStyleTag(id: string, css: string | null) {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!css || !css.trim()) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = css;
  if (id === THEME_STYLE_ID) el.media = themeCssSuspended ? 'not all' : '';
}

let themeCssSuspended = false;

/** Turns the plugin theme stylesheet off without unloading it (mini player kept in the app's look). */
export function setThemeCssSuspended(suspended: boolean) {
  themeCssSuspended = suspended;
  const el = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (el) el.media = suspended ? 'not all' : '';
}

export function parsePaletteTokens(raw: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || !raw.trim()) return out;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const [key, val] of Object.entries(parsed)) {
        if (typeof val === 'string' && /^--ak-[a-z0-9-]+$/i.test(key) && !/[;{}<>]/.test(val)) {
          out[key] = val.trim();
        }
      }
    } catch {
      return out;
    }
    return out;
  }
  const regex = /(--ak-[a-z0-9-]+)\s*:\s*([^;{}<>]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    out[match[1]] = match[2].trim();
  }
  return out;
}

export function compilePaletteContent(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return trimmed;
  }
  const parsed = parsePaletteTokens(trimmed);
  const lines = Object.entries(parsed).map(([key, val]) => `  ${key}: ${val};`);
  if (lines.length === 0) return null;
  if (parsed['--ak-surface-raised'] && !parsed['--ak-bg-elevated']) {
    lines.push(`  --ak-bg-elevated: var(--ak-surface-raised);`);
  }
  if (parsed['--ak-bg'] && !parsed['--ak-bg-base']) {
    lines.push(`  --ak-bg-base: var(--ak-bg);`);
  }
  return `:root {\n${lines.join('\n')}\n}`;
}

export function extractPaletteSwatch(raw: string | null | undefined): [string, string, string] | undefined {
  const parsed = parsePaletteTokens(raw);
  const bg = parsed['--ak-bg'] ?? parsed['--ak-bg-base'];
  const surface = parsed['--ak-surface-raised'] ?? parsed['--ak-bg-elevated'] ?? parsed['--ak-surface'];
  const accent = parsed['--ak-accent'];
  if (bg && surface && accent) {
    return [bg, surface, accent];
  }
  return undefined;
}

export function applyPaletteCss(raw: string | null) {
  setStyleTag(PALETTE_STYLE_ID, compilePaletteContent(raw));
}

export function applyThemeCss(css: string | null) {
  setStyleTag(THEME_STYLE_ID, css);
}

export function applySnippetsCss(snippets: string[]) {
  const joined = snippets.filter((s) => s.trim().length > 0).join('\n\n');
  setStyleTag(SNIPPETS_STYLE_ID, joined || null);
}
