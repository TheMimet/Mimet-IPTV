import {
    createRandomId,
    type ElectronBridgeApi,
    type ElectronDownloadItem,
} from '@iptvnator/shared/interfaces';
import { activePersonalScope } from './profiles/active-scope';
import { sourceProfileName } from './source-sync/source-connection';

/**
 * Mimet: downloads inside the Android app. The app's own download service
 * answers the same requests as the desktop bridge, so the download manager,
 * the detail pages and the season buttons work on the phone unchanged.
 */
export type DownloadsBridge = Pick<
    ElectronBridgeApi,
    | 'downloadsStart'
    | 'downloadsCancel'
    | 'downloadsPause'
    | 'downloadsResume'
    | 'downloadsRetry'
    | 'downloadsRedownloadMissing'
    | 'downloadsRemove'
    | 'downloadsGetList'
    | 'downloadsGet'
    | 'downloadsUpdateMetadata'
    | 'downloadsGetDefaultFolder'
    | 'downloadsSelectFolder'
    | 'downloadsRevealFile'
    | 'downloadsPlayFile'
    | 'downloadsClearCompleted'
    | 'onDownloadsUpdate'
>;

type Shell = Window & { TvShell?: { postMessage(message: string): void } };
type Answer = {
    success: boolean;
    error?: string;
    items?: ElectronDownloadItem[];
    wifiOnly?: boolean;
} & Record<string, unknown>;

/** The page of a tapped notification; the app also leaves it on the window. */
export const ANDROID_OPEN_EVENT = 'iptvnator:android-open';
const ANSWER_EVENT = 'iptvnator:android-downloads-answer';
const CHANGED_EVENT = 'iptvnator:android-downloads-changed';
const ANSWER_LIMIT_MS = 15_000;

/** Where a download was left; set by the app, which knows the positions. */
let resumeAt: (item: ElectronDownloadItem) => Promise<number> = async () => 0;

export function setAndroidDownloadResume(
    resolve: (item: ElectronDownloadItem) => Promise<number>
): void {
    resumeAt = resolve;
}

/** The app's own page in the Android app; a page from a server gets no files. */
export function isAndroidApp(): boolean {
    if (typeof window === 'undefined' || window.electron) return false;
    return (
        typeof (window as Shell).TvShell?.postMessage === 'function' &&
        window.location.hostname === '127.0.0.1'
    );
}

/** One message to the app; the names after `mimet.` are its own. */
export function postToAndroid(name: string, ...args: unknown[]): void {
    (window as Shell).TvShell?.postMessage(
        JSON.stringify([`mimet.${name}`, ...args])
    );
}

function ask(method: string, ...args: unknown[]): Promise<Answer> {
    const id = createRandomId();
    return new Promise((resolve, reject) => {
        const done = () => {
            clearTimeout(timer);
            window.removeEventListener(ANSWER_EVENT, answered);
        };
        const answered = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.id !== id) return;
            done();
            resolve(detail.result as Answer);
        };
        const timer = setTimeout(() => {
            done();
            reject(new Error('The app did not answer'));
        }, ANSWER_LIMIT_MS);
        window.addEventListener(ANSWER_EVENT, answered);
        postToAndroid('downloads', id, method, ...args);
    });
}

function stored(key: string): string | undefined {
    try {
        return localStorage.getItem(key) || undefined;
    } catch {
        return undefined;
    }
}

const list = async () => (await ask('list')).items ?? [];

/** Plays the file in the built-in player; the position is saved as usual. */
async function play(filePath: string) {
    const item = (await list()).find((entry) => entry.filePath === filePath);
    if (!item || item.fileAvailability !== 'available') {
        return { success: false, error: 'File not found' };
    }
    const scope = activePersonalScope();
    const episode = item.contentType === 'episode';
    const startTime = await resumeAt(item).catch(() => 0);
    (window as Shell).TvShell?.postMessage(
        JSON.stringify([
            'playNative',
            createRandomId(),
            {
                url: `http://127.0.0.1/${item.id}`,
                download: item.id,
                title: item.title.slice(0, 200),
                live: false,
                episode,
                startTime,
                volume: 1,
                audioLanguage: stored('mimet.preferredAudioLanguage'),
                textLanguage: stored('mimet.preferredSubtitleLanguage'),
                checkpoint: {
                    profile: sourceProfileName(),
                    ...(scope === 'shared' ? {} : { personalScope: scope }),
                    playlistId: item.playlistId,
                    contentXtreamId: item.xtreamId,
                    contentType: item.contentType,
                    seriesXtreamId: item.seriesXtreamId,
                    seasonNumber: item.seasonNumber,
                    episodeNumber: item.episodeNumber,
                },
            },
        ])
    );
    return { success: true };
}

export const androidDownloads: DownloadsBridge & {
    /** Reads the choice, or changes it first. */
    wifiOnly(value?: boolean): Promise<boolean>;
} = {
    downloadsStart: ({ downloadFolder: _folder, ...data }) =>
        ask('start', data),
    downloadsCancel: (id) => ask('cancel', id),
    downloadsPause: (id) => ask('pause', id),
    downloadsResume: (id) => ask('resume', id),
    downloadsRetry: (id) => ask('retry', id),
    downloadsRedownloadMissing: (id) => ask('redownload', id),
    downloadsRemove: (id) => ask('remove', id),
    downloadsGetList: async (playlistId) =>
        (await list()).filter(
            (item) => !playlistId || item.playlistId === playlistId
        ),
    downloadsGet: async (id) =>
        (await list()).find((item) => item.id === id) ?? null,
    downloadsUpdateMetadata: (id, snapshot) => ask('metadata', id, snapshot),
    // The app keeps the files in its own folder; there is nothing to choose.
    downloadsGetDefaultFolder: async () => 'phone',
    downloadsSelectFolder: async () => null,
    // The phone has no folder to show: the list of downloads opens instead.
    downloadsRevealFile: async () => {
        window.dispatchEvent(
            new CustomEvent(ANDROID_OPEN_EVENT, {
                detail: '/workspace/downloads',
            })
        );
        return { success: true };
    },
    downloadsPlayFile: play,
    downloadsClearCompleted: (playlistId) => ask('clear', playlistId ?? ''),
    onDownloadsUpdate: (callback) => {
        window.addEventListener(CHANGED_EVENT, callback);
        return () => window.removeEventListener(CHANGED_EVENT, callback);
    },
    wifiOnly: async (value) => {
        const answer = await (value === undefined
            ? ask('wifiOnly')
            : ask('wifiOnly', value));
        return answer.wifiOnly !== false;
    },
};

/** The download service of this device. */
export const downloadsBridge = (): DownloadsBridge =>
    isAndroidApp() ? androidDownloads : window.electron;
