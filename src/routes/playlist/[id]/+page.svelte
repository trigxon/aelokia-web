<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { getPlaylist } from '$lib/api/audius';
	import { player } from '$lib/state/player.svelte';
	import { fmtCount, fmtTime, pickArt } from '$lib/utils';
	import type { Playlist } from '$lib/types';
	import TrackRow from '$lib/components/TrackRow.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { Disc3, Play, Shuffle } from 'lucide-svelte';

	let playlist = $state<Playlist | null>(null);
	let loading = $state(true);

	const id = $derived(page.params.id ?? '');
	const tracks = $derived(playlist?.tracks ?? []);
	const totalTime = $derived(tracks.reduce((sum, t) => sum + t.duration, 0));
	const art = $derived(playlist ? pickArt(playlist.artwork, 'lg') : null);

	$effect(() => {
		id;
		void load();
	});

	async function load() {
		loading = true;
		playlist = await getPlaylist(id);
		loading = false;
	}
</script>

<svelte:head>
	<title>{playlist ? `${playlist.name} — AELOKIA` : 'Playlist — AELOKIA'}</title>
</svelte:head>

<div class="mx-auto flex max-w-[1200px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
	{#if loading}
		<div class="flex flex-col gap-8 pt-4 sm:flex-row">
			<div class="aspect-square w-full max-w-[260px] animate-pulse rounded-3xl bg-hover"></div>
			<div class="flex-1 space-y-4 pt-4">
				<div class="h-9 w-2/3 animate-pulse rounded-lg bg-hover"></div>
				<div class="h-4 w-1/3 animate-pulse rounded-full bg-hover"></div>
				<div class="h-11 w-60 animate-pulse rounded-full bg-hover"></div>
			</div>
		</div>
		{#each Array(8) as _, i (i)}
			<div class="h-[62px] animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 50}ms"></div>
		{/each}
	{:else if !playlist}
		<EmptyState title="Playlist not found" text="This playlist may have been removed or is private." />
	{:else}
		<!-- header -->
		<header class="flex flex-col gap-6 pt-4 sm:flex-row sm:items-end">
			<div class="aspect-square w-full max-w-[240px] shrink-0 self-center overflow-hidden rounded-3xl border border-line bg-elevated shadow-2xl sm:self-start">
				{#if art}
					<img src={art} alt="" class="h-full w-full object-cover" />
				{:else}
					<div class="flex h-full items-center justify-center text-faint"><Disc3 size={64} /></div>
				{/if}
			</div>
			<div class="flex min-w-0 flex-1 flex-col gap-3">
				<div>
					<p class="text-xs font-semibold uppercase tracking-wider text-faint">
						{playlist.isAlbum ? 'Album' : 'Playlist'}
					</p>
					<h1 class="mt-1 font-display text-2xl font-bold leading-tight text-ink sm:text-4xl">{playlist.name}</h1>
					<p class="mt-2 text-sm text-mute">
						by
						{#if playlist.ownerHandle}
							<a href="/artist/{playlist.ownerHandle}" class="font-medium text-ink hover:underline">{playlist.ownerName}</a>
						{:else}
							<span class="font-medium text-ink">{playlist.ownerName}</span>
						{/if}
						· {playlist.trackCount} tracks
						{#if totalTime} · {fmtTime(totalTime)}{/if}
						{#if playlist.playCount} · {fmtCount(playlist.playCount)} plays{/if}
					</p>
					{#if playlist.description}
						<p class="mt-2 line-clamp-2 max-w-2xl text-sm text-mute">{playlist.description}</p>
					{/if}
				</div>
				<div class="flex flex-wrap gap-2">
					<button
						class="flex items-center gap-2 rounded-full bg-ac px-6 py-2.5 text-sm font-semibold text-ac-ink transition hover:bg-ac-strong disabled:opacity-40"
						disabled={!tracks.length}
						onclick={() => void player.playContext(tracks, 0)}
					>
						<Play size={16} fill="currentColor" />
						Play
					</button>
					<button
						class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-hover disabled:opacity-40"
						disabled={!tracks.length}
						onclick={() => void player.playContext(tracks, 0, true)}
					>
						<Shuffle size={15} />
						Shuffle
					</button>
				</div>
			</div>
		</header>

		<section>
			{#if tracks.length}
				<div class="flex flex-col gap-0.5">
					{#each tracks as track, i (track.id + '-' + i)}
						<TrackRow {track} context={tracks} index={i} />
					{/each}
				</div>
			{:else}
				<EmptyState title="This playlist is empty" text="The creator hasn't added any tracks yet." />
			{/if}
		</section>
	{/if}
</div>
