<script lang="ts">
  import { settingsStore } from '$src/state/settings.svelte';
  import CommandBar from '$src/ui/components/CommandBar.svelte';

  let shortcutMod = $derived(settingsStore.platform === 'macos' ? 'Cmd' : 'Ctrl');
</script>

<div class="w-full space-y-4 px-6 py-4 md:px-8">
  <CommandBar title="Help & Support" subtitle="Keyboard shortcuts and community links" />
  <div class="rounded-[12px] border border-[var(--ak-outline)] bg-[var(--ak-surface)] p-5 text-[13px] text-[var(--ak-text-secondary)]">
    <ul class="space-y-2">
      <li><strong class="text-[var(--ak-text-primary)]">Space</strong> — Play / Pause</li>
      <li><strong class="text-[var(--ak-text-primary)]">{shortcutMod} + → / ←</strong> — Next / Previous track</li>
      <li><strong class="text-[var(--ak-text-primary)]">Ctrl + Alt + N / B</strong> — Next / Previous track, including while typing</li>
      <li><strong class="text-[var(--ak-text-primary)]">{shortcutMod} + K</strong> — Command Palette</li>
      <li><strong class="text-[var(--ak-text-primary)]">{shortcutMod} + F</strong> — Jump to Search</li>
      <li><strong class="text-[var(--ak-text-primary)]">Q / L</strong> — Toggle Queue / Lyrics panel</li>
      <li><strong class="text-[var(--ak-text-primary)]">M</strong> — Mute / Unmute</li>
    </ul>
  </div>
</div>
