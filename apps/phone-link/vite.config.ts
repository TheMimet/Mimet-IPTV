import { defineConfig } from 'vite';
import { resolve } from 'node:path';
/**
 * Mimet: the "enter it on your phone" page. Static files only; deployed to
 * https://mimet-baglan.vercel.app (see apps/phone-link/README.md).
 */
export default defineConfig({
    root: resolve(process.cwd(), 'apps/phone-link'),
    base: './',
    resolve: {
        alias: {
            '@iptvnator/shared/interfaces': resolve(
                process.cwd(),
                'libs/shared/interfaces/src/lib/phone-link-page-exports.ts'
            ),
        },
    },
    build: {
        outDir: 'site',
        emptyOutDir: true,
        target: 'es2018',
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: {
            output: {
                entryFileNames: 'link.js',
                assetFileNames: 'link.[ext]',
            },
        },
    },
});
