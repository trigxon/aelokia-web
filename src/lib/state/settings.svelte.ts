/**
 * AELOKIA settings — persisted to localStorage so the app boots instantly
 * with the user's theme and playback preferences (including the pre-paint
 * script in app.html).
 */
import { browser } from '$app/environment';
import { engine } from '$lib/audio/engine';
import { EQ_PRESETS, flatGains } from '$lib/audio/eq';
import { setLyricsProvider } from '$lib/api/lrclib';

export type ThemeMode = 'dark' | 'black' | 'light';

export const STORAGE_KEY = 'aelokia.settings.v1';

export const ACCENT_PRESETS = [
        { name: 'Violet', h: 258, s: 90, l: 66 },
        { name: 'Ocean', h: 205, s: 90, l: 60 },
        { name: 'Emerald', h: 152, s: 70, l: 50 },
        { name: 'Amber', h: 40, s: 95, l: 58 },
        { name: 'Rose', h: 345, s: 85, l: 64 },
        { name: 'Cyan', h: 190, s: 92, l: 58 }
];

export interface Settings {
        themeMode: ThemeMode;
        accentHue: number;
        accentSat: number;
        accentLit: number;
        reduceMotion: boolean;
        crossfadeSec: number;
        skipSilence: boolean;
        normalization: boolean;
        tempo: number;
        preservePitch: boolean;
        eqEnabled: boolean;
        eqGains: number[];
        eqPreset: string;
        preamp: number;
        volume: number;
        muted: boolean;
        lyricsProvider: string;
        lyricsAutoScroll: boolean;
        dataSaver: boolean;
        visualizer: boolean;
}

function defaults(): Settings {
        return {
                themeMode: 'dark',
                accentHue: 258,
                accentSat: 90,
                accentLit: 66,
                reduceMotion: false,
                crossfadeSec: 0,
                skipSilence: false,
                normalization: false,
                tempo: 1,
                preservePitch: true,
                eqEnabled: false,
                eqGains: flatGains(),
                eqPreset: 'Flat',
                preamp: 0,
                volume: 0.9,
                muted: false,
                lyricsProvider: 'https://lrclib.net',
                lyricsAutoScroll: true,
                dataSaver: false,
                visualizer: true
        };
}

function load(): Settings {
        if (!browser) return defaults();
        try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (!raw) return defaults();
                const parsed = JSON.parse(raw) as Partial<Settings>;
                const d = defaults();
                const merged = { ...d, ...parsed };
                // Defensive fixes for malformed/migrated values.
                if (!Array.isArray(merged.eqGains) || merged.eqGains.length !== 15) merged.eqGains = flatGains();
                merged.volume = Math.min(1, Math.max(0, Number(merged.volume) || 0.9));
                merged.tempo = Math.min(2, Math.max(0.5, Number(merged.tempo) || 1));
                merged.crossfadeSec = Math.min(12, Math.max(0, Number(merged.crossfadeSec) || 0));
                merged.preamp = Math.min(12, Math.max(-12, Number(merged.preamp) || 0));
                if (!['dark', 'black', 'light'].includes(merged.themeMode)) merged.themeMode = 'dark';
                return merged;
        } catch {
                return defaults();
        }
}

class SettingsStore {
        current = $state<Settings>(load());

        constructor() {
                if (browser) this.applyAll();
        }

        private liveSaveT: ReturnType<typeof setTimeout> | null = null;

        /** Fast path for high-frequency changes (volume/mute drags): mutate state,
         *  sync the engine, debounce persistence and skip theme re-application. */
        patchLive(patch: Partial<Settings>) {
                this.current = { ...this.current, ...patch };
                if (patch.volume !== undefined || patch.muted !== undefined) {
                        engine.setVolume(this.current.volume, this.current.muted);
                }
                if (this.liveSaveT) clearTimeout(this.liveSaveT);
                this.liveSaveT = setTimeout(() => this.save(), 400);
        }

        update(patch: Partial<Settings>) {
                this.current = { ...this.current, ...patch };
                this.save();
                this.applyAll();
        }

        setEqPreset(name: string) {
                const gains = EQ_PRESETS[name];
                if (!gains) return;
                this.update({ eqPreset: name, eqGains: [...gains] });
        }

        setEqBand(bandIndex: number, db: number) {
                const gains = [...this.current.eqGains];
                gains[bandIndex] = Math.min(12, Math.max(-12, db));
                const matchesPreset = Object.entries(EQ_PRESETS).find(
                        ([, g]) => g.every((v, i) => Math.abs(v - gains[i]) < 0.05)
                );
                this.update({ eqGains: gains, eqPreset: matchesPreset ? matchesPreset[0] : 'Custom' });
        }

        save() {
                if (!browser) return;
                try {
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.current));
                } catch {
                        /* quota/private mode — keep in-memory */
                }
        }

        /** Push every relevant setting into the live DOM + audio engine. */
        applyAll() {
                if (!browser) return;
                const s = this.current;
                const root = document.documentElement;

                root.dataset.theme = s.themeMode;
                root.style.setProperty('--ac-h', String(s.accentHue));
                root.style.setProperty('--ac-s', `${s.accentSat}%`);
                root.style.setProperty('--ac-l', `${s.accentLit}%`);
                if (s.reduceMotion) root.dataset.reduceMotion = '1';
                else delete root.dataset.reduceMotion;

                const meta = document.querySelector('meta[name="theme-color"]');
                if (meta) meta.setAttribute('content', s.themeMode === 'light' ? '#f4f4f8' : s.themeMode === 'black' ? '#000000' : '#08080d');

                setLyricsProvider(s.lyricsProvider);
                engine.setVolume(s.volume, s.muted);
                engine.setEqGains(s.eqEnabled ? s.eqGains : flatGains());
                engine.setPreamp(s.eqEnabled ? s.preamp : 0);
                engine.setNormalization(s.normalization);
                engine.setTempo(s.tempo, s.preservePitch);
                engine.setSkipSilence(s.skipSilence);
        }
}

export const settings = new SettingsStore();
