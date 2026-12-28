import { useEffect } from 'preact/hooks';
import {
    markTeamsLooked,
    onSharedValue,
    readTeams,
    remindTeamMatches,
    SYNC_SETTING_TEAMS,
    teamsDue,
    type FoundMatch,
} from '@iptvnator/shared/interfaces';
import { tvLog } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import { keepMatches, loadMatches } from './todays-matches';
import { reminderFor, remindersChanged } from './use-reminders';
import type { TvModel } from './use-tv';

/** Home and its rows come first; the guide of the sports channels is last. */
const START_MS = 60_000;
const RETRY_MS = 60_000;
const AGAIN_MS = 30 * 60_000;
/** After a team was chosen. */
const SOON_MS = 5_000;

/** Sets the reminders of the followed teams' matches. */
export function followMatches(matches: readonly FoundMatch<Media>[]) {
    const now = Date.now();
    markTeamsLooked(window.localStorage, now);
    const added = remindTeamMatches(
        window.localStorage,
        matches,
        (match) => reminderFor(match.channels[0], match),
        now
    );
    if (!added) return;
    tvLog().info('matches', `${added} team match reminder(s) set`);
    remindersChanged();
}

/**
 * Mimet: looks for the followed teams' matches a few times a day, only
 * while Home is idle, one channel at a time. The reminder card then offers
 * the channel shortly before the match.
 */
export function useTeamMatches(tv: TvModel, blocked: boolean) {
    const client = tv.guideClient;
    const sourceId = tv.data.activeId;
    const idle =
        tv.route.view === 'home' && !tv.playing && !blocked && !!client;
    useEffect(() => {
        if (!idle || !client) return;
        const abort = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let running = false;
        const plan = (delay: number) => {
            clearTimeout(timer);
            timer = setTimeout(() => void look(), delay);
        };
        const look = async () => {
            if (running) return;
            if (!teamsDue(window.localStorage, Date.now()))
                return plan(AGAIN_MS);
            if (client.titlesReady?.('live') === false) return plan(RETRY_MS);
            running = true;
            try {
                const result = await loadMatches(
                    client,
                    hiddenOf(sourceId),
                    abort.signal,
                    () => undefined,
                    Date.now(),
                    1
                );
                if (abort.signal.aborted) return;
                keepMatches(sourceId, result);
                followMatches(result.matches);
            } catch {
                // Tried again with the next plan.
            } finally {
                running = false;
                if (!abort.signal.aborted) plan(AGAIN_MS);
            }
        };
        plan(START_MS);
        const off = onSharedValue((key) => {
            if (key === SYNC_SETTING_TEAMS && readTeams(localStorage).length)
                plan(SOON_MS);
        });
        return () => {
            off();
            clearTimeout(timer);
            abort.abort();
        };
    }, [idle, client, sourceId]);
}
