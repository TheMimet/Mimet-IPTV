import { useEffect, useState } from 'preact/hooks';
import {
    hasRecap,
    recapBreakDays,
    type RecapPart,
} from '@iptvnator/shared/tmdb';
import { TvMetadata } from '@iptvnator/tv/data-access';
import { TvDialog } from '@iptvnator/tv/ui';
import {
    episodeCode,
    mediaTitle,
    positionOf,
    type Media,
    type SeriesAction,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/** The episode the recap stops at: the one that would play next. */
export interface RecapStop {
    next: Media;
    parent?: Media;
    seasons?: number;
    /** Days since the series was last watched, after a long break only. */
    days: number | null;
}

/** For the series page: also when every episode there is has been watched. */
export function recapStop(
    tv: TvModel,
    parent: Media,
    action: SeriesAction | undefined
): RecapStop | undefined {
    if (!action || action.kind === 'start' || !tv.data.tmdb.enabled) return;
    const run = tv.episodes.filter((e) => e.parentId === parent.id);
    let latest = 0;
    let last = action.item;
    for (const episode of run) {
        latest = Math.max(latest, positionOf(tv.data, episode)?.updated ?? 0);
        const later =
            (episode.season ?? 1) - (last.season ?? 1) ||
            (episode.episode ?? 1) - (last.episode ?? 1);
        if (later > 0) last = episode;
    }
    const next =
        action.kind === 'caught-up'
            ? { ...last, episode: (last.episode ?? 1) + 1 }
            : action.item;
    if (!hasRecap(next.season ?? 1, next.episode ?? 1)) return;
    return {
        next,
        parent,
        seasons: new Set(run.map((e) => e.season ?? 1)).size,
        days: recapBreakDays(latest, Date.now()),
    };
}

/** For a Continue watching card, whose series list is not at hand. */
export function cardRecapStop(
    tv: TvModel,
    item: Media,
    updated: number
): RecapStop | undefined {
    if (item.kind !== 'episode' || !tv.data.tmdb.enabled) return;
    const days = recapBreakDays(updated, Date.now());
    return days && hasRecap(item.season ?? 1, item.episode ?? 1)
        ? { next: item, days }
        : undefined;
}

export function RecapDialog({
    tv,
    stop,
    close,
    play,
}: {
    tv: TvModel;
    stop: RecapStop;
    close: () => void;
    play?: () => void;
}) {
    const [parts, setParts] = useState<RecapPart[] | null>();
    useEffect(() => {
        const abort = new AbortController();
        new TvMetadata(tv.data.tmdb)
            .recap(stop.next, stop.parent, stop.seasons, abort.signal)
            .catch(() => null)
            .then((found) => {
                if (!abort.signal.aborted) setParts(found);
            });
        return () => abort.abort();
    }, []);
    return (
        <TvDialog
            title={`Önceki bölümlerde · ${mediaTitle(stop.parent ?? stop.next)}`}
            close={close}
            className="series-recap"
        >
            <p class="muted">
                {stop.days ? `${stop.days} gündür izlemedin. ` : ''}
                Sadece izlediğin bölümler anlatılır.
            </p>
            <div
                class="tv-description-text"
                tabIndex={0}
                data-tv-scroll
                data-dialog-initial={play ? undefined : true}
                aria-label="Önceki bölümler"
                onKeyDown={scrollPane}
            >
                {parts === undefined ? <p role="status">Yükleniyor…</p> : null}
                {parts === null ? (
                    <p role="status">
                        Özet şu an alınamadı. TMDB bu diziyi bulamadı ya da
                        yanıt vermedi.
                    </p>
                ) : null}
                {parts && !parts.length ? (
                    <p role="status">Bu bölümler için özet yazılmamış.</p>
                ) : null}
                {(parts || []).map((part) => (
                    <div key={`${part.season}.${part.episode}`}>
                        <h3>
                            {episodeCode({
                                ...stop.next,
                                season: part.season,
                                episode: part.episode,
                            })}
                            {part.title ? ` · ${part.title}` : ''}
                        </h3>
                        <p>{part.text}</p>
                    </div>
                ))}
            </div>
            {play ? (
                <button class="primary" data-dialog-initial onClick={play}>
                    Devam et · {episodeCode(stop.next)} ▶
                </button>
            ) : null}
        </TvDialog>
    );
}

/** The arrows read on until the text ends, then move the focus again. */
function scrollPane(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    const direction =
        event.key === 'ArrowDown' || event.keyCode === 40
            ? 1
            : event.key === 'ArrowUp' || event.keyCode === 38
              ? -1
              : 0;
    if (!direction) return;
    const pane = event.currentTarget;
    const before = pane.scrollTop;
    pane.scrollTop += direction * 120;
    if (pane.scrollTop !== before) {
        event.preventDefault();
        event.stopPropagation();
    }
}

/** On the series page, next to the play button. */
export function RecapButton({
    tv,
    parent,
    action,
}: {
    tv: TvModel;
    parent: Media;
    action: SeriesAction | undefined;
}) {
    const [open, setOpen] = useState(false);
    const stop = recapStop(tv, parent, action);
    if (!stop || !action) return null;
    return (
        <>
            <button data-focus="detail-recap" onClick={() => setOpen(true)}>
                {stop.days
                    ? `${stop.days} gün oldu · Önceki bölümlerde ne oldu?`
                    : 'Önceki bölümlerde ne oldu?'}
            </button>
            {open ? (
                <RecapDialog
                    tv={tv}
                    stop={stop}
                    close={() => setOpen(false)}
                    play={
                        action.kind === 'caught-up'
                            ? undefined
                            : () => {
                                  setOpen(false);
                                  tv.play(action.item);
                              }
                    }
                />
            ) : null}
        </>
    );
}
