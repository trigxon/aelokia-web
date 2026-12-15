<script lang="ts">
	let {
		size = 28,
		wordmark = true,
		class: cls = ''
	}: { size?: number; wordmark?: boolean; class?: string } = $props();
</script>

<span class={`inline-flex items-center gap-2.5 select-none ${cls}`}>
	<svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
		<defs>
			<linearGradient id="aek-mark" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
				<stop offset="0" stop-color="hsl(var(--ac-h) var(--ac-s) var(--ac-l))" />
				<stop
					offset="1"
					stop-color="hsl(calc(var(--ac-h) + 55) calc(var(--ac-s) - 5%) calc(var(--ac-l) - 10%))"
				/>
			</linearGradient>
		</defs>
		<rect x="1.5" y="1.5" width="45" height="45" rx="12.5" fill="url(#aek-mark)" />
		<path d="M9 17 q7.5 -10.5 15 0 t15 0" stroke="#fff" stroke-opacity="0.55" stroke-width="3.4" stroke-linecap="round" fill="none" />
		<path d="M9 27 q7.5 -10.5 15 0 t15 0" stroke="#fff" stroke-opacity="0.8" stroke-width="3.4" stroke-linecap="round" fill="none" />
		<path d="M9 37 q7.5 -10.5 15 0 t15 0" stroke="#fff" stroke-width="3.4" stroke-linecap="round" fill="none" />
	</svg>
	{#if wordmark}
		<span
		 class="font-display font-bold text-ink"
		 style="font-size:{size * 0.42}px; letter-spacing: {size * 0.09}px;"
		>
			AELOKIA
		</span>
	{/if}
</span>
