import { describe, expect, it } from 'vitest';
import { sameSite } from '../src/sites';

describe('sameSite', () => {
    it.each([
        ['https://example.com/login', 'https://example.com/account?x=1'],
        ['example.com', 'https://example.com/'],
        ['http://router.local', 'http://router.local/admin'],
    ])('matches %s on %s', (item, page) => {
        const matches = sameSite(item, page);

        expect(matches).toBe(true);
    });

    it.each([
        ['https://example.com', 'http://example.com/'],
        ['https://example.com', 'https://www.example.com/'],
        ['https://example.com', 'https://example.com.evil.test/'],
        ['https://example.com', 'https://example.com:8443/'],
        ['https://example.com@evil.test', 'https://example.com/'],
        ['', 'https://example.com/'],
        ['example.com', 'chrome://extensions'],
    ])('does not match %s on %s', (item, page) => {
        const matches = sameSite(item, page);

        expect(matches).toBe(false);
    });
});
