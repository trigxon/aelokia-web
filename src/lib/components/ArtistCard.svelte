<script lang="ts">
	import type { Artist } from '$lib/types';
	import { BadgeCheck } from 'lucide-svelte';

	let { artist }: { artist: Artist } = $props();
</script>

<a
	href="/artist/{artist.handle}"
	class="group flex flex-col items-center gap-3 rounded-xl p-3 text-center transition hover:bg-hover"
>
	<span class="relative block h-28 w-28 sm:h-32 sm:w-32">
		{#if artist.avatar}
			<img
				src={artist.avatar}
				alt=""
				class="h-full w-full rounded-full object-cover transition group-hover:scale-[1.03]"
				loading="lazy"
				draggable="false"
			/>
		{:else}
			<span class="flex h-full w-full items-center justify-center rounded-full bg-elevated font-display text-3xl text-faint">
				{artist.name.charAt(0)}
			</span>
		{/if}
	</span>
	<span class="flex items-center gap-1 text-sm font-medium text-ink">
		<span class="truncate">{artist.name}</span>
		{#if artist.verified}
			<BadgeCheck size={15} class="shrink-0 text-ac" />
		{/if}
	</span>
	<span class="text-xs text-mute">Artist</span>
</a>
