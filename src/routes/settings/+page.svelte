<script lang="ts">
        import { onMount } from 'svelte';
        import { settings, ACCENT_PRESETS, type ThemeMode } from '$lib/state/settings.svelte';
        import { library } from '$lib/state/library.svelte';
        import { toasts } from '$lib/state/toast.svelte';
        import { clearLyricsCache, lyricsProvider } from '$lib/api/lrclib';
        import { storageEstimate } from '$lib/db/idb';
        import { downloadJson, hslToHex } from '$lib/utils';
        import Toggle from '$lib/components/ui/Toggle.svelte';
        import Slider from '$lib/components/ui/Slider.svelte';
        import {
                Coffee,
                Database,
                Download,
                Keyboard,
                Moon,
                Music,
                Palette,
                PiggyBank,
                SlidersHorizontal,
                Upload,
                Volume2
        } from 'lucide-svelte';

        const THEMES: Array<{ key: ThemeMode; label: string; hint: string }> = [
                { key: 'dark', label: 'Dark', hint: 'Deep charcoal' },
                { key: 'black', label: 'Pure Black', hint: 'AMOLED friendly' },
                { key: 'light', label: 'Light', hint: 'Bright daylight' }
        ];

        let storage = $state<{ usage: number; quota: number } | null>(null);
        let importInput: HTMLInputElement | null = $state(null);
        let customHex = $state('');

        onMount(async () => {
                storage = await storageEstimate();
                customHex = hslToHex(settings.current.accentHue, settings.current.accentSat, settings.current.accentLit);
        });

        const fmtMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

        async function onImportFile(e: Event) {
                const file = (e.currentTarget as HTMLInputElement).files?.[0];
                if (!file) return;
                try {
                        const data = JSON.parse(await file.text());
                        const res = await library.importAll(data);
                        toasts.push(`Library restored — ${res.likes} likes, ${res.playlists} playlists`, 'success');
                } catch {
                        toasts.push('That file is not a valid AELOKIA backup', 'error');
                }
                if (importInput) importInput.value = '';
        }

        async function clearAppCaches() {
                try {
                        const keys = await caches.keys();
                        await Promise.all(keys.map((k) => caches.delete(k)));
                        toasts.push('Cached app files cleared', 'success');
                } catch {
                        toasts.push('Could not clear caches', 'error');
                }
                storage = await storageEstimate();
        }
</script>

<svelte:head>
        <title>Settings — AELOKIA</title>
</svelte:head>

