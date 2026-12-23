const mockStore = new Map<string, unknown>();
jest.mock('./store.service', () => ({
    EMBEDDED_MPV_AUTO_RECONNECT: 'reconnect',
    EMBEDDED_MPV_EXTRA_OPTIONS: 'extra',
    MIMET_NIGHT_MODE: 'night',
    MIMET_PICTURE_BOOST: 'boost',
    store: {
        get: (key: string, fallback: unknown) =>
            mockStore.has(key) ? mockStore.get(key) : fallback,
    },
}));

import {
    MIMET_LIVE_REWIND_OPTIONS,
    readEmbeddedMpvSessionOptions,
} from './embedded-mpv-session-options';

describe('embedded MPV session options', () => {
    beforeEach(() => mockStore.clear());

    it('keeps a few minutes of a live channel, not of a film', () => {
        expect(readEmbeddedMpvSessionOptions(true).extraOptions).toEqual(
            expect.arrayContaining([...MIMET_LIVE_REWIND_OPTIONS])
        );
        expect(
            readEmbeddedMpvSessionOptions().extraOptions.some((line) =>
                line.startsWith('demuxer-max')
            )
        ).toBe(false);
    });

    it('leaves a size the viewer set', () => {
        mockStore.set('extra', 'demuxer-max-bytes=32MiB');
        const { extraOptions } = readEmbeddedMpvSessionOptions(true);
        expect(
            extraOptions.filter((line) => line.startsWith('demuxer-max-bytes='))
        ).toEqual(['demuxer-max-bytes=32MiB']);
    });
});
