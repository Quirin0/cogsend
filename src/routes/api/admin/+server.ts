import { count, desc, eq, sql } from 'drizzle-orm';
import { normalizeEmail, emailProblem, passwordProblem } from '#lib/domain/credentials.js';
import { deleteMediaObjects } from '#lib/server/media.js';
import type { RequestHandler } from './$types';
import { ADMIN_USER_SETTING, isAdmin } from '#lib/server/admin.js';
import {
	appSettings,
	connections,
	draftMedia,
	drafts,
	instagramAutomations,
	sessions,
	users
} from '#lib/server/db/schema.js';
import { fail, handleError, ok } from '#lib/server/http.js';
import { requireUser } from '#lib/server/require.js';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const user = requireUser(locals.user);
		if (!(await isAdmin(locals.db, user, locals.env.ADMIN_EMAILS))) {
			const row = await locals.db.select({ id: users.id }).from(users).limit(2);
			return ok({
				needsSetup: !locals.env.ADMIN_EMAILS?.trim() && row.length > 0,
				noAccounts: !locals.env.ADMIN_EMAILS?.trim() && row.length === 0
			});
		}
		const admin = user;
		const rows = await locals.db
			.select({
				id: users.id,
				email: users.email,
				displayName: users.displayName,
				createdAt: users.createdAt,
				bannedAt: users.bannedAt,
				banReason: users.banReason
			})
			.from(users)
			.orderBy(desc(users.createdAt));
		const userRows = await Promise.all(
			rows.map(async (user) => {
				const [accountConnections, totals] = await Promise.all([
					locals.db
						.select({
							platform: connections.platform,
							displayName: connections.displayName,
							handle: connections.handle,
							status: connections.status
						})
						.from(connections)
						.where(eq(connections.userId, user.id)),
					locals.db
						.select({
							mediaCount: sql<number>`(select count(*) from draft_media m join drafts d on d.id = m.draft_id where d.user_id = ${user.id})`,
							mediaBytes: sql<number>`(select coalesce(sum(m.size), 0) from draft_media m join drafts d on d.id = m.draft_id where d.user_id = ${user.id})`,
							postCount: sql<number>`(select count(*) from publish_targets pt join drafts d on d.id = pt.draft_id where d.user_id = ${user.id} and pt.status = 'published')`,
							draftCount: sql<number>`(select count(*) from drafts d where d.user_id = ${user.id})`,
							automationCount: sql<number>`(select count(*) from instagram_automations a where a.user_id = ${user.id})`,
							activeAutomationCount: sql<number>`(select count(*) from instagram_automations a where a.user_id = ${user.id} and a.active = 1)`
						})
						.from(users)
						.where(eq(users.id, user.id))
				]);
				return { ...user, connections: accountConnections, ...totals[0] };
			})
		);
		const totals = await locals.db.select({ users: count() }).from(users);
		return ok({
			admin: admin.email,
			totals: {
				users: totals[0]?.users ?? 0,
				activeUsers: userRows.filter((u) => !u.bannedAt).length
			},
			users: userRows
		});
	} catch (err) {
		return handleError(err);
	}
};

export const POST: RequestHandler = async ({ locals, request }) => {
	try {
		const currentUser = requireUser(locals.user);
		const body = (await request.json().catch(() => null)) as {
			userId?: string;
			action?: string;
			reason?: string;
			email?: string;
			displayName?: string | null;
		} | null;
		if (body?.action === 'claim-admin') {
			if (locals.env.ADMIN_EMAILS?.trim())
				return fail('A administração já é controlada pela configuração da instalação', 403);
			const existingAdmin = await locals.db
				.select({ value: appSettings.value })
				.from(appSettings)
				.where(eq(appSettings.key, ADMIN_USER_SETTING))
				.limit(1);
			if (existingAdmin.length) return fail('A administração inicial já foi configurada', 409);
			const totalUsers = await locals.db.select({ id: users.id }).from(users).limit(2);
			if (totalUsers.length !== 1 || totalUsers[0].id !== currentUser.id)
				return fail('A configuração inicial só pode ser feita pela única conta existente', 403);
			await locals.db
				.insert(appSettings)
				.values({ key: ADMIN_USER_SETTING, value: currentUser.id, updatedAt: new Date() })
				.onConflictDoNothing();
			const claimed = await locals.db
				.select({ value: appSettings.value })
				.from(appSettings)
				.where(eq(appSettings.key, ADMIN_USER_SETTING))
				.limit(1);
			if (claimed[0]?.value !== currentUser.id)
				return fail('A administração inicial já foi configurada', 409);
			return ok({ ok: true });
		}
		if (!(await isAdmin(locals.db, currentUser, locals.env.ADMIN_EMAILS)))
			return fail('Acesso negado', 403);
		if (body?.action === 'create') {
			const email = normalizeEmail(body.email ?? '');
			const problem = emailProblem(email);
			if (problem) return fail(problem, 400);
			const password = crypto.randomUUID() + crypto.randomUUID();
			const passwordIssue = passwordProblem(password);
			if (passwordIssue) return fail(passwordIssue, 400);
			const { hashPassword } = await import('#lib/server/crypto.js');
			const { newId } = await import('#lib/server/db/client.js');
			const existing = await locals.db
				.select({ id: users.id })
				.from(users)
				.where(eq(users.email, email))
				.limit(1);
			if (existing.length) return fail('An account with this email already exists', 409);
			const now = new Date();
			const id = newId();
			await locals.db.insert(users).values({
				id,
				email,
				passwordHash: await hashPassword(password),
				displayName: body.displayName?.trim().slice(0, 80) || null,
				timezone: 'UTC',
				createdAt: now,
				updatedAt: now,
				totpEnabled: false,
				totpSecretEnc: null,
				totpEnrolledAt: null,
				totpLastStep: null,
				settingsJson: null
			});
			return ok({ id, temporaryPassword: password });
		}
		if (body?.action === 'delete' && body.userId) {
			if (body.userId === locals.user?.id) return fail('You cannot delete your own account', 400);
			const ownedMedia = await locals.db
				.select({ storageKey: draftMedia.storageKey })
				.from(draftMedia)
				.innerJoin(drafts, eq(drafts.id, draftMedia.draftId))
				.where(eq(drafts.userId, body.userId));
			await locals.db.delete(users).where(eq(users.id, body.userId));
			await deleteMediaObjects(
				locals.media,
				ownedMedia.map((row) => row.storageKey)
			);
			return ok({ ok: true });
		}
		if (!body?.userId || !['ban', 'unban'].includes(body.action ?? ''))
			return fail('Invalid admin action', 400);
		if (body.userId === locals.user?.id) return fail('You cannot suspend your own account', 400);
		const now = new Date();
		const update =
			body.action === 'ban'
				? await locals.db
						.update(users)
						.set({
							bannedAt: now,
							banReason: (body.reason ?? '').slice(0, 240) || null,
							updatedAt: now
						})
						.where(eq(users.id, body.userId))
						.returning({ id: users.id })
				: await locals.db
						.update(users)
						.set({ bannedAt: null, banReason: null, updatedAt: now })
						.where(eq(users.id, body.userId))
						.returning({ id: users.id });
		if (!update.length) return fail('User not found', 404);
		if (body.action === 'ban') {
			await locals.db.delete(sessions).where(eq(sessions.userId, body.userId));
		}
		return ok({ ok: true });
	} catch (err) {
		return handleError(err);
	}
};
