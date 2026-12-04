import type { RequestHandler } from './$types';
import { and, eq, ne } from 'drizzle-orm';
import { decryptJson } from '#lib/server/crypto.js';
import { connections } from '#lib/server/db/schema.js';
import { fail, handleError, ok } from '#lib/server/http.js';
import { requireSession } from '#lib/server/require.js';
import { isZernioConnection } from '#lib/domain/zernio.js';
import type { ConnectionCredentials } from '#lib/server/providers/types.js';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const user = requireSession(locals.user, locals.authMethod);
		const rows = await locals.db.select().from(connections).where(and(eq(connections.userId, user.id), ne(connections.status, 'disconnected')));
		const groups = new Map<string, { id: string; label: string }>();
		for (const row of rows) {
			if (!isZernioConnection(row.metaJson) || !row.credentialsEncrypted) continue;
			try {
				const creds = await decryptJson<ConnectionCredentials>(row.credentialsEncrypted, locals.env.APP_ENCRYPTION_KEY);
				if (!creds.zernioApiKey) continue;
				const id = creds.zernioApiKey;
				groups.set(id, { id: `z_${id.slice(-6)}`, label: `Zernio ••••${id.slice(-6)}` });
			} catch { /* Ignore rows encrypted under a different instance key. */ }
		}
		return ok({ integrations: [...groups.values()].map(({ id, label }) => ({ id, label })) });
	} catch (err) { return handleError(err); }
};

export const DELETE: RequestHandler = async ({ request, locals }) => {
	try {
		const user = requireSession(locals.user, locals.authMethod);
		const body = await request.json().catch(() => ({})) as { keyHint?: unknown };
		const hint = typeof body.keyHint === 'string' ? body.keyHint.replace(/^z_/, '') : '';
		if (!hint) return fail('Integration required');
		const rows = await locals.db.select().from(connections).where(eq(connections.userId, user.id));
		const removed = [];
		for (const row of rows) {
			if (!isZernioConnection(row.metaJson) || !row.credentialsEncrypted) continue;
			const creds = await decryptJson<ConnectionCredentials>(row.credentialsEncrypted, locals.env.APP_ENCRYPTION_KEY).catch(() => null);
			if (creds?.zernioApiKey?.slice(-6) === hint) {
				removed.push(await locals.db.update(connections).set({ status: 'disconnected', updatedAt: new Date() }).where(eq(connections.id, row.id)).returning());
			}
		}
		return ok({ removed: removed.length });
	} catch (err) { return handleError(err); }
};
