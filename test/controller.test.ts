import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, aad, uuidv7, type NewAccount } from '@ownpass/web-core/crypto/keys';
import { padPayload } from '@ownpass/web-core/crypto/payload';
import { encrypt, initCrypto, randomBytes } from '@ownpass/web-core/crypto/primitives';
import { FakeServer } from '@ownpass/web-core/testing/fakeServer';
import { AUTO_LOCK_MS, CAPTURE_MS, Controller, type Platform } from '../src/background/controller';
import type { Area } from '../src/background/storage';

const EMAIL = 'ann@example.com';
const PASSWORD = 'correct horse battery';
const SERVER = 'https://pass.example.com';

class MemoryArea implements Area {
    values: Record<string, unknown> = {};
    get = async (key: string | null) => structuredClone(key === null ? this.values : key in this.values ? { [key]: this.values[key] } : {});
    set = async (values: Record<string, unknown>) => { Object.assign(this.values, structuredClone(values)); };
    remove = async (keys: string | string[]) => { for (const key of [keys].flat()) delete this.values[key]; };
}

let account: NewAccount;
let record: Record<string, unknown>;
let note: Record<string, unknown>;
let records: Record<string, unknown>[];
let server: FakeServer;
let local: MemoryArea;
let session: MemoryArea;
let clock: number;
let tabUrl: string;
let sent: { path: string; body: string }[];
let bearers: (string | null)[];
let fill: ReturnType<typeof vi.fn<Platform['fill']>>;
let lockAt: ReturnType<typeof vi.fn<Platform['lockAt']>>;
let captureHeld: ReturnType<typeof vi.fn<Platform['captureHeld']>>;
let showPrompt: ReturnType<typeof vi.fn<Platform['showPrompt']>>;
let hidePrompt: ReturnType<typeof vi.fn<Platform['hidePrompt']>>;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const platform = (): Platform => ({
    local, session, fill, lockAt, captureHeld, showPrompt, hidePrompt,
    openPopup: async () => {},
    now: () => clock,
    fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        bearers.push(new Headers(init?.headers).get('Authorization'));
        sent.push({ path: pathname, body: String(init?.body ?? '') });
        if (pathname === '/v1/server') return json({ name: 'Home', setupRequired: false, icons: true });
        if (pathname === '/v1/item-types') return json([]);
        if (pathname === '/v1/icons') return json({ icon: { type: 'image/png', data: 'aWNvbg==' } });
        if (pathname === '/v1/records' && init?.method === 'POST') {
            const made = { ...(JSON.parse(String(init.body)) as Record<string, unknown>), ownerId: account.body.accountId, revision: 1, access: 'owner', keyType: 'vault', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', deletedAt: null };
            records = [...records, made];

            return json(made);
        }
        if (init?.method === 'PUT' && pathname.startsWith('/v1/records/')) {
            const current = records.find((r) => pathname.endsWith(String(r.id)))!;
            const made = { ...current, ...(JSON.parse(String(init.body)) as Record<string, unknown>), revision: Number(current.revision) + 1 };
            records = records.map((r) => (r === current ? made : r));

            return json(made);
        }
        if (init?.method === 'DELETE' && pathname.startsWith('/v1/records/')) {
            records = records.filter((r) => pathname !== `/v1/records/${String(r.id)}`);

            return new Response(null, { status: 204 });
        }
        if (pathname === '/v1/records') return json({ records, cursor: 'c', hasMore: false });
        if (pathname === '/v1/account/keys') {
            const b = account.body as Record<string, unknown>;

            return json({ accountId: b.accountId, kdf: b.kdf, protectedVaultKey: b.protectedVaultKey, publicKey: b.publicKey, encryptedPrivateKey: b.encryptedPrivateKey });
        }
        if (pathname === '/v1/auth/logout') return new Response(null, { status: 204 });

        return server.fetch(url, init);
    },
    tabUrl: async () => tabUrl,
    clearClipboardLater: async () => {},
});

/** A controller that is connected and logged in on a known device. */
async function loggedIn(): Promise<Controller> {
    const controller = new Controller(platform());
    await controller.handle({ type: 'setServer', address: SERVER });
    await controller.handle({ type: 'begin', email: EMAIL, password: PASSWORD });
    await controller.handle({ type: 'registerDevice', name: 'Laptop' });
    await controller.handle({ type: 'activate', deviceId: 'device-1', code: server.activationCode });

    return controller;
}

