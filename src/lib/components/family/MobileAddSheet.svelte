<script lang="ts">
	// Pilon family fork: what the + button opens on a phone (family-design/mobile, screen 5).
	// Three tiles (Camera, Photos, Files) feed the composer's own inputFilesHandler, the same
	// path the desktop add menu and drag and drop use. Below them, on/off rows for web search
	// and each toggle filter (for example "Think harder"), then Skills.
	import { getContext } from 'svelte';
	import BottomSheet from './BottomSheet.svelte';
	import Camera from '../icons/Camera.svelte';
	import Photo from '../icons/Photo.svelte';
	import Document from '../icons/Document.svelte';
	import GlobeAlt from '../icons/GlobeAlt.svelte';
	import LightBulb from '../icons/LightBulb.svelte';
	import Sparkles from '../icons/Sparkles.svelte';
	import Cube from '../icons/Cube.svelte';
	import ChevronRight from '../icons/ChevronRight.svelte';

	const i18n: any = getContext('i18n');

	export let show = false;
	export let fileUploadEnabled = true;
	export let inputFilesHandler: (files: File[]) => void = () => {};
	export let showWebSearchButton = false;
	export let webSearchEnabled = false;
	export let toggleFilters: any[] = [];
	export let selectedFilterIds: string[] = [];
	export let showSkillsButton = false;
	export let onSkills: () => void = () => {};

	let cameraInput: HTMLInputElement;
	let photosInput: HTMLInputElement;
	let filesInput: HTMLInputElement;

	const picked = (e: Event) => {
		const input = e.target as HTMLInputElement;
		const list = Array.from(input.files ?? []);
		input.value = '';
		if (list.length > 0) {
			show = false;
			inputFilesHandler(list);
		}
	};

	const pick = (input: HTMLInputElement) => {
		if (!fileUploadEnabled) return;
		input?.click();
	};

	const toggleFilter = (id: string) => {
		selectedFilterIds = selectedFilterIds.includes(id)
			? selectedFilterIds.filter((f) => f !== id)
			: [...selectedFilterIds, id];
	};

	const hintFor = (filter: any) => {
		const d = filter?.description ?? filter?.meta?.description ?? '';
		if (d) return d;
		if ((filter?.name ?? '').toLowerCase() === 'think harder') return 'Slower, for hard problems';
		return '';
	};

	const tiles = [
		{ key: 'camera', label: 'Camera', icon: Camera },
		{ key: 'photos', label: 'Photos', icon: Photo },
		{ key: 'files', label: 'Files', icon: Document }
	];
</script>

<input
	bind:this={cameraInput}
	type="file"
	accept="image/*"
	capture="environment"
	class="hidden"
	on:change={picked}
/>
<input bind:this={photosInput} type="file" accept="image/*" multiple class="hidden" on:change={picked} />
<input bind:this={filesInput} type="file" multiple class="hidden" on:change={picked} />

<BottomSheet bind:show>
	<div class="grid grid-cols-3 gap-2 mb-3.5">
		{#each tiles as tile (tile.key)}
			<button
				type="button"
				disabled={!fileUploadEnabled}
				class="h-[88px] rounded-[18px] bg-gray-100 dark:bg-gray-850 flex flex-col items-center justify-center gap-2 text-sm text-gray-900 dark:text-gray-100 active:opacity-70 disabled:opacity-40"
				on:click={() =>
					pick(tile.key === 'camera' ? cameraInput : tile.key === 'photos' ? photosInput : filesInput)}
			>
				<svelte:component this={tile.icon} className="size-6" strokeWidth="1.6" />
				{tile.label}
			</button>
		{/each}
	</div>
	{#if !fileUploadEnabled}
		<div class="px-1.5 -mt-1.5 mb-3 text-[13px] text-gray-500">
			{$i18n.t('You do not have permission to upload files.')}
		</div>
	{/if}

	{#if showWebSearchButton}
		<button
			type="button"
			role="switch"
			aria-checked={webSearchEnabled}
			class="w-full h-[60px] mb-2 px-3.5 flex items-center gap-3.5 rounded-[18px] bg-gray-100 dark:bg-gray-850 text-left text-gray-900 dark:text-gray-100"
			on:click={() => (webSearchEnabled = !webSearchEnabled)}
		>
			<GlobeAlt className="size-[22px] shrink-0" strokeWidth="1.6" />
			<span class="flex-1 min-w-0">
				<span class="block text-base leading-tight">Search the web</span>
				<span class="block text-[13px] text-gray-500 truncate">Look up current facts</span>
			</span>
			<span
				class="relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors {webSearchEnabled
					? 'm-acc-bg'
					: 'bg-gray-200 dark:bg-gray-800'}"
			>
				<span
					class="absolute top-[2px] size-[27px] rounded-full bg-white shadow transition-all {webSearchEnabled
						? 'left-[22px]'
						: 'left-[2px]'}"
				></span>
			</span>
		</button>
	{/if}

	{#each toggleFilters ?? [] as filter (filter.id)}
		{@const on = selectedFilterIds.includes(filter.id)}
		{@const hint = hintFor(filter)}
		<button
			type="button"
			role="switch"
			aria-checked={on}
			class="w-full h-[60px] mb-2 px-3.5 flex items-center gap-3.5 rounded-[18px] bg-gray-100 dark:bg-gray-850 text-left text-gray-900 dark:text-gray-100"
			on:click={() => toggleFilter(filter.id)}
		>
			{#if filter?.icon}
				<img
					src={filter.icon}
					alt=""
					class="size-[22px] shrink-0 {filter.icon.includes('data:image/svg') ? 'dark:invert-[80%]' : ''}"
				/>
			{:else if (filter?.name ?? '').toLowerCase() === 'think harder'}
				<LightBulb className="size-[22px] shrink-0" strokeWidth="1.6" />
			{:else}
				<Sparkles className="size-[22px] shrink-0" strokeWidth="1.6" />
			{/if}
			<span class="flex-1 min-w-0">
				<span class="block text-base leading-tight">{filter.name}</span>
				{#if hint}
					<span class="block text-[13px] text-gray-500 truncate">{hint}</span>
				{/if}
			</span>
			<span
				class="relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors {on
					? 'm-acc-bg'
					: 'bg-gray-200 dark:bg-gray-800'}"
			>
				<span
					class="absolute top-[2px] size-[27px] rounded-full bg-white shadow transition-all {on
						? 'left-[22px]'
						: 'left-[2px]'}"
				></span>
			</span>
		</button>
	{/each}

	{#if showSkillsButton}
		<button
			type="button"
			class="w-full h-[60px] mb-2 px-3.5 flex items-center gap-3.5 rounded-[18px] bg-gray-100 dark:bg-gray-850 text-left text-gray-900 dark:text-gray-100"
			on:click={() => {
				show = false;
				onSkills();
			}}
		>
			<Cube className="size-[22px] shrink-0" strokeWidth="1.6" />
			<span class="flex-1 min-w-0">
				<span class="block text-base leading-tight">Skills</span>
				<span class="block text-[13px] text-gray-500 truncate">Add a skill to this message</span>
			</span>
			<ChevronRight className="size-[18px] shrink-0 text-gray-500" strokeWidth="2" />
		</button>
	{/if}
</BottomSheet>
