/** Runs inside the page: puts the frame with the question in its corner, once. Self-contained, as it is injected. */
export function addPrompt(url: string): void {
    const marked = window as unknown as { ownpassPrompt?: HTMLElement };
    if (marked.ownpassPrompt?.isConnected) return;
    const host = document.createElement('div');
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.title = 'OwnPass';
    frame.style.cssText = 'all: initial; display: block; width: 340px; height: 330px; max-height: calc(100vh - 32px); border: 0; border-radius: 16px; box-shadow: 0 8px 32px rgb(0 38 62 / 30%); color-scheme: normal;';
    host.style.cssText = 'all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647;';
    // Closed, so the styles and scripts of the page leave the frame alone.
    host.attachShadow({ mode: 'closed' }).append(frame);
    window.addEventListener('message', (event) => {
        const height = (event.data as { ownpassHeight?: unknown } | null)?.ownpassHeight;
        if (event.source === frame.contentWindow && typeof height === 'number' && height > 0) frame.style.height = `${Math.min(height, 600)}px`;
    });
    document.documentElement.append(host);
    marked.ownpassPrompt = host;
}

/** Runs inside the page. */
export function removePrompt(): void {
    const marked = window as unknown as { ownpassPrompt?: HTMLElement };
    marked.ownpassPrompt?.remove();
    delete marked.ownpassPrompt;
}
