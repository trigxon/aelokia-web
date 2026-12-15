<script lang="ts">
	import { ChevronLeft, ChevronRight } from 'lucide-svelte';

	let { children }: { children?: import('svelte').Snippet } = $props();

	let scroller: HTMLDivElement | null = $state(null);
	let canPrev = $state(false);
	let canNext = $state(false);

	function update() {
		if (!scroller) return;
		canPrev = scroller.scrollLeft > 24;
		canNext = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 24;
	}

	function scrollBy(dir: 1 | -1) {
		scroller?.scrollBy({ left: dir * scroller.clientWidth * 0.85, behavior: 'smooth' });
	}
</script>

<div class="group/row relative -mx-2">
	<div
		bind:this={scroller}
		class="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto scroll-smooth px-2 pb-1 sm:gap-4"
		onscroll={update}
	>
		{@render children?.()}
	</div>

	<button
		class="absolute -left-1 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full
			border border-line bg-elevated/95 text-ink shadow-[var(--shadow-pop)] backdrop-blur transition
			hover:bg-hover disabled:pointer-events-none disabled:opacity-0 md:flex {canPrev ? 'opacity-100' : 'opacity-0'}"
		onclick={() => scrollBy(-1)}
		disabled={!canPrev}
		aria-label="Scroll left"
	>
		<ChevronLeft size={18} />
	</button>
	<button
		class="absolute -right-1 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full
			border border-line bg-elevated/95 text-ink shadow-[var(--shadow-pop)] backdrop-blur transition
			hover:bg-hover disabled:pointer-events-none disabled:opacity-0 md:flex {canNext ? 'opacity-100' : 'opacity-0'}"
		onclick={() => scrollBy(1)}
		disabled={!canNext}
		aria-label="Scroll right"
	>
		<ChevronRight size={18} />
	</button>
</div>
