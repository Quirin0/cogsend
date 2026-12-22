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
import { refreshDraftStatus } from './publish.js';

function nextOccurrence(current: Date, intervalDays: number | null, now: Date) {
	const step = (intervalDays ?? 1) * 86_400_000;
	const behind = Math.max(0, now.getTime() - current.getTime());
	return new Date(current.getTime() + (Math.floor(behind / step) + 1) * step);
}

/** Materialize due occurrences as ordinary drafts/targets; normal scheduler owns delivery and retries. */
export async function runInstagramAutomations(db: AppDb, now = new Date()) {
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
		const sourceRows = await db
			.select()
			.from(draftMedia)
			.where(inArray(draftMedia.storageKey, keys))
			.orderBy(desc(draftMedia.createdAt));
		const latestByKey = new Map(sourceRows.map((item) => [item.storageKey, item]));
		const source = keys.flatMap((key) => (latestByKey.has(key) ? [latestByKey.get(key)!] : []));
		if (source.length !== keys.length) continue;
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
		const draftId = newId();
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
			source.map((item, index) => ({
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
		await db
			.update(instagramAutomations)
			.set({
				lastDraftId: draftId,
				runAt: nextOccurrence(automation.runAt, automation.intervalDays, now),
				updatedAt: now
			})
			.where(
				and(
					eq(instagramAutomations.id, automation.id),
					eq(instagramAutomations.runAt, automation.runAt)
				)
			);
		generated++;
	}
	return { generated };
}
