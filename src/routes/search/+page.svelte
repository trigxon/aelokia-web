<script lang="ts">
        import { onMount } from 'svelte';
        import { searchPlaylists, searchTracks, searchUsers } from '$lib/api/audius';
        import type { Artist, Playlist, Track } from '$lib/types';
        import TrackRow from '$lib/components/TrackRow.svelte';
        import ArtistCard from '$lib/components/ArtistCard.svelte';
        import PlaylistCard from '$lib/components/PlaylistCard.svelte';
        import { pickArt } from '$lib/utils';
        import { Clock3, Search as SearchIcon, X } from 'lucide-svelte';

        const TABS = ['All', 'Tracks', 'Artists', 'Playlists'] as const;
        type Tab = (typeof TABS)[number];

        let inputEl: HTMLInputElement | null = $state(null);
        let query = $state('');
        let tab = $state<Tab>('All');
        let tracks = $state<Track[]>([]);
        let artists = $state<Artist[]>([]);
        let playlists = $state<Playlist[]>([]);
        let searching = $state(false);
        let searched = $state(false);
        let recent = $state<string[]>([]);

        const RECENT_KEY = 'aelokia.recentSearches.v1';
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        function loadRecent() {
                try {
                        recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
                } catch {
                        recent = [];
                }
        }

        function pushRecent(q: string) {
                const trimmed = q.trim();
                if (!trimmed) return;
                recent = [trimmed, ...recent.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())].slice(0, 8);
                try {
                        localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
                } catch {
                        /* ignore */
                }
        }

        function runSearch() {
                const q = query.trim();
                if (!q) {
                        tracks = [];
                        artists = [];
                        playlists = [];
                        searched = false;
                        return;
                }
                searching = true;
                const wantsTracks = tab === 'All' || tab === 'Tracks';
                const wantsArtists = tab === 'All' || tab === 'Artists';
                const wantsPlaylists = tab === 'All' || tab === 'Playlists';
                Promise.all([
                        wantsTracks ? searchTracks(q, 40) : Promise.resolve([]),
                        wantsArtists ? searchUsers(q, 12) : Promise.resolve([]),
                        wantsPlaylists ? searchPlaylists(q, 12) : Promise.resolve([])
                ])
                        .then(([t, u, p]) => {
                                tracks = t;
                                artists = u;
                                playlists = p;
                                searched = true;
                                searching = false;
                                pushRecent(q);
                        })
                        .catch(() => {
                                searching = false;
                                searched = true;
                                tracks = [];
                                artists = [];
                                playlists = [];
                        });
        }

        function syncUrl() {
                const q = query.trim();
                const url = new URL(location.href);
                if (q) url.searchParams.set('q', q);
                else url.searchParams.delete('q');
                history.replaceState({}, '', url);
        }

        function clearSearch() {
                query = '';
                tracks = [];
                artists = [];
                playlists = [];
                searched = false;
                syncUrl();
                inputEl?.focus();
        }

        function onInput() {
                if (debounceTimer) clearTimeout(debounceTimer);
                debounceTimer = setTimeout(runSearch, 350);
        }

        function setQuery(q: string) {
                query = q;
                if (inputEl) inputEl.focus();
                runSearch();
        }

        // Initialize from ?q= deep links (e.g. shared searches).
        onMount(() => {
                loadRecent();
                inputEl?.focus();
                const urlQ = new URL(location.href).searchParams.get('q');
                if (urlQ) {
                        query = urlQ;
                        runSearch();
                }
        });
</script>

