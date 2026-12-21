import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import {
    TRAKT_CHANGED_EVENT,
    TraktWatched,
    traktEndpoint,
    watchSyncAccount,
    type PlaylistMeta,
    type TraktCode,
} from '@iptvnator/shared/interfaces';

type Step = 'idle' | 'busy' | 'code';

/**
 * Mimet: connect the Xtream account to Trakt (Ana sayfa › Trakt). A code
 * typed at trakt.tv/activate links it; the background Trakt run then marks
 * what was watched there (apps/web/src/app/services/mimet-trakt.ts).
 */
@Component({
    selector: 'app-mimet-trakt',
    imports: [MatDialogModule, MatButtonModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.TRAKT' | translate }}</h2>
        <mat-dialog-content class="trakt">
            <p class="trakt__note">{{ 'MIMET_HOME.TRAKT_NOTE' | translate }}</p>
            @if (!client) {
                <p>{{ 'MIMET_HOME.TRAKT_NO_SOURCE' | translate }}</p>
            } @else if (step() === 'code' && code(); as code) {
                <p>
                    {{
                        'MIMET_HOME.TRAKT_CODE_HINT'
                            | translate: { url: code.url }
                    }}
                </p>
                <p class="trakt__code" data-test-id="mimet-trakt-code">
                    {{ code.code }}
                </p>
                <p class="trakt__note">
                    {{ 'MIMET_HOME.TRAKT_WAITING' | translate }}
                </p>
            } @else if (connected()) {
                <p data-test-id="mimet-trakt-state">
                    {{
                        (user()
                            ? 'MIMET_HOME.TRAKT_CONNECTED'
                            : 'MIMET_HOME.TRAKT_CONNECTED_NO_USER'
                        ) | translate: { user: user(), count: count() }
                    }}
                </p>
            }
            @if (note(); as note) {
                <p class="trakt__note" aria-live="polite">
                    {{ note | translate }}
                </p>
            }
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            @if (client) {
                @if (step() === 'code') {
                    <button mat-button (click)="cancel()">
                        {{ 'MIMET_HOME.TRAKT_CANCEL' | translate }}
                    </button>
                } @else if (connected()) {
                    <button
                        mat-button
                        [disabled]="step() === 'busy'"
                        (click)="disconnect()"
                    >
                        {{ 'MIMET_HOME.TRAKT_DISCONNECT' | translate }}
                    </button>
                    <button
                        mat-flat-button
                        [disabled]="step() === 'busy'"
                        (click)="refresh()"
                    >
                        {{ 'MIMET_HOME.TRAKT_REFRESH' | translate }}
                    </button>
                } @else {
                    <button
                        mat-flat-button
                        data-test-id="mimet-trakt-connect"
                        [disabled]="step() === 'busy'"
                        (click)="connect()"
                    >
                        {{ 'MIMET_HOME.TRAKT_CONNECT' | translate }}
                    </button>
                }
            }
            <button mat-button mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
        </mat-dialog-actions>
    `,
    styles: `
        .trakt__note {
            opacity: 0.75;
        }
        .trakt__code {
            font-size: 2.4rem;
            font-weight: 700;
            letter-spacing: 0.18em;
            margin: 12px 0;
        }
    `,
})
export class MimetTraktComponent {
    private readonly playlist = inject<PlaylistMeta | null>(MAT_DIALOG_DATA);
    readonly client = this.makeClient();
    readonly step = signal<Step>('idle');
    readonly code = signal<TraktCode | null>(null);
    readonly note = signal('');
    readonly connected = signal(!!this.client?.connected());
    readonly user = signal(this.client?.user() ?? '');
    readonly count = signal(this.client?.current()?.size ?? 0);
    private timer?: ReturnType<typeof setTimeout>;

    constructor() {
        inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    }

    private makeClient(): TraktWatched | null {
        const p = this.playlist;
        const endpoint = traktEndpoint(window);
        const account =
            p?.serverUrl && !p.macAddress
                ? watchSyncAccount(p.serverUrl, p.username, p.password)
                : null;
        return account && endpoint
            ? new TraktWatched(account.id, endpoint, window.localStorage)
            : null;
    }

    private show(note: string) {
        const client = this.client;
        this.connected.set(!!client?.connected());
        this.user.set(client?.user() ?? '');
        this.count.set(client?.current()?.size ?? 0);
        this.step.set('idle');
        this.note.set(note);
    }

    private failed(error: unknown) {
        const message = (error as Error)?.message ?? '';
        this.show(
            message.includes('503')
                ? 'MIMET_HOME.TRAKT_NOT_READY'
                : 'MIMET_HOME.TRAKT_FAILED'
        );
    }

    private changed() {
        window.dispatchEvent(new Event(TRAKT_CHANGED_EVENT));
    }

    async connect() {
        if (!this.client) return;
        this.step.set('busy');
        this.note.set('');
        try {
            const code = await this.client.start();
            this.code.set(code);
            this.step.set('code');
            this.wait(code, Date.now() + code.expires * 1000);
        } catch (error) {
            this.failed(error);
        }
    }

    private wait(code: TraktCode, until: number) {
        this.timer = setTimeout(
            async () => {
                if (this.step() !== 'code' || !this.client) return;
                if (Date.now() > until)
                    return this.show('MIMET_HOME.TRAKT_EXPIRED');
                let state = 'pending';
                try {
                    state = await this.client.poll(code.device);
                } catch {
                    state = 'pending';
                }
                if (this.step() !== 'code') return;
                if (state === 'connected') {
                    this.changed();
                    return this.show('MIMET_HOME.TRAKT_DONE');
                }
                if (state === 'pending') return this.wait(code, until);
                this.show(
                    state === 'denied'
                        ? 'MIMET_HOME.TRAKT_DENIED'
                        : 'MIMET_HOME.TRAKT_EXPIRED'
                );
            },
            Math.max(5, code.interval) * 1000
        );
    }

    cancel() {
        clearTimeout(this.timer);
        this.show('');
    }

    async refresh() {
        if (!this.client) return;
        this.step.set('busy');
        try {
            await this.client.refresh(true);
            this.changed();
            this.show('MIMET_HOME.TRAKT_REFRESHED');
        } catch (error) {
            this.failed(error);
        }
    }

    async disconnect() {
        if (!this.client) return;
        this.step.set('busy');
        try {
            await this.client.disconnect();
            this.show('MIMET_HOME.TRAKT_DISCONNECTED');
        } catch (error) {
            this.failed(error);
        }
    }
}
