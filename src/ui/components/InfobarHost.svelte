<script lang="ts">
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { featuresStore } from '$src/state/features.svelte';
  import { settingsStore } from '$src/state/settings.svelte';
  import { playerStore } from '$src/state/player.svelte';
  import type { ToastMessage } from '$src/state/types';
  import { waveTooltip } from '$src/ui/components/tooltip';
  import { waveSlide } from '$src/ui/theme/motion';
  import { WaveMotion } from '$src/ui/theme/tokens';
  import WaveIcon, { type WaveIconName } from '$src/ui/theme/WaveIcon.svelte';

  const appearance: Record<ToastMessage['severity'], { tone: string; icon: WaveIconName }> = {
    success: { tone: 'var(--ak-text-primary)', icon: 'check' },
    warning: { tone: 'var(--ak-warn)', icon: 'alert' },
    error: { tone: 'var(--ak-danger)', icon: 'error' },
    info: { tone: 'var(--ak-text-secondary)', icon: 'info' },
  };

  let stackDuration = $derived(
    settingsStore.reduceMotion || prefersReducedMotion.current ? 0 : WaveMotion.normalMs,
  );

  let dismissedPlayerError = $state<string | null>(null);
  $effect(() => {
    if (!playerStore.lastError) dismissedPlayerError = null;
  });
</script>

<div data-ak="infobar-host" class="notification-stack">
  {#if playerStore.lastError && playerStore.lastError !== dismissedPlayerError}
    <div class="notification-slot">
      <div class="notification" style:--notification-tone={'var(--ak-danger)'}>
        <div class="notification-icon" aria-hidden="true">
          <WaveIcon name="error" size={16} />
        </div>
        <div class="notification-content" role="alert" aria-atomic="true">
          <div class="notification-title">Playback unavailable</div>
          {#if playerStore.lastError.includes('could not load libmpv')}
            <p class="playback-error-detail">
              AELOKIA could not start its audio engine. Check that your browser allows audio playback, then reload
              the missing libmpv library and its dependencies, then restart the app.
            </p>
            <details class="playback-error-detail">
              <summary>Technical details</summary>
              <pre class="playback-error-diagnostics">{playerStore.lastError}</pre>
            </details>
          {:else}
            <p class="playback-error-detail">{playerStore.lastError}</p>
          {/if}
        </div>
        <button
          type="button"
          class="notification-dismiss ak-press"
          use:waveTooltip={'Dismiss'}
          onclick={() => { dismissedPlayerError = playerStore.lastError; }}
          aria-label="Dismiss playback error"
        >
          <WaveIcon name="close" size={12} />
        </button>
      </div>
    </div>
  {/if}
  {#each featuresStore.toasts as toast (toast.id)}
    {@const look = appearance[toast.severity] ?? appearance.info}
    <div class="notification-slot" animate:flip={{ duration: stackDuration, easing: cubicOut }}>
      <div
        class="notification"
        style:--notification-tone={look.tone}
        transition:waveSlide={{ y: 6 }}
      >
        <div class="notification-icon" aria-hidden="true">
          <WaveIcon name={look.icon} size={16} />
        </div>

        <div class="notification-content">
          <div role="status" aria-atomic="true">
            <div class="notification-title">{toast.title}</div>
            {#if toast.subtitle}
              <div class="notification-detail">{toast.subtitle}</div>
            {/if}
          </div>
          {#if toast.actionLabel && toast.onAction}
            <button
              type="button"
              class="notification-action ak-press"
              onclick={() => {
                toast.onAction?.();
                featuresStore.dismissToast(toast.id);
              }}
            >
              {toast.actionLabel}
            </button>
          {/if}
        </div>

        <button
          type="button"
          class="notification-dismiss ak-press"
          use:waveTooltip={'Dismiss'}
          onclick={() => featuresStore.dismissToast(toast.id)}
          aria-label="Dismiss notification"
        >
          <WaveIcon name="close" size={12} />
        </button>
      </div>
    </div>
  {/each}
</div>

<style>
  .notification-stack {
    position: fixed;
    z-index: 50;
    inset-inline-end: 14px;
    bottom: calc(var(--ak-dock-h) + 14px);
    display: flex;
    width: round(nearest, min(320px, calc(100% - 28px)), var(--ak-px-step, 1px));
    flex-direction: column;
    gap: 6px;
    pointer-events: none;
  }

  .notification-slot {
    width: 100%;
  }

  .notification {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr) 26px;
    align-items: center;
    gap: 10px;
    padding: 9px 8px 9px 12px;
    border: 1px solid var(--ak-outline);
    border-radius: 8px;
    background: var(--ak-surface-raised);
    box-shadow: var(--ak-shadow-flyout);
    pointer-events: auto;
  }

  .notification-icon {
    display: flex;
    color: color-mix(in srgb, var(--notification-tone) 72%, var(--ak-text-primary));
  }

  .notification-content {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .notification-title {
    color: var(--ak-text-primary);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.35;
  }

  .notification-detail {
    display: -webkit-box;
    margin-top: 2px;
    overflow: hidden;
    color: var(--ak-text-secondary);
    font-size: 12px;
    line-height: 1.4;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .playback-error-detail {
    margin: 4px 0 0;
    color: var(--ak-text-secondary);
    font-size: 12px;
    line-height: 1.4;
  }

  .playback-error-diagnostics {
    max-height: 180px;
    margin-top: 6px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
  }

  .notification-action,
  .notification-dismiss {
    cursor: pointer;
    transition: background-color var(--ak-motion-fast) var(--ease-wave),
      color var(--ak-motion-fast) var(--ease-wave);
  }

  .notification-action {
    max-width: 100%;
    margin-top: 5px;
    border-radius: 3px;
    color: var(--ak-text-primary);
    font-size: 12px;
    font-weight: 600;
    text-align: start;
    text-decoration: underline;
    text-decoration-color: var(--ak-text-tertiary);
    text-underline-offset: 2px;
  }

  .notification-dismiss {
    display: grid;
    width: 26px;
    height: 26px;
    place-items: center;
    border-radius: 5px;
    color: var(--ak-text-secondary);
  }

  @media (hover: hover) and (pointer: fine) {
    .notification-action:hover {
      text-decoration-color: currentColor;
    }

    .notification-dismiss:hover {
      background: var(--ak-wash-hover);
      color: var(--ak-text-primary);
    }
  }
</style>
