<script lang="ts">
  import AppRoot from '$src/features/settings/AppRoot.svelte';
  import AdminConsole from '$src/ui/admin/AdminConsole.svelte';

  // The admin console is a standalone entry at /admin (SPA rewrite serves this
  // same document; the branch is resolved once at mount).
  const isAdmin = typeof location !== 'undefined' && location.pathname.split('?')[0].startsWith('/admin');
</script>

{#if isAdmin}
  <AdminConsole />
{:else}
  <AppRoot />
{/if}
