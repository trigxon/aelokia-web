<script lang="ts">
        import { onMount } from 'svelte';
        import { GENRES, undergroundTrending } from '$lib/api/audius';
        import { player } from '$lib/state/player.svelte';
        import type { Track } from '$lib/types';
        import TrackTile from '$lib/components/TrackTile.svelte';
        import ScrollRow from '$lib/components/ScrollRow.svelte';
        import SectionHeader from '$lib/components/ui/SectionHeader.svelte';
        import { AudioWaveform, Compass, Flame, Shuffle } from 'lucide-svelte';

        let underground = $state<Track[]>([]);
        let loading = $state(true);

        onMount(async () => {
                try {
                        underground = await undergroundTrending({ limit: 18 });
                } catch {
                        underground = [];
                }
                loading = false;
        });
</script>

<div class="mx-auto flex max-w-[1440px] flex-col gap-10 px-4 py-6 sm:px-6 lg:px-10">
        <header class="flex flex-col gap-1 pt-2">
                <h1 class="flex items-center gap-3 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                        <Compass size={26} class="text-ac" />
                        Explore
                </h1>
                <p class="text-sm text-mute">Browse every genre on the network — from Electronic to Audiobooks.</p>
        </header>

        <section>
                <SectionHeader title="All genres" />
                <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                        {#each GENRES as genre (genre.name)}
                                <a
                                        href="/genre/{encodeURIComponent(genre.name)}"
                                        class="group relative flex aspect-[16/10] flex-col justify-end overflow-hidden rounded-2xl border border-line
                                                p-4 transition hover:-translate-y-0.5"
                                        style="background: linear-gradient(135deg, hsl({genre.hue} 62% 22%) 0%, hsl({genre.hue} 70% 12%) 70%)"
                                >
                                        <span
                                                class="absolute -right-4 -top-5 opacity-25 transition group-hover:scale-110 group-hover:opacity-40"
                                                aria-hidden="true"
                                        >
                                                <AudioWaveform size={86} style="color: hsl({genre.hue} 85% 65%)" />
                                        </span>
                                        <span class="relative font-display text-base font-semibold text-white sm:text-lg">
                                                {genre.name}
                                        </span>
                                        <span class="relative text-xs text-white/60">Genre</span>
                                </a>
                        {/each}
                </div>
        </section>

        {#if loading}
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {#each Array(5) as _, i (i)}
                                <div class="aspect-square animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 60}ms"></div>
                        {/each}
                </div>
        {:else if underground.length}
                <section>
                        <SectionHeader title="Fresh underground">
                                {#snippet action()}
                                        <button
                                                class="flex items-center gap-1.5 rounded-full bg-ac px-3.5 py-1.5 text-xs font-medium text-ac-ink transition hover:bg-ac-strong"
                                                onclick={() => void player.playContext(underground, 0, true)}
                                        >
                                                <Shuffle size={13} />
                                                Shuffle
                                        </button>
                                {/snippet}
                        </SectionHeader>
                        <ScrollRow>
                                {#each underground as track, i (track.id)}
                                        <div class="w-[148px] shrink-0 snap-start sm:w-[168px]">
                                                <TrackTile {track} context={underground} index={i} />
                                        </div>
                                {/each}
                        </ScrollRow>
                </section>
        {/if}

        <section class="flex items-start gap-3 rounded-2xl border border-line bg-surface p-5">
                <Flame size={22} class="mt-0.5 shrink-0 text-ac" />
                <div>
                        <h2 class="font-display text-base font-semibold text-ink">Everything you hear is artist-published</h2>
                        <p class="mt-1 max-w-2xl text-sm leading-relaxed text-mute">
                                AELOKIA streams from <strong class="text-ink">Audius</strong>, a platform where musicians
                                upload and own their music. Full-length tracks, free and legal — with synced lyrics from
                                <strong class="text-ink"> LRCLIB</strong>.
                        </p>
                </div>
        </section>
</div>
