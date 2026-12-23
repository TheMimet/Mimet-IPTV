import {
    androidWidgetPage,
    sendAndroidWidget,
    type AndroidWidgetEntry,
} from './android-widget';

describe('Android home screen widget', () => {
    let sent: unknown[][];
    const entry = (id: string): AndroidWidgetEntry => ({
        id,
        title: `Başlık ${id}`,
        image: 'https://images.example/a.jpg',
        progress: 41.6,
        link: ['/workspace', 'xtreams', 'p', 'vod', '3', id],
        state: { play: id },
    });

    beforeEach(() => {
        sent = [];
        localStorage.clear();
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

    it('hands over what fits and opens the page behind a tap', () => {
        sendAndroidWidget(localStorage, ['1', '2', '3'].map(entry), [
            { ...entry('live:5'), image: 'data:image/png;base64,xx' },
        ]);
        const [name, content] = sent[0] as [
            string,
            Record<string, Record<string, unknown>[]>,
        ];
        expect(name).toBe('mimet.widget');
        expect(content['resume']).toHaveLength(2);
        expect(content['resume'][0]).toEqual({
            title: 'Başlık 1',
            detail: '',
            image: 'https://images.example/a.jpg',
            progress: 42,
            open: '/workspace/widget?id=1',
        });
        expect(content['channels'][0]['image']).toBe('');
        expect(
            androidWidgetPage(
                localStorage,
                String(content['channels'][0]['open'])
            )
        ).toEqual({
            link: ['/workspace', 'xtreams', 'p', 'vod', '3', 'live:5'],
            state: { play: 'live:5' },
        });
    });

    it('opens the start screen when the entry is gone', () => {
        expect(
            androidWidgetPage(localStorage, '/workspace/widget?id=9')
        ).toEqual({ link: ['/workspace'] });
        expect(androidWidgetPage(localStorage, '/workspace/downloads')).toBe(
            null
        );
    });

    it('keeps the old widget when the pages cannot be stored', () => {
        const full = {
            getItem: () => null,
            setItem: () => {
                throw new Error('full');
            },
        };
        sendAndroidWidget(full, [entry('1')], []);
        expect(sent).toHaveLength(0);
    });
});
