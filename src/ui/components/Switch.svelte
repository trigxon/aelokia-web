<script lang="ts">
  interface Props {
    checked?: boolean;
    disabled?: boolean;
    label?: string;
    onchange?: (checked: boolean) => void;
  }

  let {
    checked = $bindable(false),
    disabled = false,
    label,
    onchange,
  }: Props = $props();
</script>

<span class="ak-switch" data-disabled={disabled}>
  <input
    type="checkbox"
    role="switch"
    aria-label={label}
    {disabled}
    bind:checked
    onchange={(event) => onchange?.(event.currentTarget.checked)}
  />
  <span class="ak-switch-track" aria-hidden="true">
    <span class="ak-switch-knob"></span>
  </span>
</span>

<style>
  .ak-switch {
    position: relative;
    display: inline-grid;
    flex: none;
    inline-size: 40px;
    block-size: 20px;
    vertical-align: middle;
  }

  .ak-switch[data-disabled="true"] {
    opacity: 0.42;
  }

  input {
    position: absolute;
    z-index: 1;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  input:disabled {
    cursor: default;
  }

  .ak-switch-track {
    display: flex;
    align-items: center;
    padding-inline: 3px;
    border: 1px solid var(--ak-text-tertiary);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.02);
    transition:
      background-color var(--ak-motion-fast) var(--ease-wave),
      border-color var(--ak-motion-fast) var(--ease-wave);
  }

  /* Unchecked only: this selector outranks the :checked fill below. */
  :global(:root[data-theme="light"]) input:not(:checked) + .ak-switch-track {
    background: rgba(0, 0, 0, 0.02);
  }

  .ak-switch-knob {
    inline-size: 12px;
    block-size: 12px;
    border-radius: 999px;
    background: var(--ak-text-secondary);
    transition:
      translate var(--ak-motion-normal) var(--ease-wave),
      scale var(--ak-motion-fast) var(--ease-wave),
      background-color var(--ak-motion-fast) var(--ease-wave);
  }

  input:not(:disabled):active + .ak-switch-track .ak-switch-knob {
    scale: calc(1 - 0.12 * var(--ak-motion-factor));
  }

  input:checked + .ak-switch-track {
    border-color: var(--ak-accent);
    background: var(--ak-accent);
  }

  input:checked + .ak-switch-track .ak-switch-knob {
    translate: 20px;
    background: var(--ak-on-accent);
  }

  .ak-switch:dir(rtl) input:checked + .ak-switch-track .ak-switch-knob {
    translate: -20px;
  }

  input:focus-visible + .ak-switch-track {
    outline: 2px solid var(--ak-focus-ring);
    outline-offset: 2px;
  }

  @media (hover: hover) and (pointer: fine) {
    /* Fluent ToggleSwitch: the 12px knob grows to 14px under the pointer. */
    input:not(:disabled):not(:active):hover + .ak-switch-track .ak-switch-knob {
      scale: calc(1 + 0.17 * var(--ak-motion-factor));
    }

    input:not(:disabled):not(:checked):hover + .ak-switch-track {
      border-color: var(--ak-text-secondary);
      background: var(--ak-wash-hover);
    }

    input:checked:not(:disabled):hover + .ak-switch-track {
      background: color-mix(in srgb, var(--ak-accent) 90%, transparent);
    }
  }
</style>
