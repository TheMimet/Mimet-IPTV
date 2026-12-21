import {
    fetchCriticScores,
    type CriticScores,
} from '@iptvnator/shared/interfaces';
import type { Media } from '@iptvnator/tv/util';
import { useEffect, useState } from 'preact/hooks';

/** Rotten Tomatoes uses 60% as the fresh/rotten line for both scores. */
const FRESH = 60;

function storage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

/**
 * Rotten Tomatoes scores for a film or series detail page. Waits for TMDB
 * enrichment (a TMDB id finds the exact page); without one it asks by title.
 */
export function useCriticScores(item: Media | undefined, waiting: boolean) {
    const [scores, setScores] = useState<{
        key: string;
        value: CriticScores | null;
    }>();
    const kind =
        item?.kind === 'movie' || item?.kind === 'series' ? item.kind : null;
    const key = item && kind ? `${item.sourceId}:${item.id}` : '';
    const tmdbId = item?.metadata?.tmdbId;
    useEffect(() => {
        if (!item || !kind || waiting) return;
        const store = storage();
        // Automated browsers stay off the real service unless pointed at one.
        if (navigator.webdriver && !store?.getItem('mimet:ratings-endpoint'))
            return;
        let live = true;
        fetchCriticScores(
            (url) => fetch(url),
            {
                kind,
                title: item.title,
                year: item.metadata?.year || item.year,
                tmdbId,
            },
            store
        ).then((value) => {
            if (live) setScores({ key, value });
        });
        return () => {
            live = false;
        };
    }, [key, tmdbId, waiting]);
    return scores && scores.key === key ? scores.value : null;
}

function Tomato({ fresh }: { fresh: boolean }) {
    return (
        <svg class="rt-icon" viewBox="0 0 24 24" aria-hidden="true">
            {fresh ? (
                <g>
                    <circle cx="12" cy="13.5" r="9" fill="#fa320a" />
                    <path
                        d="M12 5c-1.5-2-4-2.5-5.5-1.5 1.5.3 2.6 1.1 3.2 2.1-1.6-.4-3.4.1-4.4 1.2 2-.2 3.8.3 5 1.4L12 6.5l1.7 1.7c1.2-1.1 3-1.6 5-1.4-1-1.1-2.8-1.6-4.4-1.2.6-1 1.7-1.8 3.2-2.1C16 2.5 13.5 3 12 5z"
                        fill="#00912d"
                    />
                </g>
            ) : (
                <path
                    d="M12 2.5l2 4.2 4.2-2.2-1 4.6 4.6 1-3.6 3 3 3.6-4.6-.4.4 4.6-4-2.6-1 4.2-1.6-4.2-4 2.6.6-4.6-4.6.4 3-3.6-3.6-3 4.6-1-1-4.6 4.2 2.2z"
                    fill="#0ac855"
                />
            )}
        </svg>
    );
}

function Popcorn({ fresh }: { fresh: boolean }) {
    return (
        <svg class="rt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
                d="M5 9.5h14l-2 12.5H7z"
                fill={fresh ? '#fa320a' : '#0ac855'}
            />
            <path
                d="M9.2 9.5l.6 12.5M14.8 9.5l-.6 12.5"
                stroke="#fff"
                stroke-width="1.6"
            />
            {fresh ? (
                <g fill="#ffd34d">
                    <circle cx="7.5" cy="8" r="2.6" />
                    <circle cx="12" cy="6.3" r="3" />
                    <circle cx="16.5" cy="8" r="2.6" />
                </g>
            ) : null}
        </svg>
    );
}

/** Chips for the detail page's chip row; nothing when there is no score. */
export function criticScoreChips(scores: CriticScores | null) {
    if (!scores) return [];
    const chips = [];
    if (scores.critics !== undefined)
        chips.push(
            <li
                key="rt-critics"
                class="rt-chip"
                aria-label={`Rotten Tomatoes critics: ${scores.critics}%`}
            >
                <Tomato fresh={scores.critics >= FRESH} />
                {scores.critics}%
                {scores.certified ? (
                    <span class="rt-certified">Certified Fresh</span>
                ) : null}
            </li>
        );
    if (scores.audience !== undefined)
        chips.push(
            <li
                key="rt-audience"
                class="rt-chip"
                aria-label={`Rotten Tomatoes audience: ${scores.audience}%`}
            >
                <Popcorn fresh={scores.audience >= FRESH} />
                {scores.audience}%
            </li>
        );
    return chips;
}
