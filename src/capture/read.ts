/** What a sign in on this page carried. The password is empty for a first step that only asks for the name. */
export interface Captured {
    username: string;
    password: string;
}

const hint = (input: HTMLInputElement): string => (input.getAttribute('autocomplete') ?? '').toLowerCase();

/** Reads the filled-in fields of the form around an element, or of its whole document when there is no form. */
export function readLogin(from: Element): Captured | null {
    const scope: ParentNode = from.closest('form') ?? (from.getRootNode() as Document | ShadowRoot);
    const inputs = [...scope.querySelectorAll('input')];
    const passwords = inputs.filter((i) => i.type === 'password' && i.value !== '');
    const texts = inputs.filter((i) => ['text', 'email', 'tel'].includes(i.type) && i.value.trim() !== '');
    const looksLikeName = (i: HTMLInputElement) => hint(i).includes('username') || i.type === 'email' || /user|login|email/i.test(`${i.name} ${i.id}`);

    if (passwords.length === 0) {
        const name = texts.find(looksLikeName);

        return name ? { username: name.value.trim(), password: '' } : null;
    }
    // A registration or change form: the new password is the one to keep. Without a hint, the one typed twice is new.
    const password = passwords.find((i) => hint(i).includes('new-password'))
        ?? passwords.find((i, at) => passwords.some((other, to) => to > at && other.value === i.value))
        ?? passwords[0]!;
    const before = texts.filter((i) => (passwords[0]!.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
    const name = before.find((i) => hint(i).includes('username')) ?? before.findLast(looksLikeName) ?? before.at(-1);

    return { username: name?.value.trim() ?? '', password: password.value };
}
