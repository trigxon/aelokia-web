<script lang="ts">
        import { fly } from 'svelte/transition';
        import { player } from '$lib/state/player.svelte';
        import { ui } from '$lib/state/ui.svelte';
        import { ListMusic, X } from 'lucide-svelte';
        import QueueList from './QueueList.svelte';
</script>

{#if ui.queueOpen}
        <aside
                class="fixed right-3 z-[60] flex max-h-[min(70vh,560px)] w-[min(92vw,400px)] flex-col
                        overflow-hidden rounded-2xl border border-line bg-elevated/97 shadow-[var(--shadow-pop)] backdrop-blur-xl
                        bottom-[calc(150px+env(safe-area-inset-bottom))] md:bottom-[100px] md:right-5"
                transition:fly={{ duration: 180, x: 30 }}
                aria-label="Queue"
        >
                <header class="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                        <h2 class="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                                <ListMusic size={16} class="text-ac" />
                                Queue
                                <span class="text-faint">· {player.queue.length}</span>
                        </h2>
                        <button
                                class="rounded-full p-1.5 text-mute transition hover:bg-hover hover:text-ink"
                                onclick={() => (ui.queueOpen = false)}
                                aria-label="Close queue"
                        >
                                <X size={16} />
                        </button>
                </header>
                <QueueList />
        </aside>
{/if}
