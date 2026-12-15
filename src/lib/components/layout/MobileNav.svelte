<script lang="ts">
	import { page } from '$app/state';
	import { House, Compass, Search, LibraryBig } from 'lucide-svelte';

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
	class="fixed inset-x-0 bottom-0 z-40 grid h-[calc(64px+env(safe-area-inset-bottom))] grid-cols-4 border-t
		border-line bg-surface/95 backdrop-blur-xl md:hidden"
	aria-label="Primary"
>
	{#each nav as item (item.href)}
		<a
			href={item.href}
			class="flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition
				{active(item.href) ? 'text-ac' : 'text-mute'}"
			aria-current={active(item.href) ? 'page' : undefined}
		>
			<item.icon size={21} />
			{item.label}
		</a>
	{/each}
</nav>
