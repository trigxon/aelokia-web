<script lang="ts">
	import { fly } from 'svelte/transition';
	import { toasts } from '$lib/state/toast.svelte';
</script>

<div class="pointer-events-none fixed inset-x-0 bottom-28 z-[95] flex flex-col items-center gap-2 px-4 sm:bottom-24">
	{#each toasts.list as t (t.id)}
		<div
			out:fly={{ duration: 180, y: 8 }}
			class="pointer-events-auto flex max-w-md items-center gap-2 rounded-full border border-line
				bg-elevated/95 px-4 py-2 text-sm text-ink shadow-[var(--shadow-pop)] backdrop-blur"
			role="status"
		>
			{t.message}
		</div>
	{/each}
</div>
