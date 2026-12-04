<script lang="ts">
  import { cn } from '$lib/utils';

  let {
    value,
    min = 240,
    max = 900,
    label,
    onResize
  }: {
    /** Current width, in pixels, of the pane to the left of the divider. */
    value: number;
    min?: number;
    max?: number;
    label: string;
    onResize: (width: number) => void;
  } = $props();

  let dragging = $state(false);
  let originX = 0;
  let originValue = 0;

  const clamp = (width: number) => Math.min(max, Math.max(min, Math.round(width)));

  /** Svelte types `currentTarget` on element handlers, so no assertion is needed. */
  type HandlePointerEvent = PointerEvent & { currentTarget: EventTarget & HTMLElement };

  function pointerdown(event: HandlePointerEvent) {
    originX = event.clientX;
    originValue = value;
    dragging = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function pointermove(event: PointerEvent) {
    if (dragging) onResize(clamp(originValue + event.clientX - originX));
  }
  function endDrag() {
    dragging = false;
  }
  function keydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowLeft') onResize(clamp(value - step));
    else if (event.key === 'ArrowRight') onResize(clamp(value + step));
    else if (event.key === 'Home') onResize(min);
    else if (event.key === 'End') onResize(max);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!--
  A real separator rather than a decorative border: it is focusable, reports its
  position, and responds to Arrow keys so the pane is resizable without a mouse.
-->
<!-- ARIA's window-splitter pattern is a focusable separator, which Svelte's
     a11y rules assume is always non-interactive. -->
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
  onkeydown={keydown}
  class={cn(
    'group relative w-1.5 shrink-0 cursor-col-resize touch-none bg-border/70 transition-colors',
    'hover:bg-primary/45 focus-visible:bg-primary focus-visible:outline-none',
    dragging && 'bg-primary'
  )}
></div>
