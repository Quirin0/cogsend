import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { createSession } from '#lib/server/auth.js';
import { verifyPassword } from '#lib/server/crypto.js';
import { users } from '#lib/server/db/schema.js';
import { first } from '#lib/server/db/client.js';
import { clearPasswordGate, reservePasswordAttempt } from '#lib/server/auth-gate.js';
import { rateLimitKey } from '#lib/server/rate-limit.js';
import { setMfaCookie, setSessionCookie } from '#lib/server/cookies.js';
import { fail, handleError, ok } from '#lib/server/http.js';
import { startEnrollChallenge, startLoginChallenge } from '#lib/server/totp.js';

export const POST: RequestHandler = async ({ request, locals, cookies, url }) => {
	try {
		const body = await request.json().catch(() => null);
		if (!body || typeof body !== 'object') return fail('Invalid JSON body', 400);
		const email = String(body.email || '').trim();
		const password = String(body.password || '');
		const remember = body.remember !== false;
		if (!email || !password) return fail('Email and password required');
		const candidate = await first(
			locals.db.select().from(users).where(eq(users.email, email.trim().toLowerCase()))
		);
		const gateUser = candidate ?? (await first(locals.db.select().from(users).limit(1)));
		if (!gateUser) return fail('This instance has no account yet', 409);
		const ip = rateLimitKey(request.headers);
		const attempt = candidate
			? await reservePasswordAttempt(locals.db, locals.env, candidate.id, ip)
			: { locked: false };
		const passwordOk = await verifyPassword(password, gateUser.passwordHash);
		if (!candidate || !passwordOk) {
			if (attempt.locked) return fail('Too many attempts — try again in 15 minutes', 401);
			return fail('Invalid credentials', 401);
		}
		const user = candidate;
		await clearPasswordGate(locals.db, locals.env, user.id, ip);
		if (locals.env.skipTotp) {
			// Local dev: password is the whole login. Mint a verified session.
			const { raw, maxAge } = await createSession(
				locals.db,
				locals.env,
				user.id,
				remember,
				true,
				user.passwordHash
			);
			setSessionCookie(cookies, locals.env, url.host, raw, maxAge);
			return ok({ user: { id: user.id, email: user.email } });
		}
		if (user.totpEnabled) {
			const token = await startLoginChallenge(locals.db, locals.env, user.id, remember);
			setMfaCookie(cookies, locals.env, url.host, token);
			return ok({ needTotp: true });
		}
		const token = await startEnrollChallenge(locals.db, locals.env, user.id, remember);
		setMfaCookie(cookies, locals.env, url.host, token);
		return ok({ needEnroll: true });
	} catch (err) {
		return handleError(err);
	}
};
