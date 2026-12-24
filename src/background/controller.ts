import { ApiClient, ApiError, type Session } from '@ownpass/web-core/api/client';
import type { Account, ServerInfo } from '@ownpass/web-core/api/types';
import { LocalDeviceStore, LoginFlow, type LoginSnapshot, type Step, type Unlocked } from '@ownpass/web-core/auth/login';
import { serverInfo } from '@ownpass/web-core/auth/register';
import { unlockVault } from '@ownpass/web-core/auth/unlock';
import { fromB64u, toB64u } from '@ownpass/web-core/crypto/encoding';
import { initCrypto } from '@ownpass/web-core/crypto/primitives';
import { SiteIcons } from '@ownpass/web-core/vault/icons';
import { typeById } from '@ownpass/web-core/vault/itemTypes';
import { fingerprintOf, LocalPinStore, Pins } from '@ownpass/web-core/vault/pins';
import { Sharing } from '@ownpass/web-core/vault/sharing';
import { totpCode } from '@ownpass/web-core/vault/totp';
import { LocalSeenStore, Vault, type Item } from '@ownpass/web-core/vault/vault';
import type { ItemDetail, ItemList, ItemSummary, PendingSave, Request, Responses, SavedLogin, State } from '../messages';
import { serverOrigin } from '../server';
import { itemOrigin, sameSite } from '../sites';
import type { FillResult } from './fill';
import { mirrorStorage, type Area } from './storage';

export const CLIENT_ID = 'chrome-extension';
export const AUTO_LOCK_MS = 15 * 60 * 1000;
/** Older than this, the vault is compared with the server again before anything is shown or filled. */
const SYNC_AFTER_MS = 30_000;
const REQUEST_TIMEOUT_MS = 20_000;
const SESSION_ENDED = 'Your session ended. Log in again.';
/** How long a login seen on a page is held for the person to save. */
export const CAPTURE_MS = 5 * 60 * 1000;

/** Everything the controller needs from the browser. */
export interface Platform {
    /** Survives a restart of the browser. No keys or passwords go in here. */
    local: Area;
    /** Kept in memory by the browser, gone when it closes. Outlives the service worker. */
    session: Area;
    now(): number;
    fetch: typeof fetch;
    /** Wake the service worker at this time to lock the vault, or never. */
    lockAt(time: number | null): Promise<void>;
    tabUrl(tabId: number): Promise<string | undefined>;
    /** With "near", the form of the focused field is preferred: the person right-clicked it. */
    fill(tabId: number, origin: string, username: string, password: string, near: boolean): Promise<FillResult>;
    /** Show that a login is waiting to be saved and forget it at this time, or stop showing it. */
    captureHeld(until: number | null): Promise<void>;
    /** The box on a page that asks about that login. */
    showPrompt(tabId: number): Promise<void>;
    hidePrompt(tabId: number): Promise<void>;
    openPopup(): Promise<void>;
    clearClipboardLater(): Promise<void>;
}

/** What chrome.storage.session holds: enough to carry on after the service worker was stopped. */
interface Memory {
    tokens?: Session;
    account?: Account;
    /** Present only while unlocked. */
    keys?: { vaultKey: string; secretKey: string };
    activeAt?: number;
    /** A login waiting for a code. It is dropped when nothing happened for as long as an unlocked vault may sit idle. */
    login?: { snapshot: LoginSnapshot; step: Step; at: number };
    notice?: string;
    /** A login seen on a page, waiting to be saved. */
    pending?: { origin: string; username: string; password: string; at: number; tabId: number };
    /** The name from the first step of a sign in that asks for the password on the next page. */
    lastName?: { origin: string; username: string; at: number };
}

interface Open {
    vault: Vault;
    /** Website icons, in memory only and gone with the vault. */
    icons: SiteIcons;
    sharing: Sharing;
    syncedAt: number;
    warnings: string[];
}

