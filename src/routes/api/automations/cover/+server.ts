import type { RequestHandler } from './$types';
import { randomHex } from '#lib/domain/bytes.js';
import { validateImageUpload } from '#lib/domain/media-limits.js';
import { handleError, fail, ok } from '#lib/server/http.js';
import { requireScope, requireUser } from '#lib/server/require.js';

export const POST: RequestHandler = async ({ locals, request }) => {
	try {
		const user = requireUser(locals.user);
		requireScope(locals, 'write');
		const bytes = new Uint8Array(await request.arrayBuffer());
		const checked = validateImageUpload({
			mime: 'image/jpeg',
			size: bytes.length,
			maxBytes: 8_000_000,
			bytes
		});
		if (!checked.ok || checked.mime !== 'image/jpeg')
			return fail(checked.ok ? 'Cover must be a JPEG' : checked.message, 400);
		const key = `automation-covers/${user.id}/${Date.now()}-${randomHex(8)}.jpg`;
		await locals.media.put(key, bytes, 'image/jpeg');
		return ok({ key });
	} catch (err) {
		return handleError(err);
	}
};
