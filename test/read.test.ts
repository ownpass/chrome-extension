// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readLogin } from '../src/capture/read';

const read = (html: string) => {
    document.body.innerHTML = html;

    return readLogin(document.querySelector('button')!);
};

describe('readLogin', () => {
    it('reads the name and password of a login form', () => {
        const html = '<form><input type="email" value="ann@example.com"><input type="password" value="secret"><button></button></form>';

        const result = read(html);

        expect(result).toEqual({ username: 'ann@example.com', password: 'secret' });
    });

    it('takes the new password of a change form', () => {
        const html = '<form><input type="password" value="old"><input type="password" value="new"><input type="password" value="new"><button></button></form>';

        const result = read(html);

        expect(result?.password).toBe('new');
    });

    it('reads a first step that only asks for the name', () => {
        const html = '<form><input name="username" value="ann"><button></button></form>';

        const result = read(html);

        expect(result).toEqual({ username: 'ann', password: '' });
    });

    it('ignores a search box', () => {
        const html = '<form><input type="search" value="shoes"><button></button></form>';

        const result = read(html);

        expect(result).toBeNull();
    });

    it('reads a sign in without a form element', () => {
        const html = '<input name="login" value="ann"><input type="password" value="secret"><button></button>';

        const result = read(html);

        expect(result).toEqual({ username: 'ann', password: 'secret' });
    });
});
