import { copyFile, cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { shared } from './vite.config.ts';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const outDir = path('dist');

// The contents only: the folder itself may be the one Chrome has loaded, or a mounted volume.
await rm(`${outDir}/assets`, { recursive: true, force: true });

// The popup and the offscreen page. The fonts come from the design system.
await build({
    ...shared,
    configFile: false,
    root: path('src'),
    base: '/',
    publicDir: path('public'),
    build: {
        outDir,
        emptyOutDir: false,
        modulePreload: false,
        rolldownOptions: { input: { popup: path('src/popup/popup.html'), offscreen: path('src/offscreen/offscreen.html'), prompt: path('src/prompt/prompt.html') } },
    },
});

// The service worker is one file: it may not use import() at all, which is how the web app loads libsodium.
await build({
    ...shared,
    configFile: false,
    publicDir: false,
    build: {
        outDir,
        emptyOutDir: false,
        modulePreload: false,
        rolldownOptions: {
            input: path('src/background/main.ts'),
            output: { entryFileNames: 'background.js', codeSplitting: false },
        },
    },
});

// The content script runs in web pages, which only take a plain script.
await build({
    ...shared,
    configFile: false,
    publicDir: false,
    build: {
        outDir,
        emptyOutDir: false,
        rolldownOptions: {
            input: path('src/capture/main.ts'),
            output: { entryFileNames: 'capture.js', format: 'iife' },
        },
    },
});

await copyFile(path('static/manifest.json'), `${outDir}/manifest.json`);
await cp(path('static/icons'), `${outDir}/icons`, { recursive: true });
