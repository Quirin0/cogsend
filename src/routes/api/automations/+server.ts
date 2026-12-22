import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { handleError, ok } from '#lib/server/http.js';
import { newId } from '#lib/server/db/client.js';
import { connections, draftMedia, drafts, instagramAutomations } from '#lib/server/db/schema.js';
import { requireScope, requireUser } from '#lib/server/require.js';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'read');
		const rows = await locals.db
			.select()
			.from(instagramAutomations)
			.where(eq(instagramAutomations.userId, user.id));
		return ok({
			automations: rows.map((row) => ({
				...row,
				connectionIds: (() => {
					try {
						const value = JSON.parse(row.connectionId);
						return Array.isArray(value) ? value : [row.connectionId];
					} catch {
						return [row.connectionId];
					}
				})(),
				storageKeys: JSON.parse(row.storageKeys)
			}))
		});
	} catch (err) {
		return handleError(err);
	}
};

export const POST: RequestHandler = async ({ locals, request }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'write');
		const body = (await request.json()) as {
			id?: string;
			connectionIds?: string[];
			connectionId?: string;
			storageKeys?: string[];
			runAt?: string;
			intervalDays?: number | null;
			active?: boolean;
			action?: string;
		};
		if (!body || typeof body !== 'object')
			throw Object.assign(new Error('Invalid request body'), { status: 400 });
		if (body.action === 'delete' && body.id) {
			await locals.db
				.delete(instagramAutomations)
				.where(and(eq(instagramAutomations.id, body.id), eq(instagramAutomations.userId, user.id)));
			return ok({ ok: true });
		}
		if (body.action === 'toggle' && body.id && typeof body.active === 'boolean') {
			await locals.db
				.update(instagramAutomations)
				.set({ active: body.active, updatedAt: new Date() })
				.where(and(eq(instagramAutomations.id, body.id), eq(instagramAutomations.userId, user.id)));
			return ok({ ok: true });
		}
		if (
			!Array.isArray(body.storageKeys) ||
			body.storageKeys.some((key) => typeof key !== 'string' || key.length > 256) ||
			!body.storageKeys.length ||
			body.storageKeys.length > 10
		)
			throw Object.assign(new Error('Choose 1–10 media files'), { status: 400 });
		if (
			!body.runAt ||
			!Number.isFinite(Date.parse(body.runAt)) ||
			Date.parse(body.runAt) <= Date.now()
		)
			throw Object.assign(new Error('Choose a future date and time'), { status: 400 });
		if (
			body.intervalDays !== null &&
			body.intervalDays !== undefined &&
			![1, 2, 3].includes(body.intervalDays)
		)
			throw Object.assign(new Error('Choose a valid repeat interval'), { status: 400 });
		if (body.id) {
			const existing = await locals.db
				.select({ id: instagramAutomations.id })
				.from(instagramAutomations)
				.where(and(eq(instagramAutomations.id, body.id), eq(instagramAutomations.userId, user.id)))
				.limit(1);
			if (!existing.length) throw Object.assign(new Error('Automation not found'), { status: 404 });
		}
		const requestedConnectionIds = [
			...new Set(body.connectionIds ?? (body.connectionId ? [body.connectionId] : []))
		];
		if (
			!requestedConnectionIds.length ||
			requestedConnectionIds.some((id) => typeof id !== 'string')
		)
			throw Object.assign(new Error('Choose at least one Instagram profile'), { status: 400 });
		const conn = await locals.db
			.select()
			.from(connections)
			.where(
				and(
					eq(connections.userId, user.id),
					eq(connections.platform, 'instagram'),
					eq(connections.status, 'active')
				)
			);
		const selectedConnections = conn.filter((item) => requestedConnectionIds.includes(item.id));
		if (selectedConnections.length !== requestedConnectionIds.length)
			throw Object.assign(new Error('One or more selected Instagram profiles are unavailable'), {
				status: 400
			});
		const keys = [...new Set(body.storageKeys)];
		if (keys.length > 10)
			throw Object.assign(new Error('Choose up to 10 unique media files'), { status: 400 });
		for (const key of keys) {
			const owned = await locals.db
				.select({ id: draftMedia.id })
				.from(draftMedia)
				.innerJoin(drafts, eq(drafts.id, draftMedia.draftId))
				.where(and(eq(drafts.userId, user.id), eq(draftMedia.storageKey, key)))
				.limit(1);
			if (!owned.length)
				throw Object.assign(new Error('A selected media file was not found'), { status: 404 });
			const stored = locals.media.size
				? await locals.media.size(key)
				: await locals.media.get(key).then((bytes) => bytes?.length ?? null);
			if (stored === null)
				throw Object.assign(new Error('A selected media file is no longer stored'), {
					status: 404
				});
		}
		const now = new Date();
		const id = body.id || newId();
		const values = {
			id,
			userId: user.id,
			connectionId: JSON.stringify(requestedConnectionIds),
			storageKeys: JSON.stringify(keys),
			runAt: new Date(body.runAt),
			intervalDays: body.intervalDays ?? null,
			active: true,
			updatedAt: now
		};
		if (body.id)
			await locals.db
				.update(instagramAutomations)
				.set(values)
				.where(and(eq(instagramAutomations.id, id), eq(instagramAutomations.userId, user.id)));
		else await locals.db.insert(instagramAutomations).values({ ...values, createdAt: now });
		return ok({ id });
	} catch (err) {
		return handleError(err);
	}
};
