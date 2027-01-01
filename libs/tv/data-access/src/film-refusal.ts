import { preparedTracks } from './prepared-tracks';
import { tvLog } from './tv-log';

/**
 * Mimet: why the TV did not open a film. Its player says only "error 4",
 * both for a provider that refuses and for a picture the TV cannot decode
 * (the owner's "Harry Potter" episode, 2027-01-01). One byte of the file,
 * asked for while nothing plays, tells them apart.
 */

/** Waits before a refused film is opened again; a PC needed up to 30 s. */
export const REFUSED_WAITS_MS = [2500, 5000, 10000];
const ASK_MS = 2000;

export const PROVIDER_REFUSED =
    'The provider is not giving this title right now. Wait a minute and retry, or choose another version.';
export const TV_CANNOT_PLAY =
    'The provider sends this title, but the TV could not open it. Choose another version.';

/** Pictures no webOS 4 TV decodes: AV1, VVC and 10-bit or 4:2:2 H.264. */
export const undecodable = (video = '') =>
    /^V_AV1|\/VVC|\/AVC.* profile (110|122|244)\b/.test(video);

/** The HTTP status of the file, undefined when nothing answered in time. */
async function fileStatus(url: string): Promise<number | undefined> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ASK_MS);
    try {
        const response = await fetch(url, {
            headers: { Range: 'bytes=0-0' },
            signal: stop.signal,
        });
        return response.status;
    } catch {
        return undefined;
    } finally {
        clearTimeout(timer);
        stop.abort();
    }
}

/** What to tell the viewer if the film never opens; `hopeless`: do not retry. */
export async function whyRefused(url: string) {
    const video = preparedTracks(url)?.video;
    const status = await fileStatus(url);
    tvLog().warn(
        'player',
        `The file itself: ${status ? `HTTP ${status}` : 'no answer'}${video ? ` · video ${video}` : ''}`
    );
    const sent = !!status && status < 300;
    return {
        message: sent
            ? TV_CANNOT_PLAY
            : status && status >= 400
              ? PROVIDER_REFUSED
              : undefined,
        hopeless: sent && undecodable(video),
    };
}

/** The tries of one opening that the TV has refused so far. */
export class Refusal {
    tries = 0;
    /** What the provider said about the film. */
    message?: string;
    reset() {
        this.tries = 0;
        this.message = undefined;
    }
    /** The wait before the next try; undefined after the last one. */
    next(live: boolean): number | undefined {
        const waits = live ? [2500, 2500] : REFUSED_WAITS_MS;
        if (this.tries >= waits.length) return undefined;
        const wait = waits[this.tries++];
        tvLog().warn('player', `Refused; retry ${this.tries}/${waits.length}`);
        return wait;
    }
    /** Learns the reason; `giveUp` when no retry can help. */
    async ask(url: string, gone: () => boolean, giveUp: () => void) {
        const { message, hopeless } = await whyRefused(url);
        if (gone()) return;
        this.message = message;
        if (hopeless) giveUp();
    }
}
