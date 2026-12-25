import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const cases = [
    'an-unfinished-import-is-left-alone',
    'new-series-is-added',
    'new-category-is-added-with-its-lock',
    'known-rows-keep-their-ids',
    'changed-title-and-date-are-updated',
    'empty-provider-fields-keep-saved-values',
    'nothing-is-deleted',
    'favorite-and-hidden-category-stay',
    'search-finds-new-and-renamed-titles',
    'a-second-merge-writes-nothing',
    'films-stay-untouched-by-series',
] as const;

/** Runs against real SQLite, in a process of its own like the DB worker. */
describe('merging new titles into a saved Xtream catalog', () => {
    let results: Record<string, boolean>;

    beforeAll(() => {
        const directory = mkdtempSync(join(tmpdir(), 'catalog-merge-'));
        const url = (path: string) =>
            JSON.stringify(pathToFileURL(resolve(path)).href);
        const script = `
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const { __databaseConnectionTestHooks: hooks } = await import(${url('libs/shared/database/src/lib/connection.ts')});
            const { saveCategories, getAllCategories, updateCategoryVisibility } = await import(${url(resolve(__dirname, 'category.operations.ts'))});
            const { saveContent } = await import(${url(resolve(__dirname, 'content.operations.ts'))});
            const { setAppState } = await import(${url(resolve(__dirname, 'playlist.operations.ts'))});
            const { mergeXtreamCatalog } = await import(${url(resolve(__dirname, 'xtream-catalog-merge.ts'))});
            const sqlite = new Database(${JSON.stringify(join(directory, 'fixture.db'))});
            sqlite.pragma('foreign_keys = ON');
            hooks.createTables(sqlite);
            await hooks.runMigrations(sqlite);
            const db = drizzle(sqlite, { schema });
            const results = {};
            const rows = () => sqlite.prepare("SELECT * FROM content WHERE type = 'series' ORDER BY xtream_id").all();
            const row = (id) => rows().find((item) => item.xtream_id === id);
            const cat = (id, name) => ({ category_id: String(id), category_name: name });
            const series = (id, name, day, category = 1, cover = 'c' + id) =>
                ({ series_id: id, name, category_id: String(category), last_modified: day ? String(1700000000 + day * 86400) : '', cover, rating: '7' });

            db.insert(schema.playlists).values({ id: 'p', name: 'Source', type: 'xtream' }).run();
            await saveCategories(db, 'p', [cat(1, 'Drama'), cat(2, 'Hidden')], 'series');
            await saveCategories(db, 'p', [cat(1, 'Films')], 'movies');
            await saveContent(db, 'p', [series(10, 'Old one', 1), series(11, 'Old two', 2), series(12, 'Gone later', 3, 2)], 'series');
            await saveContent(db, 'p', [{ stream_id: 10, name: 'Film', category_id: '1' }], 'movie');
            const hiddenId = (await getAllCategories(db, 'p', 'series')).find((c) => c.xtream_id === 2).id;
            await updateCategoryVisibility(db, [hiddenId], true, true);
            const old = row(10);
            sqlite.prepare("INSERT INTO favorites (content_id, playlist_id, type, xtream_id, title) VALUES (?, 'p', 'series', 10, 'Old one')").run(old.id);

            const categories = [cat(1, 'Drama 2026'), cat(2, 'Hidden'), cat(3, 'New shelf')];
            const next = [series(10, 'Old one', 9), series(11, 'Old two renamed', 0, 1, ''), series(20, 'Brand new', 10), series(21, 'Shelf show', 10, 3)];
            const early = await mergeXtreamCatalog(db, 'p', 'series', categories, next, [3]);
            results['an-unfinished-import-is-left-alone'] = early.skipped === true && rows().length === 3;

            await setAppState(db, 'xtream-import-status:p:series', 'completed');
            const film = JSON.stringify(sqlite.prepare("SELECT * FROM content WHERE type = 'movie'").all());
            const merged = await mergeXtreamCatalog(db, 'p', 'series', categories, next, [3]);
            const cats = await getAllCategories(db, 'p', 'series');
            const shelf = cats.find((c) => c.xtream_id === 3);
            results['new-series-is-added'] = merged.added === 2 && row(20)?.title === 'Brand new';
            results['new-category-is-added-with-its-lock'] = shelf?.locked === true && shelf.hidden === false && row(21)?.category_id === shelf.id;
            results['known-rows-keep-their-ids'] = row(10).id === old.id && cats.find((c) => c.xtream_id === 1).name === 'Drama 2026';
            results['changed-title-and-date-are-updated'] = row(10).added === String(1700000000 + 9 * 86400) && row(11).title === 'Old two renamed';
            results['empty-provider-fields-keep-saved-values'] = row(11).added === String(1700000000 + 2 * 86400) && row(11).poster_url === 'c11';
            results['nothing-is-deleted'] = !!row(12);
            results['favorite-and-hidden-category-stay'] = sqlite.prepare('SELECT content_id FROM favorites').get()?.content_id === old.id && cats.find((c) => c.xtream_id === 2).hidden === true;
            const found = (term) => sqlite.prepare('SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ?').all('"' + term + '"').map((r) => r.rowid);
            results['search-finds-new-and-renamed-titles'] = found('Brand new').includes(row(20).id) && found('renamed').includes(row(11).id);
            results['films-stay-untouched-by-series'] = film === JSON.stringify(sqlite.prepare("SELECT * FROM content WHERE type = 'movie'").all());
            const writes = sqlite.prepare('SELECT total_changes() AS n');
            const before = writes.get().n;
            const again = await mergeXtreamCatalog(db, 'p', 'series', categories, next, [3]);
            results['a-second-merge-writes-nothing'] = again.added === 0 && writes.get().n === before;
            sqlite.close();
            console.log(JSON.stringify(results));
        `;
        try {
            results = JSON.parse(
                execFileSync(
                    process.execPath,
                    [
                        '--import',
                        'tsx',
                        '--input-type=module',
                        '--eval',
                        script,
                    ],
                    {
                        cwd: process.cwd(),
                        encoding: 'utf8',
                        env: {
                            ...process.env,
                            TSX_TSCONFIG_PATH: resolve(
                                process.cwd(),
                                'tsconfig.base.json'
                            ),
                        },
                    }
                )
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it.each(cases)('%s', (name) => {
        expect(results[name]).toBe(true);
    });
});
