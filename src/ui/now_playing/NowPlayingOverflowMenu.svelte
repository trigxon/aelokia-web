<script lang="ts">
  import { clampSubmenu, dismissFlyout } from '$src/app/accessibility';
  import {
    featuresStore,
    LYRICS_ANIMATION_OPTIONS,
    LYRICS_PROVIDERS,
    LYRICS_TEXT_SCALES,
    LYRICS_TRANSLATION_OPTIONS,
    lyricsSourceToProviderId,
  } from '$src/state/features.svelte';
  import { playerStore } from '$src/state/player.svelte';
  import { musicVideoStore } from '$src/state/musicVideo.svelte';
  import { settingsStore, VIDEO_QUALITY_OPTIONS } from '$src/state/settings.svelte';
  import { formatVideoQualityLabel } from '$src/state/videoQuality';
  import { waveTooltip } from '$src/ui/components/tooltip';
  import LyricsShareCard from '$src/ui/lyrics/LyricsShareCard.svelte';
  import PlayerStatusPanel from './PlayerStatusPanel.svelte';
  import WaveIcon, { type WaveIconName } from '$src/ui/theme/WaveIcon.svelte';
  import { immersiveState } from './immersive.svelte';
  import { NOW_PLAYING_STYLES } from './nowPlayingStyle';

  interface Props {
    showAmbientToggle?: boolean;
    ambientEnabled?: boolean;
    onToggleAmbient?: () => void;
    lyricsVisible?: boolean;
    onToggleLyrics?: () => void;
    focusMode?: boolean;
    onToggleFocus?: () => void;
  }

  let {
    showAmbientToggle = true,
    ambientEnabled = true,
    onToggleAmbient,
    lyricsVisible = true,
    onToggleLyrics,
    focusMode = false,
    onToggleFocus,
  }: Props = $props();

  type SubmenuKey = 'source' | 'romanisation' | 'translation' | 'textSize' | 'animation' | 'font' | 'lyricColor' | 'videoQuality' | null;

  let open = $state(false);
  let activeSubmenu = $state<SubmenuKey>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let closeSubTimer: ReturnType<typeof setTimeout> | null = null;

  let track = $derived(playerStore.currentTrack);
  let offsetMs = $derived(track ? featuresStore.getLyricsOffset(track.id) : 0);

  let resolvedSource = $derived(
    track ? featuresStore.lyricsByTrack[track.id]?.provider || '' : ''
  );
  let effectiveProviderId = $derived(
    (resolvedSource ? lyricsSourceToProviderId(resolvedSource) : null) ??
      featuresStore.getEffectiveProviderId(track?.id)
  );
  let providerLabel = $derived(
    resolvedSource ||
      (LYRICS_PROVIDERS.find((p) => p.id === effectiveProviderId)?.label ?? 'Auto')
  );
  let shareLines = $state<string[] | null>(null);
  let statusOpen = $state(false);
  let translationLabel = $derived(
    LYRICS_TRANSLATION_OPTIONS.find((t) => t.id === featuresStore.lyricsTranslationLang)?.label ?? 'Off'
  );
  let textScaleLabel = $derived(
    LYRICS_TEXT_SCALES.reduce((best, cur) =>
      Math.abs(cur.scale - featuresStore.lyricsFontScale) < Math.abs(best.scale - featuresStore.lyricsFontScale)
        ? cur
        : best
    ).label
  );
  let animationLabel = $derived(
    LYRICS_ANIMATION_OPTIONS.find((a) => a.id === featuresStore.lyricsAnimation)?.label ?? 'Apple Fluid'
  );

  // Verci-style lyric typography: font family + highlight colour.
  const LYRIC_FONT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
    { value: '', label: 'App default' },
    { value: "'Segoe UI', system-ui, sans-serif", label: 'Segoe UI' },
    { value: 'Georgia, serif', label: 'Georgia' },
    { value: "'Times New Roman', serif", label: 'Times' },
    { value: "'Courier New', monospace", label: 'Courier' },
    { value: "'Comic Sans MS', cursive", label: 'Comic Sans' },
    { value: "Impact, 'Arial Black', sans-serif", label: 'Impact' },
    { value: "'Brush Script MT', cursive", label: 'Brush Script' },
  ];
  let lyricFontLabel = $derived(
    LYRIC_FONT_OPTIONS.find((f) => f.value === settingsStore.lyricsFont)?.label ?? 'App default'
  );

  const LYRIC_COLOR_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
    { value: 'album', label: 'Match the album cover' },
    { value: 'accent', label: 'App accent' },
    { value: '#ffffff', label: 'White' },
    { value: '#fbbf24', label: 'Amber' },
    { value: '#4ade80', label: 'Green' },
    { value: '#60a5fa', label: 'Blue' },
    { value: '#f472b6', label: 'Pink' },
    { value: '#f87171', label: 'Red' },
  ];
  let lyricColorLabel = $derived(
    LYRIC_COLOR_OPTIONS.find((c) => c.value === settingsStore.lyricsColor)?.label ?? 'Match the album cover'
  );

  function clearTimers() {
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (closeSubTimer) {
      clearTimeout(closeSubTimer);
      closeSubTimer = null;
    }
  }

  function hoverSubmenu(key: Exclude<SubmenuKey, null>) {
    if (closeSubTimer) {
      clearTimeout(closeSubTimer);
      closeSubTimer = null;
    }
    if (activeSubmenu === key) return;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      activeSubmenu = key;
    }, activeSubmenu !== null ? 300 : 180);
  }

  function openSubmenuNow(key: Exclude<SubmenuKey, null>) {
    clearTimers();
    activeSubmenu = activeSubmenu === key ? null : key;
  }

  function scheduleCloseSubmenu() {
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (!activeSubmenu) return;
    if (closeSubTimer) clearTimeout(closeSubTimer);
    closeSubTimer = setTimeout(() => {
      activeSubmenu = null;
    }, 340);
  }

  function toggleMenu() {
    open = !open;
    if (!open) {
      clearTimers();
      activeSubmenu = null;
    }
    immersiveState.setMenuOpen(open);
  }

  function closeMenu() {
    clearTimers();
    open = false;
    activeSubmenu = null;
    immersiveState.setMenuOpen(false);
  }

  function formatOffset(ms: number): string {
    if (ms === 0) return '0.0s';
    const sign = ms > 0 ? '+' : '-';
    return `${sign}${(Math.abs(ms) / 1000).toFixed(1)}s`;
  }

  function selectStyle(styleId: (typeof NOW_PLAYING_STYLES)[number]['id']) {
    settingsStore.nowPlayingStyle = styleId;
    settingsStore.saveStringPref('ak_now_playing_style', styleId);
  }

  function changeProvider(providerId: string | null) {
    if (track) {
      featuresStore.selectTrackLyricsProvider(track, providerId);
    } else if (providerId !== null) {
      featuresStore.setDefaultLyricsProvider(providerId);
    }
    closeMenu();
  }

  function openShareSongCard() {
    if (!track) return;
    const doc = featuresStore.getLyrics(track.id);
    if (!doc || doc.lines.length === 0) return;
    shareLines = doc.lines.slice(0, 8).map((l) => l.text).filter(Boolean);
    closeMenu();
  }

  let videoTileTitle = $derived(
    settingsStore.musicVideoEnabled && musicVideoStore.loading && !musicVideoStore.resolved
      ? 'Music video: searching…'
      : settingsStore.musicVideoEnabled && musicVideoStore.resolved && !musicVideoStore.hasVideo
        ? 'Music video: not found'
        : musicVideoStore.enabled
          ? 'Music video: on'
          : 'Music video: off'
  );
