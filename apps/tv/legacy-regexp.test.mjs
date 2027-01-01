import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installLegacyRegExp, legacyPattern } from './src/legacy-regexp.ts';

const samples = [
    'Dizi 2. Sezon 4. Bölüm',
    'Show S02E04',
    'Çalıkuşu – Sezon 1',
    'Сериал 3 сезон',
    'season2',
    'ÇÖĞÜŞİ çöğüşı',
    'Film (2024) [TR Dublaj]',
    '',
];

function sameMatches(source, flags) {
    const rewritten = legacyPattern(source);
    assert.ok(rewritten, `rewrites ${source}`);
    const modern = new RegExp(source, flags);
    const legacy = new RegExp(rewritten, flags.replace(/[us]/g, ''));
    for (const sample of samples)
        assert.equal(
            legacy.test(sample),
            modern.test(sample),
            `${source} on ${JSON.stringify(sample)}`
        );
}

test('Unicode property escapes become BMP ranges in and outside classes', () => {
    sameMatches('\\p{L}', 'u');
    sameMatches('\\p{Ll}', 'u');
    sameMatches('[^\\p{L}\\p{N}]+', 'gu');
    sameMatches('[^\\p{L}\\p{N}\\p{M}]+', 'gu');
    sameMatches(
        '(?:^|[^\\p{L}])(?:season|sezon|сезон)[\\s_.-]*(\\d{1,2})(?!\\d)',
        'iu'
    );
    sameMatches(
        '(?:^|[^\\d])(\\d{1,2})\\s*[-–—]\\s*(\\d{1,2})\\s*sezon(?!\\p{L})',
        'iu'
    );
});

test('lookbehind groups are dropped and named groups become plain groups', () => {
    assert.equal(
        legacyPattern('(?<![\\p{L}(])(?:tr)(?![a-z])'),
        '(?:tr)(?![a-z])'
    );
    assert.equal(legacyPattern('(?<year>\\d{4})'), '(\\d{4})');
    assert.equal(legacyPattern('abc'), undefined);
});

test('the wrapper keeps native RegExp where the engine supports the pattern', () => {
    const scope = { RegExp };
    installLegacyRegExp(scope);
    // Node supports \\p{…}, so nothing is replaced.
    assert.equal(scope.RegExp, RegExp);
});

test('the wrapper rewrites patterns an older engine rejects', () => {
    function OldRegExp(pattern, flags) {
        const source = pattern instanceof RegExp ? pattern.source : pattern;
        if (/\\p\{|\(\?<[=!]/.test(source) || /[us]/.test(flags ?? ''))
            throw new SyntaxError('Invalid regular expression');
        return new RegExp(source, flags);
    }
    OldRegExp.prototype = RegExp.prototype;
    const scope = { RegExp: OldRegExp };
    installLegacyRegExp(scope);
    assert.notEqual(scope.RegExp, OldRegExp);
    const letter = scope.RegExp('\\p{L}', 'u');
    assert.ok(letter instanceof RegExp);
    assert.equal(letter.test('ş'), true);
    assert.equal(letter.test('5'), false);
    assert.equal(new scope.RegExp('a+', 'g').flags, 'g');
});

test('a rewritten pattern is tried on the engine once, and g keeps its own state', () => {
    let refused = 0;
    function OldRegExp(pattern, flags) {
        if (/\\p\{/.test(pattern)) {
            refused++;
            throw new SyntaxError('Invalid regular expression');
        }
        return new RegExp(pattern, flags);
    }
    OldRegExp.prototype = RegExp.prototype;
    const scope = { RegExp: OldRegExp };
    installLegacyRegExp(scope);
    refused = 0;
    for (let i = 0; i < 50; i++)
        assert.equal(scope.RegExp('\\p{Ll}', 'u').test('aş'), true);
    assert.equal(refused, 1);
    const first = scope.RegExp('\\p{L}', 'gu');
    assert.equal(first.test('ab'), true);
    const second = scope.RegExp('\\p{L}', 'gu');
    assert.notEqual(first, second);
    assert.equal(second.lastIndex, 0);
    assert.equal(second.flags, 'g');
});
