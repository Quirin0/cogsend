import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { users } from '#lib/server/db/schema.js';
import { createTestDb, TEST_ENV } from '#lib/server/db/test.js';
import { POST } from '../src/routes/api/auth/register/+server.js';

const dbs: Array<() => void> = [];
afterEach(() => { for (const close of dbs.splice(0)) close(); });

function jar() {
	const values = new Map<string, string>();
	return { get: (name: string) => values.get(name), set: (name: string, value: string) => values.set(name, value), delete: (name: string) => values.delete(name) };
}

describe('public registration route', () => {
	it('creates an isolated user and requires MFA enrollment', async () => {
		const { db, close } = await createTestDb();
		dbs.push(close);
		const cookies = jar();
		const response = await POST({
			request: new Request('http://localhost/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'new@example.com', password: 'a-secure-password' }) }),
			locals: { db, env: TEST_ENV, bindings: {} },
			cookies,
			url: new URL('http://localhost/api/auth/register')
		} as never);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ needEnroll: true });
		const row = await db.select().from(users).where(eq(users.email, 'new@example.com')).get();
		expect(row).toMatchObject({ email: 'new@example.com', totpEnabled: false });
		expect(cookies.get('cog_mfa')).toBeTruthy();
	});
});
