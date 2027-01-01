import { UNICODE_PROPERTY_RANGES } from './legacy-unicode';

/**
 * Rewrites a pattern an older engine rejects into one it accepts:
 * `\p{X}` becomes BMP ranges, lookbehind groups are dropped (the match is
 * then slightly looser), named groups become plain groups. Returns
 * undefined when nothing was rewritten.
 */
export function legacyPattern(source: string): string | undefined {
    let out = '';
    let changed = false;
    let inClass = false;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (char === '\\') {
            const next = source[i + 1];
            if (next === 'p' || next === 'P') {
                const close = source.indexOf('}', i);
                const name = source.slice(i + 3, close);
                const ranges = UNICODE_PROPERTY_RANGES[name];
                if (source[i + 2] === '{' && close > 0 && ranges) {
                    const negate = next === 'P';
                    out += inClass ? ranges : `[${negate ? '^' : ''}${ranges}]`;
                    i = close;
                    changed = true;
                    continue;
                }
            }
            out += char + (next ?? '');
            i++;
            continue;
        }
        if (inClass) {
            if (char === ']') inClass = false;
            out += char;
            continue;
        }
        if (char === '[') {
            inClass = true;
            out += char;
            if (source[i + 1] === '^') {
                out += '^';
                i++;
            }
            continue;
        }
        if (char === '(' && source[i + 1] === '?' && source[i + 2] === '<') {
            const kind = source[i + 3];
            if (kind === '=' || kind === '!') {
                // Skip the whole lookbehind group.
                let depth = 0;
                let classed = false;
                let j = i;
                for (; j < source.length; j++) {
                    const c = source[j];
                    if (c === '\\') {
                        j++;
                        continue;
                    }
                    if (classed) {
                        if (c === ']') classed = false;
                        continue;
                    }
                    if (c === '[') classed = true;
                    else if (c === '(') depth++;
                    else if (c === ')' && --depth === 0) break;
                }
                i = j;
                changed = true;
                continue;
            }
            const end = source.indexOf('>', i);
            if (end > 0) {
                out += '(';
                i = end;
                changed = true;
                continue;
            }
        }
        out += char;
    }
    return changed ? out : undefined;
}

/**
 * Wraps the global RegExp so patterns written for newer engines still
 * compile on Chromium 53. Only patterns the native constructor rejects are
 * rewritten; everything else is passed through unchanged.
 */
export function installLegacyRegExp(scope: { RegExp: RegExpConstructor }) {
    const Native = scope.RegExp;
    try {
        new Native('\\p{L}', 'u');
        return;
    } catch {
        // Fall through: this engine needs the rewrite.
    }
    // The build turns a literal such as /\p{L}/u into a RegExp(…) call that
    // runs at every use. Trying the native constructor each time threw an
    // error per title: seconds of work over the owner's 38,000 titles.
    const known: Record<
        string,
        { source: string; flags: string; shared?: RegExp }
    > = Object.create(null);
    const rebuild = (key: string) => {
        const kept = known[key];
        // Without `g` and `y` a RegExp holds no state, so one serves all.
        return (
            kept.shared ??
            (/[gy]/.test(kept.flags)
                ? new Native(kept.source, kept.flags)
                : (kept.shared = new Native(kept.source, kept.flags)))
        );
    };
    const Legacy = function RegExp(
        this: unknown,
        pattern: string | RegExp,
        flags?: string
    ) {
        if (pattern instanceof Native && flags === undefined)
            return new Native(pattern);
        const source = pattern instanceof Native ? pattern.source : pattern;
        const given = flags ?? (pattern instanceof Native ? pattern.flags : '');
        const key = `${given}/${String(source)}`;
        if (known[key]) return rebuild(key);
        try {
            return new Native(source as string, given);
        } catch (error) {
            const rewritten = legacyPattern(String(source));
            if (rewritten === undefined && given.indexOf('u') < 0) throw error;
            const built = new Native(
                rewritten ?? String(source),
                given.replace(/[us]/g, '')
            );
            known[key] = { source: built.source, flags: built.flags };
            return built;
        }
    } as unknown as RegExpConstructor;
    Object.getOwnPropertyNames(Native).forEach((name) => {
        if (name === 'prototype' || name === 'length' || name === 'name')
            return;
        try {
            Object.defineProperty(
                Legacy,
                name,
                Object.getOwnPropertyDescriptor(Native, name)!
            );
        } catch {
            // Non-configurable statics stay on the native constructor.
        }
    });
    (Legacy as unknown as { prototype: RegExp }).prototype = Native.prototype;
    scope.RegExp = Legacy;
}
