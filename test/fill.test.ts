// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillForm } from '../src/background/fill';

const origin = 'https://example.com';
const value = (selector: string) => document.querySelector<HTMLInputElement>(selector)?.value;

beforeEach(() => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(`${origin}/login`);
    // The test DOM does no layout, so every field gets a size unless it says it is hidden.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const size = this.dataset.tiny === undefined ? 100 : 0;

        return { width: size, height: size } as DOMRect;
    });
});

afterEach(() => vi.restoreAllMocks());

describe('fillForm', () => {
    it('fills the username and password of a login form', () => {
        document.body.innerHTML = '<form><input id="q" type="search"><input id="user" type="email"><input id="pass" type="password"></form>';

        const result = fillForm(origin, 'ann@example.com', 'secret');

        expect(result).toBe('filled');
        expect(value('#user')).toBe('ann@example.com');
        expect(value('#pass')).toBe('secret');
        expect(value('#q')).toBe('');
    });

    it('does nothing when the page has another origin than expected', () => {
        document.body.innerHTML = '<input id="pass" type="password">';

        const result = fillForm('https://other.example', 'ann', 'secret');

        expect(result).toBe('wrong-origin');
        expect(value('#pass')).toBe('');
    });

    it('skips hidden fields', () => {
        document.body.innerHTML = '<input id="trap" type="password" data-tiny><input id="pass" type="password">';

        fillForm(origin, 'ann', 'secret');

        expect(value('#trap')).toBe('');
        expect(value('#pass')).toBe('secret');
    });

    it('leaves a form for a new password alone', () => {
        document.body.innerHTML = '<input id="a" type="password"><input id="b" type="password">';

        const result = fillForm(origin, 'ann', 'secret');

        expect(result).toBe('no-form');
        expect(value('#a')).toBe('');
    });

    it('fills only the name on a sign in that asks for it first', () => {
        document.body.innerHTML = '<input id="user" type="text" autocomplete="username">';

        const result = fillForm(origin, 'ann', 'secret');

        expect(result).toBe('username-only');
        expect(value('#user')).toBe('ann');
    });

    it('tells the page that the fields changed', () => {
        document.body.innerHTML = '<input id="pass" type="password">';
        const heard = vi.fn();
        document.addEventListener('input', heard);

        fillForm(origin, '', 'secret');

        expect(heard).toHaveBeenCalledOnce();
    });
});

describe('fillForm from the menu of a field', () => {
    it('fills the form of the focused field', () => {
        document.body.innerHTML = '<form><input id="a" type="password"></form><form><input id="b" type="password"></form>';
        document.querySelector<HTMLInputElement>('#b')!.focus();

        fillForm(origin, 'ann', 'secret', true);

        expect(value('#b')).toBe('secret');
        expect(value('#a')).toBe('');
    });
});
