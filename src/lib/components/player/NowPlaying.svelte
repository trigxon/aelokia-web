<script lang="ts">
        import { fade, fly } from 'svelte/transition';
        import { player } from '$lib/state/player.svelte';
        import { library } from '$lib/state/library.svelte';
        import { settings } from '$lib/state/settings.svelte';
        import { ui } from '$lib/state/ui.svelte';
        import { pickArt } from '$lib/utils';
        import {
                ChevronDown,
                Gauge,
                Heart,
                Headphones,
                MicVocal,
                ListMusic,
                SlidersHorizontal,
                MoonStar,
                Timer,
                X
        } from 'lucide-svelte';
        import TransportControls from './TransportControls.svelte';
        import SeekBar from './SeekBar.svelte';
        import VolumeControl from './VolumeControl.svelte';
        import LyricsView from './LyricsView.svelte';
        import QueueList from './QueueList.svelte';
        import Visualizer from './Visualizer.svelte';
        import Popover from '$lib/components/ui/Popover.svelte';
        import Toggle from '$lib/components/ui/Toggle.svelte';
        import Slider from '$lib/components/ui/Slider.svelte';

        let tab = $state<'lyrics' | 'queue' | 'viz'>('lyrics');

        $effect(() => {
                const onKey = (e: KeyboardEvent) => {
                        if (e.key === 'Escape' && ui.nowPlayingOpen) {
                                e.stopPropagation();
                                ui.nowPlayingOpen = false;
                        }
                };
                window.addEventListener('keydown', onKey);
                return () => window.removeEventListener('keydown', onKey);
        });

        const current = $derived(player.current);
        const art = $derived(current ? pickArt(current.artwork, 'lg') : null);
        const bg = $derived(current ? pickArt(current.artwork, 'sm') : null);
        const liked = $derived(current ? library.isLiked(current.id) : false);

        const SLEEP_OPTIONS = [15, 30, 45, 60];
</script>

