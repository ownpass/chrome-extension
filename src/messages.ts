import type { Account, ServerInfo } from '@ownpass/web-core/api/types';
import type { Step } from '@ownpass/web-core/auth/login';
import type { ItemType } from '@ownpass/web-core/vault/itemTypes';
import type { FillResult } from './background/fill';

/** What the popup asks the service worker. Keys and the vault stay on that side. */
export type Request =
    | { type: 'state' }
    | { type: 'setServer'; address: string }
    | { type: 'serverInfo' }
    | { type: 'begin'; email: string; password: string }
    | { type: 'registerDevice'; name: string }
    | { type: 'resendCode'; deviceId: string }
    | { type: 'activate'; deviceId: string; code: string }
    | { type: 'verifyMfa'; code: string }
    | { type: 'cancelLogin' }
    | { type: 'unlock'; password: string }
    | { type: 'lock' }
    | { type: 'logout' }
    | { type: 'items'; tabId: number | null }
    | { type: 'secret'; itemId: string; field: 'username' | 'password' | 'code' | 'primary' }
    | { type: 'types' }
    | { type: 'create'; itemType: string; name: string; fields: Record<string, string> }
    | { type: 'item'; itemId: string }
    | { type: 'icon'; itemId: string }
    | { type: 'update'; itemId: string; revision: number; name: string; fields: Record<string, string> }
    | { type: 'delete'; itemId: string; revision: number }
    | { type: 'fill'; itemId: string; tabId: number }
    | { type: 'trustKey'; accountId: string }
    | { type: 'copied' }
    | { type: 'pending' }
    | { type: 'locked' }
    | { type: 'savePending'; asNew: boolean } & SavedLogin
    | { type: 'pendingPassword' }
    | { type: 'dismissPending'; never: boolean }
    | { type: 'openPopup' }
    | { type: 'neverList' }
    | { type: 'allowSite'; origin: string }
    | { type: 'addSite'; itemId: string; tabId: number };

/** What the person saves, as they may have corrected it. An empty password keeps the one that was typed on the page. */
export interface SavedLogin {
    name: string;
    username: string;
    password: string;
    url: string;
}

/** A login seen on a page that is not in the vault yet. The password is only handed out to be looked at. */
export interface PendingSave {
    site: string;
    username: string;
    /** The website it would be saved for. */
    url: string;
    /** The item whose password would change, or null for a new login. Unknown while locked. */
    update: { name: string } | null;
}

export interface State {
    server: string | null;
    status: 'setup' | 'signedOut' | 'locked' | 'unlocked';
    account: Account | null;
    /** Where an interrupted login stands. */
    step: Step | null;
    /** Why the person is looking at this screen, when they did not choose it. */
    notice: string;
}

/** What the popup may know about an item without asking for a value. */
export interface ItemSummary {
    id: string;
    name: string;
    username: string;
    /** What sort of item it is, such as "Secure note". */
    type: string;
    typeId: string;
    /** The label of its main value, when that is not a password or a one-time code. */
    primary: string | null;
    /** It has this page's origin, so it may be filled here. */
    matches: boolean;
    hasPassword: boolean;
    hasCode: boolean;
    /** A login that may be edited, so the page's website can be added to it. */
    canAddSite: boolean;
}

/** Everything about one item, for when the person opens it. */
export interface ItemDetail {
    id: string;
    type: ItemType;
    name: string;
    fields: Record<string, string>;
    /** What an edit is based on, so it cannot silently overwrite a newer version. */
    revision: number;
    canEdit: boolean;
    /** False for an item somebody else shares: it can only be taken off your own list. */
    owner: boolean;
}

export interface ItemList {
    items: ItemSummary[];
    /** The host of the current tab, or null when it is not a web page. */
    site: string | null;
    /** Its scheme, host and port, to fill in the website of a new item. */
    origin: string | null;
    warnings: string[];
    blocked: { id: string; name: string; pinned: string; offered: string }[];
}

export interface Responses {
    state: State;
    setServer: State;
    serverInfo: ServerInfo;
    begin: Step;
    registerDevice: Step;
    resendCode: null;
    activate: Step;
    verifyMfa: Step;
    cancelLogin: State;
    unlock: State;
    lock: State;
    logout: State;
    items: ItemList;
    secret: string;
    types: ItemType[];
    create: null;
    item: ItemDetail;
    /** A data URL, or null when the item has no website icon. */
    icon: string | null;
    /** True when somebody else changed the item first, and this edit was kept as a copy. */
    update: { conflict: boolean };
    delete: null;
    fill: FillResult;
    trustKey: null;
    copied: null;
    pending: PendingSave | null;
    locked: boolean;
    savePending: null;
    pendingPassword: string;
    dismissPending: null;
    openPopup: null;
    /** The websites a login is never offered to be saved for. */
    neverList: string[];
    /** The list without that website. */
    allowSite: string[];
    addSite: null;
}

export type Reply =
    | { ok: true; value: unknown }
    | { ok: false; error: { message: string; status?: number; code?: string; errors?: { field: string; message: string }[] } };
