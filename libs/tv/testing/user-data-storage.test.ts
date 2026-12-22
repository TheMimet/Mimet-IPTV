import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserDataStorage } from '@iptvnator/tv/data-access';
import { initialData, type UserData } from '@iptvnator/tv/util';
import { settle } from './catalog-fixtures';
import { fakeIndexedDb, type FakeIndexedDb } from './fake-idb';

const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
const full = () => new DOMException('The disk is full.', 'QuotaExceededError');
const savedActiveId = (db: FakeIndexedDb) =>
    (
        db.records('state').get(JSON.stringify('user'))?.value as
            { data: UserData } | undefined
    )?.data.activeId;

// Browsers abort a commit over the quota, or fail its request first.
for (const [how, fromRequest] of [
    ['its commit', false],
    ['its request', true],
] as const)
    test(`a save whose ${how} finds the TV full removes the stored lists and saves once more`, async (t) => {
        const db = fakeIndexedDb(t);
        let freed = 0;
        const storage = new UserDataStorage(async () => {
            freed++;
            return true;
        });
        db.hold = (transaction) => transaction.mode === 'readwrite' && !freed;
        const saving = storage.write({ ...initialData(), activeId: 'kept' });
        await until(() => db.held.length === 1);
        db.release(full(), fromRequest);
        await saving;
        assert.equal(freed, 1, 'room was made once');
        assert.equal(savedActiveId(db), 'kept', 'the change is saved');
    });

for (const [why, error, made] of [
    ['no room could be made', full(), false],
    [
        'the failure is not about space',
        new DOMException('Broken.', 'UnknownError'),
        true,
    ],
] as const)
    test(`a save still fails with its advice when ${why}`, async (t) => {
        const db = fakeIndexedDb(t);
        let freed = 0;
        const storage = new UserDataStorage(async () => {
            freed++;
            return made;
        });
        db.hold = (transaction) => transaction.mode === 'readwrite';
        const saving = storage.write({ ...initialData(), activeId: 'lost' });
        await until(() => db.held.length === 1);
        db.release(error);
        await assert.rejects(saving, /Local save failed/);
        assert.equal(freed, error.name === 'QuotaExceededError' ? 1 : 0);
        assert.equal(savedActiveId(db), undefined, 'nothing is saved');
    });

test('a save that put() refuses at once deletes no stored lists', async (t) => {
    const db = fakeIndexedDb(t);
    let freed = 0;
    const storage = new UserDataStorage(async () => {
        freed++;
        return true;
    });
    // Browsers never report a full TV this way; the e2e save failures do.
    db.throwOnPut = full();
    await assert.rejects(
        storage.write({ ...initialData(), activeId: 'lost' }),
        /Local save failed/
    );
    assert.equal(freed, 0);
});

// The owner's TV filled up until progress could not be saved mid-film.
test('a TV with no room left keeps the change in the backup store and reads it back', async (t) => {
    const db = fakeIndexedDb(t);
    const kept = new Map<string, string>();
    const previous = (globalThis as { localStorage?: unknown }).localStorage;
    Object.assign(globalThis, {
        localStorage: {
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => void kept.set(k, v),
            removeItem: (k: string) => void kept.delete(k),
        },
    });
    t.after(() => Object.assign(globalThis, { localStorage: previous }));
    const storage = new UserDataStorage(async () => false);
    db.hold = (transaction) => transaction.mode === 'readwrite';
    const saving = storage.write({ ...initialData(), activeId: 'backup' });
    await until(() => db.held.length === 1);
    db.release(full());
    await saving;
    assert.equal(savedActiveId(db), undefined, 'the database stayed full');
    assert.equal((await storage.read()).activeId, 'backup');
    // The next saves skip the full database, also much later the same day.
    const now = Date.now;
    Date.now = () => now() + 6 * 60 * 60 * 1000;
    t.after(() => (Date.now = now));
    await storage.write({ ...initialData(), activeId: 'later' });
    assert.equal(db.held.length, 0);
    assert.equal((await storage.read()).activeId, 'later');
});

// Kept search titles take most of the TV's web storage; progress comes first.
test('progress drops kept search titles when the backup store is full', async (t) => {
    const db = fakeIndexedDb(t);
    const kept = new Map<string, string>([
        ['mimet:titles:src:vod', 'x'.repeat(20000)],
        ['other', 'stays'],
    ]);
    const size = () => [...kept.values()].reduce((n, v) => n + v.length, 0);
    const previous = (globalThis as { localStorage?: unknown }).localStorage;
    Object.assign(globalThis, {
        localStorage: {
            get length() {
                return kept.size;
            },
            key: (i: number) => [...kept.keys()][i] ?? null,
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => {
                if (size() - (kept.get(k)?.length ?? 0) + v.length > 20010)
                    throw new DOMException('full', 'QuotaExceededError');
                kept.set(k, v);
            },
            removeItem: (k: string) => void kept.delete(k),
        },
    });
    t.after(() => Object.assign(globalThis, { localStorage: previous }));
    const storage = new UserDataStorage(async () => false);
    db.hold = (transaction) => transaction.mode === 'readwrite';
    const saving = storage.write({ ...initialData(), activeId: 'film' });
    await until(() => db.held.length === 1);
    db.release(full());
    await saving;
    assert.equal(kept.has('mimet:titles:src:vod'), false);
    assert.equal(kept.get('other'), 'stays');
    assert.equal((await storage.read()).activeId, 'film');
});
