<script lang="ts">
  import { adminStore } from './adminStore.svelte';

  const USDT = '0x0594c6816E35E71E51bFc4322565e8D94A2ae406';
  let copied = $state('');

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = text === USDT ? 'Address copied' : 'Copied';
      setTimeout(() => (copied = ''), 1600);
    } catch {
      /* ignore */
    }
  }
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>About</h1>
      <p>Brand, credits and administration</p>
    </div>
  </header>

  <section class="brand-card">
    <img src="/logo-mark.png" alt="AELOKIA" />
    <div>
      <h2>AELOKIA</h2>
      <p>Music, unbounded — a browser-native listening experience.</p>
      <p class="fine">Made by <b>Developer Pathan</b></p>
    </div>
  </section>

  <div class="grid">
    <section class="card">
      <h3>Admin session</h3>
      <p>Expires automatically after 12 hours. Signed-in admins bypass the maintenance screen.</p>
      <button class="danger" onclick={() => adminStore.logout()}>Sign out now</button>
    </section>

    <section class="card">
      <h3>Links</h3>
      <div class="links">
        <a href="https://buymeacoffee.com/5073340abdw" target="_blank" rel="noreferrer">Buy Me a Coffee ↗</a>
        <a href="https://jee-adv-osint.vercel.app/" target="_blank" rel="noreferrer">JEE ADV OSINT ↗</a>
        <a href="https://github.com/trigxon/aelokia-web" target="_blank" rel="noreferrer">GitHub repository ↗</a>
      </div>
    </section>

    <section class="card">
      <h3>Support AELOKIA (USDT)</h3>
      <p class="mono">{USDT.slice(0, 18)}…{USDT.slice(-6)}</p>
      <button class="ghost" onclick={() => copy(USDT)}>{copied || 'Copy wallet address'}</button>
    </section>

    <section class="card wide">
      <h3>Open-source licenses</h3>
      <p>
        AELOKIA Web is GPL-3.0 licensed and builds on excellent open work — the Audius public API, LRCLIB,
        AutoEq, Fluent UI design assets and more. Full notices ship in the repository (NOTICE.md, LICENSE,
        public/licenses/).
      </p>
    </section>
  </div>
</div>

<style>
  .tab { max-width: 860px; margin: 0 auto; }
  .tab-head { margin-bottom: 18px; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }

  .brand-card {
    display: flex;
    align-items: center;
    gap: 26px;
    padding: 26px 28px;
    margin-bottom: 15px;
    background:
      radial-gradient(420px 200px at 6% 0%, rgba(139, 92, 240, 0.16), transparent 65%),
      rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.25);
    border-radius: 18px;
  }
  .brand-card img { width: 116px; filter: drop-shadow(0 0 24px rgba(139, 92, 240, 0.4)); }
  .brand-card h2 { margin: 0 0 4px; font-size: 26px; font-weight: 800; letter-spacing: 1px; }
  .brand-card p { margin: 2px 0 0; color: #b3add0; font-size: 13.5px; }
  .brand-card .fine { color: #a78bfa; font-size: 13px; margin-top: 7px; }

  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
  .card {
    display: grid;
    gap: 10px;
    align-content: start;
    padding: 18px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
  }
  .card.wide { grid-column: 1 / -1; }
  .card h3 { margin: 0; font-size: 14px; font-weight: 650; }
  .card p { margin: 0; color: #8d87a6; font-size: 12.5px; line-height: 1.55; }
  .mono { font-family: ui-monospace, monospace; font-size: 12.5px; color: #cbb8ff; word-break: break-all; }

  .links { display: grid; gap: 8px; }
  .links a { color: #cbb8ff; font-size: 13px; text-decoration: none; }
  .links a:hover { color: #fff; }

  .danger {
    justify-self: start;
    padding: 9px 16px;
    font-size: 13px;
    color: #ff9b9b;
    background: rgba(240, 100, 100, 0.12);
    border: 1px solid rgba(240, 100, 100, 0.4);
    border-radius: 10px;
    cursor: pointer;
  }
  .ghost {
    justify-self: start;
    padding: 9px 14px;
    font-size: 12.5px;
    color: #b3add0;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 9px;
    cursor: pointer;
  }
  .ghost:hover { border-color: rgba(167, 139, 250, 0.5); }
</style>