beforeAll(async () => {
    await initCrypto();
    account = await createAccount(EMAIL, 'Ann', PASSWORD);
    record = await sealed({ v: 1, type: 'login', name: 'Example', fields: { username: 'ann', password: 'hunter2hunter2', url: 'https://site.example/login' } });
    note = await sealed({ v: 1, type: 'note', name: 'Alarm', fields: { text: 'The code is 4821' } });
});

/** A record of this account, encrypted the way the clients do it. */
async function sealed(payload: Parameters<typeof padPayload>[0]): Promise<Record<string, unknown>> {
    const owner = account.body.accountId as string;
    const id = uuidv7();
    const itemKey = randomBytes(32);

    return {
        id, ownerId: owner, revision: 1, access: 'owner', keyType: 'vault',
        key: await encrypt(account.vaultKey, itemKey, aad.itemKey(owner, id)),
        data: await encrypt(itemKey, padPayload(payload), aad.itemData(owner, id)),
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', deletedAt: null,
    };
}

beforeEach(async () => {
    records = [record];
    server = new FakeServer();
    await server.fetch(`${SERVER}/v1/auth/register`, { method: 'POST', body: JSON.stringify(account.body) });
    local = new MemoryArea();
    session = new MemoryArea();
    clock = 1_000_000;
    tabUrl = 'https://site.example/login';
    sent = [];
    bearers = [];
    fill = vi.fn<Platform['fill']>().mockResolvedValue('filled');
    lockAt = vi.fn<Platform['lockAt']>().mockResolvedValue();
    captureHeld = vi.fn<Platform['captureHeld']>().mockResolvedValue();
    showPrompt = vi.fn<Platform['showPrompt']>().mockResolvedValue();
    hidePrompt = vi.fn<Platform['hidePrompt']>().mockResolvedValue();
});

describe('Controller login', () => {
    it('logs in with the client id of the Chrome extension', async () => {
        await loggedIn();

        const login = JSON.parse(sent.find((r) => r.path === '/v1/auth/login')!.body) as { client: string };

        expect(login.client).toBe('chrome-extension');
    });

    it('finishes the activation after the service worker was stopped', async () => {
        const first = new Controller(platform());
        await first.handle({ type: 'setServer', address: SERVER });
        await first.handle({ type: 'begin', email: EMAIL, password: PASSWORD });
        await first.handle({ type: 'registerDevice', name: 'Laptop' });
        const second = new Controller(platform());

        const step = await second.handle({ type: 'activate', deviceId: 'device-1', code: server.activationCode });

        expect(step.kind).toBe('done');
    });

    it('drops a login that was left waiting for 15 minutes', async () => {
        const controller = new Controller(platform());
        await controller.handle({ type: 'setServer', address: SERVER });
        await controller.handle({ type: 'begin', email: EMAIL, password: PASSWORD });
        clock += AUTO_LOCK_MS;

        await controller.wake();

        expect(session.values.login).toBeUndefined();
    });

    it('asks for the second factor and then unlocks', async () => {
        server.enableMfa(EMAIL);
        const controller = new Controller(platform());
        await controller.handle({ type: 'setServer', address: SERVER });
        await controller.handle({ type: 'begin', email: EMAIL, password: PASSWORD });
        await controller.handle({ type: 'registerDevice', name: 'Laptop' });
        await controller.handle({ type: 'activate', deviceId: 'device-1', code: server.activationCode });

        await controller.handle({ type: 'verifyMfa', code: server.mfaCode });

        expect((await controller.handle({ type: 'state' })).status).toBe('unlocked');
    });

    it('hands no keys to the popup', async () => {
        const controller = new Controller(platform());
        await controller.handle({ type: 'setServer', address: SERVER });
        await controller.handle({ type: 'begin', email: EMAIL, password: PASSWORD });
        await controller.handle({ type: 'registerDevice', name: 'Laptop' });

        const step = await controller.handle({ type: 'activate', deviceId: 'device-1', code: server.activationCode });

        expect(step.kind === 'done' && step.unlocked.vaultKey.length + step.unlocked.secretKey.length).toBe(0);
    });

    it('writes no key and no password to disk', async () => {
        await loggedIn();

        const disk = JSON.stringify(local.values);

        expect(disk).not.toContain(PASSWORD);
        expect(disk).not.toContain((session.values.keys as { vaultKey: string }).vaultKey);
        expect(disk).not.toContain('refresh');
    });
});

