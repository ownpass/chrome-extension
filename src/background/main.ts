import { ApiError } from '@ownpass/web-core/api/client';
import { generatePassword } from '@ownpass/web-core/vault/display';
import type { Reply, Request } from '../messages';
import { Controller } from './controller';
import { fillForm } from './fill';
import { fillNewPassword, showNote } from './page';
import { addPrompt, removePrompt } from './prompt';
import { syncCapture } from './register';

const AUTO_LOCK = 'auto-lock';
const CLIPBOARD = 'clear-clipboard';
const CAPTURE = 'forget-capture';
const PROMPT = 'prompt/prompt.html';
/** The requests after which a page may have more or fewer logins. */
const CHANGES = ['state', 'items', 'unlock', 'lock', 'logout', 'activate', 'verifyMfa', 'setServer', 'create', 'update', 'delete', 'addSite', 'savePending', 'dismissPending'];
/** All the box on a page may ask. */
const PROMPT_REQUESTS = ['state', 'locked', 'pending', 'savePending', 'pendingPassword', 'dismissPending', 'openPopup'];

// Both areas are for the pages of the extension only, never for scripts that run in web pages.
void chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

const controller = new Controller({
    local: chrome.storage.local,
    session: chrome.storage.session,
    now: () => Date.now(),
    fetch: (url, init) => fetch(url, init),
    lockAt: async (time) => {
        if (time === null) await chrome.alarms.clear(AUTO_LOCK);
        else await chrome.alarms.create(AUTO_LOCK, { when: time });
    },
    // Without the "tabs" permission the address is only there for the tab the person opened the popup on.
    tabUrl: async (tabId) => (await chrome.tabs.get(tabId)).url,
    captureHeld: async (until) => {
        if (until === null) await chrome.alarms.clear(CAPTURE);
        else await chrome.alarms.create(CAPTURE, { when: until });
        await chrome.action.setBadgeBackgroundColor({ color: '#15803d' });
        await chrome.action.setBadgeText({ text: until === null ? '' : '+' });
    },
    // A tab that was closed, or a page Chrome keeps extensions out of, is nothing to report.
    showPrompt: async (tabId) => {
        await chrome.scripting.executeScript({ target: { tabId }, func: addPrompt, args: [chrome.runtime.getURL(PROMPT)] }).catch(() => undefined);
    },
    hidePrompt: async (tabId) => { await chrome.scripting.executeScript({ target: { tabId }, func: removePrompt }).catch(() => undefined); },
    // Only the box on a page asks for this, to get the vault unlocked. Some browsers, such as Vivaldi, cannot open the
    // popup, so this falls back to a window.
    openPopup: () => openOwnPass(undefined, true),
    fill: async (tabId, origin, username, password, near) => {
        const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: fillForm, args: [origin, username, password, near] });

        return result?.result ?? 'no-form';
    },
    clearClipboardLater: async () => { await chrome.alarms.create(CLIPBOARD, { delayInMinutes: 0.5 }); },
});

/**
 * Opens the popup under the toolbar button. A window without a toolbar, such as that of a sign in popup, an installed web
 * app or a full screen, cannot show it: OwnPass then gets a small window of its own, which is told which tab it is for.
 * Such a window that was only opened to unlock closes itself afterwards.
 */
async function openOwnPass(tab?: chrome.tabs.Tab, toUnlock = false): Promise<void> {
    try {
        await chrome.action.openPopup(tab ? { windowId: tab.windowId } : undefined);
    } catch (error) {
        console.warn('OwnPass could not open its popup, so it opens a window.', error);
        const [current] = tab ? [tab] : await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const query = new URLSearchParams({ window: '1' });
        if (current?.id !== undefined) query.set('tab', String(current.id));
        if (toUnlock) query.set('unlock', '1');
        await chrome.windows.create({ url: chrome.runtime.getURL(`popup/popup.html?${query}`), type: 'popup', width: 396, height: 640 });
    }
}

