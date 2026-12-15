<script lang="ts">
	import { onMount } from 'svelte';
	import { engine } from '$lib/audio/engine';

	let canvas: HTMLCanvasElement | null = $state(null);
	let raf = 0;

	const BARS = 52;

	function draw() {
		raf = requestAnimationFrame(draw);
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
			canvas.width = w * dpr;
			canvas.height = h * dpr;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);

		const analyser = engine.getAnalyser();
		if (!analyser || !engine.playing) {
			// Idle: render a faint baseline.
			ctx.fillStyle = 'hsl(var(--ac-h) var(--ac-s) var(--ac-l) / 0.18)';
			for (let i = 0; i < BARS; i++) {
				const x = (i / BARS) * w;
				const bw = w / BARS - 3;
				ctx.beginPath();
				ctx.roundRect(x, h - 3, bw, 3, 2);
				ctx.fill();
			}
			return;
		}

		const bins = analyser.frequencyBinCount;
		const data = new Uint8Array(bins);
		engine.spectrumInto(data);

		const accent =
			getComputedStyle(document.documentElement).getPropertyValue('--ac').trim() || '#8b5cf6';

		for (let i = 0; i < BARS; i++) {
			// Logarithmic frequency mapping ≈ 45Hz → 15kHz.
			const f0 = Math.floor(2 * Math.pow(640, i / BARS));
			const f1 = Math.floor(2 * Math.pow(640, (i + 1) / BARS));
			let peak = 0;
			for (let b = f0; b < Math.max(f0 + 1, f1) && b < bins; b++) peak = Math.max(peak, data[b]);
			const v = Math.pow(peak / 255, 1.4);
			const bh = Math.max(3, v * (h - 6));
			const x = (i / BARS) * w;
			const bw = w / BARS - 3;
			const grad = ctx.createLinearGradient(0, h, 0, h - bh);
			grad.addColorStop(0, accent);
			grad.addColorStop(1, `hsl(var(--ac-h) var(--ac-s) calc(var(--ac-l) + 8%) / 0.55)`);
			ctx.fillStyle = grad;
			ctx.beginPath();
			ctx.roundRect(x, h - bh, bw, bh, 2.5);
			ctx.fill();
		}
	}

	onMount(() => {
		draw();
		return () => cancelAnimationFrame(raf);
	});
</script>

<canvas bind:this={canvas} class="h-full w-full" aria-hidden="true"></canvas>
