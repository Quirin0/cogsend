<script lang="ts">
	import { onMount } from 'svelte';
	import { Trash2, Upload } from '@lucide/svelte';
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
			const draftResponse = await fetch('/api/drafts', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ title: 'Gallery upload', selectedConnectionIds: [] })
			});
			const draftResult = await draftResponse.json();
			if (!draftResponse.ok)
				throw new Error(draftResult.error || 'Não foi possível preparar o envio');
			if (images.length) {
				const form = new FormData();
				for (const file of images) form.append('files', file);
				form.set('segmentIndex', '0');
				const response = await fetch(`/api/drafts/${draftResult.draft.id}/media`, {
					method: 'POST',
					body: form
				});
				const result = await response.json();
				if (!response.ok) throw new Error(result.error || 'Não foi possível enviar as imagens');
			}
			for (const video of videos) {
				const form = new FormData();
				form.set('segmentIndex', String(videos.indexOf(video)));
				form.append('files', video);
				const response = await fetch(`/api/drafts/${draftResult.draft.id}/media`, {
					method: 'POST',
					body: form
				});
				const result = await response.json();
				if (!response.ok) throw new Error(result.error || `Não foi possível enviar ${video.name}`);
			}
			next = null;
			files = [];
			await load(true);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Não foi possível enviar as mídias';
		} finally {
			uploading = false;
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
							preload="metadata"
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
					<span class="truncate text-xs text-stone-500"
						>{file.mime.startsWith('video/') ? 'Vídeo' : 'Imagem'}{file.usedByAutomation
							? ' · automação'
							: ''}</span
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
