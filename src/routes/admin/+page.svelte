<script lang="ts">
	import { onMount } from 'svelte';
	import { Ban, RefreshCw, ShieldCheck } from '@lucide/svelte';
	type Account = {
		id: string;
		email: string;
		displayName: string | null;
		createdAt: string;
		bannedAt: string | null;
		banReason: string | null;
		connections: Array<{
			platform: string;
			displayName: string | null;
			handle: string | null;
			status: string;
		}>;
		mediaCount: number;
		mediaBytes: number;
		postCount: number;
		draftCount: number;
		automationCount: number;
		activeAutomationCount: number;
	};
	let accounts = $state<Account[]>([]);
	let needsSetup = $state(false);
	let noAccounts = $state(false);
	let setupDone = $state(false);
	let totals = $state({ users: 0, activeUsers: 0 });
	let loading = $state(true);
	let error = $state('');
	let search = $state('');
	let newEmail = $state('');
	let createdPassword = $state('');
	let busyId = $state('');
	const visible = $derived(
		accounts.filter((user) =>
			`${user.email} ${user.displayName ?? ''} ${user.connections.map((c) => `${c.displayName ?? ''} ${c.handle ?? ''}`).join(' ')}`
				.toLowerCase()
				.includes(search.toLowerCase())
		)
	);
	async function load() {
		loading = true;
		error = '';
		try {
			const response = await fetch('/api/admin');
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o painel');
			needsSetup = Boolean(result.needsSetup);
			noAccounts = Boolean(result.noAccounts);
			accounts = result.users ?? [];
			totals = result.totals ?? totals;
		} catch (e) {
			error = e instanceof Error ? e.message : 'Erro ao carregar';
		} finally {
			loading = false;
		}
	}
	async function claimAdmin() {
		error = '';
		try {
			const response = await fetch('/api/admin', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'claim-admin' })
			});
			const result = await response.json();
			if (!response.ok)
				throw new Error(result.error || 'Não foi possível configurar o administrador');
			setupDone = true;
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Falha na configuração';
		}
	}
	async function createAccount() {
		error = '';
		try {
			const response = await fetch('/api/admin', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'create', email: newEmail })
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível criar a conta');
			createdPassword = result.temporaryPassword;
			newEmail = '';
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Erro ao criar conta';
		}
	}
	async function deleteAccount(user: Account) {
		if (!confirm(`Excluir permanentemente a conta ${user.email} e seus dados?`)) return;
		busyId = user.id;
		try {
			const response = await fetch('/api/admin', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'delete', userId: user.id })
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Não foi possível excluir');
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Erro ao excluir';
		} finally {
			busyId = '';
		}
	}
	async function toggleBan(user: Account) {
		const action = user.bannedAt ? 'unban' : 'ban';
		const reason = action === 'ban' ? prompt('Motivo do banimento (opcional):') : '';
		if (action === 'ban' && reason === null) return;
		if (!confirm(action === 'ban' ? `Banir ${user.email}?` : `Remover banimento de ${user.email}?`))
			return;
		busyId = user.id;
		try {
			const response = await fetch('/api/admin', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ userId: user.id, action, reason })
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error || 'Ação falhou');
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Ação falhou';
		} finally {
			busyId = '';
		}
	}
	onMount(() => {
		void load();
	});
</script>

