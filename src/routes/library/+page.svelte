<script lang="ts">
        import { onMount } from 'svelte';
        import { library } from '$lib/state/library.svelte';
        import { player } from '$lib/state/player.svelte';
        import { fmtTime, pickArt, timeAgo } from '$lib/utils';
        import TrackRow from '$lib/components/TrackRow.svelte';
        import EmptyState from '$lib/components/ui/EmptyState.svelte';
        import Modal from '$lib/components/ui/Modal.svelte';
        import { Clock3, Heart, LibraryBig, ListMusic, Play, Plus, Shuffle, Trash2, UserX } from 'lucide-svelte';

        const TABS = [
                { key: 'liked', label: 'Liked Songs', icon: Heart },
                { key: 'playlists', label: 'Playlists', icon: ListMusic },
                { key: 'history', label: 'History', icon: Clock3 },
                { key: 'following', label: 'Following', icon: LibraryBig }
        ] as const;
        type Tab = (typeof TABS)[number]['key'];

        let tab = $state<Tab>('liked');
        let newOpen = $state(false);
        let newName = $state('');

        onMount(() => {
                void library.init();
        });

        const likedTracks = $derived(library.likes);
        const totalTime = $derived(likedTracks.reduce((sum, t) => sum + t.duration, 0));
</script>

<svelte:head>
        <title>Library — AELOKIA</title>
</svelte:head>

