import { resolveEmbeddedMpvSessionOptionArguments } from '@iptvnator/shared/interfaces';
import {
    EMBEDDED_MPV_AUTO_RECONNECT,
    EMBEDDED_MPV_EXTRA_OPTIONS,
    MIMET_NIGHT_MODE,
    MIMET_PICTURE_BOOST,
    store,
} from './store.service';
import { pictureBoostOptions } from './mimet-picture-boost';

/**
 * Per-session knobs captured when an embedded MPV session is created. They
 * come from the main-process settings mirror (see `store.service.ts`), so a
 * settings change applies to the next session, never to a running one.
 *
 * Read here rather than inside `EmbeddedMpvNativeService`: the config store
 * is constructed at module load and would drag electron-conf into every
 * consumer of the service, including its unit tests.
 */
export interface EmbeddedMpvSessionOptions {
    /**
     * `key=value` lines the addon applies after its built-in options: the
     * network defaults first, then the user's allowed lines.
     */
    extraOptions: string[];
    /** Reload a dropped stream automatically (see `embedded-mpv-reconnect.ts`). */
    autoReconnect: boolean;
}

/**
 * Mimet night mode: mpv's dynamic audio normalizer lifts quiet dialogue and
 * tames loud effects. Added after the user's lines, unless they set their
 * own audio filter.
 */
export const MIMET_NIGHT_FILTER =
    'af=lavfi=[dynaudnorm=f=250:g=15:p=0.7:m=8:s=10]';

/**
 * Mimet live rewind: how much of a channel mpv keeps in memory, watched and
 * still to come. An 8 Mbit/s channel fits about four minutes in each. While
 * paused, or after going back, the part to come grows, so both need the room.
 */
export const MIMET_LIVE_REWIND_OPTIONS: readonly string[] = [
    'demuxer-max-back-bytes=250MiB',
    'demuxer-max-bytes=250MiB',
];

export function readEmbeddedMpvSessionOptions(
    live = false
): EmbeddedMpvSessionOptions {
    const extraOptions = resolveEmbeddedMpvSessionOptionArguments(
        store.get(EMBEDDED_MPV_EXTRA_OPTIONS, '')
    );
    if (
        store.get(MIMET_NIGHT_MODE, false) === true &&
        !extraOptions.some((line) => line.startsWith('af='))
    ) {
        extraOptions.push(MIMET_NIGHT_FILTER);
    }
    if (store.get(MIMET_PICTURE_BOOST, false) === true) {
        const own = new Set(extraOptions.map((line) => line.split('=')[0]));
        extraOptions.push(
            ...pictureBoostOptions().filter(
                (line) => !own.has(line.split('=')[0]) && !own.has('vf')
            )
        );
    }
    if (live) {
        const own = new Set(extraOptions.map((line) => line.split('=')[0]));
        extraOptions.push(
            ...MIMET_LIVE_REWIND_OPTIONS.filter(
                (line) => !own.has(line.split('=')[0])
            )
        );
    }
    return {
        extraOptions,
        autoReconnect: store.get(EMBEDDED_MPV_AUTO_RECONNECT, true) !== false,
    };
}
