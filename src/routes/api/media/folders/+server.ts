import { and, eq, inArray } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { handleError, ok } from '#lib/server/http.js';
import { newId } from '#lib/server/db/client.js';
import { draftMedia, drafts, mediaFolderItems, mediaFolders } from '#lib/server/db/schema.js';
import { requireScope, requireUser } from '#lib/server/require.js';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'read');
		const folders = await locals.db
			.select()
			.from(mediaFolders)
			.where(eq(mediaFolders.userId, user.id));
		const items = await locals.db
			.select({ storageKey: mediaFolderItems.storageKey, folderId: mediaFolderItems.folderId })
			.from(mediaFolderItems)
			.innerJoin(mediaFolders, eq(mediaFolders.id, mediaFolderItems.folderId))
			.where(eq(mediaFolders.userId, user.id));
		return ok({ folders, items });
	} catch (err) {
		return handleError(err);
	}
};

export const POST: RequestHandler = async ({ locals, request }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'write');
		const body = (await request.json()) as { name?: unknown; folderId?: unknown; keys?: unknown };
		if ('name' in body) {
			if (typeof body.name !== 'string')
				throw Object.assign(new Error('Folder name must be text'), { status: 400 });
			const name = body.name.trim();
			if (!name || name.length > 60)
				throw Object.assign(new Error('Folder name must be 1–60 characters'), { status: 400 });
			const duplicate = await locals.db
				.select({ id: mediaFolders.id, name: mediaFolders.name })
				.from(mediaFolders)
				.where(eq(mediaFolders.userId, user.id));
			if (duplicate.some((folder) => folder.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
				throw Object.assign(new Error('A folder with that name already exists'), { status: 409 });
			const id = newId();
			await locals.db
				.insert(mediaFolders)
				.values({ id, userId: user.id, name, createdAt: new Date() });
			return ok({ id, name });
		}
		if (
			!(typeof body.folderId === 'string' || body.folderId === null) ||
			!Array.isArray(body.keys) ||
			body.keys.some((key) => typeof key !== 'string')
		) {
			throw Object.assign(new Error('Choose a folder and media'), { status: 400 });
		}
		if (body.folderId !== null) {
			const folder = await locals.db
				.select({ id: mediaFolders.id })
				.from(mediaFolders)
				.where(and(eq(mediaFolders.id, body.folderId), eq(mediaFolders.userId, user.id)))
				.limit(1);
			if (!folder.length) throw Object.assign(new Error('Folder not found'), { status: 404 });
		}
		const keys = [...new Set(body.keys as string[])];
		if (keys.length === 0) throw Object.assign(new Error('Select media to move'), { status: 400 });
		if (keys.length > 100)
			throw Object.assign(new Error('Move up to 100 files at a time'), { status: 400 });
		const owned = keys.length
			? await locals.db
					.selectDistinct({ key: draftMedia.storageKey })
					.from(draftMedia)
					.innerJoin(drafts, eq(drafts.id, draftMedia.draftId))
					.where(and(eq(drafts.userId, user.id), inArray(draftMedia.storageKey, keys)))
			: [];
		if (owned.length !== keys.length)
			throw Object.assign(new Error('Some media was not found'), { status: 404 });
		for (const { key } of owned) {
			if (body.folderId === null) {
				await locals.db.delete(mediaFolderItems).where(eq(mediaFolderItems.storageKey, key));
			} else {
				await locals.db
					.insert(mediaFolderItems)
					.values({ storageKey: key, folderId: body.folderId })
					.onConflictDoUpdate({
						target: mediaFolderItems.storageKey,
						set: { folderId: body.folderId }
					});
			}
		}
		return ok({ moved: owned.length });
	} catch (err) {
		return handleError(err);
	}
};
