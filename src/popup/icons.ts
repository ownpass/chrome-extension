import { html, svg, type TemplateResult } from 'lit';

/** The line icons of the Android app. */
const line = (paths: string | ReturnType<typeof svg>): TemplateResult =>
    html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const icons = {
    vault: line(svg`<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5V7M12 17v-1.5"/>`),
    generator: line(svg`<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h.01M15 15h.01M15 9h.01M9 15h.01M12 12h.01"/>`),
    settings: line(svg`<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>`),
    search: line(svg`<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>`),
    add: line(svg`<path d="M12 5v14M5 12h14"/>`),
    back: line(svg`<path d="m15 6-6 6 6 6"/>`),
    show: line(svg`<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>`),
    hide: line(svg`<path d="M4 4l16 16M10 6a10 10 0 0 1 12 6 14 14 0 0 1-3 3.6M6 8a14 14 0 0 0-4 4s4 7 10 7a9 9 0 0 0 3-.5"/>`),
    lock: line(svg`<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>`),
    username: line(svg`<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 15-5 16 0"/>`),
    password: line(svg`<circle cx="8" cy="14" r="4"/><path d="m11 11 8-8M16 6l3 3"/>`),
    code: line(svg`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`),
    copy: line(svg`<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>`),
};
