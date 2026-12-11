<script lang="ts">
  import { version } from '$app/env';
  import '../app.css';
  import '#lib/styles/block-appearance.css';

  let { children } = $props();
</script>

<svelte:head>
  <title>dc-code-paste</title>
  <meta name="description" content="디씨인사이드 글쓰기용 리치 텍스트 복사 도구" />
  <meta name="dc-app-version" content={version} />
</svelte:head>

{@render children()}
