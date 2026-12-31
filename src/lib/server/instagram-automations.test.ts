import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runInstagramAutomations } from './instagram-automations.js';
import {
	connections,
	draftMedia,
	drafts,
	instagramAutomations,
	publishTargets
} from './db/schema.js';
import { createTestAdmin, createTestDb, createTestMedia } from './db/test.js';

const date = (days: number) => new Date(Date.now() + days * 86_400_000);

describe('Instagram automations', () => {
	it('creates one ordinary scheduled draft per due occurrence and advances the recurrence', async () => {
		const test = await createTestDb();
		try {
			const user = await createTestAdmin(test.db);
			const now = new Date();
			const connectionId = crypto.randomUUID();
			await test.db.insert(connections).values({
				id: connectionId,
				userId: user.id,
				platform: 'instagram',
				credentialsEncrypted: 'enc',
				metaJson: '{}',
				status: 'active',
				createdAt: now,
				updatedAt: now
			});
			const draftId = crypto.randomUUID();
			await test.db.insert(drafts).values({
				id: draftId,
				userId: user.id,
				baseBody: '',
				status: 'draft',
				createdAt: now,
				updatedAt: now
			});
			const key = `${Date.now()}-0123456789abcdef.jpg`;
			await test.db.insert(draftMedia).values({
				id: crypto.randomUUID(),
				draftId,
				storageKey: key,
				mime: 'image/jpeg',
				size: 512,
				sortOrder: 0,
				segmentIndex: 0,
				createdAt: now
			});
			const id = crypto.randomUUID();
			const runAt = date(-1);
			await test.db.insert(instagramAutomations).values({
				id,
				userId: user.id,
				connectionId,
				storageKeys: JSON.stringify([key]),
				runAt,
				intervalDays: null,
				active: true,
				createdAt: now,
				updatedAt: now
			});
			const secondKey = `${Date.now()}-fedcba9876543210.jpg`;
			await test.db.insert(draftMedia).values({
				id: crypto.randomUUID(),
				draftId,
				storageKey: secondKey,
				mime: 'image/jpeg',
				size: 1024,
				sortOrder: 1,
				segmentIndex: 0,
				createdAt: now
			});
			await test.db
				.update(instagramAutomations)
				.set({ storageKeys: JSON.stringify([key, secondKey]) })
				.where(eq(instagramAutomations.id, id));
			const result = await runInstagramAutomations(test.db, createTestMedia(), now);
			expect(result.generated).toBe(1);
			expect(
				await test.db
					.select()
					.from(publishTargets)
					.where(eq(publishTargets.connectionId, connectionId))
			).toHaveLength(1);
			const generatedDraft = await test.db
				.select({ lastDraftId: instagramAutomations.lastDraftId })
				.from(instagramAutomations)
				.where(eq(instagramAutomations.id, id));
			const generatedMedia = await test.db
				.select()
				.from(draftMedia)
				.where(eq(draftMedia.draftId, generatedDraft[0]?.lastDraftId ?? ''));
			expect(generatedMedia.map((item) => item.storageKey)).toEqual([key, secondKey]);
			const advanced = await test.db
				.select()
				.from(instagramAutomations)
				.where(eq(instagramAutomations.id, id));
			expect(advanced[0].runAt.getTime()).toBe(runAt.getTime() + 86_400_000);
			const concurrent = await Promise.all([
				runInstagramAutomations(test.db, createTestMedia(), now),
				runInstagramAutomations(test.db, createTestMedia(), now)
			]);
			expect(concurrent.reduce((sum, result) => sum + result.generated, 0)).toBe(0);
			expect(await test.db.select().from(publishTargets)).toHaveLength(1);
		} finally {
			test.close();
		}
	});

	it('publishes each selected video separately to every selected Instagram profile', async () => {
		const test = await createTestDb();
		try {
			const user = await createTestAdmin(test.db);
			const now = new Date();
			const connectionIds = [crypto.randomUUID(), crypto.randomUUID()];
			await test.db.insert(connections).values(
				connectionIds.map((id) => ({
					id,
					userId: user.id,
					platform: 'instagram',
					credentialsEncrypted: 'enc',
					metaJson: '{}',
					status: 'active',
					createdAt: now,
					updatedAt: now
				}))
			);
			const sourceDraft = crypto.randomUUID();
			await test.db.insert(drafts).values({
				id: sourceDraft,
				userId: user.id,
				baseBody: '',
				status: 'draft',
				createdAt: now,
				updatedAt: now
			});
			const keys = ['one.mp4', 'two.mp4'];
			await test.db.insert(draftMedia).values(
				keys.map((storageKey, sortOrder) => ({
					id: crypto.randomUUID(),
					draftId: sourceDraft,
					storageKey,
					mime: 'video/mp4',
					size: 512,
					sortOrder,
					segmentIndex: 0,
					createdAt: now
				}))
			);
			await test.db.insert(instagramAutomations).values({
				id: crypto.randomUUID(),
				userId: user.id,
				connectionId: JSON.stringify(connectionIds),
				storageKeys: JSON.stringify(keys),
				runAt: date(-1),
				intervalDays: 1,
				active: true,
				createdAt: now,
				updatedAt: now
			});
			const result = await runInstagramAutomations(test.db, createTestMedia(), now);
			expect(result.generated).toBe(2);
			const targets = await test.db.select().from(publishTargets);
			expect(targets).toHaveLength(4);
			const generatedDrafts = (await test.db.select().from(drafts)).filter(
				(draft) => draft.id !== sourceDraft
			);
			expect(generatedDrafts).toHaveLength(2);
			for (const draft of generatedDrafts) {
				const media = await test.db
					.select()
					.from(draftMedia)
					.where(eq(draftMedia.draftId, draft.id));
				expect(media).toHaveLength(1);
				expect(keys).toContain(media[0].storageKey);
				expect(
					targets
						.filter((target) => target.draftId === draft.id)
						.map((target) => target.connectionId)
						.sort()
				).toEqual([...connectionIds].sort());
			}
		} finally {
			test.close();
		}
	});

	it('randomizes and caps daily videos at ten while keeping automation active', async () => {
		const test = await createTestDb();
		try {
			const user = await createTestAdmin(test.db);
			const now = new Date();
			const connectionId = crypto.randomUUID();
			await test.db.insert(connections).values({
				id: connectionId,
				userId: user.id,
				platform: 'instagram',
				credentialsEncrypted: 'enc',
				metaJson: '{}',
				status: 'active',
				createdAt: now,
				updatedAt: now
			});
			const sourceDraft = crypto.randomUUID();
			await test.db.insert(drafts).values({
				id: sourceDraft,
				userId: user.id,
				baseBody: '',
				status: 'draft',
				createdAt: now,
				updatedAt: now
			});
			const keys = Array.from({ length: 12 }, (_, i) => `random-${i}.mp4`);
			await test.db.insert(draftMedia).values(
				keys.map((storageKey, sortOrder) => ({
					id: crypto.randomUUID(),
					draftId: sourceDraft,
					storageKey,
					mime: 'video/mp4',
					size: 512,
					sortOrder,
					segmentIndex: 0,
					createdAt: now
				}))
			);
			const automationId = crypto.randomUUID();
			await test.db.insert(instagramAutomations).values({
				id: automationId,
				userId: user.id,
				connectionId,
				storageKeys: JSON.stringify(keys),
				runAt: date(-1),
				intervalDays: null,
				randomOrder: true,
				avoidRepeats: true,
				active: true,
				createdAt: now,
				updatedAt: now
			});
			const result = await runInstagramAutomations(test.db, createTestMedia(), now);
			expect(result.generated).toBe(10);
			expect(await test.db.select().from(publishTargets)).toHaveLength(10);
			const state = (
				await test.db
					.select()
					.from(instagramAutomations)
					.where(eq(instagramAutomations.id, automationId))
			)[0];
			expect(state.active).toBe(true);
			expect(JSON.parse(state.usedStorageKeys)).toHaveLength(10);
		} finally {
			test.close();
		}
	});

	it('keeps the recurrence running without creating posts after all selected videos have been used', async () => {
		const test = await createTestDb();
		try {
			const user = await createTestAdmin(test.db);
			const now = new Date();
			const connectionId = crypto.randomUUID();
			await test.db.insert(connections).values({
				id: connectionId,
				userId: user.id,
				platform: 'instagram',
				credentialsEncrypted: 'enc',
				metaJson: '{}',
				status: 'active',
				createdAt: now,
				updatedAt: now
			});
			const sourceDraft = crypto.randomUUID();
			await test.db.insert(drafts).values({
				id: sourceDraft,
				userId: user.id,
				baseBody: '',
				status: 'draft',
				createdAt: now,
				updatedAt: now
			});
			const key = 'already-used.mp4';
			await test.db.insert(draftMedia).values({
				id: crypto.randomUUID(),
				draftId: sourceDraft,
				storageKey: key,
				mime: 'video/mp4',
				size: 512,
				sortOrder: 0,
				segmentIndex: 0,
				createdAt: now
			});
			const automationId = crypto.randomUUID();
			await test.db.insert(instagramAutomations).values({
				id: automationId,
				userId: user.id,
				connectionId,
				storageKeys: JSON.stringify([key]),
				runAt: date(-1),
				intervalDays: null,
				avoidRepeats: true,
				usedStorageKeys: JSON.stringify([key]),
				active: true,
				createdAt: now,
				updatedAt: now
			});
			expect((await runInstagramAutomations(test.db, createTestMedia(), now)).generated).toBe(0);
			const state = (
				await test.db
					.select()
					.from(instagramAutomations)
					.where(eq(instagramAutomations.id, automationId))
			)[0];
			expect(state.active).toBe(true);
			expect(state.runAt.getTime()).toBeGreaterThan(now.getTime());
		} finally {
			test.close();
		}
	});
});
