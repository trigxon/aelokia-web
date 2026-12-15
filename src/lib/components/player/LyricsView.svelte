<script lang="ts">
	import { player } from '$lib/state/player.svelte';
	import { settings } from '$lib/state/settings.svelte';
	import { pickArt } from '$lib/utils';
	import type { Lyrics } from '$lib/types';

	let scrollEl: HTMLElement | null = $state(null);
	let manualScrollAt = 0;
	let follow = $derived(settings.current.lyricsAutoScroll);

	const lines = $derived(player.lyrics?.lines ?? []);
	const activeIndex = $derived.by(() => {
		if (!player.lyrics?.synced) return -1;
		const pos = player.position;
		let lo = 0;
		let hi = lines.length - 1;
		let ans = -1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (lines[mid].time <= pos) {
				ans = mid;
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}
		return ans;
	});

	$effect(() => {
		activeIndex;
		if (!follow || !scrollEl) return;
		// Skip auto-scroll while the user is reading manually.
		if (Date.now() - manualScrollAt < 5000) return;
		const el = scrollEl.querySelector<HTMLElement>(`[data-lrc="${activeIndex}"]`);
		if (el) {
			const top = el.offsetTop - scrollEl.clientHeight / 2 + el.clientHeight / 2;
			scrollEl.scrollTo({ top, behavior: 'smooth' });
		}
	});

	function onUserScroll() {
		manualScrollAt = Date.now();
	}
</script>

<div class="flex h-full min-h-0 flex-col">
	{#if player.lyricsStatus === 'loading'}
		<div class="flex h-full flex-col items-center justify-center gap-2.5 px-8">
			{#each Array(6) as _, i (i)}
				<div
					class="h-4 animate-pulse rounded-full bg-hover"
					style="width: {55 + Math.sin(i * 1.7) * 25}%; animation-delay: {i * 120}ms"
				></div>
			{/each}
		</div>
	{:else if player.lyricsStatus === 'none' || !lines.length}
		<div class="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
			<p class="font-display text-lg font-semibold text-ink">No lyrics found</p>
			<p class="max-w-xs text-sm text-mute">
				LRCLIB doesn't have a match for this track yet. Lyrics are fetched live for every song you
				play — try a well-known title to see synced lyrics in action.
			</p>
		</div>
	{:else if player.lyrics?.synced}
		<div
			bind:this={scrollEl}
			class="aek-lyrics-scroll h-full overflow-y-auto px-6 py-[30vh] text-center sm:px-10"
			onscroll={onUserScroll}
		>
			{#each lines as line, i (i + line.time)}
				<button
					data-lrc="{i}"
					class="block w-full px-2 py-2.5 leading-snug transition-all duration-300 {i === activeIndex
						? 'font-display text-xl font-bold text-ink sm:text-2xl'
						: i < activeIndex
							? 'text-base text-faint sm:text-lg'
							: 'text-base text-mute hover:text-ink sm:text-lg'}"
					onclick={() => player.seek(line.time)}
					aria-label="Seek to {line.text}"
				>
					{#if line.text}{line.text}{:else}&nbsp;{/if}
				</button>
			{/each}
		</div>
	{:else}
		<div class="h-full overflow-y-auto px-6 py-8 sm:px-10">
			<p class="whitespace-pre-line text-center text-base leading-relaxed text-mute">
				{player.lyrics?.plain}
			</p>
		</div>
	{/if}
</div>
