<script lang="ts">
        import { page } from '$app/state';
        import { library } from '$lib/state/library.svelte';
        import { player } from '$lib/state/player.svelte';
        import { toasts } from '$lib/state/toast.svelte';
        import { fmtTime, pickArt, downloadJson } from '$lib/utils';
        import EmptyState from '$lib/components/ui/EmptyState.svelte';
        import Modal from '$lib/components/ui/Modal.svelte';
        import { GripVertical, ListMusic, Play, Pencil, Plus, Shuffle, Trash2, X } from 'lucide-svelte';
import AddTracksModal from './AddTracksModal.svelte';

        let renameOpen = $state(false);
        let deleteOpen = $state(false);
        let addOpen = $state(false);
        let addQuery = $state('');
        let renameValue = $state('');
        let dragFrom = -1;
        let dragOver = $state(-1);

        const id = $derived(page.params.id ?? '');
        const playlist = $derived(library.playlists.find((p) => p.id === id) ?? null);
        const totalTime = $derived(playlist ? playlist.tracks.reduce((s, t) => s + t.duration, 0) : 0);

        function saveRename() {
                if (!playlist || !renameValue.trim()) return;
                library.renamePlaylist(playlist.id, renameValue);
                renameOpen = false;
                toasts.push('Playlist renamed', 'success');
        }

        function exportPlaylist() {
                if (!playlist) return;
                downloadJson(`aelokia-${playlist.name.toLowerCase().replace(/\s+/g, '-')}.json`, {
                        app: 'aelokia',
                        type: 'playlist',
                        playlist
                });
        }
</script>

<svelte:head>
        <title>{playlist ? `${playlist.name} — AELOKIA` : 'Playlist — AELOKIA'}</title>
</svelte:head>