describe('Controller locking', () => {
    it('stays unlocked across a restart of the service worker', async () => {
        await loggedIn();
        const restarted = new Controller(platform());

        const list = await restarted.handle({ type: 'items', tabId: 1 });

        expect(list.items.map((i) => i.name)).toEqual(['Example']);
    });

    it('sends the session token again after a restart', async () => {
        await loggedIn();
        const restarted = new Controller(platform());

        await restarted.handle({ type: 'items', tabId: 1 });

        expect(bearers.at(-1)).toBe(`Bearer ${server.accessToken}`);
    });

    it('locks after 15 minutes without activity', async () => {
        const controller = await loggedIn();
        clock += AUTO_LOCK_MS;

        await controller.wake();

        expect(session.values.keys).toBeUndefined();
    });

    it('locks before answering a request that comes too late', async () => {
        await loggedIn();
        const restarted = new Controller(platform());
        clock += AUTO_LOCK_MS;

        const attempt = restarted.handle({ type: 'secret', itemId: record.id as string, field: 'password' });

        await expect(attempt).rejects.toThrow('locked');
    });

    it('schedules the lock 15 minutes after the last use', async () => {
        const controller = await loggedIn();
        clock += 60_000;

        await controller.handle({ type: 'state' });

        expect(lockAt).toHaveBeenLastCalledWith(clock + AUTO_LOCK_MS);
    });

    it('opens again with the password', async () => {
        const controller = await loggedIn();
        await controller.handle({ type: 'lock' });

        const state = await controller.handle({ type: 'unlock', password: PASSWORD });

        expect(state.status).toBe('unlocked');
    });

    it('refuses a wrong password', async () => {
        const controller = await loggedIn();
        await controller.handle({ type: 'lock' });

        const attempt = controller.handle({ type: 'unlock', password: 'wrong' });

        await expect(attempt).rejects.toThrow('That password is not right.');
    });

    it('keeps nothing of the session after logging out', async () => {
        const controller = await loggedIn();

        await controller.handle({ type: 'logout' });

        expect(Object.keys(session.values)).toEqual([]);
    });
});

describe('Controller filling', () => {
    it('lists items without their passwords', async () => {
        const controller = await loggedIn();

        const list = await controller.handle({ type: 'items', tabId: 1 });

        expect(list.items[0]?.matches).toBe(true);
        expect(JSON.stringify(list)).not.toContain('hunter2');
    });

    it('fills on the origin of the item', async () => {
        const controller = await loggedIn();

        await controller.handle({ type: 'fill', itemId: record.id as string, tabId: 7 });

        expect(fill).toHaveBeenCalledWith(7, 'https://site.example', 'ann', 'hunter2hunter2', false);
    });

    it('refuses to fill on another origin', async () => {
        const controller = await loggedIn();
        tabUrl = 'https://site.example.evil.test/login';

        const result = await controller.handle({ type: 'fill', itemId: record.id as string, tabId: 7 });

        expect(result).toBe('wrong-origin');
        expect(fill).not.toHaveBeenCalled();
    });
});

describe('Controller secure notes', () => {
    it('lists a note, which has no username or password', async () => {
        records = [note];
        const controller = await loggedIn();

        const list = await controller.handle({ type: 'items', tabId: 1 });

        expect(list.items.map((i) => [i.name, i.type, i.primary])).toEqual([['Alarm', 'Secure note', 'Text']]);
    });

    it('hands over the text of a note when it is copied', async () => {
        records = [note];
        const controller = await loggedIn();

        const text = await controller.handle({ type: 'secret', itemId: note.id as string, field: 'primary' });

        expect(text).toBe('The code is 4821');
    });
});

describe('Controller adding items', () => {
    it('saves a new item that then shows up in the list', async () => {
        const controller = await loggedIn();

        await controller.handle({ type: 'create', itemType: 'note', name: ' Gate ', fields: { text: 'Code 77' } });

        expect((await controller.handle({ type: 'items', tabId: 1 })).items.map((i) => i.name)).toContain('Gate');
    });

    it('sends nothing readable to the server', async () => {
        const controller = await loggedIn();

        await controller.handle({ type: 'create', itemType: 'note', name: 'Gate', fields: { text: 'Code 77' } });

        expect(sent.at(-1)?.body).not.toContain('Code 77');
    });

    it('refuses an item without a name', async () => {
        const controller = await loggedIn();

        const attempt = controller.handle({ type: 'create', itemType: 'note', name: '  ', fields: {} });

        await expect(attempt).rejects.toThrow('name');
    });
});

