<script lang="ts">
	let {
		title,
		action
	}: {
		title: string;
		action?: import('svelte').Snippet;
	} = $props();
</script>

<div class="mb-4 flex items-end justify-between gap-4">
	<h2 class="font-display text-xl font-bold tracking-tight text-ink sm:text-[1.35rem]">{title}</h2>
	{#if action}
		<div class="flex items-center gap-2">{@render action()}</div>
	{/if}
</div>
