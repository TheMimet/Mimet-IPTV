import { useEffect, useRef, useState } from 'preact/hooks';
import { TvDialog } from '@iptvnator/tv/ui';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    hasReminder,
    isTeamMatch,
    readTeams,
    reminderClock,
    teamMatchesFirst,
    toggleReminder,
    type FoundMatch,
} from '@iptvnator/shared/interfaces';
import type { Media, Program } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import { TeamPicker } from './team-picker';
import {
    keepMatches,
    keptMatches,
    loadMatches,
    type MatchProgress,
} from './todays-matches';
import { followMatches } from './use-team-matches';
import { reminderFor, remindersChanged, tvReminders } from './use-reminders';
import type { TvModel } from './use-tv';

const CHANNELS_SHOWN = 3;

/** Mimet "Bugünkü maçlar": time, sides and the channels that show them. */
export function MatchesDialog({
    tv,
    close,
    watch,
}: {
    tv: TvModel;
    close: () => void;
    watch: (channel: Media) => void;
}) {
    const client = tv.guideClient;
    const sourceId = tv.data.activeId;
    const [attempt, setAttempt] = useState(0);
    const [state, setState] = useState<MatchProgress>();
    const [busy, setBusy] = useState(true);
    const [failed, setFailed] = useState(false);
    const [, setRevision] = useState(0);
    const shown = useRef(0);
    useEffect(() => {
        if (!client) return;
        const kept = attempt ? undefined : keptMatches(sourceId);
        if (kept) {
            setState(kept);
            setBusy(false);
            return;
        }
        const abort = new AbortController();
        setBusy(true);
        setFailed(false);
        loadMatches(client, hiddenOf(sourceId), abort.signal, (progress) => {
            // Drawing the list at every channel would hold up the remote.
            if (Date.now() - shown.current < 1000) return;
            shown.current = Date.now();
            setState(progress);
        })
            .then((result) => {
                if (abort.signal.aborted) return;
                keepMatches(sourceId, result);
                followMatches(result.matches);
                tvLog().info(
                    'matches',
                    `${result.matches.length} match(es) on ${result.total} channels, ${result.empty} without a guide`
                );
                setState(result);
                setBusy(false);
            })
            .catch(() => {
                if (abort.signal.aborted) return;
                setFailed(true);
                setBusy(false);
            });
        return () => abort.abort();
    }, [client, sourceId, attempt]);
    const now = Date.now();
    const teams = readTeams(window.localStorage);
    const matches = teamMatchesFirst(
        (state?.matches ?? []).filter((m) => m.end > now),
        teams
    );
    return (
        <TvDialog title="Bugünkü maçlar" close={close} className="home-tool">
            <p class="muted" role="status">
                {!client
                    ? 'Kaynağa bağlanınca maçlar burada listelenir.'
                    : busy
                      ? state
                          ? `Spor kanallarının yayın akışı okunuyor… ${state.done}/${state.total}`
                          : 'Spor kanalları aranıyor…'
                      : failed
                        ? 'Yayın akışı alınamadı.'
                        : !state?.total
                          ? 'Kaynağında spor kanalı bulunamadı.'
                          : matches.length
                            ? 'Saatler TV’nin saatine göredir. Kanala basınca açılır.'
                            : state.empty === state.total
                              ? 'Kaynağın spor kanallarında yayın akışı vermiyor; maçlar bu yüzden listelenemiyor.'
                              : 'Yayın akışında bugün için maç görünmüyor.'}
            </p>
            <TeamPicker
                changed={() => {
                    // The matches are at hand: remind of them at once.
                    if (state && !busy) followMatches(state.matches);
                    setRevision((n) => n + 1);
                }}
            />
            <div class="tv-picker-options">
                {matches.map((match) => (
                    <MatchRow
                        key={`${match.start}:${match.home}:${match.away}`}
                        match={match}
                        now={now}
                        own={isTeamMatch(match, teams)}
                        watch={watch}
                        changed={() => setRevision((n) => n + 1)}
                    />
                ))}
                {client && !busy ? (
                    <button
                        data-focus="matches-refresh"
                        onClick={() => setAttempt((n) => n + 1)}
                    >
                        Yenile
                    </button>
                ) : null}
            </div>
        </TvDialog>
    );
}

function MatchRow({
    match,
    now,
    own,
    watch,
    changed,
}: {
    match: FoundMatch<Media>;
    now: number;
    own: boolean;
    watch: (channel: Media) => void;
    changed: () => void;
}) {
    const running = match.start <= now;
    const first = match.channels[0];
    const program: Program = {
        title: match.title,
        start: match.start,
        end: match.end,
    };
    const set = hasReminder(tvReminders(), first.providerId, match.start);
    return (
        <div
            class={`match-row${running ? ' is-live' : ''}${own ? ' is-team' : ''}`}
        >
            <strong class="match-time">
                {running ? 'ŞİMDİ' : reminderClock(match.start)}
            </strong>
            <div class="match-sides">
                <span>
                    {match.home} – {match.away}
                </span>
                {match.league ? <small>{match.league}</small> : null}
                <div class="match-channels">
                    {match.channels.slice(0, CHANNELS_SHOWN).map((channel) => (
                        <button
                            key={channel.id}
                            data-focus={`match-${match.start}-${channel.providerId}`}
                            onClick={() => watch(channel)}
                        >
                            ▶ {channel.title}
                        </button>
                    ))}
                    {!running ? (
                        <button
                            class={`reminder-toggle${set ? ' is-on' : ''}`}
                            data-focus={`match-remind-${match.start}-${first.providerId}`}
                            onClick={() => {
                                toggleReminder(
                                    window.localStorage,
                                    reminderFor(first, program),
                                    Date.now()
                                );
                                remindersChanged();
                                changed();
                            }}
                        >
                            {set ? '✓ Hatırlatılacak' : 'Hatırlat'}
                        </button>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
