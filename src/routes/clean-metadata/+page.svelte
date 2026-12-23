<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Download, FileVideo, ShieldCheck } from '@lucide/svelte';

	type Job = { file: File; name: string; status: string; progress: number; blob?: Blob };
	let jobs = $state<Job[]>([]);
	let busy = $state(false);
	let error = $state('');
	let log = $state<string[]>([]);
	let downloadUrl = $state<string | null>(null);
	let downloadName = $state('videos_limpos.zip');

	const addLog = (message: string) => {
		log = [...log, `[${new Date().toLocaleTimeString()}] ${message}`];
	};

	async function processFiles(list: FileList | null) {
		if (!list?.length || busy) return;
		error = '';
		log = [];
		if (downloadUrl) URL.revokeObjectURL(downloadUrl);
		downloadUrl = null;
		const files = Array.from(list).filter((file) => file.type.startsWith('video/'));
		if (!files.length) {
			error = 'Selecione um ou mais arquivos de vídeo.';
			return;
		}
		if (files.length !== list.length) addLog('Arquivos que não são vídeo foram ignorados.');
		jobs = files.map((file, index) => ({ file, name: file.name, status: 'Na fila', progress: 0 }));
		busy = true;
		let ffmpeg: import('@ffmpeg/ffmpeg').FFmpeg | null = null;
		try {
			const [{ FFmpeg }, { fetchFile }, { default: JSZip }] = await Promise.all([
				import('@ffmpeg/ffmpeg'),
				import('@ffmpeg/util'),
				import('jszip')
			]);
			ffmpeg = new FFmpeg();
			let ffmpegMessages: string[] = [];
			ffmpeg.on('log', ({ message }) => {
				ffmpegMessages = [...ffmpegMessages.slice(-39), message];
				addLog(message);
			});
			ffmpeg.on('progress', ({ progress }) => {
				const active = jobs.findIndex((job) => job.status === 'Processando');
				if (active >= 0)
					jobs[active].progress = Math.max(0, Math.min(100, Math.round(progress * 100)));
			});
			addLog('Carregando o processador de vídeo local…');
			await ffmpeg.load();
			addLog(
				'FFmpeg pronto; os vídeos são processados neste dispositivo e não são enviados ao servidor.'
			);
			const zip = new JSZip();
			for (let index = 0; index < jobs.length; index++) {
				const job = jobs[index];
				const stem =
					job.file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_') ||
					`video_${index + 1}`;
				const output = `limpos/Dia_${Math.floor(index / 10) + 1}/${index + 1}_${stem}_LIMPO.mp4`;
				const extension = job.file.name.match(/\.([^.]+)$/)?.[1]?.toLowerCase() || 'mp4';
				const input = `entrada_${index}.${extension}`;
				ffmpegMessages = [];
				jobs[index] = { ...job, name: output, status: 'Processando', progress: 0 };
				addLog(`Processando ${job.file.name} → ${output}`);
				await ffmpeg.writeFile(input, await fetchFile(job.file));
				const code = await ffmpeg.exec([
					'-i',
					input,
					'-map',
					'0:v:0',
					'-map',
					'0:a?',
					'-map_metadata',
					'-1',
					'-map_chapters',
					'-1',
					'-c:v',
					'libx264',
					'-preset',
					'slow',
					'-crf',
					'14',
					'-profile:v',
					'high',
					'-pix_fmt',
					'yuv420p',
					'-c:a',
					'aac',
					'-b:a',
					'320k',
					'-metadata',
					'title=',
					'-metadata',
					'artist=',
					'-metadata',
					'album=',
					'-metadata',
					'comment=',
					'-metadata',
					'description=',
					'-metadata',
					'creation_time=',
					'-metadata',
					'software=',
					'-metadata',
					'encoder=',
					'-metadata',
					'copyright=',
					output
				]);
				await ffmpeg.deleteFile(input);
				if (code !== 0) {
					const details = ffmpegMessages.slice(-8).join(' | ');
					throw new Error(
						`FFmpeg falhou em ${job.file.name} (código ${code}).${details ? ` Detalhes: ${details}` : ''}`
					);
				}
				const data = await ffmpeg.readFile(output);
				zip.file(output, data as Uint8Array);
				await ffmpeg.deleteFile(output);
				jobs[index] = { ...jobs[index], status: 'Concluído', progress: 100 };
				addLog(`Concluído: ${job.file.name}`);
			}
			await ffmpeg.terminate();
			addLog('Empacotando arquivos organizados em ZIP…');
			const blob = await zip.generateAsync({ type: 'blob' });
			downloadUrl = URL.createObjectURL(blob);
			downloadName = `videos_limpos_${new Date().toISOString().slice(0, 10)}.zip`;
			addLog('ZIP pronto; iniciando download.');
			await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			const anchor = document.createElement('a');
			anchor.href = downloadUrl!;
			anchor.download = downloadName;
			anchor.click();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Falha ao limpar os metadados.';
			addLog(`ERRO: ${error}`);
		} finally {
			try {
				await ffmpeg?.terminate();
			} catch {
				// The worker may already have exited after a failed conversion.
			}
			busy = false;
		}
	}

	onDestroy(() => {
		if (downloadUrl) URL.revokeObjectURL(downloadUrl);
	});
