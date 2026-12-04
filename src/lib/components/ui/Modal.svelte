<script lang="ts">
  import { Dialog } from 'bits-ui';
  import { X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    title,
    description,
    icon,
    tone = 'primary',
    size = 'md',
    onClose,
    children,
    footer
  }: {
    /** Visible heading. Also becomes the dialog's accessible name. */
    title: string;
    description?: string;
    icon?: Snippet;
    tone?: 'primary' | 'danger';
    size?: 'md' | 'lg';
    onClose: () => void;
    children: Snippet;
    footer?: Snippet;
  } = $props();
</script>

<Dialog.Root
  open
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="animate-overlay-in fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />
    <Dialog.Content
      class={cn(
        'animate-dialog-in fixed top-1/2 left-1/2 z-50 w-[min(94vw,var(--modal-width))] -translate-x-1/2 -translate-y-1/2',
        'max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl shadow-black/20 outline-none',
        size === 'lg' ? '[--modal-width:44rem]' : '[--modal-width:30rem]'
      )}
    >
      <div class="mb-4 flex items-start gap-3 pr-9">
        {#if icon}
          <span
            class={cn(
              'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
              tone === 'danger' ? 'bg-destructive-soft text-destructive' : 'bg-primary-soft text-accent-foreground'
            )}
          >
            {@render icon()}
          </span>
        {/if}
        <div class="min-w-0 flex-1">
          <Dialog.Title class="text-base leading-snug font-semibold tracking-tight">{title}</Dialog.Title>
          {#if description}
            <Dialog.Description class="mt-1 text-sm text-muted-foreground">{description}</Dialog.Description>
          {/if}
        </div>
      </div>

      {@render children()}

      {#if footer}
        <div class="mt-5 flex items-center justify-end gap-2">{@render footer()}</div>
      {/if}

      <!-- Visually in the header, but last in DOM order so dialogs with a form
           naturally autofocus their first field instead of this exit control. -->
      <Dialog.Close
        aria-label="Close dialog"
        class="absolute top-4 right-4 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <X class="size-4" aria-hidden="true" />
      </Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
