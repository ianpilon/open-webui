<script lang="ts">
	// Pilon family fork: phone bottom sheet. Rises from the bottom over a dark scrim.
	// Closes on: scrim tap, Escape, dragging the handle (or the top of the sheet) down.
	import { onDestroy, tick } from 'svelte';
	import { fade, fly } from 'svelte/transition';

	export let show = false;
	export let title = '';
	export let subtitle = '';
	export let onClose: () => void = () => {};

	let sheet: HTMLDivElement;
	let dragY = 0;
	let startY: number | null = null;

	const close = () => {
		show = false;
		onClose();
	};

	// Move the sheet to <body> so no parent's overflow or transform clips it.
	const portal = (node: HTMLElement) => {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	};

	const down = (e: TouchEvent) => {
		startY = e.touches[0].clientY;
	};
	const move = (e: TouchEvent) => {
		if (startY === null) return;
		dragY = Math.max(0, e.touches[0].clientY - startY);
	};
	const up = () => {
		if (dragY > 90) close();
		dragY = 0;
		startY = null;
	};

	const key = (e: KeyboardEvent) => {
		if (show && e.key === 'Escape') close();
	};

	let prevOverflow = '';
	$: if (typeof document !== 'undefined') {
		if (show) {
			prevOverflow = document.body.style.overflow;
			document.body.style.overflow = 'hidden';
			tick().then(() => sheet?.focus());
		} else {
			document.body.style.overflow = prevOverflow;
		}
	}
	onDestroy(() => {
		if (typeof document !== 'undefined') document.body.style.overflow = prevOverflow;
	});
</script>

<svelte:window on:keydown={key} />

{#if show}
	<div use:portal class="fixed inset-0 z-[90]">
		<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
		<div class="absolute inset-0 bg-black/60" transition:fade={{ duration: 150 }} on:click={close} />
		<div
			bind:this={sheet}
			tabindex="-1"
			role="dialog"
			aria-modal="true"
			aria-label={title || 'Menu'}
			class="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-[28px] bg-white dark:bg-gray-900 px-4 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] outline-none shadow-[0_-20px_60px_rgba(0,0,0,0.45)]"
			style="outline: none; transform: translateY({dragY}px); transition: {startY === null ? 'transform 150ms' : 'none'}"
			transition:fly={{ y: 400, duration: 220 }}
		>
			<div
				class="-mx-4 -mt-2 pt-2 pb-3 touch-none"
				on:touchstart={down}
				on:touchmove={move}
				on:touchend={up}
			>
				<div class="mx-auto h-[5px] w-10 rounded-full bg-gray-300 dark:bg-gray-600" />
			</div>
			{#if title}
				<div class="px-1.5 text-xl font-semibold text-gray-900 dark:text-white">{title}</div>
			{/if}
			{#if subtitle}
				<div class="px-1.5 pt-0.5 text-sm text-gray-500">{subtitle}</div>
			{/if}
			<div class={title || subtitle ? 'pt-4' : ''}>
				<slot {close} />
			</div>
		</div>
	</div>
{/if}
