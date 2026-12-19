<script lang="ts">
  import { onMount } from 'svelte';
  import { windowState } from '$src/app/window.svelte';
  import { isTauriRuntime } from '$src/lib/ipc';
  import { EQ_FREQUENCIES, featuresStore } from '$src/state/features.svelte';
  import Switch from '$src/ui/components/Switch.svelte';
  import WaveSlider from '$src/ui/components/WaveSlider.svelte';
  import { waveTooltip } from '$src/ui/components/tooltip';
  import { waveSmoothScroll } from '$src/ui/theme/smoothScroll';
  import WaveHaze from '$src/ui/theme/WaveHaze.svelte';
  import WaveIcon from '$src/ui/theme/WaveIcon.svelte';
  import AutoEqSection from './AutoEqSection.svelte';
  import EarCalibrationWizard from './EarCalibrationWizard.svelte';
  import EqPresets from './EqPresets.svelte';
  import { autoEqDb, logFrequencies, logX, sliderDb } from './eqResponse';

  interface Props {
    embedded?: boolean;
  }

  let { embedded = false }: Props = $props();
  let activeTab = $state<'eq' | 'calibration'>('eq');

  onMount(() => {
    if (!isTauriRuntime()) return;
    void featuresStore.refreshEqState();
  });

  function fmtFreq(hz: number): string {
    return hz >= 1000 ? `${hz / 1000}k` : String(hz);
  }

  const MAX_DB = 8;

  let isProcessing = $derived(featuresStore.eqEnabled);

  let statusSubtitle = $derived.by(() => {
    if (!isProcessing) return 'Off · audio passes through unchanged';
    const hp = featuresStore.autoeq?.name;
    return hp ? `${featuresStore.eqPreset} · ${hp}` : featuresStore.eqPreset;
  });

  function fmtDb(db: number): string {
    return `${db > 0 ? '+' : ''}${db.toFixed(1)}`;
  }

  // Response graph: 20 Hz - 20 kHz on a log axis in a 330x96 box.
  const CURVE_W = 330;
  const CURVE_H = 96;
  const FREQS = logFrequencies(96);
  const AXIS_HZ = [
    { hz: 50, label: '50' },
    { hz: 200, label: '200' },
    { hz: 1000, label: '1k' },
    { hz: 5000, label: '5k' },
    { hz: 15000, label: '15k' },
  ];

  let curve = $derived.by(() => {
    const bands = featuresStore.eqBands;
    const peq = featuresStore.autoeq;
    const correction = FREQS.map((f) => autoEqDb(peq, f));
    const total = FREQS.map((f, i) => sliderDb(bands, EQ_FREQUENCIES, f) + correction[i]);
    const loudest = Math.max(...total.map(Math.abs), ...correction.map(Math.abs));
    // Grow the scale in 4 dB steps so big AutoEq corrections stay on the graph.
    const scale = Math.max(MAX_DB, Math.ceil(loudest / 4) * 4);
    const y = (db: number) =>
      CURVE_H / 2 - (Math.max(-scale, Math.min(scale, db)) / scale) * CURVE_H * 0.42;
    const path = (vals: number[]) =>
      vals
        .map((v, i) => `${i ? 'L' : 'M'} ${(logX(FREQS[i]) * CURVE_W).toFixed(1)} ${y(v).toFixed(1)}`)
        .join(' ');
    const line = path(total);
    return {
      scale,
      line,
      fill: `${line} L ${CURVE_W} ${CURVE_H / 2} L 0 ${CURVE_H / 2} Z`,
      correction: peq ? path(correction) : '',
      guides: [y(scale / 2), y(-scale / 2)],
    };
  });
</script>

<WaveHaze
  level={embedded ? 'l1' : 'l2'}
  enableBlur={!embedded}
  panel={!embedded}
  dataAk="equalizer-panel"
  class={embedded
    ? 'flex w-full flex-col rounded-[14px] border border-[var(--ak-outline-soft)] bg-[var(--ak-surface)]'
    : 'flex h-full w-[min(390px,100vw)] shrink-0 flex-col border-l border-[var(--ak-divider)] bg-[var(--ak-panel-translucent)] shadow-[var(--ak-shadow-panel)]'}