<div class="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
        <header class="flex flex-col gap-4 pt-2">
                <h1 class="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Your Library</h1>
                <div class="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
                        {#each TABS as t (t.key)}
                                <button
                                        class="flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition
                                                {tab === t.key ? 'bg-ac text-ac-ink' : 'bg-surface text-mute hover:bg-hover hover:text-ink'}"
                                        onclick={() => (tab = t.key)}
                                >
                                        <t.icon size={15} />
                                        {t.label}
                                        {#if t.key === 'liked'}<span class="text-xs opacity-70">{library.likes.length}</span>{/if}
                                        {#if t.key === 'playlists'}<span class="text-xs opacity-70">{library.playlists.length}</span>{/if}
                                </button>
                        {/each}
                </div>
        </header>

        {#if tab === 'liked'}
                {#if !library.ready}
                        <div class="space-y-2">
                                {#each Array(6) as _, i (i)}
                                        <div class="h-[62px] animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 50}ms"></div>
                                {/each}
                        </div>
                {:else if likedTracks.length}
                        <div class="flex flex-col gap-4">
                                <div class="flex items-center justify-between">
                                        <p class="text-sm text-mute">{likedTracks.length} tracks{#if totalTime} · {fmtTime(totalTime)}{/if}</p>
                                        <div class="flex gap-2">
                                                <button
                                                        class="flex items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-hover"
                                                        onclick={() => void player.playContext(likedTracks, 0)}
                                                >
                                                        <Play size={13} fill="currentColor" />
                                                        Play all
                                                </button>
                                                <button
                                                        class="flex items-center gap-1.5 rounded-full bg-ac px-3.5 py-1.5 text-xs font-medium text-ac-ink transition hover:bg-ac-strong"
                                                        onclick={() => void player.playContext(likedTracks, 0, true)}
                                                >
                                                        <Shuffle size={13} />
                                                        Shuffle
                                                </button>
                                        </div>
                                </div>
                                <div class="flex flex-col gap-0.5">
                                        {#each likedTracks as track, i (track.id)}
                                                <TrackRow {track} context={likedTracks} index={i} />
                                        {/each}
                                </div>
                        </div>
                {:else}
                        <EmptyState
                                title="No liked songs yet"
                                text="Tap the heart on any track and it lands here — stored on your device."
                        />
                {/if}
        {:else if tab === 'playlists'}
                {#if library.playlists.length}
                        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                                <button
                                        class="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line
                                                text-mute transition hover:border-ac hover:text-ac"
                                        onclick={() => (newOpen = true)}
                                >
                                        <Plus size={28} />
                                        <span class="text-sm font-medium">New playlist</span>
                                </button>
                                {#each library.playlists as pl (pl.id)}
                                        <a href="/library/playlist/{pl.id}" class="group block">
                                                <span class="relative block aspect-square w-full overflow-hidden rounded-xl bg-surface">
                                                        {#if pl.tracks[0]}
                                                                {@const art = pickArt(pl.tracks[0].artwork, 'md')}
                                                                {#if art}
                                                                        <img src={art} alt="" class="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" />
                                                                {:else}
                                                                        <span class="absolute inset-0 flex items-center justify-center text-faint"><ListMusic size={40} /></span>
                                                                {/if}
                                                        {:else}
                                                                <span class="absolute inset-0 flex items-center justify-center text-faint"><ListMusic size={40} /></span>
                                                        {/if}
                                                </span>
                                                <span class="mt-2.5 block truncate text-sm font-medium text-ink">{pl.name}</span>
                                                <span class="mt-0.5 block truncate text-xs text-mute">{pl.tracks.length} tracks · {timeAgo(pl.updatedAt)}</span>
                                        </a>
                                {/each}
                        </div>
                {:else}
                        <EmptyState
                                title="No playlists yet"
                                text="Create one to organize your favorite tracks."
                        />
                {/if}
        {:else if tab === 'history'}
                {#if library.history.length}
                        <div class="flex flex-col gap-4">
                                <div class="flex items-center justify-between">
                                        <p class="text-sm text-mute">{library.history.length} recently played</p>
                                        <button
                                                class="flex items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-mute transition hover:text-red-400"
                                                onclick={() => library.clearHistory()}
                                        >
                                                <Trash2 size={13} />
                                                Clear history
                                        </button>
                                </div>
                                <div class="flex flex-col gap-0.5">
                                        {#each library.history.slice(0, 100) as entry, i (entry.key)}
                                                <div class="flex items-center gap-1">
                                                        <div class="min-w-0 flex-1">
                                                                <TrackRow track={entry.track} context={library.history.map((h) => h.track)} index={i} />
                                                        </div>
                                                        <span class="hidden w-16 shrink-0 text-right text-[11px] text-faint sm:block">
                                                                {timeAgo(entry.playedAt)}
                                                        </span>
                                                </div>
                                        {/each}
                                </div>
                        </div>
                {:else}
                        <EmptyState title="Nothing here yet" text="Tracks you play show up here with timestamps." />
                {/if}
        {:else if tab === 'following'}
                {#if library.following.length}
                        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                                {#each library.following as artist (artist.id)}
                                        <a href="/artist/{artist.handle}" class="group flex flex-col items-center gap-3 rounded-xl p-3 text-center transition hover:bg-hover">
                                                <span class="relative block h-24 w-24">
                                                        {#if artist.avatar}
                                                                <img src={artist.avatar} alt="" class="h-full w-full rounded-full object-cover" loading="lazy" />
                                                        {:else}
                                                                <span class="flex h-full w-full items-center justify-center rounded-full bg-elevated font-display text-2xl text-faint">
                                                                        {artist.name.charAt(0)}
                                                                </span>
                                                        {/if}
                                                </span>
                                                <span class="truncate text-sm font-medium text-ink">{artist.name}</span>
                                        </a>
                                {/each}
                        </div>
                        <p class="mt-2 text-xs text-faint">
                                Follows are stored on this device. <UserX size={12} class="inline" /> Unfollow from an artist page.
                        </p>
                {:else}
                        <EmptyState title="Not following anyone yet" text="Follow artists from their pages to keep them handy here." />
                {/if}
        {/if}
</div>

<Modal bind:open={newOpen} title="New playlist" width="max-w-sm">
        <div class="flex flex-col gap-3">
                <input
                        bind:value={newName}
                        placeholder="Playlist name"
                        class="w-full rounded-lg border border-line bg-base px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ac focus:outline-none"
                        aria-label="Playlist name"
                />
                <button
                        class="self-end rounded-full bg-ac px-5 py-2.5 text-sm font-medium text-ac-ink transition hover:bg-ac-strong disabled:opacity-40"
                        disabled={!newName.trim()}
                        onclick={() => {
                                if (!newName.trim()) return;
                                library.createPlaylist(newName);
                                newName = '';
                                newOpen = false;
                        }}
                >
                        Create
                </button>
        </div>
</Modal>
