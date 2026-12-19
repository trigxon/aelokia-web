<script lang="ts">
  import { onMount } from 'svelte';
  import { adminDraft, FLAG_DEFS } from './adminConfigDraft.svelte';

  onMount(() => void adminDraft.load());

  let maintenance = $derived(adminDraft.config.maintenance);
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>Controls</h1>
      <p>Maintenance mode and remote feature supervision</p>
    </div>
  </header>

  {#if adminDraft.statusMessage}
    <div class="status {adminDraft.statusKind}">{adminDraft.statusMessage}</div>
  {/if}

  <section class="card maint" class:on={maintenance.enabled}>
    <div class="maint-top">
      <div>
        <h2>Maintenance mode</h2>
        <p>When enabled, every visitor sees a branded maintenance screen instead of the app. Signed-in admins (this console) still browse freely.</p>
      </div>
      <label class="switch">
        <input type="checkbox" checked={maintenance.enabled} onchange={(e) => adminDraft.setMaintenance((e.currentTarget as HTMLInputElement).checked)} />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </div>
    <textarea
      rows="2"
      placeholder="Message shown on the maintenance screen (optional)"
      bind:value={adminDraft.config.maintenance.message}
      oninput={() => adminDraft.touch()}
      disabled={!maintenance.enabled}
    ></textarea>
  </section>

  <section class="card">
    <h2>Feature flags</h2>
    <p>Toggle major features for all visitors. Unknown flags default to enabled; changes take effect within a minute of publishing.</p>
    <div class="flags">
      {#each FLAG_DEFS as f (f.key)}
        {@const on = adminDraft.config.flags[f.key] !== false}
        <div class="flag" class:off={!on}>
          <div class="flag-info">
            <strong>{f.label}</strong>
            <span>{f.hint}</span>
          </div>
          <label class="switch">
            <input type="checkbox" checked={on} onchange={(e) => adminDraft.setFlag(f.key, (e.currentTarget as HTMLInputElement).checked)} />
            <span class="track"><span class="thumb"></span></span>
          </label>
        </div>
      {/each}
    </div>
  </section>

  {#if adminDraft.dirty}
    <footer class="publish-bar">
      <span>Unpublished changes</span>
      <button class="primary" onclick={() => adminDraft.publish()} disabled={adminDraft.publishing}>
        {adminDraft.publishing ? 'Publishing…' : 'Publish to all visitors'}
      </button>
    </footer>
  {/if}
</div>

<style>
  .tab { max-width: 860px; margin: 0 auto; padding-bottom: 70px; }
  .tab-head { margin-bottom: 18px; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }
  .status { margin-bottom: 14px; padding: 10px 14px; border-radius: 11px; font-size: 13px; }
  .status.ok { background: rgba(47, 196, 140, 0.12); color: #7de3b8; border: 1px solid rgba(47, 196, 140, 0.3); }
  .status.error { background: rgba(240, 100, 100, 0.1); color: #ff9b9b; border: 1px solid rgba(240, 100, 100, 0.3); }

  .card {
    display: grid;
    gap: 12px;
    padding: 20px;
    margin-bottom: 16px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
  }
  .card h2 { margin: 0; font-size: 15.5px; font-weight: 650; }
  .card > p { margin: 0; color: #8d87a6; font-size: 12.5px; line-height: 1.55; }

  .maint { border-color: rgba(139, 92, 240, 0.3); }
  .maint.on { border-color: rgba(240, 180, 41, 0.5); box-shadow: 0 0 0 1px rgba(240, 180, 41, 0.18), 0 0 34px rgba(240, 180, 41, 0.07); }
  .maint-top { display: flex; gap: 20px; justify-content: space-between; align-items: flex-start; }
  .maint-top p { margin: 5px 0 0; color: #8d87a6; font-size: 12.5px; line-height: 1.55; max-width: 520px; }
  textarea {
    resize: vertical;
    padding: 11px 13px;
    font: inherit;
    font-size: 13.5px;
    color: #fff;
    background: rgba(8, 8, 15, 0.65);
    border: 1px solid rgba(139, 92, 240, 0.26);
    border-radius: 11px;
    outline: none;
  }
  textarea:focus { border-color: rgba(167, 139, 250, 0.7); }
  textarea:disabled { opacity: 0.5; }

  .flags { display: grid; gap: 9px; }
  .flag {
    display: flex;
    align-items: center;
    gap: 16px;
    justify-content: space-between;
    padding: 13px 15px;
    background: rgba(8, 8, 15, 0.5);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 12px;
  }
  .flag.off { border-color: rgba(240, 100, 100, 0.35); }
  .flag-info strong { display: block; font-size: 13.5px; }
  .flag-info span { font-size: 12px; color: #8d87a6; }

  .switch { position: relative; display: inline-block; cursor: pointer; }
  .switch input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .track {
    display: block;
    width: 44px;
    height: 24px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    border: 1px solid rgba(255, 255, 255, 0.1);
    transition: background 0.18s ease;
  }
  .thumb {
    display: block;
    width: 18px;
    height: 18px;
    margin: 2px 0 0 2px;
    border-radius: 50%;
    background: #b8b2d4;
    transition: transform 0.18s ease, background 0.18s ease;
  }
  .switch input:checked + .track { background: rgba(139, 92, 240, 0.65); border-color: rgba(167, 139, 250, 0.55); }
  .switch input:checked + .track .thumb { transform: translateX(20px); background: #fff; }
  .switch input:focus-visible + .track { box-shadow: 0 0 0 3px rgba(139, 92, 240, 0.3); }

  .publish-bar {
    position: fixed;
    left: 232px;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 16px;
    padding: 13px 32px;
    background: rgba(12, 11, 20, 0.92);
    border-top: 1px solid rgba(139, 92, 240, 0.3);
    backdrop-filter: blur(14px);
    z-index: 40;
  }
  .publish-bar span { color: #f0b429; font-size: 13px; }
  .primary {
    padding: 9px 16px;
    font-size: 13.5px;
    font-weight: 650;
    color: #fff;
    background: linear-gradient(135deg, #8b5cf6, #6d42cd);
    border: none;
    border-radius: 10px;
    cursor: pointer;
  }
  .primary:disabled { opacity: 0.55; cursor: default; }
  @media (max-width: 760px) { .publish-bar { left: 0; } }
</style>