>
  <!-- Header -->
  <div class="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-[var(--ak-divider)] px-4">
    <WaveIcon
      name="eq"
      size={18}
      class={isProcessing ? 'text-[var(--ak-accent-ink)]' : 'text-[var(--ak-text-secondary)]'}
    />
    <div class="min-w-0 flex-1">
      <h2 class="truncate text-[13.5px] font-semibold text-[var(--ak-text-primary)]">Equalizer</h2>
      <p class="truncate text-[11px] text-[var(--ak-text-secondary)]">{statusSubtitle}</p>
    </div>

    <Switch
      checked={featuresStore.eqEnabled}
      onchange={(v) => featuresStore.setEqEnabled(v)}
      label="Enable Equalizer"
    />

    {#if !embedded}
      <button
        type="button"
        use:waveTooltip={'Close panel'}
        onclick={() => windowState.closeRightPanel()}
        aria-label="Close equalizer"
        class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]"
      >
        <WaveIcon name="close" size={12} />
      </button>
    {/if}
  </div>

  <!-- Mode switcher -->
  <div class="grid shrink-0 grid-cols-2 gap-1 border-b border-[var(--ak-divider)] px-4 py-2">
    <button
      type="button"
      onclick={() => (activeTab = 'eq')}
      class="cursor-pointer rounded-[8px] py-1.5 text-[11.5px] font-semibold transition-colors {activeTab === 'eq'
        ? 'bg-[var(--ak-accent-soft)] text-[var(--ak-accent-ink)]'
        : 'text-[var(--ak-text-secondary)] hover:text-[var(--ak-text-primary)]'}"
    >
      15-Band EQ
    </button>
    <button
      type="button"
      onclick={() => (activeTab = 'calibration')}
      class="cursor-pointer rounded-[8px] py-1.5 text-[11.5px] font-semibold transition-colors {activeTab === 'calibration'
        ? 'bg-[var(--ak-accent-soft)] text-[var(--ak-accent-ink)]'
        : 'text-[var(--ak-text-secondary)] hover:text-[var(--ak-text-primary)]'}"
    >
      Ear Calibration
    </button>
  </div>

  {#if activeTab === 'calibration'}
    <EarCalibrationWizard onApplied={() => (activeTab = 'eq')} />
  {:else}
  <!-- Body -->
  <div use:waveSmoothScroll class="ak-scroll flex-1 space-y-4 px-4 py-4">
    <!-- Response graph -->
    <div
      class="rounded-[12px] border border-[var(--ak-outline-soft)] bg-[var(--ak-surface)] px-3 pt-2.5 pb-2 transition-opacity {isProcessing
        ? ''
        : 'opacity-55'}"
    >
      <div class="relative">
        <span class="absolute top-0 left-0 text-[9px] text-[var(--ak-text-tertiary)] tabular-nums">
          +{curve.scale} dB
        </span>
        <span class="absolute bottom-0 left-0 text-[9px] text-[var(--ak-text-tertiary)] tabular-nums">
          &minus;{curve.scale} dB
        </span>
        <svg
          viewBox="0 0 {CURVE_W} {CURVE_H}"
          preserveAspectRatio="none"
          class="h-[96px] w-full overflow-visible"
          role="img"
          aria-label="Equalizer frequency response"
        >
          <defs>
            <linearGradient id="ak-eq-curve-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--ak-accent-ink)" stop-opacity="0.22" />
              <stop offset="50%" stop-color="var(--ak-accent-ink)" stop-opacity="0.04" />
              <stop offset="100%" stop-color="var(--ak-accent-ink)" stop-opacity="0.22" />
            </linearGradient>
          </defs>
          {#each AXIS_HZ as tick (tick.hz)}
            <line
              x1={logX(tick.hz) * CURVE_W}
              x2={logX(tick.hz) * CURVE_W}
              y1="0"
              y2={CURVE_H}
              stroke="var(--ak-divider)"
              stroke-dasharray="2 4"
              vector-effect="non-scaling-stroke"
            />
          {/each}
          {#each curve.guides as gy, i (i)}
            <line
              x1="0"
              x2={CURVE_W}
              y1={gy}
              y2={gy}
              stroke="var(--ak-divider)"
              stroke-dasharray="2 4"
              vector-effect="non-scaling-stroke"
            />
          {/each}
          <line
            x1="0"
            x2={CURVE_W}
            y1={CURVE_H / 2}
            y2={CURVE_H / 2}
            stroke="var(--ak-outline)"
            vector-effect="non-scaling-stroke"
          />
          <path d={curve.fill} fill="url(#ak-eq-curve-grad)" />
          {#if curve.correction}
            <path
              d={curve.correction}
              fill="none"
              stroke="var(--ak-text-secondary)"
              stroke-width="1.25"
              stroke-dasharray="4 3"
              vector-effect="non-scaling-stroke"
            />
          {/if}
          <path
            d={curve.line}
            fill="none"
            stroke="var(--ak-accent-ink)"
            stroke-width="2"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div class="relative mt-1 h-3 text-[9px] text-[var(--ak-text-tertiary)] tabular-nums" aria-hidden="true">
        {#each AXIS_HZ as tick (tick.hz)}
          <span class="absolute -translate-x-1/2" style:left="{logX(tick.hz) * 100}%">{tick.label}</span>
        {/each}
      </div>
      {#if curve.correction}
        <div class="mt-1.5 flex items-center gap-3 text-[10.5px] text-[var(--ak-text-secondary)]">
          <span class="flex items-center gap-1.5">
            <span class="h-0.5 w-3.5 rounded-full bg-[var(--ak-accent-ink)]"></span>Total
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-3.5 border-t border-dashed border-[var(--ak-text-secondary)]"></span>Headphone correction
          </span>
        </div>
      {/if}
    </div>

    <AutoEqSection />

    <EqPresets />

    <!-- Bands -->
    <section>
      <div class="mb-2 flex items-center justify-between">
        <span class="text-[11px] font-semibold tracking-[0.6px] text-[var(--ak-text-tertiary)] uppercase">
          Bands
        </span>
        <button
          type="button"
          onclick={() => featuresStore.resetEq()}
          class="flex cursor-pointer items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]"
        >
          <WaveIcon name="refresh" size={11} />
          Reset to flat
        </button>
      </div>

      <div
        class="eq-bands-card rounded-[12px] border border-[var(--ak-outline-soft)] bg-[var(--ak-surface)] px-2 py-3 transition-opacity {isProcessing
          ? ''
          : 'opacity-55'}"
      >
        <div class="grid grid-cols-[20px_repeat(15,minmax(0,1fr))]">
          <!-- dB scale, aligned with the 140px faders -->
          <div class="flex flex-col" aria-hidden="true">
            <div class="h-5"></div>
            <div class="relative h-[140px] text-[9px] text-[var(--ak-text-tertiary)] tabular-nums">
              <span class="absolute top-0 left-0 -translate-y-1/2">+{MAX_DB}</span>
              <span class="absolute top-1/2 left-0 -translate-y-1/2">0</span>
              <span class="absolute bottom-0 left-0 translate-y-1/2">&minus;{MAX_DB}</span>
            </div>
          </div>

          {#each EQ_FREQUENCIES as hz, idx (hz)}
            {@const val = featuresStore.eqBands[idx] ?? 0}
            <div class="flex min-w-0 flex-col items-center">
              <span
                class="eq-band-val flex h-5 items-start text-[9.5px] font-semibold tabular-nums {val === 0
                  ? 'text-[var(--ak-text-tertiary)]'
                  : 'text-[var(--ak-text-primary)]'} {idx % 2 ? 'eq-band-val-odd' : ''}"
              >
                {val === 0 ? '0' : fmtDb(val)}
              </span>

              <div
                class="flex h-[140px] w-full justify-center"
                role="presentation"
                ondblclick={() => featuresStore.setEqBand(idx, 0)}
              >
                <WaveSlider
                  orientation="vertical"
                  height={140}
                  min={-MAX_DB}
                  max={MAX_DB}
                  step={0.5}
                  label={`${fmtFreq(hz)}Hz gain`}
                  valuetext={`${fmtDb(val)} dB`}
                  value={val}
                  oninput={(v) => featuresStore.setEqBand(idx, v)}
                />
              </div>

              <span class="mt-2 text-[9.5px] font-medium text-[var(--ak-text-secondary)] tabular-nums">
                {fmtFreq(hz)}
              </span>
            </div>
          {/each}
        </div>
        <p class="mt-3 text-center text-[10.5px] text-[var(--ak-text-tertiary)]">
          Hz &middot; double-click a band to reset it
        </p>
      </div>
    </section>
  </div>
  {/if}
</WaveHaze>

<style>
  /* Narrow panels (e.g. the 390px dock strip) squeeze the 15 band columns
     below the width of a "+6.0" label; stagger odd bands vertically so
     neighbouring values never merge into unreadable text. */
  .eq-bands-card {
    container-type: inline-size;
  }
  @container (max-width: 420px) {
    .eq-band-val-odd {
      transform: translateY(9px);
    }
  }
</style>
