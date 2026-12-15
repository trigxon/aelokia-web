<script lang="ts">
	import Logo from '$lib/components/Logo.svelte';
	import { Coffee, ExternalLink, Headphones, MicVocal, ShieldCheck, SlidersHorizontal } from 'lucide-svelte';

	const year = new Date().getFullYear();
</script>

<svelte:head>
	<title>About — AELOKIA</title>
</svelte:head>

<div class="mx-auto flex max-w-[860px] flex-col gap-8 px-4 py-8 sm:px-6 lg:px-10">
	<!-- brand -->
	<header class="flex flex-col items-center gap-4 rounded-3xl border border-line bg-surface px-6 py-12 text-center">
		<Logo size={64} wordmark={false} />
		<h1 class="font-display text-3xl font-bold tracking-[0.18em] text-ink">AELOKIA</h1>
		<p class="max-w-md text-sm leading-relaxed text-mute">
			A premium, browser-native music streaming experience. Discover tracks, shape the sound with a real
			15-band equalizer, sing along with synced lyrics and build a library that lives on your device —
			no install, no account, no limits.
		</p>
		<p class="text-xs text-faint">Version 1.0.0 · Made by Developer Pathan</p>
	</header>

	<!-- how it works -->
	<section class="grid gap-4 sm:grid-cols-3">
		<div class="rounded-2xl border border-line bg-surface p-5">
			<Headphones size={20} class="mb-2.5 text-ac" />
			<h2 class="font-display text-sm font-semibold text-ink">Music by Audius</h2>
			<p class="mt-1.5 text-xs leading-relaxed text-mute">
				Full-length tracks stream from Audius — a free, artist-owned platform. AELOKIA calls its public
				API directly from your browser; nothing passes through our own servers, because there are none.
			</p>
		</div>
		<div class="rounded-2xl border border-line bg-surface p-5">
			<MicVocal size={20} class="mb-2.5 text-ac" />
			<h2 class="font-display text-sm font-semibold text-ink">Lyrics by LRCLIB</h2>
			<p class="mt-1.5 text-xs leading-relaxed text-mute">
				Millisecond-synced lyrics from LRCLIB, the open lyrics database — with karaoke highlighting and
				tap-to-seek. Coverage depends on the catalog; when there's no match, we say so.
			</p>
		</div>
		<div class="rounded-2xl border border-line bg-surface p-5">
			<SlidersHorizontal size={20} class="mb-2.5 text-ac" />
			<h2 class="font-display text-sm font-semibold text-ink">Sound engine</h2>
			<p class="mt-1.5 text-xs leading-relaxed text-mute">
				The equalizer, crossfades, loudness balancing, skip-silence and visualizer are real Web Audio
				signal processing running locally on your device.
			</p>
		</div>
	</section>

	<!-- privacy -->
	<section class="rounded-2xl border border-line bg-surface p-5">
		<h2 class="mb-2 flex items-center gap-2 font-display text-base font-semibold text-ink">
			<ShieldCheck size={18} class="text-ac" />
			Privacy by architecture
		</h2>
		<p class="text-sm leading-relaxed text-mute">
			AELOKIA has no user accounts, no analytics and no backend. Your likes, playlists, history and
			settings are stored in your browser (IndexedDB + localStorage) and never leave your device. The
			only network requests are to the Audius and LRCLIB public APIs and their CDNs.
		</p>
	</section>

	<!-- credits -->
	<section class="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5">
		<h2 class="font-display text-base font-semibold text-ink">Credits & open source</h2>
		<ul class="flex flex-col gap-1.5 text-sm text-mute">
			<li>
				<a class="inline-flex items-center gap-1 hover:text-ink hover:underline" href="https://audius.org" target="_blank" rel="noopener noreferrer">
					Audius <ExternalLink size={12} />
				</a>
				— streaming catalog and public API
			</li>
			<li>
				<a class="inline-flex items-center gap-1 hover:text-ink hover:underline" href="https://lrclib.net" target="_blank" rel="noopener noreferrer">
					LRCLIB <ExternalLink size={12} />
				</a>
				— synced lyrics database
			</li>
			<li>
				<a class="inline-flex items-center gap-1 hover:text-ink hover:underline" href="https://svelte.dev" target="_blank" rel="noopener noreferrer">
					SvelteKit <ExternalLink size={12} />
				</a>
				·
				<a class="inline-flex items-center gap-1 hover:text-ink hover:underline" href="https://tailwindcss.com" target="_blank" rel="noopener noreferrer">
					Tailwind CSS <ExternalLink size={12} />
				</a>
				·
				<a class="inline-flex items-center gap-1 hover:text-ink hover:underline" href="https://lucide.dev" target="_blank" rel="noopener noreferrer">
					Lucide icons <ExternalLink size={12} />
				</a>
				— the web stack
			</li>
		</ul>
		<p class="mt-1 text-xs leading-relaxed text-faint">
			AELOKIA is an independent, original application. It is not affiliated with or endorsed by Audius,
			LRCLIB or any other service. All tracks belong to their respective artists.
		</p>
	</section>

	<!-- support -->
	<section class="flex flex-col items-center gap-3 rounded-2xl border border-line bg-surface p-6 text-center">
		<Coffee size={24} class="text-ac" />
		<h2 class="font-display text-base font-semibold text-ink">Support the project</h2>
		<p class="max-w-md text-sm text-mute">If AELOKIA makes your day better, consider buying the developer a coffee.</p>
		<div class="flex flex-wrap justify-center gap-2">
			<a
				href="https://buymeacoffee.com/5073340abdw"
				target="_blank"
				rel="noopener noreferrer"
				class="rounded-full bg-ac px-5 py-2.5 text-sm font-medium text-ac-ink transition hover:bg-ac-strong"
			>
				Buy Me A Coffee
			</a>
			<a
				href="https://jee-adv-osint.vercel.app/"
				target="_blank"
				rel="noopener noreferrer"
				class="rounded-full border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-hover"
			>
				More by the developer
			</a>
		</div>
		<p class="mt-1 font-mono text-[11px] leading-relaxed text-faint">
			USDT (ERC-20): 0x0594c6816E35E71E51bFc4322565e8D94A2ae406
		</p>
	</section>

	<p class="pb-4 text-center text-xs text-faint">© {year} AELOKIA. Music, unbounded.</p>
</div>