export class Controller {
    private origin: string | null = null;
    private api!: ApiClient;
    private storage!: Awaited<ReturnType<typeof mirrorStorage>>;
    private flow: LoginFlow | null = null;
    private open: Open | null = null;
    private memory: Memory = {};
    private ready: Promise<void> | null = null;
    private queue: Promise<unknown> = Promise.resolve();
    /** Set while a session that the server ended is being cleared away. */
    private ending: Promise<void> | null = null;

    constructor(private readonly platform: Platform) {}

    /** One thing at a time, so a lock cannot slip between the steps of a login or a sync. */
    handle<T extends Request>(request: T): Promise<Responses[T['type']]> {
        if (request.type === 'icon') return this.icon(request.itemId) as Promise<Responses[T['type']]>;

        return this.queued(async () => {
            await this.lockIfIdle();

            return await this.run(request) as Responses[T['type']];
        });
    }

    /** The website icon of an item. Only the lookup waits its turn: a slow website must not hold up the rest. */
    private async icon(itemId: string): Promise<string | null> {
        const { found } = await this.queued(async () => {
            await this.lockIfIdle();
            const item = this.open?.vault.items.get(itemId);

            // Wrapped, or the queue would wait for the download.
            return { found: item && this.open ? this.open.icons.load(item.fields.url ?? '') : null };
        });

        return found;
    }

    /** A page reported a sign in. The address comes from the browser, never from the page. */
    capture(pageUrl: string, username: string, password: string, tabId: number): Promise<void> {
        return this.queued(async () => {
            await this.lockIfIdle();
            await this.hold(pageUrl, username, password, tabId);
        });
    }

    /** Another page was loaded in a tab, which took the box with it. */
    pageLoaded(tabId: number): Promise<void> {
        return this.queued(async () => {
            await this.lockIfIdle();
            if (this.memory.pending?.tabId === tabId) await this.platform.showPrompt(tabId);
        });
    }

    /** "Fill with OwnPass" in the menu of a field. False when the person has to look in the popup. */
    fillFromMenu(tabId: number): Promise<boolean> {
        return this.queued(async () => {
            await this.lockIfIdle();
            if (!this.memory.keys) return false;
            await this.touch();
            const [first, second] = (await this.list(tabId)).items.filter((i) => i.matches);
            if (!first || second) return false;

            return (await this.fill(first.id, tabId, true)) !== 'no-form';
        });
    }

    /** How many logins there are for each of these addresses, for the number on the toolbar button. */
    matches(pageUrls: string[]): Promise<number[]> {
        return this.queued(async () => {
            await this.lockIfIdle();
            // A login waiting to be saved has the button to itself. Looking is not activity, so no touch.
            if (!this.memory.keys || this.memory.pending) return pageUrls.map(() => 0);
            const { vault } = this.open ?? await this.vault();
            const sites = [...vault.items.values()].map((item) => this.site(vault, item)).filter((site) => site.password !== '');

            return pageUrls.map((url) => sites.filter((site) => isFor(site.urls, url)).length);
        });
    }

    /** The alarm went off. */
    wake(): Promise<void> {
        return this.queued(() => this.lockIfIdle());
    }

    private queued<T>(work: () => Promise<T>): Promise<T> {
        const next = this.queue.then(() => this.start()).then(work).catch(async (error: unknown) => {
            if (!this.ending) throw error;
            // The 401 that ended the session says nothing about what the person typed, so it is not passed on.
            await this.ending;
            this.ending = null;
            throw new Error(SESSION_ENDED);
        });
        this.queue = next.catch(() => undefined);

        return next;
    }

    private start(): Promise<void> {
        this.ready ??= (async () => {
            const { server } = await this.platform.local.get('server');
            this.memory = await this.platform.session.get(null) as Memory;
            if (typeof server === 'string') await this.connect(server);
        })().catch((error: unknown) => {
            this.ready = null;
            throw error;
        });

        return this.ready;
    }

