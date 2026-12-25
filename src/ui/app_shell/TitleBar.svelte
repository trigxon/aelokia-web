<script lang="ts">
  import { dismissDialogOnBackdrop, dismissFlyout } from '$src/app/accessibility';
  import { router } from '$src/app/router.svelte';
  import { t, tFmt } from '$src/core/l10n/appLocalizations.svelte';
  import { untrack } from 'svelte';
  import { windowState } from '$src/app/window.svelte';
  import { ipcInvoke, isTauriRuntime } from '$src/lib/ipc';
  import { libraryStore } from '$src/state/library.svelte';
  import { settingsStore } from '$src/state/settings.svelte';
  import type { SearchResult, Track } from '$src/state/types';
  import Artwork from '$src/ui/components/Artwork.svelte';
  import Buttons from '$src/ui/components/Buttons.svelte';
  import Input from '$src/ui/components/Input.svelte';
  import ProfileAvatar from '$src/ui/components/ProfileAvatar.svelte';
  import { contextMenu } from '$src/ui/components/contextMenuState.svelte';
  import { waveTooltip } from '$src/ui/components/tooltip';
  import { fetchSearchResults, fetchSuggestions, lookupPopularity, openSearchResult, rememberSearchResults, searchMatches, searchResultDetails, type SearchResults } from '$src/ui/search/searchResults';
  import { GUESS_CONFIG } from '$src/ui/search/ranking.config';
  import { didYouMean, highlightRange, scoreGuess, type GuessCandidate } from '$src/ui/search/guessSearch';
  import { notifySearchQuery } from '$src/app/titleService';
  import { prefetchOnHover, prefetchTrack, prefetchTopResults } from '$src/app/playbackPrefetch';
  import WaveHaze from '$src/ui/theme/WaveHaze.svelte';
  import BrandIcon from '$src/ui/theme/BrandIcon.svelte';
  import WaveIcon from '$src/ui/theme/WaveIcon.svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { detectHostPlatform } from '$src/features/audio_output/platformAudio';

  // macOS keeps native traffic lights (titleBarStyle Overlay, tauri.macos.conf.json):
  // clear their corner (they end around x=74) and skip our own trio.
  const isMac = detectHostPlatform() === 'macos';
  let shortcutMod = $derived(settingsStore.platform === 'macos' ? 'Cmd' : 'Ctrl');

  const appWindow = isTauriRuntime() ? getCurrentWindow() : null;

  // Windows 11 Snap Layouts: resting on maximize opens the flyout (the backend sends Win+Z),
  // after about the shell's own hover delay.
  let snapTimer: ReturnType<typeof setTimeout> | undefined;
  function armSnapLayouts() {
    clearTimeout(snapTimer);
    if (!appWindow || detectHostPlatform() !== 'windows') return;
    snapTimer = setTimeout(() => void ipcInvoke('window_show_snap_layouts').catch(() => {}), 450);
  }
  function disarmSnapLayouts() {
    clearTimeout(snapTimer);
  }

  let searchQuery = $state('');
  let searchComposing = $state(false);
  let searchFocused = $state(false);
  let searchRoot = $state<HTMLDivElement>();
  let selectedKey = $state<string | null>(null);
  let menuOpen = $state(false);
  let profileMenuOpen = $state(false);
  let nameModalOpen = $state(false);
  let nameDraft = $state('');
  let nameDialogEl = $state<HTMLDialogElement | null>(null);
  let avatarFileInput: HTMLInputElement | undefined = $state();

  let remoteSearch = $state<{ query: string; results: SearchResults } | null>(null);
  const queryLru = new Map<string, SearchResults>();
  let pendingSearch: { query: string; promise: Promise<SearchResults> } | null = null;
  let submitRevision = 0;

  // Part C (C2 + B4): when search results render, warm the top 3 streams;
  // when the top guess suggestion has been stable ~200 ms, pre-resolve it so
  // Enter-to-play is instant. Both are side-effects over the derived hits —
  // hence a dedicated effect keyed on the query, not inside searchHits.
  let prefetchStableFor = $state('');
  let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    const query = searchQuery.trim();
    const results = remoteSearch;
    // Search results landed → warm the top 3 playable rows.
    if (results?.query === query) {
      prefetchTopResults((results.results.tracks ?? []).slice(0, 3));
    }
    // Top suggestion stable → pre-resolve it (Enter plays instantly).
    if (prefetchTimer) clearTimeout(prefetchTimer);
    if (query && query === prefetchStableFor) {
      const topTrack = matches.find((m) => m.kind === 'track')?.item as Track | undefined;
      if (topTrack) prefetchTrack(topTrack);
    } else {
      prefetchTimer = setTimeout(() => {
        prefetchStableFor = query;
        const topTrack = matches.find((m) => m.kind === 'track')?.item as Track | undefined;
        if (topTrack) prefetchTrack(topTrack);
      }, GUESS_CONFIG.STABLE_MS);
    }
  });

  function requestSearch(query: string): Promise<SearchResults> {
    const cached = queryLru.get(query);
    if (cached) {
      queryLru.delete(query);
      queryLru.set(query, cached);
      remoteSearch = { query, results: cached };
      return Promise.resolve(cached);
    }
    if (pendingSearch?.query === query) return pendingSearch.promise;

    const promise = fetchSearchResults(query, { tracks: 6, albums: 4, artists: 5 }).then((results) => {
      if (queryLru.size >= 64) {
        const oldest = queryLru.keys().next().value;
        if (oldest !== undefined) queryLru.delete(oldest);
      }
      queryLru.set(query, results);
      if (pendingSearch?.promise === promise) {
        pendingSearch = null;
        if (searchQuery.trim() === query) {
          rememberSearchResults(results);
          remoteSearch = { query, results };
        }
      }
      return results;
    });
    pendingSearch = { query, promise };
    return promise;
  }

  // Keep the box showing the query of the results page (genre tiles and history open it too).
  $effect(() => {
    if (!router.matches('/search') || searchComposing) return;
    const routed = decodeURIComponent(router.segment(1));
    if (routed && routed !== untrack(() => searchQuery.trim())) searchQuery = routed;
  });

  $effect(() => {
    const query = searchQuery.trim();
    selectedKey = null;
    if (searchComposing || !query || !isTauriRuntime()) return;
    const timer = setTimeout(() => void requestSearch(query), 120);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    if (!nameDialogEl) return;
    if (nameModalOpen && !nameDialogEl.open) nameDialogEl.showModal();
    else if (!nameModalOpen && nameDialogEl.open) nameDialogEl.close();
  });

  let displayName = $derived(
    settingsStore.displayName.trim() ||
      settingsStore.ytAccountName.trim() ||
      settingsStore.ytAccountEmail.trim()
  );
  let avatarSrc = $derived(
    settingsStore.profilePictureUrl.trim() || settingsStore.ytAccountAvatar.trim()
  );
  let initialLetter = $derived(displayName ? displayName[0].toUpperCase() : '');
  let showSearchSuggestions = $derived(
    searchFocused && Boolean(searchQuery.trim() || libraryStore.searchHistory.length)
  );

  // Live autocomplete suggestions (Audius) blended with local history, shown above result rows.
  // Part B: suggestions now also run on the WEB build — the isTauriRuntime()
  // gate was a bug (the webshim ipc layer serves these same commands on web).
  let suggestionTexts = $state<string[]>([]);
  $effect(() => {
    const query = searchQuery.trim();
    // Smart realtime title (Part F): feed the live query; debounce internal.
    notifySearchQuery(query);
    if (searchComposing || !searchFocused || query.length < 2) {
      suggestionTexts = [];
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      void fetchSuggestions(query).then((list) => {
        if (current) suggestionTexts = list.slice(0, 4);
      });
    }, GUESS_CONFIG.DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  interface SearchHit {
    key: string;
    kind: 'recent' | 'track' | 'album' | 'artist' | 'seeAll' | 'suggest';
    label: string;
    sub: string;
    art?: string;
    track?: Track;
    /** Part B: strongest prediction marker ("Most likely"). */
    mostLikely?: boolean;
    /** Part B: matched-substring ranges highlighted with the existing accent. */
    ranges?: Array<[number, number]>;
    onSelect: () => void;
  }

  /** Popularity side-channel accessor shared by guess scoring (B2). */
  function guessPopularityOf(videoId: string): number {
    return lookupPopularity(videoId);
  }

  /**
   * Part B highlight: label parts for the matched substring (accent color).
   * Consumed by the hitLabel snippet declared in the template.
   */
  function hitLabelParts(label: string, ranges: Array<[number, number]>): Array<{ text: string; hl: boolean }> {
    const parts: Array<{ text: string; hl: boolean }> = [];
    let cursor = 0;
    const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
    for (const [start, end] of sorted) {
      if (start < cursor || start >= end) continue;
      if (start > cursor) parts.push({ text: label.slice(cursor, start), hl: false });
      parts.push({ text: label.slice(start, end), hl: true });
      cursor = end;
    }
    if (cursor < label.length) parts.push({ text: label.slice(cursor), hl: false });
    return parts;
  }

  let matches = $derived(searchMatches(
    searchQuery,
    remoteSearch?.query === searchQuery.trim() ? remoteSearch.results : undefined,
  ));

  function resultHit(result: SearchResult, query = ''): SearchHit {
    return {
      key: `${result.kind}:${result.item.id}`,
      kind: result.kind,
      ...searchResultDetails(result),
      track: result.kind === 'track' ? result.item : undefined,
      onSelect: () => {
        closeSearch();
        openSearchResult(result, query);
      },
    };
  }

  let searchHits = $derived.by<SearchHit[]>(() => {
    const query = searchQuery.trim();
    if (!query) {
      return libraryStore.searchHistory.slice(0, 4).map((item) => item.kind !== 'query' ? resultHit(item) : ({
        key: item.key,
        kind: 'recent',
        label: item.query,
        sub: t('searchRecentShort', 'Recent'),
        onSelect: () => {
          searchQuery = item.query;
          openSearch(item.query);
        },
      }));
    }

    // Autocomplete suggestions first (like YTM's suggestion list above results),
    // now guess-scored (B2): confidence × popularity, top-first, with the
    // "Most likely" marker on the strongest prediction.
    const typed = query.toLowerCase();
    const seenSug = new Set<string>([typed]);
    const scored = suggestionTexts
      .filter((s) => {
        const k = s.toLowerCase();
        return k !== typed && !seenSug.has(k) && (seenSug.add(k), true);
      })
      .map((s) => scoreGuess(query, { label: s, kind: 'suggest' }, (id) => guessPopularityOf(id)))
      .sort((a, b) => b.guessScore - a.guessScore);
    const suggestionHits: SearchHit[] = scored.slice(0, 4).map((g, i) => ({
      key: `suggest:${g.label}`,
      kind: 'suggest' as const,
      label: g.label,
      sub: t('searchSuggestionSub', 'Search suggestion'),
      mostLikely: i === 0 && g.confidence >= 0.8,
      ranges: highlightRange(query, g.label),
      onSelect: () => {
        searchQuery = g.label;
        openSearch(g.label);
      },
    }));

    // "Did you mean" correction (B3): a near-miss query against a strong
    // candidate surfaces a correction row above suggestions.
    const resultCandidates: GuessCandidate[] = matches
      .slice(0, 6)
      .map((m) => m.kind === 'track'
        ? { label: m.item.title, artist: m.item.artist, videoId: m.item.videoId, kind: 'track' as const }
        : m.kind === 'artist'
          ? { label: m.item.name, kind: 'artist' as const }
          : { label: m.item.title, artist: (m.item as { artist?: string }).artist, kind: 'album' as const });
    const scoredResults = resultCandidates.map((c) =>
      scoreGuess(query, c, (id) => guessPopularityOf(id)));
    const correction = didYouMean(query, scoredResults);

    const limits = { track: 2, album: 1, artist: 1 };
    const hits: SearchHit[] = [];
    for (const match of matches) {
      if (limits[match.kind] === 0) continue;
      limits[match.kind] -= 1;
      const hit = resultHit(match, query);
      hit.ranges = match.kind === 'track'
        ? highlightRange(query, (match.item as { title: string }).title)
        : match.kind === 'artist'
          ? highlightRange(query, (match.item as { name: string }).name)
          : highlightRange(query, (match.item as { title: string }).title);
      if (match.kind === 'track') {
        hit.mostLikely = !correction && scoredResults[0]?.label === (match.item as { title: string }).title
          && (scoredResults[0]?.confidence ?? 0) >= 0.8;
      }
      hits.push(hit);
    }
    hits.push({
      key: 'all',
      kind: 'seeAll',
      label: tFmt('searchSeeAllFor', { query }, `See all results for “${query}”`),
      sub: t('searchOpenPage', 'Open Search page'),
      onSelect: () => openSearch(query),
    });
    const correctionHit: SearchHit[] = correction ? [{
      key: `dym:${correction}`,
      kind: 'didyoumean' as 'suggest',
      label: correction,
      sub: t('searchDidYouMean', 'Did you mean'),
      onSelect: () => {
        searchQuery = correction;
        openSearch(correction);
      },
    }] : [];
    return [...correctionHit, ...suggestionHits, ...hits];
  });

  function closeSearch() {
    submitRevision += 1;
    searchFocused = false;
    selectedKey = null;
  }

  function isInsideSearch(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(searchRoot?.contains(target) || (
      contextMenu.open && target.closest('[data-ak="context-menu"]')
    ));
  }

  function dismissSearchOutside(event: Event) {
    if (searchFocused && !isInsideSearch(event.target)) closeSearch();
  }

  function focusSearchButton(event: MouseEvent) {
    if (event.button !== 0) return;
    // WebKit on macOS doesn't focus clicked buttons. Keep focus inside search so
    // focusout doesn't make the dropdown inert before the click can select a result.
    event.preventDefault();
    (event.currentTarget as HTMLButtonElement).focus();
  }

  function openSearchTrackMenu(event: MouseEvent, track: Track) {
    submitRevision += 1;
    contextMenu.showForTrack(event, track);
  }

  function submitSearch(event: SubmitEvent) {
    event.preventDefault();
    if (searchComposing) return;
    const selected = searchFocused && searchHits.find((hit) => hit.key === selectedKey);
    if (selected) {
      selected.onSelect();
      return;
    }
    // Enter always shows the results page (like YouTube Music); it never jumps to an artist.
    const query = searchQuery.trim();
    if (query) void libraryStore.recordSearchQuery(query);
    openSearch(query);
  }

  function onSearchKeyDown(event: KeyboardEvent) {
    if (searchComposing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      closeSearch();
      (event.currentTarget as HTMLInputElement).blur();
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || searchHits.length === 0) return;
    event.preventDefault();
    searchFocused = true;
    const index = searchHits.findIndex((hit) => hit.key === selectedKey);
    const next = event.key === 'ArrowDown'
      ? Math.min(searchHits.length - 1, index + 1)
      : Math.max(-1, index - 1);
    selectedKey = searchHits[next]?.key ?? null;
  }

  function openSearch(query: string) {
    const trimmed = query.trim();
    closeSearch();
    router.navigate(trimmed ? `/search/${encodeURIComponent(trimmed)}` : '/search');
  }
  function openExternal(url: string) {
    openUrl(url);
  }

  function openNameEditor() {
    profileMenuOpen = false;
    nameDraft = settingsStore.displayName;
    nameModalOpen = true;
  }

  function saveDisplayName(value: string) {
    const clean = value.trim();
    settingsStore.displayName = clean;
    settingsStore.saveStringPref('ak_display_name', clean);
    nameModalOpen = false;
  }

  function removeProfilePicture() {
    profileMenuOpen = false;
    settingsStore.profilePicturePath = '';
    settingsStore.profilePictureUrl = '';
    settingsStore.saveStringPref('ak_profile_picture_path', '');
  }

  async function onPickAvatarFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    profileMenuOpen = false;
    if (!file) return;

    const dataUrl = await new Promise<string>((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const minDim = Math.min(img.width, img.height);
          const sx = (img.width - minDim) / 2;
          const sy = (img.height - minDim) / 2;
          ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.88));
        } else {
          resolve('');
        }
        URL.revokeObjectURL(objUrl);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve('');
      };
      img.src = objUrl;
    });

    if (dataUrl) {
      settingsStore.profilePicturePath = dataUrl;
      settingsStore.profilePictureUrl = dataUrl;
      settingsStore.saveStringPref('ak_profile_picture_path', dataUrl);
    }
  }
