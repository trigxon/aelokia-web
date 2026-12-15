<script lang="ts">
	import { settings } from '$lib/state/settings.svelte';
	import { EQ_FREQ_LABELS, EQ_PRESETS, flatGains } from '$lib/audio/eq';
	import VSlider from '$lib/components/ui/VSlider.svelte';
	import Toggle from '$lib/components/ui/Toggle.svelte';
	import Slider from '$lib/components/ui/Slider.svelte';
	import { Power, RotateCcw } from 'lucide-svelte';

	const gains = $derived(settings.current.eqGains);
</script>

<svelte:head>
	<title>Equalizer — AELOKIA</title>
</svelte:head>

<div class="mx-auto flex max-w-[1100px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-10">
	<header class="flex flex-col gap-1 pt-2">
		<h1 class="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Equalizer</h1>
		<p class="text-sm text-mute">
			A real 15-band parametric EQ built on the Web Audio API — applied to everything you play.
		</p>
	</header>

	<!-- controls row -->
	<div class="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface p-4">
		<div class="flex items-center gap-3">
			<button
				class="flex h-11 w-11 items-center justify-center rounded-full transition
					{settings.current.eqEnabled ? 'bg-ac text-ac-ink' : 'bg-hover text-mute hover:text-ink'}"
				onclick={() => settings.update({ eqEnabled: !settings.current.eqEnabled })}
				aria-label={settings.current.eqEnabled ? 'Disable equalizer' : 'Enable equalizer'}
				aria-pressed={settings.current.eqEnabled}
			>
				<Power size={19} />
			</button>
			<div>
				<p class="text-sm font-medium text-ink">{settings.current.eqEnabled ? 'Enabled' : 'Disabled'}</p>
				<p class="text-xs text-mute">{settings.current.eqPreset}</p>
			</div>
		</div>

		<div class="mx-auto flex min-w-[260px] flex-1 flex-col gap-2 sm:max-w-xs">
			<div class="flex items-center justify-between text-sm">
				<span class="text-ink">Preamp</span>
				<span class="tabular-nums text-ac">
					{settings.current.preamp > 0 ? '+' : ''}{settings.current.preamp.toFixed(1)} dB
				</span>
			</div>
			<Slider
				value={settings.current.preamp}
				min={-12}
				max={12}
				step={0.5}
				label="Preamp"
				onInput={(v) => settings.update({ preamp: v })}
			/>
			<div class="flex justify-between text-[10px] text-faint">
				<span>-12 dB</span>
				<span>0</span>
				<span>+12 dB</span>
			</div>
		</div>

		<button
			class="flex items-center gap-2 rounded-full border border-line px-4 py-2 text-sm text-mute transition hover:text-ink"
			onclick={() => settings.update({ eqGains: flatGains(), eqPreset: 'Flat', preamp: 0 })}
		>
			<RotateCcw size={14} />
			Reset
		</button>
	</div>

	<!-- presets -->
	<div class="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
		{#each Object.keys(EQ_PRESETS) as preset (preset)}
			<button
				class="shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition
					{settings.current.eqPreset === preset
						? 'bg-ac text-ac-ink'
						: 'bg-surface text-mute hover:bg-hover hover:text-ink'}"
				onclick={() => settings.setEqPreset(preset)}
			>
				{preset}
			</button>
		{/each}
	</div>

	<!-- bands -->
	<div class="no-scrollbar overflow-x-auto rounded-2xl border border-line bg-surface p-5">
		<div class="flex min-w-[640px] items-end justify-between gap-1.5">
			{#each EQ_FREQ_LABELS as freq, i (freq)}
				<VSlider
					value={gains[i] ?? 0}
					label={freq}
					onChange={(v) => settings.setEqBand(i, v)}
				/>
			{/each}
		</div>
		<div class="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px] text-faint">
			<span>Drag a band to shape the curve · double-click to reset a band</span>
			<span>Q ≈ 1.41 · ±12 dB · ISO 2/3-octave centers</span>
		</div>
	</div>

	<!-- auto-normalization quick access -->
	<div class="flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4">
		<div>
			<p class="text-sm font-medium text-ink">Loudness balancing</p>
			<p class="mt-0.5 text-xs text-mute">
				Real-time dynamic range control on the master output — evens out quiet and loud tracks.
			</p>
		</div>
		<Toggle
			checked={settings.current.normalization}
			label="Loudness balancing"
			onChange={(v) => settings.update({ normalization: v })}
		/>
	</div>
</div>
