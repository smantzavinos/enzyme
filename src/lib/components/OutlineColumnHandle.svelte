<script lang="ts">
  import { cn } from '$lib/utils';

  let {
    value,
    min,
    max,
    label,
    onResize,
    onReset
  }: {
    value: number;
    min: number;
    max: number;
    label: string;
    onResize: (width: number) => void;
    onReset: () => void;
  } = $props();

  let dragging = $state(false);
  let originX = 0;
  let originValue = 0;

  const clamp = (width: number) => Math.min(max, Math.max(min, Math.round(width)));

  type HandlePointerEvent = PointerEvent & { currentTarget: EventTarget & HTMLElement };

  function pointerdown(event: HandlePointerEvent) {
    originX = event.clientX;
    originValue = value;
    dragging = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }
  function pointermove(event: PointerEvent) {
    if (dragging) onResize(clamp(originValue + event.clientX - originX));
  }
  function endDrag() {
    dragging = false;
  }
  function keydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 32 : 8;
    if (event.key === 'ArrowLeft') onResize(clamp(value - step));
    else if (event.key === 'ArrowRight') onResize(clamp(value + step));
    else if (event.key === 'Home') onResize(min);
    else if (event.key === 'End') onResize(max);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  tabindex="0"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={max}
  onpointerdown={pointerdown}
  onpointermove={pointermove}
  onpointerup={endDrag}
  onpointercancel={endDrag}
  ondblclick={() => onReset()}
  onkeydown={keydown}
  class={cn(
    'absolute top-0 right-0 z-10 h-full w-1.5 cursor-col-resize touch-none bg-transparent',
    'hover:bg-primary/45 focus-visible:bg-primary focus-visible:outline-none',
    dragging && 'bg-primary'
  )}
></div>
