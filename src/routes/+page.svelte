<script lang="ts">
        import { onMount } from 'svelte';
        import { trending, undergroundTrending } from '$lib/api/audius';
        import { library } from '$lib/state/library.svelte';
        import { player } from '$lib/state/player.svelte';
        import type { Track } from '$lib/types';
        import TrackTile from '$lib/components/TrackTile.svelte';
        import ScrollRow from '$lib/components/ScrollRow.svelte';
        import SectionHeader from '$lib/components/ui/SectionHeader.svelte';
        import { Play, RefreshCcw, Shuffle } from 'lucide-svelte';

        let trendingWeek = $state<Track[]>([]);
        let underground = $state<Track[]>([]);
        const HOME_GENRES = ['Electronic', 'Hip-Hop/Rap', 'Rock', 'Pop', 'Ambient'];
        let genreRows = $state<Record<string, Track[]>>({});
        let loading = $state(true);
        let failed = $state(false);

        const hour = new Date().getHours();
        const greeting =
                hour < 5
                        ? 'Up late?'
                        : hour < 12
                                ? 'Good morning'
                                : hour < 18
                                        ? 'Good afternoon'
                                        : 'Good evening';

        const recent = $derived.by(() => {
                const seen = new Set<string>();
                const out: Track[] = [];
                for (const h of library.history) {
                        if (!seen.has(h.track.id)) {
                                seen.add(h.track.id);
                                out.push(h.track);
                        }
                        if (out.length >= 12) break;
                }
                return out.reverse();
        });

        function playTrending(shuffle: boolean) {
                if (!trendingWeek.length) return;
                void player.playContext(trendingWeek, 0, shuffle);
        }

        async function load() {
                loading = true;
                failed = false;
                try {
                        const [t, u] = await Promise.all([
                                trending({ time: 'week', limit: 24 }),
                                undergroundTrending({ limit: 16 })
                        ]);
                        trendingWeek = t;
                        underground = u;
                        loading = false;
                        // Genre rows stream in afterwards.
                        for (const g of HOME_GENRES) {
                                void trending({ genre: g, limit: 14 }).then((tr) => {
                                        genreRows = { ...genreRows, [g]: tr };
                                });
                        }
                } catch {
                        failed = true;
                        loading = false;
                }
        }
        onMount(load);
</script>

<div class="mx-auto flex max-w-[1440px] flex-col gap-10 px-4 py-6 sm:px-6 lg:px-10">
        <!-- header -->
        <header class="flex flex-col gap-1 pt-2">
                <h1 class="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">{greeting}</h1>
                <p class="text-sm text-mute">Trending tracks, fresh finds and your recent rotations.</p>
        </header>

        {#if failed}
                <div class="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-line px-6 py-16 text-center">
                        <p class="font-display font-semibold text-ink">Couldn't reach the music catalog</p>
                        <p class="max-w-sm text-sm text-mute">
                                The Audius network is momentarily unavailable. Check your connection and try again.
                        </p>
                        <button
                                class="flex items-center gap-2 rounded-full bg-ac px-5 py-2.5 text-sm font-medium text-ac-ink transition hover:bg-ac-strong"
                                onclick={load}
                        >
                                <RefreshCcw size={15} />
                                Retry
                        </button>
                </div>
        {:else if loading}
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {#each Array(10) as _, i (i)}
                                <div>
                                        <div class="aspect-square animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 60}ms"></div>
                                        <div class="mt-2.5 h-3.5 w-3/4 animate-pulse rounded-full bg-hover"></div>
                                        <div class="mt-2 h-3 w-1/2 animate-pulse rounded-full bg-hover"></div>
                                </div>
                        {/each}
                </div>
        {:else}
                <!-- jump back in -->
                {#if recent.length >= 3}
                        <section>
                                <SectionHeader title="Jump back in" />
                                <ScrollRow>
                                        {#each recent as track, i (track.id)}
                                                <div class="w-[148px] shrink-0 snap-start sm:w-[168px]">
                                                        <TrackTile {track} context={recent} index={i} />
                                                </div>
                                        {/each}
                                </ScrollRow>
                        </section>
                {/if}

                <!-- trending -->
                <section>
                        <SectionHeader title="Trending this week">
                                {#snippet action()}
                                        {#if trendingWeek.length}
                                                <button
                                                        class="hidden items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-hover sm:flex"
                                                        onclick={() => playTrending(false)}
                                                >
                                                        <Play size={13} fill="currentColor" />
                                                        Play all
                                                </button>
                                                <button
                                                        class="flex items-center gap-1.5 rounded-full bg-ac px-3.5 py-1.5 text-xs font-medium text-ac-ink transition hover:bg-ac-strong"
                                                        onclick={() => playTrending(true)}
                                                >
                                                        <Shuffle size={13} />
                                                        Shuffle
                                                </button>
                                        {/if}
                                {/snippet}
                        </SectionHeader>
                        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                                {#each trendingWeek.slice(0, 15) as track, i (track.id)}
                                        <TrackTile {track} context={trendingWeek} index={i} />
                                {/each}
                        </div>
                </section>

                <!-- underground -->
                {#if underground.length}
                        <section>
                                <SectionHeader title="Fresh underground" />
                                <ScrollRow>
                                        {#each underground as track, i (track.id)}
                                                <div class="w-[148px] shrink-0 snap-start sm:w-[168px]">
                                                        <TrackTile {track} context={underground} index={i} />
                                                </div>
                                        {/each}
                                </ScrollRow>
                        </section>
                {/if}

                <!-- genre rows -->
                {#each HOME_GENRES as genre (genre)}
                        {#if genreRows[genre]?.length}
                                <section>
                                        <SectionHeader title={genre} />
                                        <ScrollRow>
                                                {#each genreRows[genre] as track, i (track.id)}
                                                        <div class="w-[148px] shrink-0 snap-start sm:w-[168px]">
                                                                <TrackTile {track} context={genreRows[genre]} index={i} />
                                                        </div>
                                                {/each}
                                        </ScrollRow>
                                </section>
                        {/if}
                {/each}
        {/if}
</div>
