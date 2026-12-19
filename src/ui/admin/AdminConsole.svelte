<script lang="ts">
  import { onMount } from 'svelte';
  import { adminStore } from './adminStore.svelte';
  import AdminOverview from './AdminOverview.svelte';
  import AdminAnnouncements from './AdminAnnouncements.svelte';
  import AdminControls from './AdminControls.svelte';
  import AdminTelemetry from './AdminTelemetry.svelte';
  import AdminCloudSync from './AdminCloudSync.svelte';
  import AdminAbout from './AdminAbout.svelte';

  let ready = $state(false);
  let authed = $state(false);
  let tab = $state<'overview' | 'announcements' | 'controls' | 'telemetry' | 'cloud' | 'about'>('overview');

  // Login form state
  let password = $state('');
  let busy = $state(false);
  let setupMode = $state(false); // first-run: create password
  let setupPass = $state('');
  let setupPass2 = $state('');
  let setupBusy = $state(false);
  let setupError = $state('');
  let setupDone = $state(false);
  let setupPat = $state('');
  let setupPatBusy = $state(false);

  async function connectSetupPat() {
    if (!setupPat.trim() || setupPatBusy) return;
    setupPatBusy = true;
    await adminStore.connectPat(setupPat.trim());
    setupPatBusy = false;
  }

  const TABS = [
    { id: 'overview', label: 'Overview', icon: '◧' },
    { id: 'announcements', label: 'Announcements', icon: '◈' },
    { id: 'controls', label: 'Controls', icon: '⚙' },
    { id: 'telemetry', label: 'Telemetry', icon: '∿' },
    { id: 'cloud', label: 'Cloud Sync', icon: '⛁' },
    { id: 'about', label: 'About', icon: 'ⓘ' },
  ] as const;

  onMount(async () => {
    await adminStore.probeMode();
    if (adminStore.pat) void adminStore.connectPat(adminStore.pat);
    if (adminStore.token) {
      authed = await adminStore.verifySession();
    }
    ready = true;
  });

  async function doLogin(e: SubmitEvent) {
    e.preventDefault();
    if (!password || busy) return;
    busy = true;
    authed = await adminStore.login(password);
    if (!authed) {
      await adminStore.probeMode();
      if (adminStore.authMode === 'setup') setupMode = true;
    }
    busy = false;
  }

  async function doSetup(e: SubmitEvent) {
    e.preventDefault();
    setupError = '';
    if (!adminStore.pat || adminStore.patStatus !== 'ok') {
      setupError = 'Connect a GitHub token above first — the password hash is published to the repository.';
      return;
    }
    if (setupPass.length < 8) {
      setupError = 'Use at least 8 characters.';
      return;
    }
    if (setupPass !== setupPass2) {
      setupError = 'The two passwords do not match.';
      return;
    }
    setupBusy = true;
    const { pbkdf2HashClient } = await import('./adminStore.svelte');
    const hash = await pbkdf2HashClient(setupPass);
    const ok = await adminStore.publishCredentialsHash(hash);
    setupBusy = false;
    if (!ok) {
      setupError = 'Publishing the credentials file failed — check the GitHub token permissions (Contents: read & write).';
      return;
    }
    setupDone = true;
    // auto sign-in with the new password
    authed = await adminStore.login(setupPass);
    if (authed) await adminStore.probeMode();
  }
</script>

