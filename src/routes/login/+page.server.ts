import { redirect } from '@sveltejs/kit';
import { isFullyVerified, needsSetup, needsTotpEnroll } from '#lib/server/auth.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const notConfigured = await needsSetup(locals.db);
	if (!notConfigured && isFullyVerified(locals.user)) redirect(303, '/');
	if (!notConfigured && needsTotpEnroll(locals.user)) redirect(303, '/login/setup-2fa');
	return {
		notConfigured,
		registration: !notConfigured && url.searchParams.get('mode') !== 'login',
		login: !notConfigured && url.searchParams.get('mode') === 'login'
	};
};