describe('Controller viewing and editing items', () => {
    it('hands over all fields of an opened item', async () => {
        const controller = await loggedIn();

        const item = await controller.handle({ type: 'item', itemId: record.id as string });

        expect(item.fields.password).toBe('hunter2hunter2');
    });

    it('saves an edit of an item', async () => {
        const controller = await loggedIn();

        await controller.handle({ type: 'update', itemId: record.id as string, revision: 1, name: 'Renamed', fields: { username: 'bob' } });

        expect((await controller.handle({ type: 'item', itemId: record.id as string })).name).toBe('Renamed');
    });

    it('refuses to edit an item shared for viewing only', async () => {
        records = [{ ...record, access: 'view' }];
        const controller = await loggedIn();

        const attempt = controller.handle({ type: 'update', itemId: record.id as string, revision: 1, name: 'Renamed', fields: {} });

        await expect(attempt).rejects.toThrow('only view');
    });
});

describe('Controller saving from a page', () => {
    const PAGE = 'https://new.example/login';

    async function offering(): Promise<Controller> {
        local.values.offerSave = true;

        return loggedIn();
    }

    it('holds a login seen while locked and saves it after unlocking', async () => {
        // Arrange
        const controller = await offering();
        await controller.handle({ type: 'lock' });
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        await controller.handle({ type: 'unlock', password: PASSWORD });

        // Act
        await controller.handle({ type: 'savePending', name: 'New', username: 'bob', password: '', url: PAGE, asNew: false });

        // Assert
        expect(records).toHaveLength(2);
        expect(session.values.pending).toBeUndefined();
    });

    it('asks on the page where the person signed in', async () => {
        const controller = await offering();

        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        expect(showPrompt).toHaveBeenCalledWith(3);
    });

    it('asks again when that tab loads another page', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        showPrompt.mockClear();

        await controller.pageLoaded(3);

        expect(showPrompt).toHaveBeenCalledWith(3);
    });

    it('takes the question away once it is answered', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        await controller.handle({ type: 'dismissPending', never: false });

        expect(hidePrompt).toHaveBeenCalledWith(3);
    });

    it('saves what the person corrected', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        await controller.handle({ type: 'savePending', name: 'Shop', username: 'robert', password: 'corrected-password', url: 'https://shop.example', asNew: false });

        const saved = (await controller.handle({ type: 'items', tabId: null })).items.find((i) => i.name === 'Shop')!;
        const item = await controller.handle({ type: 'item', itemId: saved.id });
        expect(item.fields).toEqual({ username: 'robert', password: 'corrected-password', url: 'https://shop.example' });
    });

    it('keeps the typed password from the popup while locked', async () => {
        const controller = await offering();
        await controller.handle({ type: 'lock' });
        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        const password = await controller.handle({ type: 'pendingPassword' });

        expect(password).toBe('');
    });

    it('offers nothing for a login that is in the vault', async () => {
        const controller = await offering();

        await controller.capture('https://site.example/session', 'ann', 'hunter2hunter2', 3);

        expect(await controller.handle({ type: 'pending' })).toBeNull();
    });

    it('offers to update a changed password', async () => {
        const controller = await offering();

        await controller.capture('https://site.example/session', 'ann', 'another-password', 3);

        expect((await controller.handle({ type: 'pending' }))?.update).toEqual({ name: 'Example' });
    });

    it('uses the name from the step before the password', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', '', 3);

        await controller.capture(PAGE, '', 'pa55word', 3);

        expect((await controller.handle({ type: 'pending' }))?.username).toBe('bob');
    });

    it('ignores pages while the setting is off', async () => {
        local.values.offerSave = false;
        const controller = await loggedIn();

        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        expect(session.values.pending).toBeUndefined();
    });

    it('never holds what is typed on the OwnPass server', async () => {
        const controller = await offering();

        await controller.capture(`${SERVER}/unlock`, EMAIL, PASSWORD, 3);

        expect(session.values.pending).toBeUndefined();
    });

    it('does not ask again for a site the person excluded', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        await controller.handle({ type: 'dismissPending', never: true });

        await controller.capture(PAGE, 'bob', 'pa55word', 3);

        expect(session.values.pending).toBeUndefined();
    });

    it('lists the sites the person excluded', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        await controller.handle({ type: 'dismissPending', never: true });

        const sites = await controller.handle({ type: 'neverList' });

        expect(sites).toEqual([new URL(PAGE).origin]);
    });

    it('offers again for a site that was removed from the excluded ones', async () => {
        // Arrange
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        await controller.handle({ type: 'dismissPending', never: true });

        // Act
        await controller.handle({ type: 'allowSite', origin: new URL(PAGE).origin });

        // Assert
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        expect(session.values.pending).toBeDefined();
    });

    it('deletes an item of your own', async () => {
        // Arrange
        const controller = await loggedIn();
        const [first] = (await controller.handle({ type: 'items', tabId: null })).items;

        // Act
        await controller.handle({ type: 'delete', itemId: first!.id, revision: 1 });

        // Assert
        expect((await controller.handle({ type: 'items', tabId: null })).items).toEqual([]);
        expect(records).toEqual([]);
    });

    it('forgets a held login after 5 minutes', async () => {
        const controller = await offering();
        await controller.capture(PAGE, 'bob', 'pa55word', 3);
        clock += CAPTURE_MS;

        await controller.wake();

        expect(session.values.pending).toBeUndefined();
    });
});

