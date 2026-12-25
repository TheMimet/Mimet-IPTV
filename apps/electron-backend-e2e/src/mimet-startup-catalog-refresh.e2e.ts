import type { Page } from '@playwright/test';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';

const FRESH_SERIES = {
    series_id: 990001,
    name: 'Yepyeni Dizi',
    cover: '',
    rating: '8',
    last_modified: String(Math.floor(Date.now() / 1000)),
};

/** The mock provider, which starts to offer one more series when told to. */
async function startGrowingProvider() {
    let grown = false;
    let seriesRequests = 0;
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => (release = done));
    const server = createServer(async (request, response) => {
        const reply = await fetch(xtreamMockServer + request.url);
        let body = Buffer.from(await reply.arrayBuffer());
        if (
            request.url?.includes('action=get_series&') ||
            request.url?.endsWith('action=get_series')
        ) {
            seriesRequests++;
            const list = JSON.parse(body.toString()) as Array<{
                category_id: string;
            }>;
            if (grown) await released;
            if (grown)
                list.push({
                    ...FRESH_SERIES,
                    category_id: list[0].category_id,
                } as never);
            body = Buffer.from(JSON.stringify(list));
        }
        response.writeHead(reply.status, {
            'content-type':
                reply.headers.get('content-type') ?? 'application/json',
        });
        response.end(body);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        /** Offers the new series, but answers only after `release`. */
        grow: () => (grown = true),
        release: () => release(),
        seriesRequests: () => seriesRequests,
        close: () => server.close(),
    };
}

const savedSeries = (page: Page, playlistId: string) =>
    page.evaluate(async (id) => {
        const api = (window as unknown as { electron: ElectronBridgeApi })
            .electron;
        return (await api.dbGetContent(id, 'series')).map((row) => ({
            id: row.id,
            title: row.title,
        }));
    }, playlistId);

test('shows a series the provider added since the last start', async ({
    dataDir,
    request,
}) => {
    test.slow();
    await resetMockServers(request, ['xtream']);
    const provider = await startGrowingProvider();
    let app = await launchElectronApp(dataDir);
    try {
        await addXtreamPortal(app.mainWindow, { serverUrl: provider.url });
        await waitForXtreamCatalog(app.mainWindow);
        const playlistId = app.mainWindow
            .url()
            .match(/\/workspace\/xtreams\/([^/?]+)/)?.[1] as string;
        const before = await savedSeries(app.mainWindow, playlistId);
        expect(before.length).toBeGreaterThan(0);

        provider.grow();
        const requests = provider.seriesRequests();
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        // The new series must appear in a list that is already open.
        await page
            .getByRole('navigation')
            .getByText('Diziler', { exact: true })
            .click();
        await page.waitForURL(/\/series/);
        await expect(page.getByText(`${before.length} öğe`)).toBeVisible();
        await expect(page.getByText(FRESH_SERIES.name)).toHaveCount(0);

        provider.release();
        await expect(page.getByText(FRESH_SERIES.name).first()).toBeVisible({
            timeout: 30_000,
        });
        await expect(page.getByText(`${before.length + 1} öğe`)).toBeVisible();
        expect(provider.seriesRequests()).toBe(requests + 1);
        await page.screenshot({
            path: test.info().outputPath('new-series.png'),
        });

        const after = await savedSeries(page, playlistId);
        expect(after).toEqual(expect.arrayContaining(before));
        expect(after).toHaveLength(before.length + 1);
    } finally {
        await closeElectronApp(app);
        provider.close();
    }
});
