<script lang="ts">
  import { onMount } from 'svelte';
  import { adminDraft } from './adminConfigDraft.svelte';
  import type { AnnouncementStyle } from '$src/state/remoteConfig.svelte';

  onMount(() => void adminDraft.load());

  const STYLES: { id: AnnouncementStyle; label: string; swatch: string }[] = [
    { id: 'purple', label: 'Purple', swatch: '#8b5cf6' },
    { id: 'info', label: 'Blue', swatch: '#4d8bf0' },
    { id: 'success', label: 'Green', swatch: '#2fc48c' },
    { id: 'warn', label: 'Amber', swatch: '#f0b429' },
  ];

  function previewClasses(style: AnnouncementStyle): string {
    return `preview preview-${style}`;
  }
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>Announcements</h1>
      <p>Banner messages shown to every visitor at the top of the app</p>
    </div>
    <div class="head-actions">
      <button class="ghost" onclick={() => adminDraft.load(true)} disabled={adminDraft.loading}>Reload</button>
      <button class="primary" onclick={() => adminDraft.addAnnouncement()}>+ New announcement</button>
    </div>
  </header>

  {#if adminDraft.statusMessage}
    <div class="status {adminDraft.statusKind}">{adminDraft.statusMessage}</div>
  {/if}

  {#if adminDraft.config.announcements.length === 0}
    <div class="empty">
      <p>No announcements yet.</p>
      <span>Create one to broadcast news, events or maintenance windows to all visitors.</span>
    </div>
  {:else}
    <div class="list">
      {#each adminDraft.config.announcements as a (a.id)}
        <article class="item" class:disabled={a.enabled === false}>
          <div class="item-top">
            <input class="text" placeholder="Announcement text (shown to visitors)" bind:value={a.text} oninput={() => adminDraft.updateAnnouncement(a.id, { text: a.text })} />
            <div class="row-btns">
              <button class="icon" title="Move up" onclick={() => adminDraft.moveAnnouncement(a.id, -1)}>↑</button>
              <button class="icon" title="Move down" onclick={() => adminDraft.moveAnnouncement(a.id, 1)}>↓</button>
              <button class="icon" title={a.enabled === false ? 'Enable' : 'Disable'} onclick={() => adminDraft.updateAnnouncement(a.id, { enabled: a.enabled === false })}>{a.enabled === false ? '○' : '●'}</button>
              <button class="icon danger" title="Delete" onclick={() => adminDraft.removeAnnouncement(a.id)}>✕</button>
            </div>
          </div>
          <div class="item-grid">
            <label>
              <span>Style</span>
              <div class="swatches">
                {#each STYLES as s (s.id)}
                  <button type="button" class:active={a.style === s.id} style="--sw: {s.swatch}" title={s.label} onclick={() => adminDraft.updateAnnouncement(a.id, { style: s.id })}>{s.label}</button>
                {/each}
              </div>
            </label>
            <label>
              <span>Icon (emoji, optional)</span>
              <input maxlength="3" placeholder="🎉" bind:value={a.icon} oninput={() => adminDraft.updateAnnouncement(a.id, { icon: a.icon })} />
            </label>
            <label>
              <span>Starts (optional)</span>
              <input type="datetime-local" bind:value={a.startAt} onchange={() => adminDraft.updateAnnouncement(a.id, { startAt: a.startAt })} />
            </label>
            <label>
              <span>Ends (optional)</span>
              <input type="datetime-local" bind:value={a.endAt} onchange={() => adminDraft.updateAnnouncement(a.id, { endAt: a.endAt })} />
            </label>
            <label class="check">
              <input type="checkbox" checked={a.dismissible !== false} onchange={() => adminDraft.updateAnnouncement(a.id, { dismissible: a.dismissible === false })} />
              <span>Visitors can dismiss</span>
            </label>
          </div>
          {#if a.text}
            <div class={previewClasses(a.style)}>
              <span class="p-badge">{a.icon || '◈'}</span>
              <span>{a.text}</span>
              {#if a.dismissible !== false}<span class="p-close">✕</span>{/if}
            </div>
          {/if}
        </article>
      {/each}
    </div>
  {/if}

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
  .tab { max-width: 900px; margin: 0 auto; padding-bottom: 70px; }
  .tab-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 18px; flex-wrap: wrap; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }
  .head-actions { display: flex; gap: 9px; }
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
  .ghost {
    padding: 9px 14px;
    font-size: 13px;
    color: #b3add0;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    cursor: pointer;
  }
  .status { margin-bottom: 14px; padding: 10px 14px; border-radius: 11px; font-size: 13px; }
  .status.ok { background: rgba(47, 196, 140, 0.12); color: #7de3b8; border: 1px solid rgba(47, 196, 140, 0.3); }
  .status.error { background: rgba(240, 100, 100, 0.1); color: #ff9b9b; border: 1px solid rgba(240, 100, 100, 0.3); }
  .empty {
    padding: 40px 20px;
    text-align: center;
    border: 1px dashed rgba(139, 92, 240, 0.3);
    border-radius: 16px;
  }
  .empty p { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
  .empty span { color: #8d87a6; font-size: 13px; }
  .list { display: grid; gap: 14px; }
  .item {
    padding: 16px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
    display: grid;
    gap: 13px;
  }
  .item.disabled { opacity: 0.55; }
  .item-top { display: flex; gap: 10px; }
  .text {
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    font-size: 14px;
    color: #fff;
    background: rgba(8, 8, 15, 0.65);
    border: 1px solid rgba(139, 92, 240, 0.26);
    border-radius: 10px;
    outline: none;
  }
  .text:focus { border-color: rgba(167, 139, 250, 0.7); }
  .row-btns { display: flex; gap: 5px; align-items: start; }
  .icon {
    width: 30px;
    height: 30px;
    display: grid;
    place-items: center;
    color: #b3add0;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    cursor: pointer;
    font-size: 12px;
  }
  .icon:hover { background: rgba(139, 92, 240, 0.2); color: #fff; }
  .icon.danger:hover { background: rgba(240, 100, 100, 0.25); }
  .item-grid { display: flex; flex-wrap: wrap; gap: 14px; }
  .item-grid label { display: grid; gap: 5px; font-size: 12px; color: #8d87a6; }
  .item-grid input:not([type]) {
    color: #fff;
    font-size: 13px;
    padding: 8px 10px;
    background: rgba(8, 8, 15, 0.65);
    border: 1px solid rgba(139, 92, 240, 0.22);
    border-radius: 9px;
    outline: none;
  }
  .item-grid input[type='datetime-local'] {
    color: #fff;
    font-size: 12.5px;
    padding: 7px 9px;
    background: rgba(8, 8, 15, 0.65);
    border: 1px solid rgba(139, 92, 240, 0.22);
    border-radius: 9px;
    outline: none;
    color-scheme: dark;
  }
  .swatches { display: flex; gap: 6px; }
  .swatches button {
    font-size: 12px;
    padding: 6px 11px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.04);
    color: #b3add0;
    cursor: pointer;
  }
  .swatches button.active { border-color: var(--sw); color: #fff; background: color-mix(in srgb, var(--sw) 24%, transparent); }
  .check { display: flex; align-items: center; gap: 8px; align-self: end; padding-bottom: 6px; }
  .check input { width: 16px; height: 16px; accent-color: #8b5cf6; }
  .check span { color: #b3add0; font-size: 12.5px; }

  .preview {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 10px;
    font-size: 13px;
  }
  .preview-purple { background: linear-gradient(90deg, rgba(109, 66, 205, 0.92), rgba(76, 46, 148, 0.88)); }
  .preview-info { background: linear-gradient(90deg, rgba(38, 70, 120, 0.92), rgba(28, 50, 86, 0.88)); }
  .preview-success { background: linear-gradient(90deg, rgba(30, 106, 82, 0.92), rgba(22, 78, 60, 0.88)); }
  .preview-warn { background: linear-gradient(90deg, rgba(122, 82, 20, 0.94), rgba(94, 62, 14, 0.9)); }
  .p-badge { width: 20px; height: 20px; display: grid; place-items: center; font-size: 11px; border-radius: 50%; background: rgba(255, 255, 255, 0.16); }
  .p-close { margin-left: auto; opacity: 0.7; font-size: 11px; }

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
  @media (max-width: 760px) { .publish-bar { left: 0; } }
</style>
