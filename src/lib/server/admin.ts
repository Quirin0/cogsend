import type { SessionUser } from './auth.js';
import { unauthorized } from './http.js';

export function requireAdmin(user: SessionUser | null, configuredEmails?: string): SessionUser {
	const allowed = new Set(
		(configuredEmails ?? '')
			.split(',')
			.map((email) => email.trim().toLowerCase())
			.filter(Boolean)
	);
	if (!user || !allowed.has(user.email.toLowerCase())) unauthorized();
	return user;
}
