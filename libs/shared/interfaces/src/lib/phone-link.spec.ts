import { createHash } from 'node:crypto';
import {
    hmacSha256,
    newPhoneLinkCode,
    normalizePhoneLinkCode,
    openPhoneLink,
    parsePhoneLinkSource,
    phoneLinkKeys,
    sealPhoneLink,
    sha256,
    sourceFromMessages,
} from './phone-link';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));
const hex = (value: Uint8Array) => Buffer.from(value).toString('hex');

describe('phone link', () => {
    it('matches node sha256 and hmac for many lengths', () => {
        for (const length of [0, 1, 55, 56, 63, 64, 65, 200]) {
            const text = 'é'.repeat(length);
            expect(hex(sha256(bytes(text)))).toBe(
                createHash('sha256').update(text).digest('hex')
            );
        }
        expect(hex(hmacSha256(bytes('k'.repeat(80)), bytes('data')))).toBe(
            require('node:crypto')
                .createHmac('sha256', 'k'.repeat(80))
                .update('data')
                .digest('hex')
        );
    });

    it('makes typeable codes and forgives typing', () => {
        const code = newPhoneLinkCode();
        expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
        expect(
            normalizePhoneLinkCode(
                ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `
            )
        ).toBe(code);
        expect(normalizePhoneLinkCode('ABC')).toBeNull();
        expect(normalizePhoneLinkCode('AB0D-EFGH')).toBeNull();
    });

    it('round-trips a source and rejects tampering or a wrong code', () => {
        const keys = phoneLinkKeys('ABCDEFGH');
        const source = {
            provider: 'xtream',
            name: 'Ev TV ğüşİ',
            url: 'http://tv.example.com:8080',
            username: 'alice',
            password: 's3cret',
        };
        const sealed = sealPhoneLink(keys.key, { v: 1, source });
        expect(sealed).not.toContain('alice');
        expect(parsePhoneLinkSource(openPhoneLink(keys.key, sealed))).toEqual(
            source
        );
        expect(
            openPhoneLink(phoneLinkKeys('ABCDEFGJ').key, sealed)
        ).toBeUndefined();
        const flipped =
            sealed.slice(0, 20) +
            (sealed[20] === 'A' ? 'B' : 'A') +
            sealed.slice(21);
        expect(openPhoneLink(keys.key, flipped)).toBeUndefined();
        expect(
            sourceFromMessages(keys, [
                { id: '1', message: 'spam' },
                { id: '2', message: sealed },
            ])
        ).toEqual(source);
        expect(keys.topic).toMatch(/^mimet_[0-9a-f]{32}$/);
    });

    it('validates the sealed shape', () => {
        expect(
            parsePhoneLinkSource({
                source: {
                    provider: 'xtream',
                    url: 'http://a.example',
                    username: 'u',
                },
            })
        ).toBeNull();
        expect(
            parsePhoneLinkSource({
                source: { provider: 'm3u', url: 'ftp://a' },
            })
        ).toBeNull();
        expect(
            parsePhoneLinkSource({
                source: { provider: 'm3u', url: 'http://a.example/list.m3u' },
            })
        ).toEqual({
            provider: 'm3u',
            name: 'a.example',
            url: 'http://a.example/list.m3u',
        });
    });
});
