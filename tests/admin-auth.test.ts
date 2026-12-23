import { describe, expect, it } from 'vitest';
import { isConfiguredAdmin } from '#lib/server/admin.js';

describe('admin authorization', () => {
	it('accepts a configured email case-insensitively', () => {
		const user = { id: 'u1', email: 'Owner@Example.com' } as Parameters<
			typeof isConfiguredAdmin
		>[0];
		expect(isConfiguredAdmin(user, 'other@example.com, owner@example.com')).toBe(true);
	});

	it('rejects users not explicitly configured as administrators', () => {
		const user = { id: 'u1', email: 'user@example.com' } as Parameters<typeof isConfiguredAdmin>[0];
		expect(isConfiguredAdmin(user, 'admin@example.com')).toBe(false);
		expect(isConfiguredAdmin(user, undefined)).toBe(false);
	});
});
