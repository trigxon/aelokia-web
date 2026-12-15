<script lang="ts">
	import { page } from '$app/state';
	import { library } from '$lib/state/library.svelte';
	import Logo from '$lib/components/Logo.svelte';
	import {
		Plus,
		SlidersHorizontal,
		House,
		Compass,
		Search,
		LibraryBig,
		Settings,
		Info
	} from 'lucide-svelte';

	let { class: cls = '' }: { class?: string } = $props();

	const nav = [
		{ href: '/', label: 'Home', icon: House },
		{ href: '/explore', label: 'Explore', icon: Compass },
		{ href: '/search', label: 'Search', icon: Search },
		{ href: '/library', label: 'Library', icon: LibraryBig }
	];

	const path = $derived(page.url.pathname);
	const active = (href: string) =>
		href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
</script>

<nav
	class="{cls} fixed left-0 top-0 z-30 hidden h-dvh w-[248px] shrink-0 flex-col gap-1 border-r border-line
		bg-surface px-3 pb-3 md:flex"
	aria-label="Main navigation"
>
	<a href="/" class="flex items-center px-2 pb-4 pt-5">
		<Logo size={30} />
	</a>

	{#each nav as item (item.href)}
		<a
			href={item.href}
			class="flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-sm font-medium transition
				{active(item.href) ? 'bg-ac-soft text-ac' : 'text-mute hover:bg-hover hover:text-ink'}"
			aria-current={active(item.href) ? 'page' : undefined}
		>
			<item.icon size={19} />
			{item.label}
		</a>
	{/each}

	<div class="mt-4 mb-1 flex items-center justify-between px-3">
		<span class="text-[11px] font-semibold uppercase tracking-wider text-faint">Playlists</span>
		<a
			href="/library"
			class="rounded-full p-1.5 text-faint transition hover:bg-hover hover:text-ink"
			aria-label="Create a playlist"
			title="Create a playlist"
		>
			<Plus size={15} />
		</a>
	</div>

	<div class="aek-side-scroll min-h-0 flex-1 overflow-y-auto">
		{#if library.playlists.length === 0}
			<p class="px-3 py-2 text-xs leading-relaxed text-faint">
				Your playlists live here — create one from any track's menu.
			</p>
		{:else}
			{#each library.playlists.slice(0, 14) as pl (pl.id)}
				<a
					href="/library/playlist/{pl.id}"
					class="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition
						{path === '/library/playlist/' + pl.id ? 'bg-ac-soft text-ac' : 'text-mute hover:bg-hover hover:text-ink'}"
				>
					<span class="truncate">{pl.name}</span>
					<span class="ml-auto shrink-0 text-[11px] text-faint">{pl.tracks.length}</span>
				</a>
			{/each}
		{/if}
	</div>

	<div class="mt-2 flex flex-col gap-1 border-t border-line pt-2">
		<a
			href="/equalizer"
			class="flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-sm font-medium transition
				{active('/equalizer') ? 'bg-ac-soft text-ac' : 'text-mute hover:bg-hover hover:text-ink'}"
		>
			<SlidersHorizontal size={19} />
			Equalizer
		</a>
		<a
			href="/settings"
			class="flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-sm font-medium transition
				{active('/settings') ? 'bg-ac-soft text-ac' : 'text-mute hover:bg-hover hover:text-ink'}"
		>
			<Settings size={19} />
			Settings
		</a>
		<a
			href="/about"
			class="flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-sm font-medium transition
				{active('/about') ? 'bg-ac-soft text-ac' : 'text-mute hover:bg-hover hover:text-ink'}"
		>
			<Info size={19} />
			About
		</a>
	</div>
</nav>
