<script lang="ts">
	import { page } from '$app/state';
	import { getUserByHandle, getUserTracks } from '$lib/api/audius';
	import { library } from '$lib/state/library.svelte';
	import { player } from '$lib/state/player.svelte';
	import { fmtCount } from '$lib/utils';
	import type { Artist, Track } from '$lib/types';
	import TrackRow from '$lib/components/TrackRow.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import {
		BadgeCheck,
		Globe,
		Instagram,
		Play,
		Shuffle,
		Twitter,
		Music4,
		UserCheck
	} from 'lucide-svelte';

	let artist = $state<Artist | null>(null);
	let tracks = $state<Track[]>([]);
	let loading = $state(true);
	let failed = $state(false);

	// The route param holds the artist handle, e.g. /artist/rixx
	const handle = $derived(decodeURIComponent(page.params.id ?? ''));
	const following = $derived(artist ? library.isFollowing(artist.id) : false);

	function toggleFollow() {
		if (!artist) return;
		library.toggleFollow({
			id: artist.id,
			handle: artist.handle,
			name: artist.name,
			verified: artist.verified,
			avatar: artist.avatar
		});
	}

	function socialUrl(kind: 'twitter' | 'instagram', name: string): string {
		return kind === 'twitter' ? `https://x.com/${name}` : `https://instagram.com/${name}`;
	}

	async function load() {
		loading = true;
		failed = false;
		try {
			const a = await getUserByHandle(handle);
			if (!a) {
				failed = true;
				loading = false;
				return;
			}
			artist = a;
			tracks = await getUserTracks(a.id, 50);
		} catch {
			failed = true;
		}
		loading = false;
	}

	$effect(() => {
		handle;
		void load();
	});
</script>

<svelte:head>
	<title>{artist ? `${artist.name} — AELOKIA` : 'Artist — AELOKIA'}</title>
</svelte:head>

<div class="mx-auto flex max-w-[1200px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
	{#if loading}
		<div class="space-y-6">
			<div class="flex items-end gap-6 pt-8">
				<div class="h-32 w-32 animate-pulse rounded-full bg-hover sm:h-44 sm:w-44"></div>
				<div class="flex-1 space-y-3 pb-2">
					<div class="h-9 w-1/3 animate-pulse rounded-lg bg-hover"></div>
					<div class="h-4 w-1/4 animate-pulse rounded-full bg-hover"></div>
				</div>
			</div>
			{#each Array(6) as _, i (i)}
				<div class="h-[62px] animate-pulse rounded-xl bg-hover" style="animation-delay: {i * 50}ms"></div>
			{/each}
		</div>
	{:else if failed || !artist}
		<EmptyState
			title="Artist not found"
			text="This profile doesn't exist on the network, or the handle changed."
		/>
	{:else}
		<!-- hero -->
		<header class="relative overflow-hidden rounded-3xl border border-line">
			{#if artist.cover}
				<img
					src={artist.cover}
					alt=""
					class="absolute inset-0 h-full w-full object-cover"
					style="opacity: 0.45"
				/>
			{/if}
			<div class="absolute inset-0 bg-gradient-to-t from-base via-base/70 to-transparent"></div>
			<div
				class="relative flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:items-end sm:p-8 sm:text-left"
			>
				{#if artist.avatar}
					<img
						src={artist.avatar}
						alt=""
						class="h-28 w-28 rounded-full border-2 border-white/10 object-cover shadow-2xl sm:h-40 sm:w-40"
					/>
				{/if}
				<div class="min-w-0 flex-1">
					<div class="flex items-center justify-center gap-2 sm:justify-start">
						<h1 class="truncate font-display text-2xl font-bold text-ink sm:text-4xl">{artist.name}</h1>
						{#if artist.verified}
							<BadgeCheck size={22} class="shrink-0 text-ac" />
						{/if}
					</div>
					<p class="mt-1.5 text-sm text-mute">
						@{artist.handle} · {fmtCount(artist.followers)} followers · {fmtCount(artist.trackCount)}
						tracks
					</p>
					<div class="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
						<button
							class="flex items-center gap-2 rounded-full bg-ac px-5 py-2.5 text-sm font-semibold text-ac-ink transition hover:bg-ac-strong disabled:opacity-40"
							disabled={!tracks.length}
							onclick={() => void player.playContext(tracks, 0)}
						>
							<Play size={15} fill="currentColor" />
							Play
						</button>
						<button
							class="flex items-center gap-2 rounded-full border border-line bg-base/60 px-5 py-2.5 text-sm font-medium text-ink backdrop-blur transition hover:bg-hover disabled:opacity-40"
							disabled={!tracks.length}
							onclick={() => void player.playContext(tracks, 0, true)}
						>
							<Shuffle size={15} />
							Shuffle
						</button>
						<button
							class="flex items-center gap-2 rounded-full border border-line bg-base/60 px-5 py-2.5 text-sm font-medium text-ink backdrop-blur transition hover:bg-hover"
							onclick={toggleFollow}
							aria-pressed={following}
						>
							<UserCheck size={15} />
							{following ? 'Following' : 'Follow'}
						</button>
						{#if artist.website}
							<a
								href="https://{artist.website.replace(/^https?:\/\//, '')}"
								target="_blank"
								rel="noopener noreferrer"
								class="rounded-full border border-line bg-base/60 p-2.5 text-mute backdrop-blur transition hover:text-ink"
								aria-label="Website"
							>
								<Globe size={15} />
							</a>
						{/if}
						{#if artist.twitter}
							<a
								href={socialUrl('twitter', artist.twitter)}
								target="_blank"
								rel="noopener noreferrer"
								class="rounded-full border border-line bg-base/60 p-2.5 text-mute backdrop-blur transition hover:text-ink"
								aria-label="X / Twitter"
							>
								<Twitter size={15} />
							</a>
						{/if}
						{#if artist.instagram}
							<a
								href={socialUrl('instagram', artist.instagram)}
								target="_blank"
								rel="noopener noreferrer"
								class="rounded-full border border-line bg-base/60 p-2.5 text-mute backdrop-blur transition hover:text-ink"
								aria-label="Instagram"
							>
								<Instagram size={15} />
							</a>
						{/if}
					</div>
				</div>
			</div>
		</header>

		<!-- tracks -->
		<section>
			<h2 class="mb-3 font-display text-xl font-bold text-ink">Top tracks</h2>
			{#if tracks.length}
				<div class="flex flex-col gap-0.5">
					{#each tracks as track, i (track.id)}
						<TrackRow {track} context={tracks} index={i} />
					{/each}
				</div>
			{:else}
				<EmptyState title="No public tracks yet" text="This artist hasn't published any tracks." />
			{/if}
		</section>

		<!-- about -->
		{#if artist.bio || artist.location}
			<section class="rounded-2xl border border-line bg-surface p-5">
				<h2 class="mb-2 flex items-center gap-2 font-display text-base font-semibold text-ink">
					<Music4 size={16} class="text-ac" />
					About
				</h2>
				{#if artist.bio}
					<p class="whitespace-pre-line text-sm leading-relaxed text-mute">{artist.bio}</p>
				{/if}
				{#if artist.location}
					<p class="mt-3 text-xs text-faint">📍 {artist.location}</p>
				{/if}
			</section>
		{/if}
	{/if}
</div>