/** The same for everyone and always: it says nothing about what is in the vault, as Chrome keeps menus on disk. */
async function buildMenu(): Promise<void> {
    await chrome.contextMenus.removeAll();
    const entries: [string, string, chrome.contextMenus.CreateProperties['contexts']?][] = [
        ['fill', 'Fill login', ['editable']], ['generate', 'Generate password'], ['open', 'Open OwnPass'], ['lock', 'Lock OwnPass'],
    ];
    for (const [id, title, contexts] of entries) {
        chrome.contextMenus.create({ id, title, contexts: contexts ?? ['page', 'frame', 'editable', 'selection', 'link'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    }
}

/** A service worker has no clipboard, so a hidden document of the extension writes it. Without a text it is emptied. */
async function writeClipboard(text?: string): Promise<void> {
    if (!await chrome.offscreen.hasDocument()) {
        await chrome.offscreen.createDocument({ url: 'offscreen/offscreen.html', reasons: ['CLIPBOARD'], justification: 'Copy a generated password, and empty the clipboard afterwards.' });
    }
    await chrome.runtime.sendMessage({ target: 'offscreen', text });
    await chrome.offscreen.closeDocument();
}

/** Puts on the button of each of these tabs how many logins there are for its page. */
async function showMatches(tabs: chrome.tabs.Tab[]): Promise<void> {
    const pages = tabs.filter((tab) => tab.id !== undefined);
    const counts = await controller.matches(pages.map((tab) => tab.url ?? '')).catch(() => pages.map(() => 0));
    await Promise.all(pages.map(async (tab, at) => {
        const count = counts[at] ?? 0;
        // Without a text the tab goes back to what all tabs show, such as the "+" of a login to save.
        await chrome.action.setBadgeText((count ? { tabId: tab.id!, text: String(count) } : { tabId: tab.id! }) as chrome.action.BadgeTextDetails).catch(() => undefined);
        if (count) await chrome.action.setBadgeBackgroundColor({ tabId: tab.id!, color: '#00263e' }).catch(() => undefined);
    }));
}

/** After anything that may have changed the vault or locked it. */
const showAllMatches = async (): Promise<void> => showMatches(await chrome.tabs.query({}));

chrome.tabs.onUpdated.addListener((_, change, tab) => { if (change.url !== undefined || change.status === 'complete') void showMatches([tab]); });

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_LOCK || alarm.name === CAPTURE) void controller.wake().then(showAllMatches);
    if (alarm.name === CLIPBOARD) void writeClipboard();
});

chrome.runtime.onInstalled.addListener(() => {
    void buildMenu();
    void syncCapture();
});
chrome.runtime.onStartup.addListener(() => void syncCapture());
chrome.permissions.onAdded.addListener(() => void syncCapture());
chrome.permissions.onRemoved.addListener(() => void syncCapture());
chrome.storage.local.onChanged.addListener((changes) => { if ('offerSave' in changes) void syncCapture(); });

async function fillFromMenu(tab: chrome.tabs.Tab, tabId: number, frameId: number): Promise<void> {
    // Only the top frame is filled. Anything that cannot be done at once is for the popup to show.
    const filled = frameId === 0 && await controller.fillFromMenu(tabId).catch(() => false);
    if (!filled) await openOwnPass(tab);
}

async function note(tabId: number, text: string): Promise<void> {
    await chrome.scripting.executeScript({ target: { tabId }, func: showNote, args: [text] }).catch(() => undefined);
}

async function generate(tabId: number, frameId: number): Promise<void> {
    const password = generatePassword({ length: 20, lowercase: true, uppercase: true, digits: true, symbols: true });
    const [result] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: fillNewPassword, args: [password] }).catch(() => []);
    await writeClipboard(password);
    await controller.handle({ type: 'copied' });
    await note(tabId, result?.result ? 'New password filled in and copied' : 'New password copied');
}

async function menuClicked(id: string, tab: chrome.tabs.Tab, tabId: number, frameId: number): Promise<void> {
    if (id === 'fill') return fillFromMenu(tab, tabId, frameId);
    if (id === 'generate') return generate(tabId, frameId);
    if (id === 'open') return openOwnPass(tab);
    if (id === 'lock') await controller.handle({ type: 'lock' }).then(showAllMatches);
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
    const tabId = tab?.id;
    if (tabId === undefined) return;
    // What goes wrong is said on the page.
    void menuClicked(String(info.menuItemId), tab!, tabId, info.frameId ?? 0).catch((error: unknown) => note(tabId, error instanceof Error ? error.message : 'Something went wrong.'));
});

/** What a content script reports. It may ask for nothing else and gets no answer. */
function captured(message: unknown, sender: chrome.runtime.MessageSender): boolean {
    const { type, username, password } = message as { type?: unknown; username?: unknown; password?: unknown };
    if ((type !== 'captured' && type !== 'loaded') || sender.frameId !== 0 || sender.tab?.id === undefined || !sender.url) return false;
    if (type === 'loaded') {
        void controller.pageLoaded(sender.tab.id).catch(() => undefined);

        return true;
    }
    if (typeof username === 'string' && typeof password === 'string') void controller.capture(sender.url, username, password, sender.tab.id).then(showAllMatches).catch(() => undefined);

    return true;
}

chrome.runtime.onMessage.addListener((message: Request | { target: string }, sender, sendResponse: (reply: Reply) => void) => {
    if (sender.id === chrome.runtime.id && captured(message, sender)) return false;
    // Only the extension's own pages may ask for anything. A script in a web page has the page's address.
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('')) || 'target' in message) return false;
    if (sender.url === chrome.runtime.getURL(PROMPT) && !PROMPT_REQUESTS.includes(message.type)) return false;

    controller.handle(message).then(
        (value) => sendResponse({ ok: true, value }),
        (error: unknown) => sendResponse({
            ok: false,
            error: error instanceof ApiError
                ? { message: error.message, status: error.status, code: error.code, errors: error.errors }
                : { message: error instanceof Error ? error.message : 'Something went wrong.' },
        }),
    ).then(() => (CHANGES.includes(message.type) ? showAllMatches() : undefined));

    return true;
});
