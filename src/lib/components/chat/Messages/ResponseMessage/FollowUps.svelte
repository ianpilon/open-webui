<script lang="ts">
	import Tooltip from '$lib/components/common/Tooltip.svelte';
	import { onMount, tick, getContext } from 'svelte';
	import { mobile } from '$lib/stores';

	const i18n = getContext('i18n');

	export let followUps: string[] = [];
	export let onClick: (followUp: string) => void = () => {};
</script>

{#if $mobile}
	<!-- Pilon family fork: on phones, one swipeable row of chips. Each chip is 36 px tall
	     inside a 44 px tall button so the finger target meets the minimum. -->
	<div
		class="mt-3 -mx-4 px-4 flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
	>
		{#each followUps as followUp, idx (idx)}
			<button
				class="flex-none h-11 flex items-center cursor-pointer"
				on:click={() => onClick(followUp)}
				aria-label={$i18n.t('Follow up: {{question}}', { question: followUp })}
			>
				<span
					class="h-9 px-3.5 flex items-center rounded-full bg-gray-100 dark:bg-gray-850 text-[14px] text-gray-800 dark:text-gray-100 whitespace-nowrap"
				>
					{followUp}
				</span>
			</button>
		{/each}
	</div>
{:else}
<div class="mt-4">
	<div class="text-sm font-normal">
		{$i18n.t('Follow up')}
	</div>

	<div class="flex flex-col text-left gap-1 mt-1.5">
		{#each followUps as followUp, idx (idx)}
			<Tooltip content={followUp} placement="top-start" className="line-clamp-1">
				<button
					class=" py-1 bg-transparent text-left text-sm flex items-center gap-2 text-gray-500 dark:text-gray-400 hover:text-black dark:hover:text-white transition cursor-pointer w-full"
					on:click={() => onClick(followUp)}
					aria-label={$i18n.t('Follow up: {{question}}', { question: followUp })}
				>
					<div class="line-clamp-1">
						{followUp}
					</div>
				</button>
			</Tooltip>

			{#if idx < followUps.length - 1}
				<hr class="border-gray-50 dark:border-gray-850/30" />
			{/if}
		{/each}
	</div>
</div>
{/if}
