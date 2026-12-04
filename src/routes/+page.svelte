<script lang="ts">
  import type { PageProps } from './$types';
  import PlanView from '$lib/components/PlanView.svelte';
  import { createPlanApplication } from '$lib/browser-application';

  let { data }: PageProps = $props();
  const application = createPlanApplication(() => data.selectedProject);
</script>

<svelte:head><title>Enzyme</title></svelte:head>
<PlanView {data} {application} />
