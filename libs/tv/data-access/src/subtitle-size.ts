import { lunaCall } from './luna';
import { tvLog } from './tv-log';

/**
 * Mimet: subtitle size on the TV, in the desktop player's units (MPV
 * sub-font-size, 38 = normal) so the same choice travels between devices.
 */
export const SUBTITLE_SIZE_STEPS: { value: number; label: string }[] = [
    { value: 30, label: 'Small' },
    { value: 38, label: 'Normal' },
    { value: 48, label: 'Large' },
    { value: 60, label: 'Extra large' },
];
const NORMAL = 38;

/** The TV step closest to any size (the desktop has a free slider). */
export function subtitleSizeStep(size: number | undefined): number {
    const n = Number(size);
    if (!isFinite(n) || n <= 0) return NORMAL;
    let best = SUBTITLE_SIZE_STEPS[0].value;
    for (const step of SUBTITLE_SIZE_STEPS)
        if (Math.abs(step.value - n) < Math.abs(best - n)) best = step.value;
    return best;
}

const STYLE_ID = 'mimet-subtitle-size';
let lunaSizeSet = false;

/**
 * Subtitles drawn by the page (text tracks) follow a ::cue rule; subtitles
 * of the TV's own pipeline (embedded MKV tracks) get the pipeline's font
 * size, best effort: a refusal is only logged.
 */
export function applySubtitleSize(
    video: HTMLVideoElement | null,
    size: number | undefined
) {
    const step = subtitleSizeStep(size);
    const scale = step / NORMAL;
    let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.appendChild(style);
    }
    const rule =
        step === NORMAL ? '' : `video::cue{font-size:${scale.toFixed(2)}em}`;
    if (style.textContent !== rule) style.textContent = rule;
    const mediaId = video && (video as { mediaId?: string }).mediaId;
    if (!mediaId || (step === NORMAL && !lunaSizeSet)) return;
    lunaSizeSet = step !== NORMAL;
    const index = SUBTITLE_SIZE_STEPS.findIndex((s) => s.value === step);
    const controller = new AbortController();
    void lunaCall(
        'luna://com.webos.media/setSubtitleFontSize',
        { mediaId, fontSize: index + 1 },
        controller.signal,
        3000
    )
        .then((reply) => {
            if (!reply || reply.returnValue === false)
                tvLog().info('player', 'Subtitle size: TV pipeline refused');
        })
        .catch(() => undefined);
}
