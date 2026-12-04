<script lang="ts">
  import { untrack } from 'svelte';
  import { CalendarDays, CalendarOff } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import { formatDayLabel } from '$lib/explain';
  import type { WbsProject } from '$lib/wbs';

  type ProjectSchedule = WbsProject['schedule'];

  let {
    schedule,
    projectFinish,
    disabled,
    readOnly = false,
    onSave,
    onClose
  }: {
    schedule: ProjectSchedule;
    projectFinish?: string;
    disabled: boolean;
    readOnly?: boolean;
    onSave: (schedule: ProjectSchedule) => void;
    onClose: () => void;
  } = $props();

  let startDate = $state(untrack(() => schedule.startDate));
  let nonWorkingDates = $state(untrack(() => schedule.nonWorkingDates.join(', ')));

  const parsedDates = $derived(
    nonWorkingDates
      .split(',')
      .map((date) => date.trim())
      .filter(Boolean)
  );
  const dirty = $derived(
    startDate !== schedule.startDate || parsedDates.join(',') !== schedule.nonWorkingDates.join(',')
  );

  function save() {
    if (readOnly || !startDate) return;
    onSave({ startDate, workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: parsedDates });
  }
</script>

<Modal title="Project calendar" description="Every calculated date is derived from this working calendar." {onClose}>
  {#snippet icon()}<CalendarDays class="size-4.5" aria-hidden="true" />{/snippet}

  <div class="space-y-3">
    {#if readOnly}
      <dl class="space-y-3 text-sm">
        <div>
          <dt class="text-xs text-muted-foreground">Project start</dt>
          <dd>{schedule.startDate}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Working weekdays</dt>
          <dd>
            {schedule.workingWeekdays
              .map((day) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day])
              .join(', ')}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Non-working dates</dt>
          <dd>{schedule.nonWorkingDates.join(', ') || 'None'}</dd>
        </div>
      </dl>
    {:else}
      <Field label="Project start">
        <input id="project-start" type="date" bind:value={startDate} class={inputClass} />
      </Field>

      <Field label="Non-working dates" hint="Comma separated ISO dates, e.g. 2026-08-07, 2026-12-25">
        <input bind:value={nonWorkingDates} placeholder="2026-08-07, 2026-12-25" class={inputClass} />
      </Field>

      <div class="flex flex-wrap items-center gap-1.5">
        <Chip>Mon–Fri working week</Chip>
        {#each parsedDates as date (date)}
          <Chip tone="warning"><CalendarOff class="size-3" aria-hidden="true" />{formatDayLabel(date)}</Chip>
        {/each}
      </div>
    {/if}

    {#if projectFinish}
      <p class="rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
        Calculated project finish: <span class="font-semibold text-foreground tabular-nums">{projectFinish}</span>
      </p>
    {/if}
  </div>

  {#snippet footer()}
    <Button onclick={onClose}>Close</Button>
    {#if !readOnly}<Button variant="primary" onclick={save} disabled={disabled || !startDate || !dirty}
        >Save calendar</Button
      >{/if}
  {/snippet}
</Modal>
