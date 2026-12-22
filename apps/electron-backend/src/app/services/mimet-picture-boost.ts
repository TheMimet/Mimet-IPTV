import { app } from 'electron';

/**
 * Mimet picture enhancement for the embedded player. RTX and recent Intel
 * graphics upscale the picture in their own driver; every other card gets a
 * light sharpening and debanding inside mpv. `mimet-upscale` is not an mpv
 * option: the Windows addon turns it into a filter once it knows the file.
 */
const SHARPEN = ['sharpen=0.4', 'deband=yes'];

let options: string[] = SHARPEN;
let detected: Promise<void> | null = null;

/** The session lines for a graphics card, by the name its driver reports. */
export function pictureBoostFor(renderer: string): string[] {
    if (/nvidia/i.test(renderer) && /\brtx\b/i.test(renderer))
        return ['mimet-upscale=nvidia', 'deband=yes'];
    if (/intel/i.test(renderer) && /\b(arc|xe)\b/i.test(renderer))
        return ['mimet-upscale=intel', 'deband=yes'];
    return SHARPEN;
}

/** Looks at the graphics card once; until then sharpening is used. */
export function detectPictureBoost(): Promise<void> {
    detected ??= app
        .getGPUInfo('complete')
        .then((info) => {
            const attributes = (
                info as { auxAttributes?: { glRenderer?: unknown } }
            )?.auxAttributes;
            options = pictureBoostFor(String(attributes?.glRenderer ?? ''));
        })
        .catch(() => undefined);
    return detected;
}

export function pictureBoostOptions(): string[] {
    return options;
}
