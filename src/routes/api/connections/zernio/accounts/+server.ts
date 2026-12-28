import type { RequestHandler } from './$types';
import { handleError, ok } from '#lib/server/http.js';
import { requireSession } from '#lib/server/require.js';
import { listAccounts, listProfiles, probePublishAccess } from '#lib/server/zernio.js';
import {
	storedZernioKeys,
	toImportable,
	zernioConnectionRows,
	zernioKeyProblem
} from '#lib/server/zernio-import.js';
import { parseJson } from '#lib/server/db/client.js';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const user = requireSession(locals.user, locals.authMethod);
		const body = (await request.json().catch(() => ({}))) as { apiKey?: unknown; integrationId?: unknown };
		const stored = await storedZernioKeys({ db: locals.db, env: locals.env, userId: user.id });
		const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
			? body.apiKey.trim()
			: stored.find((key) => `z_${key.slice(-6)}` === body.integrationId) ?? (stored.length === 1 ? stored[0] : '');
		if (!apiKey) return handleError(Object.assign(new Error('Choose a Zernio integration or enter an API key'), { status: 400 }));
		// Listing is read-only, so a read-only key sails through it and would
		// only fail at publish time; the probe says so here, before an import.
		const [profiles, accounts, rows, _probe] = await Promise.all([
			listProfiles({ apiKey }),
			listAccounts({ apiKey }),
			zernioConnectionRows({ db: locals.db, userId: user.id }),
			probePublishAccess({ apiKey })
		]);
		const importedIds = new Set(
			rows.map(
				(row) => parseJson<{ zernioAccountId?: string }>(row.metaJson, {}).zernioAccountId ?? ''
			)
		);
		return ok({
			profiles: profiles.map((p) => ({ id: p._id, name: p.name })),
			accounts: accounts
				.map((account) => toImportable(account, importedIds))
				.filter((account) => account !== null),
			hasStoredKey: stored.length > 0,
			integrations: stored.map((key) => ({ id: `z_${key.slice(-6)}`, label: `Zernio ••••${key.slice(-6)}` }))
		});
	} catch (err) {
		return zernioKeyProblem(err) ?? handleError(err);
	}
};
