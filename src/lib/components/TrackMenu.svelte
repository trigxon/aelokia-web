<script lang="ts">
	import type { Track } from '$lib/types';
	import { player } from '$lib/state/player.svelte';
	import { library } from '$lib/state/library.svelte';
	import { toasts } from '$lib/state/toast.svelte';
	import { copyText } from '$lib/utils';
	import {
		ExternalLink,
		Heart,
		Link2,
		ListMusic,
		ListPlus,
		ListStart,
		Music2,
		Play,
		User
	} from 'lucide-svelte';
	import PlaylistPickerModal from './PlaylistPickerModal.svelte';

	let {
		track,
		context,
		onclose
	}: {
		track: Track;
		context?: Track[];
		onclose: () => void;
	} = $props();

	let pickerOpen = $state(false);
	const liked = $derived(library.isLiked(track.id));

	function act(fn: () => void) {
		fn();
		onclose();
	}
</script>

<div class="flex flex-col">
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() => act(() => void player.playNow(track, context))}
		role="menuitem"
	>
		<Play size={16} class="text-ac" fill="currentColor" />
		Play now
	</button>
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() => act(() => player.playNext(track))}
		role="menuitem"
	>
		<ListStart size={16} class="text-ac" />
		Play next
	</button>
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() => act(() => player.addToQueue(track))}
		role="menuitem"
	>
		<ListPlus size={16} class="text-ac" />
		Add to queue
	</button>
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() => act(() => library.toggleLike(track))}
		role="menuitem"
	>
		<Heart size={16} class="text-ac" fill={liked ? 'currentColor' : 'none'} />
		{liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
	</button>
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() => act(() => (pickerOpen = true))}
		role="menuitem"
	>
		<ListMusic size={16} class="text-ac" />
		Add to playlist…
	</button>
	{#if track.artist.handle}
		<a
			class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
			href="/artist/{track.artist.handle}"
			onclick={onclose}
			role="menuitem"
		>
			<User size={16} class="text-ac" />
			Go to artist
		</a>
	{/if}
	<a
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		href="/track/{track.id}"
		onclick={onclose}
		role="menuitem"
	>
		<Music2 size={16} class="text-ac" />
		Go to track
	</a>
	<button
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink transition hover:bg-hover"
		onclick={() =>
			act(async () => {
				const ok = await copyText(`${location.origin}/track/${track.id}`);
				toasts.push(ok ? 'AELOKIA link copied' : 'Could not copy link', ok ? 'success' : 'error');
			})}
		role="menuitem"
	>
		<Link2 size={16} class="text-ac" />
		Copy AELOKIA link
	</button>
	{#if track.permalink}
		<a
			class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-mute transition hover:bg-hover"
			href={track.permalink}
			target="_blank"
			rel="noopener noreferrer"
			onclick={onclose}
			role="menuitem"
		>
			<ExternalLink size={16} />
			Open on Audius
		</a>
	{/if}
</div>

<PlaylistPickerModal bind:open={pickerOpen} tracks={[track]} />
