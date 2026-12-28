import { and, desc, eq, ne } from 'drizzle-orm';
import type { PlatformId } from '#lib/domain/platforms.js';
import { fromZernioPlatform, isZernioConnection } from '#lib/domain/zernio.js';
import { decryptJson, encryptJson } from './crypto';
import { newId, parseJson, type AppDb } from './db/client';
import { connections } from './db/schema';
import type { AppEnv } from './env';
import { fail } from './http';
import { ProviderError, type ConnectionCredentials } from './providers/types';
import {
	isZernioAccountDead,
	zernioApiMessage,
	zernioProfileId,
	type ZernioAccount
} from './zernio';

export interface ImportableAccount {
	id: string;
	platform: PlatformId;
	profileId: string;
	handle: string | null;
	displayName: string | null;
	avatarUrl: string | null;
	needsReconnection: boolean;
	imported: boolean;
}

function safeAvatarUrl(value: string | null | undefined): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' ? url.toString() : null;
	} catch {
		return null;
	}
}

function handleOf(account: ZernioAccount): string | null {
	const handle = (account.username ?? '').replace(/^@/, '').trim();
	return handle || null;
}

export function toImportable(account: ZernioAccount, importedIds: Set<string>): ImportableAccount | null {
	const platform = fromZernioPlatform(account.platform);
	if (!platform || account.enabled === false) return null;
	const handle = handleOf(account);
	return {
		id: account._id,
		platform,
		profileId: zernioProfileId(account),
		handle,
		displayName: account.displayName?.trim() || handle,
		avatarUrl: safeAvatarUrl(account.profilePicture),
		needsReconnection: isZernioAccountDead(account),
		imported: importedIds.has(account._id)
	};
}

export async function zernioConnectionRows(opts: { db: AppDb; userId: string }) {
	const rows = await opts.db
		.select()
		.from(connections)
		.where(and(eq(connections.userId, opts.userId), ne(connections.status, 'disconnected')))
		.orderBy(desc(connections.updatedAt));
	return rows.filter((row) => isZernioConnection(row.metaJson));
}

export async function storedZernioKeys(opts: { db: AppDb; env: AppEnv; userId: string }) {
	const keys = new Map<string, string>();
	for (const row of await zernioConnectionRows(opts)) {
		if (!row.credentialsEncrypted) continue;
		try {
			const creds = await decryptJson<ConnectionCredentials>(row.credentialsEncrypted, opts.env.APP_ENCRYPTION_KEY);
			if (creds.zernioApiKey) keys.set(creds.zernioApiKey, creds.zernioApiKey);
		} catch { /* An unreadable old connection must not hide other saved integrations. */ }
	}
	return [...keys.keys()];
}

export async function storedZernioKey(opts: { db: AppDb; env: AppEnv; userId: string }): Promise<string | null> {
	return (await storedZernioKeys(opts))[0] ?? null;
}

export async function resolveZernioKey(opts: {
	db: AppDb; env: AppEnv; userId: string; apiKey?: unknown;
}): Promise<string> {
	const given = typeof opts.apiKey === 'string' ? opts.apiKey.trim() : '';
	if (given) return given;
	const stored = await storedZernioKey(opts);
	if (stored) return stored;
	throw Object.assign(new Error('A Zernio API key is required'), { status: 400 });
}

export async function upsertZernioConnection(opts: {
	db: AppDb; env: AppEnv; userId: string; apiKey: string; account: ZernioAccount; adminLabel?: string;
}) {
	const { db, env, userId, apiKey, account } = opts;
	const adminLabel = typeof opts.adminLabel === 'string' ? opts.adminLabel.trim().slice(0, 120) : '';
	const platform = fromZernioPlatform(account.platform);
	if (!platform) throw Object.assign(new Error(`Unsupported platform ${account.platform}`), { status: 400 });
	const handle = handleOf(account);
	const data = {
		displayName: account.displayName?.trim() || handle,
		handle,
		avatarUrl: safeAvatarUrl(account.profilePicture),
		credentialsEncrypted: await encryptJson({ zernioApiKey: apiKey, zernioAccountId: account._id }, env.APP_ENCRYPTION_KEY),
		metaJson: JSON.stringify({
			provider: 'zernio',
			zernioAccountId: account._id,
			zernioProfileId: zernioProfileId(account),
			...(adminLabel ? { zernioAdminLabel: adminLabel } : {})
		}),
		status: isZernioAccountDead(account) ? 'expired' : 'active',
		updatedAt: new Date()
	};
	// Distinct API keys can own accounts with the same upstream id; update only
	// the row bound to this exact credential rather than swapping another integration.
	const candidates = (await db
		.select()
		.from(connections)
		.where(and(eq(connections.userId, userId), eq(connections.platform, platform))))
		.filter((row) => {
			if (!isZernioConnection(row.metaJson)) return false;
			const meta = parseJson<{ zernioAccountId?: string }>(row.metaJson, {});
			return meta.zernioAccountId === account._id;
		});
	let existing;
	for (const row of candidates) {
		if (!row.credentialsEncrypted) continue;
		const prior = await decryptJson<ConnectionCredentials>(row.credentialsEncrypted, env.APP_ENCRYPTION_KEY).catch(() => null);
		if (prior?.zernioApiKey) {
			existing = row;
			if (prior.zernioApiKey === apiKey) break;
		}
	}
	if (existing) return (await db.update(connections).set(data).where(eq(connections.id, existing.id)).returning())[0];
	return (await db.insert(connections).values({ id: newId(), userId, platform, ...data, createdAt: new Date() }).returning())[0];
}


export function zernioKeyProblem(err: unknown): Response | null {
	if (!(err instanceof ProviderError)) return null;
	if (err.code === 'auth') return fail('Zernio rejected this API key', 400);
	if (err.status === 403) return fail(`This Zernio API key cannot be used here: ${zernioApiMessage(err)}`, 400);
	return null;
}

export function zernioCallbackUrl(appUrl: string, boundState: string): string {
	const url = new URL('/api/connections/zernio/callback', appUrl.replace(/\/+$/, '') + '/');
	url.searchParams.set('pending', boundState);
	return url.toString();
}
