import { useEffect, useState } from 'preact/hooks';
import {
    hasWish,
    seasonWish,
    titleWish,
    type Wish,
} from '@iptvnator/shared/interfaces';
import type { ActorFilmographyCredit } from '@iptvnator/shared/tmdb';
import { mediaTitle, type Media } from '@iptvnator/tv/util';
import {
    awaitedSeason,
    dropWish,
    onWishesChange,
    saveWish,
    tvWishes,
} from './wishes';

/** Puts one title on the "Gelince haber ver" list, or takes it off. */
function WishToggle({
    wish,
    on,
    off,
    focusKey,
    failed,
}: {
    wish: Wish | null;
    on: string;
    off: string;
    focusKey: string;
    failed: (message: string) => void;
}) {
    const [, setRevision] = useState(0);
    useEffect(() => onWishesChange(() => setRevision((n) => n + 1)), []);
    if (!wish) return null;
    const set = hasWish(tvWishes(), wish.key);
    return (
        <button
            class="tv-toggle"
            aria-pressed={set}
            data-focus={focusKey}
            onClick={() => {
                if (set) dropWish(wish.key);
                else if (!saveWish(wish))
                    failed('Listeye eklenemedi: TV’nin hafızası dolu.');
            }}
        >
            {set ? `✓ ${on}` : off}
        </button>
    );
}

export function SeasonWishButton({
    item,
    episodes,
    failed,
}: {
    item: Media;
    episodes: Media[];
    failed: (message: string) => void;
}) {
    if (item.kind !== 'series' || !episodes.length) return null;
    const season = awaitedSeason(episodes);
    return (
        <WishToggle
            wish={seasonWish(
                item.providerId,
                mediaTitle(item),
                season,
                item.poster,
                Date.now()
            )}
            on={`${season}. sezon haber verilecek`}
            off="Yeni sezonu haber ver"
            focusKey="detail-season-wish"
            failed={failed}
        />
    );
}

export function CreditWishButton({
    credit,
    failed,
}: {
    credit: ActorFilmographyCredit;
    failed: (message: string) => void;
}) {
    return (
        <WishToggle
            wish={titleWish(
                credit.mediaType === 'movie' ? 'movie' : 'series',
                [credit.title],
                {
                    tmdbId: credit.tmdbId,
                    year: Number(credit.year) || undefined,
                    poster: credit.posterUrl ?? undefined,
                },
                Date.now()
            )}
            on="Gelince haber verilecek"
            off="Gelince haber ver"
            focusKey="credit-wish"
            failed={failed}
        />
    );
}
