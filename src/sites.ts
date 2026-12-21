import { safeUrl } from '@ownpass/web-core/vault/itemTypes';

/** The origin an item belongs to. A bare host such as "example.com" means HTTPS. Null when it is no web address. */
export function itemOrigin(value: string): string | null {
    const text = value.trim();
    if (text === '' || /\s/.test(text)) return null;
    const url = safeUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);

    return url ? new URL(url).origin : null;
}

/** Scheme, host and port all have to be equal: a subdomain or a plain HTTP copy of a site is another site. */
export function sameSite(itemUrl: string, pageUrl: string): boolean {
    const origin = itemOrigin(itemUrl);

    return origin !== null && origin === itemOrigin(pageUrl) && /^https?:\/\//i.test(pageUrl);
}
