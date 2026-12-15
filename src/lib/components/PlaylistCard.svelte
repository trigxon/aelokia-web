<script lang="ts">
	let {
		href,
		artwork,
		name,
		subtitle
	}: {
		href: string;
		artwork: string | null;
		name: string;
		subtitle?: string;
	} = $props();
</script>

<a href={href} class="group block">
	<span class="relative block aspect-square w-full overflow-hidden rounded-xl bg-surface">
		{#if artwork}
			<img src={artwork} alt="" class="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" loading="lazy" draggable="false" />
		{:else}
			<span class="absolute inset-0 bg-gradient-to-br from-elevated to-surface"></span>
		{/if}
	</span>
	<span class="mt-2.5 block truncate text-sm font-medium text-ink">{name}</span>
	{#if subtitle}
		<span class="mt-0.5 block truncate text-xs text-mute">{subtitle}</span>
	{/if}
</a>
