<script lang="ts">
	import { player } from '$lib/state/player.svelte';
	import { fmtTime } from '$lib/utils';
	import Slider from '$lib/components/ui/Slider.svelte';

	let { wide = true }: { wide?: boolean } = $props();

	let dragging = $state(false);
	let dragValue = $state(0);

	const shown = $derived(dragging ? dragValue : player.position);
</script>

<div class="flex w-full items-center gap-2.5">
	<span class="w-10 shrink-0 text-right text-[11px] tabular-nums text-faint">{fmtTime(shown)}</span>
	<Slider
		value={shown}
		min={0}
		max={player.duration || 1}
		step={0.5}
		buffered={player.buffered}
		label="Seek"
		onInput={(v) => {
			dragging = true;
			dragValue = v;
		}}
		onChange={(v) => {
			dragging = false;
			player.seek(v);
		}}
	/>
	<span class="w-10 shrink-0 text-[11px] tabular-nums text-faint">{fmtTime(player.duration)}</span>
	{#if !wide}<span class="w-10"></span>{/if}
</div>
