/** The pages a login can be noticed on. Chrome lets the person take this access away again. */
export const ALL_SITES = ['https://*/*', 'http://*/*'];
const SCRIPT = 'capture';

/** Registers the content script exactly unless the setting is off or Chrome withholds the access. */
export async function syncCapture(): Promise<void> {
    const { offerSave } = await chrome.storage.local.get('offerSave');
    const wanted = offerSave !== false && await chrome.permissions.contains({ origins: ALL_SITES });
    const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT] })).length > 0;
    if (wanted === registered) return;
    if (!wanted) return chrome.scripting.unregisterContentScripts({ ids: [SCRIPT] });

    // Another event may have registered it in the meantime.
    await chrome.scripting.registerContentScripts([{ id: SCRIPT, js: ['capture.js'], matches: ALL_SITES, runAt: 'document_start' }]).catch(() => undefined);
    // Tabs that are open already would otherwise have to be reloaded first.
    const tabs = await chrome.tabs.query({ url: ALL_SITES });
    await Promise.all(tabs.map(async (tab) => {
        if (tab.id !== undefined) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['capture.js'] }).catch(() => undefined);
    }));
}
