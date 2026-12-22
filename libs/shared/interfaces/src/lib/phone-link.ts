/**
 * "Enter it on your phone" link: a TV or PC shows a short code (and a QR
 * code); the phone page encrypts the source details with a key derived from
 * that code and drops them on a public relay topic that is also derived from
 * the code. The relay only ever sees ciphertext.
 *
 * Plain ES2015 on purpose: this file runs on the LG TV (Chromium 53), in the
 * Angular app and in the standalone phone page.
 */

// Mehmet's own domain: Turkish mobile operators reset connections to
// *.vercel.app (2026-12-22). mimet-baglan.vercel.app still serves the same.
export const PHONE_LINK_PAGE = 'https://baglan.mimet.uk';
export const PHONE_LINK_RELAY = 'https://ntfy.sh';
/** How long a code stays valid on the receiving screen. */
export const PHONE_LINK_TTL_MS = 15 * 60 * 1000;

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const KEY_ROUNDS = 1000;

export interface PhoneLinkSource {
    provider: 'xtream' | 'm3u';
    name: string;
    url: string;
    username?: string;
    password?: string;
}

export interface PhoneLinkKeys {
    code: string;
    topic: string;
    ackTopic: string;
    key: Uint8Array;
}

// ---------------------------------------------------------------- SHA-256

const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(data: Uint8Array): Uint8Array {
    const h = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
        0x1f83d9ab, 0x5be0cd19,
    ]);
    const bitLength = data.length * 8;
    const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
    view.setUint32(padded.length - 4, bitLength >>> 0);
    const w = new Uint32Array(64);
    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15];
            const b = w[i - 2];
            const s0 =
                ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
            const s1 =
                ((b >>> 17) | (b << 15)) ^
                ((b >>> 19) | (b << 13)) ^
                (b >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
        }
        let a = h[0],
            b = h[1],
            c = h[2],
            d = h[3],
            e = h[4],
            f = h[5],
            g = h[6],
            hh = h[7];
        for (let i = 0; i < 64; i++) {
            const S1 =
                ((e >>> 6) | (e << 26)) ^
                ((e >>> 11) | (e << 21)) ^
                ((e >>> 25) | (e << 7));
            const ch = (e & f) ^ (~e & g);
            const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
            const S0 =
                ((a >>> 2) | (a << 30)) ^
                ((a >>> 13) | (a << 19)) ^
                ((a >>> 22) | (a << 10));
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) | 0;
            hh = g;
            g = f;
            f = e;
            e = (d + t1) | 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) | 0;
        }
        h[0] += a;
        h[1] += b;
        h[2] += c;
        h[3] += d;
        h[4] += e;
        h[5] += f;
        h[6] += g;
        h[7] += hh;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i]);
    return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
    let length = 0;
    for (const part of parts) length += part.length;
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
    const block = new Uint8Array(64);
    block.set(key.length > 64 ? sha256(key) : key);
    const inner = new Uint8Array(64);
    const outer = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
        inner[i] = block[i] ^ 0x36;
        outer[i] = block[i] ^ 0x5c;
    }
    return sha256(concat(outer, sha256(concat(inner, data))));
}

// ---------------------------------------------------------------- encoding

function utf8(text: string): Uint8Array {
    const escaped = unescape(encodeURIComponent(text));
    const out = new Uint8Array(escaped.length);
    for (let i = 0; i < escaped.length; i++) out[i] = escaped.charCodeAt(i);
    return out;
}

function fromUtf8(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i++)
        binary += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(binary));
}

function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i++)
        binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}

function hex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i++)
        out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out;
}

function randomBytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    crypto.getRandomValues(out);
    return out;
}

// ---------------------------------------------------------------- codes

export function newPhoneLinkCode(): string {
    const bytes = randomBytes(CODE_LENGTH * 2);
    let code = '';
    for (let i = 0; code.length < CODE_LENGTH && i < bytes.length; i++) {
        // 248 = 8 * 31: rejection keeps every letter equally likely.
        if (bytes[i] < 248) code += CODE_ALPHABET[bytes[i] % 31];
    }
    return code.length === CODE_LENGTH ? code : newPhoneLinkCode();
}

