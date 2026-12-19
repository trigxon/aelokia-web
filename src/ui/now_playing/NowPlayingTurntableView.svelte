<!--
  Turntable view — Needle's signature "record player" now-playing style.

  The album cover becomes a spinning vinyl: black disc, grooves as concentric
  highlights, the cover cropped into the centre label, and a sheen that
  sweeps as it turns. Rotation follows real playback state — it spins while
  the track plays and holds its angle when paused (the platter motor is
  "off"), ramping up/down like a real turntable rather than snapping.

  Sleeve: the full cover sits behind the disc, slid halfway out — hover to
  peek it, exactly like Needle's Sleeve desktop style.
-->
<script lang="ts">
  import KaraokeLyricsView from '$src/features/lyrics/KaraokeLyricsView.svelte';
  import { featuresStore } from '$src/state/features.svelte';
  import { playerStore } from '$src/state/player.svelte';
  import AmbientStage from '$src/ui/components/AmbientStage.svelte';
  import Artwork from '$src/ui/components/Artwork.svelte';
  import NowPlayingOverflowMenu from './NowPlayingOverflowMenu.svelte';
  import { immersiveState } from './immersive.svelte';

  interface Props {
    active?: boolean;
    lyricsVisible?: boolean;
    ambientArtworkUrl: string;
    onArtworkLoad: (url: string) => void;
    onToggleLyrics?: () => void;
  }

  let {
    active = true,
    lyricsVisible = true,
    ambientArtworkUrl,
    onArtworkLoad,
    onToggleLyrics,
  }: Props = $props();

  let track = $derived(playerStore.currentTrack);
  let doc = $derived(track ? featuresStore.getLyrics(track.id) : null);
  let lyricsMissing = $derived(
    !featuresStore.lyricsLoading &&
      (!doc || Boolean(doc.isInstrumental) || doc.lines.length === 0)
  );
  let showLyrics = $derived(lyricsVisible && !lyricsMissing);

  // ── Platter physics ─────────────────────────────────────────────────
  // A real 33⅓ RPM record spins at ~200°/s. We integrate the angle in a rAF
  // loop so pausing can ramp down (motor off) instead of freezing instantly.
  const SPIN_DEG_PER_SEC = 200;
  const RAMP = 2.4; // spin-up/down rate multiplier per second
  let angle = $state(0);
  let speed = $state(0); // 0..1 motor speed
  let raf = 0;
  let last = 0;

  $effect(() => {
    const playing = playerStore.isPlaying && !playerStore.isBuffering;
    if (typeof requestAnimationFrame === 'undefined') return;
    const loop = (t: number) => {
      const dt = last ? (t - last) / 1000 : 0;
      last = t;
      // Ramp the motor toward 1 while playing, toward 0 while paused.
      const target = playing ? 1 : 0;
      const step = RAMP * dt;
      speed = speed < target ? Math.min(target, speed + step) : Math.max(target, speed - step);
      angle = (angle + SPIN_DEG_PER_SEC * speed * dt) % 360;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });
</script>

{#if track}
  <div class="relative h-full w-full overflow-hidden">
    <AmbientStage artworkUrl={ambientArtworkUrl} />

    <div class="relative z-10 flex h-full w-full items-center justify-center px-[56px] py-[40px]">
      <div
        class="flex h-full w-full items-center justify-center transition-[gap] duration-[420ms] ease-[cubic-bezier(0.4,0,0.2,1)]"
        style:gap={showLyrics ? '56px' : '0px'}
      >
        <!-- Turntable: sleeve + spinning vinyl -->
        <div class="group relative flex shrink-0 items-center justify-center" style:width={showLyrics ? 'min(46%, 480px)' : 'min(100%, 560px)'} style:aspect-ratio="1 / 1">
          {#key track.id}
            <!-- Sleeve behind, slides out on hover (Needle's Sleeve style) -->
            <div
              class="absolute inset-[8%] overflow-hidden rounded-[6px] shadow-[0_24px_64px_rgba(0,0,0,0.55)] transition-transform duration-500 ease-[cubic-bezier(0.2,0.9,0.25,1)] group-hover:-translate-x-[16%]"
            >
              <Artwork
                src={track.artworkUrl}
                label={track.title}
                artist={track.artist}
                kind="album"
                alt={track.album || track.title}
                size={560}
                radius={6}
                class="h-full w-full"
                onArtworkLoad={() => onArtworkLoad(track.artworkUrl)}
              />
              <div class="pointer-events-none absolute inset-0 rounded-[6px] ring-1 ring-inset ring-white/12"></div>
            </div>

            <!-- Vinyl disc -->
            <div class="vinyl relative h-full w-full" style:transform="rotate({angle}deg)">
              <div class="vinyl-grooves"></div>
              <div class="vinyl-sheen"></div>
              <!-- Centre label = cropped cover -->
              <div class="vinyl-label absolute left-1/2 top-1/2 overflow-hidden rounded-full">
                <Artwork
                  src={track.artworkUrl}
                  label={track.title}
                  artist={track.artist}
                  kind="album"
                  alt={`${track.title} label`}
                  size={220}
                  radius={999}
                  class="h-full w-full"
                />
              </div>
              <!-- Spindle -->
              <div class="absolute left-1/2 top-1/2 h-[2.6%] w-[2.6%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#d8d4cc] shadow-[0_0_4px_rgba(0,0,0,0.8)]"></div>
            </div>
          {/key}
        </div>

        <h2 class="sr-only">{track.title} — {track.artist}</h2>

        <!-- Lyrics column -->
        {#if showLyrics}
          <div class="relative h-full min-w-0 flex-1 overflow-hidden">
            <KaraokeLyricsView fontSize={30} showHeaderControls={false} {active} />
          </div>
        {/if}
      </div>
    </div>

    <!-- Header controls (shared placement with the other views) -->
    <header class="now-header ak-player-controls absolute top-0 right-0 left-0 z-20" data-idle={immersiveState.controlsIdle}>
      <div class="now-label"><span class="text-[12px] font-bold tracking-[2px] text-[var(--ak-text-secondary)] uppercase">Turntable</span></div>
      <div class="now-actions">
        <NowPlayingOverflowMenu {lyricsVisible} {onToggleLyrics} />
      </div>
    </header>
  </div>
{/if}

<style>
  .vinyl {
    border-radius: 999px;
    background:
      radial-gradient(circle at 50% 50%, #161616 0%, #0d0d0d 58%, #1c1c1c 100%);
    box-shadow:
      0 18px 56px rgba(0, 0, 0, 0.65),
      0 0 0 1px rgba(255, 255, 255, 0.06) inset;
    will-change: transform;
  }
  .vinyl-grooves {
    position: absolute;
    inset: 4%;
    border-radius: 999px;
    background: repeating-radial-gradient(
      circle at 50% 50%,
      rgba(255, 255, 255, 0.055) 0px,
      rgba(255, 255, 255, 0.055) 1px,
      transparent 1px,
      transparent 5px
    );
    opacity: 0.9;
    mask-image: radial-gradient(circle at 50% 50%, transparent 20%, black 32%, black 92%, transparent 96%);
  }
  .vinyl-sheen {
    position: absolute;
    inset: 0;
    border-radius: 999px;
    background: conic-gradient(
      from 200deg,
      transparent 0deg,
      rgba(255, 255, 255, 0.09) 24deg,
      transparent 52deg,
      transparent 180deg,
      rgba(255, 255, 255, 0.06) 206deg,
      transparent 232deg
    );
    pointer-events: none;
  }
  .vinyl-label {
    width: 34%;
    height: 34%;
    transform: translate(-50%, -50%);
    box-shadow:
      0 0 0 3px rgba(0, 0, 0, 0.55),
      0 0 18px rgba(0, 0, 0, 0.5);
  }
  .now-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 24px;
    transition: opacity 400ms ease;
  }
  .now-header[data-idle='true'] {
    opacity: 0;
    pointer-events: none;
  }
</style>
