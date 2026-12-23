import type { XtreamClient } from '@iptvnator/portal/xtream/client';
import { archiveDays, catchupOf, Media, Program } from '@iptvnator/tv/util';

const DAY_MS = 86400000;

/**
 * Mimet: a channel's schedule. Catch-up channels also list what already
 * aired (get_simple_data_table), so a broadcast can be watched again from
 * the programme guide; the list is cut to the archive window plus two
 * days ahead to keep the TV's work small.
 */
export async function xtreamGuide(
    client: XtreamClient,
    item: Media,
    signal: AbortSignal
): Promise<Program[]> {
    const days = archiveDays(item);
    const listed = days
        ? await client.archiveEpg(item.providerId, signal).catch((error) => {
              if (signal.aborted) throw error;
              return client.epg(item.providerId, signal);
          })
        : await client.epg(item.providerId, signal);
    const now = Date.now();
    const programs = listed.map(toProgram);
    const from = now - days * DAY_MS;
    const until = now + 2 * DAY_MS;
    return programs.filter(
        (p) => !days || (p.end >= from && p.start <= until)
    );
}

function toProgram(p: {
    title: string;
    description?: string;
    start: string;
    stop: string;
}): Program {
    return {
        title: p.title,
        description: p.description,
        start: Date.parse(p.start),
        end: Date.parse(p.stop),
    };
}

/** Enough coming broadcasts for the rest of a day, in one small answer. */
const DAY_PROGRAMS = 30;

export async function xtreamDaySchedule(
    client: XtreamClient,
    item: Media,
    signal: AbortSignal
): Promise<Program[]> {
    const listed = await client.epg(item.providerId, signal, DAY_PROGRAMS);
    return listed.map(toProgram);
}

/** The timeshift address when `item` is a catch-up broadcast. */
export function catchupAddress(client: XtreamClient, item: Media) {
    const catchup = catchupOf(item);
    return catchup
        ? client.catchup(catchup.streamId, catchup.start, catchup.end)
        : undefined;
}
