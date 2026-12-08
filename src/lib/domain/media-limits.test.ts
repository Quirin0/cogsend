import { describe, expect, it } from 'vitest';
import { instagramMediaProblems } from './media-limits.js';

describe('Instagram attached media', () => {
	it('continues to reject more than ten photos', () => {
		const media = Array.from({ length: 11 }, () => ({
			mime: 'image/jpeg',
			width: 1080,
			height: 1080
		}));
		expect(instagramMediaProblems(media)).toContain('Instagram takes up to 10 photos (11 attached)');
	});
});
