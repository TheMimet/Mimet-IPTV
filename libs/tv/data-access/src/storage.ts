import { initialData, hydrateUserData, UserData } from '@iptvnator/tv/util';
import { freeStoredCatalogs } from './catalog-store';
import { storageEstimate } from './storage-estimate';
import { tvLog } from './tv-log';
/**
 * Mimet: when the TV's database is full even after the lists are gone, the
 * data goes to localStorage, which has room of its own, so progress is
 * never lost and no "free TV storage" message interrupts a film.
 */
const FALLBACK_KEY = 'mimet:user-data-fallback';
import { dropSearchTitles } from './xtream-titles';
/** After the database was full, try it again only this much later. */
const FULL_RETRY_MS = 10 * 60 * 1000;
const spaceText = (e?: { usage: number; quota: number }) =>
    e
        ? `Space used ${(e.usage / 1048576).toFixed(1)} MB of ${(e.quota / 1048576).toFixed(1)} MB`
        : 'Space used: not reported';
type Saved = { version: number; data: UserData; savedAt?: number };
function readFallback(): Saved | undefined {
    try {
        const raw = localStorage.getItem(FALLBACK_KEY);
        return raw ? (JSON.parse(raw) as Saved) : undefined;
    } catch {
        return undefined;
    }
}
function writeFallback(data: UserData) {
    const value = JSON.stringify({
        version: VERSION,
        data,
        savedAt: Date.now(),
    });
    try {
        localStorage.setItem(FALLBACK_KEY, value);
        return true;
    } catch {
        // Progress comes before kept search titles: drop those and retry.
        if (!dropSearchTitles()) return false;
        try {
            localStorage.setItem(FALLBACK_KEY, value);
            return true;
        } catch {
            return false;
        }
    }
}
function dropFallback() {
    try {
        localStorage.removeItem(FALLBACK_KEY);
    } catch {
        // Nothing to drop.
    }
}
const DATABASE = 'iptvnator-tv-user-data';
const VERSION = 1;
const saveFailed = () =>
    new Error(
        'Local save failed. Free TV storage and retry; this change was not saved.'
    );
export class UserDataStorage {
    private db?: IDBDatabase;
    /** When the database was last found full. */
    private fullAt = 0;
    private measured = false;
    /**
     * `makeRoom` frees space that can be filled again, the stored lists, when a
     * save finds the TV full; it answers whether it freed any.
     */
    constructor(
        private makeRoom: () => Promise<boolean> = freeStoredCatalogs
    ) {}
    async open(): Promise<void> {
        this.db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(DATABASE, VERSION);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('state');
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () =>
                reject(new Error('Local TV storage could not be opened.'));
            request.onblocked = () =>
                reject(
                    new Error(
                        'Close other Mimet-IPTV TV windows to upgrade local storage.'
                    )
                );
        });
        if (!this.measured) {
            this.measured = true;
            void storageEstimate().then((e) =>
                tvLog().info('storage', spaceText(e))
            );
        }
        this.db.onversionchange = () => {
            this.db?.close();
            this.db = undefined;
        };
    }
    async read(): Promise<UserData> {
        if (!this.db) await this.open();
        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction('state', 'readonly');
            const request = transaction.objectStore('state').get('user');
            transaction.oncomplete = () => {
                let saved = request.result as Saved | undefined;
                const fallback = readFallback();
                if (
                    fallback?.version === VERSION &&
                    (!saved || (saved.savedAt ?? 0) < (fallback.savedAt ?? 0))
                )
                    saved = fallback;
                if (saved && saved.version !== VERSION) {
                    reject(new Error('Unsupported TV data version.'));
                    return;
                }
                resolve(saved ? hydrateUserData(saved.data) : initialData());
            };
            transaction.onerror = transaction.onabort = () =>
                reject(new Error('Local TV data could not be read.'));
        });
    }
    async write(data: UserData): Promise<void> {
        // A full database is not asked again every ten seconds.
        if (Date.now() - this.fullAt < FULL_RETRY_MS && writeFallback(data))
            return;
        try {
            await this.put(data);
            if (this.fullAt) {
                this.fullAt = 0;
                dropFallback();
            }
        } catch (error) {
            // Sources, settings and progress come before lists, which the
            // TV can download again. Browsers report a full TV only when the
            // save aborts, never as an exception of put().
            if ((error as Error | null)?.name !== 'QuotaExceededError')
                throw saveFailed();
            this.measure();
            if (await this.makeRoom().catch(() => false)) {
                const saved = await this.put(data).then(
                    () => true,
                    () => false
                );
                if (saved) return;
            }
            this.fullAt = Date.now();
            if (writeFallback(data)) {
                tvLog().warn(
                    'storage',
                    'TV database full; saved to the backup store'
                );
                return;
            }
            throw saveFailed();
        }
    }
    /** Notes how much space the app uses when the TV is full. */
    private measure() {
        void storageEstimate().then((e) =>
            tvLog().warn('storage', spaceText(e))
        );
    }
    private async put(data: UserData) {
        if (!this.db) await this.open();
        return new Promise<void>((resolve, reject) => {
            let transaction: IDBTransaction;
            try {
                transaction = this.db!.transaction('state', 'readwrite');
                transaction
                    .objectStore('state')
                    .put(
                        { version: VERSION, data, savedAt: Date.now() },
                        'user'
                    );
            } catch {
                reject(new Error('The save was refused.'));
                return;
            }
            transaction.oncomplete = () => resolve();
            // A failed request aborts the save too, and only the abort names
            // why: during the request's error event the reason is not set yet.
            transaction.onabort = () =>
                reject(transaction.error ?? new Error('The save was aborted.'));
        });
    }
    close() {
        this.db?.close();
        this.db = undefined;
    }
}
/** Serializes edits so simultaneous progress/favorite/source writes cannot clobber each other. */
export class UserDataRepository {
    data = initialData();
    private loaded = false;
    private pending = Promise.resolve();
    constructor(
        private storage: Pick<UserDataStorage, 'read' | 'write'>,
        private changed: (data: UserData) => void
    ) {}
    async load() {
        this.data = await this.storage.read();
        this.loaded = true;
        this.changed(this.data);
    }
    update(change: (data: UserData) => UserData) {
        if (!this.loaded)
            return Promise.reject(
                new Error('Load saved TV data before making changes.')
            );
        const operation = this.pending.then(async () => {
            const next = change(this.data);
            await this.storage.write(next);
            this.data = next;
            this.changed(next);
        });
        this.pending = operation.catch(() => undefined);
        return operation;
    }
}
