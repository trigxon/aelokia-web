<script lang="ts">
  import type { Snippet } from 'svelte';
  import { waveTooltip } from './tooltip';

  interface Props {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'chip' | 'toggle';
    size?: 'sm' | 'md' | 'icon';
    active?: boolean;
    disabled?: boolean;
    tooltip?: string;
    type?: 'button' | 'submit';
    class?: string;
    onclick?: (e: MouseEvent) => void;
    children: Snippet;
  }

  let {
    variant = 'secondary',
    size = 'md',
    active = false,
    disabled = false,
    tooltip,
    type = 'button',
    class: className = '',
    onclick,
    children,
  }: Props = $props();

  const variantClasses: Record<string, string> = {
    primary:
      'bg-[var(--ak-accent)] text-[var(--ak-on-accent)] font-semibold border border-transparent hover:opacity-92',
    secondary:
      'ak-fluent-control text-[var(--ak-text-primary)]',
    toggle:
      'ak-fluent-control text-[var(--ak-text-primary)]',
    ghost:
      'bg-transparent text-[var(--ak-text-secondary)] border border-transparent hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]',
    danger:
      'bg-[var(--ak-danger)]/14 text-[var(--ak-danger)] border border-[var(--ak-danger)]/28 hover:bg-[var(--ak-danger)]/22',
    chip:
      'rounded-full border border-[var(--ak-outline-soft)] bg-[var(--ak-surface)] text-[var(--ak-text-secondary)] hover:bg-[var(--ak-wash-hover)] hover:text-[var(--ak-text-primary)]',
  };

  const sizeClasses: Record<string, string> = {
    // Fluent Button text is the 14px body style; small buttons step down one size.
    sm: 'h-[34px] px-3.5 text-[13px]',
    md: 'h-9 px-4 text-[14px]',
    icon: 'h-9 w-9 p-0',
  };
</script>

<button
  {type}
  {disabled}
  {onclick}
  use:waveTooltip={tooltip}
  aria-pressed={variant === 'chip' || variant === 'toggle' || active ? active : undefined}
  class="ak-press ak-btn-label inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 text-center leading-none whitespace-nowrap disabled:cursor-default disabled:opacity-45 {variant === 'chip' ? 'rounded-full' : 'rounded-[10px]'} {sizeClasses[size]} {variantClasses[variant]} {active ? '!bg-[var(--ak-accent)] !text-[var(--ak-on-accent)] !border-transparent font-semibold' : ''} {className}"
>
  {@render children()}
</button>
