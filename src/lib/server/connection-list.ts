import { and, desc, eq, ne } from 'drizzle-orm';
import { decryptJson } from './crypto';
import { isZernioConnection } from '#lib/domain/zernio.js';
import type { ConnectionCredentials } from './providers/types';
import type { AppEnv } from './env';
import type { AppDb } from './db/client';
import { connections } from './db/schema';
import { platformCredentialStatus } from './platform-credentials';
import { serializeConnection } from './serialize';

/** Accounts the UI and `GET /api/connections` both show. Same payload either way. */
export async function listConnections(db: AppDb, env: AppEnv, userId: string) {
	const rows = await db
		.select({
			id: connections.id,
			credentialsEncrypted: connections.credentialsEncrypted,
			platform: connections.platform,
			displayName: connections.displayName,
			handle: connections.handle,
			avatarUrl: connections.avatarUrl,
			instanceUrl: connections.instanceUrl,
			status: connections.status,
			metaJson: connections.metaJson,
			createdAt: connections.createdAt
		})
		.from(connections)
		.where(and(eq(connections.userId, userId), ne(connections.status, 'disconnected')))
		.orderBy(desc(connections.createdAt));
	const { configured, secrets, sources, savedClientIds } = await platformCredentialStatus(db, env);
	const connectionsWithProfile = await Promise.all(
		rows.map(async (row) => {
			let zernioApiKey: string | undefined;
			if (isZernioConnection(row.metaJson)) {
				const credentials = await decryptJson<ConnectionCredentials>(
					row.credentialsEncrypted,
					env.APP_ENCRYPTION_KEY
				).catch(() => null);
				zernioApiKey = credentials?.zernioApiKey;
			}
			const meta = serializeConnection(row).metaJson as Record<string, unknown>;
			return {
				...serializeConnection(row),
				zernioApiKey,
				zernioAdminLabel:
					typeof meta.zernioAdminLabel === 'string' ? meta.zernioAdminLabel : null
			};
		})
	);
	return {
		connections: connectionsWithProfile,
		configured,
		secrets,
		sources,
		savedClientIds,
		appUrl: env.APP_URL
	};
}
