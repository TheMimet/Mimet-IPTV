import { useEffect, useRef, useState } from 'preact/hooks';
import { TvDialog } from '@iptvnator/tv/ui';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    hasReminder,
    reminderClock,
    toggleReminder,
    type FoundMatch,
} from '@iptvnator/shared/interfaces';
import type { Media, Program } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import { loadMatches, type MatchProgress } from './todays-matches';
import { reminderFor, remindersChanged, tvReminders } from './use-reminders';
import type { TvModel } from './use-tv';

/** A guide changes little within a match; reading it again takes a while. */
const KEEP_MS = 90 * 60 * 1000;
const CHANNELS_SHOWN = 3;
let kept: { source: string; at: number; result: MatchProgress } | undefined;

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
        if (
            !attempt &&
            kept?.source === sourceId &&
            Date.now() - kept.at < KEEP_MS
        ) {
            setState(kept.result);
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
                kept = { source: sourceId, at: Date.now(), result };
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
    const matches = (state?.matches ?? []).filter((m) => m.end > now);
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
            <div class="tv-picker-options">
                {matches.map((match) => (
                    <MatchRow
                        key={`${match.start}:${match.home}:${match.away}`}
                        match={match}
                        now={now}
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
    watch,
    changed,
}: {
    match: FoundMatch<Media>;
    now: number;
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
        <div class={`match-row${running ? ' is-live' : ''}`}>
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
