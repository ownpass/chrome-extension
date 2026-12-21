# OwnPass Chrome extension

A Manifest V3 extension that signs in to your OwnPass server, fills logins, offers to save them, and adds and edits items. It uses
[`@ownpass/web-core`](https://github.com/ownpass/web-core) for the API client, the crypto, the vault and the Lit screens
for logging in, unlocking and generating passwords, and [`@ownpass/design-system`](https://github.com/ownpass/design-system)
for the components.

## Build

    docker build -t ownpass-extension .
    mkdir -p dist
    docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/dist:/repo/chrome-extension/dist" ownpass-extension

The result is `dist`.

## Load it in Chrome

1. Open `chrome://extensions` and turn on "Developer mode".
2. Choose "Load unpacked" and pick `dist`.
3. Pin OwnPass to the toolbar and click it.
4. Enter the address of your OwnPass web app (the API is expected under `/v1` there). HTTPS is required, except for `http://localhost` during development (`http://localhost:5173` with the web app
   running from `ownpass/web-app`).

The server must have an account already. Setting up a server, accepting an invitation, recovery, sharing and deleting items are done
in the web app.

After a new build, press the reload button of the extension. That locks it and ends its session.

## The number on the button

While unlocked, the toolbar button shows how many logins there are for the site of the tab.

## Right-click menu

Right-click a page to find "OwnPass":

- **Fill login** (on a field): with one login for the site it is filled at once, otherwise OwnPass opens.
- **Generate password**: copied, and filled in when you right-clicked a password field.
- **Open OwnPass**, to unlock, search and copy. A window without a toolbar, such as a sign-in popup, cannot show the
  popup: OwnPass then opens in a small window.
- **Lock OwnPass**.

The menu names no item, because Chrome keeps the menus of extensions on disk.

## More than one website

A login is only filled on its exact address. When a site signs you in somewhere else, open OwnPass on the site and
choose "Use a saved login here". The address is added under "Other websites" of the login, which can also be edited by
hand, one address on each line.

## Offer to save logins

On by default, which is why installing the extension gives it access to all websites. Turn it off under Settings.
When you send a login form, a box in the top right of the page asks to save the login or to update the password of the
one you already have. The name, username, password and website can be corrected first. It is a page of the extension in a frame, which the website cannot read. The toolbar button shows
"+" until you answer. While locked it asks you to unlock first, in the OwnPass popup. The login is held in memory only, for 5 minutes.
"Never for this site" is remembered on this computer.

It can miss a sign in that uses no ordinary input fields or that sits in a frame. It is never offered for your OwnPass
server itself.

## What it asks for

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | to read the address of the current tab and fill it, only after you clicked the OwnPass button or its menu item |
| `contextMenus` | for the right-click menu |
| all websites | to notice a login form you send, and to call the API of your server |
| `storage` | the server address, device token, trusted keys and seen revisions; the unlocked keys in memory only |
| `alarms` | to lock after 15 minutes and to clear the clipboard after 30 seconds |
| `offscreen`, `clipboardWrite` | to empty the clipboard when the popup is already closed |

With offer to save off, it runs no content script. Chrome shows a warning for `clipboardWrite` when installing
from a package.

## How it keeps the vault

The service worker does all the work with keys. Chrome stops it when it is idle, so the unlocked keys and the session
tokens are kept in `chrome.storage.session`, which lives in memory and is gone when the browser closes (crypto-spec 8).
The decrypted items are not stored: they are fetched and decrypted again when the worker starts. A password is only
sent to the popup when you copy it or open the item, and a page only ever receives the username and password you chose to fill.

Filling needs the page to have the same scheme, host and port as the website of the item. An address without a scheme
means HTTPS. Only the top frame is filled, and the form is never submitted.

## Tests

    docker build -t ownpass-extension .
    docker run --rm ownpass-extension sh -c "npx vitest run && npx tsc"

### In a real browser

`e2e/smoke.mjs` loads the built extension in headless Chrome and goes through connecting, device activation, filling,
saving a login, the clipboard, locking and logging out. It needs a server with an empty database and Mailpit, so use a separate compose
project (from the deployment repository), and `e2e/seed.test.ts` to put an account in it:

    printf 'services:\n  api:\n    ports: !reset []\n  mailpit:\n    ports: !reset []\n' > /tmp/ownpass-e2e.yml
    C="docker compose -p ownpass-e2e -f docker-compose.yml -f /tmp/ownpass-e2e.yml"
    $C up -d db mailpit && sleep 5 && $C up -d api && sleep 5
    $C run --rm --no-deps -e E2E_API_URL=http://api:8080 -e E2E_MAILPIT_URL=http://mailpit:8025 extension npx vitest run e2e

Then run the script next to the API:

    mkdir -p -m 777 /tmp/ownpass-shots
    docker run --rm --init --network container:$($C ps -q api) -w /home/pptruser \
        -v "$PWD/dist:/ext:ro,z" -v "$PWD/e2e/smoke.mjs:/home/pptruser/smoke.mjs:ro,z" \
        -v /tmp/ownpass-shots:/shots:z ghcr.io/puppeteer/puppeteer:latest node smoke.mjs /ext /shots
    $C down -v

## Licence

See [LICENSE.md](LICENSE.md). It is an interim licence.
