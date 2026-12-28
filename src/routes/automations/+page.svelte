<script lang="ts">
	import { onMount } from 'svelte';
	import { CalendarClock, Play, Plus, Trash2 } from '@lucide/svelte';
	import type { LibraryFile } from '#lib/components/MediaLibrary.svelte';
	import { coverUrl, mediaUrl, thumbUrl } from '#lib/domain/media-layout.js';
	import VideoCover from '#lib/components/video/VideoCover.svelte';

	type Automation = {
		id: string;
		name: string;
		connectionIds: string[];
		storageKeys: string[];
		coverKey?: string | null;
		randomOrder?: boolean;
		avoidRepeats?: boolean;
		usedStorageKeys?: string[];
		runAt: Date | string;
		intervalDays: number | null;
		active: boolean;
	};
	type InstagramConnection = {
		id: string;
		platform: string;
		status: string;
		displayName?: string | null;
		handle?: string | null;
	};
	let automations = $state<Automation[]>([]);
	let files = $state<LibraryFile[]>([]);
	let folders = $state<Array<{ id: string; name: string }>>([]);
	let folderFilter = $state('');
	let next = $state<string | null>(null);
	let loadingMedia = $state(false);
	let coverKey = $state<string | null>(null);
	let coverOpen = $state(false);
	let coverBusy = $state(false);
	let coverSource = $state('');
	let instagram = $state<InstagramConnection[]>([]);
	let selected = $state<string[]>([]);
	let randomOrder = $state(false);
	let avoidRepeats = $state(false);
	let usedStorageKeys = $state<string[]>([]);
	let connectionIds = $state<string[]>([]);
	let name = $state('');
	let runAt = $state('');
	let interval = $state('');
	let editing = $state<string | null>(null);
	let busy = $state(false);
	let error = $state('');
	let showForm = $state(false);
	let uploading = $state(false);
	let previewingVideoKey = $state<string | null>(null);

	async function loadMedia(reset = false) {
		if (loadingMedia || (!reset && !next)) return;
		loadingMedia = true;
		try {
			const params = new URLSearchParams({ limit: '24' });
			if (folderFilter) params.set('folder', folderFilter);
			if (!reset && next) params.set('before', next);
			const response = await fetch(`/api/media?${params}`);
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not load media');
			const incoming = (result.items ?? []).filter(
				(item: LibraryFile) => item.mime.startsWith('image/') || item.mime.startsWith('video/')
			);
			const byKey = new Map((reset ? [] : files).map((item) => [item.storageKey, item]));
			for (const item of incoming) byKey.set(item.storageKey, item);
			files = [...byKey.values()];
			next = result.next ?? null;
		} finally {
			loadingMedia = false;
		}
	}
	async function load() {
		const [automationRes, folderRes, connRes] = await Promise.all([
			fetch('/api/automations'),
			fetch('/api/media/folders'),
			fetch('/api/connections')
		]);
		const [a, f, c] = await Promise.all([automationRes.json(), folderRes.json(), connRes.json()]);
		if (!automationRes.ok || !folderRes.ok || !connRes.ok)
			throw new Error(a.error || f.error || c.error || 'Could not load automations');
		automations = a.automations ?? [];
		folders = f.folders ?? [];
		instagram = (c.connections ?? []).filter(
			(item: InstagramConnection) => item.platform === 'instagram' && item.status === 'active'
		);
		if (!connectionIds.length && instagram.length) connectionIds = [instagram[0].id];
		await loadMedia(true);
	}
	function start(edit?: Automation) {
		editing = edit?.id ?? null;
		name = edit?.name ?? '';
		selected = edit ? [...edit.storageKeys] : [];
		randomOrder = edit?.randomOrder ?? false;
		avoidRepeats = edit?.avoidRepeats ?? false;
		usedStorageKeys = edit?.usedStorageKeys ?? [];
		coverKey = edit?.coverKey ?? null;
		folderFilter = '';
		files = [];
		next = null;
		void loadMedia(true).catch((e) => (error = e.message));
		connectionIds = edit?.connectionIds?.length
			? [...edit.connectionIds]
			: instagram[0]
				? [instagram[0].id]
				: [];
		const date = edit ? new Date(edit.runAt) : new Date(Date.now() + 60 * 60_000);
		date.setSeconds(0, 0);
		runAt = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
		interval = edit?.intervalDays === null ? 'daily' : String(edit?.intervalDays ?? 1);
		showForm = true;
	}
	function toggleConnection(id: string) {
		connectionIds = connectionIds.includes(id)
			? connectionIds.filter((item) => item !== id)
			: [...connectionIds, id];
	}
	function toggle(key: string) {
		selected = selected.includes(key)
			? selected.filter((item) => item !== key)
			: selected.length < 100
				? [...selected, key]
				: selected;
	}
	async function upload(filesToUpload: FileList | null) {
		if (!filesToUpload?.length) return;
		uploading = true;
		error = '';
		try {
			const draftResponse = await fetch('/api/drafts', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title: 'Instagram automation upload',
					selectedConnectionIds: connectionIds
				})
			});
			const draftResult = await draftResponse.json();
			if (!draftResponse.ok) throw new Error(draftResult.error || 'Could not create upload draft');
			const id = draftResult.draft.id as string;
			const newKeys: string[] = [];
			const filesAtStart = Array.from(filesToUpload);
			const form = new FormData();
			for (const file of filesAtStart) form.append('files', file);
			form.set('segmentIndex', '0');
			const response = await fetch(`/api/drafts/${id}/media`, { method: 'POST', body: form });
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not upload selected media');
			const uploaded = Array.isArray(result.items)
				? result.items
				: Array.isArray(result.media)
					? result.media
					: [result.media];
			newKeys.push(...uploaded.map((item: { storageKey: string }) => item.storageKey));
			selected = [...selected, ...newKeys];
			await load();
			await fetch(`/api/drafts/${id}`, { method: 'DELETE' });
		} catch (e) {
			error = e instanceof Error ? e.message : 'Upload failed';
		} finally {
			uploading = false;
		}
	}
	async function saveCover(blob: Blob, _atMs: number | null) {
		if (!coverSource) return;
		coverBusy = true;
		try {
			const response = await fetch('/api/automations/cover', {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body: blob
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not save cover');
			coverKey = result.key;
			coverOpen = false;
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not save cover';
		} finally {
			coverBusy = false;
		}
	}
	async function save() {
		busy = true;
		error = '';
		try {
			const response = await fetch('/api/automations', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					id: editing ?? undefined,
					name: name.trim(),
					connectionIds,
					storageKeys: selected,
					coverKey,
					randomOrder,
					avoidRepeats,
					usedStorageKeys,
					runAt: new Date(runAt).toISOString(),
					intervalDays: interval === 'daily' ? null : Number(interval)
				})
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Could not save automation');
			showForm = false;
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not save automation';
		} finally {
			busy = false;
		}
	}
	async function action(id: string, action: 'delete' | 'toggle', active?: boolean) {
		if (action === 'delete' && !confirm('Apagar esta automação?')) return;
		const response = await fetch('/api/automations', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id, action, active })
		});
		const result = await response.json();
		if (!response.ok) {
			error = result.error || 'Action failed';
			return;
		}
		await load();
	}
	onMount(() => {
		void load().catch((e) => (error = e.message));
	});