    private async connect(origin: string): Promise<void> {
        this.origin = origin;
        this.api = new ApiClient((url, init) => this.platform.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), credentials: 'omit' }), origin);
        this.api.setSession(this.memory.tokens ?? null);
        this.api.onSessionRefreshed = (tokens) => { void this.remember({ tokens }); };
        this.api.onSessionLost = () => { this.ending = this.forget(SESSION_ENDED); };
        this.storage = await mirrorStorage(this.platform.local, `server:${origin}:`);
        this.flow = null;
    }

    /** Applies a change to the memory of this worker and to the stored copy. Undefined removes. */
    private async remember(change: Partial<Memory>): Promise<void> {
        const gone = Object.entries(change).filter(([, value]) => value === undefined).map(([key]) => key);
        const set = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
        for (const key of gone) delete this.memory[key as keyof Memory];
        Object.assign(this.memory, set);
        if (gone.length) await this.platform.session.remove(gone);
        if (Object.keys(set).length) await this.platform.session.set(set);
    }

    // ---- Locking

    private async lockIfIdle(): Promise<void> {
        const { keys, activeAt, login, pending, lastName } = this.memory;
        if (pending && this.platform.now() - pending.at >= CAPTURE_MS) await this.dropPending();
        if (lastName && this.platform.now() - lastName.at >= CAPTURE_MS) await this.remember({ lastName: undefined });
        if (login && this.platform.now() - login.at >= AUTO_LOCK_MS) {
            this.flow = null;
            this.api.setPending(null);
            await this.remember({ login: undefined });
        }
        if (keys && this.platform.now() - (activeAt ?? 0) >= AUTO_LOCK_MS) await this.lock('Locked after 15 minutes without activity.');
    }

    private async lock(notice?: string): Promise<void> {
        this.open?.vault.lock();
        this.open = null;
        await this.remember({ keys: undefined, activeAt: undefined, notice });
        await this.platform.lockAt(null);
    }

    /** Drops the session and every key. The device token stays, so this device is still known next time. */
    private async forget(notice?: string): Promise<void> {
        await this.lock(notice);
        this.api.setSession(null);
        this.flow = null;
        await this.dropPending();
        await this.remember({ tokens: undefined, account: undefined, login: undefined, lastName: undefined });
    }

    private async touch(): Promise<void> {
        if (!this.memory.keys) return;
        const activeAt = this.platform.now();
        await this.remember({ activeAt });
        await this.platform.lockAt(activeAt + AUTO_LOCK_MS);
    }

    // ---- The vault

    private async adopt(unlocked: Unlocked): Promise<void> {
        await this.remember({
            tokens: this.api.tokens ?? this.memory.tokens,
            account: unlocked.account,
            keys: { vaultKey: toB64u(unlocked.vaultKey), secretKey: toB64u(unlocked.secretKey) },
            login: undefined,
            notice: undefined,
        });
        this.flow = null;
        this.open = null;
        await this.touch();
    }

    /** The decrypted vault, rebuilt from the keys when the service worker was stopped in between. */
    private async vault(): Promise<Open> {
        const { account, keys } = this.memory;
        if (!account || !keys) throw new Error('The vault is locked.');
        if (this.open === null) {
            await initCrypto();
            const unlocked = { account, vaultKey: fromB64u(keys.vaultKey), secretKey: fromB64u(keys.secretKey) };
            const vault = new Vault(this.api, unlocked, new LocalSeenStore(account.id, this.storage), new Pins(new LocalPinStore(account.id, this.storage)));
            const sharing = new Sharing(this.api, vault, unlocked.secretKey);
            await vault.loadTypes();
            await sharing.loadDirectory().catch(() => undefined);
            const report = await vault.sync();
            this.open = { vault, sharing, icons: new SiteIcons(this.api), syncedAt: this.platform.now(), warnings: warningsOf(report) };
        } else if (this.platform.now() - this.open.syncedAt >= SYNC_AFTER_MS) {
            try {
                const report = await this.open.vault.sync();
                this.open.warnings = warningsOf(report);
                this.open.syncedAt = this.platform.now();
            } catch (e) {
                // Without a connection the copy in memory still works. An answer of the server does count.
                if (e instanceof ApiError) throw e;
                this.open.warnings = ['Could not reach the server. What you see may be out of date.'];
            }
        }
        // A refresh that failed during the calls above has ended the session and locked.
        if (!this.memory.keys || !this.open) throw new Error(SESSION_ENDED);

        return this.open;
    }

    private async item(id: string): Promise<{ item: Item; open: Open }> {
        const open = await this.vault();
        const item = open.vault.items.get(id);
        if (!item) throw new Error('That item is not there any more.');

        return { item, open };
    }

    /** Where to fill: what the item itself says, never something the page says. */
    private site(vault: Vault, item: Item): { urls: string[]; username: string; password: string } {
        const fields = typeById(vault.types, item.type)?.fields ?? [];
        const value = (name: string | undefined) => (name ? item.fields[name] ?? '' : '');

        return {
            // The website of the item, and the other ones the person added to it, one on each line.
            urls: [value(fields.find((f) => f.type === 'url')?.name), ...value(fields.find((f) => f.name === 'otherUrls')?.name).split('\n')],
            username: value('username') || value(fields.find((f) => f.type === 'email')?.name),
            password: value(fields.find((f) => f.password)?.name),
        };
    }

    /** The main value of an item such as a note or a card. Passwords and codes have buttons of their own. */
    private primary(vault: Vault, item: Item): { label: string; value: string } | null {
        const field = typeById(vault.types, item.type)?.fields.find((f) => f.primary && !f.password && !f.otp);
        const value = field ? item.fields[field.name] ?? '' : '';

        return field && value !== '' ? { label: field.label, value } : null;
    }

    private async list(tabId: number | null): Promise<ItemList> {
        const { vault, sharing, warnings } = await this.vault();
        const pageUrl = tabId === null ? undefined : await this.platform.tabUrl(tabId);
        const page = pageUrl && /^https?:/i.test(pageUrl) ? new URL(pageUrl) : null;
        const items: ItemSummary[] = [...vault.items.values()].map((item) => {
            const site = this.site(vault, item);
            const type = typeById(vault.types, item.type);
            const otp = type?.fields.find((f) => f.otp && item.fields[f.name]);

            return {
                id: item.id, name: item.name, username: site.username, type: type?.label ?? '', typeId: item.type, primary: this.primary(vault, item)?.label ?? null,
                matches: page !== null && site.password !== '' && isFor(site.urls, page.href),
                canAddSite: item.type === 'login' && item.access !== 'view',
                hasPassword: site.password !== '', hasCode: otp !== undefined,
            };
        }).sort((a, b) => Number(b.matches) - Number(a.matches) || a.name.localeCompare(b.name));
        const blocked = await Promise.all([...vault.blocked].map(async ([id, keys]) => ({
            id, name: sharing.nameOf(id) ?? 'Another account', pinned: await fingerprintOf(keys.pinned), offered: await fingerprintOf(keys.offered),
        })));

        return { items, site: page?.host ?? null, origin: page?.origin ?? null, warnings, blocked };
    }

    private async secret(id: string, field: 'username' | 'password' | 'code' | 'primary'): Promise<string> {
        const { item, open } = await this.item(id);
        if (field === 'primary') return this.primary(open.vault, item)?.value ?? '';
        if (field !== 'code') return this.site(open.vault, item)[field];
        const otp = typeById(open.vault.types, item.type)?.fields.find((f) => f.otp && item.fields[f.name]);
        const now = otp ? await totpCode(item.fields[otp.name] as string, this.platform.now()) : null;
        if (!now) throw new Error('This item has no valid setup key.');

        return now.code;
    }

    private async create(typeId: string, name: string, fields: Record<string, string>): Promise<null> {
        const { vault } = await this.vault();
        if (!typeById(vault.types, typeId)) throw new Error('That type of item is not there any more.');
        if (name.trim() === '') throw new Error('Give the item a name.');
        await vault.create(typeId, name.trim(), Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '')));

        return null;
    }

    private async detail(id: string): Promise<ItemDetail> {
        const { item, open } = await this.item(id);
        const type = typeById(open.vault.types, item.type) ?? { id: item.type, label: item.type, fields: Object.keys(item.fields).map((name) => ({ name, label: name })) };

        return { id, type, name: item.name, fields: item.fields, revision: item.revision, canEdit: item.access !== 'view', owner: item.access === 'owner' };
    }

    private async update(id: string, revision: number, name: string, fields: Record<string, string>): Promise<{ conflict: boolean }> {
        const { item, open } = await this.item(id);
        if (item.access === 'view') throw new Error('You may only view this item.');
        if (name.trim() === '') throw new Error('Give the item a name.');
        // The revision the person was looking at, not the one a sync may have brought in since.
        const result = await open.vault.update({ ...item, revision }, name.trim(), fields);

        return { conflict: result.conflictCopy !== undefined };
    }

    /** The owner deletes the item for everyone. Somebody it was shared with only leaves it. */
    private async remove(id: string, revision: number): Promise<null> {
        const { item, open } = await this.item(id);
        // The revision the person was looking at, so a change made since is not thrown away unseen.
        if (item.access === 'owner') await open.vault.remove({ ...item, revision });
        else await open.vault.leave(item);

        return null;
    }

    private async fill(id: string, tabId: number, near = false): Promise<FillResult> {
        const { item, open } = await this.item(id);
        const site = this.site(open.vault, item);
        const pageUrl = await this.platform.tabUrl(tabId);
        const origin = pageUrl ? itemOrigin(pageUrl) : null;
        if (!pageUrl || !origin || site.password === '' || !isFor(site.urls, pageUrl)) return 'wrong-origin';

        return this.platform.fill(tabId, origin, site.username, site.password, near);
    }

    // ---- Saving what was typed on a page

    private async dropPending(): Promise<void> {
        const tabId = this.memory.pending?.tabId;
        if (tabId !== undefined) await this.platform.hidePrompt(tabId);
        await this.remember({ pending: undefined });
        await this.platform.captureHeld(null);
    }

    private async neverList(): Promise<string[]> {
        const { neverSave } = await this.platform.local.get('neverSave');

        return Array.isArray(neverSave) ? neverSave as string[] : [];
    }

    private async allowSite(origin: string): Promise<string[]> {
        const left = (await this.neverList()).filter((o) => o !== origin);
        await this.platform.local.set({ neverSave: left });

        return left;
    }

    private async hold(pageUrl: string, username: string, password: string, tabId: number): Promise<void> {
        const { tokens, account, lastName } = this.memory;
        const origin = itemOrigin(pageUrl);
        // Never on OwnPass itself: what is typed there is the master password.
        if (!tokens || !account || !origin || origin === this.origin) return;
        const { offerSave } = await this.platform.local.get('offerSave');
        if (offerSave === false || (await this.neverList()).includes(origin)) return;

        const at = this.platform.now();
        if (password === '') {
            if (username !== '') await this.remember({ lastName: { origin, username, at } });

            return;
        }
        const name = username || (lastName?.origin === origin ? lastName.username : '');
        await this.remember({ pending: { origin, username: name, password, at, tabId } });
        // While unlocked, a login that is in the vault already is dropped at once.
        if (this.memory.keys && (await this.pendingSave()) === null) return;
        await this.platform.captureHeld(at + CAPTURE_MS);
        await this.platform.showPrompt(tabId);
    }

    /** What saving the held login would do, or null when the vault has it already. */
    private async compare(): Promise<{ vault: Vault; update: Item | null } | null> {
        const { pending } = this.memory;
        if (!pending) return null;
        const { vault } = await this.vault();
        const here = [...vault.items.values()]
            .map((item) => ({ item, ...this.site(vault, item) }))
            .filter((i) => i.password !== '' && isFor(i.urls, pending.origin));
        const named = pending.username === '' ? here : here.filter((i) => i.username.toLowerCase() === pending.username.toLowerCase());
        if (named.some((i) => i.password === pending.password)) return null;
        // Without a name it is only clear which password changed when the site has one login.
        const update = pending.username !== '' || named.length === 1 ? named.find((i) => i.item.access !== 'view')?.item ?? null : null;

        return { vault, update };
    }

    private async pendingSave(): Promise<PendingSave | null> {
        const { pending, keys } = this.memory;
        if (!pending) return null;
        const seen = { site: new URL(pending.origin).host, username: pending.username, url: pending.origin };
        if (!keys) return { ...seen, update: null };
        const found = await this.compare();
        if (!found) {
            await this.dropPending();

            return null;
        }

        return { ...seen, update: found.update ? { name: found.update.name } : null };
    }

    private async savePending(login: SavedLogin, asNew: boolean): Promise<null> {
        const { pending } = this.memory;
        const found = await this.compare();
        if (!pending || !found) throw new Error('That login is not waiting to be saved any more.');
        const { vault, update } = found;
        const password = login.password || pending.password;
        if (update && !asNew) {
            const field = typeById(vault.types, update.type)?.fields.find((f) => f.password)?.name ?? 'password';
            await vault.update(update, update.name, { ...update.fields, [field]: password });
        } else {
            await this.create('login', login.name, { username: login.username.trim(), password, url: login.url.trim() });
        }
        await this.dropPending();

        return null;
    }

    private async dismissPending(never: boolean): Promise<null> {
        const { pending } = this.memory;
        if (pending && never) await this.platform.local.set({ neverSave: [...await this.neverList(), pending.origin] });
        await this.dropPending();

        return null;
    }

    /** Also use a login on the website of this tab. The address comes from the browser, not from the popup. */
    private async addSite(id: string, tabId: number): Promise<null> {
        const { item, open } = await this.item(id);
        if (item.type !== 'login' || item.access === 'view') throw new Error('You cannot add a website to this item.');
        const origin = itemOrigin(await this.platform.tabUrl(tabId) ?? '');
        if (!origin || origin === this.origin) throw new Error('A login cannot be used on this page.');
        if (isFor(this.site(open.vault, item).urls, origin)) return null;
        const { url = '', otherUrls = '' } = item.fields;
        const change: Record<string, string> = url === '' ? { url: origin } : { otherUrls: otherUrls === '' ? origin : `${otherUrls}\n${origin}` };
        await open.vault.update(item, item.name, { ...item.fields, ...change });

        return null;
    }

    // ---- Login

    private newFlow(): LoginFlow {
        return new LoginFlow(this.api, new LocalDeviceStore(this.storage), CLIENT_ID);
    }

    /** The flow that was in progress, also when this worker was stopped while the person read their e-mail. */
    private resumed(): LoginFlow {
        if (this.flow) return this.flow;
        if (!this.memory.login) throw new Error('Log in again.');
        this.flow = this.newFlow();
        this.flow.restore(this.memory.login.snapshot);

        return this.flow;
    }

    private async follow(step: Step): Promise<Step> {
        if (step.kind === 'done') {
            await this.adopt(step.unlocked);

            // The keys stay here. The popup only needs to know that it worked.
            return { kind: 'done', unlocked: { account: step.unlocked.account, vaultKey: new Uint8Array(0), secretKey: new Uint8Array(0) } };
        }
        const snapshot = this.flow?.snapshot();
        if (snapshot) {
            const at = this.platform.now();
            await this.remember({ login: { snapshot, step, at } });
            await this.platform.lockAt(at + AUTO_LOCK_MS);
        }

        return step;
    }

    // ---- Requests

    private state(): State {
        const { keys, account, tokens, login, notice } = this.memory;
        const status = this.origin === null ? 'setup' : tokens && keys ? 'unlocked' : tokens && account ? 'locked' : 'signedOut';

        return { server: this.origin, status, account: account ?? null, step: login?.step ?? null, notice: notice ?? '' };
    }

    private async setServer(address: string): Promise<State> {
        const origin = serverOrigin(address);
        if (origin === this.origin) return this.state();
        if (this.origin !== null) await this.end();
        this.memory = {};
        await this.platform.session.remove(['tokens', 'account', 'keys', 'activeAt', 'login', 'notice', 'pending', 'lastName']);
        await this.platform.captureHeld(null);
        await this.connect(origin);
        // A server that does not answer like OwnPass is not remembered.
        try {
            await serverInfo(this.api);
        } catch {
            this.origin = null;
            await this.platform.local.remove('server');
            throw new Error('No OwnPass server answered at that address.');
        }
        await this.platform.local.set({ server: origin });

        return this.state();
    }

    private async end(): Promise<void> {
        try {
            if (this.api.signedIn) await this.api.post('/v1/auth/logout');
        } catch {
            // The session may be gone already. Locking does not depend on the server.
        }
        await this.forget();
    }

    private async run(request: Request): Promise<unknown> {
        if (request.type === 'state') {
            await this.touch();

            return this.state();
        }
        if (request.type === 'setServer') return this.setServer(request.address);
        if (request.type === 'copied') return this.platform.clearClipboardLater().then(() => null);
        if (this.origin === null) throw new Error('Set the address of your server first.');

        switch (request.type) {
            case 'serverInfo': return serverInfo(this.api) satisfies Promise<ServerInfo>;
            case 'begin': {
                await this.remember({ login: undefined, notice: undefined });
                this.flow = this.newFlow();

                return this.follow(await this.flow.begin(request.email, request.password));
            }
            case 'registerDevice': return this.follow(await this.resumed().registerDevice(request.name));
            case 'resendCode': return this.resumed().resendCode(request.deviceId).then(() => null);
            case 'activate': return this.follow(await this.resumed().activate(request.deviceId, request.code));
            case 'verifyMfa': return this.follow(await this.resumed().verifyMfa(request.code));
            case 'cancelLogin': {
                this.flow = null;
                this.api.setPending(null);
                await this.remember({ login: undefined });

                return this.state();
            }
            case 'unlock': {
                const { account } = this.memory;
                if (!account || !this.api.signedIn) throw new Error('Log in again.');
                await this.adopt(await unlockVault(this.api, account, request.password));

                return this.state();
            }
            case 'lock': {
                await this.lock();

                return this.state();
            }
            case 'logout': {
                await this.end();

                return this.state();
            }
            case 'items': {
                await this.touch();

                return this.list(request.tabId);
            }
            case 'secret': {
                await this.touch();

                return this.secret(request.itemId, request.field);
            }
            case 'types': {
                await this.touch();

                return (await this.vault()).vault.types;
            }
            case 'create': {
                await this.touch();

                return this.create(request.itemType, request.name, request.fields);
            }
            case 'item': {
                await this.touch();

                return this.detail(request.itemId);
            }
            case 'delete': {
                await this.touch();

                return this.remove(request.itemId, request.revision);
            }
            case 'update': {
                await this.touch();

                return this.update(request.itemId, request.revision, request.name, request.fields);
            }
            case 'fill': {
                await this.touch();

                return this.fill(request.itemId, request.tabId);
            }
            case 'pending': return this.pendingSave();
            case 'locked': return !this.memory.keys;
            case 'pendingPassword': return this.memory.keys ? this.memory.pending?.password ?? '' : '';
            case 'addSite': {
                await this.touch();

                return this.addSite(request.itemId, request.tabId);
            }
            case 'openPopup': return this.platform.openPopup().then(() => null);
            case 'neverList': return this.neverList();
            case 'allowSite': return this.allowSite(request.origin);
            case 'savePending': {
                await this.touch();

                return this.savePending(request, request.asNew);
            }
            case 'dismissPending': return this.dismissPending(request.never);
            case 'trustKey': {
                await this.touch();
                const open = await this.vault();
                const keys = open.vault.blocked.get(request.accountId);
                if (keys) {
                    open.vault.pins.accept(request.accountId, keys.offered);
                    open.warnings = warningsOf(await open.vault.resync());
                }

                return null;
            }
        }
    }
}

const isFor = (urls: string[], pageUrl: string): boolean => urls.some((url) => sameSite(url, pageUrl));

const warningsOf = (report: { warnings: string[]; unreadable: string[] }): string[] =>
    [...report.warnings, ...report.unreadable.map(() => 'A record could not be read.')];
