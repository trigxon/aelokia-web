<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { X } from 'lucide-svelte';

	let {
		open = $bindable(false),
		title = '',
		width = 'max-w-md',
		children,
		footer
	}: {
		open?: boolean;
		title?: string;
		width?: string;
		children?: import('svelte').Snippet;
		footer?: import('svelte').Snippet;
	} = $props();

	let prevOverflow = '';

	$effect(() => {
		if (open) {
			prevOverflow = document.body.style.overflow;
			document.body.style.overflow = 'hidden';
			const onKey = (e: KeyboardEvent) => {
				if (e.key === 'Escape') open = false;
			};
			window.addEventListener('keydown', onKey);
			return () => {
				document.body.style.overflow = prevOverflow;
				window.removeEventListener('keydown', onKey);
			};
		}
	});
</script>

{#if open}
	<div class="fixed inset-0 z-[90] flex items-center justify-center p-4 sm:p-6">
		<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
		<div
			class="absolute inset-0 bg-[var(--scrim)] backdrop-blur-sm"
			transition:fade={{ duration: 140 }}
			onclick={() => (open = false)}
		></div>
		<div
			class="relative flex max-h-[86dvh] w-full {width} flex-col overflow-hidden rounded-2xl border
			 border-line bg-elevated shadow-[var(--shadow-pop)]"
			transition:scale={{ duration: 160, start: 0.96 }}
			role="dialog"
			aria-modal="true"
			aria-label={title}
		>
			<div class="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
				<h2 class="font-display text-base font-semibold text-ink">{title}</h2>
				<button
					class="rounded-full p-1.5 text-mute transition hover:bg-hover hover:text-ink"
					onclick={() => (open = false)}
					aria-label="Close dialog"
				>
					<X size={18} />
				</button>
			</div>
			<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
				{@render children?.()}
			</div>
			{#if footer}
				<div class="border-t border-line px-5 py-3.5">
					{@render footer()}
				</div>
			{/if}
		</div>
	</div>
{/if}
