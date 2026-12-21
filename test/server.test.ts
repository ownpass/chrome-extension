import { describe, expect, it } from 'vitest';
import { permissionPattern, serverOrigin } from '../src/server';

describe('serverOrigin', () => {
    it('assumes HTTPS and keeps only the origin', () => {
        const typed = ' pass.example.com:8443/#/login ';

        const origin = serverOrigin(typed);

        expect(origin).toBe('https://pass.example.com:8443');
    });

    it('refuses plain HTTP to another computer', () => {
        const attempt = () => serverOrigin('http://pass.example.com');

        expect(attempt).toThrow('https://');
    });

    it('allows plain HTTP to this computer', () => {
        const typed = 'http://localhost:5173';

        const origin = serverOrigin(typed);

        expect(origin).toBe('http://localhost:5173');
    });

    it('refuses other schemes', () => {
        const attempt = () => serverOrigin('file:///etc/passwd');

        expect(attempt).toThrow();
    });
});

describe('permissionPattern', () => {
    it('leaves out the port, which match patterns do not have', () => {
        const origin = 'https://pass.example.com:8443';

        const pattern = permissionPattern(origin);

        expect(pattern).toBe('https://pass.example.com/*');
    });
});
