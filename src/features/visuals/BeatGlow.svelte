<!--
  Beat Glow — ambient rim lighting for the whole app window.

  Lumn's signature effect on the web: the screen edges light up in the
  album's colours, breathing with the music. A single fixed overlay
  paints four edge gradients whose intensity follows the beat engine's
  pulse (kick → flash, decay between beats) plus the smoothed loudness.

  Design notes:
  - `pointer-events: none` and a high z-index: it is pure light, never in
    the way (the Lumn tagline, verbatim).
  - Colours come from the current artwork palette; a two-colour gradient
    (vibrant → primary) like Lumn's "one color or two-color gradient".
  - Rendering is one CSS variable write per frame — the GPU composites
    the gradients; no canvas, no per-pixel work.
  - Respects `prefers-reduced-motion` (glow stays static, still album-tinted)
    and goes dark when nothing plays.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { playerStore } from '$src/state/player.svelte';
  import { beatEngine, type BeatSnapshot } from './beatEngine';
  import { paletteOfArtwork } from './paletteOfArtwork';

  interface Props {
    /** 0..1 glow thickness/intensity preference (Lumn's slider). */
    intensity?: number;
  }
  let { intensity = 0.6 }: Props = $props();

  let palette = $state<{ vibrant: string; primary: string } | null>(null);

  let playing = $derived(playerStore.isPlaying && !playerStore.isBuffering);
  let artworkUrl = $derived(playerStore.currentTrack?.artworkUrl ?? '');

  // Palette follows the artwork (two-colour gradient, Lumn-style).
  $effect(() => {
    const url = artworkUrl;
    if (!url) {
      palette = null;
      return;
    }
    let alive = true;
    void paletteOfArtwork(url).then((p) => {
      if (alive) palette = p ? { vibrant: p.vibrant, primary: p.primary } : null;
    });
    return () => {
      alive = false;
    };
  });

  // Drive the glow.
  let glow = $state(0);
  let reducedMotion = false;
  onMount(() => {
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const apply = (snap: BeatSnapshot) => {
      const playingNow = playerStore.isPlaying && !playerStore.isBuffering;
      const target = playingNow
        ? Math.min(1, snap.pulse * 0.75 + snap.level * 1.4 * 0.45)
        : 0;
      glow = reducedMotion ? (playingNow ? 0.35 : 0) : target;
    };
    const stop = beatEngine.subscribe(apply);
    beatEngine.start();
    // Debug hook for support/diagnostics (also used by the Player status panel).
    (window as unknown as Record<string, unknown>).__akBeatEngine = beatEngine;
    return stop;
  });

  // All template inputs must be $derived: plain consts would freeze at the
  // first render in Svelte 5 and the glow would never move.
  let a = $derived(palette?.vibrant ?? '#8b5cf6');
  let b = $derived(palette?.primary ?? '#4c1d95');
  let strength = $derived(glow * intensity);
  // px of visible glow at full pulse (Lumn's "thickness")
  let thickness = $derived(70 + 90 * intensity);
  let glowAlpha = $derived((strength * 0.85).toFixed(3));
  let baseAlpha = $derived((playing ? 0.22 * intensity : 0).toFixed(3));
</script>

<div
  class="beat-glow"
  aria-hidden="true"
  style="--glow-a: {a}; --glow-b: {b}; --glow-alpha: {glowAlpha}; --base-alpha: {baseAlpha}; --thickness: {thickness}px;"
>
  <div class="edge edge-top"></div>
  <div class="edge edge-bottom"></div>
  <div class="edge edge-left"></div>
  <div class="edge edge-right"></div>
</div>

<style>
  .beat-glow {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 9998;
    contain: strict;
  }
  .edge {
    position: absolute;
    opacity: calc(var(--base-alpha) + var(--glow-alpha));
    transition: opacity 90ms linear;
  }
  .edge-top {
    top: 0; left: 0; right: 0;
    height: var(--thickness);
    background: linear-gradient(to bottom, var(--glow-a), transparent);
    mix-blend-mode: screen;
  }
  .edge-bottom {
    bottom: 0; left: 0; right: 0;
    height: var(--thickness);
    background: linear-gradient(to top, var(--glow-b), transparent);
    mix-blend-mode: screen;
  }
  .edge-left {
    left: 0; top: 0; bottom: 0;
    width: var(--thickness);
    background: linear-gradient(to right, var(--glow-a), transparent);
    mix-blend-mode: screen;
  }
  .edge-right {
    right: 0; top: 0; bottom: 0;
    width: var(--thickness);
    background: linear-gradient(to left, var(--glow-b), transparent);
    mix-blend-mode: screen;
  }
  @media (prefers-reduced-motion: reduce) {
    .edge {
      transition: opacity 400ms ease;
    }
  }
</style>
