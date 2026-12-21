// navigator.clipboard needs a focused page, which this never is. The copy command works without focus.
chrome.runtime.onMessage.addListener((message: { target?: string; text?: string }, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message.target !== 'offscreen') return false;

    document.addEventListener('copy', (event) => {
        // Without a text the clipboard is emptied.
        event.clipboardData?.setData('text/plain', message.text ?? '');
        event.preventDefault();
    }, { once: true });
    document.querySelector('textarea')?.select();
    sendResponse(document.execCommand('copy'));

    return false;
});
