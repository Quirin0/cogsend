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
			const result = await runInstagramAutomations(test.db, createTestMedia(), now);
			expect(result.generated).toBe(1);
			expect(
				await test.db
					.select()
					.from(publishTargets)
					.where(eq(publishTargets.connectionId, connectionId))
			).toHaveLength(1);
			const advanced = await test.db
				.select()
				.from(instagramAutomations)
				.where(eq(instagramAutomations.id, id));
			expect(advanced[0].runAt.getTime()).toBe(runAt.getTime() + 86_400_000);
			expect((await runInstagramAutomations(test.db, createTestMedia(), now)).generated).toBe(0);
		} finally {
			test.close();
		}
	});
});
