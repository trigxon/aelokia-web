import type { Artwork, Track } from './types';

export function clamp(v: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, v));
}

/** 213 → 3:33 */
export function fmtTime(sec: number | null | undefined): string {
	if (sec == null || !isFinite(sec) || sec < 0) return '0:00';
	const s = Math.floor(sec);
	const m = Math.floor(s / 60);
	return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** 12345 → 12.3K */
export function fmtCount(n: number | null | undefined): string {
	if (n == null || !isFinite(n)) return '0';
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
	return String(n);
}

export function pickArt(art: Artwork | null | undefined, size: 'sm' | 'md' | 'lg'): string | null {
	if (!art) return null;
	if (size === 'sm') return art.sm || art.md || art.lg || null;
	if (size === 'md') return art.md || art.sm || art.lg || null;
	return art.lg || art.md || art.sm || null;
}

export function cn(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(' ');
}

export function genId(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Fisher-Yates shuffle, returns a new array. */
export function shuffled<T>(arr: readonly T[]): T[] {
	const a = arr.slice();
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
	let t: ReturnType<typeof setTimeout>;
	return (...args: A) => {
		clearTimeout(t);
		t = setTimeout(() => fn(...args), ms);
	};
}

export function timeAgo(ts: number): string {
	const d = Date.now() - ts;
	const min = Math.floor(d / 60_000);
	if (min < 1) return 'just now';
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const days = Math.floor(h / 24);
	if (days < 7) return `${days}d ago`;
	return new Date(ts).toLocaleDateString();
}

export function fmtDate(iso: string | null): string {
	if (!iso) return '—';
	const d = new Date(iso);
	if (isNaN(d.getTime())) return '—';
	return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Normalize a name for fuzzy matching: lowercase, strip punctuation and brackets. */
export function normalizeName(s: string): string {
	return s
		.toLowerCase()
		.replace(/\(.*?\)|\[.*?\]/g, ' ')
		.replace(/(feat|ft|with|prod\.? by)[.:]? .*/g, ' ')
		.replace(/[^a-z0-9\s]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Remove noisy suffixes like "(feat. X)" or "[Official Audio]" from a track title. */
export function cleanTitle(title: string): string {
	return title
		.replace(/\((feat|ft|with|prod)[^)]*\)/gi, '')
		.replace(/\[(official|audio|video|lyrics?|remaster(ed)?|hq|hd)[^\]]*\]/gi, '')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

export function hashString(s: string): number {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return Math.abs(h);
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
	const m = hex.trim();
	if (!/^#[0-9a-f]{6}$/i.test(m)) return { h: 258, s: 90, l: 66 };
	const r = parseInt(m.slice(1, 3), 16) / 255;
	const g = parseInt(m.slice(3, 5), 16) / 255;
	const b = parseInt(m.slice(5, 7), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	let h = 0;
	let s = 0;
	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
		else if (max === g) h = ((b - r) / d + 2) / 6;
		else h = ((r - g) / d + 4) / 6;
	}
	return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToHex(h: number, s: number, l: number): string {
	const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		const c = l / 100 - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
		return Math.round(255 * c)
			.toString(16)
			.padStart(2, '0');
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

/** True when the two tracks are the same audible release (remixes excluded upstream). */
export function sameTrack(a: Track, b: Track): boolean {
	return a.id === b.id;
}

/** Download any JS object as a JSON file. */
export function downloadJson(filename: string, data: unknown) {
	const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
