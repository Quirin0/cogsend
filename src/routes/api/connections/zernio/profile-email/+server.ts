import type { RequestHandler } from './$types';
import { decryptJson } from '#lib/server/crypto.js';
import { eq } from 'drizzle-orm';
import { connections } from '#lib/server/db/schema.js';
import { handleError, ok } from '#lib/server/http.js';
import { requireSession } from '#lib/server/require.js';
import type { ConnectionCredentials } from '#lib/server/providers/types.js';
import { isZernioConnection } from '#lib/domain/zernio.js';
import { listProfiles } from '#lib/server/zernio.js';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const user = requireSession(locals.user, locals.authMethod);
		const body = (await request.json().catch(() => ({}))) as { apiKeys?: unknown };
		const apiKeys = new Set(
			Array.isArray(body.apiKeys)
				? body.apiKeys.filter((key): key is string => typeof key === 'string' && key.length > 0)
				: []
		);
		if (!apiKeys.size) return ok({ profiles: {} });
		const rows = await locals.db
			.select()
			.from(connections)
			.where(eq(connections.userId, user.id));
		const owned = rows.filter((row) => isZernioConnection(row.metaJson) && row.credentialsEncrypted);
		const keys = new Set<string>();
		for (const row of owned) {
			const credentials = await decryptJson<ConnectionCredentials>(row.credentialsEncrypted, locals.env.APP_ENCRYPTION_KEY).catch(() => null);
			if (credentials?.zernioApiKey && apiKeys.has(credentials.zernioApiKey)) keys.add(credentials.zernioApiKey);
		}
		const profiles: Record<string, string> = {};
		for (const apiKey of keys) {
			const zernioProfiles = await listProfiles({ apiKey });
			for (const profile of zernioProfiles) {
				profiles[`${apiKey}:${profile._id}`] = profile.name;
			}
		}
		return ok({ profiles });
	} catch (err) {
		return handleError(err);
	}
};
