<script lang="ts">
        import { player } from '$lib/state/player.svelte';
        import { library } from '$lib/state/library.svelte';
        import { ui } from '$lib/state/ui.svelte';
        import { pickArt } from '$lib/utils';
        import { ChevronsUp, Heart, ListMusic, Loader2, Pause, Play, SkipForward } from 'lucide-svelte';
        import TransportControls from './TransportControls.svelte';
        import SeekBar from './SeekBar.svelte';
        import VolumeControl from './VolumeControl.svelte';

        const current = $derived(player.current);
        const art = $derived(current ? pickArt(current.artwork, 'sm') : null);
        const liked = $derived(current ? library.isLiked(current.id) : false);
        const mobileProgress = $derived(player.duration ? (player.position / player.duration) * 100 : 0);
</script>

{#if current || player.queue.length > 0}
        <footer
                class="fixed inset-x-0 z-40 border-t border-line bg-surface/92 backdrop-blur-xl
                        bottom-[calc(64px+env(safe-area-inset-bottom))] md:bottom-0"
        >
                <!-- mobile mini player -->
                <div class="md:hidden">
                        <div class="h-[2px] w-full bg-hover">
                                <div class="h-full bg-ac transition-[width] duration-200" style="width: {mobileProgress}%"></div>
                        </div>
                        <div class="flex items-center gap-2 px-3 py-2.5">
                                <button
                                        class="flex min-w-0 flex-1 items-center gap-3 text-left"
                                        onclick={() => (ui.nowPlayingOpen = true)}
                                        aria-label="Open Now Playing"
                                >
                                        <span class="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-elevated">
                                                {#if art}
                                                        <img src={art} alt="" class="h-full w-full object-cover" />
                                                {/if}
                                        </span>
                                        <span class="min-w-0">
                                                <span class="block truncate text-sm font-medium text-ink">{current?.title ?? 'Nothing playing'}</span>
                                                <span class="block truncate text-xs text-mute">{current?.artist.name ?? ''}</span>
                                        </span>
                                </button>
                                <button
                                        class="shrink-0 rounded-full p-2 {liked ? 'text-ac' : 'text-ink'}"
                                        onclick={() => current && library.toggleLike(current)}
                                        aria-label={liked ? 'Unlike' : 'Like'}
                                >
                                        <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                        class="shrink-0 rounded-full p-2 text-ink"
                                        onclick={() => void player.playPause()}
                                        aria-label={player.playing ? 'Pause' : 'Play'}
                                >
                                        {#if player.loading}
                                                <Loader2 size={22} class="animate-spin" />
                                        {:else if player.playing}
                                                <Pause size={22} fill="currentColor" />
                                        {:else}
                                                <Play size={22} class="ml-0.5" fill="currentColor" />
                                        {/if}
                                </button>
                                <button
                                        class="shrink-0 rounded-full p-2 text-ink"
                                        onclick={() => player.next(true)}
                                        aria-label="Next track"
                                >
                                        <SkipForward size={20} fill="currentColor" />
                                </button>
                        </div>
                </div>

                <!-- desktop dock -->
                <div class="hidden items-center gap-4 px-4 py-3 md:grid md:grid-cols-[minmax(180px,1fr)_auto_minmax(180px,1fr)]">
                        <button
                                class="group flex min-w-0 items-center gap-3 text-left"
                                onclick={() => (ui.nowPlayingOpen = true)}
                                aria-label="Open Now Playing"
                        >
                                <span class="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-elevated">
                                        {#if art}
                                                <img src={art} alt="" class="h-full w-full object-cover" />
                                        {/if}
                                </span>
                                <span class="min-w-0">
                                        <span class="flex items-center gap-1.5">
                                                <span class="truncate text-sm font-medium text-ink">{current?.title ?? 'Nothing playing'}</span>
                                                <ChevronsUp
                                                        size={14}
                                                        class="shrink-0 text-faint opacity-0 transition group-hover:opacity-100"
                                                />
                                        </span>
                                        {#if current?.artist.handle}
                                                <a
                                                        href="/artist/{current.artist.handle}"
                                                        class="block truncate text-xs text-mute hover:text-ink hover:underline"
                                                        onclick={(e) => e.stopPropagation()}
                                                >
                                                        {current.artist.name}
                                                </a>
                                        {:else}
                                                <span class="block truncate text-xs text-mute">{current?.artist.name ?? ''}</span>
                                        {/if}
                                </span>
                        </button>

                        <div class="flex w-[min(46vw,520px)] flex-col items-center gap-1.5">
                                <TransportControls />
                                <SeekBar />
                        </div>

                        <div class="flex items-center justify-end gap-1">
                                <button
                                        class="rounded-full p-2 transition {liked ? 'text-ac' : 'text-mute hover:text-ink'}"
                                        onclick={() => current && library.toggleLike(current)}
                                        aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
                                >
                                        <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                        class="rounded-full p-2 transition {ui.queueOpen ? 'text-ac' : 'text-mute hover:text-ink'}"
                                        onclick={() => (ui.queueOpen = !ui.queueOpen)}
                                        aria-label="Toggle queue"
                                >
                                        <ListMusic size={17} />
                                </button>
                                <div class="hidden lg:flex">
                                        <VolumeControl width="w-24" />
                                </div>
                        </div>
                </div>
        </footer>
{/if}
