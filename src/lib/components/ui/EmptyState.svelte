<script lang="ts">
	let {
		icon,
		title,
		text
	}: {
		icon?: import('svelte').Snippet;
		title: string;
		text?: string;
	} = $props();
</script>

<div class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line px-6 py-14 text-center">
	{#if icon}
		<div class="text-faint">{@render icon()}</div>
	{/if}
	<div>
		<p class="font-display font-semibold text-ink">{title}</p>
		{#if text}
			<p class="mt-1 max-w-sm text-sm text-mute">{text}</p>
		{/if}
	</div>
</div>