<div class="mx-auto flex max-w-[860px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
        <h1 class="pt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Settings</h1>

        <!-- Appearance -->
        <section class="rounded-2xl border border-line bg-surface p-5">
                <h2 class="mb-4 flex items-center gap-2 font-display text-base font-semibold text-ink">
                        <Palette size={17} class="text-ac" />
                        Appearance
                </h2>
                <div class="flex flex-col gap-5">
                        <div>
                                <p class="mb-2 text-sm font-medium text-ink">Theme</p>
                                <div class="grid grid-cols-3 gap-2">
                                        {#each THEMES as theme (theme.key)}
                                                <button
                                                        class="rounded-xl border px-3 py-3 text-left transition
                                                                {settings.current.themeMode === theme.key
                                                                        ? 'border-ac bg-ac-soft'
                                                                        : 'border-line hover:bg-hover'}"
                                                        onclick={() => settings.update({ themeMode: theme.key })}
                                                >
                                                                <span class="block text-sm font-medium {settings.current.themeMode === theme.key ? 'text-ac' : 'text-ink'}">{theme.label}</span>
                                                                <span class="mt-0.5 block text-xs text-mute">{theme.hint}</span>
                                                </button>
                                        {/each}
                                </div>
                        </div>
                        <div>
                                <p class="mb-2 text-sm font-medium text-ink">Accent color</p>
                                <div class="flex flex-wrap items-center gap-2.5">
                                        {#each ACCENT_PRESETS as preset (preset.name)}
                                                <button
                                                        class="h-9 w-9 rounded-full border-2 transition hover:scale-110
                                                                {settings.current.accentHue === preset.h && settings.current.accentSat === preset.s && settings.current.accentLit === preset.l
                                                                        ? 'border-ink'
                                                                        : 'border-transparent'}"
                                                        style="background: hsl({preset.h} {preset.s}% {preset.l}%)"
                                                        aria-label="{preset.name} accent"
                                                        title={preset.name}
                                                        onclick={() =>
                                                                settings.update({ accentHue: preset.h, accentSat: preset.s, accentLit: preset.l })}
                                                ></button>
                                        {/each}
                                        <label class="ml-1 flex items-center gap-2 text-xs text-mute">
                                                Custom
                                                <input
                                                        type="color"
                                                        value={customHex}
                                                        class="h-8 w-10 cursor-pointer rounded-md border border-line bg-base p-1"
                                                        aria-label="Custom accent color"
                                                        oninput={(e) => {
                                                                const hex = (e.currentTarget as HTMLInputElement).value;
                                                                const r = parseInt(hex.slice(1, 3), 16) / 255;
                                                                const g = parseInt(hex.slice(3, 5), 16) / 255;
                                                                const b = parseInt(hex.slice(5, 7), 16) / 255;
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
                                                                settings.update({
                                                                        accentHue: Math.round(h * 360),
                                                                        accentSat: Math.max(45, Math.round(s * 100)),
                                                                        accentLit: Math.min(72, Math.max(45, Math.round(l * 100)))
                                                                });
                                                        }}
                                                />
                                        </label>
                                </div>
                        </div>
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Reduce motion</p>
                                        <p class="text-xs text-mute">Minimize animations and transitions</p>
                                </div>
                                <Toggle
                                        checked={settings.current.reduceMotion}
                                        label="Reduce motion"
                                        onChange={(v) => settings.update({ reduceMotion: v })}
                                />
                        </div>
                </div>
        </section>

        <!-- Playback -->
        <section class="rounded-2xl border border-line bg-surface p-5">
                <h2 class="mb-4 flex items-center gap-2 font-display text-base font-semibold text-ink">
                        <Music size={17} class="text-ac" />
                        Playback
                </h2>
                <div class="flex flex-col gap-5">
                        <div>
                                <div class="mb-1 flex items-center justify-between text-sm">
                                        <span class="font-medium text-ink">Crossfade</span>
                                        <span class="tabular-nums text-ac">
                                                {settings.current.crossfadeSec === 0 ? 'Off' : `${settings.current.crossfadeSec}s`}
                                        </span>
                                </div>
                                <Slider
                                        value={settings.current.crossfadeSec}
                                        min={0}
                                        max={12}
                                        step={1}
                                        label="Crossfade"
                                        onInput={(v) => settings.update({ crossfadeSec: v })}
                                />
                                <p class="mt-1 text-xs text-mute">Smoothly blends the end of each track into the next.</p>
                        </div>
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Skip silence</p>
                                        <p class="text-xs text-mute">Fast-forwards through quiet passages automatically</p>
                                </div>
                                <Toggle
                                        checked={settings.current.skipSilence}
                                        label="Skip silence"
                                        onChange={(v) => settings.update({ skipSilence: v })}
                                />
                        </div>
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Loudness balancing</p>
                                        <p class="text-xs text-mute">Real-time dynamic range control (DynamicsCompressor)</p>
                                </div>
                                <Toggle
                                        checked={settings.current.normalization}
                                        label="Loudness balancing"
                                        onChange={(v) => settings.update({ normalization: v })}
                                />
                        </div>
                        <div>
                                <div class="mb-1 flex items-center justify-between text-sm">
                                        <span class="font-medium text-ink">Tempo</span>
                                        <span class="tabular-nums text-ac">{settings.current.tempo.toFixed(2)}×</span>
                                </div>
                                <Slider
                                        value={settings.current.tempo}
                                        min={0.5}
                                        max={2}
                                        step={0.01}
                                        label="Tempo"
                                        onInput={(v) => settings.update({ tempo: v })}
                                />
                                <div class="mt-2 flex items-center justify-between">
                                        <p class="text-xs text-mute">Preserve pitch when changing tempo</p>
                                        <Toggle
                                                checked={settings.current.preservePitch}
                                                label="Preserve pitch"
                                                onChange={(v) => settings.update({ preservePitch: v })}
                                        />
                                </div>
                        </div>
                        <div class="flex items-center justify-between rounded-xl border border-line px-4 py-3">
                                <div>
                                        <p class="text-sm font-medium text-ink">15-band equalizer</p>
                                        <p class="text-xs text-mute">{settings.current.eqEnabled ? 'Active' : 'Off'} · {settings.current.eqPreset}</p>
                                </div>
                                <a
                                        href="/equalizer"
                                        class="rounded-full border border-line px-4 py-1.5 text-xs font-medium text-ink transition hover:bg-hover"
                                >
                                        Open
                                </a>
                        </div>
                </div>
        </section>

        <!-- Lyrics -->
        <section class="rounded-2xl border border-line bg-surface p-5">
                <h2 class="mb-4 flex items-center gap-2 font-display text-base font-semibold text-ink">
                        <Moon size={17} class="text-ac" />
                        Lyrics
                </h2>
                <div class="flex flex-col gap-5">
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Auto-scroll synced lyrics</p>
                                        <p class="text-xs text-mute">Keep the active line centered in Now Playing</p>
                                </div>
                                <Toggle
                                        checked={settings.current.lyricsAutoScroll}
                                        label="Auto-scroll lyrics"
                                        onChange={(v) => settings.update({ lyricsAutoScroll: v })}
                                />
                        </div>
                        <div>
                                <p class="mb-2 text-sm font-medium text-ink">Lyrics provider</p>
                                <div class="flex flex-wrap gap-2">
                                        <button
                                                class="rounded-full px-4 py-1.5 text-sm font-medium transition
                                                        {lyricsProvider() === 'https://lrclib.net' ? 'bg-ac text-ac-ink' : 'bg-base text-mute hover:text-ink'}"
                                                onclick={() => settings.update({ lyricsProvider: 'https://lrclib.net' })}
                                        >
                                                LRCLIB (official)
                                        </button>
                                </div>
                                <p class="mt-2 text-xs text-mute">
                                        Synced lyrics come from <strong class="text-ink">LRCLIB</strong>, an open lyrics database. Results
                                        are cached on your device.
                                </p>
                                <button
                                        class="mt-3 rounded-full border border-line px-4 py-1.5 text-xs font-medium text-mute transition hover:text-ink"
                                        onclick={async () => {
                                                await clearLyricsCache();
                                                toasts.push('Lyrics cache cleared', 'success');
                                        }}
                                >
                                        Clear lyrics cache
                                </button>
                        </div>
                </div>
        </section>

        <!-- Data -->
        <section class="rounded-2xl border border-line bg-surface p-5">
                <h2 class="mb-4 flex items-center gap-2 font-display text-base font-semibold text-ink">
                        <Database size={17} class="text-ac" />
                        Data & storage
                </h2>
                <div class="flex flex-col gap-5">
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Data saver</p>
                                        <p class="text-xs text-mute">Load smaller artwork thumbnails</p>
                                </div>
                                <Toggle
                                        checked={settings.current.dataSaver}
                                        label="Data saver"
                                        onChange={(v) => settings.update({ dataSaver: v })}
                                />
                        </div>
                        <div class="flex items-center justify-between">
                                <div>
                                        <p class="text-sm font-medium text-ink">Now Playing visualizer</p>
                                        <p class="text-xs text-mute">Live spectrum in the Now Playing screen</p>
                                </div>
                                <Toggle
                                        checked={settings.current.visualizer}
                                        label="Visualizer"
                                        onChange={(v) => settings.update({ visualizer: v })}
                                />
                        </div>
                        {#if storage}
                                <p class="text-xs text-mute">
                                        Storage used on this device: <strong class="text-ink">{fmtMB(storage.usage)}</strong>
                                        {#if storage.quota}of {fmtMB(storage.quota)}{/if}
                                </p>
                        {/if}
                        <button
                                class="self-start rounded-full border border-line px-4 py-1.5 text-xs font-medium text-mute transition hover:text-ink"
                                onclick={clearAppCaches}
                        >
                                Clear cached app files
                        </button>

                        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
                                <button
                                        class="flex items-center gap-1.5 rounded-full bg-ac px-4 py-2 text-xs font-medium text-ac-ink transition hover:bg-ac-strong"
                                        onclick={() => downloadJson('aelokia-library.json', library.exportAll())}
                                >
                                        <Download size={13} />
                                        Export library
                                </button>
                                <button
                                        class="flex items-center gap-1.5 rounded-full border border-line px-4 py-2 text-xs font-medium text-ink transition hover:bg-hover"
                                        onclick={() => importInput?.click()}
                                >
                                        <Upload size={13} />
                                        Import library
                                </button>
                                <input
                                        bind:this={importInput}
                                        type="file"
                                        accept="application/json,.json"
                                        class="hidden"
                                        onchange={onImportFile}
                                />
                        </div>
                        <p class="text-xs text-faint">
                                Your likes, playlists, history and settings live only on this device. Export a backup to move them
                                to another browser.
                        </p>
                </div>
        </section>

        <!-- Shortcuts -->
        <section class="rounded-2xl border border-line bg-surface p-5">
                <h2 class="mb-4 flex items-center gap-2 font-display text-base font-semibold text-ink">
                        <Keyboard size={17} class="text-ac" />
                        Keyboard shortcuts
                </h2>
                <div class="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                        {#each [
                                ['Space', 'Play / pause'],
                                ['← / →', 'Seek 5s'],
                                ['↑ / ↓', 'Volume'],
                                ['N / P', 'Next / previous track'],
                                ['L', 'Like current track'],
                                ['Q', 'Toggle queue'],
                                ['F', 'Toggle Now Playing'],
                                ['E', 'Open equalizer'],
                                ['/', 'Jump to search']
                        ] as [key, action] (key)}
                                <div class="flex items-center justify-between gap-4 border-b border-line/50 py-1.5 last:border-0">
                                        <span class="text-mute">{action}</span>
                                        <kbd class="rounded-md border border-line bg-base px-2 py-0.5 text-xs font-medium text-ink">{key}</kbd>
                                </div>
                        {/each}
                </div>
        </section>

        <!-- Support -->
        <section class="flex flex-col items-center gap-3 rounded-2xl border border-line bg-surface p-6 text-center">
                <Coffee size={26} class="text-ac" />
                <div>
                        <h2 class="font-display text-base font-semibold text-ink">Love AELOKIA?</h2>
                        <p class="mx-auto mt-1 max-w-md text-sm text-mute">
                                AELOKIA is free, forever. If it brings you joy, you can support development:
                        </p>
                </div>
                <div class="flex flex-wrap justify-center gap-2">
                        <a
                                href="https://buymeacoffee.com/5073340abdw"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="flex items-center gap-1.5 rounded-full bg-ac px-4 py-2 text-sm font-medium text-ac-ink transition hover:bg-ac-strong"
                        >
                                <PiggyBank size={15} />
                                Buy Me A Coffee
                        </a>
                </div>
        </section>
</div>