</script>

<svelte:head><title>Automações · CogSend</title></svelte:head>
<div class="mx-auto max-w-5xl space-y-6 px-4 py-8">
	<header class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h1 class="text-2xl font-extrabold">Automações</h1>
			<p class="mt-1 text-sm text-stone-500">
				Agende mídias para republicar no Instagram em intervalos regulares.
			</p>
		</div>
		<button
			class="inline-flex items-center gap-2 rounded-full bg-stone-900 px-4 py-2.5 text-sm font-bold text-white"
			onclick={() => start()}><Plus size={16} /> Criar automação</button
		>
	</header>
	{#if error}<p class="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>{/if}
	{#if showForm}
		<section
			class="space-y-4 rounded-3xl border border-stone-200 bg-white p-5"
			aria-label="Editar automação"
		>
			<div class="flex items-center justify-between">
				<h2 class="font-bold">{editing ? 'Editar automação' : 'Nova automação'}</h2>
				<button class="text-sm underline" onclick={() => (showForm = false)}>Cancelar</button>
			</div>
			<label class="block text-sm font-semibold"
				>Nome da automação (opcional)
				<input
					class="mt-1 block w-full rounded-xl border p-3"
					bind:value={name}
					maxlength="80"
					placeholder="Ex.: Perfil principal — vídeos de viagem"
				/>
			</label>
			<fieldset class="space-y-2">
				<legend class="text-sm font-semibold">Perfis Instagram desta automação</legend>
				{#each instagram as account (account.id)}
					<label class="flex items-center gap-2 rounded-xl border p-3 text-sm">
						<input
							type="checkbox"
							checked={connectionIds.includes(account.id)}
							onchange={() => toggleConnection(account.id)}
						/>
						<span
							><span class="block">{account.displayName || account.handle || account.id}</span
							>{#if account.handle}<span class="block text-xs font-normal text-stone-500"
									>@{account.handle.replace(/^@/, '')}</span
								>{/if}</span
						>
					</label>
				{:else}
					<p class="text-sm text-stone-500">Nenhum perfil Instagram ativo.</p>
				{/each}
			</fieldset>
			<div>
				<div class="mb-2 flex items-center justify-between gap-2">
					<h3 class="text-sm font-semibold">Escolha as mídias ({selected.length}/100)</h3>
					<label class="cursor-pointer rounded-lg border px-3 py-2 text-xs font-bold"
						>{uploading ? 'Enviando…' : 'Enviar mídias'}<input
							class="sr-only"
							type="file"
							accept="image/*,video/*"
							multiple
							disabled={uploading}
							onchange={(event) => upload(event.currentTarget.files)}
						/></label
					>
				</div>
				<select
					class="mb-3 w-full rounded-xl border p-3 text-sm"
					bind:value={folderFilter}
					onchange={() => {
						files = [];
						next = null;
						void loadMedia(true).catch((e) => (error = e.message));
					}}
					aria-label="Filtrar por pasta"
				>
					<option value="">Todas as pastas</option><option value="__unfiled">Sem pasta</option>
					{#each folders as folder (folder.id)}<option value={folder.id}>{folder.name}</option
						>{/each}
				</select>
				<div class="grid grid-cols-3 gap-2 sm:grid-cols-6">
					{#each files as file (file.storageKey)}<button
							class="relative overflow-hidden rounded-xl border-2 {selected.includes(
								file.storageKey
							)
								? 'border-stone-900'
								: 'border-transparent'}"
							aria-pressed={selected.includes(file.storageKey)}
							onclick={() => {
								toggle(file.storageKey);
								if (file.mime.startsWith('video/')) {
									previewingVideoKey =
										previewingVideoKey === file.storageKey ? null : file.storageKey;
								}
							}}
							>{#if file.mime.startsWith('video/')}
								{#if previewingVideoKey === file.storageKey}<video
										class="aspect-square w-full bg-stone-900 object-cover"
										src={mediaUrl(file)}
										muted
										playsinline
										autoplay
										preload="auto"
										aria-label="Prévia do vídeo"
										onloadeddata={(event) => {
											void event.currentTarget.play().catch(() => {});
										}}
									></video>{:else if coverUrl(file)}<img
										class="aspect-square w-full object-cover"
										src={coverUrl(file) ?? ''}
										alt=""
										loading="lazy"
										decoding="async"
									/>{:else}<video
										class="aspect-square w-full bg-stone-900 object-cover"
										src={mediaUrl(file)}
										muted
										playsinline
										preload="none"
										tabindex="-1"
										aria-hidden="true"
									></video>{/if}
								<span
									class="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white"
									>Vídeo</span
								>
							{:else}<img
									class="aspect-square w-full object-cover"
									src={thumbUrl(file)}
									alt={file.altText || 'Media'}
									loading="lazy"
									decoding="async"
								/>{/if}
							{#if selected.includes(file.storageKey)}<span
									class="absolute top-1 right-1 rounded-full bg-stone-900 px-2 text-xs text-white"
									>✓</span
								>{/if}</button
						>{/each}
				</div>
				{#if next}<button
						class="mt-3 rounded-full border px-4 py-2 text-sm"
						disabled={loadingMedia}
						onclick={() => void loadMedia().catch((e) => (error = e.message))}
						>{loadingMedia ? 'Carregando…' : 'Carregar mais mídias'}</button
					>{/if}
				{#if !files.length && !loadingMedia}<p class="text-sm text-stone-500">
						Nenhuma mídia na biblioteca ainda. Envie fotos ou vídeos ao criar um post primeiro.
					</p>{/if}
			</div>
			<div class="grid gap-3 sm:grid-cols-2">
				<label class="text-sm font-semibold"
					>Primeira publicação<input
						type="datetime-local"
						bind:value={runAt}
						class="mt-1 block w-full rounded-xl border p-3"
					/></label
				><label class="text-sm font-semibold"
					>Repetição<select bind:value={interval} class="mt-1 block w-full rounded-xl border p-3"
						><option value="1">A cada 1 dia</option><option value="2">A cada 2 dias</option><option
							value="3">A cada 3 dias</option
						><option value="daily">Todos os dias até pausar</option></select
					></label
				>
			</div>
			{#if selected.some((key) => files
					.find((file) => file.storageKey === key)
					?.mime.startsWith('video/'))}
				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="rounded-full border px-4 py-2 text-sm font-bold"
						onclick={() => {
							coverSource =
								selected.find((key) =>
									files.find((file) => file.storageKey === key)?.mime.startsWith('video/')
								) ?? '';
							coverOpen = true;
						}}>Capa para todos os vídeos (opcional)</button
					>
					{#if coverKey}<span class="text-xs text-stone-500">Capa definida</span><button
							type="button"
							class="text-xs underline"
							onclick={() => (coverKey = null)}>Remover capa</button
						>{/if}
				</div>
			{/if}
			<fieldset class="space-y-3 rounded-xl border p-4">
				<legend class="px-1 text-sm font-semibold">Opções dos vídeos</legend>
				<label class="flex items-start gap-3 text-sm">
					<input type="checkbox" bind:checked={randomOrder} class="mt-0.5" />
					<span
						><b>Ordem aleatória</b><span class="block text-xs font-normal text-stone-500"
							>Escolhe os vídeos em ordem aleatória a cada execução diária. No máximo 10 vídeos
							serão agendados por dia, mesmo que você selecione mais, para reduzir o risco de
							restrições ou banimento da plataforma.</span
						></span
					>
				</label>
				<label class="flex items-start gap-3 text-sm">
					<input type="checkbox" bind:checked={avoidRepeats} class="mt-0.5" />
					<span
						><b>Não repetir vídeos</b><span class="block text-xs font-normal text-stone-500"
							>Cada vídeo será usado uma vez durante esta automação. Quando todos forem usados, a
							automação para de criar publicações; ela continua ativa até o fim do período
							configurado ou até você pausá-la. Desmarcado, os vídeos podem se repetir.</span
						></span
					>
				</label>
			</fieldset>
			<p class="text-xs text-stone-500">
				As mídias selecionadas serão publicadas juntas como uma publicação do Instagram, novamente
				em cada intervalo. A automação continua até ser pausada ou alcançar o período configurado.
			</p>
			<button
				disabled={busy || !connectionIds.length || !selected.length}
				class="rounded-full bg-stone-900 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
				onclick={save}>{busy ? 'Salvando…' : 'Salvar automação'}</button
			>
		</section>
		{#if coverOpen}
			<VideoCover
				open={coverOpen}
				src={mediaUrl({ storageKey: coverSource })}
				hasCover={false}
				busy={coverBusy}
				onSave={saveCover}
				onRemove={() => {
					coverKey = null;
					coverOpen = false;
				}}
				onClose={() => (coverOpen = false)}
			/>
		{/if}
	{/if}
	{#if automations.length}
		<div class="space-y-3">
			{#each automations as item (item.id)}<article
					class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-4"
				>
					<div class="flex items-center gap-3">
						<CalendarClock size={20} />
						<div>
							{#if item.name}<p class="font-bold">{item.name}</p>{/if}
							<p class={item.name ? 'text-xs text-stone-500' : 'font-bold'}>
								{item.storageKeys.length} mídias · {item.connectionIds.length} perfis · {item.intervalDays
									? `a cada ${item.intervalDays} dia(s)`
									: 'todos os dias'} · {item.active ? 'Ativa' : 'Pausada'}
							</p>
							<p class="text-xs text-stone-500">Próxima: {new Date(item.runAt).toLocaleString()}</p>
						</div>
					</div>
					<div class="flex items-center gap-2">
						<button class="rounded-lg border px-3 py-2 text-sm" onclick={() => start(item)}
							>Editar</button
						><button
							class="rounded-lg border px-3 py-2 text-sm"
							onclick={() => action(item.id, 'toggle', !item.active)}
							>{item.active ? 'Desativar' : 'Ativar'}</button
						><button
							aria-label="Apagar automação"
							class="rounded-lg border border-red-200 p-2 text-red-700"
							onclick={() => action(item.id, 'delete')}><Trash2 size={16} /></button
						>
					</div>
				</article>{/each}
		</div>
	{:else if !showForm}<div
			class="rounded-3xl border border-dashed border-stone-300 p-10 text-center text-sm text-stone-500"
		>
			<Play class="mx-auto mb-3" size={24} />Nenhuma automação criada ainda.
		</div>{/if}
</div>
