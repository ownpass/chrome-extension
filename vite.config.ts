import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';

/** Shared code comes from @ownpass/web-core, which takes its libraries from here. */
const designSystem = fileURLToPath(new URL('./node_modules/@ownpass/design-system', import.meta.url));

export const shared: UserConfig = {
    resolve: {
        dedupe: ['lit', '@ownpass/web-core', 'libsodium-wrappers-sumo', 'qrcode-generator'],
        // The same goes for the design system, which is installed here only.
        alias: [
            { find: '@ownpass/design-system/tokens.css', replacement: `${designSystem}/src/tokens.css` },
            { find: '@ownpass/design-system/fonts.css', replacement: `${designSystem}/src/fonts.css` },
            { find: /^@ownpass\/design-system$/, replacement: `${designSystem}/dist/index.js` },
        ],
    },
    server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
};

export default defineConfig({ ...shared, test: { environment: 'node', testTimeout: 30000 } });
