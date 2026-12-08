<script lang="ts" module>
	export type LibraryFile = {
		storageKey: string;
		folderId?: string | null;
		mime: string;
		size: number;
		width: number | null;
		height: number | null;
		altText: string | null;
		meta: {
			cover?: { v?: number } | null;
			preview?: { v?: number } | null;
			thumb?: { v?: number } | null;
			animated?: boolean;
			durationMs?: number | null;
		} | null;
	};
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { Check, ImageOff, Play } from '@lucide/svelte';
	import { dialogFocus } from '#lib/components/dialog-focus.js';
	import { coverUrl, thumbUrl } from '#lib/domain/media-layout.js';
	import { MAX_IMAGES_PER_SEGMENT } from '#lib/domain/media-limits.js';
	import { formatDuration } from '#lib/domain/video-rules.js';

	let {
		card,
		busy = false,
		imageLimit = MAX_IMAGES_PER_SEGMENT,
		onAttach,
		onClose
	}: {
		/** What the card being added to already holds. */
		card: { images: number; video: boolean; room: number };
		busy?: boolean;
		imageLimit?: number;
		onAttach: (files: LibraryFile[]) => void;
		onClose: () => void;
	} = $props();

	let files = $state<LibraryFile[]>([]);
	let folders = $state<{ id: string; name: string }[]>([]);
	let folderFilter = $state('');
	let folderName = $state('');
	let folderProblem = $state('');
	let selectedForFolder = $state<string[]>([]);
	let folderSelectMode = $state(false);
	let foldersByKey = $state<[string, string][]>([]);
	let moveFolder = $state('');
	let next = $state<string | null>(null);
	let loading = $state(false);
	let loaded = $state(false);
	let problem = $state<string | null>(null);
	let picked = $state<string[]>([]);
	let broken = $state<string[]>([]);

	const isVideo = (f: LibraryFile) => f.mime.toLowerCase().startsWith('video/');
	const isAnimated = (f: LibraryFile) =>
		f.mime.toLowerCase() === 'image/gif' || Boolean(f.meta?.animated);
	const pickedFiles = $derived(
		picked.flatMap((key) => files.filter((f) => f.storageKey === key).slice(0, 1))
	);
	const pickedVideo = $derived(pickedFiles.some(isVideo));

	async function load(before: string | null) {
		loading = true;
		problem = null;
		try {
			const params = new URLSearchParams();
			if (before) params.set('before', before);
			if (folderFilter) params.set('folder', folderFilter);
			const query = params.size ? `?${params}` : '';
			const res = await fetch(`/api/media${query}`);
			const data = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(data.error || 'Could not load your media');
			const seen = new Set(files.map((f) => f.storageKey));
			const folderByKey = new Map(foldersByKey);
			const incoming = ((data.items ?? []) as LibraryFile[]).filter(
				(file) => !seen.has(file.storageKey)
			);
			if (folderFilter) {
				files = files.filter((file) =>
					folderFilter === '__unfiled' ? !file.folderId : file.folderId === folderFilter
				);
			}
			files = [
				...files.map((file) => ({
					...file,
					folderId: folderByKey.get(file.storageKey) ?? file.folderId ?? null
				})),
				...incoming.map((file) => ({
					...file,
					folderId: folderByKey.get(file.storageKey) ?? file.folderId ?? null
				}))
			];
			next = typeof data.next === 'string' ? data.next : null;
			loaded = true;
		} catch (e) {
			problem = e instanceof Error ? e.message : 'Could not load your media';
		} finally {
			loading = false;
		}
	}

	async function loadFolders() {
		const res = await fetch('/api/media/folders');
		if (!res.ok) return;
		const data = await res.json();
		folders = data.folders ?? [];
		foldersByKey = (data.items ?? []).map((item: { storageKey: string; folderId: string }) => [
			item.storageKey,
			item.folderId
		]);
		const folderByKey = new Map(foldersByKey);
		files = files.map((file) => ({
			...file,
			folderId: folderByKey.get(file.storageKey) ?? file.folderId ?? null
		}));
	}
	async function createFolder() {
		folderProblem = '';
		const name = folderName.trim();
		if (!name) {
			folderProblem = 'Enter a folder name';
			return;
		}
		if (folders.some((folder) => folder.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
			folderProblem = 'A folder with that name already exists';
			return;
		}
		const res = await fetch('/api/media/folders', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ name })
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			folderProblem = data.error || 'Could not create folder';
			return;
		}
		folders = [...folders, data];
		folderName = '';
		folderProblem = '';
	}
	async function moveSelected() {
		folderProblem = '';
		if (!selectedForFolder.length || !moveFolder) return;
		const res = await fetch('/api/media/folders', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ folderId: moveFolder, keys: selectedForFolder })
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			folderProblem = data.error || 'Could not move media';
			return;
		}
		const moved = new Set(selectedForFolder);
		files = files.map((file) =>
			moved.has(file.storageKey) ? { ...file, folderId: moveFolder } : file
		);
		if (folderFilter === '__unfiled' || (folderFilter && folderFilter !== moveFolder)) {
			files = files.filter((file) => !moved.has(file.storageKey));
		}
		foldersByKey = [
			...foldersByKey.filter(([key]) => !moved.has(key)),
			...Array.from(moved, (key) => [key, moveFolder] as [string, string])
		];
		selectedForFolder = [];
		folderSelectMode = false;
		moveFolder = '';
	}
	onMount(() => {
		void load(null);
		void loadFolders();
	});

	const canObserve = typeof IntersectionObserver === 'function';
	let scroller = $state<HTMLElement | null>(null);

	/**
	 * Load the next page as the end of the list comes into view. The marker is
	 * re-created for each page, so a page too short to scroll still loads the
	 * one after it.
	 */
	function loadNearEnd(node: HTMLElement) {
		if (!canObserve) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting) && next && !loading && !problem) {
					void load(next);
				}
			},
			{ root: scroller, rootMargin: '240px' }
		);
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}

	/** Why `f` cannot be picked now, mirroring what the server refuses. */
	function blocked(f: LibraryFile): string | null {
		if (picked.includes(f.storageKey)) return null;
		if (broken.includes(f.storageKey)) return 'This file could not be loaded';
		if (card.video) return 'This post has a video, which goes on its own';
		if (isVideo(f)) {
			if (card.images > 0) return 'A video needs a post of its own';
			if (picked.length) return 'A video goes on its own';
			return null;
		}
		if (pickedVideo) return 'A video goes on its own';
		if (picked.length >= card.room) {
			return card.room > 0 ? `A post takes at most ${imageLimit} images` : 'This post is full';
		}
		return null;
	}

	// Why the last tapped file can't be picked: a greyed tile's reason is
	// otherwise only in a tooltip, which a touch screen never shows.
	let notice = $state<string | null>(null);

	/** When the card itself is why nothing can be picked, said once above the files. */
	const cardNotice = $derived(
		card.video
			? 'This post has a video, which goes on its own.'
			: card.room === 0
				? `This post already has ${imageLimit} images. Remove one to attach another.`
				: null
	);

	function toggle(f: LibraryFile) {
		if (busy) return;
		const reason = blocked(f);
		if (picked.includes(f.storageKey)) {
			picked = picked.filter((key) => key !== f.storageKey);
			notice = null;
		} else if (reason) {
			notice = reason;
		} else {
			picked = [...picked, f.storageKey];
			notice = null;
		}
	}

	const describe = (f: LibraryFile) =>
		f.altText || (isVideo(f) ? 'Video without a description' : 'Image without alt text');

	const attachLabel = $derived(
		busy
			? 'Attaching…'
			: picked.length > 1
				? `Attach ${picked.length}`
				: pickedVideo
					? 'Attach video'
					: 'Attach'
	);
