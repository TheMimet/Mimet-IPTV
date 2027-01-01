import { build as esbuild } from 'esbuild';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * The Vercel project installs nothing for this folder, so the watch-sync
 * function (api/sync.js + @vercel/blob) is bundled into one file.
 */
function watchSyncFunction(): Plugin {
    const root = resolve(process.cwd(), 'apps/phone-link');
    return {
        name: 'mimet-watch-sync-function',
        apply: 'build',
        async closeBundle() {
            await esbuild({
                // Mimet: subs.js is the OpenSubtitles relay (no dependencies).
                entryPoints: [
                    resolve(root, 'api/sync.js'),
                    resolve(root, 'api/subs.js'),
                    // Mimet: ratings.js reads Rotten Tomatoes scores.
                    resolve(root, 'api/ratings.js'),
                    // Mimet: popular.js lists what is popular there now.
                    resolve(root, 'api/popular.js'),
                    // Mimet: pick.js lists scored films of a genre.
                    resolve(root, 'api/pick.js'),
                    // Mimet: trakt.js holds the one Trakt connection.
                    resolve(root, 'api/trakt.js'),
                    // Mimet: relay.js is the phone remote's second way.
                    resolve(root, 'api/relay.js'),
                ],
                outdir: resolve(root, 'site/api'),
                bundle: true,
                platform: 'node',
                format: 'esm',
                target: 'node20',
                legalComments: 'none',
                minify: true,
                banner: {
                    js: "import { createRequire as __mimetRequire } from 'node:module'; const require = __mimetRequire(import.meta.url);",
                },
            });
            writeFileSync(
                resolve(root, 'site/package.json'),
                JSON.stringify({ private: true, type: 'module' }, null, 4) +
                    '\n'
            );
        },
    };
}
/**
 * Mimet: the "enter it on your phone" page. Static files only; deployed to
 * https://mimet-baglan.vercel.app (see apps/phone-link/README.md).
 */
export default defineConfig({
    root: resolve(process.cwd(), 'apps/phone-link'),
    base: './',
    publicDir: false,
    plugins: [watchSyncFunction()],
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