<div class="mx-auto flex max-w-[1100px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
        <header class="flex flex-col gap-4 pt-2">
                <h1 class="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Search</h1>
                <div class="relative">
                        <SearchIcon size={18} class="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
                        <input
                                bind:this={inputEl}
                                bind:value={query}
                                oninput={onInput}
                                onkeydown={(e) => {
                                        if (e.key === 'Enter') {
                                                if (debounceTimer) clearTimeout(debounceTimer);
                                                runSearch();
                                                syncUrl();
                                        }
                                }}
                                placeholder="Songs, artists, playlists…"
                                aria-label="Search songs, artists and playlists"
                                class="w-full rounded-full border border-line bg-surface py-3.5 pl-11 pr-11 text-sm text-ink
                                        placeholder:text-faint focus:border-ac focus:outline-none"
                        />
                        {#if query}
                                <button
                                        class="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-faint transition hover:bg-hover hover:text-ink"
                                        onclick={clearSearch}
                                        aria-label="Clear search"
                                >
                                        <X size={16} />
                                </button>
                        {/if}
                </div>

                {#if !searched}
                        <div class="flex gap-1.5">
                                {#each TABS as t (t)}
                                        <button
                                                class="rounded-full px-4 py-1.5 text-sm font-medium transition {tab === t
                                                        ? 'bg-ac text-ac-ink'
                                                        : 'bg-surface text-mute hover:bg-hover hover:text-ink'}"
                                                onclick={() => {
                                                        tab = t;
                                                        if (query) runSearch();
                                                }}
                                        >
                                                {t}
                                        </button>
                                {/each}
                        </div>
                {/if}
        </header>

        {#if !searched && !searching}
                {#if recent.length}
                        <section>
                                <h2 class="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-mute">
                                        <Clock3 size={14} />
                                        Recent searches
                                </h2>
                                <div class="flex flex-wrap gap-2">
                                        {#each recent as r (r)}
                                                <button
                                                        class="rounded-full border border-line bg-surface px-4 py-1.5 text-sm text-ink transition hover:bg-hover"
                                                        onclick={() => setQuery(r)}
                                                >
                                                        {r}
                                                </button>
                                        {/each}
                                </div>
                        </section>
                {/if}
                <p class="mt-6 text-sm text-faint">
                        Tip: press <kbd class="rounded border border-line bg-surface px-1.5 py-0.5 text-xs">/</kbd> anywhere
                        to jump to search.
                </p>
        {:else if searching}
                <div class="flex flex-col gap-2">
                        {#each Array(6) as _, i (i)}
                                <div class="h-[62px] animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 50}ms"></div>
                        {/each}
                </div>
        {:else if searched && !tracks.length && !artists.length && !playlists.length}
                <div class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-6 py-16 text-center">
                        <p class="font-display font-semibold text-ink">No results for “{query}”</p>
                        <p class="max-w-sm text-sm text-mute">Try a different spelling, a shorter term, or search by artist name.</p>
                </div>
        {:else}
                <div class="flex gap-1.5">
                        {#each TABS as t (t)}
                                <button
                                        class="rounded-full px-4 py-1.5 text-sm font-medium transition {tab === t
                                                ? 'bg-ac text-ac-ink'
                                                : 'bg-surface text-mute hover:bg-hover hover:text-ink'}"
                                        onclick={() => {
                                                tab = t;
                                                if (query) runSearch();
                                        }}
                                >
                                        {t}
                                </button>
                        {/each}
                </div>

                {#if (tab === 'All' || tab === 'Tracks') && tracks.length}
                        <section>
                                <h2 class="mb-3 font-display text-sm font-semibold text-mute">
                                        Tracks <span class="text-faint">· {tracks.length}</span>
                                </h2>
                                <div class="flex flex-col gap-0.5">
                                        {#each (tab === 'All' ? tracks.slice(0, 8) : tracks) as track, i (track.id)}
                                                <TrackRow {track} context={tracks} index={i} />
                                        {/each}
                                </div>
                        </section>
                {/if}

                {#if (tab === 'All' || tab === 'Artists') && artists.length}
                        <section>
                                <h2 class="mb-3 font-display text-sm font-semibold text-mute">
                                        Artists <span class="text-faint">· {artists.length}</span>
                                </h2>
                                <div class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                                        {#each artists as artist (artist.id)}
                                                <ArtistCard {artist} />
                                        {/each}
                                </div>
                        </section>
                {/if}

                {#if (tab === 'All' || tab === 'Playlists') && playlists.length}
                        <section>
                                <h2 class="mb-3 font-display text-sm font-semibold text-mute">
                                        Playlists <span class="text-faint">· {playlists.length}</span>
                                </h2>
                                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                                        {#each playlists as pl (pl.id)}
                                                {@const art = pickArt(pl.artwork, 'md')}
                                                <PlaylistCard
                                                        href="/playlist/{pl.id}"
                                                        artwork={art}
                                                        name={pl.name}
                                                        subtitle={pl.isAlbum ? `Album · ${pl.ownerName}` : `By ${pl.ownerName}`}
                                                />
                                        {/each}
                                </div>
                        </section>
                {/if}
        {/if}
</div>
