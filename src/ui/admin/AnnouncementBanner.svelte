<script lang="ts">
  import { remoteConfig } from '$src/state/remoteConfig.svelte';
  import type { Announcement } from '$src/state/remoteConfig.svelte';

  let items = $derived(remoteConfig.activeAnnouncements);

  function classes(a: Announcement): string {
    switch (a.style) {
      case 'success': return 'banner success';
      case 'warn': return 'banner warn';
      case 'info': return 'banner info';
      default: return 'banner purple';
    }
  }
  function iconFor(a: Announcement): string {
    if (a.icon && a.icon.trim()) return a.icon.trim().slice(0, 3);
    switch (a.style) {
      case 'success': return '✓';
      case 'warn': return '!';
      case 'info': return 'i';
      default: return '◈';
    }
  }
</script>

{#if items.length > 0}
  <div class="announcement-stack" role="status" aria-live="polite">
    {#each items.slice(0, 3) as a (a.id)}
      <div class={classes(a)}>
        <span class="badge" aria-hidden="true">{iconFor(a)}</span>
        <span class="text">{a.text}</span>
        {#if a.dismissible !== false}
          <button class="close" type="button" aria-label="Dismiss announcement" onclick={() => remoteConfig.dismiss(a.id)}>✕</button>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .announcement-stack {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 2147482000;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    pointer-events: none;
  }
  .banner {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 14px 7px 10px;
    font-size: 13px;
    line-height: 1.35;
    color: #efeaff;
    backdrop-filter: blur(16px);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
    animation: slide-down 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes slide-down {
    from { transform: translateY(-100%); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }
  .banner.purple {
    background: linear-gradient(90deg, rgba(109, 66, 205, 0.92), rgba(76, 46, 148, 0.88));
    border-bottom: 1px solid rgba(167, 139, 250, 0.45);
  }
  .banner.info {
    background: linear-gradient(90deg, rgba(38, 70, 120, 0.92), rgba(28, 50, 86, 0.88));
    border-bottom: 1px solid rgba(125, 172, 240, 0.45);
  }
  .banner.success {
    background: linear-gradient(90deg, rgba(30, 106, 82, 0.92), rgba(22, 78, 60, 0.88));
    border-bottom: 1px solid rgba(94, 220, 168, 0.45);
  }
  .banner.warn {
    background: linear-gradient(90deg, rgba(122, 82, 20, 0.94), rgba(94, 62, 14, 0.9));
    border-bottom: 1px solid rgba(240, 180, 41, 0.5);
  }
  .badge {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    font-size: 11.5px;
    font-weight: 700;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.14);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .close {
    flex: 0 0 auto;
    width: 22px;
    height: 22px;
    display: grid;
    place-items: center;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: rgba(255, 255, 255, 0.75);
    font-size: 11px;
    cursor: pointer;
  }
  .close:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
</style>
