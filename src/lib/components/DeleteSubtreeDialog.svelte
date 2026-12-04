<script lang="ts">
  import { TriangleAlert } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';

  let {
    title,
    descendantCount,
    onConfirm,
    onCancel
  }: { title: string; descendantCount: number; onConfirm: () => void; onCancel: () => void } = $props();
</script>

<Modal
  title="Delete this subtree?"
  description={descendantCount
    ? `“${title}” and ${descendantCount} descendant${descendantCount === 1 ? '' : 's'} will be removed. This cannot be undone.`
    : `“${title}” will be removed. This cannot be undone.`}
  tone="danger"
  onClose={onCancel}
>
  {#snippet icon()}<TriangleAlert class="size-4.5" aria-hidden="true" />{/snippet}

  <p class="rounded-lg bg-destructive-soft px-3 py-2.5 text-xs leading-relaxed text-destructive">
    Items outside the subtree that depend on it will block the delete, so your schedule stays valid.
  </p>

  {#snippet footer()}
    <!-- Cancel is intentionally the first focusable control and therefore the safe default. -->
    <Button variant="secondary" onclick={onCancel}>Cancel</Button>
    <Button variant="danger" onclick={onConfirm}>Delete subtree</Button>
  {/snippet}
</Modal>
