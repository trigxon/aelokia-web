<script lang="ts">
        import { player } from '$lib/state/player.svelte';
        import { ui } from '$lib/state/ui.svelte';
        import { fmtTime, pickArt } from '$lib/utils';
        import { GripVertical, MoreHorizontal, Play, Trash2, ArrowUp, ArrowDown } from 'lucide-svelte';
        import Popover from '$lib/components/ui/Popover.svelte';

        let { onjump }: { onjump?: () => void } = $props();

        let dragFrom = -1;
        let dragOver = $state(-1);
</script>

<div class="flex min-h-0 flex-1 flex-col">
        {#if !player.queue.length}
                <div class="flex flex-1 items-center justify-center px-6 py-10 text-center">
                        <p class="max-w-xs text-sm text-mute">
                                The queue is empty. Play something from Home, Explore or Search to start listening.
                        </p>
                </div>
        {:else}
                <div class="aek-queue-scroll min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
                        {#each player.queue as track, i (track.id + i)}
                                {@const isCurrent = i === player.index}
                                {@const art = pickArt(track.artwork, 'sm')}
                                <div
                                        draggable="true"
                                        class="group/q flex items-center gap-2 rounded-xl px-2 py-1.5 transition
                                                {dragOver === i ? 'ring-1 ring-ac' : ''} hover:bg-hover {isCurrent ? 'bg-hover/70' : ''}"
                                        ondragstart={() => (dragFrom = i)}
                                        ondragover={(e) => {
                                                e.preventDefault();
                                                dragOver = i;
                                        }}
                                        ondragleave={() => (dragOver = -1)}
                                        ondrop={(e) => {
                                                e.preventDefault();
                                                if (dragFrom >= 0 && dragFrom !== i) player.moveInQueue(dragFrom, i);
                                                dragFrom = -1;
                                                dragOver = -1;
                                        }}
                                        role="listitem"
                                >
                                        <span class="hidden shrink-0 cursor-grab text-faint opacity-0 transition group-hover/q:opacity-100 md:block" aria-hidden="true">
                                                <GripVertical size={14} />
                                        </span>
                                        <button
                                                class="flex min-w-0 flex-1 items-center gap-3 text-left"
                                                onclick={() => {
                                                        void player.jumpTo(i);
                                                        onjump?.();
                                                }}
                                        >
                                                <span class="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-elevated">
                                                        {#if art}
                                                                <img src={art} alt="" class="h-full w-full object-cover" loading="lazy" />
                                                        {/if}
                                                </span>
                                                <span class="min-w-0">
                                                        <span class="flex items-center gap-1.5">
                                                                {#if isCurrent && player.playing}
                                                                        <span class="flex h-3 items-end gap-[2px]" aria-hidden="true">
                                                                                <i class="w-[2.5px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac" style="height:5px"></i>
                                                                                <i class="w-[2.5px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac" style="height:8px; animation-delay:150ms"></i>
                                                                                <i class="w-[2.5px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac" style="height:4px; animation-delay:300ms"></i>
                                                                        </span>
                                                                {:else}
                                                                        <Play size={11} class="shrink-0 text-faint opacity-0 transition group-hover/q:opacity-100" fill="currentColor" />
                                                                {/if}
                                                                <span class="truncate text-sm {isCurrent ? 'font-medium text-ac' : 'font-normal text-ink'}">
                                                                        {track.title}
                                                                </span>
                                                        </span>
                                                        <span class="block truncate text-xs text-mute">{track.artist.name}</span>
                                                </span>
                                        </button>
                                        <span class="shrink-0 text-[11px] tabular-nums text-faint">{fmtTime(track.duration)}</span>
                                        <Popover align="right" width="w-48">
                                                {#snippet trigger(toggle)}
                                                        <button
                                                                class="shrink-0 rounded-full p-1.5 text-faint opacity-0 transition hover:bg-base hover:text-ink group-hover/q:opacity-100"
                                                                onclick={toggle}
                                                                aria-label="Queue item options"
                                                        >
                                                                <MoreHorizontal size={15} />
                                                        </button>
                                                {/snippet}
                                                {#snippet children(close)}
                                                        <div class="flex flex-col">
                                                                <button
                                                                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink transition hover:bg-hover"
                                                                        onclick={() => {
                                                                                if (i > 0) player.moveInQueue(i, i - 1);
                                                                                close();
                                                                        }}
                                                                        role="menuitem"
                                                                >
                                                                        <ArrowUp size={15} class="text-ac" />
                                                                        Move up
                                                                </button>
                                                                <button
                                                                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink transition hover:bg-hover"
                                                                        onclick={() => {
                                                                                if (i < player.queue.length - 1) player.moveInQueue(i, i + 1);
                                                                                close();
                                                                        }}
                                                                        role="menuitem"
                                                                >
                                                                        <ArrowDown size={15} class="text-ac" />
                                                                        Move down
                                                                </button>
                                                                <button
                                                                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-red-400 transition hover:bg-hover"
                                                                        onclick={() => {
                                                                                player.removeAt(i);
                                                                                close();
                                                                        }}
                                                                        role="menuitem"
                                                                >
                                                                        <Trash2 size={15} />
                                                                        Remove from queue
                                                                </button>
                                                        </div>
                                                {/snippet}
                                        </Popover>
                                </div>
                        {/each}
                </div>
                <div class="border-t border-line px-3 py-2.5">
                        <button
                                class="text-xs text-mute transition hover:text-ink"
                                onclick={() => player.clearQueue()}
                        >
                                Clear queue (keeps current track)
                        </button>
                </div>
        {/if}
</div>
