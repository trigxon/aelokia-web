<script lang="ts">
  import { onMount } from 'svelte';
  import { adminStore } from './adminStore.svelte';
  import { adminDraft, FLAG_DEFS } from './adminConfigDraft.svelte';

  let snap = $state<any>(null);
  let snapAt = $state('');
  let version = $state('');

  onMount(() => {
    void adminDraft.load();
    void import('$src/lib/plugins/version').then((mod) => (version = mod.APP_VERSION));
    void refreshSnap();
    const id = setInterval(() => void refreshSnap(), 30_000);
    return () => clearInterval(id);
  });

  async function refreshSnap() {
    snap = await adminStore.telemetrySnapshot();
    snapAt = new Date().toLocaleTimeString();
  }

  let flagsOn = $derived(FLAG_DEFS.filter((f) => (adminDraft.config.flags[f.key] ?? true)).length);
  let flagsOff = $derived(FLAG_DEFS.length - flagsOn);
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>Overview</h1>
      <p>Live supervision of aelokia.vercel.app</p>
    </div>
    <div class="version-chip">AELOKIA v{version}</div>
  </header>

  <div class="grid">
    <section class="card">
      <span class="card-label">Maintenance mode</span>
      <span class="card-big" class:warn={adminDraft.config.maintenance.enabled}>
        {adminDraft.config.maintenance.enabled ? 'ON — visitors blocked' : 'Off'}
      </span>
      {#if adminDraft.config.maintenance.enabled}
        <p class="card-note">{adminDraft.config.maintenance.message || 'Default maintenance message'}</p>
      {:else}
        <p class="card-note">Toggle it in Controls</p>
      {/if}
    </section>

    <section class="card">
      <span class="card-label">Active announcements</span>
      <span class="card-big">{adminDraft.config.announcements.filter((a) => a.enabled !== false).length}</span>
      <p class="card-note">
        {#if adminDraft.lastPublishAt}Published {new Date(adminDraft.lastPublishAt).toLocaleString()}{:else}Nothing published yet{/if}
      </p>
    </section>

    <section class="card">
      <span class="card-label">Feature flags</span>
      <span class="card-big">{flagsOn}/{FLAG_DEFS.length} <small>on</small></span>
      <p class="card-note">{flagsOff === 0 ? 'Everything enabled' : `${flagsOff} disabled`}</p>
    </section>

    <section class="card">
      <span class="card-label">Live visitors</span>
      <span class="card-big">{snap?.live ?? '—'}</span>
      <p class="card-note">{#if snap}Snapshot {snapAt}{:else}Waiting for data…{/if}</p>
    </section>

    <section class="card wide">
      <span class="card-label">Usage today {snap ? `(${snap.day})` : ''}</span>
      {#if snap}
        <div class="stat-row">
          <div><b>{snap.counters?.pageview ?? 0}</b><span>page views</span></div>
          <div><b>{snap.counters?.play ?? 0}</b><span>plays</span></div>
          <div><b>{snap.counters?.search ?? 0}</b><span>searches</span></div>
          <div><b>{snap.counters?.download ?? 0}</b><span>downloads</span></div>
          <div><b>{snap.counters?.error ?? 0}</b><span>errors</span></div>
        </div>
      {:else}
        <p class="card-note">Telemetry endpoint warming up…</p>
      {/if}
    </section>

    <section class="card wide">
      <span class="card-label">Quick actions</span>
      <div class="quick-row">
        <a class="quick" href="/" target="_blank" rel="noreferrer">Open the app ↗</a>
        <a class="quick" href="/admin" onclick={() => adminDraft.load(true)}>Reload published config</a>
        <a class="quick" href="https://vercel.com/calis-preneur/aelokia" target="_blank" rel="noreferrer">Vercel dashboard ↗</a>
      </div>
      <p class="card-note">Anonymous usage stats respect Do-Not-Track and an in-app opt-out; no personal data is collected.</p>
    </section>
  </div>
</div>

<style>
  .tab { max-width: 940px; margin: 0 auto; }
  .tab-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 22px; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }
  .version-chip {
    font-size: 12px;
    color: #cbb8ff;
    background: rgba(139, 92, 240, 0.14);
    border: 1px solid rgba(139, 92, 240, 0.3);
    padding: 6px 12px;
    border-radius: 999px;
  }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
  .card {
    display: grid;
    gap: 7px;
    align-content: start;
    padding: 18px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
  }
  .card.wide { grid-column: 1 / -1; }
  .card-label { font-size: 11.5px; color: #8d87a6; text-transform: uppercase; letter-spacing: 1.4px; }
  .card-big { font-size: 25px; font-weight: 700; }
  .card-big small { font-size: 13px; font-weight: 500; color: #8d87a6; }
  .card-big.warn { color: #f0b429; }
  .card-note { margin: 0; color: #7d7898; font-size: 12.5px; line-height: 1.5; }
  .stat-row { display: flex; flex-wrap: wrap; gap: 22px; }
  .stat-row div { display: grid; gap: 2px; }
  .stat-row b { font-size: 21px; }
  .stat-row span { font-size: 12px; color: #8d87a6; }
  .quick-row { display: flex; flex-wrap: wrap; gap: 10px; }
  .quick {
    color: #cbb8ff;
    font-size: 13px;
    text-decoration: none;
    background: rgba(139, 92, 240, 0.12);
    border: 1px solid rgba(139, 92, 240, 0.28);
    padding: 8px 14px;
    border-radius: 10px;
    cursor: pointer;
  }
  .quick:hover { background: rgba(139, 92, 240, 0.22); }
</style>
