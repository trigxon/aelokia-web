<script lang="ts">
  import { onMount } from 'svelte';
  import { adminStore, getAudit, clearAudit } from './adminStore.svelte';
  import { adminDraft } from './adminConfigDraft.svelte';

  let patInput = $state('');
  let busy = $state(false);
  let auditEntries = $state(getAudit());

  onMount(() => {
    patInput = adminStore.pat;
    void adminDraft.load();
  });

  async function connect() {
    if (!patInput.trim() || busy) return;
    busy = true;
    await adminStore.connectPat(patInput.trim());
    busy = false;
  }

  function disconnect() {
    adminStore.disconnectPat();
    patInput = '';
  }

  function refreshAudit() {
    auditEntries = getAudit();
  }
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>Cloud Sync</h1>
      <p>Publish remote configuration to the aelokia-web repository</p>
    </div>
  </header>

  <section class="card" class:ok={adminStore.patStatus === 'ok'}>
    <h2>GitHub access token</h2>
    <p>
      Publishing writes <code>admin/config.json</code> to <code>trigxon/aelokia-web</code> through the GitHub API.
      Create a fine-grained token at <b>github.com/settings/personal-access-tokens</b> with
      <b>Contents: read and write</b> permission for that repository only. The token is stored in your browser
      (localStorage) — it never leaves this console or enters the app bundle.
    </p>
    <div class="pat-row">
      <input
        type="password"
        placeholder="github_pat_…"
        bind:value={patInput}
        disabled={adminStore.patStatus === 'ok'}
      />
      {#if adminStore.patStatus === 'ok'}
        <button class="danger" onclick={disconnect}>Disconnect</button>
      {:else}
        <button class="primary" onclick={connect} disabled={busy || !patInput.trim()}>
          {busy ? 'Verifying…' : 'Connect'}
        </button>
      {/if}
    </div>
    {#if adminStore.patStatus === 'ok'}
      <p class="ok-msg">Connected as <b>{adminStore.patLogin}</b> — publishing is live.</p>
    {:else if adminStore.patStatus === 'error'}
      <p class="err-msg">The token was rejected. Check that it is valid and grants Contents access to trigxon/aelokia-web.</p>
    {:else if adminStore.patStatus === 'checking'}
      <p class="dim-msg">Verifying token…</p>
    {/if}
  </section>

  <section class="card">
    <h2>Published configuration</h2>
    {#if adminDraft.loading}
      <p class="dim-msg">Loading…</p>
    {:else if adminDraft.lastPublishAt}
      <p class="dim-msg">
        Last published <b>{new Date(adminDraft.lastPublishAt).toLocaleString()}</b>
        {#if adminDraft.config.publishedBy} by {adminDraft.config.publishedBy}{/if}
      </p>
    {:else}
      <p class="dim-msg">Nothing published yet — the app runs with all features on and no announcements.</p>
    {/if}
    <div class="row">
      <button class="ghost" onclick={() => adminDraft.load(true)}>Reload from repository</button>
      <button class="primary" onclick={() => adminDraft.publish()} disabled={adminDraft.publishing || !adminDraft.dirty}>
        {adminDraft.publishing ? 'Publishing…' : adminDraft.dirty ? 'Publish changes' : 'Publish (no changes)'}
      </button>
    </div>
    {#if adminDraft.statusMessage}
      <p class={adminDraft.statusKind === 'ok' ? 'ok-msg' : 'err-msg'}>{adminDraft.statusMessage}</p>
    {/if}
  </section>

  <section class="card">
    <div class="audit-head">
      <h2>Audit log</h2>
      <div class="row">
        <button class="ghost" onclick={refreshAudit}>Refresh</button>
        <button class="ghost" onclick={() => { clearAudit(); refreshAudit(); }}>Clear local</button>
      </div>
    </div>
    <p class="dim-msg">Every console action is recorded locally and archived to <code>admin/audit-log.json</code> whenever configuration is published.</p>
    {#if auditEntries.length === 0}
      <p class="none">No entries yet.</p>
    {:else}
      <ul class="audit-list">
        {#each auditEntries.slice(0, 60) as a, i (i)}
          <li>
            <span class="a-action">{a.action}</span>
            {#if a.detail}<span class="a-detail">{a.detail}</span>{/if}
            <span class="a-time">{new Date(a.ts).toLocaleString()}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .tab { max-width: 860px; margin: 0 auto; }
  .tab-head { margin-bottom: 18px; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }

  .card {
    display: grid;
    gap: 12px;
    padding: 20px;
    margin-bottom: 15px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
  }
  .card.ok { border-color: rgba(47, 196, 140, 0.4); }
  .card h2 { margin: 0; font-size: 15px; font-weight: 650; }
  .card > p { margin: 0; color: #8d87a6; font-size: 12.5px; line-height: 1.6; }
  code { background: rgba(139, 92, 240, 0.13); padding: 1px 6px; border-radius: 6px; font-size: 11.5px; }

  .pat-row { display: flex; gap: 9px; }
  .pat-row input {
    flex: 1;
    min-width: 0;
    padding: 11px 13px;
    font-size: 13px;
    color: #fff;
    background: rgba(8, 8, 15, 0.65);
    border: 1px solid rgba(139, 92, 240, 0.26);
    border-radius: 11px;
    outline: none;
  }
  .pat-row input:focus { border-color: rgba(167, 139, 250, 0.7); }
  .primary {
    padding: 10px 18px;
    font-size: 13px;
    font-weight: 650;
    color: #fff;
    background: linear-gradient(135deg, #8b5cf6, #6d42cd);
    border: none;
    border-radius: 10px;
    cursor: pointer;
  }
  .primary:disabled { opacity: 0.5; cursor: default; }
  .danger {
    padding: 10px 16px;
    font-size: 13px;
    color: #ff9b9b;
    background: rgba(240, 100, 100, 0.12);
    border: 1px solid rgba(240, 100, 100, 0.4);
    border-radius: 10px;
    cursor: pointer;
  }
  .ghost {
    padding: 9px 14px;
    font-size: 12.5px;
    color: #b3add0;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 9px;
    cursor: pointer;
  }
  .ok-msg { margin: 0; color: #7de3b8; font-size: 13px; }
  .err-msg { margin: 0; color: #ff9b9b; font-size: 13px; }
  .dim-msg { margin: 0; color: #8d87a6; font-size: 12.5px; }
  .none { margin: 0; color: #5e596f; font-size: 13px; }
  .row { display: flex; gap: 9px; flex-wrap: wrap; }
  .audit-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .audit-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; max-height: 300px; overflow-y: auto; }
  .audit-list li {
    display: flex;
    align-items: baseline;
    gap: 10px;
    font-size: 12.5px;
    padding: 8px 11px;
    background: rgba(8, 8, 15, 0.5);
    border-radius: 9px;
  }
  .a-action { color: #cbb8ff; font-weight: 600; }
  .a-detail { color: #b3add0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .a-time { margin-left: auto; color: #5e596f; font-size: 11px; white-space: nowrap; }
</style>