<svelte:head><title>Administração · CogSend</title></svelte:head>
<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<header class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<p class="flex items-center gap-2 text-sm font-bold text-stone-500">
				<ShieldCheck size={16} /> Administração
			</p>
			<h1 class="text-2xl font-extrabold">Contas e atividade</h1>
		</div>
		<button
			class="inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm"
			onclick={() => load()}
			disabled={loading}><RefreshCw size={15} /> Atualizar</button
		>
	</header>
	{#if error}<p class="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>{/if}
	{#if needsSetup}
		<section class="space-y-3 rounded-2xl border bg-white p-6">
			<h2 class="text-xl font-bold">Configuração inicial do administrador</h2>
			{#if noAccounts}<p>
					Cadastre uma conta primeiro e entre nela para configurar o administrador.
				</p>
			{:else}<p>
					Esta instalação ainda não tem administrador salvo. A configuração só é permitida quando
					sua conta é a única conta cadastrada. Depois de confirmar, somente esta conta terá acesso
					administrativo.
				</p>
				<button
					class="rounded-xl bg-stone-900 px-4 py-2 font-bold text-white"
					onclick={claimAdmin}
					disabled={setupDone}
					>{setupDone
						? 'Administrador configurado'
						: 'Definir minha conta como administradora'}</button
				>
			{/if}
		</section>
	{:else}
		<div class="grid gap-3 sm:grid-cols-2">
			<article class="rounded-2xl border bg-white p-4">
				<p class="text-sm text-stone-500">Contas cadastradas</p>
				<p class="text-3xl font-extrabold">{totals.users}</p>
			</article>
			<article class="rounded-2xl border bg-white p-4">
				<p class="text-sm text-stone-500">Contas ativas</p>
				<p class="text-3xl font-extrabold">{totals.activeUsers}</p>
			</article>
		</div>
		<section class="space-y-3 rounded-2xl border bg-white p-4">
			<h2 class="font-bold">Criar conta</h2>
			<div class="flex flex-wrap gap-2">
				<input
					class="min-w-56 flex-1 rounded-xl border p-3 text-sm"
					type="email"
					bind:value={newEmail}
					placeholder="email@exemplo.com"
				/>
				<button
					class="rounded-xl bg-stone-900 px-4 py-2 text-sm font-bold text-white"
					onclick={createAccount}>Criar conta</button
				>
			</div>
			{#if createdPassword}<p class="rounded-xl bg-amber-50 p-3 text-sm">
					Senha temporária (mostrada uma vez): <code class="font-bold select-all"
						>{createdPassword}</code
					><button class="ml-3 underline" onclick={() => (createdPassword = '')}>Ocultar</button>
				</p>{/if}
		</section>
		<label class="block text-sm font-semibold"
			>Buscar conta ou perfil<input
				class="mt-1 w-full rounded-xl border p-3"
				bind:value={search}
				placeholder="Nome, email, Instagram…"
			/></label
		>
		{#if loading}<p class="py-8 text-center text-sm text-stone-500">Carregando…</p>{:else}<div
				class="space-y-3"
			>
				{#each visible as user (user.id)}<article class="space-y-4 rounded-2xl border bg-white p-4">
						<div class="flex flex-wrap items-start justify-between gap-3">
							<div>
								<h2 class="font-bold">{user.displayName || user.email}</h2>
								<p class="text-xs text-stone-500">
									{user.email} · criada {new Date(user.createdAt).toLocaleDateString()}
								</p>
								{#if user.bannedAt}<p class="mt-1 text-xs font-bold text-red-700">
										Banida: {user.banReason || 'sem motivo'}
									</p>{/if}
							</div>
							<div class="flex gap-2">
								<button
									class="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50 {user.bannedAt
										? 'text-emerald-700'
										: 'text-red-700'}"
									disabled={busyId === user.id}
									onclick={() => toggleBan(user)}
									><Ban size={15} />{user.bannedAt ? 'Desbanir' : 'Banir'}</button
								>
								<button
									class="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700"
									disabled={busyId === user.id}
									onclick={() => deleteAccount(user)}>Excluir</button
								>
							</div>
						</div>
						<div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
							<div class="rounded-xl bg-stone-50 p-3">
								<p class="text-xs text-stone-500">Publicações concluídas</p>
								<b>{user.postCount}</b>
							</div>
							<div class="rounded-xl bg-stone-50 p-3">
								<p class="text-xs text-stone-500">Mídias</p>
								<b>{user.mediaCount} · {(user.mediaBytes / 1_000_000).toFixed(1)} MB</b>
							</div>
							<div class="rounded-xl bg-stone-50 p-3">
								<p class="text-xs text-stone-500">Rascunhos</p>
								<b>{user.draftCount}</b>
							</div>
							<div class="rounded-xl bg-stone-50 p-3">
								<p class="text-xs text-stone-500">Automações</p>
								<b>{user.activeAutomationCount} ativas / {user.automationCount}</b>
							</div>
						</div>
						<div>
							<h3 class="mb-2 text-xs font-bold tracking-wide text-stone-500 uppercase">
								Perfis conectados
							</h3>
							{#if user.connections.length}<div class="flex flex-wrap gap-2">
									{#each user.connections as connection}<span
											class="rounded-full border px-3 py-1.5 text-xs"
											>{connection.displayName ||
												connection.handle ||
												connection.platform}{#if connection.handle}
												· @{connection.handle.replace(/^@/, '')}{/if} · {connection.platform} · {connection.status}</span
										>{/each}
								</div>{:else}<p class="text-sm text-stone-500">Nenhum perfil conectado</p>{/if}
						</div>
					</article>{:else}<p
						class="rounded-2xl border border-dashed p-8 text-center text-sm text-stone-500"
					>
						Nenhuma conta encontrada.
					</p>{/each}
			</div>{/if}
	{/if}
	<p class="text-xs text-stone-500">
		Por segurança, este painel não exibe senhas, tokens ou credenciais. O banimento encerra as
		sessões e bloqueia novos acessos.
	</p>
</div>
