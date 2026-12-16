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
}

export const MIMET_RECORDING_SCHEDULE = 'MIMET_RECORDING_SCHEDULE';
export const MIMET_RECORDING_CANCEL = 'MIMET_RECORDING_CANCEL';
export const MIMET_RECORDING_LIST = 'MIMET_RECORDING_LIST';
export const MIMET_MINI_PLAYER = 'MIMET_MINI_PLAYER';
export const MIMET_NIGHT_MODE = 'MIMET_NIGHT_MODE';
