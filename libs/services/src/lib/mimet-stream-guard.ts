import { InjectionToken } from '@angular/core';
import type {
    StreamGuardAnswer,
    StreamGuardHolder,
    StreamGuardUse,
} from '@iptvnator/shared/interfaces';

/** What the viewer is told while a stream waits for the account. */
export type MimetGuardPrompt =
    | { readonly kind: 'checking' }
    | {
          readonly kind: 'busy';
          readonly by: StreamGuardHolder;
          readonly working?: boolean;
      }
    | { readonly kind: 'silent'; readonly by?: StreamGuardHolder }
    /** Another device took over what played here. */
    | { readonly kind: 'moved'; readonly by?: StreamGuardHolder };

/** Another device, or something else here, took the account over. */
export type MimetGuardYield = (by: StreamGuardHolder | undefined) => void;

/**
 * Mimet: one stream at a time (stream-guard in shared interfaces). Players
 * ask here before they open an address. Provided by the web app; without a
 * provider nothing is guarded.
 */
export interface MimetStreamGuard {
    /** Opens without asking: a local file, another source, or already ours. */
    open(streamUrl: string): boolean;
    check(streamUrl: string): Promise<StreamGuardAnswer>;
    /** Has the other device stop; false when it did not confirm. */
    take(streamUrl: string, from: StreamGuardHolder): Promise<boolean>;
    /** The stream plays here now; answers how to say that it closed. */
    hold(
        streamUrl: string,
        use: Omit<StreamGuardUse, 'device'>,
        yielded: MimetGuardYield
    ): () => void;
    /** The account of the stream is known to allow one connection. */
    single(streamUrl: string): boolean;
    /** Something else streams, so a new download has to wait. */
    downloadMustWait(streamUrl: string): Promise<boolean>;
    /** Resumes this paused download once the account is free. */
    park(downloadId: number): void;
}

export const MIMET_STREAM_GUARD = new InjectionToken<MimetStreamGuard>(
    'MIMET_STREAM_GUARD'
);

const PLACES = { tv: 'AT_TV', pc: 'AT_PC', phone: 'AT_PHONE' } as const;

/** Message keys below `MIMET.GUARD.`, and the key of the `at` parameter. */
export function mimetGuardTexts(prompt: MimetGuardPrompt): {
    title: string;
    text: string;
    take?: string;
    at: string;
    name: string;
} {
    if (prompt.kind === 'checking')
        return { title: 'CHECKING', text: '', at: 'AT_OTHER', name: '' };
    const { by } = prompt;
    const at = !by ? 'AT_OTHER' : by.id === '' ? 'AT_HERE' : PLACES[by.device];
    const name = by?.title ?? '';
    if (prompt.kind === 'busy') {
        if (prompt.working) return { title: 'CLOSING', text: '', at, name };
        return by?.kind === 'record'
            ? {
                  title: 'RECORD_TITLE',
                  text: 'RECORD_TEXT',
                  take: 'RECORD_TAKE',
                  at,
                  name,
              }
            : {
                  title: 'BUSY_TITLE',
                  text: 'BUSY_TEXT',
                  take: 'BUSY_TAKE',
                  at,
                  name,
              };
    }
    return prompt.kind === 'moved'
        ? {
              title: 'MOVED_TITLE',
              text: 'MOVED_TEXT',
              take: 'MOVED_TAKE',
              at,
              name,
          }
        : {
              title: 'SILENT_TITLE',
              text: by ? 'SILENT_TEXT_BY' : 'SILENT_TEXT',
              take: 'SILENT_TAKE',
              at,
              name,
          };
}
