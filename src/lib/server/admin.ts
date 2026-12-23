import { eq } from 'drizzle-orm';
import type { SessionUser } from './auth.js';
import { first, type AppDb } from './db/client.js';
import { appSettings } from './db/schema.js';
import { unauthorized } from './http.js';

export const ADMIN_USER_SETTING = 'admin_user_id';

export function isConfiguredAdmin(user: SessionUser | null, configuredEmails?: string): boolean {
	const allowed = new Set(
		(configuredEmails ?? '')
			.split(',')
			.map((email) => email.trim().toLowerCase())
			.filter(Boolean)
	);
	return Boolean(user && allowed.has(user.email.toLowerCase()));
}

export async function isAdmin(db: AppDb, user: SessionUser | null, configuredEmails?: string) {
	if (!user) return false;
	if (isConfiguredAdmin(user, configuredEmails)) return true;
	const row = await first(
		db
			.select({ value: appSettings.value })
			.from(appSettings)
			.where(eq(appSettings.key, ADMIN_USER_SETTING))
	);
	return row?.value === user.id;
}

export async function requireAdmin(
	db: AppDb,
	user: SessionUser | null,
	configuredEmails?: string
): Promise<SessionUser> {
	if (!(await isAdmin(db, user, configuredEmails))) unauthorized();
	return user!;
}
