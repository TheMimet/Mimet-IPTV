import { useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import {
    readWatchStats,
    saveWatchSeconds,
    watchDuration,
    watchWeek,
    type WatchStatsKind,
    type WatchWeek,
} from '@iptvnator/shared/interfaces';
import type { Media } from '@iptvnator/tv/util';
import { pauseTitleWarm } from '@iptvnator/tv/data-access';
import type { TvModel } from './use-tv';

/** Playback is counted in steps this long. */
const STEP_MS = 30_000;

function statsTitle(item: Media): [WatchStatsKind, string] | undefined {
    if (item.kind === 'live') return ['live', item.title];
    if (item.kind === 'movie') return ['movie', item.title];
    if (item.kind === 'episode')
        return ['episode', item.seriesTitle || item.title];
    return undefined;
}

/**
 * Mimet: counts how long something actually played (not paused, the
 * picture moving) into the watch statistics, every 30 seconds.
 */
export function useWatchStats(tv: TvModel, video: RefObject<HTMLVideoElement>) {
    // Search titles are gathered while nothing plays (see pauseTitleWarm).
    const active = !!tv.playing;
    useEffect(() => pauseTitleWarm(active), [active]);
    const latest = useRef(tv);
    latest.current = tv;
    useEffect(() => {
        let lastTime = -1;
        let lastId = '';
        const timer = setInterval(() => {
            const model = latest.current;
            const element = video.current;
            const item = model.playing;
            const what = item && statsTitle(item);
            if (
                !element ||
                !item ||
                !what ||
                element.paused ||
                !model.player.current?.hasConfirmedPlayback
            ) {
                lastTime = -1;
                return;
            }
            const moved =
                item.id === lastId &&
                lastTime >= 0 &&
                element.currentTime !== lastTime;
            lastTime = element.currentTime;
            lastId = item.id;
            if (moved)
                saveWatchSeconds(
                    localStorage,
                    what[0],
                    what[1],
                    STEP_MS / 1000,
                    Date.now()
                );
        }, STEP_MS);
        return () => clearInterval(timer);
    }, []);
}

const KIND_LABEL: Record<WatchStatsKind, string> = {
    movie: 'Film',
    episode: 'Dizi',
    live: 'Canlı TV',
};
const DAY_NAMES = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const weekLabel = (week: WatchWeek) =>
    new Date(`${week.start}T12:00:00`).toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
    });

/** Settings › İzleme istatistikleri. */
export function WatchStatsSettings() {
    const stats = readWatchStats(localStorage);
    const now = Date.now();
    const week = watchWeek(stats, now);
    const highest = Math.max(3600, ...week.days.map((d) => d.seconds));
    const earlier = [1, 2, 3, 4].map((n) => watchWeek(stats, now, n));
    return (
        <>
            <h2>İzleme istatistikleri</h2>
            <p class="muted">
                Bu TV’de gerçekten oynayan süre sayılır (duraklatma hariç).
                Haftalar pazartesi başlar.
            </p>
            <div class="stats-summary">
                <div>
                    <strong>{watchDuration(week.total)}</strong>
                    <small>Bu hafta toplam</small>
                </div>
                {(['episode', 'movie', 'live'] as WatchStatsKind[]).map(
                    (kind) => (
                        <div key={kind} class={`stats-kind is-${kind}`}>
                            <strong>{watchDuration(week[kind])}</strong>
                            <small>{KIND_LABEL[kind]}</small>
                        </div>
                    )
                )}
            </div>
            <div class="stats-bars" aria-label="Günlere göre izleme">
                {week.days.map((day, n) => (
                    <div key={day.day} class="stats-bar">
                        <span class="stats-bar-value">
                            {day.seconds ? watchDuration(day.seconds) : ''}
                        </span>
                        <span class="stats-bar-track">
                            <span
                                class="stats-bar-fill"
                                style={{
                                    height: `${Math.round((day.seconds / highest) * 170)}px`,
                                }}
                            />
                        </span>
                        <small>{DAY_NAMES[n]}</small>
                    </div>
                ))}
            </div>
            <h3>Bu hafta en çok izlenenler</h3>
            {!week.top.length ? (
                <p class="muted">Bu hafta henüz bir şey izlenmedi.</p>
            ) : (
                <div class="hidden-list" data-tv-scroll tabIndex={0}>
                    {week.top.map((entry, n) => (
                        <p key={entry.title}>
                            {n + 1}. {entry.title}{' '}
                            <small class="muted">
                                {KIND_LABEL[entry.kind]} ·{' '}
                                {watchDuration(entry.seconds)}
                            </small>
                        </p>
                    ))}
                </div>
            )}
            <h3>Önceki haftalar</h3>
            {earlier.map((w) => (
                <p key={w.start}>
                    {weekLabel(w)} haftası:{' '}
                    <strong>{watchDuration(w.total)}</strong>
                    <small class="muted">
                        {' '}
                        · Dizi {watchDuration(w.episode)} · Film{' '}
                        {watchDuration(w.movie)} · Canlı {watchDuration(w.live)}
                    </small>
                </p>
            ))}
        </>
    );
}
