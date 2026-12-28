import { effect, inject, Injectable, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    MIMET_STREAM_GUARD,
    mimetGuardTexts,
    type MimetGuardPrompt,
} from '@iptvnator/services';
import type {
    ExternalPlayerSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components/confirm-dialog';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { ExternalPlaybackService } from './external-playback.service';

/** Mimet: one stream at a time for MPV and VLC in their own windows. */
@Injectable({ providedIn: 'root' })
export class MimetExternalGuard {
    private readonly guard = inject(MIMET_STREAM_GUARD, { optional: true });
    private readonly external = inject(ExternalPlaybackService);
    private readonly dialog = inject(LazyMatDialog);
    private readonly translate = inject(TranslateService);
    private readonly confirm = inject(DialogService);
    private held?: { id: string; release: () => void };

    constructor() {
        effect(() => {
            const session = this.external.activeSession();
            untracked(() => {
                const held = this.held;
                if (
                    held &&
                    session &&
                    (session.id !== held.id ||
                        session.status === 'closed' ||
                        session.status === 'error')
                ) {
                    this.held = undefined;
                    held.release();
                }
            });
        });
    }

    /** Whether the player may open; asks the viewer when it matters. */
    async clear(streamUrl: string): Promise<boolean> {
        const guard = this.guard;
        if (!guard || guard.open(streamUrl)) return true;
        const answer = await guard
            .check(streamUrl)
            .catch(() => ({ state: 'free' as const }));
        if (answer.state === 'free') return true;
        if (answer.state === 'busy') {
            if (
                answer.by.kind !== 'download' &&
                !(await this.ask({ kind: 'busy', by: answer.by }))
            )
                return false;
            if (await guard.take(streamUrl, answer.by)) return true;
        }
        return this.ask({ kind: 'silent', by: answer.by });
    }

    /** The player opened: closed again when another device takes over. */
    track(playback: ResolvedPortalPlayback, session: ExternalPlayerSession) {
        if (!this.guard) return;
        this.held?.release();
        const live = playback.isLive === true;
        this.held = {
            id: session.id,
            release: this.guard.hold(
                playback.streamUrl,
                {
                    kind: live
                        ? 'live'
                        : playback.contentInfo?.contentType === 'episode'
                          ? 'episode'
                          : 'movie',
                    title: playback.title,
                },
                () => {
                    this.held = undefined;
                    const current = this.external.activeSession();
                    void this.external
                        .closeSession(
                            current?.id === session.id ? current : session
                        )
                        .catch(() => undefined);
                }
            ),
        };
    }

    private async ask(prompt: MimetGuardPrompt): Promise<boolean> {
        const text = (key: string, params?: object) =>
            this.translate.instant(`MIMET.GUARD.${key}`, params);
        const { title, text: body, take, at, name } = mimetGuardTexts(prompt);
        const place = { at: text(at) };
        const [dialog, { ConfirmDialogComponent }] = await Promise.all([
            this.dialog.resolve(),
            this.confirm.loadConfirmDialog(),
        ]);
        const answer = await firstValueFrom(
            dialog
                .open(ConfirmDialogComponent, {
                    ...dialogSize('sm'),
                    data: {
                        title: text(title, place),
                        subtitle: name,
                        message: text(body, place),
                        confirmLabel: text(take ?? 'SILENT_TAKE'),
                        cancelLabel: text('CANCEL'),
                        onConfirm: () => undefined,
                    },
                })
                .afterClosed()
        );
        return answer === true;
    }
}
