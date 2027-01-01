import { useEffect, useRef, useState } from 'preact/hooks';
import {
    REMOTE_LINK_RELAY,
    StreamGuard,
    guardListener,
    relayWay,
    remoteDetour,
    streamGuardTopics,
    watchSyncAccount,
    watchSyncEndpoint,
    type StreamGuardAnswer,
    type StreamGuardHolder,
    type StreamGuardUse,
} from '@iptvnator/shared/interfaces';
import { tvLog } from '@iptvnator/tv/data-access';
import { TvDialog } from '@iptvnator/tv/ui';
import type { Media, ProviderClient, UserData } from '@iptvnator/tv/util';

/**
 * Mimet: one stream at a time (stream-guard in shared interfaces). Before
 * the TV opens a stream it asks the PC and the phone; when one of them is
 * streaming, a dialog offers to close it there and watch here. When another
 * device takes over, the TV closes its stream at once.
 */

export type GuardPrompt =
    | { kind: 'checking' }
    | { kind: 'busy'; by: StreamGuardHolder; item: Media; working?: boolean }
    | { kind: 'silent'; by?: StreamGuardHolder; item: Media }
    /** Another device took over what played here. */
    | { kind: 'moved'; by?: StreamGuardHolder; item: Media };

/** A quick answer needs no "checking" note. */
const NOTE_AFTER_MS = 700;
/** "TV'de aç" on the phone already says where to watch. */
const TRUST_MS = 20_000;
let trustedUntil = 0;
export function trustNextPlay() {
    trustedUntil = Date.now() + TRUST_MS;
}

function relay(): string {
    try {
        return localStorage.getItem('mimet:remote-relay') || REMOTE_LINK_RELAY;
    } catch {
        return REMOTE_LINK_RELAY;
    }
}

function useOf(item: Media): StreamGuardUse {
    const episode = item.kind === 'episode';
    return {
        device: 'tv',
        kind: item.kind === 'live' ? 'live' : episode ? 'episode' : 'movie',
        title:
            episode && item.seriesTitle
                ? `${item.seriesTitle}${item.season && item.episode ? ` · ${item.season}. sezon ${item.episode}. bölüm` : ''}`
                : item.title,
    };
}

export function useStreamGuard(
    { data, storageReady }: { data: UserData; storageReady: boolean },
    provider: { current?: ProviderClient },
    playing: Media | undefined,
    stop: () => void,
    play: (item: Media) => unknown
) {
    const [prompt, setPrompt] = useState<GuardPrompt>();
    const answer = useRef<((take: boolean) => void) | undefined>();
    const latest = useRef({ provider, stop, play });
    latest.current = { provider, stop, play };
    const guard = useRef<StreamGuard>();
    const source = data.sources.find((s) => s.id === data.activeId);
    const account =
        source && source.provider === 'xtream'
            ? watchSyncAccount(source.url, source.username, source.password)
            : null;

    useEffect(() => {
        // Automated browsers stay off the real relay (as the watch sync).
        if (!storageReady || !account || !watchSyncEndpoint(window)) return;
        if (typeof EventSource === 'undefined') return;
        const way = relayWay(relay(), remoteDetour(window), (url, init) =>
            fetch(url, init)
        );
        const current = new StreamGuard({
            topics: streamGuardTopics(account),
            device: 'tv',
            relay: relay(),
            store: window.localStorage,
            fetch: way.fetch,
            listen: guardListener((url) => new EventSource(url)),
            usage: () => {
                const client = latest.current.provider.current;
                return client?.connections
                    ? client.connections()
                    : Promise.resolve(null);
            },
        });
        guard.current = current;
        const leave = () => {
            const last = current.leave();
            if (last && navigator.sendBeacon)
                navigator.sendBeacon(way.beacon(last.url), last.body);
        };
        window.addEventListener('pagehide', leave);
        return () => {
            window.removeEventListener('pagehide', leave);
            leave();
            if (guard.current === current) guard.current = undefined;
        };
    }, [storageReady, account ? account.id : '']);

    // What plays here is announced, and closed when another device takes over.
    const playingId = playing ? playing.id : '';
    useEffect(() => {
        const current = guard.current;
        if (!current) return;
        if (!playing) {
            current.release();
            return;
        }
        current.hold(useOf(playing), (by) => {
            tvLog().info('guard', `Stream moved to the ${by?.device ?? '?'}`);
            latest.current.stop();
            setPrompt({ kind: 'moved', by, item: playing });
        });
    }, [playingId]);

    function ask(next: GuardPrompt, signal: AbortSignal): Promise<boolean> {
        return new Promise((resolve) => {
            const done = (take: boolean) => {
                answer.current = undefined;
                signal.removeEventListener('abort', cancel);
                resolve(take);
            };
            const cancel = () => {
                setPrompt(undefined);
                done(false);
            };
            signal.addEventListener('abort', cancel);
            answer.current = done;
            setPrompt(next);
        });
    }

    /** Whether this item may open its stream now; asks the viewer if needed. */
    async function clear(item: Media, signal: AbortSignal): Promise<boolean> {
        const current = guard.current;
        if (!current || current.holding) return true;
        const note = setTimeout(
            () => setPrompt({ kind: 'checking' }),
            NOTE_AFTER_MS
        );
        let result: StreamGuardAnswer;
        try {
            result = await current.check();
        } finally {
            clearTimeout(note);
            setPrompt((shown) =>
                shown && shown.kind === 'checking' ? undefined : shown
            );
        }
        if (signal.aborted) return false;
        if (result.state === 'free') return true;
        tvLog().info(
            'guard',
            result.state === 'busy'
                ? `The ${result.by.device} is streaming`
                : 'The account is in use, nobody answers'
        );
        if (result.state === 'busy') {
            const { by } = result;
            const trusted = by.kind === 'download' || Date.now() < trustedUntil;
            trustedUntil = 0;
            if (!trusted && !(await ask({ kind: 'busy', by, item }, signal)))
                return false;
            setPrompt({ kind: 'busy', by, item, working: true });
            const closed = await current.take(by);
            setPrompt(undefined);
            if (signal.aborted) return false;
            if (closed) return true;
            return ask({ kind: 'silent', by, item }, signal);
        }
        return ask({ kind: 'silent', by: result.by, item }, signal);
    }

    return {
        clear,
        prompt,
        /** The dialog's buttons: go on here, or leave it. */
        answer: (take: boolean) => {
            const shown = prompt;
            setPrompt(undefined);
            if (answer.current) answer.current(take);
            else if (take && shown && shown.kind === 'moved') {
                trustNextPlay();
                void latest.current.play(shown.item);
            }
        },
    };
}

