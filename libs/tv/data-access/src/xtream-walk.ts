import { text, type Media } from '@iptvnator/tv/util';
import { breather, pause } from './background-work';

/** Shows every title of a list to `visit`, which returns false to stop. */
export async function walkTitles(
    data: Record<string, unknown>[],
    signal: AbortSignal,
    visit: (title: string, year: string, media: () => Media) => boolean | void,
    media: (raw: Record<string, unknown>) => Media
) {
    const breathe = breather();
    for (const raw of data) {
        // Let the remote and the screen through every 40 ms.
        if (breathe()) await pause(signal);
        const keep = visit(
            text(raw.name ?? raw.title),
            text(raw.year ?? raw.releaseDate),
            () => media(raw)
        );
        if (keep === false) return;
    }
}
