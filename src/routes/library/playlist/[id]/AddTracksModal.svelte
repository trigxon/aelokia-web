<script lang="ts">
        import { searchTracks } from '$lib/api/audius';
        import { library } from '$lib/state/library.svelte';
        import { toasts } from '$lib/state/toast.svelte';
        import type { Track } from '$lib/types';
        import { pickArt } from '$lib/utils';
        import Modal from '$lib/components/ui/Modal.svelte';
        import { Plus, Search } from 'lucide-svelte';

        let {
                open = $bindable(false),
                playlistId
        }: {
                open?: boolean;
                playlistId: string;
        } = $props();

        let query = $state('');
        let results = $state<Track[]>([]);
        let searching = $state(false);
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        function search() {
                const q = query.trim();
                if (!q) {
                        results = [];
                        return;
                }
                searching = true;
                void searchTracks(q, 24)
                        .then((r) => {
                                results = r;
                                searching = false;
                        })
                        .catch(() => {
                                results = [];
                                searching = false;
                        });
        }

        function onInput() {
                if (debounceTimer) clearTimeout(debounceTimer);
                debounceTimer = setTimeout(search, 350);
        }

        function add(track: Track) {
                const added = library.addToPlaylist(playlistId, [track]);
                if (added > 0) {
                        toasts.push(`Added "${track.title}"`, 'success');
                        results = results.filter((r) => r.id !== track.id);
                } else {
                        toasts.push('Already in this playlist');
                }
        }
</script>

<Modal bind:open={open} title="Add tracks">
        <div class="flex flex-col gap-4">
                <div class="relative">
                        <Search size={16} class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
                        <input
                                bind:value={query}
                                oninput={onInput}
                                placeholder="Search tracks to add…"
                                class="w-full rounded-full border border-line bg-base py-2.5 pl-10 pr-4 text-sm text-ink
                                        placeholder:text-faint focus:border-ac focus:outline-none"
                                aria-label="Search tracks to add"
                        />
                </div>

                {#if searching}
                        <div class="flex flex-col gap-2">
                                {#each Array(5) as _, i (i)}
                                        <div class="h-14 animate-pulse rounded-xl bg-hover"></div>
                                {/each}
                        </div>
                {:else if query && !results.length}
                        <p class="py-6 text-center text-sm text-mute">No tracks found for "{query}".</p>
                {:else if results.length}
                        <div class="flex flex-col gap-1">
                                {#each results as track (track.id)}
                                        {@const art = pickArt(track.artwork, 'sm')}
                                        <div class="flex items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-hover">
                                                <span class="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-elevated">
                                                        {#if art}<img src={art} alt="" class="h-full w-full object-cover" />{/if}
                                                </span>
                                                <span class="min-w-0 flex-1">
                                                        <span class="block truncate text-sm font-medium text-ink">{track.title}</span>
                                                        <span class="block truncate text-xs text-mute">{track.artist.name}</span>
                                                </span>
                                                <button
                                                        class="flex shrink-0 items-center gap-1.5 rounded-full bg-ac-soft px-3 py-1.5 text-xs font-medium text-ac transition hover:bg-ac hover:text-ac-ink"
                                                        onclick={() => add(track)}
                                                >
                                                        <Plus size={13} />
                                                        Add
                                                </button>
                                        </div>
                                {/each}
                        </div>
                {:else}
                        <p class="py-6 text-center text-sm text-faint">Type above to search the whole network.</p>
                {/if}
        </div>
</Modal>