const WHERE = { tv: 'Diğer TV', pc: 'Bilgisayar', phone: 'Telefon' };
const AT = { tv: 'Diğer TV’de', pc: 'Bilgisayarda', phone: 'Telefonda' };

export function StreamGuardDialog({
    guard,
}: {
    guard: ReturnType<typeof useStreamGuard>;
}) {
    const { prompt, answer } = guard;
    if (!prompt) return null;
    if (
        prompt.kind === 'checking' ||
        (prompt.kind === 'busy' && prompt.working)
    )
        return (
            <div class="guard-note" role="status">
                {prompt.kind === 'checking'
                    ? 'Hesap kontrol ediliyor…'
                    : `${WHERE[prompt.by.device]} yayını kapatıyor…`}
            </div>
        );
    const at = prompt.by ? AT[prompt.by.device] : '';
    const name = prompt.by?.title;
    const [title, text, take, leave] =
        prompt.kind === 'busy'
            ? prompt.by.kind === 'record'
                ? [
                      `${at} kayıt sürüyor`,
                      'Hesabın aynı anda tek yayına izin veriyor. Burada izlersen kayıt durur.',
                      'Kaydı durdur, burada izle',
                      'Vazgeç',
                  ]
                : [
                      `${at} yayın açık`,
                      'Hesabın aynı anda tek yayına izin veriyor. Orada kapatıp burada devam edeyim mi?',
                      'Orada kapat, burada izle',
                      'Vazgeç',
                  ]
            : prompt.kind === 'moved'
              ? [
                    `Yayın ${at ? at.toLocaleLowerCase('tr').replace('tv', 'TV') : 'başka cihazda'} açıldı`,
                    'Hesabın tek yayına izin verdiği için burada kapatıldı.',
                    'Burada devam et',
                    'Tamam',
                ]
              : [
                    'Hesabın kullanımda görünüyor',
                    prompt.by
                        ? `${at} yayın açık kalmış olabilir ama cevap vermiyor. Orayı kapattıysan burada izleyebilirsin.`
                        : 'Başka bir cihazda yayın açık olabilir. İki yayın birden açılırsa hesabın engellenebilir.',
                    'Yine de burada izle',
                    'Vazgeç',
                ];
    return (
        <TvDialog
            title={title}
            close={() => answer(false)}
            className="guard-dialog"
        >
            {name ? <strong class="guard-title">{name}</strong> : null}
            <p>{text}</p>
            <div class="guard-actions">
                <button
                    class={prompt.kind === 'busy' ? 'primary' : ''}
                    data-focus="guard-take"
                    data-dialog-initial={
                        prompt.kind === 'busy' ? true : undefined
                    }
                    onClick={() => answer(true)}
                >
                    {take}
                </button>
                <button
                    class={prompt.kind === 'busy' ? '' : 'primary'}
                    data-focus="guard-leave"
                    data-dialog-initial={
                        prompt.kind === 'busy' ? undefined : true
                    }
                    onClick={() => answer(false)}
                >
                    {leave}
                </button>
            </div>
        </TvDialog>
    );
}
