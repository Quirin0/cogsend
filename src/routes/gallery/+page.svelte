<script lang="ts">
	import { onMount } from 'svelte';
	import { FolderPlus, Trash2, Upload } from '@lucide/svelte';
	import type { LibraryFile } from '#lib/components/MediaLibrary.svelte';
	import { coverUrl, mediaUrl, thumbUrl } from '#lib/domain/media-layout.js';

	type GalleryFile = LibraryFile & { usedByAutomation?: boolean };
	let files = $state<GalleryFile[]>([]);
	let folders = $state<Array<{ id: string; name: string }>>([]);
	let folderFilter = $state('');
	let next = $state<string | null>(null);
	let loading = $state(false);
	let uploading = $state(false);
	let error = $state('');
	let busyKey = $state<string | null>(null);
	let selectedKeys = $state<string[]>([]);
	let folderBusy = $state(false);

	async function load(reset = false) {
		if (loading || (!reset && !next)) return;
		loading = true;
		try {
			const params = new URLSearchParams({ limit: '48' });
			if (folderFilter) params.set('folder', folderFilter);
			if (!reset && next) params.set('before', next);
			const response = await fetch(`/api/media?${params}`);
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível carregar as mídias');
			files = reset ? (result.items ?? []) : [...files, ...(result.items ?? [])];
			next = result.next ?? null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível carregar as mídias';
		} finally {
			loading = false;
		}
	}

	async function upload(filesToUpload: FileList | null) {
		if (!filesToUpload?.length) return;
		const selected = Array.from(filesToUpload);
		error = '';
		uploading = true;
		try {
			const images = selected.filter((file) => !file.type.startsWith('video/'));
			const videos = selected.filter((file) => file.type.startsWith('video/'));
			if (videos.some((video) => video.type !== 'video/mp4')) {
				throw new Error('A galeria aceita vídeos MP4. Nenhum arquivo foi enviado.');
			}
			const uploadedKeys: string[] = [];
			const destinationFolder = folderFilter && folderFilter !== '__unfiled' ? folderFilter : null;
			const createDraft = async () => {
				const response = await fetch('/api/drafts', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ title: 'Gallery upload', selectedConnectionIds: [] })
				});
				const result = await response.json();
				if (!response.ok) throw new Error(result.error || 'Não foi possível preparar o envio');
				return result.draft.id as string;
			};
			const assignFolder = async () => {
				if (!destinationFolder || !uploadedKeys.length) return;
				const response = await fetch('/api/media/folders', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ folderId: destinationFolder, keys: uploadedKeys })
				});
				const result = await response.json();
				if (!response.ok) {
					throw new Error(
						result.error || 'Mídias enviadas, mas não foi possível movê-las para a pasta'
					);
				}
			};
			const attach = async (draftId: string, batch: File[]) => {
				const form = new FormData();
				form.set('segmentIndex', '0');
				for (const file of batch) form.append('files', file);
				const response = await fetch(`/api/drafts/${draftId}/media`, {
					method: 'POST',
					body: form
				});
				const result = await response.json();
				if (!response.ok) throw new Error(result.error || 'Não foi possível enviar as mídias');
				const items = Array.isArray(result.items)
					? result.items
					: result.media
						? [result.media]
						: [];
				uploadedKeys.push(...items.map((item: { storageKey: string }) => item.storageKey));
				await assignFolder();
			};
			if (images.length) await attach(await createDraft(), images);
			for (const video of videos) await attach(await createDraft(), [video]);
			next = null;
			files = [];
			await load(true);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível enviar as mídias';
		} finally {
			uploading = false;
		}
	}

	async function createFolder() {
		const name = prompt('Nome da nova pasta');
		if (!name?.trim()) return;
		folderBusy = true;
		error = '';
		try {
			const response = await fetch('/api/media/folders', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name })
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível criar a pasta');
			folders = [...folders, { id: result.id, name: result.name }];
			folderFilter = result.id;
			files = [];
			next = null;
			await load(true);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível criar a pasta';
		} finally {
			folderBusy = false;
		}
	}

	async function moveSelected(folderId: string | null) {
		if (!selectedKeys.length) return;
		folderBusy = true;
		error = '';
		try {
			const response = await fetch('/api/media/folders', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ folderId, keys: selectedKeys })
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível mover as mídias');
			selectedKeys = [];
			files = [];
			next = null;
			await load(true);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível mover as mídias';
		} finally {
			folderBusy = false;
		}
	}

	async function remove(file: LibraryFile) {
		if (!confirm('Apagar esta mídia da biblioteca?')) return;
		busyKey = file.storageKey;
		error = '';
		try {
			const response = await fetch(`/api/media/${encodeURIComponent(file.storageKey)}`, {
				method: 'DELETE'
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível apagar a mídia');
			files = files.filter((item) => item.storageKey !== file.storageKey);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível apagar a mídia';
		} finally {
			busyKey = null;
		}
	}

	onMount(() => {
		void Promise.all([
			load(true),
			fetch('/api/media/folders').then(async (response) => {
				const result = await response.json();
				if (response.ok) folders = result.folders ?? [];
			})
		]);
	});
</script>

<svelte:head><title>Galeria · CogSend</title></svelte:head>
<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<header class="flex flex-wrap items-center justify-between gap-4">
		<div>
			<h1 class="text-2xl font-extrabold">Galeria de mídias</h1>
			<p class="mt-1 text-sm text-stone-500">Envie, visualize e apague mídias da sua biblioteca.</p>
		</div>
		<button
			type="button"
			class="inline-flex items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-bold disabled:opacity-50"
			disabled={folderBusy}
			onclick={createFolder}><FolderPlus size={16} />Nova pasta</button
		>
		<label
			class="inline-flex cursor-pointer items-center gap-2 rounded-full bg-stone-900 px-4 py-2.5 text-sm font-bold text-white"
		>
			<Upload size={16} />{uploading ? 'Enviando…' : 'Enviar mídias'}
			<input
				class="sr-only"
				type="file"
				accept="image/*,video/*"
				multiple
				disabled={uploading}
				onchange={(event) => upload(event.currentTarget.files)}
			/>
		</label>
	</header>
	{#if error}<p class="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>{/if}
	<select
		class="w-full rounded-xl border p-3 text-sm sm:max-w-xs"
		bind:value={folderFilter}
		onchange={() => {
			files = [];
			next = null;
			void load(true);
		}}
		aria-label="Filtrar por pasta"
	>
		<option value="">Todas as pastas</option><option value="__unfiled">Sem pasta</option>
		{#each folders as folder (folder.id)}<option value={folder.id}>{folder.name}</option>{/each}
	</select>
	{#if selectedKeys.length}
		<div class="flex flex-wrap items-center gap-2 rounded-xl border p-3 text-sm">
			<span>{selectedKeys.length} selecionada(s)</span>
			<select
				class="rounded-lg border p-2"
				value=""
				onchange={(event) => {
					if (!event.currentTarget.value) return;
					void moveSelected(
						event.currentTarget.value === '__unfiled' ? null : event.currentTarget.value
					);
				}}
				disabled={folderBusy}
				aria-label="Mover mídias selecionadas para pasta"
			>
				<option value="" disabled>Escolher destino…</option>
				<option value="__unfiled">Sem pasta</option>
				{#each folders as folder (folder.id)}<option value={folder.id}>{folder.name}</option>{/each}
			</select>
			<button class="rounded-lg border px-3 py-2" onclick={() => (selectedKeys = [])}
				>Limpar seleção</button
			>
		</div>
	{/if}
	<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
		{#each files as file (file.storageKey)}
			<article class="overflow-hidden rounded-2xl border bg-white">
				<div class="relative aspect-square bg-stone-100">
					{#if file.mime.startsWith('video/')}
						<video
							class="h-full w-full object-cover"
							src={mediaUrl(file)}
							controls
							playsinline
							preload="none"
							aria-label="Prévia do vídeo"><track kind="captions" /></video
						>
					{:else}<img
							class="h-full w-full object-cover"
							src={coverUrl(file) ?? thumbUrl(file)}
							alt={file.altText || 'Mídia'}
							loading="lazy"
						/>{/if}
				</div>
				<div class="flex items-center justify-between gap-2 p-2">
					<label class="flex min-w-0 items-center gap-2 text-xs text-stone-500">
						<input
							type="checkbox"
							checked={selectedKeys.includes(file.storageKey)}
							onchange={(event) => {
								selectedKeys = event.currentTarget.checked
									? [...selectedKeys, file.storageKey]
									: selectedKeys.filter((key) => key !== file.storageKey);
							}}
							aria-label="Selecionar mídia"
						/>
						<span class="truncate">{file.mime.startsWith('video/') ? 'Vídeo' : 'Imagem'}</span>
					</label>
					<span class="truncate text-xs text-stone-500"
						>{file.usedByAutomation ? 'automação' : ''}</span
					>
					<button
						aria-label="Apagar mídia"
						title={file.usedByAutomation
							? 'Remova a mídia das automações antes de apagá-la'
							: 'Apagar mídia'}
						class="rounded-lg p-2 text-red-700 hover:bg-red-50 disabled:opacity-50"
						disabled={busyKey === file.storageKey || file.usedByAutomation}
						onclick={() => remove(file)}><Trash2 size={16} /></button
					>
				</div>
			</article>
		{/each}
	</div>
	{#if next}<button
			class="rounded-full border px-4 py-2 text-sm"
			disabled={loading}
			onclick={() => void load()}>{loading ? 'Carregando…' : 'Carregar mais'}</button
		>{/if}
	{#if !files.length && !loading}<p
			class="rounded-3xl border border-dashed p-10 text-center text-sm text-stone-500"
		>
			Nenhuma mídia nesta pasta.
		</p>{/if}
</div>
