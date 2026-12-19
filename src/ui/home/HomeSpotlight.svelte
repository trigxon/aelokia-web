<script lang="ts">
  import { router } from '$src/app/router.svelte';
  import { playTrackNow, playTrackRadio } from '$src/app/trackActions';
  import { featuresStore } from '$src/state/features.svelte';
  import type { Track } from '$src/state/types';
  import Artwork from '$src/ui/components/Artwork.svelte';
  import WaveIcon from '$src/ui/theme/WaveIcon.svelte';

  let {
    track,
    queue,
    kicker = 'FOR YOU · YOUTUBE MUSIC MIX',
  }: { track?: Track; queue: Track[]; kicker?: string } = $props();

  let companions = $derived(
    queue.filter((item) => !track || item.id !== track.id).slice(0, 3)
  );

  function shortTitle(raw: string): string {
    let s = raw.trim();
    if (!s) return s;
    const pipeIdx = s.indexOf(' | ');
    if (pipeIdx > 2) s = s.slice(0, pipeIdx).trim();
    s = s
      .replace(/\s*[(\[](?:official|music|lyric|lyrics|audio|video|full\s*hd|4k|hd|visualizer)[^)\]]*[)\]]/gi, '')
      .replace(/\s+(?:official\s+)?(?:music\s+video|lyric\s+video|official\s+audio|full\s+video|full\s+hd)\b.*$/i, '')
      .trim();
    return s || raw.trim();
  }

  function playHero(radio = false) {
    if (!track) return;
    if (radio) {
      playTrackRadio(track);
      featuresStore.showToast({ title: 'Started radio', subtitle: track.title, severity: 'info' });
    } else {
      playTrackNow(track, queue);
    }
  }
</script>

<section
  class="relative overflow-hidden rounded-[12px] bg-[var(--ak-surface)] p-5"
  aria-labelledby="spotlight-title"
>
  {#if track}
    <div class="flex flex-col gap-5 lg:flex-row lg:items-center">
      <div class="flex min-w-0 flex-[58] items-center gap-5">
        <div class="relative h-[148px] w-[148px] shrink-0 sm:h-[168px] sm:w-[168px]">
          <div
            class="pointer-events-none absolute -inset-16 rounded-full opacity-30 blur-3xl"
            style:background="radial-gradient(circle, var(--ak-accent) 0%, transparent 70%)"
          ></div>
          <div class="relative h-full w-full overflow-hidden rounded-[12px] shadow-[var(--ak-shadow-artwork)]">
            <Artwork
              src={track.artworkUrl}
              label={track.title}
              artist={track.artist}
              kind="track"
              highResolution
              maxEdge={1024}
              alt={`Cover art for ${track.title}`}
              radius={12}
              class="h-full w-full"
            />
          </div>
        </div>

        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="text-[10px] font-bold tracking-[1px] text-[var(--ak-text-tertiary)] uppercase">
            {kicker}
          </div>
          <h2
            id="spotlight-title"
            class="truncate text-[22px] leading-[1.18] font-bold tracking-[-0.02em] sm:text-[24px]"
          >
            {shortTitle(track.title)}
          </h2>
          <p class="truncate text-[13.5px] text-[var(--ak-text-secondary)]">
            {track.artist}
          </p>
          <div class="flex flex-wrap items-center gap-2.5 pt-2.5">
            <button
              type="button"
              onclick={() => playHero(false)}
              class="ak-press ak-btn-label inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-transparent bg-[var(--ak-accent)] px-6 text-[13px] font-semibold text-[var(--ak-on-accent)] transition-[filter,transform,background-color] hover:brightness-110"
            >
              <WaveIcon name="play" size={15} filled />
              <span>Play</span>
            </button>
            <button
              type="button"
              onclick={() => playHero(true)}
              class="ak-press ak-btn-label inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-[var(--ak-outline)] bg-transparent px-6 text-[13px] font-semibold text-[var(--ak-text-primary)] transition-colors hover:bg-[var(--ak-wash-hover)]"
            >
              <WaveIcon name="radio" size={15} />
              <span>Radio</span>
            </button>
          </div>
        </div>
      </div>

      {#if companions.length > 0}
        <div class="hidden h-[168px] w-px bg-[var(--ak-divider)] lg:block"></div>
        <div class="hidden min-w-0 flex-[42] flex-col lg:flex">
          <div class="mb-2 text-[9.5px] font-bold tracking-[1px] text-[var(--ak-text-tertiary)] uppercase">
            MORE FOR YOU
          </div>
          <div class="space-y-0.5">
            {#each companions as item (item.id)}
              <button
                type="button"
                onclick={() => playTrackRadio(item)}
                class="group flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--ak-wash-hover)]"
              >
                <div class="relative h-[42px] w-[42px] shrink-0 overflow-hidden rounded-[8px]">
                  <Artwork src={item.artworkUrl} label={item.title} artist={item.artist} kind="track" alt={item.title} size={42} radius={8} />
                  <div class="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                    <WaveIcon name="play" size={14} filled />
                  </div>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="truncate text-[13px] font-semibold text-[var(--ak-text-primary)]">
                    {shortTitle(item.title)}
                  </div>
                  <div class="truncate text-[11.5px] text-[var(--ak-text-secondary)]">
                    {item.artist}
                  </div>
                </div>
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <div class="flex flex-col justify-between gap-4 py-3 sm:flex-row sm:items-center">
      <div class="space-y-1.5">
        <div class="text-[10px] font-bold tracking-[1px] text-[var(--ak-text-tertiary)] uppercase">
          YOUR LISTENING ROOM
        </div>
        <h2 id="spotlight-title" class="text-[22px] font-bold tracking-[-0.02em]">
          Find your next favorite.
        </h2>
        <p class="text-[13px] text-[var(--ak-text-secondary)]">
          Explore YouTube Music or add your local collection.
        </p>
      </div>
      <div class="flex flex-wrap gap-2.5">
        <button
          type="button"
          onclick={() => router.navigate('/search')}
          class="ak-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-[var(--ak-accent)] px-5 text-[13px] font-bold text-[var(--ak-on-accent)]"
        >
          <WaveIcon name="search" size={14} /> Find music
        </button>
        <button
          type="button"
          onclick={() => router.navigate('/settings/library')}
          class="ak-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-[var(--ak-outline)] bg-[var(--ak-surface-overlay)] px-4 text-[13px] font-semibold text-[var(--ak-text-primary)] hover:bg-[var(--ak-wash-hover)]"
        >
          <WaveIcon name="folder" size={14} /> Add folder
        </button>
      </div>
    </div>
  {/if}
</section>
