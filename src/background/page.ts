/** Both run inside the page, injected by chrome.scripting, so they use nothing from outside their own bodies. */

/** A short message in the corner, so an action from the menu does not pass in silence. */
export function showNote(text: string): void {
    const host = document.createElement('div');
    host.style.cssText = 'all: initial; position: fixed; bottom: 24px; right: 24px; z-index: 2147483647;';
    const note = document.createElement('div');
    note.textContent = text;
    note.setAttribute('role', 'status');
    note.style.cssText = 'background: #00263e; border-radius: 12px; box-shadow: 0 6px 20px rgb(0 38 62 / 30%); color: #fff; font: 500 14px system-ui, sans-serif; max-width: 320px; padding: 12px 16px;';
    host.attachShadow({ mode: 'closed' }).append(note);
    document.documentElement.append(host);
    window.setTimeout(() => host.remove(), 4000);
}

/** Puts a new password in the field that was right-clicked, and in the fields after it that repeat it. */
export function fillNewPassword(password: string): boolean {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLInputElement) || focused.type !== 'password' || focused.disabled || focused.readOnly) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    const repeats = [...(focused.form ?? document).querySelectorAll('input')].filter((i) => i.type === 'password' && i.value === ''
        && !i.autocomplete.includes('current-password') && (focused.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    for (const input of [focused, ...repeats]) {
        if (setter) setter.call(input, password);
        else input.value = password;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    return true;
}