</script>

<svelte:head><title>Limpar metadados · CogSend</title></svelte:head>
<div class="mx-auto max-w-4xl space-y-6 px-4 py-8">
	<header>
		<h1 class="text-2xl font-extrabold">Limpar metadados de vídeos</h1>
		<p class="mt-1 text-sm text-stone-500">
			Processe vários vídeos localmente e baixe um ZIP organizado. Os arquivos não são enviados nem
			guardados no servidor.
		</p>
	</header>
	<section class="space-y-4 rounded-3xl border border-stone-200 bg-white p-5">
		<label
			class="flex min-h-40 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 p-6 text-center hover:bg-stone-50"
		>
			<FileVideo size={28} />
			<span class="font-bold">{busy ? 'Processando vídeos…' : 'Escolher vídeos para limpar'}</span>
			<span class="text-xs text-stone-500">MP4, MOV e outros formatos compatíveis com FFmpeg</span>
			<input
				class="sr-only"
				type="file"
				accept="video/*"
				multiple
				disabled={busy}
				onchange={(event) => processFiles(event.currentTarget.files)}
			/>
		</label>
		<p class="flex items-start gap-2 text-xs text-stone-500">
			<ShieldCheck size={16} class="shrink-0" />O processamento acontece no navegador. O site não
			faz upload nem mantém cópias no servidor. Fechar a página interrompe o trabalho.
		</p>
		{#if error}<p class="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
				{error}
			</p>{/if}
		{#if downloadUrl}<a
				class="inline-flex items-center gap-2 rounded-full bg-stone-900 px-5 py-2.5 text-sm font-bold text-white"
				href={downloadUrl}
				download={downloadName}><Download size={16} />Baixar ZIP novamente</a
			>{/if}
	</section>
	{#if jobs.length}<section class="space-y-3" aria-label="Progresso dos vídeos">
			<h2 class="font-bold">Progresso</h2>
			{#each jobs as job, index (job.file.name + index)}<article class="rounded-xl border p-3">
					<div class="flex justify-between gap-3 text-sm">
						<span class="truncate">{job.file.name}</span><span>{job.status}</span>
					</div>
					<progress class="mt-2 w-full" max="100" value={job.progress}></progress>
				</article>{/each}
		</section>{/if}
	{#if log.length}<section class="space-y-2">
			<h2 class="font-bold">Console de processamento</h2>
			<pre
				class="max-h-72 overflow-auto rounded-2xl bg-stone-950 p-4 text-xs whitespace-pre-wrap text-green-300"
				aria-live="polite">{log.join('\n')}</pre>
		</section>{/if}
</div>
