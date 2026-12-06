import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { normalizeEmail, emailProblem, passwordProblem } from '#lib/domain/credentials.js';
import { createSession } from '#lib/server/auth.js';
import { setMfaCookie, setSessionCookie } from '#lib/server/cookies.js';
import { hashPassword } from '#lib/server/crypto.js';
import { newId } from '#lib/server/db/client.js';
import { users } from '#lib/server/db/schema.js';
import { rateLimitProblem, rateLimitKey } from '#lib/server/rate-limit.js';
import { fail, handleError, ok } from '#lib/server/http.js';
import { startEnrollChallenge } from '#lib/server/totp.js';

export const POST: RequestHandler = async ({ request, locals, cookies, url }) => {
	try {
		const address = rateLimitKey(request.headers);
		const problemRate = await rateLimitProblem(
			(locals.bindings as unknown as Record<string, { limit(input: { key: string }): Promise<{ success: boolean }> }>).AUTH_RATE_LIMITER,
			address && `register:${address}`
		);
		if (problemRate) return fail(problemRate, 429);
		const body = await request.json().catch(() => null);
		if (!body || typeof body !== 'object') return fail('Invalid JSON body', 400);
		const email = normalizeEmail(String(body.email ?? ''));
		const password = String(body.password ?? '');
		const problem = emailProblem(email) ?? passwordProblem(password);
		if (problem) return fail(problem, 400);
		const existing = await locals.db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
		if (existing.length) return fail('An account with this email already exists', 409);
		const id = newId();
		const now = new Date();
		const passwordHash = await hashPassword(password);
		await locals.db.insert(users).values({
			id,
			email,
			passwordHash,
			displayName: null,
			timezone: 'UTC',
			createdAt: now,
			updatedAt: now,
			totpEnabled: false,
			totpSecretEnc: null,
			totpEnrolledAt: null,
			totpLastStep: null,
			settingsJson: null
		});
		if (locals.env.skipTotp) {
			const session = await createSession(locals.db, locals.env, id, true, true, passwordHash);
			setSessionCookie(cookies, locals.env, url.host, session.raw, session.maxAge);
			return ok({ user: { id, email } });
		}
		const token = await startEnrollChallenge(locals.db, locals.env, id, true);
		setMfaCookie(cookies, locals.env, url.host, token);
		return ok({ needEnroll: true });
	} catch (err) {
		return handleError(err);
	}
};
