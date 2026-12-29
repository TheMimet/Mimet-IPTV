import { listenOnAndroid, spokenSearch } from './android-voice';

describe('spokenSearch', () => {
    it.each([
        ['Son Durak', { q: 'Son Durak' }],
        ['Son Durak filmini aç', { q: 'Son Durak', kind: 'movie' }],
        ['Dağ Yolu dizisi', { q: 'Dağ Yolu', kind: 'series' }],
        ['KARADAYI DİZİSİNİ İZLE.', { q: 'KARADAYI', kind: 'series' }],
        ['inception  ara', { q: 'inception' }],
        // Titles that end or consist of such words.
        ['Dizi', { q: 'Dizi' }],
        ['Bul', { q: 'Bul' }],
        ['Kara Para', { q: 'Kara Para' }],
        ['  ', { q: '' }],
    ])('%s', (text, expected) => {
        expect(spokenSearch(text)).toEqual(expected);
    });
});

describe('listenOnAndroid', () => {
    const sent: unknown[][] = [];
    const answer = (detail: unknown) =>
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-voice', { detail })
        );

    beforeEach(() => {
        sent.length = 0;
        Object.assign(window, {
            TvShell: {
                postMessage: (message: string) =>
                    sent.push(JSON.parse(message)),
            },
        });
    });
    afterEach(() => {
        delete (window as { TvShell?: unknown }).TvShell;
    });

    it('asks in the app language and resolves with what was heard', async () => {
        const heard = listenOnAndroid('tr', 'Adını söyle');
        expect(sent).toEqual([['mimet.voice', 'tr-TR', 'Adını söyle']]);
        answer({ text: 'Ezel', error: '' });
        await expect(heard).resolves.toEqual({ text: 'Ezel', error: '' });
    });

    it('a second try ends the first, whose answer got lost', async () => {
        const first = listenOnAndroid('tr', '');
        const second = listenOnAndroid('tr', '');
        await expect(first).resolves.toEqual({ text: '', error: 'cancelled' });
        answer({ text: 'Ezel', error: '' });
        await expect(second).resolves.toEqual({ text: 'Ezel', error: '' });
    });
});
