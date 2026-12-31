import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { first } from '#lib/server/db/client.js';
import { draftMedia, drafts, instagramAutomations } from '#lib/server/db/schema.js';
import { fail, handleError, ok } from '#lib/server/http.js';
import {
	assertSafeStorageKey,
	coverKey,
	jpegResponse,
	previewKey,
	PRIVATE_MEDIA_CACHE,
	serveMediaBytes,
	storedThumbnail,
	thumbCandidate,
	type ImageResizer
} from '#lib/server/media.js';
import { deleteMediaObjects } from '#lib/server/media.js';
import { keysUsedOnlyBy } from '#lib/server/draft-media.js';
import { requireScope, requireUser } from '#lib/server/require.js';

export const GET: RequestHandler = async ({ params, locals, request, url }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'read');
		const key = assertSafeStorageKey(params.key);
		const media = await first(
			locals.db.select().from(draftMedia).where(eq(draftMedia.storageKey, key))
		);
		if (!media) return fail('Not found', 404);
		const draft = await first(
			locals.db
				.select()
				.from(drafts)
				.where(and(eq(drafts.id, media.draftId), eq(drafts.userId, user.id)))
		);
		if (!draft) return fail('Not found', 404);
		if (url.searchParams.has('cover')) {
			const cover = await locals.media.get(coverKey(key));
			if (!cover) return fail('Not found', 404);
			return jpegResponse(cover, PRIVATE_MEDIA_CACHE);
		}
		if (url.searchParams.has('preview') && !(media.mime || '').startsWith('video/')) {
			const preview = await locals.media.get(previewKey(key));
			if (preview) return jpegResponse(preview, PRIVATE_MEDIA_CACHE);
		}
		if (url.searchParams.has('thumb') && !(media.mime || '').startsWith('video/')) {
			const images = (locals.bindings as { IMAGES?: ImageResizer }).IMAGES ?? null;
			const thumb = await storedThumbnail(
				locals.media,
				key,
				images && thumbCandidate(media.mime, media.width, media.height) ? images : null
			);
			if (thumb) return jpegResponse(thumb, PRIVATE_MEDIA_CACHE);
		}
		return await serveMediaBytes(locals.media, key, request, {
			mime: media.mime,
			cacheControl: PRIVATE_MEDIA_CACHE
		});
	} catch (err) {
		return handleError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, locals }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'write');
		const key = assertSafeStorageKey(params.key);
		const rows = await locals.db.select().from(draftMedia).where(eq(draftMedia.storageKey, key));
		const owned = await Promise.all(
			rows.map(async (row) => {
				const draft = await first(
					locals.db
						.select({ id: drafts.id })
						.from(drafts)
						.where(and(eq(drafts.id, row.draftId), eq(drafts.userId, user.id)))
				);
				return draft ? row : null;
			})
		);
		const mediaRows = owned.filter((row): row is (typeof rows)[number] => Boolean(row));
		if (!mediaRows.length) return fail('Not found', 404);
		const automationRows = await locals.db
			.select({ id: instagramAutomations.id, storageKeys: instagramAutomations.storageKeys })
			.from(instagramAutomations)
			.where(eq(instagramAutomations.userId, user.id));
		const automationUpdates: Array<{ id: string; storageKeys: string }> = [];
		for (const automation of automationRows) {
			let keys: unknown[];
			try {
				const parsed: unknown = JSON.parse(automation.storageKeys);
				keys = Array.isArray(parsed) ? parsed : [];
			} catch {
				continue;
			}
			if (keys.includes(key)) {
				automationUpdates.push({
					id: automation.id,
					storageKeys: JSON.stringify(keys.filter((item) => item !== key))
				});
			}
		}
		const updatedAt = new Date();
		for (const row of mediaRows) {
			await locals.db.delete(draftMedia).where(eq(draftMedia.id, row.id));
		}
		const keys = await keysUsedOnlyBy(locals.db, [key], { mediaId: mediaRows[0].id });
		await deleteMediaObjects(locals.media, keys);
		for (const update of automationUpdates) {
			await locals.db
				.update(instagramAutomations)
				.set({ storageKeys: update.storageKeys, updatedAt })
				.where(
					and(eq(instagramAutomations.id, update.id), eq(instagramAutomations.userId, user.id))
				);
		}
		return ok({ ok: true });
	} catch (err) {
		return handleError(err);
	}
};
