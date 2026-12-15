<script lang="ts">
	import { player } from '$lib/state/player.svelte';
	import { Volume1, Volume2, VolumeX } from 'lucide-svelte';
	import Slider from '$lib/components/ui/Slider.svelte';

	let { width = 'w-24' }: { width?: string } = $props();

	const vol = $derived(player.muted ? 0 : player.volume);
	const Icon = $derived(vol === 0 ? VolumeX : vol < 0.5 ? Volume1 : Volume2);
</script>

<div class="flex items-center gap-1.5 {width}">
	<button
		class="rounded-full p-1.5 text-mute transition hover:text-ink"
		onclick={() => player.toggleMute()}
		aria-label={player.muted ? 'Unmute' : 'Mute'}
	>
		<Icon size={17} />
	</button>
	<Slider
		value={vol}
		min={0}
		max={1}
		step={0.01}
		label="Volume"
		onInput={(v) => player.setVolume(v)}
	/>
</div>
