<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { player } from '$lib/state/player.svelte';
	import { library } from '$lib/state/library.svelte';
	import { ui } from '$lib/state/ui.svelte';
	import Sidebar from '$lib/components/layout/Sidebar.svelte';
	import MobileNav from '$lib/components/layout/MobileNav.svelte';
	import PlayerDock from '$lib/components/player/PlayerDock.svelte';
	import QueuePanel from '$lib/components/player/QueuePanel.svelte';
	import NowPlaying from '$lib/components/player/NowPlaying.svelte';
	import Toasts from '$lib/components/ui/Toasts.svelte';

	let { children } = $props();

	onMount(() => {
		player.boot();
		void library.init();

		const onKey = (e: KeyboardEvent) => {
			const target = e.target as HTMLElement;
			if (
				e.metaKey ||
				e.ctrlKey ||
				e.altKey ||
				target.closest('input, textarea, select, [contenteditable="true"]')
			) {
				return;
			}
			switch (e.key) {
				case ' ':
					e.preventDefault();
					void player.playPause();
					break;
				case 'ArrowRight':
					e.preventDefault();
					player.seek(player.position + 5);
					break;
				case 'ArrowLeft':
					e.preventDefault();
					player.seek(Math.max(0, player.position - 5));
					break;
				case 'ArrowUp':
					e.preventDefault();
					player.setVolume(Math.min(1, player.volume + 0.05));
					break;
				case 'ArrowDown':
					e.preventDefault();
					player.setVolume(Math.max(0, player.volume - 0.05));
					break;
				case 'n':
					player.next(true);
					break;
				case 'p':
					player.prev();
					break;
				case 'l': {
					const t = player.current;
					if (t) library.toggleLike(t);
					break;
				}
				case 'q':
					ui.queueOpen = !ui.queueOpen;
					break;
				case 'f':
					if (player.current) ui.nowPlayingOpen = !ui.nowPlayingOpen;
					break;
				case 'e':
					void goto('/equalizer');
					break;
				case '/':
					e.preventDefault();
					void goto('/search');
					break;
			}
		};
		window.addEventListener('keydown', onKey);

		// PWA service worker (production only, never on the dev server).
		if (import.meta.env.PROD && 'serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {
				/* offline support is best-effort */
			});
		}

		return () => window.removeEventListener('keydown', onKey);
	});
</script>

<svelte:head>
	<link rel="preconnect" href="https://api.audius.co" />
	<link rel="dns-prefetch" href="https://creatornode.audius.co" />
</svelte:head>

<div class="flex min-h-dvh">
	<Sidebar class="md:flex" />
	<div class="flex min-w-0 flex-1 flex-col md:pl-[248px]">
		<main class="aek-main-scroll min-h-dvh flex-1 pb-[calc(168px+env(safe-area-inset-bottom))] md:pb-28">
			{@render children()}
		</main>
	</div>
</div>

<PlayerDock />
<QueuePanel />
<NowPlaying />
<Toasts />
<MobileNav />
