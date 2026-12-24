import '@ownpass/web-core/css/app.css';
import '../popup/popup.css';
import './prompt.css';
import { html, nothing, type TemplateResult } from 'lit';
import '@ownpass/design-system';
import { errorText } from '@ownpass/web-core/ui/common';
import { LightElement } from '@ownpass/web-core/ui/light';
import type { PendingSave, State } from '../messages';
import { renderOffer } from '../popup/offer';
import { ask } from '../popup/remote';

/**
 * The box in the corner of a page after a sign in. It is a page of the extension in a frame, so the website cannot read
 * it, and it never asks for the master password: that is only typed in the popup.
 */
class OpPrompt extends LightElement {
    static properties = { pending: { state: true }, locked: { state: true }, saved: { state: true }, error: { state: true }, busy: { state: true } };

    declare pending: PendingSave | null;
    declare locked: boolean;
    declare saved: boolean;
    declare error: string;
    declare busy: boolean;
    private poll?: ReturnType<typeof setInterval>;

    constructor() {
        super();
        this.pending = null;
        this.locked = false;
        this.saved = false;
        this.error = '';
        this.busy = false;
    }

    connectedCallback(): void {
        super.connectedCallback();
        // Tells the page how high the frame has to be. Only the number leaves.
        new ResizeObserver(() => window.parent.postMessage({ ownpassHeight: document.body.scrollHeight }, '*')).observe(document.body);
        // Firefox does not give this box the session storage, so there it has to ask.
        if (chrome.storage.session) chrome.storage.session.onChanged.addListener(this.sessionChanged);
        else this.poll = setInterval(() => void this.checkLock(), 1000);
        void this.refresh();
    }

    disconnectedCallback(): void {
        chrome.storage.session?.onChanged.removeListener(this.sessionChanged);
        clearInterval(this.poll);
        super.disconnectedCallback();
    }

    /** The vault is unlocked or locked somewhere else, such as in the popup. */
    private readonly sessionChanged = (changes: Record<string, chrome.storage.StorageChange>): void => {
        if (changes.keys) void this.refresh();
    };

    /** Unlike "state", "locked" does not count as activity, so asking does not keep the vault unlocked. */
    private async checkLock(): Promise<void> {
        const locked = await ask({ type: 'locked' }).catch(() => this.locked);
        if (locked !== this.locked && !this.busy) await this.refresh();
    }

    private async refresh(): Promise<void> {
        await this.guarded(async () => {
            const session: State = await ask({ type: 'state' });
            this.locked = session.status !== 'unlocked';
            this.pending = await ask({ type: 'pending' });
        });
    }

    private async guarded(work: () => Promise<void>): Promise<void> {
        this.error = '';
        this.busy = true;
        try {
            await work();
        } catch (e) {
            this.error = errorText(e);
        } finally {
            this.busy = false;
        }
    }

    private dismiss(never: boolean): void {
        void this.guarded(async () => { await ask({ type: 'dismissPending', never }); });
    }

    protected render(): TemplateResult | typeof nothing {
        const pending = this.pending;
        if (!pending) return this.error ? html`<op-notice class="prompt-locked" variant="error">${this.error}</op-notice>` : nothing;
        const title = this.locked ? 'Save login' : pending.update ? 'Update password' : 'Save login';
        const body = this.locked
            ? html`<div class="prompt-locked"><p>Unlock OwnPass to save your login for ${pending.site}.</p>
                <op-button block @click=${() => void this.guarded(async () => { await ask({ type: 'openPopup' }); })}>Unlock</op-button>
                ${this.error ? html`<op-notice variant="error">${this.error}</op-notice>` : nothing}
                <op-button block variant="quiet" @click=${() => this.dismiss(false)}>Not now</op-button></div>`
            : renderOffer(pending, this.error, this.busy, {
                save: (login, asNew) => void this.guarded(async () => { await ask({ type: 'savePending', ...login, asNew }); }),
                password: () => ask({ type: 'pendingPassword' }),
                dismiss: (never) => this.dismiss(never),
            });

        return html`<header class="prompt-top"><img src="/icons/icon-48.png" alt="OwnPass"><h2>${title}</h2></header>${body}`;
    }
}

customElements.define('op-prompt', OpPrompt);
