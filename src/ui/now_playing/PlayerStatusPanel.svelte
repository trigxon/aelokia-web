<!--
  Player status diagnostics — Verci's "No lyrics? Now you can see why" panel.

  A checklist of everything needed for a perfect playback + lyrics experience,
  with live dots (green = ok, amber = degraded, red = problem):
    · Stream   — which catalog serves the track, codec/bitrate, live latency
    · Lyrics   — found? word-synced or line-synced? which provider?
    · Beat     — detected BPM + whether the analyser is live
  Everything is read from existing stores; nothing new is measured here
  except the beat engine snapshot.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { featuresStore } from '$src/state/features.svelte';
  import { playerStore } from '$src/state/player.svelte';
  import { beatEngine, type BeatSnapshot } from '$src/features/visuals/beatEngine';
  import WaveIcon from '$src/ui/theme/WaveIcon.svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  let track = $derived(playerStore.currentTrack);
  let doc = $derived(track ? featuresStore.getLyrics(track.id) : null);

  let beat = $state<BeatSnapshot>({ level: 0, pulse: 0, bpm: 0 });
  onMount(() => beatEngine.subscribe((s) => (beat = s)));

  type Dot = 'ok' | 'warn' | 'bad';
  function dotClass(d: Dot): string {
    return d === 'ok' ? 'dot-ok' : d === 'warn' ? 'dot-warn' : 'dot-bad';
  }

  // Stream row: saavn = direct CDN AAC; anything else = Audius MP3 relay.
  let isSaavn = $derived(Boolean(track?.videoId?.startsWith('S_')));
  let quality = $derived(playerStore.currentTrack?.bitrateKbps ?? 0);
  let codec = $derived(playerStore.currentTrack?.codec ?? '');
  let streamDot = $derived.by<Dot>(() => {
    if (!track) return 'bad';
    if (playerStore.lastError) return 'bad';
    if (playerStore.isBuffering) return 'warn';
    return 'ok';
  });

  let lyricsDot = $derived.by<Dot>(() => {
    if (!doc) return featuresStore.lyricsLoading ? 'warn' : 'bad';
    if (doc.isInstrumental) return 'warn';
    if (doc.lines.length === 0) return 'bad';
    return doc.synced ? 'ok' : 'warn';
  });

  let beatDot = $derived.by<Dot>(() => {
    if (!playerStore.isPlaying) return 'warn';
    if (beat.bpm > 0) return 'ok';
    return beat.level > 0.02 ? 'warn' : 'bad';
  });
</script>

{#if open}
  <div class="diag-backdrop" onclick={onClose} role="presentation"></div>
  <div class="diag" role="dialog" aria-label="Player status">
    <header>
      <h2><WaveIcon name="gauge" size={15} /> Player status</h2>
      <button type="button" onclick={onClose} aria-label="Close">
        <WaveIcon name="clear" size={14} />
      </button>
    </header>

    {#if !track}
      <p class="hint">Nothing playing — status appears once a track starts.</p>
    {:else}
      <ul class="rows">
        <li>
          <span class="dot {dotClass(streamDot)}"></span>
          <div class="min-w-0 flex-1">
            <div class="row-title">Stream</div>
            <div class="row-sub">
              {isSaavn ? 'JioSaavn catalog' : 'Audius catalog'} ·
              {codec || (isSaavn ? 'AAC' : 'MP3')}{quality ? ` · ${quality} kbps` : ''}
              {playerStore.isBuffering ? ' · buffering…' : ''}
            </div>
            {#if playerStore.lastError}
              <div class="row-err">{playerStore.lastError}</div>
            {/if}
          </div>
        </li>
        <li>
          <span class="dot {dotClass(lyricsDot)}"></span>
          <div class="min-w-0 flex-1">
            <div class="row-title">Lyrics</div>
            <div class="row-sub">
              {#if featuresStore.lyricsLoading}
                Searching…
              {:else if !doc || doc.lines.length === 0}
                Not found — try another source from the lyrics menu
              {:else if doc.isInstrumental}
                Instrumental (no vocals)
              {:else if doc.synced}
                {doc.wordSynced ? 'Word-synced karaoke' : 'Line-synced'} · {doc.provider || 'LRCLIB'}
              {:else}
                Plain text (unsynced) · {doc.provider || 'LRCLIB'}
              {/if}
            </div>
          </div>
        </li>
        <li>
          <span class="dot {dotClass(beatDot)}"></span>
          <div class="min-w-0 flex-1">
            <div class="row-title">Beat engine</div>
            <div class="row-sub">
              {beat.bpm > 0 ? `${beat.bpm} BPM detected` : playerStore.isPlaying ? 'Listening for beats…' : 'Paused'}
              · level {(beat.level * 100).toFixed(0)}%
            </div>
          </div>
        </li>
      </ul>
      <p class="hint">
        Timing off? Nudge lyrics ±0.5 s from the ⋯ menu. Colours and glow live in Settings → Appearance.
      </p>
    {/if}
  </div>
{/if}

<style>
  .diag-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(0, 0, 0, 0.32);
    backdrop-filter: blur(2px);
  }
  .diag {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 91;
    width: min(92vw, 420px);
    border-radius: 16px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: var(--ak-panel-translucent, rgba(24, 22, 34, 0.92));
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
    padding: 18px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  header h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 14.5px;
    font-weight: 650;
  }
  header button {
    display: flex;
    width: 28px;
    height: 28px;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: var(--ak-text-secondary, #aaa);
    cursor: pointer;
  }
  header button:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--ak-text-primary, #eee);
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
  }
  .rows li {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.05);
  }
  .dot {
    width: 9px;
    height: 9px;
    margin-top: 5px;
    border-radius: 999px;
    flex: none;
  }
  .dot-ok {
    background: #4ade80;
    box-shadow: 0 0 8px rgba(74, 222, 128, 0.6);
  }
  .dot-warn {
    background: #fbbf24;
    box-shadow: 0 0 8px rgba(251, 191, 36, 0.5);
  }
  .dot-bad {
    background: #f87171;
    box-shadow: 0 0 8px rgba(248, 113, 113, 0.5);
  }
  .row-title {
    font-size: 13px;
    font-weight: 600;
  }
  .row-sub {
    font-size: 12px;
    opacity: 0.7;
  }
  .row-err {
    margin-top: 2px;
    font-size: 12px;
    color: #f87171;
  }
  .hint {
    margin: 0;
    font-size: 11.5px;
    line-height: 1.5;
    opacity: 0.55;
  }
</style>
