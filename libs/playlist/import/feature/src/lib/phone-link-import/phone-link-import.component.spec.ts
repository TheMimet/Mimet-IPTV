import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    normalizePhoneLinkCode,
    phoneLinkKeys,
    sealPhoneLink,
} from '@iptvnator/shared/interfaces';
import {
    PhoneLinkImportComponent,
    phoneLinkCandidate,
} from './phone-link-import.component';

jest.mock('qrcode', () => ({
    __esModule: true,
    default: {
        toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,'),
    },
}));

describe('PhoneLinkImportComponent', () => {
    const realFetch = global.fetch;
    afterEach(() => {
        global.fetch = realFetch;
        jest.useRealTimers();
    });

    it('maps relay sources to the form candidates', () => {
        expect(
            phoneLinkCandidate({
                provider: 'xtream',
                name: 'Home',
                url: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
            })
        ).toEqual({
            kind: 'xtream',
            confidence: 'high',
            suggestedTitle: 'Home',
            serverUrl: 'http://tv.example.com:8080',
            username: 'alice',
            password: 's3cret',
        });
        expect(
            phoneLinkCandidate({
                provider: 'm3u',
                name: 'List',
                url: 'http://lists.example.com/a.m3u',
            }).kind
        ).toBe('m3u-url');
    });

    const reply = (body: string) => ({
        ok: true,
        status: 200,
        text: async () => body,
    });

    it('emits the source sealed for its code and acknowledges it', async () => {
        jest.useFakeTimers();
        const posts: string[] = [];
        let sealed = '';
        global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === 'POST') {
                posts.push(String(init.body));
                return reply('{}');
            }
            const body = sealed
                ? JSON.stringify({
                      id: 'm1',
                      event: 'message',
                      message: sealed,
                  })
                : '';
            return reply(body);
        }) as unknown as typeof fetch;
        TestBed.configureTestingModule({
            imports: [PhoneLinkImportComponent, TranslateModule.forRoot()],
            providers: [provideNoopAnimations()],
        });
        const fixture = TestBed.createComponent(PhoneLinkImportComponent);
        const component = fixture.componentInstance;
        const received: unknown[] = [];
        component.received.subscribe((value) => received.push(value));
        fixture.detectChanges();

        const code = normalizePhoneLinkCode(component.code())!;
        expect(component.link()).toContain(`#${code}`);
        const keys = phoneLinkKeys(code);
        sealed = sealPhoneLink(keys.key, {
            v: 1,
            source: {
                provider: 'xtream',
                name: 'Home',
                url: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
            },
        });
        await jest.advanceTimersByTimeAsync(1600);

        expect(received).toEqual([
            expect.objectContaining({ kind: 'xtream', username: 'alice' }),
        ]);
        expect(posts).toEqual(['received']);
        fixture.destroy();
    });
});
