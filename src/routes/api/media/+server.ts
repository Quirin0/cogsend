import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { instagramAutomations, mediaFolders } from '#lib/server/db/schema.js';
import { handleError, ok } from '#lib/server/http.js';
import {
	LIBRARY_PAGE_LIMIT,
	LIBRARY_PAGE_MAX_LIMIT,
	listMediaLibrary,
	parseLibraryCursor
} from '#lib/server/media-library.js';
import { parseListLimit } from '#lib/server/post-list.js';
import { requireScope, requireUser } from '#lib/server/require.js';

export const GET: RequestHandler = async ({ locals, url }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'read');
		const limit = parseListLimit(
			url.searchParams.get('limit'),
			LIBRARY_PAGE_LIMIT,
			LIBRARY_PAGE_MAX_LIMIT
		);
		const before = parseLibraryCursor(url.searchParams.get('before'));
		const folder = url.searchParams.get('folder');
		if (folder && folder !== '__unfiled') {
			const owned = await locals.db
				.select({ id: mediaFolders.id })
				.from(mediaFolders)
				.where(and(eq(mediaFolders.id, folder), eq(mediaFolders.userId, user.id)))
				.limit(1);
			if (!owned.length) throw Object.assign(new Error('Folder not found'), { status: 404 });
		}
		const result = await listMediaLibrary(locals.db, user.id, {
			limit,
			before,
			folderId: folder === '__unfiled' ? null : folder || undefined
		});
		const usedByAutomation = new Set<string>();
		const automations = await locals.db
			.select({ storageKeys: instagramAutomations.storageKeys })
			.from(instagramAutomations)
			.where(eq(instagramAutomations.userId, user.id));
		for (const automation of automations) {
			try {
				for (const key of JSON.parse(automation.storageKeys) as unknown[])
					if (typeof key === 'string') usedByAutomation.add(key);
			} catch {
				continue;
			}
		}
		return ok({
			...result,
			items: result.items.map((item) => ({
				...item,
				usedByAutomation: usedByAutomation.has(item.storageKey)
			}))
		});
	} catch (err) {
		return handleError(err);
	}
};
