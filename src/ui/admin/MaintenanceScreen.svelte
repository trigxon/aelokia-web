<script lang="ts">
  import { remoteConfig } from '$src/state/remoteConfig.svelte';

  let cfg = $derived(remoteConfig.config.maintenance);
</script>

<div class="maintenance-stage">
  <div class="maintenance-card">
    <img src="/logo-mark.png" alt="AELOKIA" class="maintenance-logo" />
    <h1>AELOKIA is under maintenance</h1>
    <p class="message">{cfg.message?.trim() || 'We are upgrading the listening experience. Please check back in a few minutes — the waves will return shortly.'}</p>
    <div class="maintenance-meta">
      <span class="dot" aria-hidden="true"></span>
      <span>Supervised mode · aelokia.vercel.app</span>
    </div>
    <a class="admin-link" href="/admin">Administrator sign in</a>
  </div>
</div>

<style>
  .maintenance-stage {
    position: fixed;
    inset: 0;
    z-index: 2147483000;
    display: grid;
    place-items: center;
    background:
      radial-gradient(1100px 520px at 50% 18%, rgba(139, 92, 240, 0.16), transparent 62%),
      #08080f;
    color: #eceaf6;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
    overflow: auto;
  }
  .maintenance-card {
    max-width: 460px;
    padding: 44px 40px;
    margin: 24px;
    text-align: center;
    background: rgba(20, 18, 34, 0.72);
    border: 1px solid rgba(139, 92, 240, 0.22);
    border-radius: 22px;
    box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(18px);
  }
  .maintenance-logo {
    width: 132px;
    margin: 0 auto 18px;
    display: block;
    filter: drop-shadow(0 0 26px rgba(139, 92, 240, 0.45));
  }
  h1 {
    margin: 0 0 10px;
    font-size: 21px;
    font-weight: 650;
    letter-spacing: 0.2px;
  }
  .message {
    margin: 0 0 22px;
    color: #b6b1cd;
    font-size: 14.5px;
    line-height: 1.55;
  }
  .maintenance-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: #8d87a6;
    background: rgba(139, 92, 240, 0.1);
    border: 1px solid rgba(139, 92, 240, 0.18);
    padding: 7px 13px;
    border-radius: 999px;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #f0b429;
    box-shadow: 0 0 8px #f0b429;
    animation: pulse 1.8s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
  }
  .admin-link {
    display: inline-block;
    margin-top: 22px;
    color: #a78bfa;
    font-size: 13px;
    text-decoration: none;
    border-bottom: 1px solid rgba(167, 139, 250, 0.4);
  }
  .admin-link:hover { color: #c4b5fd; }
</style>
