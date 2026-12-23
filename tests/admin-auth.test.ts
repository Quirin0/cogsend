import { describe, expect, it } from 'vitest';
import { requireAdmin } from '#lib/server/admin.js';

describe('requireAdmin', () => {
	it('accepts a configured email case-insensitively', () => {
		const user = { id: 'u1', email: 'Owner@Example.com' } as Parameters<typeof requireAdmin>[0];
		expect(requireAdmin(user, 'other@example.com, owner@example.com')).toBe(user);
	});

	it('rejects users not explicitly configured as administrators', () => {
		const user = { id: 'u1', email: 'user@example.com' } as Parameters<typeof requireAdmin>[0];
		expect(() => requireAdmin(user, 'admin@example.com')).toThrow();
		expect(() => requireAdmin(user, undefined)).toThrow();
	});
});