</script>

<div class="flex items-center gap-1.5">
  {#if musicVideoStore.hasVideo}
    <button
      type="button"
      onclick={() => musicVideoStore.toggleVideo()}
      aria-pressed={musicVideoStore.enabled}
      use:waveTooltip={musicVideoStore.enabled ? 'Switch to cover art' : 'Watch music video'}
      aria-label={musicVideoStore.enabled ? 'Switch to cover art' : 'Watch music video'}
      class="np-quick-btn"
      data-active={musicVideoStore.enabled}
    >
      <WaveIcon name="video" size={15} />
    </button>
  {/if}
  <button
    type="button"
    onclick={() => immersiveState.toggleImmersive()}
    aria-pressed={immersiveState.isImmersive}
    use:waveTooltip={immersiveState.isImmersive ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'}
    aria-label={immersiveState.isImmersive ? 'Exit fullscreen' : 'Fullscreen'}
    class="np-quick-btn mr-0.5"
    data-active={immersiveState.isImmersive}
  >
    <WaveIcon name={immersiveState.isImmersive ? 'miniContract' : 'expand'} size={15} />
  </button>

  <div class="relative" use:dismissFlyout={{ open, close: closeMenu }}>
    <button
      type="button"
      onclick={toggleMenu}
      class="np-more-btn"
      use:waveTooltip={'More options'}
      aria-label="More options"
      aria-expanded={open}
      aria-controls="ak-now-playing-options"
    >
      <WaveIcon name="more" size={15} />
    </button>

    <div
      id="ak-now-playing-options"
      data-open={open}
      inert={!open}
      class="ak-popover ak-has-cascade ak-flyout-surface absolute top-9 right-0 z-40 w-[300px]"
    >
      <!-- 1. Timing Offset Row (stays open while tapping) -->
      {#if track}
        <div
          role="presentation"
          onpointerenter={scheduleCloseSubmenu}
          class="flex items-center justify-between gap-2 px-3 pt-1 pb-1"
        >
          <div class="min-w-0 flex-1 text-[13px] font-semibold text-[var(--ak-text-primary)]">Lyrics offset</div>
          <div class="flex items-center gap-0.5 rounded-[10px] border border-white/12 bg-white/8 p-[3px] tabular-nums">
            <button
              type="button"
              onclick={() => featuresStore.adjustLyricsOffset(track.id, -500)}
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]"
              use:waveTooltip={'-0.5s'}
            ><WaveIcon name="remove" size={11} /></button>
            <span class="min-w-[42px] text-center text-[12px] font-semibold {offsetMs !== 0 ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-primary)]'}">
              {formatOffset(offsetMs)}
            </span>
            <button
              type="button"
              onclick={() => featuresStore.adjustLyricsOffset(track.id, 500)}
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]"
              use:waveTooltip={'+0.5s'}
            ><WaveIcon name="plus" size={11} /></button>
            {#if offsetMs !== 0}
              <button
                type="button"
                onclick={() => featuresStore.resetLyricsOffset(track.id)}
                class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]"
                use:waveTooltip={'Reset to 0.0s'}
              >
                <WaveIcon name="clear" size={11} />
              </button>
            {/if}
          </div>
          {#if featuresStore.getLyrics(track.id)?.lines.length}
            <button
              type="button"
              onclick={openShareSongCard}
              class="np-share-btn"
              aria-label="Share song card"
              use:waveTooltip={'Share song card'}
            ><WaveIcon name="share" size={13} /></button>
          {/if}
        </div>
        <div class="ak-menu-sep"></div>
      {/if}

      <!-- 2. Cascading Second-Panel Submenus (matches _CascadingSubmenuRow in now_playing_overflow_menu.dart) -->
      <!-- Lyrics source -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('source')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'source'}
          onclick={() => openSubmenuNow('source')}
          class="ak-menu-row"
        >
          <WaveIcon name="lyrics" size={15} class={effectiveProviderId !== 'auto' ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Lyrics source</span>
          <span class="max-w-[116px] truncate text-[12px] {effectiveProviderId !== 'auto' ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{providerLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'source'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[240px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              <div class="flyout-scroll max-h-[352px] overflow-y-auto">
                {#each LYRICS_PROVIDERS as p (p.id)}
                  {@const active = effectiveProviderId === p.id}
                  <button
                    type="button"
                    onclick={() => changeProvider(p.id)}
                    class="ak-menu-row"
                  >
                    <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                      {#if active}<WaveIcon name="check" size={12} />{/if}
                    </span>
                    <span class="min-w-0 flex-1 truncate">{p.label}</span>
                  </button>
                {/each}
                <div class="ak-menu-sep"></div>
                <button
                  type="button"
                  onclick={() => changeProvider(null)}
                  class="ak-menu-row"
                >
                  <WaveIcon name="refresh" size={13} />
                  <span class="min-w-0 flex-1 truncate">Try another source</span>
                </button>
              </div>
            </div>
          </div>
        {/if}
      </div>

      <!-- Romanisation -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('romanisation')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'romanisation'}
          onclick={() => openSubmenuNow('romanisation')}
          class="ak-menu-row"
        >
          <WaveIcon name="readingMode" size={15} class={featuresStore.showRomanized ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Romanisation</span>
          <span class="text-[12px] {featuresStore.showRomanized ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{featuresStore.showRomanized ? 'On' : 'Off'}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'romanisation'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[184px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              <button
                type="button"
                onclick={() => {
                  featuresStore.setLyricsRomanized(false);
                  closeMenu();
                }}
                class="ak-menu-row"
              >
                <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                  {#if !featuresStore.showRomanized}<WaveIcon name="check" size={12} />{/if}
                </span>
                <span class="min-w-0 flex-1 truncate">Off</span>
              </button>
              <button
                type="button"
                onclick={() => {
                  featuresStore.setLyricsRomanized(true);
                  closeMenu();
                }}
                class="ak-menu-row"
              >
                <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                  {#if featuresStore.showRomanized}<WaveIcon name="check" size={12} />{/if}
                </span>
                <span class="min-w-0 flex-1 truncate">On</span>
              </button>
            </div>
          </div>
        {/if}
      </div>

      <!-- Translation -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('translation')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'translation'}
          onclick={() => openSubmenuNow('translation')}
          class="ak-menu-row"
        >
          <WaveIcon name="localeLanguage" size={15} class={featuresStore.lyricsTranslationLang !== 'off' ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Translation</span>
          <span class="text-[12px] {featuresStore.lyricsTranslationLang !== 'off' ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{translationLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'translation'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[208px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              <div class="flyout-scroll max-h-[332px] overflow-y-auto">
                {#each LYRICS_TRANSLATION_OPTIONS as opt (opt.id)}
                  <button
                    type="button"
                    onclick={() => {
                      featuresStore.setLyricsTranslationLang(opt.id);
                      closeMenu();
                    }}
                    class="ak-menu-row"
                  >
                    <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                      {#if featuresStore.lyricsTranslationLang === opt.id}<WaveIcon name="check" size={12} />{/if}
                    </span>
                    <span class="min-w-0 flex-1 truncate">{opt.label}</span>
                  </button>
                {/each}
              </div>
            </div>
          </div>
        {/if}
      </div>

      <!-- Text size -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('textSize')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'textSize'}
          onclick={() => openSubmenuNow('textSize')}
          class="ak-menu-row"
        >
          <WaveIcon name="fontSize" size={15} class={Math.abs(featuresStore.lyricsFontScale - 1.0) > 0.05 ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Text size</span>
          <span class="text-[12px] {Math.abs(featuresStore.lyricsFontScale - 1.0) > 0.05 ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{textScaleLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'textSize'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[196px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              {#each LYRICS_TEXT_SCALES as item (item.scale)}
                <button
                  type="button"
                  onclick={() => {
                    featuresStore.setLyricsTextScale(item.scale);
                    closeMenu();
                  }}
                  class="ak-menu-row"
                >
                  <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                    {#if Math.abs(featuresStore.lyricsFontScale - item.scale) < 0.05}<WaveIcon name="check" size={12} />{/if}
                  </span>
                  <span class="min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <!-- Animation style -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('animation')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'animation'}
          onclick={() => openSubmenuNow('animation')}
          class="ak-menu-row"
        >
          <WaveIcon name="brush" size={15} class="text-[var(--ak-text-secondary)]" />
          <span class="min-w-0 flex-1 truncate font-medium">Animation style</span>
          <span class="text-[12px] text-[var(--ak-text-tertiary)]">{animationLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'animation'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[216px] pr-2.5"
          >
            <div class="ak-flyout-surface max-h-[340px] overflow-y-auto">
              {#each LYRICS_ANIMATION_OPTIONS as anim (anim.id)}
                <button
                  type="button"
                  onclick={() => {
                    featuresStore.setLyricsAnimation(anim.id);
                    closeMenu();
                  }}
                  class="ak-menu-row"
                >
                  <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                    {#if featuresStore.lyricsAnimation === anim.id}<WaveIcon name="check" size={12} />{/if}
                  </span>
                  <span class="min-w-0 flex-1 truncate">{anim.label}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <div class="ak-menu-sep"></div>

      <!-- Lyric font (Verci-style "Make it yours") -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('font')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'font'}
          onclick={() => openSubmenuNow('font')}
          class="ak-menu-row"
        >
          <WaveIcon name="fontSize" size={15} class={settingsStore.lyricsFont ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Lyric font</span>
          <span class="max-w-[116px] truncate text-[12px] {settingsStore.lyricsFont ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{lyricFontLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'font'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[204px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              <div class="flyout-scroll max-h-[332px] overflow-y-auto">
                {#each LYRIC_FONT_OPTIONS as f (f.value)}
                  <button
                    type="button"
                    onclick={() => {
                      settingsStore.lyricsFont = f.value;
                      settingsStore.saveStringPref('ak_lyrics_font', f.value);
                      closeMenu();
                    }}
                    class="ak-menu-row"
                    style={f.value ? `font-family: ${f.value}` : ''}
                  >
                    <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                      {#if settingsStore.lyricsFont === f.value}<WaveIcon name="check" size={12} />{/if}
                    </span>
                    <span class="min-w-0 flex-1 truncate">{f.label}</span>
                  </button>
                {/each}
              </div>
            </div>
          </div>
        {/if}
      </div>

      <!-- Lyric colour (Verci-style: manual hex or match-the-album) -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('lyricColor')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'lyricColor'}
          onclick={() => openSubmenuNow('lyricColor')}
          class="ak-menu-row"
        >
          <WaveIcon name="brush" size={15} class={settingsStore.lyricsColor !== 'album' ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Lyric colour</span>
          <span class="max-w-[116px] truncate text-[12px] {settingsStore.lyricsColor !== 'album' ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">{lyricColorLabel}</span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'lyricColor'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[212px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              {#each LYRIC_COLOR_OPTIONS as c (c.value)}
                <button
                  type="button"
                  onclick={() => {
                    settingsStore.lyricsColor = c.value;
                    settingsStore.saveStringPref('ak_lyrics_color', c.value);
                    closeMenu();
                  }}
                  class="ak-menu-row"
                >
                  <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                    {#if settingsStore.lyricsColor === c.value}<WaveIcon name="check" size={12} />{/if}
                  </span>
                  {#if c.value !== 'album' && c.value !== 'accent'}
                    <span class="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25" style="background: {c.value}"></span>
                  {/if}
                  <span class="min-w-0 flex-1 truncate">{c.label}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <div class="ak-menu-sep"></div>

      <!-- 3. View toggles: one row of tiles instead of a row each -->
      {#snippet tile(icon: WaveIconName, label: string, on: boolean, title: string, onclick: () => void, disabled = false)}
        <button
          type="button"
          onpointerenter={scheduleCloseSubmenu}
          {onclick}
          {disabled}
          aria-pressed={on}
          aria-label={title}
          use:waveTooltip={title}
          class="np-tile"
          data-on={on}
        >
          <WaveIcon name={icon} size={16} />
          <span>{label}</span>
        </button>
      {/snippet}
      <div class="np-tiles" role="group" aria-label="View">
        {#if onToggleLyrics}
          {@render tile('lyrics', 'Lyrics', lyricsVisible, lyricsVisible ? 'Hide lyrics' : 'Show lyrics', () => onToggleLyrics?.())}
        {/if}
        {#if onToggleFocus}
          {@render tile(focusMode ? 'miniContract' : 'expand', 'Focus', focusMode, focusMode ? 'Focus on lyrics: on' : 'Focus on lyrics: off', () => onToggleFocus?.())}
        {/if}
        {#if showAmbientToggle && onToggleAmbient}
          {@render tile('visualizer', 'Ambient', ambientEnabled, ambientEnabled ? 'Ambient: on' : 'Ambient: off', () => onToggleAmbient?.())}
        {/if}
        {@render tile('sparkles', 'Motion', settingsStore.canvasEnabled, settingsStore.canvasEnabled ? 'Animated artwork: on' : 'Animated artwork: off', () => {
          const next = !settingsStore.canvasEnabled;
          settingsStore.canvasEnabled = next;
          settingsStore.saveBoolPref('ak_canvas_enabled', next);
        })}
        {@render tile(
          'video',
          'Video',
          musicVideoStore.enabled && musicVideoStore.hasVideo,
          videoTileTitle,
          () => musicVideoStore.toggleVideo(),
          settingsStore.musicVideoEnabled && musicVideoStore.resolved && !musicVideoStore.hasVideo
        )}
        {@render tile('visualizer', 'Glow', settingsStore.beatGlowEnabled, settingsStore.beatGlowEnabled ? 'Beat Glow: edge lighting reacts to the beat' : 'Beat Glow: off', () => {
          const next = !settingsStore.beatGlowEnabled;
          settingsStore.beatGlowEnabled = next;
          settingsStore.saveBoolPref('ak_beat_glow_enabled', next);
        })}
      </div>

      <!-- Video quality -->
      <div
        role="presentation"
        class="relative"
        onpointerenter={() => hoverSubmenu('videoQuality')}
        onpointerleave={scheduleCloseSubmenu}
      >
        <button
          type="button"
          data-highlighted={activeSubmenu === 'videoQuality'}
          onclick={() => openSubmenuNow('videoQuality')}
          class="ak-menu-row"
        >
          <WaveIcon name="gauge" size={15} class={musicVideoStore.selectedHeight !== null ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'} />
          <span class="min-w-0 flex-1 truncate font-medium">Video quality</span>
          <span class="max-w-[116px] truncate text-[12px] {musicVideoStore.selectedHeight !== null ? 'font-semibold text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-tertiary)]'}">
            {musicVideoStore.hasVideo ? musicVideoStore.activeQualityLabel : formatVideoQualityLabel(settingsStore.videoQuality)}
          </span>
          <WaveIcon name="chevronRight" size={12} class="text-[var(--ak-text-tertiary)]" />
        </button>

        {#if activeSubmenu === 'videoQuality'}
          <div
            role="menu"
            tabindex="-1"
            use:clampSubmenu
            onpointerenter={clearTimers}
            onpointerleave={scheduleCloseSubmenu}
            class="absolute top-[-4px] right-full z-50 w-[224px] pr-2.5"
          >
            <div class="ak-flyout-surface">
              <div class="flyout-scroll max-h-[340px] overflow-y-auto">
                {#if musicVideoStore.hasVideo}
                  <button
                    type="button"
                    onclick={() => {
                      musicVideoStore.selectQuality(null);
                      closeMenu();
                    }}
                    class="ak-menu-row"
                  >
                    <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                      {#if musicVideoStore.selectedHeight === null}<WaveIcon name="check" size={12} />{/if}
                    </span>
                    <span class="min-w-0 flex-1 truncate">Auto ({formatVideoQualityLabel(settingsStore.videoQuality)})</span>
                  </button>
                  <div class="ak-menu-sep"></div>
                  {#each musicVideoStore.streams as stream (stream.url)}
                    {@const active = musicVideoStore.selectedHeight !== null && musicVideoStore.activeStream?.height === stream.height}
                    <button
                      type="button"
                      onclick={() => {
                        musicVideoStore.selectQuality(stream.height);
                        closeMenu();
                      }}
                      class="ak-menu-row"
                    >
                      <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                        {#if active}<WaveIcon name="check" size={12} />{/if}
                      </span>
                      <span class="min-w-0 flex-1 truncate">{formatVideoQualityLabel(stream.height)}</span>
                    </button>
                  {/each}
                {:else}
                  {#each VIDEO_QUALITY_OPTIONS as opt (opt.value)}
                    {@const active = settingsStore.videoQuality === opt.value}
                    <button
                      type="button"
                      onclick={() => {
                        settingsStore.videoQuality = opt.value;
                        settingsStore.saveIntPref('ak_video_quality', opt.value);
                        closeMenu();
                      }}
                      class="ak-menu-row"
                    >
                      <span class="flex w-[13px] shrink-0 items-center justify-center text-[var(--ak-accent-ink)]">
                        {#if active}<WaveIcon name="check" size={12} />{/if}
                      </span>
                      <span class="min-w-0 flex-1 truncate">{opt.label}</span>
                    </button>
                  {/each}
                {/if}
              </div>
            </div>
          </div>
        {/if}
      </div>

      <div class="ak-menu-sep"></div>

      <!-- 4. Inline NOW PLAYING STYLE segmented control -->
      <div
        role="presentation"
        onpointerenter={scheduleCloseSubmenu}
        class="px-2.5 pt-0.5 pb-1.5"
      >
        <div aria-label="Now playing style" role="group" class="grid grid-cols-4 gap-0.5 rounded-[8px] border border-white/10 bg-white/8 p-[3px]">
          {#each NOW_PLAYING_STYLES as style (style.id)}
            {@const selected = settingsStore.nowPlayingStyle === style.id}
            <button
              type="button"
              onclick={() => selectStyle(style.id)}
              class="cursor-pointer rounded-[6px] py-1.5 text-center text-[11.5px] transition {selected
                ? 'border border-[var(--ak-accent)]/50 bg-white/16 font-semibold text-[var(--ak-text-primary)]'
                : 'border border-transparent font-normal text-[var(--ak-text-secondary)] hover:text-[var(--ak-text-primary)]'}"
            >
              {style.label}
            </button>
          {/each}
        </div>
      </div>

      <!-- 5. Player status diagnostics (Verci-style: "No lyrics? Now you can see why") -->
      <div role="presentation" onpointerenter={scheduleCloseSubmenu} class="px-1 pt-0.5 pb-1">
        <button
          type="button"
          onclick={() => {
            statusOpen = true;
            closeMenu();
          }}
          class="ak-menu-row"
        >
          <WaveIcon name="gauge" size={15} class="text-[var(--ak-text-secondary)]" />
          <span class="min-w-0 flex-1 truncate font-medium">Player status</span>
          <span class="text-[12px] text-[var(--ak-text-tertiary)]">Diagnostics</span>
        </button>
      </div>
    </div>
  </div>
</div>

<PlayerStatusPanel open={statusOpen} onClose={() => (statusOpen = false)} />

<LyricsShareCard
  open={shareLines !== null}
  lines={shareLines ?? []}
  onClose={() => (shareLines = null)}
/>

<style>
  /* Matches _QuickActionButton & _CircularIconButton in now_playing_overflow_menu.dart */
  .np-quick-btn {
    display: flex;
    width: 32px;
    height: 32px;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06);
    color: var(--ak-text-secondary);
    cursor: pointer;
    transition:
      background-color 110ms var(--ease-native),
      border-color 110ms var(--ease-native),
      color 110ms var(--ease-native);
  }

  .np-quick-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--ak-text-primary);
  }

  .np-quick-btn[data-active="true"] {
    border-color: color-mix(in srgb, var(--ak-accent) 45%, transparent);
    background: color-mix(in srgb, var(--ak-accent) 16%, transparent);
    color: var(--ak-accent-ink);
  }

  .np-more-btn {
    display: flex;
    width: 32px;
    height: 32px;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: var(--ak-text-secondary);
    cursor: pointer;
    transition:
      background-color 110ms var(--ease-native),
      color 110ms var(--ease-native);
  }

  .np-more-btn:hover {
    background: rgba(255, 255, 255, 0.16);
    color: var(--ak-text-primary);
  }

  /* View toggles: icon tiles in one row, accent when on. */
  .np-tiles {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 4px;
    padding: 2px 6px 4px;
  }
  .np-tile {
    display: flex;
    height: 48px;
    min-width: 0;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    border-radius: 10px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.05);
    color: var(--ak-text-secondary);
    font-size: 10.5px;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color 110ms var(--ease-native),
      border-color 110ms var(--ease-native),
      color 110ms var(--ease-native);
  }
  .np-tile span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .np-tile:hover:enabled {
    background: rgba(255, 255, 255, 0.1);
    color: var(--ak-text-primary);
  }
  .np-tile[data-on="true"] {
    border-color: color-mix(in srgb, var(--ak-accent) 45%, transparent);
    background: color-mix(in srgb, var(--ak-accent) 16%, transparent);
    color: var(--ak-accent-ink);
    font-weight: 600;
  }
  .np-tile:disabled {
    cursor: default;
    opacity: 0.45;
  }
  .np-share-btn {
    display: flex;
    width: 30px;
    height: 30px;
    flex: none;
    align-items: center;
    justify-content: center;
    border-radius: 9px;
    color: var(--ak-text-secondary);
    cursor: pointer;
  }
  .np-share-btn:hover {
    background: var(--ak-wash-hover);
    color: var(--ak-text-primary);
  }

  .flyout-scroll::-webkit-scrollbar {
    display: none;
  }

  .flyout-scroll {
    scrollbar-width: none;
  }
</style>
