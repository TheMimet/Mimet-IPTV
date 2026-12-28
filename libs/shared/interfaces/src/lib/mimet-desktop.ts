/** Mimet: desktop-only bridges (scheduled recording, mini player, night mode). */
export interface MimetScheduledRecording {
    /** `<playlist id>:<stream id>:<start>`. */
    id: string;
    /** Stream address; never returned by the list call. */
    url: string;
    channelName: string;
    title: string;
    start: number;
    end: number;
    directory?: string;
    playlistId?: string;
    playlistName?: string;
    logo?: string;
    /** Provider stream id of the channel. */
    channelId?: string;
    /** Set in list answers while the recording runs. */
    running?: boolean;
    /** Recorded again every week at the same day and hour. */
    weekly?: boolean;
}

/**
 * The same broadcast in the first week that has not ended yet. By the wall
 * clock, so a change to or from summer time keeps the hour.
 */
export function nextWeeklyRecording(
    item: MimetScheduledRecording,
    now: number
): MimetScheduledRecording {
    const start = new Date(item.start);
    const length = item.end - item.start;
    do start.setDate(start.getDate() + 7);
    while (start.getTime() + length <= now);
    return {
        ...item,
        id: item.id.replace(/[^:]*$/, String(start.getTime())),
        start: start.getTime(),
        end: start.getTime() + length,
        running: false,
    };
}

/** The main process asks the window before a recording opens its stream. */
export interface MimetRecordingRequest {
    id: string;
    url: string;
    title: string;
}

/** Full screen and larger, for the arrow keys and a gamepad. */
export const MIMET_BIG_SCREEN = 'MIMET_BIG_SCREEN';
/** Sent on the window by the start screen's button. */
export const MIMET_BIG_SCREEN_EVENT = 'mimet:big-screen';
export const MIMET_RECORDING_SCHEDULE = 'MIMET_RECORDING_SCHEDULE';
export const MIMET_RECORDING_CANCEL = 'MIMET_RECORDING_CANCEL';
export const MIMET_RECORDING_WEEKLY = 'MIMET_RECORDING_WEEKLY';
export const MIMET_RECORDING_LIST = 'MIMET_RECORDING_LIST';
export const MIMET_RECORDING_ASK = 'MIMET_RECORDING_ASK';
export const MIMET_RECORDING_ANSWER = 'MIMET_RECORDING_ANSWER';
export const MIMET_RECORDING_STOP = 'MIMET_RECORDING_STOP';
export const MIMET_MINI_PLAYER = 'MIMET_MINI_PLAYER';
export const MIMET_NIGHT_MODE = 'MIMET_NIGHT_MODE';
export const MIMET_PICTURE_BOOST = 'MIMET_PICTURE_BOOST';
export const MIMET_TASKBAR = 'MIMET_TASKBAR';
export const MIMET_TASKBAR_ACTION = 'MIMET_TASKBAR_ACTION';
export const MIMET_OPEN = 'MIMET_OPEN';
export const MIMET_OPEN_PENDING = 'MIMET_OPEN_PENDING';

/** What the Windows taskbar buttons show; null hides them. */
export interface MimetTaskbarState {
    live: boolean;
    playing: boolean;
}

/** What listening to the film told about the subtitle's timing. */
export interface MimetSubtitleSyncResult {
    status: 'done' | 'unsure' | 'unreadable' | 'stopped';
    delaySeconds?: number;
}

export type MimetTaskbarAction = 'toggle' | 'back' | 'forward';

/** Pages the taskbar shortcuts open. */
export const MIMET_OPEN_ROUTES = {
    favorites: '/workspace/global-favorites',
    recent: '/workspace/global-recent',
    search: '/workspace/search',
    downloads: '/workspace/downloads',
} as const;

export type MimetOpenTarget = keyof typeof MIMET_OPEN_ROUTES;

export function mimetOpenTarget(
    argv: readonly string[]
): MimetOpenTarget | null {
    const prefix = '--mimet-open=';
    const value = argv
        .find((argument) => argument.startsWith(prefix))
        ?.slice(prefix.length);
    return value && Object.keys(MIMET_OPEN_ROUTES).includes(value)
        ? (value as MimetOpenTarget)
        : null;
}
