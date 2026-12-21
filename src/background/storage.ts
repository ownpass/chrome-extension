/** The part of chrome.storage the service worker needs. */
export interface Area {
    get(keys: string | null): Promise<Record<string, unknown>>;
    set(values: Record<string, unknown>): Promise<void>;
    remove(keys: string | string[]): Promise<void>;
}

/**
 * The synchronous storage that the device, pin and seen stores of the web client expect, laid over chrome.storage. It
 * is read once and written through. Each server has its own names. Nothing secret about the vault goes in here: a
 * device token, the public keys that were trusted and the revisions that were seen.
 */
export async function mirrorStorage(area: Area, prefix: string): Promise<Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>> {
    const values = new Map<string, string>();
    for (const [key, value] of Object.entries(await area.get(null))) {
        if (key.startsWith(prefix) && typeof value === 'string') values.set(key.slice(prefix.length), value);
    }

    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => { values.set(key, value); void area.set({ [prefix + key]: value }); },
        removeItem: (key) => { values.delete(key); void area.remove(prefix + key); },
    };
}
