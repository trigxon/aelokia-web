<script lang="ts">
	import type { Track } from '$lib/types';
	import { library } from '$lib/state/library.svelte';
	import { toasts } from '$lib/state/toast.svelte';
	import { pickArt } from '$lib/utils';
	import { ListMusic, Plus } from 'lucide-svelte';
	import Modal from '$lib/components/ui/Modal.svelte';

	let {
		open = $bindable(false),
		tracks
	}: {
		open?: boolean;
		tracks: Track[];
	} = $props();

	let newName = $state('');

	function addTo(id: string) {
		const added = library.addToPlaylist(
			id,
			tracks.filter((t) => t?.id)
		);
		toasts.push(
			added > 0
				? `Added ${added} track${added > 1 ? 's' : ''} to playlist`
				: 'Already in this playlist',
			added > 0 ? 'success' : 'info'
		);
		open = false;
	}

	function create() {
		if (!newName.trim()) return;
		const pl = library.createPlaylist(newName);
		const added = library.addToPlaylist(pl.id, tracks);
		toasts.push(`Created "${pl.name}" — ${added} track${added > 1 ? 's' : ''} added`, 'success');
		newName = '';
		open = false;
	}
</script>

<Modal bind:open={open} title="Add to playlist">
	<div class="flex flex-col gap-1">
		<div class="mb-2 flex gap-2">
			<input
				bind:value={newName}
				onkeydown={(e) => e.key === 'Enter' && create()}
				placeholder="New playlist name"
				class="min-w-0 flex-1 rounded-lg border border-line bg-base px-3.5 py-2.5 text-sm text-ink
					placeholder:text-faint focus:border-ac focus:outline-none"
				aria-label="New playlist name"
			/>
			<button
				class="flex shrink-0 items-center gap-1.5 rounded-lg bg-ac px-3.5 py-2.5 text-sm font-medium text-ac-ink
					transition hover:bg-ac-strong disabled:opacity-40"
				disabled={!newName.trim()}
				onclick={create}
			>
				<Plus size={15} />
				Create
			</button>
		</div>
		{#if library.playlists.length === 0}
			<p class="px-1 py-6 text-center text-sm text-mute">No playlists yet — create your first one above.</p>
		{:else}
			{#each library.playlists as pl (pl.id)}
				<button
					class="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-hover"
					onclick={() => addTo(pl.id)}
				>
					<span class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-hover">
						{#if pl.tracks[0]}
							{@const art = pickArt(pl.tracks[0].artwork, 'sm')}
							{#if art}
								<img src={art} alt="" class="h-full w-full object-cover" />
							{:else}
								<ListMusic size={18} class="text-faint" />
							{/if}
						{:else}
							<ListMusic size={18} class="text-faint" />
						{/if}
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium text-ink">{pl.name}</span>
						<span class="block text-xs text-mute">{pl.tracks.length} tracks</span>
					</span>
					<Plus size={16} class="shrink-0 text-faint" />
				</button>
			{/each}
		{/if}
	</div>
</Modal>
