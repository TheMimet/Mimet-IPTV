import { useEffect, useState } from 'preact/hooks';
import { TmdbApiClient, toTmdbLanguage } from '@iptvnator/shared/tmdb';
import {
    calendarDate,
    calendarFacts,
    calendarRows,
    keepCalendar,
    keptCalendar,
    type CalendarEpisode,
    type CalendarRow,
} from '@iptvnator/shared/interfaces';
import { TvDialog } from '@iptvnator/tv/ui';
import {
    followedSeries,
    mediaTitle,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

const FOLLOWED = 30;

/** The series' coming episode, asked of TMDB at most twice a day. */
export async function seriesFacts(
    item: Media,
    tmdb: UserData['tmdb'],
    signal: AbortSignal,
    store: Storage = window.localStorage
) {
    const now = Date.now();
    const known = keptCalendar(store, item.id, now);
    if (known) return known;
    const api = new TmdbApiClient(signal);
    const language = toTmdbLanguage(tmdb.language || 'tr');
    const key = tmdb.apiKey.trim();
    const title = mediaTitle(item);
    const year = Number(String(item.year || '').slice(0, 4)) || null;
    const id =
        item.metadata?.tmdbId ??
        (await api.searchTv(title, year, language, key))[0]?.id ??
        (year ? (await api.searchTv(title, null, language, key))[0]?.id : 0);
    const facts = id
        ? calendarFacts(await api.getTvDetails(id, language, key))
        : {};
    keepCalendar(store, item.id, facts, now);
    return facts;
}

const code = (episode: CalendarEpisode) =>
    `${episode.season}. sezon ${episode.episode}. bölüm${episode.name ? ` · ${episode.name}` : ''}`;

/** Mimet "Dizi takvimi": when the followed series' next episodes air. */
export function CalendarDialog({
    tv,
    close,
    open,
}: {
    tv: TvModel;
    close: () => void;
    open: (item: Media) => void;
}) {
    const [series] = useState(() =>
        followedSeries(tv.data, tv.data.activeId, FOLLOWED)
    );
    const [rows, setRows] = useState<CalendarRow<Media>[]>([]);
    const [busy, setBusy] = useState(true);
    const [failed, setFailed] = useState(0);
    const enabled = tv.data.tmdb.enabled && !!tv.data.tmdb.apiKey.trim();
    useEffect(() => {
        if (!enabled) return;
        const abort = new AbortController();
        void (async () => {
            const found: CalendarRow<Media>[] = [];
            let errors = 0;
            for (const item of series) {
                try {
                    found.push({
                        item,
                        ...(await seriesFacts(
                            item,
                            tv.data.tmdb,
                            abort.signal
                        )),
                    });
                } catch {
                    errors++;
                }
                if (abort.signal.aborted) return;
                setRows(found.slice());
            }
            setFailed(errors);
            setBusy(false);
        })();
        return () => abort.abort();
    }, []);
    const now = Date.now();
    const { coming, waiting } = calendarRows(rows, now);
    return (
        <TvDialog title="Dizi takvimi" close={close} className="home-tool">
            <p class="muted" role="status">
                {!enabled
                    ? 'Tarihler TMDB’den gelir. Ayarlar › TMDB bölümünden anahtarını ekleyince burada görünür.'
                    : !series.length
                      ? 'Bir diziyi Listem’e ekle ya da bir bölümünü izle; yeni bölüm tarihi burada görünür.'
                      : busy
                        ? `Tarihler alınıyor… ${rows.length}/${series.length}`
                        : failed && failed === series.length
                          ? 'TMDB’ye ulaşılamadı. Biraz sonra tekrar dene.'
                          : 'İlk yayın tarihleridir; bölüm kaynağına biraz daha geç gelebilir.'}
            </p>
            <div class="tv-picker-options">
                {coming.map((row) => (
                    <button
                        key={row.item.id}
                        class="calendar-row"
                        data-focus={`calendar-${row.item.id}`}
                        onClick={() => open(row.item)}
                    >
                        <span>
                            <strong>{mediaTitle(row.item)}</strong>
                            <small>{row.next ? code(row.next) : ''}</small>
                        </span>
                        <span class="calendar-date">
                            {row.next ? calendarDate(row.next.date, now) : ''}
                        </span>
                    </button>
                ))}
                {!busy && waiting.length ? (
                    <>
                        <h3>Yeni bölüm tarihi belli olmayanlar</h3>
                        {waiting.map((row) => (
                            <button
                                key={row.item.id}
                                class="calendar-row"
                                data-focus={`calendar-${row.item.id}`}
                                onClick={() => open(row.item)}
                            >
                                <span>
                                    <strong>{mediaTitle(row.item)}</strong>
                                    <small>
                                        {row.last
                                            ? `Son bölüm: ${calendarDate(row.last.date, now)}`
                                            : 'TMDB’de tarih yok'}
                                    </small>
                                </span>
                            </button>
                        ))}
                    </>
                ) : null}
            </div>
        </TvDialog>
    );
}
