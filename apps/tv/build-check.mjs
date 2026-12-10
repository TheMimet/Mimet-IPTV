import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';

const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve('eslint'))('espree');

export function verifyTvBundle(base) {
    const html = readFileSync(base + '/index.html', 'utf8');
    assert.match(html, /<script defer src="\.\/assets\/[^"]+\.js"/);
    assert.doesNotMatch(html, /type="module"|modulepreload|crossorigin/);
    const scripts = readdirSync(base + '/assets').filter((file) =>
        file.endsWith('.js')
    );
    assert.equal(
        scripts.length,
        1,
        'TV must ship one classic JavaScript bundle'
    );
    const code = readFileSync(base + '/assets/' + scripts[0], 'utf8');
    // LG webOS 4.x runs Chromium 53: ES2016 syntax, nothing newer.
    parser.parse(code, { ecmaVersion: 2016 });
    assert.doesNotMatch(
        code,
        /\bglobalThis\b|Object\.fromEntries|\.flatMap\(|\.replaceAll\(|Promise\.allSettled/
    );
    return Buffer.byteLength(code);
}
