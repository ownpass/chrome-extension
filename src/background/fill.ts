export type FillResult = 'filled' | 'username-only' | 'no-form' | 'wrong-origin';

/**
 * Runs inside the page, injected by chrome.scripting, so it must not use anything from outside its own body. It gets
 * one username and one password and nothing else. It never submits the form.
 */
export function fillForm(origin: string, username: string, password: string, near = false): FillResult {
    // The tab may have moved on between the check in the background and this moment.
    if (window.location.origin !== origin) return 'wrong-origin';

    const usable = (input: HTMLInputElement): boolean => {
        if (input.disabled || input.readOnly) return false;
        const box = input.getBoundingClientRect();
        const style = window.getComputedStyle(input);

        return box.width > 2 && box.height > 2 && style.visibility !== 'hidden' && style.opacity !== '0';
    };
    const set = (input: HTMLInputElement, value: string): void => {
        // Through the native setter, so frameworks that watch the property notice.
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        input.focus();
        if (setter) setter.call(input, value);
        else input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const hint = (input: HTMLInputElement): string => (input.getAttribute('autocomplete') ?? '').toLowerCase();

    const all = [...document.querySelectorAll('input')].filter(usable);
    // The field the person right-clicked has the focus. Its form wins over the rest of the page.
    const focused = near ? all.find((i) => i === document.activeElement) : undefined;
    const inputs = focused?.form ? all.filter((i) => i.form === focused.form) : all;
    const texts = inputs.filter((i) => ['text', 'email', 'tel'].includes(i.type));
    const passwords = inputs.filter((i) => i.type === 'password' && !hint(i).includes('new-password'));
    // More than one password field without a hint is a registration or change form. Guessing there could overwrite.
    const target = passwords.find((i) => hint(i).includes('current-password')) ?? (passwords.length === 1 ? passwords[0] : undefined);

    if (target) {
        const before = texts.filter((i) => (target.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING) !== 0 && i.form === target.form);
        const name = before.find((i) => hint(i).includes('username')) ?? before.at(-1);
        if (name && username !== '') set(name, username);
        set(target, password);

        return 'filled';
    }
    // The first page of a sign in that asks for the name first. A search box must not match.
    const name = passwords.length === 0
        ? texts.find((i) => hint(i).includes('username')) ?? texts.find((i) => i.type === 'email' || /user|login|email/i.test(`${i.name} ${i.id}`))
        : undefined;
    if (name && username !== '') {
        set(name, username);

        return 'username-only';
    }

    // Nothing was recognised, but the person pointed at a field for the name.
    if (focused && username !== '' && passwords.length === 0 && ['text', 'email', 'tel'].includes(focused.type)) {
        set(focused, username);

        return 'username-only';
    }

    return 'no-form';
}
