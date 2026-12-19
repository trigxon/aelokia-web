<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    class?: string;
    children: Snippet;
  }

  let { class: className = '', children }: Props = $props();
</script>

<div class="ak-enter {className}" style:--ak-rise="8px" style:--ak-delay="0ms">
  {@render children()}
</div>
