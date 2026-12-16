import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { TvDialog } from '@iptvnator/tv/ui';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    downloadSubtitle,
    parseSubtitles,
    searchSubtitles,
    subtitleSearchEndpoint,
    SubtitleServiceError,
    type SubtitleCue,
    type SubtitleResult,
} from '@iptvnator/shared/interfaces';
import { mediaTitle, seriesForEpisode, type Media } from '@iptvnator/tv/util';

/**
 * Mimet: subtitles from OpenSubtitles for a film or episode that has none
 * (or whose own are out of sync), shown as the page's own text track so
 * the timing can be moved in half-second steps.
 */
const LABEL = 'OpenSubtitles';
const STEP = 0.5;

type Cue = { startTime: number; endTime: number };
type CueTrack = TextTrack & { cues: TextTrackCueList | null };
declare const VTTCue: {
    new (start: number, end: number, text: string): Cue;
};

function ownTrack(video: HTMLVideoElement): CueTrack {
    for (let i = 0; i < video.textTracks.length; i++)
        if (video.textTracks[i].label === LABEL)
            return video.textTracks[i] as CueTrack;
    return video.addTextTrack('subtitles', LABEL, 'tr') as CueTrack;
}

function clearTrack(track: CueTrack) {
    const cues = track.cues;
    if (!cues) return;
    for (let i = cues.length - 1; i >= 0; i--) track.removeCue(cues[i]);
}

function show(video: HTMLVideoElement, cues: SubtitleCue[], offset: number) {
    const track = ownTrack(video);
    track.mode = 'hidden';
    clearTrack(track);
    cues.forEach((cue) => {
        const start = cue.start + offset;
        const end = cue.end + offset;
        if (end > 0)
            track.addCue(
                new VTTCue(Math.max(0, start), end, cue.text) as never
            );
    });
    for (let i = 0; i < video.textTracks.length; i++)
        if (video.textTracks[i] !== track)
            video.textTracks[i].mode = 'disabled';
    track.mode = 'showing';
}

function hide(video: HTMLVideoElement | null) {
    if (!video) return;
    for (let i = 0; i < video.textTracks.length; i++)
        if (video.textTracks[i].label === LABEL) {
            clearTrack(video.textTracks[i] as CueTrack);
            video.textTracks[i].mode = 'disabled';
        }
}

function request(item: Media) {
    const series = seriesForEpisode(item);
    return {
        title: mediaTitle(item),
        year: item.year,
        kind:
            item.kind === 'episode' ? ('episode' as const) : ('movie' as const),
        season: item.kind === 'episode' ? item.season : undefined,
        episode: item.kind === 'episode' ? item.episode : undefined,
        tmdbId:
            item.kind === 'episode'
                ? series?.metadata?.tmdbId
                : item.metadata?.tmdbId,
    };
}

export function useSubtitleSearch(
    video: RefObject<HTMLVideoElement>,
    item: Media | undefined
) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [results, setResults] = useState<SubtitleResult[]>();
    const [active, setActive] = useState<{ id: string; name: string }>();
    const [offset, setOffset] = useState(0);
    const cues = useRef<SubtitleCue[]>([]);
    const job = useRef<AbortController>();
    const endpoint = subtitleSearchEndpoint(window);
    const fetchText = (url: string) =>
        fetch(url, { signal: job.current?.signal });
    useEffect(() => {
        job.current?.abort();
        hide(video.current);
        cues.current = [];
        setActive(undefined);
        setResults(undefined);
        setOffset(0);
        setOpen(false);
        setError('');
    }, [item?.id]);
    const run = async (work: () => Promise<void>) => {
        job.current?.abort();
        job.current = new AbortController();
        setBusy(true);
        setError('');
        try {
            await work();
        } catch (failure) {
            if (job.current?.signal.aborted) return;
            setError(
                failure instanceof SubtitleServiceError
                    ? failure.message
                    : 'Altyazı alınamadı. Bağlantıyı kontrol edip tekrar deneyin.'
            );
            tvLog().warn('subtitles', 'Subtitle search failed');
        } finally {
            setBusy(false);
        }
    };
    return {
        open,
        busy,
        error,
        results,
        active,
        offset,
        available: !!item && item.kind !== 'live',
        show: () => {
            setOpen(true);
            if (!results && item)
                void run(async () =>
                    setResults(
                        await searchSubtitles(
                            fetchText,
                            endpoint,
                            request(item)
                        )
                    )
                );
        },
        close: () => setOpen(false),
        choose: (result: SubtitleResult) =>
            run(async () => {
                const text = await downloadSubtitle(
                    fetchText,
                    endpoint,
                    result.id
                );
                const parsed = parseSubtitles(text);
                if (!parsed.length) throw new Error('empty');
                cues.current = parsed;
                if (video.current) show(video.current, parsed, offset);
                setActive({ id: result.id, name: result.name });
                setOpen(false);
            }),
        shift: (delta: number) => {
            const next = Math.round((offset + delta * STEP) * 10) / 10;
            setOffset(next);
            if (video.current && cues.current.length)
                show(video.current, cues.current, next);
        },
        remove: () => {
            hide(video.current);
            cues.current = [];
            setActive(undefined);
        },
    };
}

export type SubtitleSearch = ReturnType<typeof useSubtitleSearch>;

const signed = (value: number) =>
    `${value > 0 ? '+' : ''}${value.toFixed(1)} sn`;

export function SubtitleSearchDialog({ search }: { search: SubtitleSearch }) {
    if (!search.open) return null;
    return (
        <TvDialog
            title="Altyazı ara · OpenSubtitles"
            close={search.close}
            className="subtitle-search"
        >
            {search.active ? (
                <div class="subtitle-offset">
                    <span>Zamanlama: {signed(search.offset)}</span>
                    <button onClick={() => search.shift(-1)}>−0,5 sn</button>
                    <button onClick={() => search.shift(1)}>+0,5 sn</button>
                    <button onClick={search.remove}>Altyazıyı kaldır</button>
                </div>
            ) : null}
            {search.busy ? <p role="status">Aranıyor…</p> : null}
            {search.error ? <p role="alert">{search.error}</p> : null}
            {search.results && !search.results.length && !search.busy ? (
                <p>Bu başlık için altyazı bulunamadı.</p>
            ) : null}
            <ul>
                {(search.results ?? []).map((result) => (
                    <li key={result.id}>
                        <button
                            aria-pressed={search.active?.id === result.id}
                            disabled={search.busy}
                            onClick={() => void search.choose(result)}
                        >
                            <strong>{result.language.toUpperCase()}</strong>{' '}
                            {result.name || 'Altyazı'}{' '}
                            <small class="muted">
                                · {result.downloads} indirme
                                {result.trusted ? ' · güvenilir' : ''}
                                {result.hearingImpaired
                                    ? ' · işitme engelli'
                                    : ''}
                            </small>
                        </button>
                    </li>
                ))}
            </ul>
        </TvDialog>
    );
}
