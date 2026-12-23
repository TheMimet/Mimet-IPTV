import { useEffect, useRef, useState } from 'preact/hooks';
import {
    readFoundWishes,
    titleWish,
    wishLabel,
} from '@iptvnator/shared/interfaces';
import {
    searchAwaitedTitles,
    TmdbApiClient,
    toTmdbLanguage,
    type AwaitedTitle,
} from '@iptvnator/shared/tmdb';
import { restoreFocus, TvDialog } from '@iptvnator/tv/ui';
import { sizedArtwork, type Media } from '@iptvnator/tv/util';
import {
    dropWish,
    onWishesChange,
    saveWish,
    tvWishes,
    wishMedia,
} from './wishes';
import type { TvModel } from './use-tv';

/** Mimet "Beklediklerim": what the viewer waits for, and adding to it. */
export function WishesDialog({
    tv,
    close,
    open,
    query: initial = '',
}: {
    tv: TvModel;
    close: () => void;
    open: (item: Media) => void;
    query?: string;
}) {
    const [, setRevision] = useState(0);
    const [query, setQuery] = useState(initial);
    const [results, setResults] = useState<AwaitedTitle[]>();
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const job = useRef<AbortController>();
    useEffect(() => {
        const off = onWishesChange(() => setRevision((n) => n + 1));
        return () => {
            off();
            job.current?.abort();
        };
    }, []);
    const tmdb = tv.data.tmdb;
    const canSearch = tmdb.enabled && !!tmdb.apiKey.trim();
    const name = query.trim();
    const add = (result: Omit<AwaitedTitle, 'id'> & { id?: number }) => {
        const wish = titleWish(
            result.kind,
            result.titles,
            { tmdbId: result.id, year: result.year, poster: result.poster },
            Date.now()
        );
        if (!wish) return;
        const saved = saveWish(wish);
        setMessage(
            saved
                ? `“${wish.titles[0]}” listeye eklendi. Kaynağına gelince haber verilecek.`
                : 'Listeye eklenemedi: TV’nin hafızası dolu.'
        );
        if (saved) {
            setResults(undefined);
            setQuery('');
            // The pressed row is gone; the remote must not lose its place.
            restoreFocus('wish-query');
        }
    };
    const search = async () => {
        if (name.length < 2) return;
        job.current?.abort();
        const abort = new AbortController();
        job.current = abort;
        setBusy(true);
        setMessage('');
        try {
            const found = await searchAwaitedTitles(
                new TmdbApiClient(abort.signal),
                name,
                toTmdbLanguage(tmdb.language || 'tr'),
                tmdb.apiKey.trim()
            );
            if (abort.signal.aborted) return;
            setResults(found);
            if (!found.length) setMessage('Bu adla film veya dizi bulunamadı.');
        } catch {
            if (!abort.signal.aborted)
                setMessage('TMDB’ye ulaşılamadı. Biraz sonra tekrar dene.');
        } finally {
            if (job.current === abort) setBusy(false);
        }
    };
    const wishes = tvWishes();
    const found = readFoundWishes(window.localStorage);
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    return (
        <TvDialog title="Beklediklerim" close={close} className="home-tool">
            <div class="tv-picker-options">
                <p class="muted">
                    Kaynağında olmayan bir film veya diziyi ekle; gelince TV,
                    telefon ve bilgisayar haber verir. Yeni sezon için dizinin
                    sayfasındaki “Yeni sezonu haber ver” düğmesini kullan.
                </p>
                <div class="wish-search">
                    <input
                        type="search"
                        aria-label="Film veya dizi adı"
                        placeholder="Film veya dizi adı"
                        data-focus="wish-query"
                        value={query}
                        onInput={(e) => setQuery(e.currentTarget.value)}
                    />
                    {canSearch ? (
                        <button
                            data-focus="wish-search"
                            disabled={busy || name.length < 2}
                            onClick={() => void search()}
                        >
                            {busy ? 'Aranıyor…' : 'Ara'}
                        </button>
                    ) : (
                        <>
                            <button
                                disabled={name.length < 2}
                                onClick={() =>
                                    add({ kind: 'movie', titles: [name] })
                                }
                            >
                                Film olarak ekle
                            </button>
                            <button
                                disabled={name.length < 2}
                                onClick={() =>
                                    add({ kind: 'series', titles: [name] })
                                }
                            >
                                Dizi olarak ekle
                            </button>
                        </>
                    )}
                </div>
                {message ? <p role="status">{message}</p> : null}
                {results?.map((result) => (
                    <button
                        key={`${result.kind}${result.id}`}
                        class="wish-row"
                        data-focus={`wish-result-${result.kind}-${result.id}`}
                        onClick={() => add(result)}
                    >
                        {result.poster ? (
                            <img
                                src={sizedArtwork(result.poster, 185)}
                                alt=""
                            />
                        ) : null}
                        <span>
                            <strong>{result.titles[0]}</strong>
                            <small>
                                {result.kind === 'movie' ? 'Film' : 'Dizi'}
                                {result.year ? ` · ${result.year}` : ''}
                            </small>
                        </span>
                        <span>+ Ekle</span>
                    </button>
                ))}
                {wishes.length ? <h3>Listen</h3> : null}
                {wishes.map((wish) => {
                    const hit = found[wish.key];
                    const media = hit && wishMedia(source, wish, hit);
                    return (
                        <div class="wish-item" key={wish.key}>
                            <span>
                                <strong>{wishLabel(wish)}</strong>
                                <small class={hit ? 'is-found' : ''}>
                                    {hit ? '✓ Kaynağına geldi' : 'Bekleniyor'}
                                </small>
                            </span>
                            {media ? (
                                <button
                                    class="primary"
                                    data-focus={`wish-open-${wish.key}`}
                                    onClick={() => open(media)}
                                >
                                    Aç
                                </button>
                            ) : null}
                            <button
                                data-focus={`wish-drop-${wish.key}`}
                                onClick={() => {
                                    dropWish(wish.key);
                                    restoreFocus('wish-query');
                                }}
                            >
                                Kaldır
                            </button>
                        </div>
                    );
                })}
            </div>
        </TvDialog>
    );
}
