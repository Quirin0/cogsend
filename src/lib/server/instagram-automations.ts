import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import type { AppDb } from './db/client.js';
import { newId } from './db/client.js';
import {
	connections,
	draftMedia,
	drafts,
	instagramAutomations,
	publishTargets
} from './db/schema.js';
import { coverKey, type MediaStore, type StoredVideoMeta } from './media.js';
import { parseJson } from './db/client.js';
import { refreshDraftStatus } from './publish.js';

function nextOccurrence(current: Date, intervalDays: number | null, now: Date) {
	const step = (intervalDays ?? 1) * 86_400_000;
	const behind = Math.max(0, now.getTime() - current.getTime());
	return new Date(current.getTime() + (Math.floor(behind / step) + 1) * step);
}

/** Materialize due occurrences as ordinary drafts/targets; normal scheduler owns delivery and retries. */
export async function runInstagramAutomations(db: AppDb, store: MediaStore, now = new Date()) {
	const due = await db
		.select()
		.from(instagramAutomations)
		.where(and(eq(instagramAutomations.active, true), lte(instagramAutomations.runAt, now)))
		.limit(10);
	let generated = 0;
	for (const automation of due) {
		if (!automation.storageKeys) continue;
		let keys: string[];
		try {
			const parsed: unknown = JSON.parse(automation.storageKeys);
			if (!Array.isArray(parsed) || parsed.some((key) => typeof key !== 'string') || !parsed.length)
				throw new Error('Invalid automation media list');
			keys = [...new Set(parsed)];
		} catch {
			await db
				.update(instagramAutomations)
				.set({ active: false, updatedAt: now })
				.where(eq(instagramAutomations.id, automation.id));
			continue;
		}
		const source = await Promise.all(
			keys.map(async (storageKey) => {
				const [item] = await db
					.select()
					.from(draftMedia)
					.where(eq(draftMedia.storageKey, storageKey))
					.orderBy(desc(draftMedia.createdAt))
					.limit(1);
				return item;
			})
		);
		if (source.some((item) => !item)) continue;
		const selectedMedia = source as NonNullable<(typeof source)[number]>[];
		const connectionIds: string[] = (() => {
			try {
				const value: unknown = JSON.parse(automation.connectionId);
				return Array.isArray(value)
					? value.filter((id): id is string => typeof id === 'string')
					: [automation.connectionId];
			} catch {
				return [automation.connectionId];
			}
		})();
		const activeConnections = await db
			.select()
			.from(connections)
			.where(
				and(
					eq(connections.userId, automation.userId),
					eq(connections.platform, 'instagram'),
					eq(connections.status, 'active'),
					inArray(connections.id, connectionIds)
				)
			);
		if (!activeConnections.length) continue;
		const coverBytes = automation.coverKey ? await store.get(automation.coverKey) : null;
		if (automation.coverKey && !coverBytes) continue;
		const videos = selectedMedia.filter((item) => item.mime.startsWith('video/'));
		const photos = selectedMedia.filter((item) => !item.mime.startsWith('video/'));
		const groups = videos.length
			? [...(photos.length ? [photos] : []), ...videos.map((video) => [video])]
			: [selectedMedia];
		let lastDraftId = '';
		for (const group of groups) {
			const draftId = newId();
			lastDraftId = draftId;
			const mediaCopies = await Promise.all(
				group.map(async (item) => {
					if (!coverBytes || !item.mime.startsWith('video/')) return item;
					if (!store.copy) throw new Error('Media store cannot copy videos for a custom cover');
					const storageKey = `${Date.now()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}.mp4`;
					if (!(await store.copy(item.storageKey, storageKey)))
						throw new Error('Could not copy selected video');
					const meta = parseJson<StoredVideoMeta>(item.metaJson, {} as StoredVideoMeta);
					meta.cover = { v: Date.now() };
					try {
						await store.put(coverKey(storageKey), coverBytes, 'image/jpeg');
					} catch (err) {
						await store.delete(storageKey).catch(() => {});
						throw err;
					}
					return { ...item, storageKey, metaJson: JSON.stringify(meta) };
				})
			);
			await db.insert(drafts).values({
				id: draftId,
				userId: automation.userId,
				title: 'Instagram automation',
				baseBody: '',
				selectedConnectionIds: JSON.stringify(activeConnections.map((item) => item.id)),
				status: 'draft',
				createdAt: now,
				updatedAt: now
			});
			await db.insert(draftMedia).values(
				mediaCopies.map((item, index) => ({
					id: newId(),
					draftId,
					storageKey: item.storageKey,
					mime: item.mime,
					size: item.size,
					width: item.width,
					height: item.height,
					metaJson: item.metaJson,
					altText: item.altText,
					sortOrder: index,
					segmentIndex: 0,
					createdAt: now
				}))
			);
			await db.insert(publishTargets).values(
				activeConnections.map((item) => ({
					id: newId(),
					draftId,
					connectionId: item.id,
					status: 'scheduled' as const,
					scheduledFor: now,
					createdAt: now,
					updatedAt: now
				}))
			);
			await refreshDraftStatus(db, draftId);
			generated++;
		}
		await db
			.update(instagramAutomations)
			.set({
				lastDraftId,
				runAt: nextOccurrence(automation.runAt, automation.intervalDays, now),
				updatedAt: now
			})
			.where(
				and(
					eq(instagramAutomations.id, automation.id),
					eq(instagramAutomations.runAt, automation.runAt)
				)
			);
	}
	return { generated };
}
