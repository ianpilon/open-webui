<script lang="ts">
	// Pilon family fork: phone "Who should answer?" sheet. Opened from the model name in the
	// top bar. Picking a model sets selectedModels = [id], the same value ModelSelector's
	// single-select path writes (Selector.svelte: values = [item.value]).
	import { models } from '$lib/stores';
	import BottomSheet from './BottomSheet.svelte';

	export let show = false;
	export let selectedModels: string[] = [''];

	$: visible = ($models ?? []).filter((m) => !(m?.info?.meta?.hidden ?? false));
	$: current = selectedModels?.[0] ?? '';

	const pick = (id: string) => {
		selectedModels = [id];
		show = false;
	};

	// Simple glyph per model: graduation cap for a tutor, lightning for the rest.
	const isTutor = (m) => /tutor|socrates/i.test(`${m?.name ?? ''} ${m?.id ?? ''}`);
</script>

<BottomSheet bind:show title="Who should answer?" subtitle="You can change this any time in the chat.">
	<div class="flex flex-col gap-2" role="radiogroup" aria-label="Who should answer?">
		{#each visible as m (m.id)}
			{@const sel = m.id === current}
			<button
				type="button"
				role="radio"
				aria-checked={sel}
				class="flex min-h-[72px] w-full items-center gap-3.5 rounded-[18px] bg-gray-100 p-3.5 text-left dark:bg-gray-850 {sel
					? 'm-acc-ring'
					: ''}"
				on:click={() => pick(m.id)}
			>
				<div
					class="flex size-11 flex-none items-center justify-center rounded-[14px] bg-gray-200 text-gray-800 dark:bg-gray-800 dark:text-gray-100"
				>
					{#if isTutor(m)}
						<svg viewBox="0 0 24 24" class="size-[22px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 9 10-5 10 5-10 5Z" /><path d="M6 11v5c3 2 9 2 12 0v-5" /></svg>
					{:else}
						<svg viewBox="0 0 24 24" class="size-[22px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7Z" /></svg>
					{/if}
				</div>
				<div class="min-w-0 flex-1">
					<div class="text-base font-semibold text-gray-900 dark:text-white">{m.name}</div>
					{#if m?.info?.meta?.description}
						<div class="text-sm leading-snug text-gray-500 line-clamp-2">
							{m.info.meta.description}
						</div>
					{/if}
				</div>
				<div
					class="size-6 flex-none rounded-full {sel
						? 'border-[7px]'
						: 'border-2 border-gray-300 dark:border-gray-600'}"
					style={sel ? 'border-color: var(--m-acc)' : ''}
				></div>
			</button>
		{/each}
	</div>
</BottomSheet>
