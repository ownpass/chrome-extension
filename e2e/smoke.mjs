// Drives the built extension in a real Chrome. See README.md for how to run it.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import puppeteer from 'puppeteer';

const [extension, shots] = process.argv.slice(2);
const SERVER = 'http://localhost:8080';
const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://mailpit:8025';
const EMAIL = 'ann@example.com';
const PASSWORD = 'correct horse battery';

createServer((_, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<title>Sign in</title><form><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>');
}).listen(9000);

const browser = await puppeteer.launch({ headless: true, pipe: true, enableExtensions: [extension], args: ['--no-sandbox'] });
const problems = [];
const step = (text) => console.log(`ok  ${text}`);

const site = await browser.newPage();
await site.goto('http://site.localhost:9000/login');
const worker = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'));
const extensionId = new URL(worker.url()).host;
const installed = (await browser.extensions()).get(extensionId);

const watch = (source, what) => {
    source.on('console', (m) => { if (['error', 'warn'].includes(m.type())) problems.push(`${what}: ${m.text()}`); });
    source.on?.('pageerror', (e) => problems.push(`${what}: ${e.message}`));
};

/** Clicks the toolbar button on the current tab, which is what grants activeTab. */
async function openPopup(page = site) {
    await page.bringToFront();
    const opened = browser.waitForTarget((t) => t.url().endsWith('popup/popup.html'), { timeout: 10000 });
    await page.triggerExtensionAction(installed);
    const popup = await (await opened).asPage();
    watch(popup, 'popup');

    return popup;
}

