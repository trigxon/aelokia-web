<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { GENRES, genreHue, trending, undergroundTrending } from '$lib/api/audius';
	import { player } from '$lib/state/player.svelte';
	import type { Track } from '$lib/types';
	import TrackRow from '$lib/components/TrackRow.svelte';
	import SectionHeader from '$lib/components/ui/SectionHeader.svelte';
	import { Play, RefreshCcw, Shuffle } from 'lucide-svelte';

	const TIME_OPTIONS = [
		{ key: 'week', label: 'This week' },
		{ key: 'month', label: 'This month' },
		{ key: 'year', label: 'This year' },
		{ key: 'allTime', label: 'All time' }
	] as const;

	let timeKey = $state<(typeof TIME_OPTIONS)[number]['key']>('week');
	let tracks = $state<Track[]>([]);
	let underground = $state<Track[]>([]);
	let loading = $state(true);
	let failed = $state(false);

	const genre = $derived(decodeURIComponent(page.params.genre ?? ''));
	const hue = $derived(genreHue(genre));
	const all = $derived([...tracks, ...underground.filter((u) => !tracks.some((t) => t.id === u.id))]);

	async function load() {
		loading = true;
		failed = false;
		try {
			const [t, u] = await Promise.all([
				trending({ genre, time: timeKey, limit: 50 }),
				undergroundTrending({ genre, limit: 20 })
			]);
			tracks = t;
			underground = u;
		} catch {
			failed = true;
		}
		loading = false;
	}

	$effect(() => {
		genre;
		void load();
	});
</script>

<svelte:head>
	<title>{genre} — AELOKIA</title>
</svelte:head>

<div class="mx-auto flex max-w-[1440px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
	<header
		class="relative overflow-hidden rounded-3xl border border-line p-6 sm:p-8"
		style="background: linear-gradient(135deg, hsl({hue} 62% 24%) 0%, hsl({hue} 72% 10%) 75%)"
	>
		<h1 class="font-display text-3xl font-bold text-white sm:text-4xl">{genre}</h1>
		<p class="mt-1.5 text-sm text-white/70">
			{tracks.length ? `${tracks.length}+ trending tracks` : 'Browse the genre'}
		</p>
		{#if all.length}
			<div class="mt-5 flex gap-2">
				<button
					class="flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/85"
					onclick={() => void player.playContext(all, 0)}
				>
					<Play size={15} fill="currentColor" />
					Play
				</button>
				<button
					class="flex items-center gap-2 rounded-full border border-white/30 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
					onclick={() => void player.playContext(all, 0, true)}
				>
					<Shuffle size={15} />
					Shuffle
				</button>
			</div>
		{/if}
	</header>

	<div class="flex flex-wrap gap-2">
		{#each TIME_OPTIONS as option (option.key)}
			<button
				class="rounded-full px-4 py-1.5 text-sm font-medium transition
					{timeKey === option.key ? 'bg-ac text-ac-ink' : 'bg-surface text-mute hover:bg-hover hover:text-ink'}"
				onclick={() => {
					if (timeKey !== option.key) {
						timeKey = option.key;
						void load();
					}
				}}
			>
				{option.label}
			</button>
		{/each}
	</div>

	{#if loading}
		<div class="flex flex-col gap-2">
			{#each Array(8) as _, i (i)}
				<div class="h-[62px] animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 50}ms"></div>
			{/each}
		</div>
	{:else if failed}
		<div class="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-line px-6 py-16 text-center">
			<p class="font-display font-semibold text-ink">Couldn't load this genre</p>
			<button
				class="flex items-center gap-2 rounded-full bg-ac px-5 py-2.5 text-sm font-medium text-ac-ink"
				onclick={load}
			>
				<RefreshCcw size={15} />
				Retry
			</button>
		</div>
	{:else if !tracks.length}
		<p class="rounded-2xl border border-dashed border-line px-6 py-16 text-center text-sm text-mute">
			No trending tracks found for this genre right now.
		</p>
	{:else}
		<section>
			<SectionHeader title="Trending" />
			<div class="flex flex-col gap-0.5">
				{#each tracks as track, i (track.id)}
					<TrackRow {track} context={tracks} index={i} />
				{/each}
			</div>
		</section>

		{#if underground.length}
			<section>
				<SectionHeader title="Underground picks" />
				<div class="flex flex-col gap-0.5">
					{#each underground as track, i (track.id)}
						<TrackRow {track} context={underground} index={i} />
					{/each}
				</div>
			</section>
		{/if}
	{/if}
</div>