<div class="mx-auto flex max-w-[1100px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
        {#if !playlist}
                <div class="pt-10">
                        <EmptyState
                                title="Playlist not found"
                                text="It may have been deleted. Check your playlists in the Library."
                        />
                </div>
        {:else}
                <header class="flex flex-col gap-5 pt-4 sm:flex-row sm:items-end">
                        <div class="aspect-square w-full max-w-[220px] shrink-0 self-center overflow-hidden rounded-3xl border border-line bg-elevated shadow-2xl sm:self-start">
                                {#if playlist.tracks[0]}
                                        {@const art = pickArt(playlist.tracks[0].artwork, 'lg')}
                                        {#if art}
                                                <img src={art} alt="" class="h-full w-full object-cover" />
                                        {:else}
                                                <div class="flex h-full items-center justify-center text-faint"><ListMusic size={56} /></div>
                                        {/if}
                                {:else}
                                        <div class="flex h-full items-center justify-center text-faint"><ListMusic size={56} /></div>
                                {/if}
                        </div>
                        <div class="flex min-w-0 flex-1 flex-col gap-3">
                                <div>
                                        <p class="text-xs font-semibold uppercase tracking-wider text-faint">Your playlist</p>
                                        <h1 class="mt-1 flex items-center gap-2 font-display text-2xl font-bold leading-tight text-ink sm:text-4xl">
                                                {playlist.name}
                                                <button
                                                        class="rounded-full p-1.5 text-faint transition hover:bg-hover hover:text-ink"
                                                        onclick={() => {
                                                                renameValue = playlist.name;
                                                                renameOpen = true;
                                                        }}
                                                        aria-label="Rename playlist"
                                                >
                                                        <Pencil size={16} />
                                                </button>
                                        </h1>
                                        <p class="mt-2 text-sm text-mute">
                                                {playlist.tracks.length} tracks{#if totalTime} · {fmtTime(totalTime)}{/if} · saved on this device
                                        </p>
                                </div>
                                <div class="flex flex-wrap gap-2">
                                        <button
                                                class="flex items-center gap-2 rounded-full bg-ac px-6 py-2.5 text-sm font-semibold text-ac-ink transition hover:bg-ac-strong disabled:opacity-40"
                                                disabled={!playlist.tracks.length}
                                                onclick={() => void player.playContext(playlist.tracks, 0)}
                                        >
                                                <Play size={16} fill="currentColor" />
                                                Play
                                        </button>
                                        <button
                                                class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-hover disabled:opacity-40"
                                                disabled={!playlist.tracks.length}
                                                onclick={() => void player.playContext(playlist.tracks, 0, true)}
                                        >
                                                <Shuffle size={15} />
                                                Shuffle
                                        </button>
                                        <button
                                                class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-mute transition hover:text-ink"
                                                onclick={() => (addOpen = true)}
                                        >
                                                <Plus size={15} />
                                                Add tracks
                                        </button>
                                        <button
                                                class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-mute transition hover:text-ink"
                                                onclick={exportPlaylist}
                                        >
                                                Export
                                        </button>
                                        <button
                                                class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-mute transition hover:text-red-400"
                                                onclick={() => (deleteOpen = true)}
                                        >
                                                <Trash2 size={15} />
                                                Delete
                                        </button>
                                </div>
                        </div>
                </header>

                <section>
                        {#if playlist.tracks.length}
                                <div class="flex flex-col gap-0.5">
                                        {#each playlist.tracks as track, i (track.id + '-' + i)}
                                                {@const isCurrent = player.current?.id === track.id}
                                                {@const art = pickArt(track.artwork, 'sm')}
                                                <div
                                                        draggable="true"
                                                        class="group grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 transition
                                                                hover:bg-hover sm:gap-4 sm:px-3 {isCurrent ? 'bg-hover/70' : ''}
                                                                {dragOver === i ? 'ring-1 ring-ac' : ''}"
                                                        role="listitem"
                                                        ondragstart={() => (dragFrom = i)}
                                                        ondragover={(e) => {
                                                                e.preventDefault();
                                                                dragOver = i;
                                                        }}
                                                        ondragleave={() => (dragOver = -1)}
                                                        ondrop={(e) => {
                                                                e.preventDefault();
                                                                if (dragFrom >= 0 && dragFrom !== i) library.moveInPlaylist(playlist.id, dragFrom, i);
                                                                dragFrom = -1;
                                                                dragOver = -1;
                                                        }}
                                                >
                                                        <div class="flex items-center gap-2">
                                                                <span class="hidden cursor-grab text-faint opacity-0 transition group-hover:opacity-100 sm:block" aria-hidden="true">
                                                                        <GripVertical size={14} />
                                                                </span>
                                                                <button
                                                                        class="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-surface"
                                                                        onclick={() => void player.playContext(playlist.tracks, i)}
                                                                        aria-label="Play {track.title}"
                                                                >
                                                                        {#if art}
                                                                                <img src={art} alt="" class="h-full w-full object-cover" loading="lazy" />
                                                                        {/if}
                                                                </button>
                                                        </div>
                                                        <div class="min-w-0">
                                                                <a href="/track/{track.id}" class="block truncate text-sm font-medium {isCurrent ? 'text-ac' : 'text-ink'} hover:underline">
                                                                        {track.title}
                                                                </a>
                                                                {#if track.artist.handle}
                                                                        <a href="/artist/{track.artist.handle}" class="block truncate text-xs text-mute hover:text-ink hover:underline">
                                                                                {track.artist.name}
                                                                        </a>
                                                                {:else}
                                                                        <span class="block truncate text-xs text-mute">{track.artist.name}</span>
                                                                {/if}
                                                        </div>
                                                        <div class="flex items-center gap-1">
                                                                <span class="hidden w-10 text-right text-xs tabular-nums text-faint sm:block">{fmtTime(track.duration)}</span>
                                                                <button
                                                                        class="rounded-full p-2 text-faint opacity-0 transition hover:bg-base hover:text-ink group-hover:opacity-100"
                                                                        onclick={() => library.removeFromPlaylist(playlist.id, track.id)}
                                                                        aria-label="Remove {track.title} from playlist"
                                                                >
                                                                        <X size={16} />
                                                                </button>
                                                        </div>
                                                </div>
                                        {/each}
                                </div>
                                <p class="mt-4 text-xs text-faint">Drag rows to reorder. Changes are saved to this device instantly.</p>
                        {:else}
                                <EmptyState
                                        title="This playlist is empty"
                                        text="Add tracks from Search, or use the '…' menu on any track."
                                />
                        {/if}
                </section>
        {/if}
</div>

<Modal bind:open={renameOpen} title="Rename playlist" width="max-w-sm">
        <div class="flex flex-col gap-3">
                <input
                        bind:value={renameValue}
                        placeholder="Playlist name"
                        class="w-full rounded-lg border border-line bg-base px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ac focus:outline-none"
                        aria-label="Playlist name"
                        onkeydown={(e) => e.key === 'Enter' && saveRename()}
                />
                <button
                        class="self-end rounded-full bg-ac px-5 py-2.5 text-sm font-medium text-ac-ink transition hover:bg-ac-strong disabled:opacity-40"
                        disabled={!renameValue.trim()}
                        onclick={saveRename}
                >
                        Save
                </button>
        </div>
</Modal>

<Modal bind:open={deleteOpen} title="Delete playlist?" width="max-w-sm">
        <p class="text-sm text-mute">
                "{playlist?.name}" will be removed from this device. This can't be undone.
        </p>
        {#snippet footer()}
                <div class="flex justify-end gap-2">
                        <button
                                class="rounded-full border border-line px-4 py-2 text-sm text-mute transition hover:text-ink"
                                onclick={() => (deleteOpen = false)}
                        >
                                Cancel
                        </button>
                        <button
                                class="rounded-full bg-red-500/90 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-500"
                                onclick={() => {
                                        if (playlist) library.deletePlaylist(playlist.id);
                                        deleteOpen = false;
                                        history.length > 1 ? history.back() : (location.href = '/library');
                                }}
                        >
                                Delete
                        </button>
                </div>
        {/snippet}
</Modal>

<AddTracksModal bind:open={addOpen} playlistId={id} />
