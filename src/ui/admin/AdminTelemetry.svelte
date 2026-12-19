<script lang="ts">
  import { onMount } from 'svelte';
  import { adminStore } from './adminStore.svelte';

  let snap = $state<any>(null);
  let updatedAt = $state('');
  let paused = $state(false);

  async function tick() {
    if (paused) return;
    snap = await adminStore.telemetrySnapshot();
    updatedAt = new Date().toLocaleTimeString();
  }

  onMount(() => {
    void tick();
    const id = setInterval(() => void tick(), 10_000);
    return () => clearInterval(id);
  });

  function fmt(n: unknown): string {
    return typeof n === 'number' ? n.toLocaleString() : '—';
  }
  function timeOf(ts: number | undefined): string {
    if (!ts) return '';
    return new Date(ts).toLocaleTimeString();
  }
  function latencyBadge(avgMs: number | undefined): string {
    if (!avgMs) return 'no samples yet';
    if (avgMs <= 1500) return 'excellent';
    if (avgMs <= 4000) return 'acceptable';
    return 'needs attention';
  }
</script>

<div class="tab">
  <header class="tab-head">
    <div>
      <h1>Telemetry</h1>
      <p>Anonymous usage beacons, refreshed every 10 seconds</p>
    </div>
    <div class="head-actions">
      {#if snap}<span class="since">since {new Date(snap.since).toLocaleString()}</span>{/if}
      <button class="ghost" onclick={() => (paused = !paused)}>{paused ? 'Resume' : 'Pause'}</button>
    </div>
  </header>

  {#if !snap}
    <div class="empty">Connecting to the telemetry endpoint…</div>
  {:else}
    <div class="hero">
      <div class="hero-cell">
        <span class="label">Live visitors</span>
        <span class="big">{fmt(snap.live)}</span>
        <span class="sub">active in the last 5 min</span>
      </div>
      <div class="hero-cell">
        <span class="label">Visitors today</span>
        <span class="big">{fmt(snap.todayVisitors)}</span>
        <span class="sub">{snap.day}</span>
      </div>
      <div class="hero-cell">
        <span class="label">Total beacons</span>
        <span class="big">{fmt(snap.lifetime?.events)}</span>
        <span class="sub">since instance start</span>
      </div>
    </div>

    <div class="counters">
      <div><b>{fmt(snap.counters?.pageview)}</b><span>page views</span></div>
      <div><b>{fmt(snap.counters?.play)}</b><span>plays</span></div>
      <div><b>{fmt(snap.counters?.search)}</b><span>searches</span></div>
      <div><b>{fmt(snap.counters?.download)}</b><span>downloads</span></div>
      <div><b>{fmt(snap.counters?.appOpen)}</b><span>app opens</span></div>
      <div><b>{fmt(snap.counters?.error)}</b><span>errors</span></div>
    </div>

    {#if snap.latency}
      <div class="two-col latency">
        <section class="card">
          <h2>Playback start latency <span class="refreshed">{latencyBadge(snap.latency.play?.avgMs)}</span></h2>
          <div class="latency-grid">
            <div class="lat-cell">
              <span class="label">Average click → sound</span>
              <span class="big" class:good={(snap.latency.play?.avgMs ?? 9999) <= 1500} class:warn={(snap.latency.play?.avgMs ?? 0) > 1500 && (snap.latency.play?.avgMs ?? 0) <= 4000} class:bad={(snap.latency.play?.avgMs ?? 0) > 4000}>{snap.latency.play?.avgMs ? `${fmt(snap.latency.play.avgMs)} ms` : '—'}</span>
            </div>
            <div class="lat-cell">
              <span class="label">Worst seen</span>
              <span class="big">{snap.latency.play?.worstMs ? `${fmt(snap.latency.play.worstMs)} ms` : '—'}</span>
            </div>
            <div class="lat-cell">
              <span class="label">Samples</span>
              <span class="big">{fmt(snap.latency.play?.samples)}</span>
            </div>
          </div>
          <p class="none">Measured on real users' devices from pressing Play to the first audio frame.</p>
        </section>

        <section class="card">
          <h2>Search latency <span class="refreshed">{latencyBadge(snap.latency.search?.avgMs)}</span></h2>
          <div class="latency-grid">
            <div class="lat-cell">
              <span class="label">Average query → results</span>
              <span class="big" class:good={(snap.latency.search?.avgMs ?? 9999) <= 1500} class:warn={(snap.latency.search?.avgMs ?? 0) > 1500 && (snap.latency.search?.avgMs ?? 0) <= 4000} class:bad={(snap.latency.search?.avgMs ?? 0) > 4000}>{snap.latency.search?.avgMs ? `${fmt(snap.latency.search.avgMs)} ms` : '—'}</span>
            </div>
            <div class="lat-cell">
              <span class="label">Worst seen</span>
              <span class="big">{snap.latency.search?.worstMs ? `${fmt(snap.latency.search.worstMs)} ms` : '—'}</span>
            </div>
            <div class="lat-cell">
              <span class="label">Samples</span>
              <span class="big">{fmt(snap.latency.search?.samples)}</span>
            </div>
          </div>
          <p class="none">From submitting a search to results rendered on screen.</p>
        </section>
      </div>
    {/if}

    <div class="two-col">
      <section class="card">
        <h2>Top tracks today</h2>
        {#if snap.topTracks?.length}
          <ol class="rank">
            {#each snap.topTracks as t (t.track + t.artist)}
              <li><span class="n">{t.count}</span><span class="t">{t.track}</span><span class="a">{t.artist}</span></li>
            {/each}
          </ol>
        {:else}<p class="none">No plays recorded yet today.</p>{/if}
      </section>

      <section class="card">
        <h2>Top searches today</h2>
        {#if snap.topSearches?.length}
          <ul class="queries">
            {#each snap.topSearches as q (q.query)}
              <li><span class="n">{q.count}</span>{q.query}</li>
            {/each}
          </ul>
        {:else}<p class="none">No searches recorded yet today.</p>{/if}
      </section>
    </div>

    <section class="card">
      <h2>Recent events <span class="refreshed">updated {updatedAt}</span></h2>
      {#if snap.recentEvents?.length}
        <ul class="events">
          {#each snap.recentEvents as e, i (i)}
            <li>
              <span class="e-dot e-{e.type}"></span>
              <span class="e-type">{e.type}</span>
              {#if e.track}<span class="e-meta">{e.track}{e.artist ? ` · ${e.artist}` : ''}</span>{/if}
              {#if e.query}<span class="e-meta">"{e.query}"</span>{/if}
              <span class="e-time">{timeOf(e.ts)}</span>
            </li>
          {/each}
        </ul>
      {:else}<p class="none">No events yet.</p>{/if}
      <p class="foot">Counters live on the warm serverless instance and reset when it recycles — a limitation the overview labels honestly. Beacons are anonymous, honor Do-Not-Track and can be disabled by any visitor.</p>
    </section>
  {/if}
</div>

<style>
  .tab { max-width: 940px; margin: 0 auto; }
  .tab-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; flex-wrap: wrap; }
  .tab-head h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .tab-head p { margin: 3px 0 0; color: #8d87a6; font-size: 13px; }
  .head-actions { display: flex; align-items: center; gap: 12px; }
  .since { color: #6f6a88; font-size: 12px; }
  .ghost {
    padding: 8px 14px;
    font-size: 12.5px;
    color: #b3add0;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 9px;
    cursor: pointer;
  }
  .empty { padding: 40px; text-align: center; color: #8d87a6; font-size: 14px; }

  .hero { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 14px; }
  .hero-cell {
    display: grid;
    gap: 4px;
    padding: 18px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.2);
    border-radius: 16px;
  }
  .label { font-size: 11.5px; color: #8d87a6; text-transform: uppercase; letter-spacing: 1.3px; }
  .big { font-size: 30px; font-weight: 750; background: linear-gradient(135deg, #fff, #cbb8ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
  .sub { font-size: 12px; color: #6f6a88; }

  .counters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 10px;
    margin-bottom: 14px;
  }
  .counters div {
    padding: 13px 14px;
    background: rgba(19, 17, 32, 0.6);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 13px;
    display: grid;
    gap: 2px;
  }
  .counters b { font-size: 19px; }
  .counters span { font-size: 11.5px; color: #8d87a6; }

  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
  @media (max-width: 820px) { .two-col { grid-template-columns: 1fr; } }

  .latency-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 10px; }
  @media (max-width: 640px) { .latency-grid { grid-template-columns: 1fr; } }
  .lat-cell { display: flex; flex-direction: column; gap: 4px; padding: 12px; border: 1px solid rgba(139, 92, 240, 0.18); border-radius: 10px; background: rgba(139, 92, 240, 0.06); }
  .lat-cell .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.8px; opacity: 0.65; }
  .lat-cell .big { font-size: 20px; font-weight: 700; color: #efeaff; }
  .lat-cell .big.good { color: #4ade80; }
  .lat-cell .big.warn { color: #fbbf24; }
  .lat-cell .big.bad { color: #f87171; }
  .latency .card h2 .refreshed { font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.6px; padding: 3px 8px; border-radius: 999px; background: rgba(139, 92, 240, 0.16); color: #c4b5fd; }

  .card {
    padding: 18px;
    background: rgba(19, 17, 32, 0.75);
    border: 1px solid rgba(139, 92, 240, 0.18);
    border-radius: 16px;
  }
  .card h2 { margin: 0 0 12px; font-size: 14.5px; font-weight: 650; display: flex; justify-content: space-between; align-items: baseline; }
  .refreshed { font-size: 11px; color: #6f6a88; font-weight: 400; }
  .none { margin: 0; color: #6f6a88; font-size: 13px; }
  .rank { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .rank li { display: flex; align-items: baseline; gap: 10px; font-size: 13px; min-width: 0; }
  .rank .n { flex: 0 0 auto; min-width: 26px; text-align: right; color: #a78bfa; font-weight: 700; font-size: 12px; }
  .rank .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rank .a { color: #8d87a6; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .queries { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .queries li { display: flex; gap: 10px; font-size: 13px; align-items: baseline; }
  .queries .n { color: #a78bfa; font-weight: 700; font-size: 12px; min-width: 26px; text-align: right; }

  .events { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; max-height: 330px; overflow-y: auto; }
  .events li { display: flex; align-items: center; gap: 10px; font-size: 12.5px; }
  .e-dot { width: 7px; height: 7px; border-radius: 50%; background: #6f6a88; flex: 0 0 auto; }
  .e-play { background: #8b5cf6; box-shadow: 0 0 8px rgba(139, 92, 240, 0.8); }
  .e-search { background: #4d8bf0; }
  .e-download { background: #2fc48c; }
  .e-error { background: #f06464; }
  .e-app_open { background: #f0b429; }
  .e-type { color: #cbb8ff; min-width: 68px; }
  .e-meta { color: #b3add0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .e-time { margin-left: auto; color: #5e596f; font-size: 11px; }
  .foot { margin: 14px 0 0; color: #6f6a88; font-size: 11.5px; line-height: 1.6; }
</style>
