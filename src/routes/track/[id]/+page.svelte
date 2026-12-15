<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { getTrack, trending } from '$lib/api/audius';
	import { library } from '$lib/state/library.svelte';
	import { player } from '$lib/state/player.svelte';
	import { fmtCount, fmtDate, pickArt } from '$lib/utils';
	import type { Track } from '$lib/types';
	import TrackTile from '$lib/components/TrackTile.svelte';
	import ScrollRow from '$lib/components/ScrollRow.svelte';
	import SectionHeader from '$lib/components/ui/SectionHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import {
		ExternalLink,
		Heart,
		ListMusic,
		Play,
		Repeat2,
		Shuffle
	} from 'lucide-svelte';
	import PlaylistPickerModal from '$lib/components/PlaylistPickerModal.svelte';

	let track = $state<Track | null>(null);
	let related = $state<Track[]>([]);
	let loading = $state(true);
	let pickerOpen = $state(false);

	const id = $derived(page.params.id ?? '');
	const liked = $derived(track ? library.isLiked(track.id) : false);
	const art = $derived(track ? pickArt(track.artwork, 'lg') : null);

	$effect(() => {
		id;
		void load();
	});

	function playCurrent() {
		if (track) void player.playNow(track);
	}

	function queueCurrent() {
		if (track) player.playNext(track);
	}

	function likeCurrent() {
		if (track) library.toggleLike(track);
	}

	async function load() {
		loading = true;
		track = await getTrack(id);
		loading = false;
		if (track?.genre) {
			try {
				const rows = await trending({ genre: track.genre, limit: 14 });
				related = rows.filter((t) => t.id !== track!.id);
			} catch {
				related = [];
			}
		} else {
			related = [];
		}
	}
</script>

<svelte:head>
	<title>{track ? `${track.title} — ${track.artist.name} — AELOKIA` : 'Track — AELOKIA'}</title>
</svelte:head>

<div class="mx-auto flex max-w-[1200px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
	{#if loading}
		<div class="flex flex-col gap-8 pt-4 sm:flex-row">
			<div class="aspect-square w-full max-w-[300px] animate-pulse rounded-3xl bg-hover"></div>
			<div class="flex-1 space-y-4 pt-4">
				<div class="h-9 w-2/3 animate-pulse rounded-lg bg-hover"></div>
				<div class="h-4 w-1/3 animate-pulse rounded-full bg-hover"></div>
				<div class="h-11 w-64 animate-pulse rounded-full bg-hover"></div>
			</div>
		</div>
	{:else if !track}
		<EmptyState title="Track not found" text="This track may have been removed from the network." />
	{:else if track}
		<div class="flex flex-col gap-8 pt-4 md:flex-row">
			<!-- hero -->
			<div class="w-full max-w-[340px] shrink-0 self-center md:self-start">
				<div class="aspect-square overflow-hidden rounded-3xl border border-line bg-elevated shadow-2xl">
					{#if art}
						<img src={art} alt="" class="h-full w-full object-cover" />
					{/if}
				</div>
			</div>

			<div class="flex min-w-0 flex-1 flex-col justify-center gap-4">
				<div>
					<div class="mb-1.5 flex flex-wrap items-center gap-1.5">
						{#if track.genre}
							<a href="/genre/{encodeURIComponent(track.genre)}" class="rounded-full bg-ac-soft px-2.5 py-1 text-xs font-medium text-ac">
								{track.genre}
							</a>
						{/if}
						{#if track.mood}
							<span class="rounded-full bg-hover px-2.5 py-1 text-xs text-mute">{track.mood}</span>
						{/if}
					</div>
					<h1 class="font-display text-2xl font-bold leading-tight text-ink sm:text-4xl">{track.title}</h1>
					<p class="mt-2 text-sm text-mute">
						{#if track.artist.handle}
							<a href="/artist/{track.artist.handle}" class="font-medium text-ink hover:underline">
								{track.artist.name}
							</a>
						{:else}
							<span class="font-medium text-ink">{track.artist.name}</span>
						{/if}
						{#if track.albumName} · <span class="text-mute">{track.albumName}</span>{/if}
						{#if track.releaseDate} · {fmtDate(track.releaseDate)}{/if}
					</p>
					{#if track.originalTitle}
						<p class="mt-1 text-xs text-faint">
							<Repeat2 size={12} class="mr-1 inline" />
							Remix of "{track.originalTitle}"{track.originalArtist ? ` by ${track.originalArtist}` : ''}
						</p>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<button
						class="flex items-center gap-2 rounded-full bg-ac px-6 py-2.5 text-sm font-semibold text-ac-ink transition hover:bg-ac-strong"
						onclick={playCurrent}
					>
						<Play size={16} fill="currentColor" />
						Play
					</button>
					<button
						class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-hover"
						onclick={queueCurrent}
					>
						Play next
					</button>
					<button
						class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-hover"
						onclick={() => (pickerOpen = true)}
					>
						<ListMusic size={15} />
						Add to playlist
					</button>
					<button
						class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium transition hover:bg-hover
							{liked ? 'border-ac/60 text-ac' : 'text-ink'}"
						onclick={likeCurrent}
						aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
					>
						<Heart size={15} fill={liked ? 'currentColor' : 'none'} />
						{liked ? 'Liked' : 'Like'}
					</button>
					{#if track.permalink}
						<a
							href={track.permalink}
							target="_blank"
							rel="noopener noreferrer"
							class="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-medium text-mute transition hover:text-ink"
						>
							<ExternalLink size={15} />
							Audius
						</a>
					{/if}
				</div>

				<dl class="flex flex-wrap gap-x-8 gap-y-2 text-sm">
					<div class="flex flex-col">
						<dt class="text-xs text-faint">Plays</dt>
						<dd class="font-medium tabular-nums text-ink">{fmtCount(track.playCount)}</dd>
					</div>
					<div class="flex flex-col">
						<dt class="text-xs text-faint">Favorites</dt>
						<dd class="font-medium tabular-nums text-ink">{fmtCount(track.favCount)}</dd>
					</div>
					<div class="flex flex-col">
						<dt class="text-xs text-faint">Reposts</dt>
						<dd class="font-medium tabular-nums text-ink">{fmtCount(track.repostCount)}</dd>
					</div>
					{#if track.bpm}
						<div class="flex flex-col">
							<dt class="text-xs text-faint">BPM</dt>
							<dd class="font-medium tabular-nums text-ink">{Math.round(track.bpm)}</dd>
						</div>
					{/if}
				</dl>
			</div>
		</div>

		{#if related.length}
			<section>
				<SectionHeader title="More {track.genre ?? 'like this'}">
					{#snippet action()}
						<button
							class="flex items-center gap-1.5 rounded-full bg-ac px-3.5 py-1.5 text-xs font-medium text-ac-ink transition hover:bg-ac-strong"
							onclick={() => void player.playContext(related, 0, true)}
						>
							<Shuffle size={13} />
							Shuffle
						</button>
					{/snippet}
				</SectionHeader>
				<ScrollRow>
					{#each related as t, i (t.id)}
						<div class="w-[148px] shrink-0 snap-start sm:w-[168px]">
							<TrackTile track={t} context={related} index={i} />
						</div>
					{/each}
				</ScrollRow>
			</section>
		{/if}

		<PlaylistPickerModal bind:open={pickerOpen} tracks={[track]} />
	{/if}
</div>
