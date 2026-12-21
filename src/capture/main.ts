import { readLogin } from './read';

/**
 * The content script, registered only while "offer to save logins" is on. It reads a form when the person sends it and
 * hands that to the service worker. It gets nothing back and changes nothing on the page.
 */
const marked = window as unknown as { ownpassCapture?: boolean };

function report(target: EventTarget | undefined): void {
    if (!(target instanceof Element)) return;
    const captured = readLogin(target);
    if (!captured) return;
    try {
        void chrome.runtime.sendMessage({ type: 'captured', ...captured }).catch(() => undefined);
    } catch {
        // The extension was reloaded and this copy of the script is left over.
    }
}

if (!marked.ownpassCapture) {
    marked.ownpassCapture = true;
    // Many pages sign in from a script, so a form is also read on Enter and on a click on a button.
    const listen = (type: string, pick: (event: Event) => EventTarget | undefined) =>
        window.addEventListener(type, (event) => { if (event.isTrusted) report(pick(event)); }, true);
    const origin = (event: Event) => event.composedPath()[0];

    // The box that asks about a login is gone when another page loads, so this one asks for it again.
    const loaded = () => {
        try {
            void chrome.runtime.sendMessage({ type: 'loaded' }).catch(() => undefined);
        } catch {
            // Left over from before the extension was reloaded.
        }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loaded, { once: true });

    listen('submit', origin);
    listen('keydown', (event) => ((event as KeyboardEvent).key === 'Enter' && origin(event) instanceof HTMLInputElement ? origin(event) : undefined));
    listen('click', (event) => event.composedPath().find((t) => t instanceof Element && t.matches('button, input[type=submit], input[type=button], [role=button]')));
}
