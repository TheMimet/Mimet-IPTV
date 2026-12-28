/**
 * Mimet: what the devices of one account tell each other about their
 * streams (stream-guard). Plain ES2015: also runs on the LG TV.
 */
export type StreamGuardDevice = 'tv' | 'pc' | 'phone';
export type StreamGuardKind =
    | 'movie'
    | 'episode'
    | 'live'
    | 'record'
    /** Gives way by itself, nobody is asked. */
    | 'download';

export interface StreamGuardUse {
    device: StreamGuardDevice;
    kind: StreamGuardKind;
    title: string;
}

/** Another device's use, with its id. */
export interface StreamGuardHolder extends StreamGuardUse {
    id: string;
}

export type StreamGuardNote =
    | {
          t: 'on' | 'here';
          d: string;
          v: StreamGuardDevice;
          k: StreamGuardKind;
          x: string;
      }
    | { t: 'off' | 'ask'; d: string }
    | { t: 'stop'; d: string; to: string; v: StreamGuardDevice };

const KINDS = ['movie', 'episode', 'live', 'record', 'download'];
const DEVICES = ['tv', 'pc', 'phone'];

export function parseNote(value: unknown): StreamGuardNote | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const d = raw['d'];
    if (typeof d !== 'string' || !/^[a-z0-9]{4,20}$/.test(d)) return null;
    const v =
        DEVICES.indexOf(String(raw['v'])) >= 0
            ? (raw['v'] as StreamGuardDevice)
            : 'pc';
    switch (raw['t']) {
        case 'on':
        case 'here':
            return {
                t: raw['t'],
                d,
                v,
                k:
                    KINDS.indexOf(String(raw['k'])) >= 0
                        ? (raw['k'] as StreamGuardKind)
                        : 'movie',
                x: typeof raw['x'] === 'string' ? raw['x'].slice(0, 200) : '',
            };
        case 'off':
        case 'ask':
            return { t: raw['t'], d };
        case 'stop':
            return typeof raw['to'] === 'string'
                ? { t: 'stop', d, to: raw['to'], v }
                : null;
    }
    return null;
}

export function holderOf(note: StreamGuardNote): StreamGuardHolder | undefined {
    return note.t === 'on' || note.t === 'here'
        ? { id: note.d, device: note.v, kind: note.k, title: note.x }
        : undefined;
}