async function stopWorker() {
    const target = browser.targets().find((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'));
    if (target) await (await target.worker()).close();
    await new Promise((r) => setTimeout(r, 500));
}

const text = (popup, wanted) => popup.waitForFunction((w) => document.body.innerText.includes(w), { timeout: 20000 }, wanted);
const click = async (popup, label) => {
    const button = await popup.waitForSelector(`::-p-xpath(//*[self::button or self::op-button][normalize-space(.)="${label}"])`);
    await button.click();
};
const type = async (popup, selector, value) => (await popup.waitForSelector(selector)).type(value);
const closePopup = async (popup) => { await popup.close(); await new Promise((r) => setTimeout(r, 300)); };

try {
    let popup = await openPopup();
    await type(popup, '[name=server]', SERVER);
    await click(popup, 'Connect');
    await type(popup, '[name=email]', EMAIL);
    await popup.screenshot({ path: `${shots}/1-login.png` });
    step('connected to the server and shows the login');

    await type(popup, '[name=password]', PASSWORD);
    await click(popup, 'Log in');
    await text(popup, 'Name this device');
    await click(popup, 'E-mail me a code');
    await text(popup, 'Confirm this device');
    step('derived the keys in the service worker and registered the device');

    await closePopup(popup);
    await stopWorker();
    popup = await openPopup();
    await text(popup, 'Confirm this device');
    step('the activation step survived closing the popup and stopping the worker');

    const list = await (await fetch(`${MAILPIT}/api/v1/messages`)).json();
    const mail = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json();
    await type(popup, '[name=code]', mail.Text.match(/code is ([0-9]{6,8})/i)[1]);
    await click(popup, 'Confirm device');
    await text(popup, 'Test site');
    await text(popup, 'For site.localhost:9000'.toUpperCase());
    await popup.screenshot({ path: `${shots}/2-logins.png` });
    step('activated the device and lists the login for this site');

    // Chrome offers no way to read a menu, but updating an entry that is not there fails.
    const hasMenu = async (id) => (await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker())
        .evaluate((entry) => chrome.contextMenus.update(entry, {}).then(() => true, () => false), id);
    assert.ok(await hasMenu('open') && await hasMenu('generate'));
    step('added the right-click menu');

    await closePopup(popup);
    await stopWorker();
    popup = await openPopup();
    await text(popup, 'Test site');
    step('stayed unlocked after the service worker was stopped');

    await click(popup, 'Fill');
    await site.waitForFunction(() => document.querySelector('[type=password]').value !== '', { timeout: 10000 });
    assert.deepEqual(await site.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value)), ['ann', 'hunter2-Hunter2']);
    step('filled username and password on the matching origin, with activeTab only');

    const other = await browser.newPage();
    await other.goto('http://other.localhost:9000/login');
    popup = await openPopup(other);
    await text(popup, 'No login for this site.');
    assert.equal(await popup.$('[data-action=fill]'), null);
    step('offers no Fill on another origin');

    const badge = async (page) => (await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker())
        .evaluate(async (url) => { const [tab] = await chrome.tabs.query({ url }); return chrome.action.getBadgeText({ tabId: tab.id }); }, page);
    assert.equal(await badge('http://site.localhost/*'), '1');
    assert.equal(await badge('http://other.localhost/*'), '');
    step('shows the number of logins of a site on the toolbar button');

    await click(popup, 'Use a saved login here');
    await (await popup.waitForSelector('.entries op-entry-card')).click();
    await popup.screenshot({ path: `${shots}/6-link.png` });
    await click(popup, 'Use it here');
    await popup.waitForSelector('[data-action=fill]');
    step('used a saved login on a second website');

    await click(popup, 'Generator');
    await text(popup, 'Copy password');
    await popup.screenshot({ path: `${shots}/3-generator.png` });
    await click(popup, 'Vault');
    step('shows the generator of the web app');

    await click(popup, 'Settings');
    await text(popup, 'Offer to save logins');
    await popup.screenshot({ path: `${shots}/7-settings.png` });
    await click(popup, 'Vault');
    await closePopup(popup);

    // What the right-click menu falls back to in a window that has no toolbar.
    const worker2 = await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker();
    const own = browser.waitForTarget((t) => t.url().includes('popup/popup.html?tab='), { timeout: 10000 });
    await worker2.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'http://other.localhost/*' });
        await chrome.windows.create({ url: chrome.runtime.getURL(`popup/popup.html?tab=${tab.id}`), type: 'popup', width: 396, height: 640 });
    });
    const ownWindow = await (await own).asPage();
    await text(ownWindow, 'For other.localhost:9000'.toUpperCase());
    await ownWindow.close();
    popup = await openPopup(other);
    step('works in a window of its own, for the tab it was opened from');

    await (await popup.waitForSelector('[aria-label="Copy from Test site"]')).click();
    await click(popup, 'Copy password');
    await text(popup, 'Password copied');
    // Read it back from a web page, which may only do so while it is in front.
    await browser.defaultBrowserContext().overridePermissions('http://other.localhost:9000', ['clipboard-read', 'clipboard-sanitized-write']);
    const clipboard = async () => { await other.bringToFront(); return other.evaluate(() => navigator.clipboard.readText()); };
    assert.equal(await clipboard(), 'hunter2-Hunter2');
    popup = await openPopup(other);
    await text(popup, 'Test site');
    await new Promise((r) => setTimeout(r, 1000));
    const alarm = await (await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker())
        .evaluate(async () => (await chrome.alarms.getAll()).map((a) => a.name));
    assert.ok(alarm.includes('clear-clipboard') && alarm.includes('auto-lock'), alarm.join());
    step('copied a password and scheduled the clipboard clear and the auto-lock');

    const sw = await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker();
    watch(sw, 'worker');
    await new Promise((r) => setTimeout(r, 35000));
    assert.ok(!(await sw.evaluate(async () => (await chrome.alarms.getAll()).map((a) => a.name))).includes('clear-clipboard'));
    assert.equal(await clipboard(), '');
    popup = await openPopup(other);
    await text(popup, 'Test site');
    step('emptied the clipboard 30 seconds later, with the popup closed');

    await (await popup.waitForSelector('[aria-label="Lock vault"]')).click();
    await text(popup, 'Locked');
    assert.equal(await sw.evaluate(async () => (await chrome.storage.session.get('keys')).keys ?? null), null);
    await popup.screenshot({ path: `${shots}/4-locked.png` });
    await type(popup, '[name=password]', PASSWORD);
    await click(popup, 'Unlock');
    await text(popup, 'Test site');
    step('locked, dropped the keys, and unlocked with the password');

    await closePopup(popup);
    const fresh = await browser.newPage();
    await fresh.goto('http://new.localhost:9000/login');
    await fresh.type('[name=email]', 'bob@example.com');
    await fresh.type('[name=password]', 'pa55word-pa55word');
    await Promise.all([fresh.waitForNavigation(), fresh.click('button')]);
    // The box is in a closed shadow root, so it is found as a frame of the browser and not through the page.
    const box = await fresh.waitForFrame((f) => f.url().endsWith('prompt/prompt.html'), { timeout: 15000 });
    watch(fresh, 'page');
    assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), '+');
    await text(box, 'Never for this site');
    await new Promise((r) => setTimeout(r, 500));
    await fresh.screenshot({ path: `${shots}/5-offer.png` });
    await click(box, 'Save login');
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), '');
    assert.ok(!fresh.frames().some((f) => f.url().endsWith('prompt/prompt.html')));
    popup = await openPopup(other);
    step('asked on the page after a sign in on another site, and saved it');

    await sw.evaluate(() => chrome.storage.session.set({ activeAt: Date.now() - 16 * 60 * 1000 }));
    await closePopup(popup);
    await stopWorker();
    popup = await openPopup(other);
    await text(popup, 'Locked after 15 minutes');
    step('locked after 15 idle minutes');

    const disk = JSON.stringify(await (await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker()).evaluate(() => chrome.storage.local.get(null)));
    assert.ok(!disk.includes(PASSWORD) && !/vaultKey|secretKey|refreshToken|"kek"/.test(disk), disk);
    step('storage.local holds no key, token or password');

    await (await popup.waitForSelector('::-p-text(Log out instead)')).click();
    await text(popup, 'To your server');
    step('logged out');
} catch (error) {
    const popup = (await browser.pages()).find((p) => p.url().endsWith('popup.html'));
    if (popup) {
        await popup.screenshot({ path: `${shots}/failure.png` });
        console.log(await popup.evaluate(() => document.body.innerText));
    }
    console.log(error);
    process.exitCode = 1;
} finally {
    console.log(problems.length ? `console:\n${problems.join('\n')}` : 'no console errors');
    await browser.close();
    process.exit();
}
