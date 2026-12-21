/**
 * The address a person types, reduced to the origin the API is served from (the web app has it under /v1). Only HTTPS
 * is accepted, with plain HTTP allowed for this computer itself, where nothing crosses a network.
 */
export function serverOrigin(text: string): string {
    const typed = text.trim();
    let url: URL;
    try {
        url = new URL(typed.includes('://') ? typed : `https://${typed}`);
    } catch {
        throw new Error('That is not a web address.');
    }
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('The server address has to start with https://.');
    if (url.username || url.password) throw new Error('Leave the name and password out of the address.');

    return url.origin;
}

/** The host permission that lets the extension call a server. Match patterns have no port. */
export function permissionPattern(origin: string): string {
    const url = new URL(origin);

    return `${url.protocol}//${url.hostname}/*`;
}
