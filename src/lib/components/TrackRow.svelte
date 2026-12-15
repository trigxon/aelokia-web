<script lang="ts">
	import type { Track } from '$lib/types';
	import { player } from '$lib/state/player.svelte';
	import { library } from '$lib/state/library.svelte';
	import { settings } from '$lib/state/settings.svelte';
	import { fmtTime, pickArt } from '$lib/utils';
	import { Heart, MoreHorizontal, Play } from 'lucide-svelte';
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
	const liked = $derived(library.isLiked(track.id));
	const art = $derived(pickArt(track.artwork, settings.current.dataSaver ? 'sm' : 'md'));

	function play() {
		const idx = Math.max(
			0,
			context.findIndex((t) => t.id === track.id)
		);
		void player.playContext(context, idx);
	}
</script>

<div
	class="group grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 transition
		hover:bg-hover sm:gap-4 sm:px-3 {isCurrent ? 'bg-hover/70' : ''}"
	ondblclick={play}
	role="listitem"
>
	<button
		class="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-surface"
		onclick={play}
		aria-label="Play {track.title}"
	>
		{#if art}
			<img src={art} alt="" class="h-full w-full object-cover" loading="lazy" draggable="false" />
		{/if}
		<span
			class="absolute inset-0 hidden items-center justify-center bg-black/45 group-hover:flex"
			aria-hidden="true"
		>
			<Play size={18} class="ml-0.5 text-white" fill="currentColor" />
		</span>
	</button>

	<div class="min-w-0">
		<div class="flex items-center gap-1.5">
			<a
				href="/track/{track.id}"
				class="truncate text-sm font-medium {isCurrent ? 'text-ac' : 'text-ink'} hover:underline"
			>
				{track.title}
			</a>
			{#if isCurrent && player.playing}
				<span class="flex h-3.5 items-end gap-[2px]" aria-hidden="true">
					<i
						class="w-[3px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac"
						style="height: 6px; animation-delay: 0ms"
					></i>
					<i
						class="w-[3px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac"
						style="height: 9px; animation-delay: 150ms"
					></i>
					<i
						class="w-[3px] animate-[aek-bar_0.9s_ease-in-out_infinite] rounded-full bg-ac"
						style="height: 5px; animation-delay: 300ms"
					></i>
				</span>
			{/if}
		</div>
		<div class="flex items-center gap-1 truncate text-xs text-mute">
			{#if track.artist.handle}
				<a href="/artist/{track.artist.handle}" class="truncate hover:text-ink hover:underline">
					{track.artist.name}
				</a>
			{:else}
				<span class="truncate">{track.artist.name}</span>
			{/if}
			{#if track.genre}
				<span class="hidden text-faint sm:inline">· {track.genre}</span>
			{/if}
		</div>
	</div>

	<div class="flex items-center gap-0.5 sm:gap-1">
		<button
			class="rounded-full p-2 transition {liked
				? 'text-ac'
				: 'text-faint opacity-0 group-hover:opacity-100 hover:text-ink'}"
			onclick={() => library.toggleLike(track)}
			aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
		>
			<Heart size={16} fill={liked ? 'currentColor' : 'none'} />
		</button>
		<span class="hidden w-10 text-right text-xs tabular-nums text-faint sm:block">
			{fmtTime(track.duration)}
		</span>
		<Popover align="right" width="w-56">
			{#snippet trigger(toggle)}
				<button
					class="rounded-full p-2 text-faint opacity-0 transition hover:bg-base hover:text-ink focus-visible:opacity-100
						group-hover:opacity-100"
					onclick={toggle}
					aria-label="More options for {track.title}"
				>
					<MoreHorizontal size={17} />
				</button>
			{/snippet}
			{#snippet children(close)}
				<TrackMenu {track} {context} onclose={close} />
			{/snippet}
		</Popover>
	</div>
</div>
