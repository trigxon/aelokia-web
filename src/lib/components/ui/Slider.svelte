<script lang="ts">
	/**
	 * Horizontal slider built on a native <input type="range"> (keyboard and
	 * a11y for free), styled via the .aek rules in app.css. `buffered` renders
	 * a subtle progress hint on the track (0..1).
	 */
	let {
		value = $bindable(0),
		min = 0,
		max = 1,
		step = 0.01,
		buffered = 0,
		label,
		onInput,
		onChange,
		class: cls = ''
	}: {
		value?: number;
		min?: number;
		max?: number;
		step?: number;
		buffered?: number;
		label: string;
		onInput?: (v: number) => void;
		onChange?: (v: number) => void;
		class?: string;
	} = $props();

	const pct = $derived(Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)));
	const buf = $derived(Math.max(pct, Math.min(100, ((buffered - min) / (max - min)) * 100)));
</script>

<input
	type="range"
	class="aek {cls}"
	aria-label={label}
	{min}
	{max}
	{step}
	value={value}
	style="--pct: {pct}%; --buf: {buf}%;"
	oninput={(e) => {
		value = parseFloat(e.currentTarget.value);
		onInput?.(value);
	}}
	onchange={(e) => {
		value = parseFloat(e.currentTarget.value);
		onChange?.(value);
	}}
/>