/** Accepts what people type: lower case, spaces, dashes, O for 0 etc. */
export function normalizePhoneLinkCode(input: string): string | null {
    const code = String(input || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .replace(/O/g, '0')
        .replace(/[IL]/g, '1');
    if (code.length !== CODE_LENGTH) return null;
    for (let i = 0; i < code.length; i++)
        if (CODE_ALPHABET.indexOf(code[i]) < 0) return null;
    return code;
}

export function formatPhoneLinkCode(code: string): string {
    return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function phoneLinkUrl(code: string): string {
    return `${PHONE_LINK_PAGE}/#${code}`;
}

export function phoneLinkKeys(code: string): PhoneLinkKeys {
    let key = utf8(`mimet-link-key:${code}`);
    for (let i = 0; i < KEY_ROUNDS; i++) key = sha256(key);
    const topic = `mimet_${hex(sha256(utf8(`mimet-link-topic:${code}`))).slice(0, 32)}`;
    return { code, topic, ackTopic: `${topic}_ok`, key };
}

// ---------------------------------------------------------------- sealing

function keystream(key: Uint8Array, nonce: Uint8Array, length: number) {
    const out = new Uint8Array(length);
    const counter = new Uint8Array(4);
    for (let block = 0; block * 32 < length; block++) {
        new DataView(counter.buffer).setUint32(0, block);
        const chunk = sha256(concat(key, nonce, counter));
        for (let i = 0; i < 32 && block * 32 + i < length; i++)
            out[block * 32 + i] = chunk[i];
    }
    return out;
}

function subKeys(key: Uint8Array) {
    return {
        enc: hmacSha256(key, utf8('enc')),
        mac: hmacSha256(key, utf8('mac')),
    };
}

export function sealPhoneLink(key: Uint8Array, value: unknown): string {
    const { enc, mac } = subKeys(key);
    const nonce = randomBytes(16);
    const plain = utf8(JSON.stringify(value));
    const stream = keystream(enc, nonce, plain.length);
    const cipher = new Uint8Array(plain.length);
    for (let i = 0; i < plain.length; i++) cipher[i] = plain[i] ^ stream[i];
    const tag = hmacSha256(mac, concat(nonce, cipher)).subarray(0, 16);
    return `m1.${toBase64(concat(nonce, cipher, tag))}`;
}

export function openPhoneLink(key: Uint8Array, sealed: string): unknown {
    if (typeof sealed !== 'string' || sealed.indexOf('m1.') !== 0)
        return undefined;
    let bytes: Uint8Array;
    try {
        bytes = fromBase64(sealed.slice(3));
    } catch {
        return undefined;
    }
    if (bytes.length < 33) return undefined;
    const { enc, mac } = subKeys(key);
    const nonce = bytes.subarray(0, 16);
    const cipher = bytes.subarray(16, bytes.length - 16);
    const tag = bytes.subarray(bytes.length - 16);
    const expected = hmacSha256(mac, concat(nonce, cipher));
    let diff = 0;
    for (let i = 0; i < 16; i++) diff |= expected[i] ^ tag[i];
    if (diff) return undefined;
    const stream = keystream(enc, nonce, cipher.length);
    const plain = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i++) plain[i] = cipher[i] ^ stream[i];
    try {
        return JSON.parse(fromUtf8(plain));
    } catch {
        return undefined;
    }
}

/** Validates what came out of a sealed message; never trust its shape. */
export function parsePhoneLinkSource(value: unknown): PhoneLinkSource | null {
    if (!value || typeof value !== 'object') return null;
    const raw = (value as { source?: unknown }).source as Record<
        string,
        unknown
    >;
    if (!raw || typeof raw !== 'object') return null;
    const text = (key: string, max: number) => {
        const field = raw[key];
        return typeof field === 'string' && field.length <= max
            ? field.trim()
            : '';
    };
    const provider = raw['provider'];
    if (provider !== 'xtream' && provider !== 'm3u') return null;
    const url = text('url', 4096);
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return null;
    const source: PhoneLinkSource = {
        provider,
        name: text('name', 100) || hostName(url),
        url,
    };
    if (provider === 'xtream') {
        source.username = text('username', 512);
        source.password = text('password', 512);
        if (!source.username || !source.password) return null;
    }
    return source;
}

function hostName(url: string): string {
    const match = /^https?:\/\/([^/:?#]+)/i.exec(url);
    return match ? match[1] : 'IPTV';
}

// ---------------------------------------------------------------- relay

export interface PhoneLinkMessage {
    id: string;
    message: string;
}

/** Posts a message; answers the relay's own clock time (seconds) for it. */
export async function publishPhoneLink(
    topic: string,
    body: string,
    relay = PHONE_LINK_RELAY
): Promise<number | undefined> {
    const response = await fetch(`${relay}/${topic}`, {
        method: 'POST',
        body,
    });
    if (!response.ok) throw new Error(`Relay answered ${response.status}`);
    try {
        const time = JSON.parse(await response.text()).time;
        return typeof time === 'number' ? time : undefined;
    } catch {
        return undefined;
    }
}

/** One poll: messages after `since` (a message id, or a duration like 15m). */
export async function pollPhoneLink(
    topic: string,
    since: string,
    relay = PHONE_LINK_RELAY
): Promise<PhoneLinkMessage[]> {
    const response = await fetch(
        `${relay}/${topic}/json?poll=1&since=${encodeURIComponent(since)}`
    );
    if (!response.ok) throw new Error(`Relay answered ${response.status}`);
    const text = await response.text();
    const out: PhoneLinkMessage[] = [];
    for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
            const event = JSON.parse(line);
            if (event && event.event === 'message' && event.id)
                out.push({
                    id: String(event.id),
                    message: String(event.message || ''),
                });
        } catch {
            // ignore a broken line
        }
    }
    return out;
}

/** First valid source sealed for `keys` in a batch of relay messages. */
export function sourceFromMessages(
    keys: PhoneLinkKeys,
    messages: PhoneLinkMessage[]
): PhoneLinkSource | null {
    for (let i = messages.length - 1; i >= 0; i--) {
        const source = parsePhoneLinkSource(
            openPhoneLink(keys.key, messages[i].message)
        );
        if (source) return source;
    }
    return null;
}