{#if ui.nowPlayingOpen && current}
        <div class="fixed inset-0 z-[80] overflow-hidden bg-base" transition:fade={{ duration: 160 }}>
                <!-- ambient background -->
                <div class="absolute inset-0" aria-hidden="true">
                        {#if bg}
                                <img src={bg} alt="" class="h-full w-full scale-125 object-cover blur-3xl" style="opacity: 0.25" />
                        {/if}
                        <div class="absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_0%,var(--bg-base)_78%)]"></div>
                </div>

                <div class="relative flex h-full flex-col">
                        <!-- header -->
                        <header class="flex items-center justify-between px-4 py-3.5 sm:px-6">
                                <button
                                        class="rounded-full p-2.5 text-mute transition hover:bg-hover hover:text-ink"
                                        onclick={() => (ui.nowPlayingOpen = false)}
                                        aria-label="Close Now Playing"
                                >
                                        <ChevronDown size={20} />
                                </button>
                                <span class="font-display text-xs font-semibold tracking-[0.25em] text-faint">NOW PLAYING</span>
                                <a
                                        href="/track/{current.id}"
                                        class="rounded-full p-2.5 text-mute transition hover:bg-hover hover:text-ink"
                                        aria-label="Go to track page"
                                        onclick={() => (ui.nowPlayingOpen = false)}
                                >
                                        <Headphones size={19} />
                                </a>
                        </header>

                        <!-- content -->
                        <div class="grid min-h-0 flex-1 gap-6 overflow-hidden px-4 pb-5 sm:px-6 lg:grid-cols-[minmax(300px,44%)_1fr] lg:gap-12 lg:px-12">
                                <!-- left: artwork + transport -->
                                <section class="flex min-h-0 flex-col justify-center gap-5">
                                        <div class="mx-auto w-full max-w-[min(80vw,380px)]">
                                                {#key current.id}
                                                        <div class="aspect-square overflow-hidden rounded-3xl border border-line bg-elevated shadow-2xl" in:fly={{ duration: 260, y: 14 }}>
                                                                {#if art}
                                                                        <img src={art} alt="" class="h-full w-full object-cover" />
                                                                {/if}
                                                        </div>
                                                {/key}
                                        </div>

                                        <div class="mx-auto w-full max-w-[520px]">
                                                <div class="mb-1.5 text-center">
                                                        <a href="/track/{current.id}" class="font-display text-2xl font-bold text-ink hover:underline" onclick={() => (ui.nowPlayingOpen = false)}>
                                                                {current.title}
                                                        </a>
                                                        <div class="mt-1 flex items-center justify-center gap-2 text-sm">
                                                                {#if current.artist.handle}
                                                                        <a href="/artist/{current.artist.handle}" class="text-mute hover:text-ink hover:underline" onclick={() => (ui.nowPlayingOpen = false)}>
                                                                                {current.artist.name}
                                                                        </a>
                                                                {:else}
                                                                        <span class="text-mute">{current.artist.name}</span>
                                                                {/if}
                                                                {#if current.genre}
                                                                        <span class="rounded-full bg-ac-soft px-2.5 py-0.5 text-xs text-ac">{current.genre}</span>
                                                                {/if}
                                                        </div>
                                                </div>

                                                <SeekBar />
                                                <div class="mt-2 flex items-center justify-center">
                                                        <TransportControls size="lg" />
                                                </div>

                                                <!-- extra controls row -->
                                                <div class="mt-4 flex items-center justify-center gap-1.5">
                                                        <button
                                                                class="rounded-full p-2.5 transition {liked ? 'text-ac' : 'text-mute hover:text-ink'}"
                                                                onclick={() => library.toggleLike(current)}
                                                                aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
                                                        >
                                                                <Heart size={19} fill={liked ? 'currentColor' : 'none'} />
                                                        </button>
                                                        <a
                                                                href="/equalizer"
                                                                class="rounded-full p-2.5 text-mute transition hover:text-ink"
                                                                aria-label="Open equalizer"
                                                                onclick={() => (ui.nowPlayingOpen = false)}
                                                        >
                                                                <SlidersHorizontal size={19} />
                                                        </a>

                                                        <!-- tempo -->
                                                        <Popover align="left" width="w-72">
                                                                {#snippet trigger(toggle)}
                                                                        <button
                                                                                class="flex items-center gap-1.5 rounded-full p-2.5 text-mute transition hover:text-ink {settings.current.tempo !== 1 ? 'text-ac' : ''}"
                                                                                onclick={toggle}
                                                                                aria-label="Tempo and pitch"
                                                                        >
                                                                                <Gauge size={19} />
                                                                        </button>
                                                                {/snippet}
                                                                <div class="flex flex-col gap-3 px-3 py-3">
                                                                        <div class="flex items-center justify-between text-sm">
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
                                                                        <div class="flex items-center justify-between text-sm">
                                                                                <span class="text-ink">Preserve pitch</span>
                                                                                <Toggle
                                                                                        checked={settings.current.preservePitch}
                                                                                        label="Preserve pitch"
                                                                                        onChange={(v) => settings.update({ preservePitch: v })}
                                                                                />
                                                                        </div>
                                                                        <button
                                                                                class="self-end rounded-full border border-line px-3 py-1 text-xs text-mute transition hover:text-ink"
                                                                                onclick={() => settings.update({ tempo: 1 })}
                                                                        >
                                                                                Reset
                                                                        </button>
                                                                </div>
                                                        </Popover>

                                                        <!-- sleep timer -->
                                                        <Popover align="left" width="w-60">
                                                                {#snippet trigger(toggle)}
                                                                        <button
                                                                                class="relative rounded-full p-2.5 text-mute transition hover:text-ink {player.sleepTimer ? 'text-ac' : ''}"
                                                                                onclick={toggle}
                                                                                aria-label="Sleep timer"
                                                                        >
                                                                                <MoonStar size={19} />
                                                                        </button>
                                                                {/snippet}
                                                                <div class="flex flex-col gap-1 px-2 py-2">
                                                                        {#if player.sleepTimer}
                                                                                <div class="flex items-center justify-between px-2 py-1.5 text-sm">
                                                                                        <span class="text-ac">
                                                                                                {player.sleepTimer.kind === 'track'
                                                                                                        ? 'Ends after this track'
                                                                                                        : `${player.sleepRemainingMin} min left`}
                                                                                        </span>
                                                                                </div>
                                                                                <button
                                                                                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink transition hover:bg-hover"
                                                                                        onclick={() => player.cancelSleepTimer()}
                                                                                >
                                                                                        <X size={15} class="text-red-400" />
                                                                                        Cancel timer
                                                                                </button>
                                                                        {:else}
                                                                                <button
                                                                                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink transition hover:bg-hover"
                                                                                        onclick={() => player.startSleepTimer('track')}
                                                                                >
                                                                                        <Timer size={15} class="text-ac" />
                                                                                        End of current track
                                                                                </button>
                                                                                {#each SLEEP_OPTIONS as min (min)}
                                                                                        <button
                                                                                                class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink transition hover:bg-hover"
                                                                                                onclick={() => player.startSleepTimer('minutes', min)}
                                                                                        >
                                                                                                <MoonStar size={15} class="text-ac" />
                                                                                                {min} minutes
                                                                                        </button>
                                                                                {/each}
                                                                        {/if}
                                                                </div>
                                                        </Popover>

                                                        <div class="ml-2 hidden sm:block">
                                                                <VolumeControl width="w-24" />
                                                        </div>
                                                </div>
                                        </div>
                                </section>

                                <!-- right: tabs -->
                                <section class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-base/55 backdrop-blur-md">
                                        <div class="flex gap-1 border-b border-line px-3 pt-2.5" role="tablist">
                                                <button
                                                        class="flex items-center gap-2 rounded-t-lg px-4 py-2.5 text-sm font-medium transition
                                                                {tab === 'lyrics' ? 'border-b-2 border-ac text-ink' : 'text-mute hover:text-ink'}"
                                                        role="tab"
                                                        aria-selected={tab === 'lyrics'}
                                                        onclick={() => (tab = 'lyrics')}
                                                >
                                                        <MicVocal size={16} />
                                                        Lyrics
                                                </button>
                                                <button
                                                        class="flex items-center gap-2 rounded-t-lg px-4 py-2.5 text-sm font-medium transition
                                                                {tab === 'queue' ? 'border-b-2 border-ac text-ink' : 'text-mute hover:text-ink'}"
                                                        role="tab"
                                                        aria-selected={tab === 'queue'}
                                                        onclick={() => (tab = 'queue')}
                                                >
                                                        <ListMusic size={16} />
                                                        Up next
                                                </button>
                                                {#if settings.current.visualizer}
                                                        <button
                                                                class="flex items-center gap-2 rounded-t-lg px-4 py-2.5 text-sm font-medium transition
                                                                        {tab === 'viz' ? 'border-b-2 border-ac text-ink' : 'text-mute hover:text-ink'}"
                                                                role="tab"
                                                                aria-selected={tab === 'viz'}
                                                                onclick={() => (tab = 'viz')}
                                                        >
                                                                <SlidersHorizontal size={16} />
                                                                Visualizer
                                                        </button>
                                                {/if}
                                        </div>
                                        <div class="min-h-0 flex-1 overflow-hidden py-2">
                                                {#if tab === 'lyrics'}
                                                        <LyricsView />
                                                {:else if tab === 'queue'}
                                                        <QueueList />
                                                {:else if settings.current.visualizer}
                                                        <div class="h-full px-4 py-2">
                                                                <Visualizer />
                                                        </div>
                                                {/if}
                                        </div>
                                </section>
                        </div>
                </div>
        </div>
{/if}
