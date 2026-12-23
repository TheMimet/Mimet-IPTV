/**
 * Mimet watch sync: the merge rules of /api/sync, kept apart from storage so
 * they can be tested without Vercel. Wire format and client in
 * libs/shared/interfaces/src/lib/watch-sync.ts.
 */
export const ITEM_LIMIT = 500;
/** Favorites and settings are kept apart, so old positions never push them out. */
export const OTHER_LIMIT = 2400;
/** One account may write this often in a month (Hobby Blob: 2,000 writes). */
export const MONTHLY_WRITES = 1200;

const ACCOUNT = /^[a-f0-9]{64}$/;
// Positions (v:, e:), favorites (fv:, fs:, fl:), hidden categories and
// channels (hl:, hv:, hs:, hc:), reminders (r:), settings (p:name), the
// channel order (o:live), episode counts (n:<series id>) and awaited titles
// (w:m<TMDB id>, w:s<TMDB id>, w:t<name>, w:n<series id>.<season>).
const KEY =
    /^(?:(?:[ve]|f[vsl]|h[lvsc]):[A-Za-z0-9_.:-]{1,64}|r:[A-Za-z0-9_-]{1,40}\.\d{1,10}|p:[a-z]{1,16}|o:live|n:\d{1,12}|w:(?:[ms]\d{1,10}|t[a-z0-9]{1,16}|n\d{1,12}\.\d{1,3}))$/;
const POSITION = /^[ve]:/;
const OLDEST = 31 * 86400000;

export function validAccount(value) {
    return typeof value === 'string' && ACCOUNT.test(value);
}

function number(value, max) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : 0;
}

/** Only well-formed items, at most ITEM_LIMIT, stamped on the service clock. */
export function incomingItems(items, now) {
    if (!Array.isArray(items)) return [];
    const out = [];
    for (const item of items.slice(0, ITEM_LIMIT + OTHER_LIMIT)) {
        if (!item || typeof item.k !== 'string' || !KEY.test(item.k)) continue;
        const sealed =
            typeof item.m === 'string' && item.m.length <= 4000
                ? item.m
                : undefined;
        out.push({
            k: item.k,
            s: number(item.s, 1e6),
            d: number(item.d, 1e6),
            w: item.w === 1 ? 1 : 0,
            // A clock can only go back so far: a month is plenty.
            t: now - number(item.age, OLDEST),
            // The device had it before it first synced: when is not known.
            unsure: number(item.age, OLDEST) === OLDEST,
            m: sealed,
        });
    }
    return out;
}

export function emptyDoc() {
    return { v: 1, items: {}, month: '', writes: 0 };
}

export function readDoc(value) {
    const doc = emptyDoc();
    if (value && typeof value === 'object' && value.items) {
        doc.items = value.items;
        doc.month = typeof value.month === 'string' ? value.month : '';
        doc.writes = Number(value.writes) || 0;
    }
    return doc;
}

/** Newer play wins per title. Answers whether anything changed. */
export function mergeItems(doc, incoming) {
    let changed = false;
    for (const item of incoming) {
        const old = doc.items[item.k];
        if (old && (old.t >= item.t || (item.unsure && !POSITION.test(item.k))))
            continue;
        doc.items[item.k] = {
            s: item.s,
            d: item.d,
            w: item.w,
            t: item.t,
            m: item.m || (old && old.m) || undefined,
        };
        changed = true;
    }
    const all = Object.keys(doc.items);
    for (const [keys, limit] of [
        [all.filter((key) => POSITION.test(key)), ITEM_LIMIT],
        [all.filter((key) => !POSITION.test(key)), OTHER_LIMIT],
    ]) {
        if (keys.length <= limit) continue;
        keys.sort((a, b) => doc.items[b].t - doc.items[a].t);
        keys.slice(limit).forEach((key) => delete doc.items[key]);
        changed = true;
    }
    return changed;
}

/** Counts a write; false once the account used its month. */
export function takeWrite(doc, now) {
    const month = new Date(now).toISOString().slice(0, 7);
    if (doc.month !== month) {
        doc.month = month;
        doc.writes = 0;
    }
    if (doc.writes >= MONTHLY_WRITES) return false;
    doc.writes += 1;
    return true;
}

/** What goes back to a device: ages instead of times. */
export function reply(doc, now, extra = {}) {
    const items = Object.keys(doc.items).map((k) => {
        const item = doc.items[k];
        const out = {
            k,
            s: item.s,
            d: item.d,
            w: item.w,
            age: Math.max(0, now - item.t),
        };
        if (item.m) out.m = item.m;
        return out;
    });
    return { items, ...extra };
}
