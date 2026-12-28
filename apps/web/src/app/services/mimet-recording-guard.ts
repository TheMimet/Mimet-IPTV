import { inject, NgZone } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services';
import type { MimetRecordingRequest } from '@iptvnator/shared/interfaces';
import { MimetStreamGuardService } from './mimet-stream-guard';

/** How often a running recording is looked up. */
const LOOK_MS = 20_000;

/**
 * Mimet: scheduled recordings on a one-connection account. The main process
 * asks before it starts one; while something else streams, the recording
 * waits. A running recording is announced like a player.
 */
export class MimetRecordingGuard {
    private readonly guard = inject(MimetStreamGuardService);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly zone = inject(NgZone);
    private readonly told = new Set<string>();

    start(window: Window): void {
        const bridge = window.electron;
        bridge?.onMimetRecordingAsk?.((request) => {
            void this.zone.run(async () => {
                const allowed = await this.allow(window, request);
                await bridge.mimetAnswerRecording?.(request.id, allowed);
            });
        });
    }

    private async allow(
        window: Window,
        request: MimetRecordingRequest
    ): Promise<boolean> {
        if (!(await this.guard.idle(request.url).catch(() => true))) {
            this.tell(window, request, 'RECORD_WAITS');
            return false;
        }
        const release = this.guard.hold(
            request.url,
            { kind: 'record', title: request.title },
            () => {
                clearInterval(timer);
                void window.electron?.mimetStopRecording?.(request.id);
                this.told.delete(request.id);
                this.tell(window, request, 'RECORD_STOPPED');
            }
        );
        const timer = window.setInterval(async () => {
            const items =
                await window.electron?.mimetListScheduledRecordings?.();
            if (items?.some((i) => i.id === request.id && i.running)) return;
            clearInterval(timer);
            release();
        }, LOOK_MS);
        return true;
    }

    private tell(
        window: Window,
        request: MimetRecordingRequest,
        key: string
    ): void {
        if (this.told.has(request.id)) return;
        this.told.add(request.id);
        const text = this.translate.instant(`MIMET.GUARD.${key}`, {
            title: request.title,
        });
        void this.snack.open(text, undefined, { duration: 20_000 });
        try {
            if (Notification.permission === 'granted')
                new Notification('Mimet', { body: text });
        } catch {
            // The in-app message is enough.
        }
    }
}