describe('Controller fill from the menu', () => {
    it('fills the only login of the page', async () => {
        const controller = await loggedIn();

        const filled = await controller.fillFromMenu(1);

        expect(filled).toBe(true);
        expect(fill).toHaveBeenCalledWith(1, 'https://site.example', 'ann', 'hunter2hunter2', true);
    });

    it('leaves it to the popup while locked', async () => {
        const controller = await loggedIn();
        await controller.handle({ type: 'lock' });

        const filled = await controller.fillFromMenu(1);

        expect(filled).toBe(false);
        expect(fill).not.toHaveBeenCalled();
    });
});

describe('Controller websites of a login', () => {
    it('matches a login on a website that was added to it', async () => {
        // Arrange
        const controller = await loggedIn();
        tabUrl = 'https://www.other.example/home';

        // Act
        await controller.handle({ type: 'addSite', itemId: record.id as string, tabId: 1 });

        // Assert
        const list = await controller.handle({ type: 'items', tabId: 1 });
        expect(list.items[0]?.matches).toBe(true);
    });

    it('keeps the website the login had', async () => {
        const controller = await loggedIn();
        tabUrl = 'https://www.other.example/home';

        await controller.handle({ type: 'addSite', itemId: record.id as string, tabId: 1 });

        const item = await controller.handle({ type: 'item', itemId: record.id as string });
        expect(item.fields).toMatchObject({ url: 'https://site.example/login', otherUrls: 'https://www.other.example' });
    });

    it('does not add the OwnPass server', async () => {
        const controller = await loggedIn();
        tabUrl = `${SERVER}/vault`;

        const adding = controller.handle({ type: 'addSite', itemId: record.id as string, tabId: 1 });

        await expect(adding).rejects.toThrow('A login cannot be used on this page.');
    });
});

describe('Controller number on the button', () => {
    it('counts the logins of each address', async () => {
        const controller = await loggedIn();

        const counts = await controller.matches(['https://site.example/home', 'https://other.example']);

        expect(counts).toEqual([1, 0]);
    });

    it('counts nothing while locked', async () => {
        const controller = await loggedIn();
        await controller.handle({ type: 'lock' });

        const counts = await controller.matches(['https://site.example/home']);

        expect(counts).toEqual([0]);
    });

    it('does not count as activity', async () => {
        const controller = await loggedIn();
        clock += AUTO_LOCK_MS - 1;
        await controller.matches(['https://site.example/home']);
        clock += 1;

        await controller.wake();

        expect(session.values.keys).toBeUndefined();
    });
});

describe('Controller website icons', () => {
    it('asks the server for the domain of the item only', async () => {
        // Arrange
        const controller = await loggedIn();
        await controller.handle({ type: 'items', tabId: null });

        // Act
        const icon = await controller.handle({ type: 'icon', itemId: String(record.id) });

        // Assert
        expect(icon).toBe('data:image/png;base64,aWNvbg==');
        expect(sent.filter((r) => r.path === '/v1/icons').map((r) => r.body)).toEqual(['{"domain":"site.example"}']);
    });

    it('gives nothing while the vault is locked', async () => {
        const controller = await loggedIn();
        await controller.handle({ type: 'items', tabId: null });
        await controller.handle({ type: 'lock' });

        const icon = await controller.handle({ type: 'icon', itemId: String(record.id) });

        expect(icon).toBeNull();
    });
});