</script>

<svelte:window onpointerdown={dismissSearchOutside} onfocusin={dismissSearchOutside} />

<WaveHaze
  level="l1"
  enableBlur={false}
  dataAk="title-bar"
  class="relative z-30 flex-none"
>
  <div class="title-bar" data-tauri-drag-region>
    <div class="flex items-center gap-0.5 pl-1.5" style:padding-left={isMac ? '84px' : undefined}>
      {#if !isMac}
        <button
          type="button"
          onclick={() => router.navigate('/home')}
          use:waveTooltip={'AELOKIA — Home'}
          aria-label="AELOKIA home"
          class="bar-btn brand-home"
        >
          <BrandIcon name="aelokia" size={26} />
        </button>
      {/if}
      <button
        type="button"
        onclick={() => windowState.toggleRail()}
        use:waveTooltip={'Toggle navigation'}
        aria-label="Toggle navigation"
        aria-expanded={windowState.railExpanded}
        class="bar-btn"
      >
        <WaveIcon name="panelLeft" size={15} />
      </button>
      <button
        type="button"
        disabled={!router.canGoBack}
        onclick={() => router.back()}
        use:waveTooltip={'Back'}
        aria-label="Back"
        class="bar-btn"
      >
        <WaveIcon name="chevronLeft" size={15} />
      </button>
      <button
        type="button"
        disabled={!router.canGoForward}
        onclick={() => router.forward()}
        use:waveTooltip={'Forward'}
        aria-label="Forward"
        class="bar-btn"
      >
        <WaveIcon name="chevronRight" size={15} />
      </button>
    </div>

    <div
      bind:this={searchRoot}
      class="title-search-root relative ml-2"
      style:width="round(nearest, clamp(140px, 28vw, 300px), var(--ak-px-step, 1px))"
      role="search"
      onfocusin={() => (searchFocused = true)}
      onfocusout={(event) => {
        if (!isInsideSearch(event.relatedTarget)) {
          closeSearch();
        }
      }}
    >
      <form onsubmit={submitSearch} class="relative flex items-center">
        <WaveIcon name="search" size={15} class="pointer-events-none absolute left-2 text-[var(--ak-text-tertiary)]" />
        <input
          type="search"
          data-ak="title-search"
          bind:value={searchQuery}
          oncompositionstart={() => (searchComposing = true)}
          oncompositionend={() => (searchComposing = false)}
          oninput={() => {
            submitRevision += 1;
            searchFocused = true;
          }}
          onkeydown={onSearchKeyDown}
          aria-label={t('searchBoxAria', 'Search songs, albums and artists')}
          placeholder={t('searchShort', 'Search')}
          class="ak-text-field title-search-input"
        />
        {#if searchQuery}
          <button
            type="button"
            onclick={() => (searchQuery = '')}
            aria-label={t('searchClear', 'Clear search')}
            class="absolute right-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[var(--ak-text-tertiary)] hover:text-[var(--ak-text-primary)]"
          >
            <WaveIcon name="close" size={10} />
          </button>
        {:else if !searchFocused}
          <span
            aria-hidden="true"
            class="pointer-events-none absolute right-2 text-[10px] font-medium tracking-[0.2px] text-[var(--ak-text-tertiary)]/70"
          >
            {shortcutMod} F
          </span>
        {/if}
      </form>

      <!-- Part B: matched-substring highlight — existing accent color, no new visual language. -->
      {#snippet hitLabel(hit)}
        {#if hit.ranges?.length}
          {@const parts = hitLabelParts(hit.label, hit.ranges)}
          {#each parts as part}
            {#if part.hl}<span class="text-[var(--ak-accent-ink)]">{part.text}</span>{:else}{part.text}{/if}
          {/each}
        {:else}
          {hit.label}
        {/if}
      {/snippet}
      <div
        data-open={showSearchSuggestions}
        inert={!showSearchSuggestions}
        class="ak-popover ak-flyout-surface absolute inset-x-0 top-full z-50 mt-1"
        style:--ak-popover-origin="top left"
      >
        {#each searchHits as hit (hit.key)}
          {@const track = hit.track}
          <div class="title-search-result-row" class:highlighted={selectedKey === hit.key}>
            <button
              type="button"
              data-search-result={hit.kind}
              onmousedown={focusSearchButton}
              onmouseenter={() => prefetchOnHover(hit.track ?? null)}
              ontouchstart={() => prefetchOnHover(hit.track ?? null)}
              onfocus={() => prefetchOnHover(hit.track ?? null)}
              onclick={hit.onSelect}
              oncontextmenu={(e) => track && openSearchTrackMenu(e, track)}
              class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[4px] px-1.5 py-1.5 text-left"
            >
              <span class="flex h-7 w-7 shrink-0 items-center justify-center">
                {#if hit.kind === 'recent'}
                  <WaveIcon name="history" size={15} class="text-[var(--ak-text-secondary)]" />
                {:else if hit.kind === 'seeAll' || hit.kind === 'suggest'}
                  <WaveIcon name="search" size={15} class="text-[var(--ak-text-secondary)]" />
                {:else}
                  <Artwork src={hit.art} label={hit.label} size={28} radius={8} circle={hit.kind === 'artist'} />
                {/if}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] leading-tight font-semibold text-[var(--ak-text-primary)]">{@render hitLabel(hit)}</span>
                <span class="mt-0.5 block truncate text-[11.5px] leading-tight text-[var(--ak-text-secondary)]">{hit.sub}{hit.mostLikely ? ` · ${t('searchMostLikely', 'Most likely')}` : ''}</span>
              </span>
            </button>
            {#if track}
              <button
                type="button"
                aria-label={`Options for ${track.title}`}
                aria-haspopup="menu"
                use:waveTooltip={'Track options'}
                onmousedown={focusSearchButton}
                onclick={(e) => openSearchTrackMenu(e, track)}
                oncontextmenu={(e) => openSearchTrackMenu(e, track)}
                class="bar-btn title-search-result-options"
              >
                <WaveIcon name="more" size={14} />
              </button>
            {/if}
          </div>
        {/each}
      </div>
    </div>

    <button
      type="button"
      onclick={() => (windowState.commandPaletteOpen = true)}
      use:waveTooltip={`Commands (${shortcutMod}+K)`}
      aria-label={`Commands (${shortcutMod}+K)`}
      class="bar-btn command-trigger ml-1 hidden sm:flex"
    >
      <WaveIcon name="command" size={15} />
    </button>

    <div
      class="h-full min-w-4 flex-1"
      role="presentation"
      data-tauri-drag-region
      ondblclick={() => void appWindow?.toggleMaximize()}
    ></div>

    <div class="flex items-center gap-1">
      <button
        type="button"
        onclick={() => openExternal('https://buymeacoffee.com/5073340abdw')}
        use:waveTooltip={'Support AELOKIA — Buy Me a Coffee'}
        aria-label="Support AELOKIA — Buy Me a Coffee"
        class="bar-btn"
      >
        <WaveIcon name="heart" size={15} />
      </button>

      <input
        bind:this={avatarFileInput}
        type="file"
        accept="image/*"
        class="hidden"
        onchange={(e) => void onPickAvatarFile(e)}
      />

      <div class="relative mx-0.5" use:dismissFlyout={{ open: profileMenuOpen, close: () => (profileMenuOpen = false) }}>
        <button
          type="button"
          onclick={() => (profileMenuOpen = !profileMenuOpen)}
          use:waveTooltip={displayName || (settingsStore.ytConnected ? 'YouTube Music connected' : 'YouTube & profile')}
          aria-label={displayName ? `Profile, ${displayName}` : 'YouTube & profile'}
          aria-expanded={profileMenuOpen}
          class="ak-press flex h-[32px] w-[32px] cursor-pointer items-center justify-center rounded-full p-[2px] hover:bg-[var(--ak-wash-hover)]"
        >
          <span class="flex h-[26px] w-[26px] items-center justify-center overflow-hidden rounded-full border border-[var(--ak-divider)] bg-[var(--ak-surface-raised)] text-[11px] font-semibold text-[var(--ak-text-primary)]">
            <ProfileAvatar src={avatarSrc} initial={initialLetter} />
          </span>
        </button>

        <div
          data-open={profileMenuOpen}
          inert={!profileMenuOpen}
          class="ak-popover ak-flyout-surface absolute top-9 right-0 z-50 w-[248px]"
        >
          <button
            type="button"
            onclick={openNameEditor}
            class="ak-menu-row"
          >
            <WaveIcon name="edit" size={15} class="text-[var(--ak-text-secondary)]" />
            <span class="min-w-0 flex-1 truncate">{settingsStore.displayName.trim() ? `Name: ${settingsStore.displayName.trim()}` : 'Set your name…'}</span>
          </button>
          <button
            type="button"
            onclick={() => avatarFileInput?.click()}
            class="ak-menu-row"
          >
            <WaveIcon name="photo" size={15} class="text-[var(--ak-text-secondary)]" />
            <span class="min-w-0 flex-1 truncate">{settingsStore.profilePictureUrl ? 'Change local picture…' : 'Choose local picture…'}</span>
          </button>
          {#if settingsStore.profilePictureUrl}
            <button
              type="button"
              onclick={removeProfilePicture}
              class="ak-menu-row"
            >
              <WaveIcon name="trash" size={15} class="text-[var(--ak-text-secondary)]" />
              <span class="min-w-0 flex-1 truncate">Remove local picture</span>
            </button>
          {/if}
          <div class="ak-menu-sep"></div>
          <button
            type="button"
            onclick={() => {
              profileMenuOpen = false;
              router.navigate('/settings/integrations');
            }}
            class="ak-menu-row"
          >
            <WaveIcon name="video" size={15} class="text-[var(--ak-text-secondary)]" />
            <span class="min-w-0 flex-1 truncate">
              {settingsStore.ytConnected
                ? settingsStore.ytAccountName
                  ? `YouTube: ${settingsStore.ytAccountName}`
                  : 'YouTube Music connected'
                : 'Connect YouTube Music'}
            </span>
          </button>
          <button
            type="button"
            onclick={() => openExternal('https://buymeacoffee.com/5073340abdw')}
            class="ak-menu-row sm:hidden"
            aria-label="Support AELOKIA — Buy Me a Coffee"
          >
            <WaveIcon name="heart" size={15} class="text-[var(--ak-text-secondary)]" />
            <span class="min-w-0 flex-1 truncate">Support AELOKIA</span>
          </button>
        </div>
      </div>

      <div class="relative" use:dismissFlyout={{ open: menuOpen, close: () => (menuOpen = false) }}>
        <button
          type="button"
          onclick={() => (menuOpen = !menuOpen)}
          use:waveTooltip={'Menu'}
          aria-label="Menu"
          aria-expanded={menuOpen}
          aria-controls="ak-app-menu"
          class="bar-btn"
        >
          <WaveIcon name="more" size={15} />
        </button>
        <div
          id="ak-app-menu"
          data-open={menuOpen}
          inert={!menuOpen}
          class="ak-popover ak-flyout-surface absolute top-9 right-0 z-50 w-[216px]"
        >
          <button
            type="button"
            onclick={() => {
              menuOpen = false;
              router.navigate('/search');
            }}
            class="ak-menu-row"
          >
            <WaveIcon name="search" size={15} />
            <span class="min-w-0 flex-1 truncate">Search</span>
            <span class="ak-menu-hint">{shortcutMod}+K</span>
          </button>
          <div class="ak-menu-sep"></div>
          <button
            type="button"
            onclick={() => {
              menuOpen = false;
              router.navigate('/history');
            }}
            class="ak-menu-row"
          >
            <WaveIcon name="history" size={15} />
            <span class="min-w-0 flex-1 truncate">History</span>
          </button>
          <button
            type="button"
            onclick={() => {
              menuOpen = false;
              router.navigate('/store');
            }}
            class="ak-menu-row"
          >
            <WaveIcon name="plugin" size={15} />
            <span class="min-w-0 flex-1 truncate">Plugins &amp; Themes</span>
          </button>
          <div class="ak-menu-sep"></div>
          <button
            type="button"
            onclick={() => {
              menuOpen = false;
              router.navigate('/settings');
            }}
            class="ak-menu-row"
          >
            <WaveIcon name="settings" size={15} />
            <span class="min-w-0 flex-1 truncate">Settings</span>
          </button>
        </div>
      </div>

      {#if appWindow && !isMac && !settingsStore.tilingWindowManager && settingsStore.platform !== 'web'}
        <div class="flex h-full items-center pl-0.5">
          <button
            type="button"
            onclick={() => appWindow.minimize()}
            use:waveTooltip={'Minimize'}
            aria-label="Minimize"
            class="win-btn"
          >
            <WaveIcon name="chromeMinimize" size={12} />
          </button>
          <button
            type="button"
            onclick={() => {
              disarmSnapLayouts();
              void appWindow.toggleMaximize();
            }}
            onpointerenter={armSnapLayouts}
            onpointerleave={disarmSnapLayouts}
            use:waveTooltip={windowState.isMaximized ? 'Restore' : 'Maximize'}
            aria-label={windowState.isMaximized ? 'Restore' : 'Maximize'}
            class="win-btn"
          >
            <WaveIcon name={windowState.isMaximized ? 'chromeRestore' : 'chromeMaximize'} size={12} />
          </button>
          <button
            type="button"
            onclick={() => appWindow.close()}
            use:waveTooltip={'Close'}
            aria-label="Close"
            class="win-btn danger"
          >
            <WaveIcon name="close" size={12} />
          </button>
        </div>
      {/if}
    </div>
  </div>
</WaveHaze>

<dialog
  bind:this={nameDialogEl}
  use:dismissDialogOnBackdrop={() => (nameModalOpen = false)}
  onclose={() => (nameModalOpen = false)}
  closedby="any"
  aria-labelledby="ak-name-dialog-title"
  class="w-full max-w-[380px]"
>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      saveDisplayName(nameDraft);
    }}
    class="space-y-4 p-5"
  >
    <h1 id="ak-name-dialog-title" class="text-[16px] font-bold">Your name</h1>
    <Input
      bind:value={nameDraft}
      autofocus
      placeholder="e.g. Ajisth (leave empty to use YouTube)"
    />
    <div class="flex items-center justify-end gap-2">
      {#if settingsStore.displayName}
        <Buttons variant="ghost" size="sm" onclick={() => saveDisplayName('')}>Clear</Buttons>
      {/if}
      <Buttons variant="secondary" size="sm" onclick={() => (nameModalOpen = false)}>Cancel</Buttons>
      <Buttons variant="primary" size="sm" type="submit">Save</Buttons>
    </div>
  </form>
</dialog>

<style>
  .title-bar {
    display: flex;
    height: var(--ak-titlebar-h, 44px);
    align-items: center;
    box-shadow: inset 0 -1px 0 0 var(--ak-divider);
    background: var(--ak-rail-translucent);
    /* Notch / home-indicator safe areas (iOS PWA, Android gesture nav). */
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
  }

  .brand-home {
    margin-right: 2px;
  }
  .brand-home :global(img), .brand-home :global(image) {
    filter: drop-shadow(0 0 10px rgba(139, 92, 240, 0.35));
  }
  .bar-btn {
    display: flex;
    width: 36px;
    height: 36px;
    flex: none;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
    color: var(--ak-text-secondary);
    cursor: pointer;
    transition:
      background-color var(--ak-motion-fast) ease,
      color var(--ak-motion-fast) ease,
      opacity var(--ak-motion-fast) ease;
  }

  .bar-btn:disabled {
    cursor: default;
    opacity: 0.35;
  }

  .bar-btn:not(:disabled):hover {
    background: var(--ak-wash-hover);
    color: var(--ak-text-primary);
  }

  .bar-btn:not(:disabled):active {
    background: var(--ak-wash-pressed);
    opacity: 0.85;
  }

  .title-search-result-row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: 8px;
    transition: background-color var(--ak-motion-fast) var(--ease-wave);
  }

  .title-search-result-row:hover {
    background: var(--ak-wash-hover);
  }

  .title-search-result-row.highlighted {
    background: var(--ak-wash-pressed);
  }

  .bar-btn.title-search-result-options {
    width: 28px;
    height: 28px;
    margin-inline-end: 2px;
    border-radius: 6px;
  }

  /* Look comes from the shared .ak-text-field (app.css); only size lives here. */
  .title-search-input {
    width: 100%;
    height: 30px;
    padding: 0 28px 0 32px;
    border-radius: 8px;
    font-size: 13px;
    /* iOS zooms the viewport when focusing inputs < 16px — opt out. */
    font-size: max(13px, 16px);
  }

  .win-btn {
    display: flex;
    width: 44px;
    height: var(--ak-titlebar-h, 44px);
    align-items: center;
    justify-content: center;
    color: var(--ak-text-secondary);
    cursor: pointer;
    transition: background-color 110ms ease, color 110ms ease;
  }

  .win-btn:hover {
    background: var(--ak-wash-hover);
    color: var(--ak-text-primary);
  }

  .win-btn.danger:hover {
    background: var(--ak-danger);
    color: #fff;
  }

  /* ─── Phones: keep brand + search + profile; collapse the rest ─── */
  @media (max-width: 700px) {
    /* Forward/back are system gestures on mobile; hide ours. */
    .bar-btn[aria-label='Back'],
    .bar-btn[aria-label='Forward'] {
      display: none;
    }
    /* Search takes the space the nav arrows gave up. */
    .title-search-root {
      width: auto !important;
      flex: 1 1 auto;
      min-width: 0;
    }
    /* Support button lives in the profile menu on phones. */
    .bar-btn[aria-label='Support AELOKIA — Buy Me a Coffee'],
    .command-trigger {
      display: none;
    }
  }
</style>
