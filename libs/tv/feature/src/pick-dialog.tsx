import { useEffect, useRef, useState } from 'preact/hooks';
import { restoreFocus, TvDialog } from '@iptvnator/tv/ui';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    PICK_GENRES,
    PICK_LENGTHS,
    PICK_SCORES,
    pickEndpoint,
    type PickLength,
} from '@iptvnator/shared/interfaces';
import { mediaTitle, sizedArtwork, type Media } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import { pickFilms, type PickChoice, type PickedFilm } from './pick-films';
import type { TvModel } from './use-tv';

/** Kept while the app runs, so the next evening starts from the same taste. */
let lastChoice: PickChoice = { genre: '', score: 0, length: 'any' };

type Suggestion = { media: Media; film?: PickedFilm['film'] };

/** The year, unless the source's title already says it. */
function yearOf({ media, film }: Suggestion) {
    const year = film?.year ?? media.year;
    return year && mediaTitle(media).indexOf(String(year)) < 0
        ? String(year).slice(0, 4)
        : '';
}

function Chips<T extends string | number>({
    label,
    options,
    value,
    choose,
}: {
    label: string;
    options: { id: T; label: string }[];
    value: T;
    choose: (id: T) => void;
}) {
    return (
        <div class="tool-chips" role="group" aria-label={label}>
            <span class="muted">{label}</span>
            {options.map((option) => (
                <button
                    key={option.id}
                    aria-pressed={option.id === value}
                    class={option.id === value ? 'is-on' : ''}
                    onClick={() => choose(option.id)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

/**
 * Mimet "Ne izlesem?": genre, score and length, then one unwatched film of
 * the source at a time. With nothing chosen it stays the quick random pick.
 */
export function PickDialog({
    tv,
    close,
    open,
    random,
}: {
    tv: TvModel;
    close: () => void;
    open: (item: Media) => void;
    /** Any title of the source, without Rotten Tomatoes. */
    random: (signal: AbortSignal) => Promise<Media | undefined>;
}) {
    const [choice, setChoice] = useState(lastChoice);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [current, setCurrent] = useState<Suggestion>();
    const queue = useRef<{ key: string; films: PickedFilm[]; at: number }>();
    const job = useRef<AbortController>();
    useEffect(() => () => job.current?.abort(), []);
    const change = (part: Partial<PickChoice>) => {
        lastChoice = { ...choice, ...part };
        setChoice(lastChoice);
        setMessage('');
    };
    async function next() {
        const client = tv.guideClient;
        if (busy || !client) return;
        job.current?.abort();
        const abort = new AbortController();
        job.current = abort;
        setBusy(true);
        setMessage('');
        try {
            const plain =
                !choice.genre && !choice.score && choice.length === 'any';
            const suggestion = plain
                ? await random(abort.signal).then((media) => media && { media })
                : await fromList(abort.signal);
            if (abort.signal.aborted) return;
            setCurrent(suggestion);
            if (!suggestion)
                setMessage(
                    'Kaynağında bu seçime uyan, izlemediğin bir film bulunamadı. Puanı veya süreyi gevşetip tekrar dene.'
                );
            else restoreFocus('pick-open');
        } catch {
            if (abort.signal.aborted) return;
            tvLog().warn('pick', 'The film list could not be read');
            setMessage(
                'Rotten Tomatoes listesi şu an alınamadı. Biraz sonra tekrar dene.'
            );
        } finally {
            if (job.current === abort) setBusy(false);
        }
    }
    async function fromList(
        signal: AbortSignal
    ): Promise<Suggestion | undefined> {
        const client = tv.guideClient;
        const key = JSON.stringify([tv.data.activeId, choice]);
        let list = queue.current;
        if (list?.key !== key || list.at >= list.films.length) {
            const endpoint = pickEndpoint(
                window.localStorage,
                navigator.webdriver
            );
            if (!client?.eachTitle || !endpoint) return undefined;
            const films = await pickFilms(
                client,
                tv.data,
                choice,
                endpoint,
                hiddenOf(tv.data.activeId),
                signal
            );
            list = { key, films, at: 0 };
            tvLog().info('pick', `${films.length} film(s) fit the choice`);
        }
        queue.current = { ...list, at: list.at + 1 };
        return list.films[list.at];
    }
    const film = current?.film;
    return (
        <TvDialog title="Ne izlesem?" close={close} className="home-tool">
            <div class="tv-picker-options">
                {current ? (
                    <div class="pick-card">
                        {current.media.poster ? (
                            <img
                                src={sizedArtwork(current.media.poster, 185)}
                                alt=""
                            />
                        ) : null}
                        <div>
                            <h3>{mediaTitle(current.media)}</h3>
                            <p class="muted">
                                {[
                                    yearOf(current),
                                    film?.minutes && `${film.minutes} dakika`,
                                    film &&
                                        `Rotten Tomatoes eleştirmen puanı %${film.critics}`,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </p>
                            <div class="tool-actions">
                                <button
                                    class="primary"
                                    data-focus="pick-open"
                                    onClick={() => open(current.media)}
                                >
                                    Aç
                                </button>
                                <button
                                    data-focus="pick-next"
                                    disabled={busy}
                                    onClick={() => void next()}
                                >
                                    Başka öner
                                </button>
                            </div>
                        </div>
                    </div>
                ) : null}
                <Chips
                    label="Tür"
                    value={choice.genre}
                    options={[{ id: '', label: 'Farketmez' }].concat(
                        PICK_GENRES.map((g) => ({ id: g.id, label: g.tr }))
                    )}
                    choose={(genre) => change({ genre })}
                />
                <Chips
                    label="Puan"
                    value={choice.score}
                    options={[{ id: 0, label: 'Farketmez' }].concat(
                        PICK_SCORES.map((s) => ({ id: s, label: `%${s}+` }))
                    )}
                    choose={(score) => change({ score })}
                />
                <Chips<PickLength>
                    label="Süre"
                    value={choice.length}
                    options={PICK_LENGTHS.map((l) => ({
                        id: l.id,
                        label: l.tr,
                    }))}
                    choose={(length) => change({ length })}
                />
                {message ? <p role="status">{message}</p> : null}
                {busy ? (
                    <p role="status">
                        Kaynağındaki filmler taranıyor… İlk seferinde bir dakika
                        sürebilir.
                    </p>
                ) : null}
                <div class="tool-actions">
                    <button
                        class={current ? '' : 'primary'}
                        data-dialog-initial
                        data-focus="pick-run"
                        disabled={!tv.guideClient}
                        onClick={() => void next()}
                    >
                        Film öner
                    </button>
                </div>
            </div>
        </TvDialog>
    );
}
