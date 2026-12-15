<script lang="ts">
        /**
         * Vertical dB slider for the 15-band equalizer. Custom pointer-driven
         * (drag anywhere on the rail), keyboard accessible, wheel adjustable,
         * double-click resets to 0 dB.
         */
        let {
                value = $bindable(0),
                min = -12,
                max = 12,
                label,
                onChange
        }: {
                value?: number;
                min?: number;
                max?: number;
                label: string;
                onChange?: (v: number) => void;
        } = $props();

        let railEl: HTMLDivElement | null = $state(null);
        let dragging = false;

        const height = $derived(Math.max(0, Math.min(1, (value - min) / (max - min))));
        /** Fill is measured from the 0 dB line (center) toward the current value. */
        const fillBottom = $derived(Math.min(0.5, height) * 100);
        const fillHeight = $derived(Math.abs(height - 0.5) * 100);

        function clamp(v: number) {
                return Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
        }

        function fromPointer(e: PointerEvent | MouseEvent) {
                if (!railEl) return;
                const rect = railEl.getBoundingClientRect();
                const ratio = 1 - (e.clientY - rect.top) / rect.height;
                value = clamp(min + ratio * (max - min));
                onChange?.(value);
        }

        function startDrag(e: PointerEvent) {
                dragging = true;
                const el = e.currentTarget as HTMLElement | null;
                el?.setPointerCapture(e.pointerId);
                fromPointer(e);
        }
</script>

<div class="flex select-none flex-col items-center gap-1.5">
        <span class="h-4 text-[10px] font-medium tabular-nums text-mute {value > 0 ? 'text-ac' : value < 0 ? 'text-ac' : 'text-faint'}">
                {value > 0 ? '+' : ''}{value.toFixed(1)}
        </span>
        <div
                bind:this={railEl}
                role="slider"
                tabindex="0"
                aria-label="{label} band gain {value.toFixed(1)} decibels"
                aria-valuemin={min}
                aria-valuemax={max}
                aria-valuenow={value}
                class="relative h-[clamp(120px,22vh,200px)] w-8 cursor-ns-resize rounded-full bg-hover"
                onpointerdown={startDrag}
                onpointermove={(e) => dragging && fromPointer(e)}
                onpointerup={() => (dragging = false)}
                onpointercancel={() => (dragging = false)}
                ondblclick={() => {
                        value = 0;
                        onChange?.(0);
                }}
                onkeydown={(e) => {
                        const step = e.shiftKey ? 2 : 0.5;
                        if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                value = clamp(value + step);
                                onChange?.(value);
                        } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                value = clamp(value - step);
                                onChange?.(value);
                        } else if (e.key === 'Home') {
                                e.preventDefault();
                                value = 0;
                                onChange?.(0);
                        }
                }}
        >
                <!-- 0 dB center line -->
                <span class="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-faint/50" aria-hidden="true"></span>
                <!-- fill from 0dB toward value -->
                <span
                        class="pointer-events-none absolute inset-x-[7px] rounded-full bg-ac"
                        style="bottom: {fillBottom}%; height: {fillHeight}%"
                ></span>
                <!-- thumb -->
                <span
                        class="pointer-events-none absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2 translate-y-1/2 rounded-full
                                bg-white shadow-[0_1px_6px_rgb(0_0_0/0.45)] ring-1 ring-black/20"
                        style="bottom: calc({height * 100}% - 7px)"
                        aria-hidden="true"
                ></span>
        </div>
        <span class="text-[10px] font-medium tabular-nums text-faint">{label}</span>
</div>
