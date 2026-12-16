import {
    canCatchUp,
    catchupMedia,
    type Media,
    type Program,
} from '@iptvnator/tv/util';
import { cachedNowNext, useGuideRevision } from './use-now-next';
import type { TvModel } from './use-tv';

const clock = (value: number) =>
    new Date(value).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });

/** Starts a broadcast that already aired (or the one on air) from its start. */
export function playCatchUp(tv: TvModel, channel: Media, program: Program) {
    void tv.play(catchupMedia(channel, program, Date.now()));
}

/** "Şimdi: …" under a channel name, once its schedule is known. */
export function NowLine({ id }: { id: string }) {
    const guide = cachedNowNext(id);
    return guide?.now ? (
        <span class="channel-now">Şimdi: {guide.now.title}</span>
    ) : null;
}

/** The player's now/next band for live TV, with "Baştan izle". */
export function LiveNowNext({ tv }: { tv: TvModel }) {
    useGuideRevision();
    const channel = tv.playing?.kind === 'live' ? tv.playing : undefined;
    const guide = cachedNowNext(channel?.id);
    if (!channel || !guide || (!guide.now && !guide.next)) return null;
    const now = guide.now;
    return (
        <div class="live-now-next">
            {now ? (
                <div class="live-now">
                    <span class="live-now-label">ŞİMDİ</span>
                    <strong>{now.title}</strong>
                    <span class="muted">
                        {clock(now.start)} – {clock(now.end)}
                    </span>
                    <span class="live-now-bar" aria-hidden="true">
                        <span
                            style={{
                                width: `${Math.round(guide.progress * 100)}%`,
                            }}
                        />
                    </span>
                    {canCatchUp(channel, now, Date.now()) ? (
                        <button
                            data-focus="player-catchup"
                            onClick={() => playCatchUp(tv, channel, now)}
                        >
                            ⟲ Baştan izle
                        </button>
                    ) : null}
                </div>
            ) : null}
            {guide.next ? (
                <div class="live-next">
                    <span class="live-now-label">SONRA</span>
                    <span>
                        {clock(guide.next.start)} · {guide.next.title}
                    </span>
                </div>
            ) : null}
        </div>
    );
}

export function HealthNotice({ message }: { message: string }) {
    return message ? (
        <div class="health-notice" role="status">
            ⚠ {message}
        </div>
    ) : null;
}
