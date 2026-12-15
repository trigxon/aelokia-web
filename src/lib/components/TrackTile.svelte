<script lang="ts">
	import type { Track } from '$lib/types';
	import { player } from '$lib/state/player.svelte';
	import { library } from '$lib/state/library.svelte';
	import { settings } from '$lib/state/settings.svelte';
	import { pickArt } from '$lib/utils';
	import { Heart, MoreHorizontal, Pause, Play } from 'lucide-svelte';
	import Popover from '$lib/components/ui/Popover.svelte';
	import TrackMenu from './TrackMenu.svelte';

	let {
		track,
		context,
		index = 0
	}: {
		track: Track;
		context: Track[];
		index?: number;
	} = $props();

	const isCurrent = $derived(player.current?.id === track.id);
	const playing = $derived(isCurrent && player.playing);
	const art = $derived(pickArt(track.artwork, settings.current.dataSaver ? 'sm' : 'md'));

	function play() {
		if (isCurrent) {
			void player.playPause();
			return;
		}
		const idx = Math.max(
			0,
			context.findIndex((t) => t.id === track.id)
		);
		void player.playContext(context, idx);
	}
</script>

<div class="group/tile relative">
	<button
		class="block w-full overflow-hidden rounded-xl bg-surface text-left"
		onclick={play}
		aria-label="{playing ? 'Pause' : 'Play'} {track.title}"
	>
		<span class="relative block aspect-square w-full">
			{#if art}
				<img src={art} alt="" class="absolute inset-0 h-full w-full object-cover" loading="lazy" draggable="false" />
			{:else}
				<span class="absolute inset-0 flex items-center justify-center text-faint">
					<Play size={36} />
				</span>
			{/if}
			<span
				class="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0
					transition group-hover/tile:opacity-100"
				aria-hidden="true"
			></span>
			<span
				class="absolute bottom-2.5 right-2.5 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full
					bg-ac text-ac-ink opacity-0 shadow-lg transition-all duration-200 group-hover/tile:translate-y-0
					group-hover/tile:opacity-100"
				aria-hidden="true"
			>
				{#if playing}
					<Pause size={17} fill="currentColor" />
				{:else}
					<Play size={17} class="ml-0.5" fill="currentColor" />
				{/if}
			</span>
		</span>
		<span class="block px-3 pb-3 pt-2.5">
			<span class="block truncate text-sm font-medium {isCurrent ? 'text-ac' : 'text-ink'}">{track.title}</span>
			<span class="mt-0.5 block truncate text-xs text-mute">{track.artist.name}</span>
		</span>
	</button>

	<!-- floating quick actions -->
	<div
		class="absolute left-2.5 top-2.5 flex gap-1 opacity-0 transition group-hover/tile:opacity-100"
	>
		<button
			class="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/70"
			onclick={(e) => {
				e.stopPropagation();
				library.toggleLike(track);
			}}
			aria-label={library.isLiked(track.id) ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
		>
			<Heart size={15} fill={library.isLiked(track.id) ? 'currentColor' : 'none'} />
		</button>
	</div>
	<div class="absolute right-2.5 top-2.5 opacity-0 transition group-hover/tile:opacity-100">
		<Popover align="right" width="w-56">
			{#snippet trigger(toggle)}
				<button
					class="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/70"
					onclick={(e) => {
						e.stopPropagation();
						toggle();
					}}
					aria-label="More options for {track.title}"
				>
					<MoreHorizontal size={15} />
				</button>
			{/snippet}
			{#snippet children(close)}
				<TrackMenu {track} {context} onclose={close} />
			{/snippet}
		</Popover>
	</div>
</div>