<div class="admin-root">
  <div class="admin-bg" aria-hidden="true"></div>

  {#if !ready}
    <div class="boot"><img src="/logo-mark.png" alt="" class="boot-logo" /><span>Connecting…</span></div>

  {:else if !authed}
    <div class="gate">
      <div class="gate-card">
        <img src="/logo-mark.png" alt="AELOKIA" class="gate-logo" />
        <h1>AELOKIA <span>Admin Console</span></h1>
        <p class="gate-sub">Supervise announcements, features, maintenance and usage at aelokia.vercel.app</p>

        {#if setupMode && !setupDone}
          <form class="gate-form" onsubmit={doSetup}>
            <h2>First-run setup — create your administrator password</h2>
            <ol class="setup-steps">
              <li>Connect a GitHub token with <b>Contents: read &amp; write</b> access to <code>trigxon/aelokia-web</code> — it publishes the password hash to the repository.</li>
              <li>Choose a password (8+ characters). Only its PBKDF2 hash is stored — never the password itself.</li>
            </ol>
            {#if adminStore.patStatus !== 'ok'}
              <input type="password" placeholder="GitHub token (github_pat_…)" bind:value={setupPat} autocomplete="off" />
              <button class="gate-btn ghost-btn" type="button" disabled={setupPatBusy} onclick={connectSetupPat}>
                {setupPatBusy ? 'Verifying…' : 'Connect token'}
              </button>
            {:else}
              <p class="gate-ok">Token connected as <b>{adminStore.patLogin}</b></p>
            {/if}
            <input type="password" bind:value={setupPass} placeholder="New administrator password" autocomplete="new-password" disabled={adminStore.patStatus !== 'ok'} />
            <input type="password" bind:value={setupPass2} placeholder="Repeat password" autocomplete="new-password" disabled={adminStore.patStatus !== 'ok'} />
            {#if setupError}<p class="gate-error">{setupError}</p>{/if}
            <button class="gate-btn" type="submit" disabled={setupBusy || adminStore.patStatus !== 'ok'}>{setupBusy ? 'Publishing…' : 'Create password & sign in'}</button>
          </form>
        {:else if setupDone}
          <div class="gate-form">
            <p class="gate-ok">Administrator password created and published. You are signed in.</p>
          </div>
        {:else}
          <form class="gate-form" onsubmit={doLogin}>
            <input type="password" bind:value={password} placeholder="Administrator password" autocomplete="current-password" />
            {#if adminStore.loginError}<p class="gate-error">{adminStore.loginError}</p>{/if}
            <button class="gate-btn" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Sign in'}</button>
            {#if adminStore.authMode === 'setup'}
              <button type="button" class="gate-switch" onclick={() => (setupMode = true)}>No password configured — run first-run setup</button>
            {/if}
          </form>
        {/if}

        <a class="gate-back" href="/">← Back to AELOKIA</a>
      </div>
    </div>

  {:else}
    <div class="console">
      <aside class="console-side">
        <div class="console-brand">
          <img src="/logo-mark.png" alt="" />
          <div>
            <strong>AELOKIA</strong>
            <span>Admin Console</span>
          </div>
        </div>
        <nav class="console-nav">
          {#each TABS as t (t.id)}
            <button type="button" class:active={tab === t.id} onclick={() => (tab = t.id)}>
              <span class="nav-ico">{t.icon}</span>{t.label}
            </button>
          {/each}
        </nav>
        <div class="console-side-foot">
          <a href="/" target="_blank" rel="noreferrer">Open app ↗</a>
          <button type="button" onclick={() => { adminStore.logout(); authed = false; }}>Sign out</button>
        </div>
      </aside>

      <main class="console-main">
        {#if tab === 'overview'}
          <AdminOverview />
        {:else if tab === 'announcements'}
          <AdminAnnouncements />
        {:else if tab === 'controls'}
          <AdminControls />
        {:else if tab === 'telemetry'}
          <AdminTelemetry />
        {:else if tab === 'cloud'}
          <AdminCloudSync />
        {:else if tab === 'about'}
          <AdminAbout />
        {/if}
      </main>
    </div>
  {/if}
</div>

<style>
  .admin-root {
    position: fixed;
    inset: 0;
    display: flex;
    color: #ece9f8;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
    background: #08080f;
  }
  .admin-bg {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background:
      radial-gradient(900px 480px at 12% -6%, rgba(139, 92, 240, 0.13), transparent 60%),
      radial-gradient(700px 400px at 96% 104%, rgba(139, 92, 240, 0.08), transparent 60%);
  }
  .boot {
    margin: auto;
    display: grid;
    justify-items: center;
    gap: 14px;
    color: #8d87a6;
    font-size: 13.5px;
  }
  .boot-logo { width: 120px; filter: drop-shadow(0 0 22px rgba(139, 92, 240, 0.4)); }

  /* ---------- login gate ---------- */
  .gate {
    position: relative;
    margin: auto;
    width: min(430px, calc(100vw - 32px));
  }
  .gate-card {
    background: rgba(19, 17, 32, 0.85);
    border: 1px solid rgba(139, 92, 240, 0.25);
    border-radius: 22px;
    padding: 36px 34px 26px;
    text-align: center;
    box-shadow: 0 40px 110px rgba(0, 0, 0, 0.65);
    backdrop-filter: blur(18px);
  }
  .gate-logo { width: 108px; margin: 0 auto 14px; display: block; filter: drop-shadow(0 0 24px rgba(139, 92, 240, 0.45)); }
  .gate-card h1 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: 0.4px; }
  .gate-card h1 span { display: block; font-size: 13px; font-weight: 500; color: #a78bfa; letter-spacing: 2.5px; text-transform: uppercase; margin-top: 3px; }
  .gate-sub { margin: 10px 0 24px; color: #8d87a6; font-size: 13px; line-height: 1.5; }
  .gate-form { display: grid; gap: 11px; text-align: left; }
  .gate-form h2 { margin: 4px 0 0; font-size: 15px; font-weight: 650; }
  .setup-steps { margin: 0; padding-left: 18px; color: #a49ec0; font-size: 13px; line-height: 1.65; display: grid; gap: 4px; }
  .setup-steps code { background: rgba(139, 92, 240, 0.12); padding: 1px 6px; border-radius: 6px; font-size: 12px; }
  .gate-form input {
    width: 100%;
    box-sizing: border-box;
    padding: 12px 14px;
    font-size: 14px;
    color: #fff;
    background: rgba(8, 8, 15, 0.7);
    border: 1px solid rgba(139, 92, 240, 0.28);
    border-radius: 12px;
    outline: none;
  }
  .gate-form input:focus { border-color: rgba(167, 139, 250, 0.7); box-shadow: 0 0 0 3px rgba(139, 92, 240, 0.18); }
  .gate-btn {
    margin-top: 4px;
    padding: 12px;
    font-size: 14px;
    font-weight: 650;
    color: #fff;
    background: linear-gradient(135deg, #8b5cf6, #6d42cd);
    border: none;
    border-radius: 12px;
    cursor: pointer;
    transition: filter 0.15s ease, transform 0.15s ease;
  }
  .gate-btn:hover:not(:disabled) { filter: brightness(1.12); }
  .gate-btn:disabled { opacity: 0.6; cursor: default; }
  .gate-error { margin: 0; color: #ff9b9b; font-size: 13px; }
  .gate-ok { margin: 0; color: #7de3b8; font-size: 13.5px; }
  .ghost-btn {
    background: none;
    border: 1px solid rgba(167, 139, 250, 0.45);
    color: #cbb8ff;
  }
  .ghost-btn:disabled { opacity: 0.5; }
  .gate-switch { margin-top: 2px; background: none; border: none; color: #a78bfa; font-size: 13px; cursor: pointer; padding: 0; text-align: center; }
  .gate-back { display: inline-block; margin-top: 20px; color: #6f6a88; font-size: 12.5px; text-decoration: none; }
  .gate-back:hover { color: #a78bfa; }

  /* ---------- console shell ---------- */
  .console {
    position: relative;
    display: flex;
    width: 100%;
    height: 100%;
  }
  .console-side {
    flex: 0 0 232px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 22px 14px 16px;
    background: rgba(13, 12, 22, 0.7);
    border-right: 1px solid rgba(139, 92, 240, 0.16);
    backdrop-filter: blur(14px);
  }
  .console-brand { display: flex; align-items: center; gap: 12px; padding: 0 8px; }
  .console-brand img { width: 44px; filter: drop-shadow(0 0 12px rgba(139, 92, 240, 0.4)); }
  .console-brand strong { display: block; font-size: 15px; letter-spacing: 0.5px; }
  .console-brand span { font-size: 11px; color: #a78bfa; letter-spacing: 1.6px; text-transform: uppercase; }
  .console-nav { display: grid; gap: 4px; }
  .console-nav button {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 10px 12px;
    font-size: 13.5px;
    color: #b3add0;
    background: none;
    border: none;
    border-radius: 11px;
    cursor: pointer;
    text-align: left;
    transition: background 0.14s ease, color 0.14s ease;
  }
  .console-nav button:hover { background: rgba(139, 92, 240, 0.1); color: #fff; }
  .console-nav button.active { background: linear-gradient(135deg, rgba(139, 92, 240, 0.32), rgba(109, 66, 205, 0.2)); color: #fff; }
  .nav-ico { width: 18px; text-align: center; opacity: 0.85; }
  .console-side-foot { margin-top: auto; display: grid; gap: 8px; padding: 0 8px; }
  .console-side-foot a { color: #8d87a6; font-size: 12.5px; text-decoration: none; }
  .console-side-foot a:hover { color: #a78bfa; }
  .console-side-foot button {
    justify-self: start;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #b3add0;
    font-size: 12.5px;
    padding: 7px 13px;
    border-radius: 9px;
    cursor: pointer;
  }
  .console-side-foot button:hover { border-color: rgba(167, 139, 250, 0.5); color: #fff; }
  .console-main { flex: 1; min-width: 0; overflow-y: auto; padding: 30px 36px 48px; }

  @media (max-width: 760px) {
    .console { flex-direction: column; }
    .console-side { flex: none; flex-direction: row; align-items: center; overflow-x: auto; }
    .console-nav { display: flex; }
    .console-main { padding: 20px 16px 40px; }
  }
</style>
