<script lang="ts">
	import { page } from '$app/state';
	import Logo from '$lib/components/Logo.svelte';
</script>

<div class="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
	<Logo size={56} />
	<div>
		<h1 class="font-display text-2xl font-bold">Something went sideways</h1>
		<p class="mt-2 max-w-md text-mute">
			{page.status === 404
				? "The page you're looking for doesn't exist or has been moved."
				: page.error?.message ?? 'An unexpected error occurred.'}
		</p>
		<p class="mt-1 text-sm text-faint">Error {page.status}</p>
	</div>
	<a
		href="/"
		class="rounded-full bg-ac px-6 py-2.5 font-medium text-ac-ink transition hover:bg-ac-strong"
	>
		Back to Home
	</a>
</div>
