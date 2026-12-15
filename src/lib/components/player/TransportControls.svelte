<script lang="ts">
        import { player } from '$lib/state/player.svelte';
        import { Loader2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-svelte';

        let { size = 'sm' }: { size?: 'sm' | 'lg' } = $props();

        const btnBase =
                'relative flex items-center justify-center rounded-full text-mute transition hover:text-ink disabled:pointer-events-none disabled:opacity-30';
        const dim = $derived(size === 'lg' ? 40 : 32);
        const icon = $derived(size === 'lg' ? 19 : 16);
</script>

<div class="flex items-center {size === 'lg' ? 'gap-3' : 'gap-1.5'}">
        <button
                class="{btnBase} {player.shuffle ? 'text-ac' : ''}"
                style="width:{dim}px; height:{dim}px"
                onclick={() => player.toggleShuffle()}
                aria-label="Shuffle {player.shuffle ? 'on' : 'off'}"
                aria-pressed={player.shuffle}
        >
                <Shuffle size={icon} />
                {#if player.shuffle}
                        <span class="absolute bottom-1 h-1 w-1 rounded-full bg-ac"></span>
                {/if}
        </button>
        <button
                class="{btnBase}"
                style="width:{dim}px; height:{dim}px"
                onclick={() => player.prev()}
                aria-label="Previous track"
                disabled={player.queue.length === 0}
        >
                <SkipBack size={icon} fill="currentColor" />
        </button>
        <button
                class="{btnBase} bg-ac text-ac-ink shadow-lg hover:bg-ac-strong disabled:opacity-40"
                style="width:{size === 'lg' ? 60 : 40}px; height:{size === 'lg' ? 60 : 40}px"
                onclick={() => void player.playPause()}
                aria-label={player.playing ? 'Pause' : 'Play'}
                disabled={player.queue.length === 0 && !player.current}
        >
                {#if player.loading}
                        <Loader2 size={size === 'lg' ? 26 : 18} class="animate-spin" />
                {:else if player.playing}
                        <Pause size={size === 'lg' ? 26 : 18} fill="currentColor" />
                {:else}
                        <Play size={size === 'lg' ? 26 : 18} class="ml-0.5" fill="currentColor" />
                {/if}
        </button>
        <button
                class="{btnBase}"
                style="width:{dim}px; height:{dim}px"
                onclick={() => player.next(true)}
                aria-label="Next track"
                disabled={player.queue.length === 0}
        >
                <SkipForward size={icon} fill="currentColor" />
        </button>
        <button
                class="{btnBase} {player.repeat !== 'off' ? 'text-ac' : ''}"
                style="width:{dim}px; height:{dim}px"
                onclick={() => player.cycleRepeat()}
                aria-label="Repeat: {player.repeat}"
                aria-pressed={player.repeat !== 'off'}
        >
                {#if player.repeat === 'one'}
                        <Repeat1 size={icon} />
                {:else}
                        <Repeat size={icon} />
                {/if}
                {#if player.repeat !== 'off'}
                        <span class="absolute bottom-1 h-1 w-1 rounded-full bg-ac"></span>
                {/if}
        </button>
</div>
