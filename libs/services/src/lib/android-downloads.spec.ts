import {
    androidDownloads,
    isAndroidApp,
    setAndroidDownloadResume,
} from './android-downloads';

describe('Android downloads bridge', () => {
    const item = {
        id: 7,
        playlistId: 'p',
        xtreamId: 70,
        contentType: 'episode',
        title: 'Bölüm 1',
        filePath: '/files/Bölüm 1 [7].mkv',
        fileAvailability: 'available',
        status: 'completed',
    };
    let sent: unknown[][];

    beforeEach(() => {
        sent = [];
        Object.assign(window, {
            TvShell: {
                postMessage: (message: string) => {
                    const [command, id, method] = JSON.parse(message);
                    sent.push(JSON.parse(message));
                    if (command !== 'mimet.downloads') return;
                    const result =
                        method === 'list'
                            ? { items: [item] }
                            : { success: true, wifiOnly: false };
                    window.dispatchEvent(
                        new CustomEvent('iptvnator:android-downloads-answer', {
                            detail: { id, result },
                        })
                    );
                },
            },
        });
    });

    afterEach(() => {
        delete (window as { TvShell?: unknown }).TvShell;
    });

    it('belongs to the page the app serves itself', () => {
        // The test page is localhost, like a page of another server.
        expect(isAndroidApp()).toBe(false);
    });

    it('starts without a folder and reads the choices', async () => {
        await androidDownloads.downloadsStart({
            downloadFolder: 'phone',
            title: 'Film',
        } as never);
        expect(sent[0].slice(2)).toEqual(['start', { title: 'Film' }]);
        expect(await androidDownloads.wifiOnly(false)).toBe(false);
        expect(sent[1].slice(2)).toEqual(['wifiOnly', false]);
        expect(await androidDownloads.downloadsGetList('other')).toEqual([]);
    });

    it('plays a file by its number from where it was left', async () => {
        setAndroidDownloadResume(async () => 90);
        expect(await androidDownloads.downloadsPlayFile(item.filePath)).toEqual(
            { success: true }
        );
        const [command, , request] = sent[sent.length - 1];
        expect(command).toBe('playNative');
        expect(request).toMatchObject({
            download: 7,
            startTime: 90,
            episode: true,
            checkpoint: { playlistId: 'p', contentXtreamId: 70 },
        });
        expect(JSON.stringify(request)).not.toContain('/files/');
        expect(
            await androidDownloads.downloadsPlayFile('/elsewhere')
        ).toMatchObject({ success: false });
    });
});
