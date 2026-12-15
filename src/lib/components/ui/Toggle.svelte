<script lang="ts">
	let {
		checked = $bindable(false),
		onChange,
		label,
		disabled = false
	}: {
		checked?: boolean;
		onChange?: (v: boolean) => void;
		label: string;
		disabled?: boolean;
	} = $props();

	function toggle() {
		if (disabled) return;
		checked = !checked;
		onChange?.(checked);
	}
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	aria-label={label}
	{disabled}
	onclick={toggle}
	class="relative h-[22px] w-[40px] shrink-0 rounded-full transition-colors duration-200 {checked
		? 'bg-ac'
		: 'bg-hover'} {disabled ? 'opacity-40' : ''}"
>
	<span
		class="absolute top-[3px] left-[3px] h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 {checked
			? 'translate-x-[18px]'
			: ''}"
	></span>
</button>