</script>

<div
	role="presentation"
	class="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
	onclick={(e) => {
		if (e.target === e.currentTarget && !busy) onClose();
	}}
>
	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="media-library-title"
		aria-describedby="media-library-body"
		data-testid="media-library"
		class="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-[1.5rem] border border-stone-200/80 bg-white/95 p-5 shadow-[0_16px_40px_-12px_rgb(28_25_23/0.15)] backdrop-blur-xl"
		use:dialogFocus={{ onEscape: () => !busy && onClose() }}
	>
		<h2 id="media-library-title" class="text-sm font-semibold">Your media</h2>
		<p id="media-library-body" class="mt-1 text-xs text-[var(--muted)]">
			Images and videos used in your posts. Attaching one stores nothing new, and you can change its
			alt text in this post without changing the others.
		</p>

		<div class="mt-3 flex gap-2">
			<select
				aria-label="Filter media folder"
				bind:value={folderFilter}
				onchange={() => {
					files = [];
					next = null;
					loaded = false;
					selectedForFolder = [];
					picked = [];
					void load(null);
				}}
				class="min-w-0 flex-1 rounded-lg border border-stone-200 px-2 py-1 text-xs"
				><option value="">All media</option><option value="__unfiled">Unfiled</option
				>{#each folders as folder (folder.id)}<option value={folder.id}>{folder.name}</option
					>{/each}</select
			>
			<input
				aria-label="New folder name"
				bind:value={folderName}
				placeholder="New folder"
				maxlength="60"
				class="w-28 rounded-lg border border-stone-200 px-2 py-1 text-xs"
			/>
			<button
				type="button"
				onclick={() => void createFolder()}
				class="rounded-lg border px-2 text-xs">Create</button
			>
		</div>
		<button
			type="button"
			onclick={() => {
				folderSelectMode = !folderSelectMode;
				selectedForFolder = [];
				moveFolder = '';
			}}
			aria-pressed={folderSelectMode}
			class="mt-1 rounded-lg border px-2 py-1 text-[10px] text-stone-600"
		>
			{folderSelectMode ? 'Done selecting' : 'Select files to move'}
		</button>
		{#if folderProblem}<p role="alert" class="text-xs text-red-700">{folderProblem}</p>{/if}
		<div class="mt-3 min-h-0 flex-1 overflow-y-auto" bind:this={scroller}>
			{#if cardNotice && files.length}
				<p
					class="mb-2 rounded-xl bg-stone-100 px-3 py-2 text-xs font-medium text-stone-600"
					data-testid="media-library-card-notice"
				>
					{cardNotice}
				</p>
			{/if}
			{#if !loaded && loading}
				<p class="py-8 text-center text-xs font-medium text-stone-500">Loading…</p>
			{:else if !loaded && problem}
				<div class="flex flex-col items-center gap-2 py-8" role="alert">
					<p class="text-xs font-medium text-red-700">{problem}</p>
					<button
						type="button"
						data-testid="media-library-retry"
						onclick={() => void load(null)}
						class="rounded-full border border-stone-200 px-3 py-1.5 text-xs font-bold text-stone-700 hover:border-stone-300 pointer-coarse:py-2.5"
					>
						Try again
					</button>
				</div>
			{:else if loaded && files.length === 0}
				<p class="py-8 text-center text-xs font-medium text-stone-500">
					Nothing here yet. Images and videos you attach to posts show up here.
				</p>
			{:else}
				{#if selectedForFolder.length}
					<div class="mb-2 flex items-center gap-2">
						<span class="text-xs">{selectedForFolder.length} selected</span>
						<select
							aria-label="Destination folder"
							bind:value={moveFolder}
							class="min-w-0 flex-1 rounded-lg border border-stone-200 px-2 py-1 text-xs"
						>
							<option value="">Choose folder</option>
							{#each folders as folder (folder.id)}<option value={folder.id}>{folder.name}</option
								>{/each}
						</select>
						<button
							type="button"
							onclick={() => void moveSelected()}
							disabled={!moveFolder}
							class="rounded-full bg-stone-900 px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
							>Move</button
						>
						<button
							type="button"
							onclick={() => {
								selectedForFolder = [];
								folderSelectMode = false;
								moveFolder = '';
							}}
							class="rounded-full border px-3 py-1 text-xs">Cancel</button
						>
					</div>
				{/if}
				<ul class="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Your media">
					{#each files.filter( (f) => (folderFilter === '__unfiled' ? !f.folderId : folderFilter ? f.folderId === folderFilter : true) ) as f (f.storageKey)}
						{@const reason = blocked(f)}
						{@const on = picked.includes(f.storageKey)}
						{@const cover = isVideo(f) ? coverUrl(f) : null}
						<li>
							<button
								type="button"
								data-testid="media-library-file"
								data-key={f.storageKey}
								aria-pressed={folderSelectMode ? selectedForFolder.includes(f.storageKey) : on}
								aria-label={reason ? `${describe(f)}. ${reason}` : describe(f)}
								title={reason ?? f.altText ?? undefined}
								aria-disabled={reason ? 'true' : undefined}
								disabled={busy}
								onclick={() => {
									if (folderSelectMode) {
										if (selectedForFolder.includes(f.storageKey)) {
											selectedForFolder = selectedForFolder.filter((key) => key !== f.storageKey);
										} else if (selectedForFolder.length < 100) {
											selectedForFolder = [...selectedForFolder, f.storageKey];
										} else {
											folderProblem = 'Move up to 100 files at a time';
										}
										return;
									}
									toggle(f);
								}}
								class="relative block aspect-square w-full overflow-hidden rounded-xl border border-stone-200/80 bg-stone-100 transition hover:border-stone-400 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
							>
								{#if broken.includes(f.storageKey)}
									<span class="flex h-full w-full items-center justify-center text-stone-400">
										<ImageOff class="h-5 w-5" />
									</span>
								{:else if isVideo(f)}
									{#if cover}
										<img
											src={cover}
											alt=""
											loading="lazy"
											class="h-full w-full object-cover"
											onerror={() => (broken = [...broken, f.storageKey])}
										/>
									{:else}
										<span class="block h-full w-full bg-stone-800"></span>
									{/if}
									<span
										class="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white"
									>
										<Play class="h-2.5 w-2.5 fill-current" />
										{f.meta?.durationMs ? formatDuration(f.meta.durationMs) : 'Video'}
									</span>
								{:else}
									<img
										src={thumbUrl(f)}
										alt=""
										loading="lazy"
										class="h-full w-full object-cover"
										onerror={() => (broken = [...broken, f.storageKey])}
									/>
									{#if isAnimated(f)}
										<span
											class="absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white"
										>
											GIF
										</span>
									{/if}
								{/if}
								{#if on}
									<!-- Over the picture: a ring outside the tile is clipped by the scroll area. -->
									<span
										class="pointer-events-none absolute inset-0 rounded-xl ring-3 ring-stone-900 ring-inset"
									></span>
									<span
										class="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-stone-900 text-white"
									>
										<Check class="h-3 w-3" />
									</span>
								{/if}
							</button>
						</li>
					{/each}
				</ul>
				{#if next}
					{#key next}
						<div use:loadNearEnd aria-hidden="true" class="h-px"></div>
					{/key}
					<div class="mt-3 flex justify-center">
						{#if loading}
							<p class="py-1.5 text-xs font-medium text-stone-500">Loading…</p>
						{:else if problem || !canObserve}
							<button
								type="button"
								onclick={() => void load(next)}
								class="rounded-full border border-stone-200 px-3 py-1.5 text-xs font-bold text-stone-700 hover:border-stone-300"
							>
								Load more
							</button>
						{/if}
					</div>
				{/if}
			{/if}
			{#if problem && loaded}
				<p class="mt-2 text-xs font-medium text-red-700" role="alert">{problem}</p>
			{/if}
		</div>
		<p
			class="mt-2 min-h-4 text-xs font-medium text-stone-600 empty:hidden"
			role="status"
			data-testid="media-library-notice"
		>
			{notice ?? ''}
		</p>

		<div class="mt-4 flex items-center justify-end gap-2">
			<button
				type="button"
				onclick={onClose}
				disabled={busy}
				class="rounded-full border border-stone-200 px-4 py-1.5 text-sm font-bold text-stone-500 hover:border-stone-300 hover:text-stone-900 disabled:opacity-50 pointer-coarse:py-2.5"
			>
				Cancel
			</button>
			<button
				type="button"
				data-testid="media-library-attach"
				onclick={() => onAttach(pickedFiles)}
				disabled={!picked.length || busy}
				class="rounded-full bg-stone-900 px-4 py-1.5 text-sm font-bold text-white hover:bg-stone-800 disabled:opacity-50 pointer-coarse:py-2.5"
			>
				{attachLabel}
			</button>
		</div>
	</div>
</div>
