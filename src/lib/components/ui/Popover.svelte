<script lang="ts">
        import { fade } from 'svelte/transition';
        import type { Snippet } from 'svelte';

        let {
                align = 'left',
                width = 'w-60',
                trigger,
                children
        }: {
                align?: 'left' | 'right';
                width?: string;
                trigger?: Snippet<[() => void]>;
                children?: Snippet<[() => void]>;
        } = $props();

        let open = $state(false);
        let panelEl: HTMLDivElement | null = $state(null);

        function toggle() {
                open = !open;
        }
        function close() {
                open = false;
        }

        $effect(() => {
                if (!open) return;
                const onDown = (e: MouseEvent) => {
                        if (panelEl && !panelEl.contains(e.target as Node)) close();
                };
                const onKey = (e: KeyboardEvent) => {
                        if (e.key === 'Escape') close();
                };
                window.addEventListener('mousedown', onDown);
                window.addEventListener('keydown', onKey);
                return () => {
                        window.removeEventListener('mousedown', onDown);
                        window.removeEventListener('keydown', onKey);
                };
        });
</script>

<div class="relative">
        {@render trigger?.(toggle)}
        {#if open}
                <div
                        bind:this={panelEl}
                        class="absolute top-[calc(100%+6px)] z-[70] {width} overflow-visible rounded-xl border border-line
                                bg-elevated p-1.5 shadow-[var(--shadow-pop)] {align === 'right' ? 'right-0' : 'left-0'}"
                        transition:fade={{ duration: 110 }}
                        role="menu"
                >
                        {@render children?.(close)}
                </div>
        {/if}
</div>
