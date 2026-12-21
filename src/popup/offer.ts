import { html, type TemplateResult } from 'lit';
import { typeIcon } from '@ownpass/web-core/ui/typeIcons';
import type { PendingSave, SavedLogin } from '../messages';
import '@ownpass/design-system';

export interface OfferActions {
    save(login: SavedLogin, asNew: boolean): void;
    /** The password that was typed, asked for only when the person wants to see it. */
    password(): Promise<string>;
    dismiss(never: boolean): void;
}

/** The question about a login seen on a page, shown in the popup and in the box on the page. */
export function renderOffer(pending: PendingSave, error: string, busy: boolean, actions: OfferActions): TemplateResult {
    const update = pending.update;
    const save = (form: HTMLFormElement, asNew: boolean) => {
        const data = new FormData(form);
        const value = (name: string, detected: string) => String(data.get(name) ?? detected);
        actions.save({ name: value('name', pending.site), username: value('username', pending.username), password: value('password', ''), url: value('url', pending.url) }, asNew);
    };
    const field = (name: string, label: string, value: string, required = false) => html`<op-input name=${name} label=${label} ?required=${required} maxlength="2000" autocomplete="off" .value=${value}></op-input>`;

    return html`<form class="popup-pad form" @submit=${(e: Event) => { e.preventDefault(); save(e.target as HTMLFormElement, false); }}>
        <op-list-row heading=${update ? update.name : pending.site} detail=${pending.username || 'No username'}><span slot="icon">${typeIcon('login')}</span></op-list-row>
        ${update ? html`<p class="muted">You signed in with another password than the one saved. Replace it?</p>`
            : html`${field('name', 'Name', pending.site, true)}${field('username', 'Username', pending.username)}`}
        <op-secret-input name="password" label="Password" autocomplete="new-password" placeholder="As you typed it"
            @op-reveal=${async (e: CustomEvent<{ shown: boolean }>) => { const input = e.target as HTMLElement & { value: string }; if (e.detail.shown && input.value === '') input.value = await actions.password(); }}></op-secret-input>
        ${update ? '' : field('url', 'Website', pending.url)}
        ${error ? html`<op-notice variant="error">${error}</op-notice>` : ''}
        <op-button type="submit" block ?disabled=${busy}>${update ? 'Update password' : 'Save login'}</op-button>
        ${update ? html`<op-button block variant="quiet" ?disabled=${busy} @click=${(e: Event) => save((e.target as HTMLElement).closest('form')!, true)}>Save as new login</op-button>` : ''}
        <op-button block variant="quiet" @click=${() => actions.dismiss(false)}>Not now</op-button>
        <op-button block variant="subtle" @click=${() => actions.dismiss(true)}>Never for this site</op-button></form>`;
}
